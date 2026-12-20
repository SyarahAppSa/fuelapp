// «مركز الخدمة»: the workshop serving EXTERNAL customers' vehicles — check-in with photos, diagnosis, estimate → customer approval →
// work (technician time, parts from the warehouse, external work) → quality check → delivery and invoice; customers and their vehicles;
// master data (brands, models, colours, fault codes, locations, technicians, service types); reports.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Camera, CarFront, ChartColumn, ClipboardCheck, Plus, Settings2, Trash2, UserRound } from 'lucide-react'
import { blobUrl, upload } from '../api'
import { Alert, Button, Card, CellText, DataTable, DateCell, EmptyState, ExportButton, Field, PageHeader, Skeleton, StatStrip, StatTile, Tabs, xcols, type Column } from '../ds'
import { EInvoiceCard } from '../pages/EInvoicing'
import { DocPage, FormModal, LinesCard, LinesEditor, ListPage, NoteModal, St, blankLine, day, fn, fv, n2, sar, today, useAct, useItems, useJ, type EdLine } from './kit'

const C = 'مركز الخدمة'
interface MPick { id: string; code: string; name: string; parentId?: string | null }
interface WsMeta {
  brands: MPick[]; models: MPick[]; colors: MPick[]; faults: MPick[]; locations: MPick[]
  technicians: { id: string; name: string; specialty?: string | null }[]; serviceTypes: { id: string; code: string; name: string; labourRate: number; stdHours: number }[]
  warehouses: { id: string; name: string }[]; stages: { value: string; label: string }[]; kinds: { value: string; label: string }[]
  fuelLevels: string[]; approvalMethods: string[]; vatRate: number; can: { edit: boolean; cost: boolean; export: boolean }
}
const useMeta = () => useJ<WsMeta>('/api/workshop/meta')
interface Line { lineNo: number; kind: 'Labour' | 'Part' | 'External'; kindLabel: string; serviceTypeId?: string | null; catalogId?: string | null; description: string; qty: number; unitPrice: number; amount: number }
interface WsJob {
  id: string; no: string; location: string; customerId: string; customer: string; customerPhone?: string | null; customerVatNo?: string | null; vehicleId: string; plate: string; vehicle: string
  checkInAt: string; km?: number | null; fuelLevel?: string | null; complaint: string; faultCodeIds: string[]; faults: string[]; diagnosis?: string | null; technicianId?: string | null; technician: string
  stage: string; stageLabel: string; promisedDate?: string | null; lines: Line[]; vatRate: number; subtotal: number; vat: number; total: number
  approvedBy?: string | null; approvalMethod?: string | null; approvedAt?: string | null; approvedTotal?: number | null; declineReason?: string | null
  time: { technician: string; hours: number; date: string; note?: string | null; cost?: number | null }[]
  parts: { code: string; name: string; qty: number; at: string; unitCost?: number | null; cost?: number | null }[]
  external: { vendor: string; description: string; invoiceNo?: string | null; cost?: number | null }[]
  photos: { attachmentId: string; kind: string; note?: string | null }[]; hours: number; qcAt?: string | null; qcBy?: string | null; qcNote?: string | null; qcFailures: number
  deliveredAt?: string | null; deliveredTo?: string | null; deliveryKm?: number | null; invoiceNo?: string | null; invoiceDate?: string | null; createdBy: string; cancelReason?: string | null
  revenue?: number | null; costTotal?: number | null; margin?: number | null; marginPct?: number | null
}
const STAGE_TONE: Record<string, string> = { Approved: 'CustomerApproved', Declined: 'CustomerDeclined' }
const Stage = ({ j }: { j: { stage: string; stageLabel: string } }) => <St s={STAGE_TONE[j.stage] ?? j.stage} label={j.stageLabel} />

const jobCols: Column<WsJob>[] = [
  { key: 'no', header: 'أمر الخدمة', sm: 'lead', render: j => <CellText strong main={<Link to={`/workshop/jobs/${j.id}`}>{j.no}</Link>} sub={`${j.plate} · ${j.vehicle}`} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'plate', label: 'اللوحة' }, { path: 'vehicle', label: 'المركبة' }] },
  { key: 'c', header: 'العميل', render: j => <CellText main={j.customer} sub={j.customerPhone ?? undefined} />, x: [{ path: 'customer', label: 'العميل' }, { path: 'customerPhone', label: 'الجوال' }] },
  { key: 'at', header: 'الاستلام', render: j => <DateCell iso={j.checkInAt} />, x: [{ path: 'checkInAt', label: 'الاستلام', type: 'datetime' }, { path: 'promisedDate', label: 'الموعد', type: 'date' }] },
  { key: 'p', header: 'الشكوى', sm: 'full', render: j => <CellText main={j.complaint} sub={j.technician || undefined} />, x: [{ path: 'complaint', label: 'الشكوى' }, { path: 'technician', label: 'الفني' }] },
  { key: 't', header: 'الإجمالي', num: true, render: j => <CellText mainNum main={sar(j.total)} sub={j.invoiceNo ?? undefined} />, x: [{ path: 'total', label: 'الإجمالي', type: 'money', sum: true }, { path: 'invoiceNo', label: 'الفاتورة' }] },
  { key: 's', header: 'المرحلة', render: j => <Stage j={j} />, x: { path: 'stageLabel', label: 'المرحلة' } },
]

/* ── jobs ───────────────────────────────────────────────────────────────── */
export function WsJobsPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  return <>
    <ListPage<WsJob> id="ws-jobs" title="أوامر الخدمة" icon={CarFront} crumbs={C} subtitle="مركبات العملاء: الاستلام، التقدير وموافقة العميل، العمل وفحص الجودة، ثم التسليم والفاتورة."
      path="/api/workshop/jobs" columns={jobCols} link={j => `/workshop/jobs/${j.id}`} statusPath="stage" tabs={(meta.data?.stages ?? []).map(s => ({ key: s.value, label: s.label }))}
      flag={j => j.stage === 'AwaitingApproval' || (j.promisedDate != null && j.promisedDate < today() && !['Delivered', 'Cancelled'].includes(j.stage))}
      search={j => `${j.no} ${j.plate} ${j.customer} ${j.customerPhone ?? ''} ${j.complaint} ${j.technician}`} qPaths={['no', 'plate', 'customer', 'complaint', 'technician']}
      stats={rows => <StatStrip label="ملخص" min={150}>
        <StatTile compact label="مفتوحة" value={rows.filter(j => !['Delivered', 'Cancelled'].includes(j.stage)).length} />
        <StatTile compact label="بانتظار العميل" value={rows.filter(j => j.stage === 'AwaitingApproval').length} />
        <StatTile compact label="قيد العمل" value={rows.filter(j => j.stage === 'InProgress' || j.stage === 'QualityCheck').length} />
        <StatTile compact label="جاهزة للتسليم" value={rows.filter(j => j.stage === 'Ready').length} /></StatStrip>}
      actions={meta.data?.can.edit && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="check-in">استلام مركبة</Button>} />
    {open && meta.data && <CheckInForm meta={meta.data} onClose={() => setOpen(false)} />}
  </>
}

interface Customer { id: string; name: string; phone?: string | null; email?: string | null; vatNo?: string | null; address?: string | null; isActive: boolean; vehicles: number; jobs: number; lastVisit?: string | null }
interface Vehicle { id: string; customerId: string; customer: string; plate: string; vin?: string | null; brandId?: string | null; brand: string; modelId?: string | null; model: string; year?: number | null; colorId?: string | null; color: string; lastKm?: number | null }

