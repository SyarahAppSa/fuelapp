// «سجل المعدات»: generators, excavators, cranes and trucks at the sites. Tank issues pick an entry (or keep free text); per entry the page shows
// the consumption rate (litres per hour or per km between two fills), anomalies (meter going back or standing still, rate above the type's norm)
// and transfers between sites with a return date and a transport cost. The equipment name stays the join key with the tank issues.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, ArrowRight, Cog, Fuel, Pencil, Plus, Printer, QrCode, TriangleExclamationPoint, Undo2 } from 'lucide-react'
import { api, post, type Me } from '../api'
import { qrDataUrl } from '../custody'
import {
  Alert, AsidePanel, Badge, Button, Card, CellText, DataTable, DateCell, DetailLayout, DocExport, EmptyState, ExportButton, filterText, type XField, type XSheet, FactList, Field, ListCard, Modal, PageHeader, Skeleton, StatStrip, StatTile, useToast, type Column,
} from '../ds'
import { day, eqQr, n0, useSitePicks } from '../sitegaps'
import { TripLink } from '../ui'

type MeterType = 'Hours' | 'Km'
interface TypeNorm { type: string; hours?: number | null; km?: number | null }
interface EqRow {
  id: string; code: string; name: string; type: string; customerId?: string | null; site?: string | null; project?: string | null; meterType: MeterType; meterLabel: string; rateUnit: string
  operator?: string | null; normRate?: number | null; isActive: boolean; norm?: number | null; liters30: number; times30: number; rate30?: number | null; anomalies30: number
  lastMeter?: number | null; lastIssue?: string | null; transfer?: { id: string; returnDue?: string | null; overdue: boolean; daysLate: number; from?: string | null } | null
}
interface Transfer {
  id: string; equipmentId: string; equipment?: { code: string; name: string } | null; from?: string | null; fromCustomerId?: string | null; to?: string | null; toCustomerId?: string | null
  fromProject?: string | null; toProject?: string | null; at: string; returnDue?: string | null; returnedAt?: string | null; isReturn: boolean; open: boolean; overdue: boolean; daysLate: number
  transportCost?: number | null; note?: string | null
}
interface Detail {
  equipment: EqRow & { createdAt: string; qr: string }
  usage: { liters: number; times: number; meterFrom?: number | null; meterTo?: number | null; span?: number | null; rate?: number | null; norm?: number | null; anomalies: number; tolerance: number }
  issues: { id: string; at: string; liters: number; meter?: number | null; meterFrom?: number | null; span?: number | null; rate?: number | null; anomaly?: string | null; anomalyCode?: string | null
    tank?: string | null; site?: string | null; siteId?: string | null; receivedBy?: string | null; ref?: string | null; note?: string | null; linked: boolean
    source?: 'tank' | 'direct'; tripId?: string | null; tripNo?: string | null }[]
  transfers: Transfer[]; can: { edit: boolean }
}

