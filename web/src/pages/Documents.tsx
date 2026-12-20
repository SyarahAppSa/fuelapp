// «وثائق المركبات والسائقين»: register fleet documents, follow expiry, renew with history, alert settings.
// Dates are visible to office roles; the copies (images / PDF) only to users with the Documents section (enforced by the server).
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Ban, BellRing, CalendarClock, CircleCheck, CircleX,  ExternalLink, FileImage, FilePen, FilePlus2, FileText, History, IdCard, Layers, Paperclip, Plus, Printer, RefreshCw, Save, Truck, UserRound } from 'lucide-react'
import { api, blobUrl, ksa, post, upload } from '../api'
import { useAction, useDrivers, useVehicles } from '../ui'
import { ksaToday } from '../glossary'
import { dateOnly, fieldKeys, useDocMeta, type DocField, type DocMeta, type DocRow, type DocType, type History as Hist } from '../orders'
import {
  ActionMenu, Alert, AsidePanel, Badge, Button, Card, CellText, Collapsible, DataTable, DetailLayout, Drawer, EmptyState, FactList, Field, FilterPopover, FormSection, ListCard,
  PageHeader, Pager, SaveBar, SearchInput, Skeleton, StatusCell, StatusChip, StatusTabs, Tabs, Toolbar, useDebounced, type Column, DocExport, ExportButton, type XField, type XSheet,
} from '../ds'
import { daysText, usePaged } from './adminKit'
import { DayChart, Donut, InsightBand, InsightCard, RankBars } from '../ds'

async function attach(versionId: string, file: File | null) {
  if (!file || file.size === 0) return
  const fd = new FormData()
  fd.append('file', file); fd.append('ownerType', 'docversion'); fd.append('ownerId', versionId); fd.append('kind', 'document')
  await upload('/api/attachments', fd)
}

/** The inputs of one document type, in the type's own order and labels. */
function TypeFields({ type, values }: { type: DocType; values?: Partial<DocRow> }) {
  return <>{type.fields.map(f => {
    const req = f.required ? ' *' : ''
    switch (f.key) {
      case 'number': return <Field key={f.key} label={f.label + req}><input name="number" required={f.required} maxLength={60} defaultValue={values?.number} /></Field>
      case 'category': return <Field key={f.key} label={f.label + req}><input name="category" required={f.required} maxLength={40} defaultValue={values?.category} /></Field>
      case 'issuer': return <Field key={f.key} label={f.label + req}><input name="issuer" required={f.required} maxLength={100} defaultValue={values?.issuer} /></Field>
      case 'issueDate': return <Field key={f.key} label={f.label + req}><input name="issueDate" type="date" required={f.required} defaultValue={values?.issueDate} /></Field>
      case 'expiry': return <Field key={f.key} label={f.label + req}><input name="expiry" type="date" required={f.required} defaultValue={values?.expiry} /></Field>
      case 'image': return <Field key={f.key} label={f.label} hint="صورة أو PDF"><input name="file" type="file" accept="image/*,application/pdf" /></Field>
      default: return null
    }
  })}</>
}

function values(form: HTMLFormElement) {
  const f = new FormData(form)
  const v = (k: string) => { const s = String(f.get(k) ?? '').trim(); return s === '' ? undefined : s }
  return { body: { number: v('number'), category: v('category'), issuer: v('issuer'), issueDate: v('issueDate'), expiry: v('expiry'), note: v('note'), reason: v('reason') }, file: f.get('file') as File | null }
}

/** One short reason under the status chip («تنتهي خلال 5 أيام», «انتهت منذ 4 أيام · تمنع الإسناد»). */
export function docReason(r: Pick<DocRow, 'daysLeft' | 'status' | 'mandatory'>): string | undefined {
  if (r.status === 'nodate' || r.daysLeft == null) return 'تاريخ الانتهاء غير مسجّل'
  if (r.status === 'expired') return `انتهت منذ ${daysText(Math.abs(r.daysLeft))}${r.mandatory ? ' · تمنع الإسناد' : ''}`
  if (r.status === 'soon') return r.daysLeft === 0 ? 'تنتهي اليوم' : `تنتهي خلال ${daysText(r.daysLeft)}`
  return undefined
}
const reasonTone = (s: DocRow['status']) => s === 'expired' ? 'crit' : s === 'soon' ? 'warn' : 'muted'
const OwnerIcon = ({ kind, size = 14 }: { kind: 'vehicle' | 'driver'; size?: number }) => kind === 'driver' ? <UserRound size={size} aria-hidden /> : <Truck size={size} aria-hidden />