function CheckInForm({ meta, onClose, customerId: fixedCustomer, vehicleId: fixedVehicle }: { meta: WsMeta; onClose: () => void; customerId?: string; vehicleId?: string }) {
  const customers = useJ<Customer[]>('/api/workshop/customers')
  const [cust, setCust] = useState(fixedCustomer ?? '')
  const vehicles = useJ<Vehicle[]>(cust && cust !== 'new' ? `/api/workshop/vehicles?customerId=${cust}` : null)
  const [veh, setVeh] = useState(fixedVehicle ?? '')
  const [brand, setBrand] = useState('')
  const [faults, setFaults] = useState<string[]>([])
  const [clientId] = useState(() => crypto.randomUUID())
  const { run } = useAct()
  const nav = useNavigate()
  useEffect(() => { if (!fixedVehicle && vehicles.data) setVeh(vehicles.data[0]?.id ?? 'new') }, [vehicles.data, fixedVehicle])
  const newCust = cust === 'new' || (customers.data && customers.data.length === 0 && !cust)
  const newVeh = newCust || veh === 'new' || (vehicles.data && vehicles.data.length === 0)
  const lastKm = vehicles.data?.find(v => v.id === veh)?.lastKm
  return <FormModal id="ws-checkin" title="استلام مركبة" width={820} submit="استلام وفتح أمر الخدمة" onClose={onClose} onSubmit={async f => {
    const body = {
      locationId: fv(f, 'locationId'), customerId: newCust ? null : cust, customer: newCust ? { name: fv(f, 'cName'), phone: fv(f, 'cPhone'), vatNo: fv(f, 'cVat'), email: null } : null,
      vehicleId: newVeh ? null : veh, vehicle: newVeh ? { plate: fv(f, 'plate'), brandId: fv(f, 'brandId'), modelId: fv(f, 'modelId'), colorId: fv(f, 'colorId'), year: fn(f, 'year'), vin: fv(f, 'vin') } : null,
      km: fn(f, 'km'), fuelLevel: fv(f, 'fuel'), complaint: fv(f, 'complaint'), faultCodeIds: faults, technicianId: fv(f, 'technicianId'), promisedDate: fv(f, 'promised'), clientId,
    }
    const j = await run<{ id: string }>('in', '/api/workshop/jobs', body, 'استُلمت المركبة وفُتح أمر الخدمة.')
    if (j) nav(`/workshop/jobs/${j.id}`)
    return !!j
  }}>
    <Card title="العميل" icon={UserRound}>
      <div className="pu-grid">
        {!fixedCustomer && <Field label="العميل" required><select name="customer" value={newCust ? 'new' : cust} onChange={e => { setCust(e.target.value); setVeh('') }} required>
          <option value="">اختر العميل</option><option value="new">+ عميل جديد</option>
          {customers.data?.filter(c => c.isActive).map(c => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` — ${c.phone}` : ''}</option>)}</select></Field>}
        {newCust && <><Field label="اسم العميل" required><input name="cName" required minLength={2} maxLength={150} /></Field>
          <Field label="الجوال" hint="يُستخدم للعثور على العميل في الزيارات التالية"><input name="cPhone" maxLength={30} inputMode="tel" dir="ltr" /></Field>
          <Field label="الرقم الضريبي" hint="15 رقمًا للمنشآت"><input name="cVat" maxLength={15} inputMode="numeric" dir="ltr" /></Field></>}
      </div>
    </Card>
    <Card title="المركبة" icon={CarFront}>
      <div className="pu-grid">
        {!newCust && !fixedVehicle && <Field label="المركبة" required><select name="veh" value={veh} onChange={e => setVeh(e.target.value)} required>
          <option value="new">+ مركبة جديدة</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate} — {[v.brand, v.model, v.year].filter(Boolean).join(' ')}</option>)}</select></Field>}
        {newVeh && <><Field label="اللوحة" required><input name="plate" required minLength={2} maxLength={20} /></Field>
          <Field label="الماركة"><select name="brandId" value={brand} onChange={e => setBrand(e.target.value)}><option value="">—</option>{meta.brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="الموديل"><select name="modelId"><option value="">—</option>{meta.models.filter(m => !brand || m.parentId === brand).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
          <Field label="سنة الصنع"><input name="year" type="number" min={1950} max={2100} /></Field>
          <Field label="اللون"><select name="colorId"><option value="">—</option>{meta.colors.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="رقم الهيكل (VIN)"><input name="vin" maxLength={30} dir="ltr" /></Field></>}
        <Field label="العداد (كم)" hint={lastKm != null ? `آخر قراءة ${n2(lastKm)}` : undefined}><input name="km" type="number" min={lastKm ?? 0} step="any" /></Field>
        <Field label="مستوى الوقود"><select name="fuel"><option value="">—</option>{meta.fuelLevels.map(x => <option key={x}>{x}</option>)}</select></Field>
      </div>
    </Card>
    <div className="pu-grid">
      <Field label="الموقع"><select name="locationId">{meta.locations.length > 1 && <option value="">—</option>}{meta.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      <Field label="الفني"><select name="technicianId"><option value="">لاحقًا</option>{meta.technicians.map(t => <option key={t.id} value={t.id}>{t.name}{t.specialty ? ` — ${t.specialty}` : ''}</option>)}</select></Field>
      <Field label="موعد التسليم المتوقع"><input name="promised" type="date" min={today()} /></Field>
      <div className="wide"><Field label="شكوى العميل" required><textarea name="complaint" required minLength={3} maxLength={1000} rows={3} /></Field></div>
    </div>
    {meta.faults.length > 0 && <Field label="رموز الأعطال"><div className="ws-chips" role="group" aria-label="رموز الأعطال">{meta.faults.map(x => <label key={x.id} className="ws-chip">
      <input type="checkbox" checked={faults.includes(x.id)} onChange={e => setFaults(e.target.checked ? [...faults, x.id] : faults.filter(y => y !== x.id))} /> {x.code} {x.name}</label>)}</div></Field>}
    <p className="pu-note">بعد الاستلام أضف صور المركبة من صفحة أمر الخدمة.</p>
  </FormModal>
}

interface JobDetail { job: WsJob; history: { id: string; no: string; checkInAt: string; complaint: string; stage: string; stageLabel: string; total: number; faults: string[] }[]; events: { key: string; event: string; sourceNo: string; amount: number; date: string; postedRef?: string | null }[]; next: string[]; canEdit: boolean }
type Modal = '' | 'diagnosis' | 'estimate' | 'approval' | 'time' | 'parts' | 'external' | 'qc' | 'deliver' | 'cancel' | 'photo'
export function WsJobView() {
  const { id = '' } = useParams()
  const path = `/api/workshop/jobs/${id}`
  const d = useJ<JobDetail>(path)
  const meta = useMeta()
  const { run, busy } = useAct()
  const [m, setM] = useState<Modal>('')
  if (!d.data || !meta.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const j = d.data.job, mt = meta.data, nx = d.data.canEdit ? d.data.next : []
  const has = (k: string) => nx.includes(k)
  const cost = mt.can.cost
  const act = (k: string, sub: string, body: unknown, ok: string) => run(k, `${path}/${sub}`, body, ok)
  return <DocPage id="ws-job" title="أمر خدمة" no={j.no} status={STAGE_TONE[j.stage] ?? j.stage} statusLabel={j.stageLabel} path={path} data={d.data} date={j.checkInAt} icon={CarFront}
    crumbs={[{ label: C }, { label: 'أوامر الخدمة', to: '/workshop/jobs' }]}
    fields={[{ path: 'job.no', label: 'رقم الأمر' }, { path: 'job.customer', label: 'العميل' }, { path: 'job.customerVatNo', label: 'الرقم الضريبي' }, { path: 'job.plate', label: 'اللوحة' }, { path: 'job.vehicle', label: 'المركبة' },
      { path: 'job.km', label: 'العداد', type: 'number' }, { path: 'job.complaint', label: 'الشكوى' }, { path: 'job.diagnosis', label: 'التشخيص' }, { path: 'job.stageLabel', label: 'المرحلة' },
      { path: 'job.subtotal', label: 'قبل الضريبة', type: 'money' }, { path: 'job.vat', label: 'الضريبة', type: 'money' }, { path: 'job.total', label: 'الإجمالي', type: 'money' }, { path: 'job.invoiceNo', label: 'رقم الفاتورة' }]}
    sheets={[{ name: 'التقدير', rows: 'job.lines', columns: [{ path: 'lineNo', label: '#', type: 'int' }, { path: 'kindLabel', label: 'النوع' }, { path: 'description', label: 'البيان' }, { path: 'qty', label: 'الكمية', type: 'number' }, { path: 'unitPrice', label: 'السعر', type: 'money' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }] }]}
    actions={<>
      {has('diagnosis') && <Button onClick={() => setM('diagnosis')} data-act="diagnosis">التشخيص</Button>}
      {has('estimate') && <Button variant={j.lines.length ? undefined : 'primary'} onClick={() => setM('estimate')} data-act="estimate">{j.lines.length ? 'تعديل التقدير' : 'التقدير'}</Button>}
      {has('send') && j.lines.length > 0 && <Button variant="primary" loading={busy === 'send'} onClick={() => act('send', 'send', {}, 'أُرسل التقدير للعميل.')} data-act="send">إرسال للعميل</Button>}
      {has('approval') && <Button variant="primary" onClick={() => setM('approval')} data-act="approval">رد العميل</Button>}
      {has('start') && <Button variant="primary" loading={busy === 'start'} onClick={() => act('start', 'start', {}, 'بدأ العمل.')} data-act="start">بدء العمل</Button>}
      {has('time') && <Button onClick={() => setM('time')} data-act="time">ساعات فني</Button>}
      {has('parts') && <Button onClick={() => setM('parts')} data-act="parts">صرف قطع</Button>}
      {has('external') && <Button onClick={() => setM('external')} data-act="external">عمل خارجي</Button>}
      {has('qc') && <Button variant="primary" icon={ClipboardCheck} onClick={() => setM('qc')} data-act="qc">فحص الجودة</Button>}
      {has('deliver') && <Button variant="primary" onClick={() => setM('deliver')} data-act="deliver">{j.stage === 'Ready' ? 'التسليم والفاتورة' : 'تسليم دون عمل'}</Button>}
      {d.data.canEdit && !['Delivered', 'Cancelled'].includes(j.stage) && <Button icon={Camera} onClick={() => setM('photo')} data-act="photo">صورة</Button>}
      {has('cancel') && <Button variant="quiet" onClick={() => setM('cancel')} data-act="cancel">إلغاء</Button>}</>}
    facts={[{ k: 'العميل', v: <Link to={`/workshop/customers/${j.customerId}`}>{j.customer}</Link> }, j.customerPhone && { k: 'الجوال', v: <span dir="ltr">{j.customerPhone}</span> }, j.customerVatNo && { k: 'الرقم الضريبي', v: j.customerVatNo },
      { k: 'المركبة', v: `${j.plate} · ${j.vehicle}` }, { k: 'العداد', v: j.km != null ? `${n2(j.km)} كم` : '—' }, j.fuelLevel && { k: 'الوقود', v: j.fuelLevel }, j.location && { k: 'الموقع', v: j.location },
      { k: 'الاستلام', v: `${day(j.checkInAt)} · ${j.createdBy}` }, j.promisedDate && { k: 'موعد التسليم', v: day(j.promisedDate) }, { k: 'الفني', v: j.technician || '—' },
      j.approvedAt && { k: j.declineReason ? 'رفض العميل' : 'موافقة العميل', v: `${j.approvedBy} (${j.approvalMethod}) · ${day(j.approvedAt)}${j.declineReason ? ` · ${j.declineReason}` : ''}` },
      j.qcAt && { k: 'فحص الجودة', v: `${day(j.qcAt)} · ${j.qcBy}${j.qcFailures ? ` · لم يجتز ${j.qcFailures} مرة` : ''}` },
      j.deliveredAt && { k: 'التسليم', v: `${day(j.deliveredAt)}${j.deliveredTo ? ` · ${j.deliveredTo}` : ''}${j.deliveryKm != null ? ` · ${n2(j.deliveryKm)} كم` : ''}` },
      j.invoiceNo && { k: 'الفاتورة', v: <b>{j.invoiceNo} · {day(j.invoiceDate)}</b> }, j.cancelReason && { k: 'سبب الإلغاء', v: j.cancelReason },
      { k: 'الإجمالي شامل الضريبة', v: <b className="num">{sar(j.total)}</b> },
      cost && j.costTotal != null && { k: 'التكلفة الفعلية', v: sar(j.costTotal) }, cost && j.margin != null && j.revenue ? { k: 'الهامش', v: `${sar(j.margin)} (${n2(j.marginPct)}٪)` } : null]}>
    <Card title="الشكوى والتشخيص">
      <p>{j.complaint}</p>
      {j.faults.length > 0 && <p className="ws-chips">{j.faults.map(f => <St key={f} s="Open" label={f} />)}</p>}
      {j.diagnosis ? <p><b>التشخيص: </b>{j.diagnosis}</p> : <p className="pu-note">لم يُسجّل تشخيص بعد.</p>}
      {j.qcNote && <p><b>ملاحظة الفحص: </b>{j.qcNote}</p>}
    </Card>
    {j.invoiceNo && <EInvoiceCard path={`/api/workshop/jobs/${j.id}/einvoice`} />}
    <LinesCard title={`التقدير${j.approvedTotal != null && j.approvedTotal !== j.total ? ' (تغيّر بعد الموافقة)' : ''}`} rows={j.lines} empty="لم يُعدّ التقدير بعد." columns={[
      { key: 'n', header: '#', render: l => l.lineNo }, { key: 'k', header: 'النوع', render: l => l.kindLabel }, { key: 'd', header: 'البيان', sm: 'lead', render: l => l.description },
      { key: 'q', header: 'الكمية', num: true, render: l => n2(l.qty) }, { key: 'p', header: 'السعر', num: true, render: l => sar(l.unitPrice) }, { key: 'a', header: 'المبلغ', num: true, render: l => sar(l.amount) }]} />
    {j.lines.length > 0 && <Card><StatStrip label="الإجماليات" min={140}><StatTile compact label="قبل الضريبة" value={sar(j.subtotal)} /><StatTile compact label={`الضريبة ${n2(j.vatRate * 100)}٪`} value={sar(j.vat)} /><StatTile compact label="الإجمالي" value={sar(j.total)} /></StatStrip></Card>}
    <LinesCard title={`ساعات الفنيين (${n2(j.hours)} ساعة)`} rows={j.time} empty="لا ساعات مسجلة." columns={[{ key: 'd', header: 'التاريخ', render: t => day(t.date) }, { key: 't', header: 'الفني', sm: 'lead', render: t => <CellText main={t.technician} sub={t.note ?? undefined} /> },
      { key: 'h', header: 'الساعات', num: true, render: t => n2(t.hours) }, ...(cost ? [{ key: 'c', header: 'التكلفة', num: true, render: (t: WsJob['time'][number]) => sar(t.cost) }] : [])]} />
    <LinesCard title="القطع المصروفة من المستودع" rows={j.parts} empty="لم تُصرف قطع." columns={[{ key: 'at', header: 'التاريخ', render: p => <DateCell iso={p.at} /> }, { key: 'n', header: 'القطعة', sm: 'lead', render: p => <CellText main={p.name} sub={p.code} /> },
      { key: 'q', header: 'الكمية', num: true, render: p => n2(p.qty) }, ...(cost ? [{ key: 'c', header: 'التكلفة', num: true, render: (p: WsJob['parts'][number]) => sar(p.cost) }] : [])]} />
    <LinesCard title="الأعمال الخارجية" rows={j.external} empty="لا أعمال خارجية." columns={[{ key: 'v', header: 'الجهة', sm: 'lead', render: x => <CellText main={x.vendor} sub={x.invoiceNo ?? undefined} /> }, { key: 'd', header: 'العمل', render: x => x.description },
      ...(cost ? [{ key: 'c', header: 'التكلفة', num: true, render: (x: WsJob['external'][number]) => sar(x.cost) }] : [])]} />
    <Card title={`الصور (${j.photos.length})`} icon={Camera}>{j.photos.length ? <div className="pu-photos">{j.photos.map(p => <Photo key={p.attachmentId} src={`${path}/photos/${p.attachmentId}`} label={`${p.kind}${p.note ? ` — ${p.note}` : ''}`} />)}</div> : <p className="pu-note">لا صور.</p>}</Card>
    {d.data.history.length > 0 && <LinesCard title="زيارات سابقة للمركبة" rows={d.data.history} columns={[{ key: 'no', header: 'الأمر', sm: 'lead', render: h => <Link to={`/workshop/jobs/${h.id}`}>{h.no}</Link> }, { key: 'd', header: 'التاريخ', render: h => day(h.checkInAt) },
      { key: 'c', header: 'الشكوى', render: h => <CellText main={h.complaint} sub={h.faults.join('، ') || undefined} /> }, { key: 's', header: 'المرحلة', render: h => <Stage j={h} /> }, { key: 't', header: 'الإجمالي', num: true, render: h => sar(h.total) }]} />}
    {cost && d.data.events.length > 0 && <LinesCard title="الأحداث المحاسبية" rows={d.data.events} columns={[{ key: 'e', header: 'الحدث', sm: 'lead', render: e => <CellText main={e.event === 'workshop_invoice' ? 'فاتورة مركز الخدمة' : e.event === 'stock_issue' ? 'صرف قطع' : e.event} sub={e.sourceNo} /> },
      { key: 'd', header: 'التاريخ', render: e => day(e.date) }, { key: 'a', header: 'المبلغ', num: true, render: e => sar(e.amount) }, { key: 'p', header: 'الترحيل', render: e => e.postedRef ?? 'بانتظار المحاسبة' }]} />}

    {m === 'diagnosis' && <FormModal id="ws-diag" title="التشخيص" onClose={() => setM('')} onSubmit={async f => !!(await act('diag', 'diagnosis', { diagnosis: fv(f, 'diagnosis'), faultCodeIds: f.getAll('fault').map(String), technicianId: fv(f, 'technicianId'), promisedDate: fv(f, 'promised') }, 'حُفظ التشخيص.'))}>
      <Field label="التشخيص"><textarea name="diagnosis" rows={4} maxLength={2000} defaultValue={j.diagnosis ?? ''} /></Field>
      <Field label="رموز الأعطال"><div className="ws-chips">{mt.faults.map(x => <label key={x.id} className="ws-chip"><input type="checkbox" name="fault" value={x.id} defaultChecked={j.faultCodeIds.includes(x.id)} /> {x.code} {x.name}</label>)}</div></Field>
      <div className="pu-grid"><Field label="الفني"><select name="technicianId" defaultValue={j.technicianId ?? ''}><option value="">—</option>{mt.technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="موعد التسليم"><input name="promised" type="date" defaultValue={j.promisedDate ?? ''} /></Field></div>
    </FormModal>}
    {m === 'estimate' && <EstimateForm job={j} meta={mt} onClose={() => setM('')} />}
    {m === 'approval' && <FormModal id="ws-approval" title={`رد العميل على التقدير (${sar(j.total)})`} onClose={() => setM('')} onSubmit={async f => !!(await act('appr', 'approval', { approved: f.get('answer') === 'yes', by: fv(f, 'by'), method: fv(f, 'method'), note: fv(f, 'note') }, 'سُجّل رد العميل.'))}>
      <div className="pu-grid"><Field label="الرد" required><select name="answer" defaultValue="yes"><option value="yes">موافق</option><option value="no">رفض</option></select></Field>
        <Field label="باسم" required><input name="by" required minLength={2} maxLength={100} defaultValue={j.customer} /></Field>
        <Field label="الطريقة"><select name="method">{mt.approvalMethods.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="ملاحظة / سبب الرفض"><input name="note" maxLength={300} /></Field></div>
    </FormModal>}
    {m === 'time' && <FormModal id="ws-time" title="ساعات فني" onClose={() => setM('')} onSubmit={async f => !!(await act('time', 'time', { technicianId: fv(f, 'technicianId'), hours: fn(f, 'hours'), date: fv(f, 'date'), note: fv(f, 'note') }, 'سُجّلت الساعات.'))}>
      <div className="pu-grid"><Field label="الفني" required><select name="technicianId" required defaultValue={j.technicianId ?? ''}>{mt.technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="الساعات" required><input name="hours" type="number" min={0.1} max={100} step="any" required /></Field><Field label="التاريخ"><input name="date" type="date" defaultValue={today()} /></Field>
        <Field label="العمل المنجز"><input name="note" maxLength={300} /></Field></div>
    </FormModal>}
    {m === 'parts' && <PartsForm job={j} meta={mt} onClose={() => setM('')} />}
    {m === 'external' && <FormModal id="ws-ext" title="عمل خارجي" onClose={() => setM('')} onSubmit={async f => !!(await act('ext', 'external', { vendor: fv(f, 'vendor'), description: fv(f, 'description'), cost: fn(f, 'cost') ?? 0, invoiceNo: fv(f, 'invoiceNo') }, 'سُجّل العمل الخارجي.'))}>
      <div className="pu-grid"><Field label="الجهة" required><input name="vendor" required minLength={2} maxLength={150} /></Field><Field label="رقم فاتورتها"><input name="invoiceNo" maxLength={60} /></Field>
        <Field label="التكلفة" required><input name="cost" type="number" min={0} step="any" required /></Field><div className="wide"><Field label="العمل" required><input name="description" required minLength={2} maxLength={300} /></Field></div></div>
    </FormModal>}
    {m === 'qc' && <FormModal id="ws-qc" title="فحص الجودة" submit="تسجيل النتيجة" onClose={() => setM('')} onSubmit={async f => !!(await act('qc', 'qc', { passed: f.get('result') === 'pass', note: fv(f, 'note') }, 'سُجّلت نتيجة الفحص.'))}>
      <div className="pu-grid"><Field label="النتيجة" required><select name="result" defaultValue="pass"><option value="pass">اجتاز — جاهزة للتسليم</option><option value="fail">لم يجتز — يعود للعمل</option></select></Field>
        <Field label="ملاحظة" hint="مطلوبة عند عدم الاجتياز"><input name="note" maxLength={500} /></Field></div>
    </FormModal>}
    {m === 'deliver' && <FormModal id="ws-deliver" title={j.stage === 'Ready' ? `التسليم وإصدار الفاتورة (${sar(j.total)})` : 'تسليم المركبة دون عمل'} submit="تسليم" onClose={() => setM('')} onSubmit={async f => !!(await act('dlv', 'deliver', { deliveredTo: fv(f, 'to'), km: fn(f, 'km'), note: fv(f, 'note') }, j.stage === 'Ready' ? 'سُلّمت المركبة وصدرت الفاتورة.' : 'سُلّمت المركبة.'))}>
      <div className="pu-grid"><Field label="المستلم"><input name="to" maxLength={100} defaultValue={j.customer} /></Field><Field label="العداد عند التسليم"><input name="km" type="number" min={j.km ?? 0} step="any" defaultValue={j.km ?? ''} /></Field>
        <div className="wide"><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></div></div>
      {j.stage === 'Ready' && <p className="pu-note">تصدر فاتورة برقم WSI ويُسجَّل حدث محاسبي واحد: ذمم العميل مدين، إيرادات الخدمة والقطع وضريبة المخرجات دائن.</p>}
    </FormModal>}
    {m === 'photo' && <PhotoForm path={path} onClose={() => setM('')} done={() => d.refetch()} />}
    {m === 'cancel' && <NoteModal title={`إلغاء ${j.no}`} label="السبب" required danger busy={busy === 'cancel'} onClose={() => setM('')} onSave={async note => { if (await act('cancel', 'cancel', { reason: note }, 'أُلغي أمر الخدمة.')) setM('') }} />}
  </DocPage>
}

function Photo({ src, label }: { src: string; label: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { let live = true, u = ''; blobUrl(src).then(x => { u = x; if (live) setUrl(x) }).catch(() => setUrl(null)); return () => { live = false; if (u) URL.revokeObjectURL(u) } }, [src])
  return <figure className="ws-photo">{url ? <a href={url} target="_blank" rel="noopener"><img src={url} alt={label} loading="lazy" /></a> : <Skeleton lines={2} />}<figcaption>{label}</figcaption></figure>
}
function PhotoForm({ path, onClose, done }: { path: string; onClose: () => void; done: () => void }) {
  return <FormModal id="ws-photo" title="صورة المركبة" submit="رفع" onClose={onClose} onSubmit={async f => {
    const fd = new FormData(); fd.append('file', f.get('file') as File); fd.append('kind', fv(f, 'kind') ?? 'checkin'); if (fv(f, 'note')) fd.append('note', fv(f, 'note')!)
    await upload(`${path}/photos`, fd); done(); return true
  }}>
    <div className="pu-grid"><Field label="الصورة" required><input name="file" type="file" accept="image/*" capture="environment" required /></Field>
      <Field label="النوع"><select name="kind"><option value="checkin">عند الاستلام</option><option value="damage">ضرر قائم</option><option value="work">أثناء العمل</option><option value="delivery">عند التسليم</option></select></Field>
      <div className="wide"><Field label="ملاحظة"><input name="note" maxLength={200} /></Field></div></div>
  </FormModal>
}

interface EstLine { kind: 'Labour' | 'Part' | 'External'; serviceTypeId: string; catalogId: string; description: string; qty: string; unitPrice: string }
function EstimateForm({ job, meta, onClose }: { job: WsJob; meta: WsMeta; onClose: () => void }) {
  const items = useItems()
  const { run } = useAct()
  const [lines, setLines] = useState<EstLine[]>(() => job.lines.length ? job.lines.map(l => ({ kind: l.kind, serviceTypeId: l.serviceTypeId ?? '', catalogId: l.catalogId ?? '', description: l.description, qty: String(l.qty), unitPrice: String(l.unitPrice) }))
    : [{ kind: 'Labour', serviceTypeId: '', catalogId: '', description: '', qty: '1', unitPrice: '' }])
  const set = (i: number, p: Partial<EstLine>) => setLines(lines.map((l, k) => k === i ? { ...l, ...p } : l))
  const parts = (items.data?.rows ?? []).filter(x => x.isActive && x.type !== 'Service' && x.type !== 'Fuel')
  const sub = lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0)
  const warn = job.stage === 'Approved' || job.stage === 'InProgress'
  return <FormModal id="ws-estimate" title="التقدير" width={900} submit="حفظ التقدير" onClose={onClose} onSubmit={async () => !!(await run('est', `/api/workshop/jobs/${job.id}/estimate`, {
    lines: lines.map(l => ({ kind: l.kind, serviceTypeId: l.kind === 'Labour' ? l.serviceTypeId || null : null, catalogId: l.kind === 'Part' ? l.catalogId || null : null, description: l.description || null, qty: Number(l.qty), unitPrice: l.unitPrice === '' ? null : Number(l.unitPrice) })),
  }, 'حُفظ التقدير.', 'PUT'))}>
    {warn && <Alert tone="warn">تعديل تقدير موافق عليه يعيده لموافقة العميل.</Alert>}
    <div className="pu-lines">{lines.map((l, i) => <div className="pu-line" key={i} data-line={i + 1}>
      <Field label={`البند ${i + 1}`}><select value={l.kind} onChange={e => set(i, { kind: e.target.value as EstLine['kind'], unitPrice: '' })} name={`kind-${i}`}><option value="Labour">عمالة</option><option value="Part">قطع</option><option value="External">عمل خارجي</option></select></Field>
      {l.kind === 'Labour' && <Field label="نوع الخدمة"><select required value={l.serviceTypeId} name={`svc-${i}`} onChange={e => { const s = meta.serviceTypes.find(x => x.id === e.target.value); set(i, { serviceTypeId: e.target.value, unitPrice: s ? String(s.labourRate) : '', qty: s ? String(s.stdHours || 1) : l.qty }) }}>
        <option value="">اختر</option>{meta.serviceTypes.map(s => <option key={s.id} value={s.id}>{s.name} ({sar(s.labourRate)}/ساعة)</option>)}</select></Field>}
      {l.kind === 'Part' && <Field label="القطعة"><select required value={l.catalogId} name={`part-${i}`} onChange={e => set(i, { catalogId: e.target.value })}><option value="">اختر</option>{parts.map(x => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></Field>}
      {l.kind === 'External' && <Field label="الوصف"><input required value={l.description} onChange={e => set(i, { description: e.target.value })} maxLength={200} /></Field>}
      <Field label={l.kind === 'Labour' ? 'الساعات' : 'الكمية'}><input type="number" min={0.01} step="any" required value={l.qty} onChange={e => set(i, { qty: e.target.value })} className="num" name={`qty-${i}`} /></Field>
      <Field label="سعر الوحدة" hint={l.kind === 'Part' && !l.unitPrice ? 'فارغ = المتوسط + 30٪' : undefined}><input type="number" min={0} step="any" value={l.unitPrice} required={l.kind === 'External'} onChange={e => set(i, { unitPrice: e.target.value })} className="num" name={`price-${i}`} /></Field>
      <Button variant="quiet" iconOnly icon={Trash2} aria-label={`حذف البند ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))} />
    </div>)}
      <Button variant="quiet" size="sm" icon={Plus} onClick={() => setLines([...lines, { kind: 'Part', serviceTypeId: '', catalogId: '', description: '', qty: '1', unitPrice: '' }])} data-act="add-line">إضافة بند</Button>
    </div>
    <p className="pu-note">قبل الضريبة {sar(sub)} · الضريبة {sar(sub * meta.vatRate)} · الإجمالي {sar(sub * (1 + meta.vatRate))} (أسعار القطع الفارغة تُحسب عند الحفظ)</p>
  </FormModal>
}

function PartsForm({ job, meta, onClose }: { job: WsJob; meta: WsMeta; onClose: () => void }) {
  const items = useItems()
  const { run } = useAct()
  const planned = job.lines.filter(l => l.kind === 'Part' && l.catalogId)
  const [lines, setLines] = useState<EdLine[]>(() => planned.length ? planned.map(l => ({ catalogId: l.catalogId!, qty: String(l.qty) })) : [blankLine()])
  const [clientId] = useState(() => crypto.randomUUID())
  return <FormModal id="ws-parts" title="صرف قطع من المستودع" width={820} submit="صرف" onClose={onClose} onSubmit={async f => !!(await run('parts', `/api/workshop/jobs/${job.id}/parts`, {
    warehouseId: fv(f, 'warehouseId'), clientId, lines: lines.filter(l => l.catalogId).map(l => ({ catalogId: l.catalogId, qty: Number(l.qty), partIds: l.partIds ? l.partIds.split(/[,\s]+/).filter(Boolean) : null })),
  }, 'صُرفت القطع بمتوسط التكلفة.'))}>
    <Field label="المستودع" required><select name="warehouseId" required>{meta.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
    <LinesEditor lines={lines} setLines={setLines} items={(items.data?.rows ?? []).filter(i => i.type !== 'Service' && i.type !== 'Fuel')} lot />
    <p className="pu-note">تُصرف بالمتوسط المرجّح وتُحمّل تكلفتها على أمر الخدمة (حدث «صرف مخزون»). سعر البيع للعميل من التقدير.</p>
  </FormModal>
}

/* ── customers ──────────────────────────────────────────────────────────── */
function CustomerForm({ c, onClose }: { c: Customer | null; onClose: () => void }) {
  const { run } = useAct()
  return <FormModal id="ws-customer" title={c ? `تعديل ${c.name}` : 'عميل جديد'} onClose={onClose} onSubmit={async f => !!(await run('cust', c ? `/api/workshop/customers/${c.id}` : '/api/workshop/customers',
    { name: fv(f, 'name'), phone: fv(f, 'phone'), email: fv(f, 'email'), vatNo: fv(f, 'vatNo'), address: fv(f, 'address'), isActive: f.get('isActive') === 'on' }, 'حُفظ العميل.', c ? 'PUT' : 'POST'))}>
    <div className="pu-grid"><Field label="الاسم" required><input name="name" required minLength={2} maxLength={150} defaultValue={c?.name} /></Field><Field label="الجوال"><input name="phone" maxLength={30} dir="ltr" defaultValue={c?.phone ?? ''} /></Field>
      <Field label="البريد"><input name="email" type="email" maxLength={150} dir="ltr" defaultValue={c?.email ?? ''} /></Field><Field label="الرقم الضريبي"><input name="vatNo" maxLength={15} dir="ltr" defaultValue={c?.vatNo ?? ''} /></Field>
      <div className="wide"><Field label="العنوان"><input name="address" maxLength={300} defaultValue={c?.address ?? ''} /></Field></div></div>
    <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={c?.isActive ?? true} /></Field>
  </FormModal>
}
export function WsCustomersPage() {
  const meta = useMeta()
  const [edit, setEdit] = useState<Customer | 'new' | null>(null)
  const cols: Column<Customer>[] = [
    { key: 'n', header: 'العميل', sm: 'lead', render: c => <CellText strong main={<Link to={`/workshop/customers/${c.id}`}>{c.name}</Link>} sub={c.vatNo ?? undefined} />, x: [{ path: 'name', label: 'العميل' }, { path: 'vatNo', label: 'الرقم الضريبي' }] },
    { key: 'p', header: 'الجوال', render: c => <span dir="ltr">{c.phone ?? '—'}</span>, x: { path: 'phone', label: 'الجوال' } },
    { key: 'v', header: 'المركبات', num: true, render: c => c.vehicles, x: { path: 'vehicles', label: 'المركبات', type: 'int' } },
    { key: 'j', header: 'الزيارات', num: true, render: c => <CellText mainNum main={c.jobs} sub={c.lastVisit ? `آخرها ${day(c.lastVisit)}` : undefined} />, x: [{ path: 'jobs', label: 'الزيارات', type: 'int' }, { path: 'lastVisit', label: 'آخر زيارة', type: 'datetime' }] },
    { key: 'a', header: '', x: false, render: c => meta.data?.can.edit && <Button size="sm" onClick={e => { e.stopPropagation(); setEdit(c) }}>تعديل</Button> },
  ]
  return <>
    <ListPage<Customer> id="ws-customers" title="عملاء مركز الخدمة" icon={UserRound} crumbs={C} subtitle="العملاء ومركباتهم وسجل زياراتهم." path="/api/workshop/customers" columns={cols} link={c => `/workshop/customers/${c.id}`}
      search={c => `${c.name} ${c.phone ?? ''} ${c.vatNo ?? ''}`} qPaths={['name', 'phone', 'vatNo']} actions={meta.data?.can.edit && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')} data-act="new-customer">عميل</Button>} />
    {edit && <CustomerForm c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
  </>
}
export function WsCustomerView() {
  const { id = '' } = useParams()
  const d = useJ<{ customer: Customer; vehicles: Vehicle[]; jobs: WsJob[]; billed: number }>(`/api/workshop/customers/${id}`)
  const meta = useMeta()
  const { run } = useAct()
  const [m, setM] = useState<'' | 'edit' | 'vehicle' | 'checkin'>('')
  const [veh, setVeh] = useState<Vehicle | null>(null)
  const [brand, setBrand] = useState('')
  if (!d.data || !meta.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const c = d.data.customer, ed = meta.data.can.edit
  return <div className="ds-stack" data-page="ws-customer">
    <PageHeader title={c.name} icon={UserRound} crumbs={[{ label: C }, { label: 'العملاء', to: '/workshop/customers' }]} subtitle={[c.phone, c.vatNo && `ر.ض ${c.vatNo}`, c.address].filter(Boolean).join(' · ')}
      actions={ed && <><Button variant="primary" icon={Plus} onClick={() => setM('checkin')} data-act="check-in">استلام مركبة</Button><Button onClick={() => { setVeh(null); setBrand(''); setM('vehicle') }} data-act="new-vehicle">مركبة</Button><Button onClick={() => setM('edit')}>تعديل</Button></>} />
    <StatStrip label="ملخص" min={150}><StatTile compact label="المركبات" value={d.data.vehicles.length} /><StatTile compact label="الزيارات" value={d.data.jobs.length} /><StatTile compact label="المفوتر" value={sar(d.data.billed)} /></StatStrip>
    <LinesCard title="المركبات" rows={d.data.vehicles} empty="لا مركبات." columns={[{ key: 'p', header: 'اللوحة', sm: 'lead', render: v => <b>{v.plate}</b> }, { key: 'm', header: 'المركبة', render: v => [v.brand, v.model, v.year, v.color].filter(Boolean).join(' ') || '—' },
      { key: 'k', header: 'آخر عداد', num: true, render: v => n2(v.lastKm) }, { key: 'a', header: '', render: v => ed && <Button size="sm" onClick={() => { setVeh(v); setBrand(v.brandId ?? ''); setM('vehicle') }}>تعديل</Button> }]} />
    <Card flush title="الزيارات"><DataTable className="ds-table stack" columns={jobCols} rows={d.data.jobs} rowKey={j => j.id} empty={<EmptyState title="لا زيارات." />} /></Card>
    {m === 'edit' && <CustomerForm c={c} onClose={() => setM('')} />}
    {m === 'checkin' && <CheckInForm meta={meta.data} customerId={c.id} onClose={() => setM('')} />}
    {m === 'vehicle' && <FormModal id="ws-vehicle" title={veh ? `تعديل ${veh.plate}` : 'مركبة جديدة'} onClose={() => setM('')} onSubmit={async f => !!(await run('veh', veh ? `/api/workshop/vehicles/${veh.id}` : '/api/workshop/vehicles',
      { customerId: c.id, plate: fv(f, 'plate'), vin: fv(f, 'vin'), brandId: fv(f, 'brandId'), modelId: fv(f, 'modelId'), year: fn(f, 'year'), colorId: fv(f, 'colorId'), lastKm: fn(f, 'km') }, 'حُفظت المركبة.', veh ? 'PUT' : 'POST'))}>
      <div className="pu-grid"><Field label="اللوحة" required><input name="plate" required minLength={2} maxLength={20} defaultValue={veh?.plate} /></Field>
        <Field label="الماركة"><select name="brandId" value={brand} onChange={e => setBrand(e.target.value)}><option value="">—</option>{meta.data.brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="الموديل"><select name="modelId" defaultValue={veh?.modelId ?? ''}><option value="">—</option>{meta.data.models.filter(x => !brand || x.parentId === brand).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="السنة"><input name="year" type="number" min={1950} max={2100} defaultValue={veh?.year ?? ''} /></Field>
        <Field label="اللون"><select name="colorId" defaultValue={veh?.colorId ?? ''}><option value="">—</option>{meta.data.colors.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="رقم الهيكل"><input name="vin" maxLength={30} dir="ltr" defaultValue={veh?.vin ?? ''} /></Field><Field label="العداد"><input name="km" type="number" min={0} step="any" defaultValue={veh?.lastKm ?? ''} /></Field></div>
    </FormModal>}
  </div>
}

/* ── master data ────────────────────────────────────────────────────────── */
interface Master { id: string; kind: string; kindLabel: string; code: string; name: string; parentId?: string | null; parent?: string | null; note?: string | null; isActive: boolean }
interface Tech { id: string; name: string; phone?: string | null; specialty?: string | null; hourlyCost?: number | null; locationId?: string | null; location?: string | null; isActive: boolean }
interface Svc { id: string; code: string; name: string; labourRate: number; stdHours: number; isActive: boolean }
export function WsSetupPage() {
  const meta = useMeta()
  const [tab, setTab] = useState('Brand')
  const masters = useJ<Master[]>('/api/workshop/masters')
  const techs = useJ<Tech[]>('/api/workshop/technicians')
  const svcs = useJ<Svc[]>('/api/workshop/service-types')
  const { run } = useAct()
  const [edit, setEdit] = useState<{ kind: string; row: Master | Tech | Svc | null } | null>(null)
  const ed = meta.data?.can.edit
  const rows = useMemo(() => (masters.data ?? []).filter(m => m.kind === tab), [masters.data, tab])
  const brands = (masters.data ?? []).filter(m => m.kind === 'Brand')
  const items = [...(meta.data?.kinds ?? []).map(k => ({ key: k.value, label: k.label })), { key: 'tech', label: 'الفنيون' }, { key: 'svc', label: 'أنواع الخدمة' }]
  const editBtn = (kind: string, row: Master | Tech | Svc) => ed && <Button size="sm" onClick={() => setEdit({ kind, row })}>تعديل</Button>
  const label = items.find(i => i.key === tab)?.label ?? ''
  return <div className="ds-stack" data-page="ws-setup">
    <PageHeader title="إعدادات مركز الخدمة" icon={Settings2} crumbs={[{ label: C }]} subtitle="الماركات والموديلات والألوان ورموز الأعطال والمواقع، والفنيون، وأنواع الخدمة وأسعار ساعات العمل."
      actions={ed && <Button variant="primary" icon={Plus} onClick={() => setEdit({ kind: tab, row: null })} data-act="new-master">إضافة {label}</Button>} />
    <Tabs label="البيانات الأساسية" value={tab} onChange={setTab} items={items} />
    {tab === 'tech' ? <Card flush title="الفنيون" actions={<ExportButton title="الفنيون" path="/api/workshop/technicians" columns={[{ path: 'name', label: 'الفني' }, { path: 'specialty', label: 'التخصص' }, { path: 'phone', label: 'الجوال' }, { path: 'hourlyCost', label: 'تكلفة الساعة', type: 'money' }, { path: 'location', label: 'الموقع' }]} />}>
      <DataTable className="ds-table stack" rows={techs.data} loading={techs.isLoading} rowKey={t => t.id} empty={<EmptyState title="لا فنيين." />} columns={[{ key: 'n', header: 'الفني', sm: 'lead', render: t => <CellText strong main={t.name} sub={t.specialty ?? undefined} /> },
        { key: 'p', header: 'الجوال', render: t => <span dir="ltr">{t.phone ?? '—'}</span> }, { key: 'l', header: 'الموقع', render: t => t.location ?? '—' }, { key: 'c', header: 'تكلفة الساعة', num: true, render: t => sar(t.hourlyCost) },
        { key: 's', header: 'الحالة', render: t => <St s={t.isActive ? 'Approved' : 'Cancelled'} label={t.isActive ? 'نشط' : 'موقوف'} /> }, { key: 'a', header: '', render: t => editBtn('tech', t) }]} /></Card>
      : tab === 'svc' ? <Card flush title="أنواع الخدمة" actions={<ExportButton title="أنواع الخدمة" path="/api/workshop/service-types" columns={[{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الخدمة' }, { path: 'labourRate', label: 'سعر الساعة', type: 'money' }, { path: 'stdHours', label: 'الساعات المعيارية', type: 'number' }]} />}>
        <DataTable className="ds-table stack" rows={svcs.data} loading={svcs.isLoading} rowKey={s => s.id} empty={<EmptyState title="لا أنواع خدمة." />} columns={[{ key: 'n', header: 'الخدمة', sm: 'lead', render: s => <CellText strong main={s.name} sub={s.code} /> },
          { key: 'r', header: 'سعر الساعة', num: true, render: s => sar(s.labourRate) }, { key: 'h', header: 'الساعات المعيارية', num: true, render: s => n2(s.stdHours) },
          { key: 's', header: 'الحالة', render: s => <St s={s.isActive ? 'Approved' : 'Cancelled'} label={s.isActive ? 'نشط' : 'موقوف'} /> }, { key: 'a', header: '', render: s => editBtn('svc', s) }]} /></Card>
      : <Card flush title={label}><DataTable className="ds-table stack" rows={rows} loading={masters.isLoading} rowKey={r => r.id} empty={<EmptyState title="لا قيم بعد." />} columns={[{ key: 'c', header: 'الرمز', render: r => <b>{r.code}</b> },
        { key: 'n', header: 'الاسم', sm: 'lead', render: r => <CellText main={r.name} sub={r.parent ?? undefined} /> }, { key: 's', header: 'الحالة', render: r => <St s={r.isActive ? 'Approved' : 'Cancelled'} label={r.isActive ? 'نشط' : 'موقوف'} /> }, { key: 'a', header: '', render: r => editBtn(r.kind, r) }]} /></Card>}
    {edit && edit.kind === 'tech' && (() => { const t = edit.row as Tech | null; return <FormModal id="ws-tech" title={t ? `تعديل ${t.name}` : 'فني جديد'} onClose={() => setEdit(null)} onSubmit={async f => !!(await run('t', t ? `/api/workshop/technicians/${t.id}` : '/api/workshop/technicians',
      { name: fv(f, 'name'), phone: fv(f, 'phone'), specialty: fv(f, 'specialty'), hourlyCost: fn(f, 'cost') ?? 0, locationId: fv(f, 'locationId'), isActive: f.get('isActive') === 'on' }, 'حُفظ الفني.', t ? 'PUT' : 'POST'))}>
      <div className="pu-grid"><Field label="الاسم" required><input name="name" required minLength={2} maxLength={100} defaultValue={t?.name} /></Field><Field label="الجوال"><input name="phone" maxLength={30} dir="ltr" defaultValue={t?.phone ?? ''} /></Field>
        <Field label="التخصص"><input name="specialty" maxLength={100} defaultValue={t?.specialty ?? ''} /></Field><Field label="تكلفة الساعة" hint="لحساب هامش أمر الخدمة"><input name="cost" type="number" min={0} step="any" defaultValue={t?.hourlyCost ?? ''} /></Field>
        <Field label="الموقع"><select name="locationId" defaultValue={t?.locationId ?? ''}><option value="">—</option>{meta.data?.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field></div>
      <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={t?.isActive ?? true} /></Field></FormModal> })()}
    {edit && edit.kind === 'svc' && (() => { const s = edit.row as Svc | null; return <FormModal id="ws-svc" title={s ? `تعديل ${s.name}` : 'نوع خدمة'} onClose={() => setEdit(null)} onSubmit={async f => !!(await run('s', s ? `/api/workshop/service-types/${s.id}` : '/api/workshop/service-types',
      { code: fv(f, 'code'), name: fv(f, 'name'), labourRate: fn(f, 'rate') ?? 0, stdHours: fn(f, 'hours') ?? 0, isActive: f.get('isActive') === 'on' }, 'حُفظ نوع الخدمة.', s ? 'PUT' : 'POST'))}>
      <div className="pu-grid"><Field label="الرمز" required><input name="code" required maxLength={30} dir="ltr" defaultValue={s?.code} /></Field><Field label="الاسم" required><input name="name" required minLength={2} maxLength={150} defaultValue={s?.name} /></Field>
        <Field label="سعر ساعة العمل" required><input name="rate" type="number" min={0.01} step="any" required defaultValue={s?.labourRate ?? ''} /></Field><Field label="الساعات المعيارية"><input name="hours" type="number" min={0} step="any" defaultValue={s?.stdHours ?? 1} /></Field></div>
      <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={s?.isActive ?? true} /></Field></FormModal> })()}
    {edit && edit.kind !== 'tech' && edit.kind !== 'svc' && (() => { const r = edit.row as Master | null; return <FormModal id="ws-master" title={r ? `تعديل ${r.name}` : `إضافة ${items.find(i => i.key === edit.kind)?.label}`} onClose={() => setEdit(null)} onSubmit={async f => !!(await run('m', r ? `/api/workshop/masters/${r.id}` : '/api/workshop/masters',
      { kind: edit.kind, code: fv(f, 'code'), name: fv(f, 'name'), parentId: fv(f, 'parentId'), note: fv(f, 'note'), isActive: f.get('isActive') === 'on' }, 'حُفظت القيمة.', r ? 'PUT' : 'POST'))}>
      <div className="pu-grid"><Field label="الرمز" required><input name="code" required maxLength={30} dir="ltr" defaultValue={r?.code} /></Field><Field label="الاسم" required><input name="name" required maxLength={100} defaultValue={r?.name} /></Field>
        {edit.kind === 'Model' && <Field label="الماركة" required><select name="parentId" required defaultValue={r?.parentId ?? ''}><option value="">اختر</option>{brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
        <Field label="ملاحظة"><input name="note" maxLength={300} defaultValue={r?.note ?? ''} /></Field></div>
      <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={r?.isActive ?? true} /></Field></FormModal> })()}
  </div>
}

/* ── reports ────────────────────────────────────────────────────────────── */
interface Rep {
  totals: { jobs: number; open: number; delivered: number; declined: number; invoices: number; revenue: number; vat: number; billed: number; cost?: number | null; margin?: number | null; avgTicket: number }
  byStage: { stage: string; label: string; jobs: number; value: number }[]
  byTechnician: { technicianId: string; technician: string; specialty?: string | null; jobs: number; open: number; delivered: number; hours: number; billedHours: number; productivityPct?: number | null; qcFailures: number; labourCost?: number | null }[]
  jobs: { id: string; no: string; invoiceNo: string; invoiceDate: string; customer: string; plate: string; revenue: number; labourRevenue: number; partsRevenue: number; partsCost?: number | null; labourCost?: number | null; externalCost?: number | null; cost?: number | null; margin?: number | null; marginPct?: number | null }[]
  repeatFaults: { vehicleId: string; plate: string; customer: string; visits: number; repeatedFaults: { code: string; name: string; times: number }[]; comebacks30: number; lastVisit: string }[]
}
export function WsReportsPage() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [tab, setTab] = useState('tech')
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()
  const path = `/api/workshop/reports${qs ? `?${qs}` : ''}`
  const d = useJ<Rep>(path)
  const meta = useMeta()
  const cost = meta.data?.can.cost
  const t = d.data?.totals
  const techCols: Column<Rep['byTechnician'][number]>[] = [
    { key: 't', header: 'الفني', sm: 'lead', render: r => <CellText strong main={r.technician} sub={r.specialty ?? undefined} />, x: [{ path: 'technician', label: 'الفني' }, { path: 'specialty', label: 'التخصص' }] },
    { key: 'j', header: 'الأوامر', num: true, render: r => <CellText mainNum main={r.jobs} sub={`${r.open} مفتوح · ${r.delivered} مسلّم`} />, x: [{ path: 'jobs', label: 'الأوامر', type: 'int', sum: true }, { path: 'open', label: 'مفتوحة', type: 'int' }, { path: 'delivered', label: 'مسلّمة', type: 'int' }] },
    { key: 'h', header: 'ساعات العمل', num: true, render: r => n2(r.hours), x: { path: 'hours', label: 'ساعات العمل', type: 'number', sum: true } },
    { key: 'b', header: 'الساعات المفوترة', num: true, render: r => n2(r.billedHours), x: { path: 'billedHours', label: 'الساعات المفوترة', type: 'number', sum: true } },
    { key: 'p', header: 'الإنتاجية', num: true, render: r => r.productivityPct == null ? '—' : `${n2(r.productivityPct)}٪`, x: { path: 'productivityPct', label: 'الإنتاجية ٪', type: 'number' } },
    { key: 'q', header: 'إخفاق الفحص', num: true, render: r => r.qcFailures, x: { path: 'qcFailures', label: 'إخفاق الفحص', type: 'int', sum: true } },
    ...(cost ? [{ key: 'c', header: 'تكلفة العمالة', num: true, render: (r: Rep['byTechnician'][number]) => sar(r.labourCost), x: { path: 'labourCost', label: 'تكلفة العمالة', type: 'money' as const, sum: true } }] : []),
  ]
  const jobCols2: Column<Rep['jobs'][number]>[] = [
    { key: 'n', header: 'الفاتورة', sm: 'lead', render: r => <CellText strong main={<Link to={`/workshop/jobs/${r.id}`}>{r.invoiceNo}</Link>} sub={`${r.no} · ${r.plate}`} />, x: [{ path: 'invoiceNo', label: 'الفاتورة' }, { path: 'no', label: 'الأمر' }, { path: 'plate', label: 'اللوحة' }, { path: 'invoiceDate', label: 'التاريخ', type: 'date' }] },
    { key: 'c', header: 'العميل', render: r => r.customer, x: { path: 'customer', label: 'العميل' } },
    { key: 'r', header: 'الإيراد', num: true, render: r => <CellText mainNum main={sar(r.revenue)} sub={`عمالة ${sar(r.labourRevenue)} · قطع ${sar(r.partsRevenue)}`} />, x: [{ path: 'revenue', label: 'الإيراد', type: 'money', sum: true }, { path: 'labourRevenue', label: 'إيراد العمالة', type: 'money', sum: true }, { path: 'partsRevenue', label: 'إيراد القطع', type: 'money', sum: true }] },
    ...(cost ? [
      { key: 'k', header: 'التكلفة', num: true, render: (r: Rep['jobs'][number]) => <CellText mainNum main={sar(r.cost)} sub={`قطع ${sar(r.partsCost)} · عمالة ${sar(r.labourCost)}`} />, x: [{ path: 'cost', label: 'التكلفة', type: 'money' as const, sum: true }, { path: 'partsCost', label: 'تكلفة القطع', type: 'money' as const, sum: true }, { path: 'labourCost', label: 'تكلفة العمالة', type: 'money' as const, sum: true }, { path: 'externalCost', label: 'تكلفة خارجية', type: 'money' as const, sum: true }] },
      { key: 'm', header: 'الهامش', num: true, render: (r: Rep['jobs'][number]) => <CellText mainNum main={sar(r.margin)} sub={r.marginPct != null ? `${n2(r.marginPct)}٪` : undefined} />, x: [{ path: 'margin', label: 'الهامش', type: 'money' as const, sum: true }, { path: 'marginPct', label: 'الهامش ٪', type: 'number' as const }] }] : []),
  ]
  const repCols: Column<Rep['repeatFaults'][number]>[] = [
    { key: 'p', header: 'المركبة', sm: 'lead', render: r => <CellText strong main={r.plate} sub={r.customer} />, x: [{ path: 'plate', label: 'اللوحة' }, { path: 'customer', label: 'العميل' }] },
    { key: 'v', header: 'الزيارات', num: true, render: r => r.visits, x: { path: 'visits', label: 'الزيارات', type: 'int' } },
    { key: 'f', header: 'الأعطال المتكررة', render: r => r.repeatedFaults.map(f => `${f.code} ${f.name} ×${f.times}`).join('، ') || '—', x: { path: 'repeatedFaults', label: 'الأعطال المتكررة' } },
    { key: 'c', header: 'عودة خلال 30 يومًا', num: true, render: r => r.comebacks30, x: { path: 'comebacks30', label: 'عودة خلال 30 يومًا', type: 'int' } },
    { key: 'l', header: 'آخر زيارة', render: r => day(r.lastVisit), x: { path: 'lastVisit', label: 'آخر زيارة', type: 'datetime' } },
  ]
  const stageCols: Column<Rep['byStage'][number]>[] = [{ key: 's', header: 'المرحلة', sm: 'lead', render: r => <St s={STAGE_TONE[r.stage] ?? r.stage} label={r.label} />, x: { path: 'label', label: 'المرحلة' } },
    { key: 'j', header: 'الأوامر', num: true, render: r => r.jobs, x: { path: 'jobs', label: 'الأوامر', type: 'int', sum: true } }, { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', label: 'القيمة', type: 'money', sum: true } }]
  const tabs: Record<string, { title: string; rows: string; el: JSX.Element; cols: ReturnType<typeof xcols> }> = d.data ? {
    tech: { title: 'إنتاجية الفنيين', rows: 'byTechnician', cols: xcols(techCols), el: <DataTable className="ds-table stack" columns={techCols} rows={d.data.byTechnician} rowKey={r => r.technicianId} empty={<EmptyState title="لا ساعات في الفترة." />} /> },
    stage: { title: 'الأوامر حسب المرحلة', rows: 'byStage', cols: xcols(stageCols), el: <DataTable className="ds-table stack" columns={stageCols} rows={d.data.byStage} rowKey={r => r.stage} empty={<EmptyState title="لا أوامر." />} /> },
    margin: { title: 'الإيراد والهامش لكل أمر', rows: 'jobs', cols: xcols(jobCols2), el: <DataTable className="ds-table stack" columns={jobCols2} rows={d.data.jobs} rowKey={r => r.id} empty={<EmptyState title="لا فواتير في الفترة." />} /> },
    repeat: { title: 'الأعطال المتكررة', rows: 'repeatFaults', cols: xcols(repCols), el: <DataTable className="ds-table stack" columns={repCols} rows={d.data.repeatFaults} rowKey={r => r.vehicleId} empty={<EmptyState title="لا أعطال متكررة." />} /> },
  } : {}
  const cur = tabs[tab]
  return <div className="ds-stack" data-page="ws-reports">
    <PageHeader title="تقارير مركز الخدمة" icon={ChartColumn} crumbs={[{ label: C }]} subtitle="الأوامر حسب المرحلة والفني، إنتاجية الفنيين (الساعات المفوترة ÷ ساعات العمل)، الإيراد والهامش لكل أمر، والأعطال المتكررة لكل مركبة." />
    <Card><div className="pu-grid"><Field label="من (تاريخ الاستلام)"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field><Field label="إلى"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field></div></Card>
    {!d.data ? (d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />) : <>
      <StatStrip label="الإجماليات" min={150}>
        <StatTile compact label="الأوامر" value={t!.jobs} sub={`${t!.open} مفتوح · ${t!.delivered} مسلّم`} /><StatTile compact label="الفواتير" value={t!.invoices} sub={`متوسط ${sar(t!.avgTicket)}`} />
        <StatTile compact label="الإيراد قبل الضريبة" value={sar(t!.revenue)} sub={`ضريبة ${sar(t!.vat)}`} />
        {cost && <StatTile compact label="الهامش" value={sar(t!.margin)} sub={`التكلفة ${sar(t!.cost)}`} />}
      </StatStrip>
      <Tabs label="التقرير" value={tab} onChange={setTab} items={[{ key: 'tech', label: 'الفنيون' }, { key: 'stage', label: 'المراحل' }, { key: 'margin', label: 'الإيراد والهامش' }, { key: 'repeat', label: 'الأعطال المتكررة' }]} />
      {cur && <Card flush title={cur.title} actions={<ExportButton title={cur.title} path={path} rows={cur.rows} columns={cur.cols} />}>{cur.el}</Card>}
    </>}
  </div>
}