const EQ_X: XField[] = [
  { path: 'code', label: 'الرمز' }, { path: 'name', label: 'المعدة' }, { path: 'type', label: 'النوع' }, { path: 'site', label: 'الموقع' }, { path: 'project', label: 'المشروع' },
  { path: 'operator', label: 'المشغّل' }, { path: 'meterLabel', label: 'العداد' }, { path: 'liters30', label: 'لترات 30 يومًا', type: 'number', sum: true },
  { path: 'times30', label: 'مرات الصرف', type: 'int', sum: true }, { path: 'rate30', label: 'المعدل', type: 'number' }, { path: 'rateUnit', label: 'وحدة المعدل' },
  { path: 'norm', label: 'المعيار', type: 'number' }, { path: 'lastMeter', label: 'آخر عداد', type: 'number' }, { path: 'lastIssue', label: 'آخر صرف', type: 'datetime' },
  { path: 'anomalies30', label: 'حالات الشذوذ', type: 'int', sum: true }, { path: 'transfer.returnDue', label: 'موعد إرجاع النقل', type: 'date' },
  { path: 'transfer.daysLate', label: 'أيام تأخر الإرجاع', type: 'int' }, { path: 'isActive', label: 'نشطة', type: 'bool' },
]
const EQ_FIELDS: XField[] = [
  ...EQ_X.slice(0, 7).map(c => ({ ...c, path: `equipment.${c.path}` })), { path: 'equipment.isActive', label: 'نشطة', type: 'bool' }, { path: 'equipment.createdAt', label: 'سُجّلت', type: 'date' },
  { path: 'usage.liters', label: 'لترات الفترة', type: 'number' }, { path: 'usage.times', label: 'مرات الصرف', type: 'int' }, { path: 'usage.meterFrom', label: 'العداد من', type: 'number' },
  { path: 'usage.meterTo', label: 'العداد إلى', type: 'number' }, { path: 'usage.rate', label: 'المعدل', type: 'number' }, { path: 'usage.norm', label: 'المعيار', type: 'number' },
  { path: 'usage.anomalies', label: 'حالات الشذوذ', type: 'int' },
]
const EQ_SHEETS: XSheet[] = [
  { name: 'الصرف', rows: 'issues', columns: [{ path: 'at', label: 'التاريخ', type: 'datetime' }, { path: 'source', label: 'المصدر', map: { tank: 'خزان', direct: 'تزويد مباشر' } },
    { path: 'site', label: 'الموقع' }, { path: 'tank', label: 'الخزان' }, { path: 'tripNo', label: 'الرحلة' }, { path: 'liters', label: 'لترات', type: 'number', sum: true },
    { path: 'meter', label: 'العداد', type: 'number' }, { path: 'span', label: 'التقدم', type: 'number' }, { path: 'rate', label: 'المعدل', type: 'number' },
    { path: 'anomaly', label: 'الشذوذ' }, { path: 'receivedBy', label: 'المستلم' }, { path: 'ref', label: 'المرجع' }, { path: 'note', label: 'ملاحظة' }] },
  { name: 'النقل', rows: 'transfers', columns: [{ path: 'at', label: 'التاريخ', type: 'datetime' }, { path: 'isReturn', label: 'إرجاع', type: 'bool' }, { path: 'from', label: 'من' },
    { path: 'to', label: 'إلى' }, { path: 'fromProject', label: 'من مشروع' }, { path: 'toProject', label: 'إلى مشروع' }, { path: 'returnDue', label: 'موعد الإرجاع', type: 'date' },
    { path: 'returnedAt', label: 'أُرجعت', type: 'date' }, { path: 'daysLate', label: 'أيام التأخير', type: 'int' }, { path: 'transportCost', label: 'تكلفة النقل', type: 'money', sum: true }, { path: 'note', label: 'ملاحظة' }] },
]

