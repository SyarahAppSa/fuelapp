// «سجل التوقف» and «مركز تكلفة المشروع» (nav group «المشاريع»).
// Downtime: every stop of a project team or piece of equipment (start, end — open until closed —, reason from a list + free text, estimated cost,
// optional trip, attachment); the report ranks reasons by frequency and hours and totals hours / cost per contract (Excel: Export: Edit).
// Cost center: one page per project contract — revenue and costs of its trips (each figure recorded or estimated), fuel issued from the project
// site tanks, downtime cost, certificates with their invoice and collection; Excel with the same numbers. Server: Controllers/ProjectOpsControllers.cs.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChartNoAxesCombined, CircleDollarSign, Clock, FileSpreadsheet, Fuel, Paperclip, PauseCircle, Pencil, Plus, Receipt, Timer, TriangleAlert, Upload } from 'lucide-react'
import { api, can, download, post, upload } from '../api'
import { useMe } from '../App'
import { TripLink, useVehicles } from '../ui'
import {
  AsidePanel, Badge, Button, Card, CellText, DataTable, DateFilter, EmptyState, FactList, Field, InsightCard, KpiRow, ListCard, Modal, PageHeader, RankBars, StatStrip, StatTile,
  Tabs, Toolbar, shortDate, useToast, ExportButton, type Column,
} from '../ds'
import { Fig, type Figure } from '../sales'
import './projects.css'

const money = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (v?: number | null, d = 2) => v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: d })
const ksaToday = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
const ksaMonthStart = () => ksaToday().slice(0, 8) + '01'
/** ISO instant → the KSA wall-clock value of a datetime-local input, and back. */
const toLocal = (iso?: string | null) => iso ? new Date(Date.parse(iso) + 3 * 3600e3).toISOString().slice(0, 16) : ''
const fromLocal = (v: string) => v ? new Date(`${v}:00+03:00`).toISOString() : null

interface ContractRow { id: string; no: string; title: string; customerName: string; status: string; statusLabel: string }
const useContracts = () => useQuery({ queryKey: ['contracts'], queryFn: () => api<ContractRow[]>('/api/contracts') })


// ═════════════════════════════════════ «سجل التوقف» ═════════════════════════════════════
const REASONS: Record<string, string> = {
  Weather: 'الطقس', Breakdown: 'عطل معدة', SiteNotReady: 'الموقع غير جاهز', Permits: 'التصاريح', SupplyShortage: 'نقص التوريد',
  ClientInstruction: 'تعليمات العميل', Accident: 'حادث', Other: 'أخرى',
}
interface DowntimeRow {
  id: string; no: string; contractId: string; contractNo?: string; contractTitle?: string; start: string; end?: string | null; open: boolean; hours: number
  subject: 'Team' | 'Equipment'; subjectLabel: string; subjectName: string; vehicleId?: string | null; reason: string; reasonLabel: string; reasonText?: string | null
  estimatedCost: number; tripId?: string | null; tripNo?: string | null; createdAt: string; createdBy?: string; files: number
}
interface DowntimeReport {
  summary: { count: number; open: number; hours: number; cost: number }
  reasons: { reason: string; label: string; count: number; hours: number; cost: number; share: number; details: string[] }[]
  contracts: { contractId: string; contractNo?: string; contractTitle?: string; customer?: string; count: number; open: number; hours: number; cost: number; topReason: string }[]
}