/** Register a document; with `ownerKind`/`ownerId` fixed when opened from a truck file or a driver. */
export function RegisterDoc({ meta, ownerKind, ownerId, onDone }: { meta: DocMeta; ownerKind?: 'vehicle' | 'driver'; ownerId?: string; onDone?: () => void }) {
  const act = useAction()
  const vehicles = useVehicles(), drivers = useDrivers()
  const types = meta.types.filter(t => t.isActive && (!ownerKind || t.appliesTo === ownerKind))
  const [typeId, setTypeId] = useState(types[0]?.id ?? '')
  const type = types.find(t => t.id === typeId)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const { body, file } = values(form)
    const owner = ownerId ?? String(new FormData(form).get('ownerId') ?? '')
    act.run(async () => { const r = await post<{ id: string; versionId: string }>('/api/documents', { ...body, typeId, ownerId: owner }); await attach(r.versionId, file); form.reset(); onDone?.() }, 'سُجّلت الوثيقة.')
  }
  if (!type) return null
  return (
    <form className="adm-form" onSubmit={submit} key={typeId}>
      {act.banner}
      <div className="adm-grid">
        <Field label="نوع الوثيقة *"><select value={typeId} onChange={e => setTypeId(e.target.value)}>{types.map(t => <option key={t.id} value={t.id}>{t.name} ({t.appliesTo === 'driver' ? 'سائق' : 'مركبة'})</option>)}</select></Field>
        {!ownerId && <Field label={type.appliesTo === 'driver' ? 'السائق *' : 'المركبة *'}><select name="ownerId" required><option value="">اختر</option>
          {type.appliesTo === 'driver' ? drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>) : vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>}
        <TypeFields type={type} />
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
      </div>
      <div className="adm-actions"><Button type="submit" variant="primary" icon={FilePlus2} loading={act.busy}>تسجيل الوثيقة</Button></div>
    </form>
  )
}

function docColumns(showOwner: boolean): Column<DocRow>[] {
  return [
    { key: 't', header: 'الوثيقة', sm: 'lead', render: r => <span className="doc-name"><span className={`doc-ic ${r.status}`}><FileText size={16} aria-hidden /></span><CellText main={r.typeName} sub={r.mandatory ? 'إلزامية للتشغيل' : undefined} strong /></span> },
    ...(showOwner ? [{ key: 'o', header: 'المركبة / السائق', render: (r: DocRow) => <span className="doc-owner"><OwnerIcon kind={r.ownerKind} /><b className={r.ownerKind === 'vehicle' ? 'num' : undefined}>{r.ownerName}</b></span> }] : []),
    { key: 'n', header: 'الرقم', sm: 'hide' as const, render: (r: DocRow) => <CellText main={r.number ?? '—'} sub={r.category ?? r.issuer} mainNum /> },
    { key: 'e', header: 'الانتهاء', render: (r: DocRow) => <CellText main={r.expiry ?? '—'} mainNum sub={r.version > 1 ? `الإصدار ${r.version}` : undefined} /> },
    { key: 's', header: 'الحالة', sm: 'full' as const, render: (r: DocRow) => <StatusCell chip={<StatusChip kind="doc" value={r.status} label={r.statusLabel} />} reasons={[docReason(r)]} tone={reasonTone(r.status)} /> },
    { key: 'c', header: <span className="sr">نسخة</span>, smLabel: 'نسخة', sm: 'hide' as const, render: (r: DocRow) => r.hasCopy ? <span className="doc-clip" title="النسخة مرفقة"><Paperclip size={15} aria-label="النسخة مرفقة" /></span> : null },
  ]
}
const rowClass = (r: DocRow) => r.status === 'expired' ? 'flag' : r.status === 'soon' ? 'warnrow' : undefined

/** «الوثائق» tab of a truck file or a driver: the owner's documents and a form for the ones not registered yet. */
export function DocsPanel({ ownerKind, ownerId }: { ownerKind: 'vehicle' | 'driver'; ownerId: string }) {
  const meta = useDocMeta()
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['documents', 'owner', ownerId], queryFn: () => api<{ rows: DocRow[] }>(`/api/documents?ownerId=${ownerId}`) })
  const [adding, setAdding] = useState(false)
  if (meta.isError || q.isError) return <div className="err">{((meta.error ?? q.error) as Error).message}</div>
  const have = new Set(q.data?.rows.map(r => r.typeId))
  const missing = meta.data?.types.filter(t => t.isActive && t.appliesTo === ownerKind && !have.has(t.id)) ?? []
  return (
    <Card flush title="الوثائق" icon={IdCard} className="ds-list" actions={meta.data?.canEdit && <Button size="sm" variant={adding ? 'secondary' : 'ghost'} icon={adding ? undefined : Plus} onClick={() => setAdding(!adding)}>{adding ? 'إغلاق' : 'تسجيل وثيقة'}</Button>}
      footer={missing.length > 0 ? <span className="sub">غير مسجّلة: {missing.map(t => t.name + (t.mandatoryForDispatch ? ' (إلزامية)' : '')).join('، ')}</span> : undefined}>
      {adding && meta.data && <div className="doc-inline"><RegisterDoc meta={meta.data} ownerKind={ownerKind} ownerId={ownerId} onDone={() => setAdding(false)} /></div>}
      <DataTable className="doc-table" columns={docColumns(false)} rows={q.data?.rows} rowKey={r => r.id} loading={q.isLoading} rowClass={rowClass}
        onRowClick={r => nav(`/documents/${r.id}`)} empty={<EmptyState icon={IdCard} title="لا توجد وثائق مسجّلة." />} />
    </Card>
  )
}