const over = (rate?: number | null, norm?: number | null, tol = 0.15) => rate != null && norm != null && rate > norm * (1 + tol)
function Rate({ rate, norm, unit }: { rate?: number | null; norm?: number | null; unit: string }) {
  if (rate == null) return <span className="sub">—</span>
  return <span className={`sg-rate${over(rate, norm) ? ' bad' : ''}`} title={norm != null ? `المعيار ${norm} ${unit}` : 'لا معيار لهذا النوع'}>
    <b className="num">{n0(rate)}</b><small>{unit}{norm != null && <> · معيار <span className="num">{n0(norm)}</span></>}</small></span>
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export default function EquipmentList({ me: _me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const site = sp.get('site') ?? ''
  const sites = useSitePicks()
  const q = useQuery({ queryKey: ['equipment', 'list', site], queryFn: () => api<{ types: TypeNorm[]; canEdit: boolean; rows: EqRow[] }>(`/api/equipment${site ? `?siteId=${site}` : ''}`) })
  const late = useQuery({ queryKey: ['equipment', 'transfers', 'overdue'], queryFn: () => api<Transfer[]>('/api/equipment/transfers?overdue=true') })
  const [editing, setEditing] = useState<EqRow | 'new' | null>(null)
  const rows = q.data?.rows
  const anomalies = rows?.reduce((a, r) => a + r.anomalies30, 0) ?? 0
  const cols: Column<EqRow>[] = [
    { key: 'code', header: 'المعدة', sm: 'lead', render: e => <CellText strong main={<Link to={`/equipment/${e.id}`}>{e.name}</Link>} sub={<span className="num">{e.code} · {e.type}</span>} /> },
    { key: 'site', header: 'الموقع', render: e => <CellText main={e.site ?? '—'} sub={e.project ?? undefined} /> },
    { key: 'op', header: 'المشغّل', sm: 'hide', render: e => e.operator ?? '—' },
    { key: 'l', header: 'لترات 30 يومًا', num: true, render: e => <CellText mainNum main={n0(e.liters30)} sub={`${e.times30} صرف`} /> },
    { key: 'r', header: 'المعدل', num: true, render: e => <Rate rate={e.rate30} norm={e.norm} unit={e.rateUnit} /> },
    { key: 'm', header: 'آخر عداد', num: true, render: e => <CellText mainNum main={n0(e.lastMeter)} sub={e.meterLabel} /> },
    { key: 'a', header: 'الشذوذ', render: e => e.anomalies30 ? <span className="sg-anom"><TriangleExclamationPoint size={14} aria-hidden />{e.anomalies30}</span> : <span className="sub">لا يوجد</span> },
    { key: 's', header: 'الحالة', render: e => !e.isActive ? <Badge tone="muted">موقوفة</Badge> : e.transfer ? <Badge tone={e.transfer.overdue ? 'crit' : 'info'} dot>{e.transfer.overdue ? `إرجاع متأخر ${e.transfer.daysLate} يوم` : `منقولة حتى ${day(e.transfer.returnDue)}`}</Badge> : <Badge tone="ok" dot>في الموقع</Badge> },
  ]
  const set = (v: string) => { const n = new URLSearchParams(sp); if (v) n.set('site', v); else n.delete('site'); setSp(n, { replace: true }) }
  return (
    <div className="ds-stack" data-page="equipment">
      <PageHeader title="سجل المعدات" icon={Cog} subtitle="معدات المواقع وعداداتها: معدل الاستهلاك، الشذوذ، والنقل بين المواقع."
        actions={<>
          {rows && rows.length > 0 && <Button variant="quiet" icon={QrCode} onClick={() => nav(`/equipment/labels?ids=${rows.slice(0, 60).map(r => r.id).join(',')}`)}>ملصقات QR</Button>}
          {q.data?.canEdit && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>معدة جديدة</Button>}
        </>} />
      <StatStrip label="ملخص" min={150}>
        <StatTile label="المعدات" value={rows?.filter(r => r.isActive).length ?? '—'} icon={Cog} data-k="count" />
        <StatTile label="لترات 30 يومًا" value={rows ? n0(rows.reduce((a, r) => a + r.liters30, 0)) : '—'} icon={Fuel} data-k="liters" />
        <StatTile label="حالات شذوذ" value={rows ? anomalies : '—'} tone={anomalies ? 'crit' : ''} icon={TriangleExclamationPoint} data-k="anomalies" />
        <StatTile label="إرجاع متأخر" value={late.data?.length ?? '—'} tone={late.data?.length ? 'crit' : ''} icon={ArrowLeftRight} data-k="late" />
      </StatStrip>
      {late.data && late.data.length > 0 && <Alert tone="warn">معدات منقولة تجاوزت موعد إرجاعها: {late.data.map(t => `${t.equipment?.name ?? ''} (${t.to ?? '—'}، متأخرة ${t.daysLate} يوم)`).join('، ')}.</Alert>}
      <ListCard className="ds-list" toolbar={<div className="ds-toolbar sg-toolbar"><select aria-label="الموقع" value={site} onChange={e => set(e.target.value)}><option value="">كل المواقع</option>{sites.data?.map(x => <option key={x.id} value={x.id}>{x.name} — {x.site}</option>)}</select>
        <span className="ds-count num">{rows?.length ?? ''}</span>
        <ExportButton title="سجل المعدات" path={`/api/equipment${site ? `?siteId=${site}` : ''}`} columns={EQ_X} rows="rows" filters={filterText([['الموقع', site && sites.data?.find(x => x.id === site)?.name]])} /></div>}>
        <DataTable className="ds-table stack" columns={cols} rows={rows} loading={q.isLoading} error={q.error} rowKey={e => e.id} onRowClick={e => nav(`/equipment/${e.id}`)}
          rowClass={e => e.anomalies30 || e.transfer?.overdue ? 'flag' : undefined} rowAttrs={e => ({ 'data-code': e.code })}
          empty={<EmptyState icon={Cog} title="لا توجد معدات مسجّلة." text="سجّل المولدات والحفارات والرافعات ليُتابع استهلاكها من صرف الخزانات." />} />
      </ListCard>
      {editing && <EquipmentForm types={q.data?.types ?? []} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function EquipmentForm({ types, item, onClose }: { types: TypeNorm[]; item: EqRow | null; onClose: () => void }) {
  const sites = useSitePicks()
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [meter, setMeter] = useState<MeterType>(item?.meterType ?? 'Hours')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const f = new FormData(e.currentTarget)
    const s = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v || null }
    const body = { code: s('code'), name: s('name'), type: s('type'), customerId: s('customerId'), project: s('project'), meterType: meter, operator: s('operator'),
      normRate: s('normRate') ? Number(s('normRate')) : null, isActive: f.get('isActive') === 'on' }
    setBusy(true)
    try {
      if (item) await api(`/api/equipment/${item.id}`, { method: 'PUT', body: JSON.stringify(body) }); else await post('/api/equipment', body)
      toast({ tone: 'ok', text: item ? 'حُفظت المعدة.' : 'سُجّلت المعدة.' })
      qc.invalidateQueries({ queryKey: ['equipment'] }); onClose()
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={item ? `تعديل «${item.name}»` : 'معدة جديدة'} width={600}>
      <form className="ds-stack" onSubmit={submit} aria-label="بيانات المعدة" id="eq-form">
        <div className="sg-form">
          <Field label="الرمز" required hint="حروف لاتينية وأرقام، مثل GEN-01"><input name="code" required maxLength={30} pattern={'[A-Za-z0-9._\\/\\-]{1,30}'} defaultValue={item?.code} dir="ltr" /></Field>
          <Field label="الاسم" required hint="يظهر في صرف الخزانات"><input name="name" required maxLength={80} defaultValue={item?.name} /></Field>
          <Field label="النوع" required><select name="type" required defaultValue={item?.type ?? types[0]?.type}>{types.map(t => <option key={t.type} value={t.type}>{t.type}</option>)}</select></Field>
          <Field label="العداد" required><select name="meterType" value={meter} onChange={e => setMeter(e.target.value as MeterType)}><option value="Hours">ساعات تشغيل</option><option value="Km">كيلومترات</option></select></Field>
          <Field label="الموقع" hint={item?.customerId ? 'للتغيير استخدم «نقل»' : undefined}><select name="customerId" defaultValue={item?.customerId ?? ''} disabled={!!item?.customerId}><option value="">بلا موقع</option>{sites.data?.map(x => <option key={x.id} value={x.id}>{x.name} — {x.site}</option>)}</select></Field>
          <Field label="المشروع"><input name="project" maxLength={150} defaultValue={item?.project ?? ''} /></Field>
          <Field label="المشغّل"><input name="operator" maxLength={100} defaultValue={item?.operator ?? ''} /></Field>
          <Field label={`المعيار (${meter === 'Hours' ? 'لتر/ساعة' : 'لتر/كم'})`} hint="فارغ = معيار النوع"><input name="normRate" type="number" min={0} step="any" defaultValue={item?.normRate ?? ''} /></Field>
        </div>
        {item?.customerId && <input type="hidden" name="customerId" value={item.customerId} />}
        <Field label="فعّالة" inline><input type="checkbox" name="isActive" defaultChecked={item?.isActive ?? true} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

export function EquipmentView() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['equipment', 'one', id], queryFn: () => api<Detail>(`/api/equipment/${id}`) })
  const types = useQuery({ queryKey: ['equipment', 'list', ''], queryFn: () => api<{ types: TypeNorm[]; canEdit: boolean; rows: EqRow[] }>('/api/equipment') })
  const sites = useSitePicks()
  const [mode, setMode] = useState<'' | 'edit' | 'transfer' | { ret: string }>('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (q.isError) return <Alert tone="crit" role="alert">{(q.error as Error).message}</Alert>
  const d = q.data
  if (!d) return <div className="ds-stack"><Skeleton w={260} h={28} /><Skeleton lines={6} h={18} gap={12} /></div>
  const e = d.equipment
  const u = d.usage
  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setErr('')
    try { await fn(); toast({ tone: 'ok', text: ok }); setMode(''); qc.invalidateQueries({ queryKey: ['equipment'] }) } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  function transfer(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const f = new FormData(ev.currentTarget)
    const s = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v || null }
    act(() => post(`/api/equipment/${id}/transfer`, { toCustomerId: s('toCustomerId'), toProject: s('toProject'), returnDue: s('returnDue'), transportCost: s('transportCost') ? Number(s('transportCost')) : null, note: s('note') }), 'سُجّل النقل.')
  }
  function giveBack(ev: FormEvent<HTMLFormElement>, tid: string) {
    ev.preventDefault()
    const f = new FormData(ev.currentTarget)
    const cost = String(f.get('transportCost') ?? '').trim()
    act(() => post(`/api/equipment/transfers/${tid}/return`, { transportCost: cost ? Number(cost) : null, note: String(f.get('note') ?? '').trim() || null }), 'سُجّل الإرجاع.')
  }
  const openT = d.transfers.find(t => t.open)
  const anomalyRows = d.issues.filter(i => i.anomaly)
  const row: EqRow = { ...e, liters30: 0, times30: 0, anomalies30: 0 }
  return (
    <div className="ds-stack" data-page="equipment-view" data-code={e.code}>
      <PageHeader title={e.name} icon={Cog} crumbs={[{ label: 'سجل المعدات', to: '/equipment' }]}
        chips={<>{!e.isActive && <Badge tone="muted">موقوفة</Badge>}{openT && <Badge tone={openT.overdue ? 'crit' : 'info'} dot>{openT.overdue ? `إرجاع متأخر ${openT.daysLate} يوم` : 'منقولة'}</Badge>}</>}
        subtitle={<><span className="num">{e.code}</span> · {e.type} · {e.site ?? 'بلا موقع'}{e.project && ` · ${e.project}`}</>}
        actions={<>
          <DocExport title="ملف المعدة" no={e.code} path={`/api/equipment/${e.id}`} data={d} fields={EQ_FIELDS} sheets={EQ_SHEETS} />
          {d.can.edit && <Button variant="quiet" icon={Pencil} onClick={() => setMode('edit')}>تعديل</Button>}
          {d.can.edit && e.customerId && !openT && <Button variant="primary" icon={ArrowLeftRight} onClick={() => setMode(mode === 'transfer' ? '' : 'transfer')}>نقل لموقع آخر</Button>}
        </>} />
      <StatStrip label="الاستهلاك" min={150}>
        <StatTile label="لترات الفترة" value={n0(u.liters)} sub={`${u.times} صرف`} icon={Fuel} data-k="liters" />
        <StatTile label={`المعدل (${e.rateUnit})`} value={u.rate != null ? n0(u.rate) : '—'} tone={over(u.rate, u.norm, u.tolerance) ? 'crit' : u.rate != null ? 'ok' : ''} sub={u.norm != null ? `المعيار ${n0(u.norm)} (+${Math.round(u.tolerance * 100)}٪)` : 'لا معيار لهذا النوع'} data-k="rate" />
        <StatTile label={`العداد (${e.meterLabel})`} value={n0(u.meterTo)} sub={u.span != null ? `تقدّم ${n0(u.span)} منذ ${n0(u.meterFrom)}` : undefined} data-k="meter" />
        <StatTile label="حالات شذوذ" value={u.anomalies} tone={u.anomalies ? 'crit' : ''} icon={TriangleExclamationPoint} data-k="anomalies" />
      </StatStrip>
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'transfer' && (
        <Card title="نقل المعدة" icon={ArrowLeftRight}>
          <form className="sg-form" onSubmit={transfer} aria-label="نقل المعدة">
            <Field label="إلى الموقع" required><select name="toCustomerId" required defaultValue=""><option value="">اختر</option>{sites.data?.filter(s => s.id !== e.customerId).map(x => <option key={x.id} value={x.id}>{x.name} — {x.site}</option>)}</select></Field>
            <Field label="المشروع"><input name="toProject" maxLength={150} /></Field>
            <Field label="موعد الإرجاع" hint="فارغ = نقل دائم"><input name="returnDue" type="date" /></Field>
            <Field label="تكلفة النقل"><input name="transportCost" type="number" min={0} step="any" /></Field>
            <Field label="ملاحظة"><input name="note" maxLength={500} placeholder="سطحة، ناقل…" /></Field>
            <Button type="submit" variant="primary" loading={busy}>تسجيل النقل</Button>
          </form>
        </Card>)}
      <DetailLayout
        main={<>
          {anomalyRows.length > 0 && <Alert tone="warn">{anomalyRows.length} صرف بقراءة غير منطقية أو استهلاك أعلى من المعيار. راجعها قبل اعتماد تكلفة الموقع.</Alert>}
          <Card flush title="الصرف من الخزانات" icon={Fuel} className="ds-list">
            <DataTable className="ds-table stack" rows={d.issues} rowKey={i => i.id} rowClass={i => i.anomaly ? 'sg-anom-row flag' : undefined} rowAttrs={i => ({ 'data-anomaly': i.anomalyCode ?? undefined })}
              empty={<EmptyState icon={Fuel} title="لا صرف لهذه المعدة بعد." text={`اختر «${e.name}» في خانة المعدة عند الصرف من خزان الموقع.`} />} columns={[
                { key: 'at', header: 'التاريخ', sm: 'lead', render: i => <CellText main={<DateCell iso={i.at} />} sub={i.source === 'direct' ? <>تزويد مباشر · <TripLink id={i.tripId} no={i.tripNo} /></> : i.tank ?? undefined} /> },
                { key: 'l', header: 'لترات', num: true, render: i => n0(i.liters) },
                { key: 'm', header: 'العداد', num: true, render: i => <CellText mainNum main={n0(i.meter)} sub={i.span != null ? `+${n0(i.span)}` : undefined} /> },
                { key: 'r', header: 'المعدل', num: true, render: i => <Rate rate={i.rate} norm={u.norm} unit={e.rateUnit} /> },
                { key: 'a', header: 'ملاحظة', sm: 'full', wrap: true, render: i => i.anomaly ? <span className="sg-anom"><TriangleExclamationPoint size={14} aria-hidden />{i.anomaly}</span> : <span className="sub">{[i.receivedBy, i.ref, i.note].filter(Boolean).join(' · ') || '—'}{!i.linked && i.source !== 'direct' && ' · بالاسم'}</span> },
              ]} />
          </Card>
          <Card flush title="النقل بين المواقع" icon={ArrowLeftRight} className="ds-list">
            <DataTable className="ds-table stack" rows={d.transfers} rowKey={t => t.id} rowClass={t => t.overdue ? 'flag' : undefined} rowAttrs={t => ({ 'data-transfer': t.open ? 'open' : t.isReturn ? 'return' : 'closed' })}
              empty="لم تُنقل المعدة بعد." columns={[
                { key: 'at', header: 'التاريخ', sm: 'lead', render: t => <CellText main={<DateCell iso={t.at} />} sub={t.isReturn ? 'إرجاع' : 'نقل'} /> },
                { key: 'ft', header: 'من ← إلى', render: t => <CellText main={`${t.from ?? '—'} ← ${t.to ?? '—'}`} sub={[t.fromProject, t.toProject].filter(Boolean).join(' ← ') || undefined} /> },
                { key: 'due', header: 'موعد الإرجاع', render: t => t.returnDue ? <CellText mainNum main={day(t.returnDue)} sub={t.returnedAt ? 'أُرجعت' : t.overdue ? `متأخرة ${t.daysLate} يوم` : undefined} /> : '—' },
                { key: 'c', header: 'تكلفة النقل', num: true, render: t => n0(t.transportCost) },
                { key: 'x', header: '', render: t => t.open && d.can.edit ? <Button size="sm" icon={Undo2} onClick={() => setMode({ ret: t.id })}>إرجاع</Button> : t.note ?? '' },
              ]} />
          </Card>
          {typeof mode === 'object' && (
            <Card title="إرجاع المعدة لموقعها" icon={Undo2}>
              <form className="sg-form" onSubmit={ev => giveBack(ev, mode.ret)} aria-label="إرجاع المعدة">
                <Field label="تكلفة نقل الإرجاع"><input name="transportCost" type="number" min={0} step="any" /></Field>
                <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
                <Button type="submit" variant="primary" loading={busy}>تسجيل الإرجاع</Button><Button onClick={() => setMode('')}>إلغاء</Button>
              </form>
            </Card>)}
        </>}
        aside={<>
          <AsidePanel title="رمز المعدة">
            <div className="sg-qr"><img src={qrDataUrl(eqQr(e.code), 4)} alt={`QR ${e.code}`} /><div><b className="num">{e.code}</b><div className="sub">{e.type}</div>
              <Button size="sm" variant="quiet" icon={Printer} to={`/equipment/labels?ids=${e.id}`}>طباعة</Button></div></div>
          </AsidePanel>
          <AsidePanel title="البيانات">
            <FactList items={[
              { k: 'الموقع', v: e.site ? <Link to={`/sites/${e.customerId}`}>{e.site}</Link> : '—' }, e.project ? { k: 'المشروع', v: e.project } : null,
              { k: 'العداد', v: e.meterLabel }, e.operator ? { k: 'المشغّل', v: e.operator } : null,
              { k: 'المعيار', v: u.norm != null ? <span className="num">{n0(u.norm)} {e.rateUnit}</span> : '—' },
              { k: 'سُجّلت', v: <DateCell iso={e.createdAt} time={false} /> },
            ]} />
          </AsidePanel>
        </>} />
      {mode === 'edit' && <EquipmentForm types={types.data?.types ?? []} item={row} onClose={() => setMode('')} />}
    </div>
  )
}

export function EquipmentLabels() {
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const ids = new Set((sp.get('ids') ?? '').split(',').filter(Boolean))
  const q = useQuery({ queryKey: ['equipment', 'list', ''], queryFn: () => api<{ rows: EqRow[] }>('/api/equipment') })
  const rows = (q.data?.rows ?? []).filter(r => ids.has(r.id))
  return (
    <>
      <PageHeader className="noprint" title="ملصقات المعدات" icon={QrCode} crumbs={[{ label: 'سجل المعدات', to: '/equipment' }]}
        subtitle="ملصق QR لكل معدة يحمل رمزها؛ يُلصق قرب العداد ويقرؤه الماسح عند الصرف."
        actions={<><Button variant="quiet" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button><Button variant="primary" icon={Printer} disabled={!rows.length} onClick={() => window.print()}>طباعة ({rows.length})</Button></>} />
      {q.isLoading && <div className="noprint"><Skeleton lines={3} h={96} gap={10} /></div>}
      {!q.isLoading && rows.length === 0 && <div className="noprint"><Alert tone="info">لم تُحدَّد معدات.</Alert></div>}
      <div className="labels">
        {rows.map(r => (
          <div className="label" key={r.id} data-label={eqQr(r.code)}>
            <img src={qrDataUrl(eqQr(r.code), 3)} alt={`QR ${r.code}`} />
            <div><b className="num">{r.code}</b><div>{r.name}</div><div className="sub">{r.type} · {r.meterLabel}</div><div className="sub">{r.site ?? ''}</div></div>
          </div>))}
      </div>
    </>
  )
}
