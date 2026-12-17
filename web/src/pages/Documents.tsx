// «وثائق المركبات والسائقين»: register fleet documents, follow expiry, renew with history, alert settings.
// Dates are visible to office roles; the copies (images / PDF) only to users with the Documents section (enforced by the server).
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BellRing, CalendarClock, CalendarX2, Download, FileCheck, FilePen, FilePlus2, FileText, History, IdCard, Layers, Paperclip, Plus, RefreshCw, Save, Search, Truck, UserRound } from 'lucide-react'
import { api, blobUrl, can, download, fmt, ksa, post, upload } from '../api'
import { useMe } from '../App'
import { useAction, useDrivers, useVehicles } from '../ui'
import { dateOnly, fieldKeys, useDocMeta, type DocField, type DocMeta, type DocRow, type DocType, type History as Hist } from '../orders'
import { Alert, Badge, Button, Card, DataTable, Drawer, EmptyState, Field, KeyValue, PageHeader, SearchInput, Skeleton, StatStrip, StatTile, StatusChip, Tabs, type Column } from '../ds'
import { Count } from './adminKit'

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

/** Days left as a number with its tone (expired red, soon amber). */
function DaysLeft({ r }: { r: Pick<DocRow, 'daysLeft' | 'status'> }) {
  if (r.daysLeft == null) return <span className="sub">—</span>
  return <span className={`num doc-days ${r.status}`}>{r.daysLeft < 0 ? `منذ ${Math.abs(r.daysLeft)}` : r.daysLeft}<small>{r.daysLeft < 0 ? ' يومًا' : ' يوم'}</small></span>
}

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

function DocTable({ rows, showOwner = true, loading, error, empty }: { rows?: DocRow[]; showOwner?: boolean; loading?: boolean; error?: unknown; empty?: string }) {
  const nav = useNavigate()
  const cols: Column<DocRow>[] = [
    { key: 't', header: 'الوثيقة', sm: 'lead', render: r => <span className="doc-name"><span className={`doc-ic ${r.status}`}><FileText size={16} aria-hidden /></span><span><b>{r.typeName}</b>{r.mandatory && <span className="sub">إلزامية للتشغيل</span>}</span></span> },
    ...(showOwner ? [{ key: 'o', header: 'اللوحة / السائق', render: (r: DocRow) => <span className="doc-owner">{r.ownerKind === 'driver' ? <UserRound size={14} aria-hidden /> : <Truck size={14} aria-hidden />}<b className={r.ownerKind === 'vehicle' ? 'num' : undefined}>{r.ownerName}</b></span> }] : []),
    { key: 'n', header: 'الرقم', render: r => <span className="num">{r.number ?? '—'}{(r.category || r.issuer) && <span className="sub doc-sub">{r.category ?? r.issuer}</span>}</span> },
    { key: 'e', header: 'تاريخ الانتهاء', render: r => <span className="num">{r.expiry ?? '—'}</span> },
    { key: 'd', header: 'الأيام المتبقية', num: true, render: r => <DaysLeft r={r} /> },
    { key: 's', header: 'الحالة', render: r => <StatusChip kind="doc" value={r.status} label={r.statusLabel} /> },
    { key: 'c', header: 'نسخة', sm: 'hide', render: r => <span className="row" style={{ gap: 6 }}>{r.hasCopy ? <Badge tone="neutral" icon={Paperclip}>مرفقة</Badge> : <span className="sub">—</span>}{r.version > 1 && <span className="sub">الإصدار {r.version}</span>}</span> },
  ]
  return <DataTable columns={cols} rows={rows} rowKey={r => r.id} loading={loading} error={error} empty={empty ?? 'لا توجد وثائق مطابقة.'}
    onRowClick={r => nav(`/documents/${r.id}`)} rowClass={r => r.status === 'expired' ? 'flag' : undefined} />
}

/** «الوثائق» tab of a truck file or a driver: the owner's documents and a form for the ones not registered yet. */
export function DocsPanel({ ownerKind, ownerId }: { ownerKind: 'vehicle' | 'driver'; ownerId: string }) {
  const meta = useDocMeta()
  const q = useQuery({ queryKey: ['documents', 'owner', ownerId], queryFn: () => api<{ rows: DocRow[] }>(`/api/documents?ownerId=${ownerId}`) })
  const [adding, setAdding] = useState(false)
  if (meta.isError || q.isError) return <div className="err">{((meta.error ?? q.error) as Error).message}</div>
  const have = new Set(q.data?.rows.map(r => r.typeId))
  const missing = meta.data?.types.filter(t => t.isActive && t.appliesTo === ownerKind && !have.has(t.id)) ?? []
  return (
    <Card flush title="الوثائق" icon={IdCard} actions={meta.data?.canEdit && <Button size="sm" variant={adding ? 'secondary' : 'ghost'} icon={adding ? undefined : Plus} onClick={() => setAdding(!adding)}>{adding ? 'إغلاق' : 'تسجيل وثيقة'}</Button>}
      footer={missing.length > 0 ? <span className="sub">غير مسجّلة: {missing.map(t => t.name + (t.mandatoryForDispatch ? ' (إلزامية)' : '')).join('، ')}</span> : undefined}>
      {adding && meta.data && <div className="doc-inline"><RegisterDoc meta={meta.data} ownerKind={ownerKind} ownerId={ownerId} onDone={() => setAdding(false)} /></div>}
      <DocTable rows={q.data?.rows} showOwner={false} loading={q.isLoading} empty="لا توجد وثائق مسجّلة." />
    </Card>
  )
}