type Tab = 'report' | 'settings'
export default function Documents() {
  const meta = useDocMeta()
  const [tab, setTab] = useState<Tab>('report')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [typeId, setTypeId] = useState('')
  const [ownerKind, setOwnerKind] = useState('')
  const [adding, setAdding] = useState(false)
  const [preview, setPreview] = useState<DocRow | null>(null)
  const act = useAction()
  const dq = useDebounced(q.trim(), 350)
  const base = new URLSearchParams(Object.entries({ q: dq, typeId, ownerKind }).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['documents', 'list', base], queryFn: () => api<{ summary: { total: number; expired: number; soon: number; noDate: number }; rows: DocRow[] }>(`/api/documents?${base}`), placeholderData: p => p })
  const all = list.data?.rows
  const n = (s: string) => all?.filter(r => r.status === s).length ?? 0
  const rows = status ? all?.filter(r => r.status === status) : all
  const pg = usePaged(rows, 25, base + status)
  if (meta.isError) return <div className="err">{(meta.error as Error).message}</div>
  const m = meta.data
  // the summary band: the same search / owner / type filter as the tabs (every status)
  const soonDays = m?.warnDays ?? 30
  const blocking = all?.filter(r => r.status === 'expired' && r.mandatory).length
  const expiringByType = Object.values((all ?? []).filter(r => r.status === 'expired' || r.status === 'soon')
    .reduce<Record<string, { key: string; label: string; value: number }>>((a, r) => { (a[r.typeId] ??= { key: r.typeId, label: r.typeName, value: 0 }).value++; return a }, {}))
    .sort((a, b) => b.value - a.value)
  const today = Date.parse(ksaToday() + 'T00:00:00Z')
  const weeks = Array.from({ length: 8 }, (_, i) => ({ key: new Date(today + i * 7 * 864e5).toISOString().slice(0, 10), value: (all ?? []).filter(r => r.daysLeft != null && r.daysLeft >= i * 7 && r.daysLeft < i * 7 + 7).length }))
  const pick = (k: string) => setStatus(status === k ? '' : k)
  const xlsx = new URLSearchParams(Object.entries({ q: dq, typeId, ownerKind, status }).filter(([, v]) => v)).toString()
  const extra = (typeId ? 1 : 0)
  return (
    <>
      <PageHeader title="وثائق المركبات والسائقين" icon={IdCard} subtitle="الاستمارة والتأمين وكرت التشغيل والرخص: الأقرب انتهاءً أولًا، والتجديد يحفظ الإصدار السابق."
        actions={<>
          {m?.canEdit && tab === 'report' && <Button variant="primary" icon={FilePlus2} onClick={() => setAdding(true)}>تسجيل وثيقة</Button>}
        </>} />
      {act.banner}
      {m?.canEdit && <div className="adm-pagetabs"><Tabs label="الوثائق" value={tab} onChange={k => setTab(k as Tab)} items={[{ key: 'report', label: 'الوثائق', count: list.data?.summary.total }, { key: 'settings', label: 'الأنواع والتنبيهات', count: m.types.length }]} /></div>}
      {tab === 'settings' && m ? <DocSettings meta={m} /> : (
        <>
        <InsightBand id="documents" loading={list.isLoading} error={list.error} scope={dq || typeId || ownerKind ? 'بالتصفية الحالية' : 'كل الوثائق'} kpis={[
          { key: 'expired', label: 'منتهية', icon: CircleX, value: all ? n('expired') : undefined, tone: 'crit', sub: 'جدّدها أو أوقف التشغيل', active: status === 'expired', onClick: () => pick('expired') },
          { key: 'soon', label: `تنتهي خلال ${soonDays} يومًا`, icon: CalendarClock, value: all ? n('soon') : undefined, tone: 'warn', sub: 'ابدأ التجديد الآن', active: status === 'soon', onClick: () => pick('soon') },
          { key: 'valid', label: 'سارية', icon: CircleCheck, value: all ? n('valid') : undefined, tone: 'ok', sub: all?.length ? <><b className="num">{Math.round(n('valid') / all.length * 100)}%</b> من الوثائق</> : '—', active: status === 'valid', onClick: () => pick('valid') },
          { key: 'block', label: 'تمنع الإسناد', icon: Ban, value: blocking, tone: 'crit', sub: 'إلزامية ومنتهية', title: 'وثائق إلزامية للتشغيل منتهية: تمنع إسناد المركبة أو السائق' },
        ]} cards={all && <>
          <InsightCard title="الوثائق حسب الحالة" meta="اضغط للتصفية"><Donut unit="وثيقة" sel={status || undefined} onPick={pick} empty="لا وثائق في هذه التصفية."
            data={[{ key: 'expired', label: 'منتهية', value: n('expired'), color: 'crit' }, { key: 'soon', label: 'قريبة من الانتهاء', value: n('soon'), color: 'warn' },
              { key: 'valid', label: 'سارية', value: n('valid'), color: 'ok' }, { key: 'nodate', label: 'بلا تاريخ', value: n('nodate'), color: 'muted' }]} /></InsightCard>
          <InsightCard title="المنتهية والقريبة حسب النوع" meta="اضغط للتصفية"><RankBars tone="crit" points={expiringByType} unit="وثيقة" fmtValue={v => String(v)} sel={typeId || undefined}
            onPick={k => setTypeId(typeId === k ? '' : k)} empty="لا وثائق منتهية أو قريبة من الانتهاء." /></InsightCard>
          <InsightCard title="الانتهاءات في الأسابيع القادمة" meta="8 أسابيع"><DayChart points={weeks} unit="وثيقة" names={['تنتهي في الأسبوع']} empty="لا انتهاءات في الأسابيع الثمانية القادمة."
            xLabel={k => `${Number(k.slice(8))}/${Number(k.slice(5, 7))}`} tipLabel={k => `أسبوع ${Number(k.slice(8))}/${Number(k.slice(5, 7))}`} /></InsightCard>
        </>} />
        <ListCard className="doc-list"
          tabs={<StatusTabs label="حالة الوثيقة (اضغط للتصفية)" value={status} onChange={setStatus} items={[
            { key: '', label: 'الكل', count: all?.length ?? '—' },
            { key: 'expired', label: 'منتهية', count: n('expired'), tone: n('expired') ? 'crit' : undefined, title: 'الإلزامية منها تمنع الإسناد' },
            { key: 'soon', label: 'قريبة من الانتهاء', count: n('soon'), tone: n('soon') ? 'warn' : undefined, title: `خلال ${m?.warnDays ?? 30} يومًا` },
            { key: 'valid', label: 'سارية', count: n('valid') },
            { key: 'nodate', label: 'بلا تاريخ', count: n('nodate') },
          ]} />}
          toolbar={<Toolbar end={<><ExportButton title="وثائق المركبات والسائقين" href={`/api/documents?format=xlsx&${xlsx}`} />
            <span className="sub"><b className="num">{rows?.length ?? 0}</b> وثيقة</span></>}>
            <SearchInput name="q" value={q} onChange={e => setQ(e.target.value)} maxLength={60} placeholder="ابحث باللوحة أو اسم السائق أو رقم الوثيقة" aria-label="بحث: اللوحة أو اسم السائق أو رقم الوثيقة" />
            <select name="ownerKind" aria-label="يخص" value={ownerKind} data-empty={ownerKind ? undefined : ''} onChange={e => setOwnerKind(e.target.value)}>
              <option value="">المركبات والسائقون</option><option value="vehicle">المركبات</option><option value="driver">السائقون</option></select>
            <FilterPopover count={extra} onClear={() => setTypeId('')}>
              <Field label="نوع الوثيقة"><select name="typeId" value={typeId} onChange={e => setTypeId(e.target.value)}><option value="">كل الأنواع</option>{m?.types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
            </FilterPopover>
          </Toolbar>}
          footer={pg.total > 0 && <Pager page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} unit="وثيقة" />}>
          <DataTable className="doc-table" columns={docColumns(true)} rows={pg.rows} rowKey={r => r.id} loading={list.isLoading} error={list.error} rowClass={rowClass}
            onRowClick={setPreview} rowAttrs={r => ({ 'data-id': r.id, 'data-status': r.status })}
            empty={<EmptyState icon={IdCard} title="لا توجد وثائق مطابقة." text="غيّر التصفية أو سجّل وثيقة جديدة." />} />
        </ListCard>
        </>
      )}
      <Drawer open={adding && !!m} onClose={() => setAdding(false)} title="تسجيل وثيقة" width={620}>
        {m && <RegisterDoc meta={m} onDone={() => setAdding(false)} />}
      </Drawer>
      {preview && <DocPreview r={preview} onClose={() => setPreview(null)} />}
    </>
  )
}