export function Downtime() {
  const { data: me } = useMe()
  const editor = can(me, 'Sales', 'Edit') || can(me, 'Ops', 'Edit')
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'log', contractId = sp.get('contractId') ?? '', reason = sp.get('reason') ?? ''
  const from = sp.get('from') ?? ksaMonthStart(), to = sp.get('to') ?? ksaToday()
  const set = (k: Record<string, string>) => { const n = new URLSearchParams(sp); for (const [a, b] of Object.entries(k)) { if (b) n.set(a, b); else n.delete(a) } setSp(n, { replace: true }) }
  const qs = `contractId=${contractId}&from=${from}&to=${to}`
  const contracts = useContracts()
  const list = useQuery({ queryKey: ['downtime', qs, reason], queryFn: () => api<DowntimeRow[]>(`/api/downtime?${qs}${reason ? `&reason=${reason}` : ''}`) })
  const report = useQuery({ queryKey: ['downtime-report', qs], queryFn: () => api<DowntimeReport>(`/api/downtime/report?${qs}`) })
  const [edit, setEdit] = useState<DowntimeRow | 'new' | null>(null)
  const s = report.data?.summary
  const cols: Column<DowntimeRow>[] = [
    { key: 'no', header: 'التوقف', sm: 'lead', render: r => <CellText main={<span className="num">{r.no}</span>} sub={r.contractNo} /> },
    { key: 'when', header: 'المدة', render: r => <CellText main={<span className="num">{shortDate(r.start)} ← {r.open ? <Badge tone="warn" dot>مفتوح</Badge> : shortDate(r.end)}</span>} sub={<span className="num" data-hours={r.hours}>{num(r.hours)} ساعة</span>} /> },
    { key: 'subj', header: 'الفريق / المعدة', render: r => <CellText main={r.subjectName} sub={r.subjectLabel} /> },
    { key: 'reason', header: 'السبب', wrap: true, render: r => <CellText main={<span data-reason={r.reason}>{r.reasonLabel}</span>} sub={r.reasonText} /> },
    { key: 'cost', header: 'التكلفة التقديرية', num: true, render: r => money(r.estimatedCost) },
    { key: 'trip', header: 'الرحلة', render: r => <TripLink id={r.tripId} no={r.tripNo} /> },
    { key: 'files', header: 'مرفقات', num: true, render: r => r.files ? <span><Paperclip size={13} aria-hidden /> {r.files}</span> : '—' },
    { key: 'e', header: <span className="sr">تعديل</span>, smLabel: 'تعديل', render: r => editor ? <Button size="sm" variant="quiet" icon={Pencil} onClick={e => { e.stopPropagation(); setEdit(r) }}>تعديل</Button> : null },
  ]
  const filters = <Toolbar end={<><span className="ds-count num">{tab === 'log' ? list.data?.length ?? 0 : s?.count ?? 0}</span>
    <ExportButton title="سجل التوقف" file={`سجل التوقف ${from} ${to}`} href={`/api/downtime/report?${qs}&format=xlsx`} /></>}>
    <select aria-label="العقد" value={contractId} onChange={e => set({ contractId: e.target.value })}><option value="">كل العقود</option>
      {contracts.data?.map(c => <option key={c.id} value={c.id}>{c.no} · {c.title}</option>)}</select>
    {tab === 'log' && <select aria-label="السبب" value={reason} onChange={e => set({ reason: e.target.value })}><option value="">كل الأسباب</option>
      {Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
    <DateFilter from={from} to={to} onChange={r => set(r)} />
  </Toolbar>
  return (
    <div className="pj">
      <PageHeader title="سجل التوقف" icon={PauseCircle} subtitle="توقفات فرق المشاريع ومعداتها: المدة والسبب والتكلفة التقديرية، وأكثر الأسباب تكرارًا لكل عقد."
        actions={<>
          {editor && <Button variant="primary" icon={Plus} data-act="add-downtime" onClick={() => setEdit('new')}>تسجيل توقف</Button>}
        </>} />
      <KpiRow loading={report.isLoading} items={[
        { key: 'count', label: 'مرات التوقف', value: s?.count, icon: PauseCircle, sub: s?.open ? `${s.open} مفتوح الآن` : 'لا توقف مفتوح', tone: s?.open ? 'warn' : '' },
        { key: 'hours', label: 'ساعات التوقف', value: s ? num(s.hours) : null, unit: 'ساعة', icon: Timer },
        { key: 'cost', label: 'التكلفة التقديرية', value: s ? money(s.cost) : null, unit: 'ر.س', icon: CircleDollarSign },
        { key: 'top', label: 'أكثر الأسباب تكرارًا', value: report.data?.reasons[0]?.label ?? '—', icon: TriangleAlert, sub: report.data?.reasons[0] ? `${report.data.reasons[0].count} مرة · ${num(report.data.reasons[0].hours)} ساعة` : undefined },
      ]} />
      <Tabs label="العرض" value={tab} onChange={k => set({ tab: k === 'log' ? '' : k })} items={[{ key: 'log', label: 'السجل', count: list.data?.length }, { key: 'report', label: 'التقرير' }]} />
      {tab === 'log' ? (
        <ListCard toolbar={filters}>
          <DataTable className="ds-table stack" columns={cols} rows={list.data} rowKey={r => r.id} loading={list.isLoading} error={list.error}
            onRowClick={r => editor && setEdit(r)} rowAttrs={r => ({ 'data-no': r.no })} rowClass={r => r.open ? 'warnrow' : undefined}
            empty={<EmptyState icon={PauseCircle} title="لا توقفات في الفترة" text={editor ? 'سجّل التوقف عند حدوثه، واتركه مفتوحًا حتى يعود العمل.' : undefined} />} />
        </ListCard>
      ) : (
        <>
          <ListCard toolbar={filters}><div /></ListCard>
          <div className="pj-ins">
            <InsightCard title="أكثر الأسباب تكرارًا" meta="عدد المرات">
              <RankBars points={(report.data?.reasons ?? []).map(r => ({ key: r.reason, label: r.label, value: r.count }))} max={8} unit="مرة" empty="لا توقفات في الفترة." />
            </InsightCard>
            <InsightCard title="الساعات حسب السبب" meta="ساعة">
              <RankBars points={[...(report.data?.reasons ?? [])].sort((a, b) => b.hours - a.hours).map(r => ({ key: r.reason, label: r.label, value: r.hours }))} max={8} unit="ساعة" fmtValue={v => num(v, 1)} empty="لا توقفات في الفترة." />
            </InsightCard>
          </div>
          <Card flush title="الأسباب" icon={TriangleAlert}>
            <DataTable className="ds-table stack" rows={report.data?.reasons} rowKey={r => r.reason} loading={report.isLoading} rowAttrs={r => ({ 'data-reason': r.reason })} empty="لا توقفات في الفترة."
              columns={[
                { key: 'l', header: 'السبب', sm: 'lead', render: r => <CellText main={r.label} sub={r.details.join('، ') || undefined} /> },
                { key: 'c', header: 'المرات', num: true, render: r => r.count },
                { key: 'h', header: 'الساعات', num: true, render: r => num(r.hours) },
                { key: 's', header: 'نسبة الساعات', num: true, render: r => `${num(r.share, 1)}%` },
                { key: 'm', header: 'التكلفة التقديرية', num: true, render: r => money(r.cost) },
              ]} />
          </Card>
          <Card flush title="حسب العقد" icon={Clock}>
            <DataTable className="ds-table stack" rows={report.data?.contracts} rowKey={r => r.contractId} loading={report.isLoading} empty="لا توقفات في الفترة."
              columns={[
                { key: 'n', header: 'العقد', sm: 'lead', render: r => <CellText main={<Link className="num" to={`/projects/cost-centers/${r.contractId}`}>{r.contractNo}</Link>} sub={r.contractTitle} /> },
                { key: 'c', header: 'المرات', num: true, render: r => <>{r.count}{r.open ? <Badge tone="warn">{r.open} مفتوح</Badge> : null}</> },
                { key: 'h', header: 'الساعات', num: true, render: r => num(r.hours) },
                { key: 'm', header: 'التكلفة', num: true, render: r => money(r.cost) },
                { key: 't', header: 'أكثر الأسباب', render: r => r.topReason },
              ]} />
          </Card>
        </>
      )}
      {edit && <DowntimeModal entry={edit === 'new' ? null : edit} contracts={contracts.data ?? []} defaultContract={contractId}
        onClose={() => setEdit(null)} onSaved={() => { list.refetch(); report.refetch() }} />}
    </div>
  )
}

interface Lookups { orders: { id: string; no: string; trips: { id: string; no: string; status: string }[] }[] }
interface FileRow { id: string; fileName: string; contentType: string; size: number; uploadedAt: string; by?: string }

function DowntimeModal({ entry, contracts, defaultContract, onClose, onSaved }: { entry: DowntimeRow | null; contracts: ContractRow[]; defaultContract: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const vehicles = useVehicles()
  const [contractId, setContractId] = useState(entry?.contractId ?? defaultContract)
  const [subject, setSubject] = useState(entry?.subject ?? 'Equipment')
  const [reason, setReason] = useState(entry?.reason ?? 'Breakdown')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<DowntimeRow | null>(entry)
  const look = useQuery({ queryKey: ['project-lookups', contractId], enabled: !!contractId, queryFn: () => api<Lookups>(`/api/contracts/${contractId}/items/lookups`) })
  const detail = useQuery({ queryKey: ['downtime', saved?.id], enabled: !!saved, queryFn: () => api<{ files: FileRow[] }>(`/api/downtime/${saved!.id}`) })
  const trips = look.data?.orders.flatMap(o => o.trips.map(t => ({ ...t, orderNo: o.no }))) ?? []
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = {
      contractId, start: fromLocal(String(f.get('start'))), end: fromLocal(String(f.get('end') ?? '')), subject, subjectName: f.get('subjectName'), vehicleId: f.get('vehicleId') || null,
      reason, reasonText: f.get('reasonText') || null, estimatedCost: Number(f.get('estimatedCost') || 0), tripId: f.get('tripId') || null,
    }
    setBusy(true); setError('')
    try {
      const r = saved ? await api<DowntimeRow>(`/api/downtime/${saved.id}`, { method: 'PUT', body: JSON.stringify(body) }) : await post<DowntimeRow>('/api/downtime', body)
      setSaved(r); onSaved(); toast({ tone: 'ok', text: saved ? `حُفظ ${r.no}` : `سُجل التوقف ${r.no} — يمكنك إرفاق صورة أو مستند` })
      if (saved) onClose()
    } catch (x) { setError((x as Error).message) } finally { setBusy(false) }
  }
  const attach = async (file?: File | null) => {
    if (!file || !saved) return
    const fd = new FormData(); fd.append('file', file)
    setBusy(true); setError('')
    try { await upload(`/api/downtime/${saved.id}/files`, fd); detail.refetch(); onSaved(); toast({ tone: 'ok', text: 'أُرفق الملف' }) } catch (x) { setError((x as Error).message) } finally { setBusy(false) }
  }
  return <Modal open onClose={onClose} title={saved ? `التوقف ${saved.no}` : 'تسجيل توقف'} width={680}
    actions={<><Button type="submit" form="dt-form" variant="primary" loading={busy} data-act="save-downtime">{saved ? 'حفظ' : 'تسجيل'}</Button><Button onClick={onClose}>{saved && !entry ? 'تم' : 'إلغاء'}</Button></>}>
    <form id="dt-form" onSubmit={submit} className="ds-stack" aria-label="التوقف">
      <div className="ds-form-grid">
        <Field label="العقد" required><select name="contractId" required value={contractId} onChange={e => setContractId(e.target.value)}>
          <option value="">— اختر العقد —</option>{contracts.map(c => <option key={c.id} value={c.id}>{c.no} · {c.title}</option>)}</select></Field>
        <Field label="البداية (توقيت السعودية)" required><input type="datetime-local" name="start" required defaultValue={toLocal(entry?.start) || toLocal(new Date().toISOString())} /></Field>
        <Field label="النهاية" hint="اتركها فارغة ما دام التوقف مستمرًا"><input type="datetime-local" name="end" defaultValue={toLocal(entry?.end)} /></Field>
        <Field label="المتوقف" required><select name="subject" value={subject} onChange={e => setSubject(e.target.value as 'Team' | 'Equipment')}><option value="Equipment">معدة</option><option value="Team">فريق</option></select></Field>
        <Field label={subject === 'Team' ? 'اسم الفريق' : 'اسم المعدة'} required><input name="subjectName" required minLength={2} maxLength={100} defaultValue={entry?.subjectName} placeholder={subject === 'Team' ? 'فريق التفريغ' : 'مضخة 2'} /></Field>
        {subject === 'Equipment' && <Field label="الشاحنة (إن كانت المعدة شاحنة)"><select name="vehicleId" defaultValue={entry?.vehicleId ?? ''}><option value="">—</option>
          {vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>}
        <Field label="السبب" required><select name="reason" value={reason} onChange={e => setReason(e.target.value)}>{Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="تفاصيل السبب" required={reason === 'Other'}><input name="reasonText" maxLength={500} required={reason === 'Other'} defaultValue={entry?.reasonText ?? ''} /></Field>
        <Field label="التكلفة التقديرية (ر.س)"><input type="number" name="estimatedCost" min={0} step="0.01" defaultValue={entry?.estimatedCost ?? 0} /></Field>
        <Field label="الرحلة المتأثرة"><select name="tripId" defaultValue={entry?.tripId ?? ''}><option value="">—</option>
          {trips.map(t => <option key={t.id} value={t.id}>{t.no} · {t.orderNo}</option>)}</select></Field>
      </div>
      {saved && <div className="pj-files-box">
        <b>المرفقات</b>
        <ul className="pj-files">{detail.data?.files.map(f => <li key={f.id}><Paperclip size={14} aria-hidden />
          <button type="button" className="linklike" onClick={() => download(`/api/downtime/${saved.id}/files/${f.id}`, f.fileName)}>{f.fileName}</button>
          <span className="sub">{f.by} · {shortDate(f.uploadedAt)}</span></li>)}
          {detail.data && detail.data.files.length === 0 && <li className="sub">لا مرفقات بعد (صورة العطل، خطاب العميل…).</li>}</ul>
        <label className="btn sm"><Upload size={14} aria-hidden /> إرفاق صورة أو PDF<input type="file" hidden accept="image/*,application/pdf" data-act="attach" onChange={e => attach(e.target.files?.[0])} /></label>
      </div>}
      {error && <div className="err" role="alert">{error}</div>}
    </form>
  </Modal>
}

// ═════════════════════════════════════ «مركز تكلفة المشروع» ═════════════════════════════════════
interface CostSummary {
  trips: number; tripRevenue: number; otherRevenue: number; revenue: number; carrierCost: number; diesel: number; allowance: number; otherCost: number; tripCosts: number
  downtimeCost: number; downtimeHours: number; totalCost: number; profit: number; margin: number | null; estimated: boolean; fuelIssued: number
  certClaimed: number; certApproved: number; invoiced: number; collected: number; outstanding: number
}
interface CostTrip { tripId: string; tripNo: string; date: string; status: string; site: string; orderNo?: string; carrier?: string; qty: number; revenue: Figure; carrierCost: Figure; diesel: Figure; allowance: Figure; otherCost: number; costs: number; profit: number }
interface CostCenter {
  contract: { id: string; no: string; title: string; customerName: string; from: string; to?: string; statusLabel: string }; from?: string; to?: string
  summary: CostSummary; trips: CostTrip[]
  fuel: { site: string; tank: string; equipment: string; issues: number; liters: number; lastAt?: string }[]
  downtime: { reason: string; count: number; hours: number; cost: number }[]
  certificates: { id: string; no: string; periodFrom: string; periodTo: string; status: string; claimed: number; approved: number; invoiceNo?: string; invoiceStatus?: string; invoiced: number; collected: number }[]
  orderInvoices: { id: string; no: string; orderNo?: string; status: string; total: number; collected: number }[]
}

const Margin = ({ m }: { m: number | null }) => m == null ? <span className="sub">—</span> : <b className={`num ${m < 0 ? 'pj-negm' : ''}`}>{m}%</b>

export function CostCenters() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['cost-centers'], queryFn: () => api<(ContractRow & { summary: CostSummary })[]>('/api/projects/cost-centers') })
  const cols: Column<ContractRow & { summary: CostSummary }>[] = [
    { key: 'no', header: 'العقد', sm: 'lead', render: c => <CellText main={<Link to={`/projects/cost-centers/${c.id}`} className="num">{c.no}</Link>} sub={`${c.title} · ${c.customerName}`} /> },
    { key: 'rev', header: 'الإيراد', num: true, render: c => money(c.summary.revenue) },
    { key: 'cost', header: 'التكلفة', num: true, render: c => money(c.summary.totalCost) },
    { key: 'profit', header: 'الصافي', num: true, render: c => <b className={c.summary.profit < 0 ? 'pj-negm' : ''}>{money(c.summary.profit)}</b> },
    { key: 'm', header: 'الهامش', num: true, render: c => <Margin m={c.summary.margin} /> },
    { key: 'inv', header: 'المفوتر', num: true, render: c => money(c.summary.invoiced) },
    { key: 'col', header: 'المحصّل', num: true, render: c => money(c.summary.collected) },
    { key: 'out', header: 'المتبقي', num: true, render: c => money(c.summary.outstanding) },
  ]
  return (
    <div className="pj">
      <PageHeader title="مراكز تكلفة المشاريع" icon={ChartNoAxesCombined} subtitle="لكل عقد مشروع: إيراد الرحلات والمستخلصات، تكاليف النقل والديزل ومستحقات السائقين، الوقود المصروف من خزانات الموقع، تكلفة التوقف، والمفوتر والمحصّل." />
      <Card flush title="العقود" icon={ChartNoAxesCombined} actions={<ExportButton title="مراكز تكلفة المشاريع" path="/api/projects/cost-centers" columns={[
        { path: 'no', label: 'العقد' }, { path: 'title', label: 'العنوان' }, { path: 'customerName', label: 'العميل' }, { path: 'statusLabel', label: 'الحالة' },
        { path: 'summary.revenue', label: 'الإيراد', type: 'money', sum: true }, { path: 'summary.totalCost', label: 'التكلفة', type: 'money', sum: true }, { path: 'summary.profit', label: 'الصافي', type: 'money', sum: true },
        { path: 'summary.margin', label: 'الهامش %', type: 'number' }, { path: 'summary.invoiced', label: 'المفوتر', type: 'money', sum: true }, { path: 'summary.collected', label: 'المحصّل', type: 'money', sum: true },
        { path: 'summary.outstanding', label: 'المتبقي', type: 'money', sum: true }]} />}><DataTable className="ds-table stack" columns={cols} rows={q.data} rowKey={c => c.id} loading={q.isLoading} error={q.error} onRowClick={c => nav(`/projects/cost-centers/${c.id}`)}
        rowAttrs={c => ({ 'data-no': c.no })} empty={<EmptyState icon={ChartNoAxesCombined} title="لا توجد عقود مشاريع" text="يظهر العقد هنا بعد إضافة بنوده أو ربط طلباته." />} /></Card>
    </div>
  )
}

export function CostCenterView() {
  const { id = '' } = useParams()
  const [sp, setSp] = useSearchParams()
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  const qs = from || to ? `from=${from}&to=${to}` : ''
  const q = useQuery({ queryKey: ['cost-center', id, qs], queryFn: () => api<CostCenter>(`/api/projects/${id}/cost-center?${qs}`) })
  const crumbs = [{ label: 'مراكز تكلفة المشاريع', to: '/projects/cost-centers' }]
  if (!q.data) return <div className="pj"><PageHeader title="مركز تكلفة المشروع" icon={ChartNoAxesCombined} crumbs={crumbs} />{q.error && <div className="err" role="alert">{(q.error as Error).message}</div>}</div>
  const d = q.data, s = d.summary
  const tripCols: Column<CostTrip>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: t => <CellText main={<TripLink id={t.tripId} no={t.tripNo} />} sub={`${t.date} · ${t.orderNo ?? ''}`} /> },
    { key: 'site', header: 'الموقع', wrap: true, render: t => <CellText main={t.site} sub={t.carrier} /> },
    { key: 'qty', header: 'الكمية', num: true, render: t => num(t.qty, 0) },
    { key: 'rev', header: 'الإيراد', num: true, render: t => <Fig f={t.revenue} strong /> },
    { key: 'car', header: 'الناقل', num: true, render: t => <Fig f={t.carrierCost} /> },
    { key: 'die', header: 'الديزل', num: true, render: t => <Fig f={t.diesel} /> },
    { key: 'alw', header: 'مستحق السائق', num: true, render: t => <Fig f={t.allowance} /> },
    { key: 'oth', header: 'أخرى', num: true, render: t => money(t.otherCost) },
    { key: 'p', header: 'الربح', num: true, render: t => <b className={t.profit < 0 ? 'pj-negm' : ''}>{money(t.profit)}</b> },
  ]
  return (
    <div className="pj">
      <PageHeader title={`مركز تكلفة ${d.contract.no}`} icon={ChartNoAxesCombined} crumbs={crumbs}
        subtitle={<>{d.contract.title} · {d.contract.customerName} · {d.contract.statusLabel} · <Link to={`/contracts/${d.contract.id}?tab=items`}>بنود العقد</Link> · <Link to={`/projects/downtime?contractId=${d.contract.id}&tab=report`}>سجل التوقف</Link></>}
        actions={<ExportButton title={`مركز تكلفة ${d.contract.no}`} href={`/api/projects/${id}/cost-center?${qs}&format=xlsx`} />} />
      <ListCard toolbar={<Toolbar end={from || to ? <Button size="sm" variant="quiet" onClick={() => setSp({}, { replace: true })}>كل المدة</Button> : <span className="sub">كل مدة العقد</span>}>
        <DateFilter from={from || d.contract.from} to={to || ksaToday()} onChange={r => setSp(r, { replace: true })} /></Toolbar>}><div /></ListCard>
      <StatStrip label="خلاصة المشروع" min={165}>
        <StatTile label="الإيراد" value={money(s.revenue)} unit="ر.س" icon={Receipt} sub={`الرحلات ${money(s.tripRevenue)} · إنجاز وأوامر تغيير ${money(s.otherRevenue)}`} data-sum="revenue" />
        <StatTile label="التكلفة" value={money(s.totalCost)} unit="ر.س" icon={CircleDollarSign} sub={`الرحلات ${money(s.tripCosts)} · التوقف ${money(s.downtimeCost)}`} data-sum="cost" />
        <StatTile label="صافي المشروع" value={money(s.profit)} unit="ر.س" tone={s.profit < 0 ? 'crit' : 'ok'} sub={s.margin == null ? undefined : `الهامش ${s.margin}%${s.estimated ? ' · يشمل تقديرات' : ''}`} data-sum="profit" />
        <StatTile label="المفوتر" value={money(s.invoiced)} unit="ر.س" sub={`المعتمد في المستخلصات ${money(s.certApproved)}`} data-sum="invoiced" />
        <StatTile label="المحصّل" value={money(s.collected)} unit="ر.س" tone="ok" sub={`المتبقي ${money(s.outstanding)}`} data-sum="collected" />
      </StatStrip>
      <div className="pj-split">
        <Card title="التكاليف" icon={CircleDollarSign} sub={s.estimated ? 'الأرقام المظللة تقديرية (سعر أو تعرفة أو متوسط)؛ البقية من مستندات.' : 'كل الأرقام من مستندات مسجلة.'}>
          <FactList items={[
            { k: 'الناقلون', v: <span className="num">{money(s.carrierCost)}</span> },
            { k: 'الديزل', v: <span className="num">{money(s.diesel)}</span> },
            { k: 'مستحقات السائقين', v: <span className="num">{money(s.allowance)}</span> },
            { k: 'رسوم وتكاليف أخرى', v: <span className="num">{money(s.otherCost)}</span> },
            { k: 'التوقف (تقديري)', v: <span className="num">{money(s.downtimeCost)} · {num(s.downtimeHours)} ساعة</span> },
            { k: 'الإجمالي', v: <b className="num">{money(s.totalCost)}</b> },
          ]} />
        </Card>
        <AsidePanel title="الوقود من خزانات الموقع">
          <div className="pj-big"><Fuel size={18} aria-hidden /> <b className="num" data-sum="fuel">{num(s.fuelIssued, 0)}</b> لتر مصروف للمعدات</div>
          <ul className="pj-files">{d.fuel.slice(0, 6).map((f, i) => <li key={i}><b>{f.equipment}</b><span className="num">{num(f.liters, 0)} لتر</span><span className="sub">{f.tank} · {f.issues} مرة</span></li>)}
            {d.fuel.length === 0 && <li className="sub">لا صرف من خزانات مواقع المشروع في الفترة.</li>}</ul>
        </AsidePanel>
      </div>
      <Card flush title={`الرحلات (${d.trips.length})`} icon={Receipt}>
        <DataTable className="ds-table stack" columns={tripCols} rows={d.trips} rowKey={t => t.tripId} rowAttrs={t => ({ 'data-trip': t.tripNo })} empty="لا رحلات للعقد في الفترة." />
      </Card>
      <Card flush title="المستخلصات والفواتير" icon={FileSpreadsheet}>
        <DataTable className="ds-table stack" rows={[...d.certificates.map(c => ({ ...c, kind: 'c' as const })), ...d.orderInvoices.map(i => ({ ...i, kind: 'o' as const }))]} rowKey={r => r.id}
          empty="لا مستخلصات ولا فواتير بعد." columns={[
            { key: 'n', header: 'المستند', sm: 'lead', render: r => r.kind === 'c' ? <CellText main={<Link className="num" to={`/projects/certificates/${r.id}`}>{r.no}</Link>} sub={`مستخلص ${r.periodFrom} ← ${r.periodTo} · ${r.status}`} />
              : <CellText main={<span className="num">{r.no}</span>} sub={`فاتورة الطلب ${r.orderNo ?? ''} · ${r.status}`} /> },
            { key: 'cl', header: 'المطالب / المعتمد', num: true, render: r => r.kind === 'c' ? <CellText main={money(r.approved)} sub={`من ${money(r.claimed)}`} /> : '—' },
            { key: 'inv', header: 'الفاتورة', render: r => r.kind === 'c' ? (r.invoiceNo ? <CellText main={<span className="num">{r.invoiceNo}</span>} sub={r.invoiceStatus} /> : <span className="sub">لم تُفوتر</span>) : <span className="sub">—</span> },
            { key: 't', header: 'الإجمالي', num: true, render: r => money(r.kind === 'c' ? r.invoiced : r.total) },
            { key: 'p', header: 'المحصّل', num: true, render: r => money(r.collected) },
          ]} />
      </Card>
      <Card flush title="التوقف حسب السبب" icon={PauseCircle}>
        <DataTable className="ds-table stack" rows={d.downtime} rowKey={r => r.reason} empty="لا توقفات مسجلة في الفترة." columns={[
          { key: 'r', header: 'السبب', sm: 'lead', render: r => r.reason },
          { key: 'c', header: 'المرات', num: true, render: r => r.count },
          { key: 'h', header: 'الساعات', num: true, render: r => num(r.hours) },
          { key: 'm', header: 'التكلفة', num: true, render: r => money(r.cost) },
        ]} />
      </Card>
    </div>
  )
}