export default function Documents() {
  const meta = useDocMeta()
  const { data: me } = useMe()
  const [tab, setTab] = useState<'report' | 'settings'>('report')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState(false)
  const act = useAction()
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['documents', 'list', qs], queryFn: () => api<{ summary: { total: number; expired: number; soon: number; noDate: number }; rows: DocRow[] }>(`/api/documents?${qs}`) })
  if (meta.isError) return <div className="err">{(meta.error as Error).message}</div>
  const m = meta.data
  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setFilters({ q: String(f.get('q') ?? ''), typeId: String(f.get('typeId') ?? ''), status: String(f.get('status') ?? ''), ownerKind: String(f.get('ownerKind') ?? '') })
  }
  const byStatus = (status: string) => setFilters(f => ({ ...f, status: f.status === status ? '' : status }))
  const s = list.data?.summary
  return (
    <>
      <PageHeader title="وثائق المركبات والسائقين" icon={IdCard} subtitle="الاستمارة والتأمين وكرت التشغيل والرخص: الأقرب انتهاءً أولًا، والتجديد يحفظ الإصدار السابق."
        actions={<>
          {m?.canEdit && tab === 'report' && <Button variant="primary" icon={FilePlus2} onClick={() => setAdding(true)}>تسجيل وثيقة</Button>}
          {can(me, 'Export', 'Edit') && <Button icon={Download} onClick={() => act.run(() => download(`/api/documents?format=xlsx&${qs}`, 'fleet-documents.xlsx'), 'نُزّل ملف Excel.')}>تصدير Excel</Button>}
        </>} />
      {act.banner}
      {m?.canEdit && <Tabs label="الوثائق" value={tab} onChange={k => setTab(k as 'report' | 'settings')} items={[{ key: 'report', label: 'التقرير', count: s?.total }, { key: 'settings', label: 'الأنواع والتنبيهات', count: m.types.length }]} />}
      {tab === 'settings' && m ? <div className="adm-body"><DocSettings meta={m} /></div> : <div className="adm-body">
        <StatStrip min={180} label="ملخص الوثائق">
          <StatTile icon={Layers} label="كل الوثائق" value={s?.total ?? '—'} active={!filters.status} onClick={() => setFilters(f => ({ ...f, status: '' }))} />
          <StatTile icon={CalendarX2} tone={s?.expired ? 'crit' : ''} label="منتهية" value={s?.expired ?? '—'} sub="تمنع الإسناد إن كانت إلزامية" active={filters.status === 'expired'} onClick={() => byStatus('expired')} />
          <StatTile icon={CalendarClock} tone={s?.soon ? 'warn' : ''} label="قريبة من الانتهاء" value={s?.soon ?? '—'} sub={`خلال ${m?.warnDays ?? 30} يومًا`} active={filters.status === 'soon'} onClick={() => byStatus('soon')} />
          <StatTile icon={FileText} label="تاريخ الانتهاء غير مسجّل" value={s?.noDate ?? '—'} active={filters.status === 'nodate'} onClick={() => byStatus('nodate')} />
        </StatStrip>
        <form className="adm-filter" onSubmit={search} role="search" key={filters.status ?? ''}>
          <label className="adm-q"><span className="sr">بحث: اللوحة أو اسم السائق أو رقم الوثيقة</span><SearchInput name="q" maxLength={60} defaultValue={filters.q} placeholder="ابحث باللوحة أو اسم السائق أو رقم الوثيقة" /></label>
          <Field label="نوع الوثيقة"><select name="typeId" defaultValue={filters.typeId}><option value="">الكل</option>{m?.types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field label="الحالة"><select name="status" defaultValue={filters.status}><option value="">الكل</option>{m?.statuses.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>
          <Field label="يخص"><select name="ownerKind" defaultValue={filters.ownerKind}><option value="">المركبات والسائقين</option><option value="vehicle">المركبات</option><option value="driver">السائقين</option></select></Field>
          <Button type="submit" variant="primary" icon={Search}>بحث</Button>
        </form>
        <Card flush title="الوثائق — الأقرب انتهاءً أولًا" icon={FileCheck} actions={<Count n={list.data?.rows.length} unit="وثيقة" />}>
          <DocTable rows={list.data?.rows} loading={list.isLoading} error={list.error} />
        </Card>
      </div>}
      <Drawer open={adding && !!m} onClose={() => setAdding(false)} title="تسجيل وثيقة" width={620}>
        {m && <RegisterDoc meta={m} onDone={() => setAdding(false)} />}
      </Drawer>
    </>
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
    { key: 'n', header: 'النوع', sm: 'lead', render: x => <b>{x.name}</b> },
    { key: 'a', header: 'يخص', render: x => <span className="row" style={{ gap: 4 }}>{x.appliesTo === 'driver' ? <UserRound size={14} aria-hidden /> : <Truck size={14} aria-hidden />}{x.appliesTo === 'driver' ? 'السائق' : 'المركبة'}</span> },
    { key: 'f', header: 'الحقول', wrap: true, render: x => <span className="sub">{x.fields.map(f => f.label + (f.required ? '*' : '')).join('، ')}</span> },
    { key: 'm', header: 'إلزامية للتشغيل', render: x => x.mandatoryForDispatch ? <Badge tone="warn">نعم</Badge> : <span className="sub">لا</span> },
    { key: 's', header: 'الحالة', render: x => x.isActive ? <Badge tone="ok" dot>مفعّلة</Badge> : <Badge tone="muted" dot>موقوفة</Badge> },
    { key: 'e', header: '', render: x => <Button size="sm" variant="quiet" icon={FilePen} onClick={() => setEditing(x)}>تعديل</Button> },
  ]
  return (
    <>
      {!editing && act.banner}
      <div className="ds-grid-main">
        <Card flush title="أنواع الوثائق" icon={Layers} actions={<Button size="sm" variant="ghost" icon={Plus} onClick={() => setEditing('new')}>إضافة نوع</Button>}>
          <DataTable columns={typeCols} rows={meta.types} rowKey={x => x.id} />
        </Card>
        <Card title="مواعيد التنبيه والمستلمون" icon={BellRing} sub="يجري الفحص يوميًا الساعة 06:00 بتوقيت السعودية. يُرسل كل تنبيه مرة واحدة لكل وثيقة وتاريخ انتهاء وموعد، ويبدأ الجدول من جديد عند تجديد الوثيقة.">
          <form className="adm-form" onSubmit={saveSettings}>
            <div className="adm-grid one">
              <Field label="أيام التنبيه قبل الانتهاء" hint="مفصولة بفواصل؛ 0 = يوم الانتهاء"><input name="offsets" defaultValue={meta.offsets.join(', ')} dir="ltr" /></Field>
              <Field label="مسؤول الأسطول" hint="يستلم التنبيهات مع مدير المنظومة"><select name="fleetManagerUserId" defaultValue={meta.fleetManagerUserId ?? ''}><option value="">— لا أحد —</option>
                {meta.users?.map(u => <option key={u.id} value={u.id}>{u.displayName} ({u.username})</option>)}</select></Field>
            </div>
            <div className="adm-actions">
              <Button type="submit" variant="primary" icon={Save} loading={act.busy}>حفظ</Button>
              {meta.isAdmin && <Button variant="quiet" icon={RefreshCw} onClick={() => act.run(async () => { const r = await post<{ sent: number }>('/api/documents/run-alerts'); return r }, 'جرى فحص الانتهاء الآن.')}>تشغيل الفحص الآن</Button>}
            </div>
          </form>
        </Card>
      </div>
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
    </>
  )
}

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
  const nav = useNavigate()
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
  const versionCols: Column<DocDetail['versions'][number]>[] = [
    { key: 'v', header: 'الإصدار', sm: 'lead', render: v => <span className="row" style={{ gap: 6 }}><b className="num">#{v.version}</b>{v.current && <Badge tone="brand">الحالي</Badge>}</span> },
    { key: 'k', header: 'النوع', render: v => <>{v.kind}{v.note && <span className="sub doc-sub">{v.note}</span>}</> },
    { key: 'n', header: 'الرقم', render: v => <span className="num">{v.number ?? '—'}<span className="sub doc-sub">{v.category ?? v.issuer ?? ''}</span></span> },
    { key: 'i', header: 'الإصدار / البداية', render: v => <span className="num">{v.issueDate ?? '—'}</span> },
    { key: 'e', header: 'الانتهاء', render: v => <span className="num">{v.expiry ?? '—'}</span> },
    { key: 'a', header: 'سُجّل', render: v => <span className="num">{ksa(v.at)}<span className="sub doc-sub">{v.by}</span></span> },
    ...(d.canSeeCopies ? [{ key: 'f', header: 'النسخ', render: (v: DocDetail['versions'][number]) => <div className="row" style={{ gap: 6 }}>{v.files?.map(f => <CopyLink key={f.id} id={f.id} name={f.fileName} type={f.contentType} />)}{v.files?.length === 0 && <span className="sub">لا توجد</span>}</div> }] : []),
  ]
  return (
    <>
      <PageHeader className="noprint" icon={FileText} crumbs={[{ label: 'وثائق المركبات والسائقين', to: '/documents' }]} title={r.typeName}
        chips={<><StatusChip kind="doc" value={r.status} label={r.statusLabel} />{r.mandatory && <Badge tone="warn">إلزامية للتشغيل</Badge>}</>}
        subtitle={<span className="doc-owner">{r.ownerKind === 'driver' ? <UserRound size={15} aria-hidden /> : <Truck size={15} aria-hidden />}{r.ownerKind === 'driver' ? 'السائق' : 'المركبة'}: <b className={r.ownerKind === 'vehicle' ? 'num' : undefined}>{r.ownerName}</b></span>}
        actions={d.canEdit && <>
          <Button variant="primary" icon={RefreshCw} onClick={() => setMode('renew')}>تجديد الوثيقة</Button>
          <Button icon={FilePen} onClick={() => setMode('correct')}>تصحيح البيانات</Button>
          {d.canSeeCopies && <Button icon={Paperclip} onClick={() => setMode('copy')}>إرفاق نسخة</Button>}
        </>} />
      <div className="hub-tools noprint">
        <Button variant="quiet" size="sm" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button>
        {r.ownerKind === 'vehicle' && <Button variant="quiet" size="sm" icon={Truck} to={`/custody/truck/${r.ownerId}`}>ملف الشاحنة</Button>}
        <Button variant="quiet" size="sm" icon={Layers} to="/documents">كل الوثائق</Button>
      </div>
      {!mode && act.banner}

      <div className={`doc-hero ${r.status}`}>
        <div className="doc-hero-d">
          <span className="sub">الأيام المتبقية</span>
          <b className="num">{r.daysLeft == null ? '—' : r.daysLeft < 0 ? `−${Math.abs(r.daysLeft)}` : r.daysLeft}</b>
          <span className="sub">{r.daysLeft == null ? 'لا يوجد تاريخ انتهاء' : r.daysLeft < 0 ? 'انتهت الوثيقة' : 'يوم حتى الانتهاء'}</span>
        </div>
        <KeyValue min={170} items={[
          ...d.type.fields.filter(f => f.key !== 'image').map(f => ({ key: f.key, k: f.label, v: <span className="num">{fieldVal(f.key) ?? '—'}</span> })),
          { key: 'man', k: 'إلزامية للتشغيل', v: r.mandatory ? 'نعم — تمنع إسناد الرحلات عند انتهائها' : 'لا' },
          { key: 'ver', k: 'الإصدار الحالي', v: <span className="num">{r.version}</span> },
          { key: 'upd', k: 'آخر تحديث', v: <span className="num">{dateOnly(r.updatedAt)}</span> },
        ]} />
      </div>
      {!d.canSeeCopies && <Alert tone="info">نسخ الوثيقة لا تظهر لصلاحيتك.</Alert>}

      <div className="ds-stack adm-gap">
        <Card flush title="الإصدارات (لا يُحذف أي إصدار)" icon={Layers} actions={<Count n={d.versions.length} unit="إصدار" />}>
          <DataTable columns={versionCols} rows={d.versions} rowKey={v => v.id} />
        </Card>
        <Card title="سجل الوثيقة" icon={History}>
          {d.history.length === 0 ? <EmptyState title="لا يوجد سجل." /> : <ol className="doc-tl">{d.history.slice().reverse().map((h, i) => (
            <li key={i}><span className="doc-tl-dot" aria-hidden />
              <div className="doc-tl-h"><b>{h.action}</b><span className="sub num">{ksa(h.at)}</span><span className="sub">{h.by ?? '—'}</span></div>
              {h.detail && <div className="doc-tl-d">{h.detail}</div>}
              {(h.oldValue || h.newValue) && <div className="doc-tl-v num"><span className="old">{h.oldValue ?? ''}</span>{h.oldValue && h.newValue && ' ← '}<span className="new">{h.newValue ?? ''}</span></div>}
            </li>))}</ol>}
        </Card>
      </div>
      <div className="sub adm-gap">{fmt(d.versions.length)} إصدار · آخر تحديث {dateOnly(r.updatedAt)}</div>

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