/** Row preview: status and reason, the facts, the copy; the full record one click away. */
function DocPreview({ r, onClose }: { r: DocRow; onClose: () => void }) {
  const d = useQuery({ queryKey: ['documents', 'one', r.id], queryFn: () => api<DocDetail>(`/api/documents/${r.id}`) })
  const cur = d.data?.versions.find(v => v.current)
  return (
    <Drawer open onClose={onClose} width={560} className="doc-preview" title={r.typeName}
      footer={<><Button variant="primary" icon={ExternalLink} to={`/documents/${r.id}`}>فتح الوثيقة</Button>{r.ownerKind === 'vehicle' && <Button icon={Truck} to={`/custody/truck/${r.ownerId}?tab=docs`}>ملف الشاحنة</Button>}</>}>
      <div className="doc-pv-h">
        <StatusChip kind="doc" value={r.status} label={r.statusLabel} />
        {r.mandatory && <Badge tone="neutral">إلزامية للتشغيل</Badge>}
        <span className="doc-owner sub"><OwnerIcon kind={r.ownerKind} /><b className={r.ownerKind === 'vehicle' ? 'num' : undefined}>{r.ownerName}</b></span>
      </div>
      {docReason(r) && <Alert tone={r.status === 'expired' ? 'crit' : r.status === 'soon' ? 'warn' : 'info'}>{docReason(r)}</Alert>}
      <FactList items={[
        { k: 'الرقم', v: <span className="num">{r.number ?? '—'}</span> },
        !!(r.issuer || r.category) && { k: r.issuer ? 'الجهة' : 'الفئة', v: r.issuer ?? r.category },
        !!r.issueDate && { k: 'الإصدار', v: <span className="num">{r.issueDate}</span> },
        { k: 'الانتهاء', v: <span className="num">{r.expiry ?? '—'}</span> },
        { k: 'الإصدار الحالي', v: <span className="num">{r.version}</span> },
        { k: 'آخر تحديث', v: <span className="num">{dateOnly(r.updatedAt)}</span> },
      ]} />
      {d.data?.canSeeCopies && <DocCopy files={cur?.files ?? []} />}
    </Drawer>
  )
}

/** The copy of the current version: the image large (click to open), or a file tile for PDFs; an empty frame when none. */
function DocCopy({ files, large }: { files: { id: string; fileName: string; contentType: string }[]; large?: boolean }) {
  const f = files[0]
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!f || !f.contentType.startsWith('image/')) { setUrl(null); return }
    let u: string | null = null, live = true
    blobUrl(`/api/attachments/${f.id}`).then(x => { u = x; if (live) setUrl(x) }).catch(() => setUrl(null))
    return () => { live = false; if (u) URL.revokeObjectURL(u) }
  }, [f?.id, f?.contentType])
  const open = async (id: string) => window.open(await blobUrl(`/api/attachments/${id}`), '_blank', 'noopener')
  if (!f) return <div className={`doc-file empty${large ? ' lg' : ''}`}><FileImage size={26} aria-hidden /><b>لا توجد نسخة مرفقة</b><span className="sub">أرفق صورة الوثيقة أو ملف PDF ليظهر هنا.</span></div>
  return (
    <div className="doc-files">
      {url ? <button type="button" className={`doc-file img${large ? ' lg' : ''}`} onClick={() => open(f.id)} title={f.fileName}><img src={url} alt={f.fileName} /></button>
        : <button type="button" className={`doc-file pdf${large ? ' lg' : ''}`} onClick={() => open(f.id)} title={f.fileName}><FileText size={30} aria-hidden /><b>{f.fileName || 'نسخة الوثيقة'}</b><span className="sub">اضغط للفتح</span></button>}
      {files.length > 1 && <div className="doc-more">{files.slice(1).map(x => <button key={x.id} type="button" className="btn sm" onClick={() => open(x.id)}><Paperclip size={14} aria-hidden />{x.fileName}</button>)}</div>}
    </div>
  )
}

function DocSettings({ meta }: { meta: DocMeta }) {
  const act = useAction()
  const [editing, setEditing] = useState<DocType | 'new' | null>(null)
  function saveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const offsets = String(f.get('offsets') ?? '').split(/[,،\s]+/).filter(Boolean).map(Number)
    const fm = String(f.get('fleetManagerUserId') ?? '')
    act.run(() => api('/api/documents/settings', { method: 'PUT', body: JSON.stringify({ offsets, fleetManagerUserId: fm || null }) }), 'حُفظت إعدادات التنبيهات.')
  }
  function saveType(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const fields: DocField[] = fieldKeys.filter(([k]) => f.get(`use_${k}`)).map(([k, l]) => ({ key: k, label: String(f.get(`label_${k}`) || l), required: !!f.get(`req_${k}`) }))
    const body = { name: f.get('name'), appliesTo: f.get('appliesTo'), fields, mandatoryForDispatch: !!f.get('mandatory'), isActive: !!f.get('active'), sortOrder: Number(f.get('sortOrder') || 100) }
    const t = editing
    act.run(async () => { if (t === 'new') await post('/api/documents/types', body); else if (t) await api(`/api/documents/types/${t.id}`, { method: 'PUT', body: JSON.stringify(body) }); setEditing(null) }, 'حُفظ نوع الوثيقة.')
  }
  const t = editing === 'new' ? null : editing
  const typeCols: Column<DocType>[] = [
    { key: 'n', header: 'النوع', sm: 'lead', render: x => <CellText main={x.name} sub={x.fields.map(f => f.label + (f.required ? '*' : '')).join('، ')} strong /> },
    { key: 'a', header: 'يخص', render: x => <span className="doc-owner"><OwnerIcon kind={x.appliesTo} />{x.appliesTo === 'driver' ? 'السائق' : 'المركبة'}</span> },
    { key: 'm', header: 'إلزامية للتشغيل', render: x => x.mandatoryForDispatch ? <Badge tone="warn">تمنع الإسناد عند الانتهاء</Badge> : <span className="sub">لا</span> },
    { key: 's', header: 'الحالة', render: x => x.isActive ? <Badge tone="ok" dot>مفعّلة</Badge> : <Badge tone="muted" dot>موقوفة</Badge> },
    { key: 'e', header: <span className="sr">تعديل</span>, smLabel: 'تعديل', render: x => <Button size="sm" variant="quiet" icon={FilePen} onClick={e => { e.stopPropagation(); setEditing(x) }}>تعديل</Button> },
  ]
  return (
    <div className="ds-stack">
      {!editing && act.banner}
      <ListCard toolbar={<Toolbar end={<Button size="sm" variant="ghost" icon={Plus} onClick={() => setEditing('new')}>إضافة نوع</Button>}><span className="ds-list-t"><Layers size={17} aria-hidden />أنواع الوثائق <span className="ds-count num">{meta.types.length}</span></span></Toolbar>}>
        <DataTable columns={typeCols} rows={meta.types} rowKey={x => x.id} onRowClick={setEditing} />
      </ListCard>
      <form className="ds-card adm-formcard" onSubmit={saveSettings} aria-label="مواعيد التنبيه والمستلمون">
        <FormSection title="مواعيد التنبيه" icon={BellRing} desc="يجري الفحص يوميًا الساعة 06:00 بتوقيت السعودية. يُرسل كل تنبيه مرة واحدة لكل وثيقة وموعد، ويبدأ الجدول من جديد عند التجديد.">
          <Field label="أيام التنبيه قبل الانتهاء" hint="مفصولة بفواصل؛ 0 = يوم الانتهاء"><input name="offsets" defaultValue={meta.offsets.join(', ')} dir="ltr" /></Field>
        </FormSection>
        <FormSection title="المستلمون" icon={UserRound} desc="مدير المنظومة يستلم التنبيهات دائمًا؛ أضف مسؤول الأسطول ليستلمها معه.">
          <Field label="مسؤول الأسطول"><select name="fleetManagerUserId" defaultValue={meta.fleetManagerUserId ?? ''}><option value="">— لا أحد —</option>
            {meta.users?.map(u => <option key={u.id} value={u.id}>{u.displayName} ({u.username})</option>)}</select></Field>
        </FormSection>
        <SaveBar actions={<>
          {meta.isAdmin && <Button variant="quiet" icon={RefreshCw} onClick={() => act.run(async () => { const r = await post<{ sent: number }>('/api/documents/run-alerts'); return r }, 'جرى فحص الانتهاء الآن.')}>تشغيل الفحص الآن</Button>}
          <Button type="submit" variant="primary" icon={Save} loading={act.busy}>حفظ</Button></>}>
          <CalendarClock size={15} aria-hidden /> التنبيهات تصل إلى الجرس وإلى البريد إن كان مفعّلًا.
        </SaveBar>
      </form>
      <Drawer open={!!editing} onClose={() => setEditing(null)} width={640} title={editing === 'new' ? 'نوع وثيقة جديد' : `تعديل النوع: ${t?.name ?? ''}`}>
        {editing && (
          <form className="adm-form" onSubmit={saveType} key={t?.id ?? 'new'}>
            {act.banner}
            <div className="adm-grid">
              <Field label="الاسم *"><input name="name" required maxLength={80} defaultValue={t?.name} /></Field>
              <Field label="يخص *"><select name="appliesTo" defaultValue={t?.appliesTo ?? 'vehicle'}><option value="vehicle">المركبة</option><option value="driver">السائق</option></select></Field>
              <Field label="الترتيب"><input name="sortOrder" type="number" min={0} max={1000} defaultValue={t?.sortOrder ?? 100} /></Field>
            </div>
            <div className="adm-checks">
              <label className="fl inline"><input type="checkbox" name="mandatory" defaultChecked={t?.mandatoryForDispatch} /><span>إلزامية للتشغيل (تمنع الإسناد عند انتهائها)</span></label>
              <label className="fl inline"><input type="checkbox" name="active" defaultChecked={t?.isActive ?? true} /><span>مفعّلة</span></label>
            </div>
            <div className="tblw adm-boxed"><table className="ds-table"><thead><tr><th>الحقل</th><th>يظهر</th><th>التسمية</th><th>مطلوب</th></tr></thead>
              <tbody>{fieldKeys.map(([k, l]) => { const f = t?.fields.find(x => x.key === k); return (
                <tr key={k}><td>{l}</td><td><input type="checkbox" aria-label={`${l}: يظهر`} name={`use_${k}`} defaultChecked={editing === 'new' ? ['number', 'expiry', 'image'].includes(k) : !!f} /></td>
                  <td><input name={`label_${k}`} aria-label={`${l}: التسمية`} defaultValue={f?.label ?? l} maxLength={60} /></td><td>{k !== 'image' && <input type="checkbox" aria-label={`${l}: مطلوب`} name={`req_${k}`} defaultChecked={editing === 'new' ? ['number', 'expiry'].includes(k) : f?.required} />}</td></tr>) })}</tbody></table></div>
            <div className="adm-actions"><Button type="submit" variant="primary" icon={Save} loading={act.busy}>حفظ النوع</Button><Button onClick={() => setEditing(null)}>إلغاء</Button></div>
          </form>)}
      </Drawer>
    </div>
  )
}

const DOC_FIELDS: XField[] = [
  { path: 'document.typeName', label: 'الوثيقة' }, { path: 'document.ownerKind', label: 'تخص', map: { vehicle: 'مركبة', driver: 'سائق' } }, { path: 'document.ownerName', label: 'المركبة / السائق' },
  { path: 'document.number', label: 'الرقم' }, { path: 'document.category', label: 'الفئة' }, { path: 'document.issuer', label: 'جهة الإصدار' },
  { path: 'document.issueDate', label: 'تاريخ الإصدار', type: 'date' }, { path: 'document.expiry', label: 'تاريخ الانتهاء', type: 'date' }, { path: 'document.daysLeft', label: 'الأيام المتبقية', type: 'int' },
  { path: 'document.statusLabel', label: 'الحالة' }, { path: 'document.mandatory', label: 'إلزامية للتشغيل', type: 'bool' }, { path: 'document.version', label: 'الإصدار', type: 'int' },
]
const DOC_SHEETS: XSheet[] = [
  { name: 'الإصدارات', rows: 'versions', columns: [{ path: 'version', label: 'الإصدار', type: 'int' }, { path: 'kind', label: 'النوع' }, { path: 'number', label: 'الرقم' },
    { path: 'issueDate', label: 'الإصدار', type: 'date' }, { path: 'expiry', label: 'الانتهاء', type: 'date' }, { path: 'at', label: 'سُجّل', type: 'datetime' }, { path: 'by', label: 'بواسطة' }, { path: 'note', label: 'ملاحظة' }] },
  { name: 'السجل', rows: 'history', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'action', label: 'الإجراء' }, { path: 'by', label: 'بواسطة' }, { path: 'detail', label: 'التفاصيل' }] },
]

interface DocDetail {
  document: DocRow; type: DocType; currentVersionId: string; canSeeCopies: boolean; canEdit: boolean
  versions: { id: string; version: number; kind: string; number?: string; category?: string; issuer?: string; issueDate?: string; expiry?: string; note?: string; at: string; by?: string; current: boolean
    files: { id: string; fileName: string; contentType: string; size: number; uploadedAt: string }[] | null }[]
  history: Hist[]
}

function CopyLink({ id, name, type }: { id: string; name: string; type: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!type.startsWith('image/')) return
    let u: string | null = null
    blobUrl(`/api/attachments/${id}`).then(x => { u = x; setUrl(x) }).catch(() => setUrl(null))
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [id, type])
  const open = async () => window.open(url ?? await blobUrl(`/api/attachments/${id}`), '_blank', 'noopener')
  return <button className="doc-copy" onClick={open} title={name}>{url ? <img src={url} alt={name} /> : <span className="doc-copy-f"><FileText size={20} aria-hidden /><span>{name || 'نسخة'}</span></span>}</button>
}

type Mode = '' | 'renew' | 'correct' | 'copy'
const MODE_TITLE: Record<Exclude<Mode, ''>, string> = { renew: 'تجديد', correct: 'تصحيح البيانات', copy: 'إرفاق نسخة' }

export function DocumentView() {
  const { id = '' } = useParams()
  const act = useAction()
  const [mode, setMode] = useState<Mode>('')
  const q = useQuery({ queryKey: ['documents', 'one', id], queryFn: () => api<DocDetail>(`/api/documents/${id}`) })
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  const d = q.data
  if (!d) return <div className="ds-stack"><Skeleton w={260} h={30} /><Skeleton lines={6} h={18} gap={14} /></div>
  const r = d.document
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const { body, file } = values(form)
    if (mode === 'renew') act.run(async () => { const x = await post<{ versionId: string }>(`/api/documents/${id}/renew`, body); await attach(x.versionId, file); setMode('') }, 'جُدّدت الوثيقة؛ الإصدار السابق محفوظ في السجل.')
    else if (mode === 'correct') act.run(async () => { await api(`/api/documents/${id}`, { method: 'PUT', body: JSON.stringify(body) }); setMode('') }, 'حُفظ التصحيح.')
    else if (mode === 'copy') act.run(async () => { await attach(d!.currentVersionId, file); setMode('') }, 'أُرفقت النسخة.')
  }
  const fieldVal = (k: string) => k === 'number' ? r.number : k === 'category' ? r.category : k === 'issuer' ? r.issuer : k === 'issueDate' ? r.issueDate : r.expiry
  const cur = d.versions.find(v => v.current)
  const versionCols: Column<DocDetail['versions'][number]>[] = [
    { key: 'v', header: 'الإصدار', sm: 'lead', render: v => <span className="row" style={{ gap: 6 }}><b className="num">#{v.version}</b>{v.current && <Badge tone="brand">الحالي</Badge>}</span> },
    { key: 'k', header: 'النوع', render: v => <CellText main={v.kind} sub={v.note} /> },
    { key: 'n', header: 'الرقم', render: v => <CellText main={v.number ?? '—'} sub={v.category ?? v.issuer} mainNum /> },
    { key: 'e', header: 'الصلاحية', render: v => <CellText main={v.expiry ?? '—'} sub={v.issueDate ? `من ${v.issueDate}` : undefined} mainNum subNum /> },
    { key: 'a', header: 'سُجّل', render: v => <CellText main={ksa(v.at)} sub={v.by} mainNum /> },
    ...(d.canSeeCopies ? [{ key: 'f', header: 'النسخ', render: (v: DocDetail['versions'][number]) => <div className="row" style={{ gap: 6 }}>{v.files?.map(f => <CopyLink key={f.id} id={f.id} name={f.fileName} type={f.contentType} />)}{v.files?.length === 0 && <span className="sub">لا توجد</span>}</div> }] : []),
  ]
  const days = r.daysLeft
  const reason = docReason(r)

  const main = <>
    {d.canSeeCopies ? (
      <Card title="نسخة الوثيقة" icon={FileImage} sub={cur ? `الإصدار الحالي #${cur.version} · سُجّل ${ksa(cur.at)}` : undefined}
        actions={d.canEdit && <Button size="sm" variant="ghost" icon={Paperclip} onClick={() => setMode('copy')}>{cur?.files?.length ? 'إرفاق نسخة أخرى' : 'إرفاق نسخة'}</Button>}>
        <DocCopy files={cur?.files ?? []} large />
      </Card>) : <Alert tone="info">نسخ الوثيقة لا تظهر لصلاحيتك.</Alert>}
    <Card flush title="الإصدارات" icon={Layers} sub="لا يُحذف أي إصدار؛ التجديد يضيف إصدارًا جديدًا." actions={<span className="ds-count num">{d.versions.length}</span>}>
      <DataTable columns={versionCols} rows={d.versions} rowKey={v => v.id} />
    </Card>
    <Collapsible title="سجل الوثيقة" icon={History} count={d.history.length}>
      {d.history.length === 0 ? <EmptyState title="لا يوجد سجل." /> : <ol className="doc-tl">{d.history.slice().reverse().map((h, i) => (
        <li key={i}><span className="doc-tl-dot" aria-hidden />
          <div className="doc-tl-h"><b>{h.action}</b><span className="sub num">{ksa(h.at)}</span><span className="sub">{h.by ?? '—'}</span></div>
          {h.detail && <div className="doc-tl-d">{h.detail}</div>}
          {(h.oldValue || h.newValue) && <div className="doc-tl-v num"><span className="old">{h.oldValue ?? ''}</span>{h.oldValue && h.newValue && ' ← '}<span className="new">{h.newValue ?? ''}</span></div>}
        </li>))}</ol>}
    </Collapsible>
  </>
  const aside = <>
    <AsidePanel title="الصلاحية" className={`doc-a-status ${r.status}`}>
      <div className="doc-days-big">
        <b className="num">{days == null ? '—' : Math.abs(days)}</b>
        <span>{days == null ? 'لا يوجد تاريخ انتهاء' : days < 0 ? 'يومًا منذ الانتهاء' : 'يومًا حتى الانتهاء'}</span>
      </div>
      <div className="doc-a-chip"><StatusChip kind="doc" value={r.status} label={r.statusLabel} />{reason && <span className={`ds-reason t-${reasonTone(r.status)}`}><span className="ds-reason-t">{reason}</span></span>}</div>
    </AsidePanel>
    <AsidePanel title="بيانات الوثيقة">
      <FactList items={[
        ...d.type.fields.filter(f => f.key !== 'image').map(f => ({ key: f.key, k: f.label, v: <span className="num">{fieldVal(f.key) ?? '—'}</span> })),
        { key: 'man', k: 'إلزامية للتشغيل', v: r.mandatory ? 'نعم' : 'لا', title: r.mandatory ? 'تمنع إسناد الرحلات عند انتهائها' : undefined },
        { key: 'ver', k: 'الإصدار الحالي', v: <span className="num">{r.version}</span> },
        { key: 'upd', k: 'آخر تحديث', v: <span className="num">{dateOnly(r.updatedAt)}</span> },
      ]} />
    </AsidePanel>
    <AsidePanel title={r.ownerKind === 'driver' ? 'السائق' : 'المركبة'}>
      <div className="doc-a-owner"><span className="adm-dev"><OwnerIcon kind={r.ownerKind} size={17} /></span><b className={r.ownerKind === 'vehicle' ? 'num' : undefined}>{r.ownerName}</b></div>
      {r.ownerKind === 'vehicle' && <Button size="sm" icon={Truck} to={`/custody/truck/${r.ownerId}?tab=docs`}>ملف الشاحنة ووثائقها</Button>}
    </AsidePanel>
  </>
  return (
    <>
      <PageHeader className="noprint" icon={FileText} crumbs={[{ label: 'وثائق المركبات والسائقين', to: '/documents' }]} title={r.typeName}
        chips={<><StatusChip kind="doc" value={r.status} label={r.statusLabel} />{r.mandatory && <Badge tone="neutral">إلزامية للتشغيل</Badge>}</>}
        subtitle={<span className="doc-owner"><OwnerIcon kind={r.ownerKind} size={15} />{r.ownerKind === 'driver' ? 'السائق' : 'المركبة'}: <b className={r.ownerKind === 'vehicle' ? 'num' : undefined}>{r.ownerName}</b>
          {r.number && <> · الرقم <span className="num">{r.number}</span></>}</span>}
        actions={<>
          {d.canEdit && <Button variant="primary" icon={RefreshCw} onClick={() => setMode('renew')}>تجديد الوثيقة</Button>}
          <ActionMenu items={[
            { label: 'تصحيح البيانات', icon: FilePen, onClick: () => setMode('correct'), hidden: !d.canEdit },
            { label: 'إرفاق نسخة', icon: Paperclip, onClick: () => setMode('copy'), hidden: !d.canEdit || !d.canSeeCopies },
            { label: 'ملف الشاحنة', icon: Truck, to: `/custody/truck/${r.ownerId}`, hidden: r.ownerKind !== 'vehicle' },
            { label: 'كل الوثائق', icon: Layers, to: '/documents' },
            { label: 'طباعة', icon: Printer, onClick: () => window.print() },
          ]} />
          <DocExport title={r.typeName} no={r.number ?? r.ownerName} path={`/api/documents/${r.id}`} data={d} date={r.issueDate ?? r.updatedAt} fields={DOC_FIELDS} sheets={DOC_SHEETS} />
        </>} />
      {!mode && act.banner}
      <DetailLayout className="doc-detail" main={main} aside={aside} />

      <Drawer open={!!mode} onClose={() => setMode('')} width={560} title={mode ? `${MODE_TITLE[mode]} — ${r.typeName}` : ''}>
        {mode && (
          <form className="filter" onSubmit={submit} key={mode}>
            {act.banner}
            <Alert tone="info">{mode === 'renew' ? 'أدخل بيانات الوثيقة الجديدة وأرفق النسخة المجددة. يبقى الإصدار الحالي في السجل.' : mode === 'correct' ? 'لتصحيح خطأ إدخال في الإصدار الحالي فقط (ليس تجديدًا).' : 'نسخة للإصدار الحالي.'}</Alert>
            <div className="adm-grid one">
              {mode === 'copy' ? <Field label="الملف (صورة أو PDF)"><input name="file" type="file" required accept="image/*,application/pdf" /></Field>
                : <TypeFields type={mode === 'correct' ? { ...d.type, fields: d.type.fields.filter(f => f.key !== 'image') } : d.type} values={mode === 'correct' ? r : undefined} />}
              {mode === 'renew' && <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>}
              {mode === 'correct' && <Field label="سبب التصحيح *"><input name="reason" required minLength={3} maxLength={500} /></Field>}
            </div>
            <div className="adm-actions"><button className="btn pri" disabled={act.busy}>{mode === 'renew' ? 'حفظ التجديد' : mode === 'correct' ? 'حفظ التصحيح' : 'رفع'}</button><Button onClick={() => setMode('')}>إلغاء</Button></div>
          </form>)}
      </Drawer>
    </>
  )
}
