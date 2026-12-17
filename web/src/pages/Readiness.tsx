// Fleet readiness screens: the truck's readiness tab (operating status, workshop, its trips classified as running / booking / awaiting / stale),
// the operating status control (في الخدمة / موقوفة / خارج الخدمة, with a reason) and the drivers' leaves. The server enforces every rule and audits changes.
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarOff, CircleCheck, History, Route, ShieldCheck, Wrench, X } from 'lucide-react'
import { api, can, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { formData, useAction, useDrivers } from '../ui'
import { dateOnly } from '../orders'
import { PhaseChip } from '../readiness'
import { Alert, Badge, Button, Card, DataTable, EmptyState, Field, Modal, Skeleton, StatusChip, type Column } from '../ds'

type VStatus = 'Active' | 'Suspended' | 'OutOfService'
const STATUS: [VStatus, string][] = [['Active', 'في الخدمة'], ['Suspended', 'موقوفة'], ['OutOfService', 'خارج الخدمة']]

interface TripRow { id: string; no: string; status: string; statusLabel: string; phase: string; phaseLabel: string; staleReason?: string; eta?: string; createdAt: string; loadedAt?: string; lastActivity: string; driver?: string; customer?: string; qtyRequested: number }
interface TruckReady {
  vehicle: { id: string; plate: string; status: VStatus; statusLabel: string; statusReason?: string; statusSince?: string }
  driver?: { id: string; name: string }; leaves: { id: string; kind: string; from: string; to: string }[]
  workOrders: { id: string; no: string; type: string; description: string; openedAt: string }[]
  limits: { waitingHours: number; runningHours: number; approvalDays: number; slotHours: number }
  counts: Record<string, number>; trips: TripRow[]; closed: TripRow[]; history: { at: string; detail: string }[]
}

/** Change a truck's operating status with a written reason (Assign: Edit). */
export function VehicleStatusForm({ vehicleId, current, onDone }: { vehicleId: string; current: VStatus; onDone?: () => void }) {
  const act = useAction()
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const b = formData(e.currentTarget)
    act.run(async () => { await post(`/api/readiness/vehicles/${vehicleId}/status`, b); onDone?.() }, 'تم تحديث حالة تشغيل المركبة.')
  }
  return (
    <form className="rd-status" onSubmit={submit}>
      <Field label="حالة التشغيل"><select name="status" defaultValue={current} aria-label="حالة التشغيل">{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="السبب" required><input name="reason" required minLength={3} maxLength={500} aria-label="سبب تغيير الحالة" /></Field>
      <Button type="submit" disabled={act.busy}>حفظ الحالة</Button>
      {act.banner}
    </form>
  )
}

const tripCols: Column<TripRow>[] = [
  { key: 'no', header: 'الرحلة', sm: 'lead', render: t => <Link className="num" to={`/trips?open=${t.id}`}><b>{t.no}</b></Link> },
  { key: 'ph', header: 'التصنيف', wrap: true, render: t => <><PhaseChip phase={t.phase} label={t.phaseLabel} />{t.staleReason && <div className="sub tr-stale">{t.staleReason}</div>}</> },
  { key: 'st', header: 'الحالة', render: t => <StatusChip kind="trip" value={t.status} label={t.statusLabel} /> },
  { key: 'drv', header: 'السائق', render: t => t.driver },
  { key: 'cust', header: 'العميل', wrap: true, render: t => t.customer },
  { key: 'qty', header: 'الكمية', num: true, render: t => fmt(t.qtyRequested) },
  { key: 'eta', header: 'الوصول المتوقع', sm: 'hide', render: t => <span className="num">{t.eta ? ksa(t.eta) : '—'}</span> },
  { key: 'last', header: 'آخر حركة', render: t => <span className="num">{ksa(t.lastActivity)}</span> },
]

/** «الجاهزية والرحلات» tab of the truck file. */
export function TruckReadiness({ vehicleId }: { vehicleId: string }) {
  const { data: me } = useMe()
  const q = useQuery({ queryKey: ['readiness', 'vehicle', vehicleId], queryFn: () => api<TruckReady>(`/api/readiness/vehicles/${vehicleId}`) })
  const f = q.data
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  if (!f) return <Skeleton lines={5} h={18} gap={14} />
  const v = f.vehicle
  return (
    <div className="ds-stack rd-truck">
      <Card title="حالة التشغيل والجاهزية" icon={ShieldCheck}>
        <div className="rd-state">
          <Badge tone={v.status === 'Active' ? 'ok' : 'crit'} dot>{v.statusLabel}</Badge>
          {v.statusReason && <span>{v.statusReason}{v.statusSince ? <span className="sub num"> · منذ {dateOnly(v.statusSince)}</span> : ''}</span>}
        </div>
        {f.workOrders.map(w => <Alert key={w.id} tone="warn"><Wrench size={14} aria-hidden /> في الصيانة: أمر الصيانة <b className="num">{w.no}</b> ({w.type}) مفتوح منذ <span className="num">{dateOnly(w.openedAt)}</span></Alert>)}
        <div className="rd-facts">
          <div><span className="sub">السائق المسند</span><b>{f.driver?.name ?? '—'}</b>{f.leaves.map(l => <span key={l.id} className="diff"> {l.kind} <span className="num">{dateOnly(l.from)} ← {dateOnly(l.to)}</span></span>)}</div>
          <div><span className="sub">متى تُعدّ الرحلة قديمة</span><span>بانتظار التحميل بعد موعدها بأكثر من <span className="num">{f.limits.waitingHours}</span> ساعة، أو جارية دون حركة <span className="num">{f.limits.runningHours}</span> ساعة، أو سُلّمت ولم تُعتمد <span className="num">{f.limits.approvalDays}</span> أيام.</span></div>
        </div>
        {can(me, 'Assign', 'Edit') && <div className="rd-form"><VehicleStatusForm vehicleId={v.id} current={v.status} onDone={() => q.refetch()} /></div>}
      </Card>
      <Card flush icon={Route} title={`الرحلات المفتوحة — جارية ${f.counts.running ?? 0} · حجوزات ${f.counts.upcoming ?? 0} · بانتظار الاعتماد ${f.counts.awaiting ?? 0} · قديمة ${f.counts.stale ?? 0}`}
        actions={<Button size="sm" to={`/trips?vehicle=${v.id}&phase=stale`}>القديمة في شاشة الرحلات</Button>}>
        <DataTable columns={tripCols} rows={f.trips} rowKey={t => t.id} empty="لا توجد رحلات مفتوحة لهذه المركبة." />
      </Card>
      <Card flush icon={CircleCheck} title="آخر الرحلات المغلقة"><DataTable columns={tripCols} rows={f.closed} rowKey={t => t.id} empty="لا توجد رحلات مغلقة." /></Card>
      {f.history.length > 0 && <Card flush icon={History} title="سجل حالة التشغيل">
        <DataTable rows={f.history} rowKey={(_, i) => String(i)} columns={[
          { key: 'at', header: 'الوقت', render: h => <span className="num">{ksa(h.at)}</span> },
          { key: 'd', header: 'التفاصيل', sm: 'lead', wrap: true, render: h => h.detail },
        ]} /></Card>}
    </div>
  )
}

interface Leave { id: string; driverId: string; driver?: string; from: string; to: string; kind: string; note?: string; current: boolean; cancelledAt?: string; cancelReason?: string }

/** Drivers' leaves: on those days the server refuses trips and handovers to the driver. */
export function LeavesPanel() {
  const { data: me } = useMe()
  const edit = can(me, 'Assign', 'Edit')
  const drivers = useDrivers()
  const act = useAction()
  const [warn, setWarn] = useState<string[]>([])
  const [cancelling, setCancelling] = useState<Leave | null>(null)
  const q = useQuery({ queryKey: ['readiness', 'leaves'], queryFn: () => api<Leave[]>('/api/readiness/leaves') })
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const b = formData(form)
    act.run(async () => { const r = await post<{ warnings: string[] }>('/api/readiness/leaves', b); setWarn(r.warnings); form.reset() }, 'سُجّلت الإجازة.')
  }
  function cancel(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const l = cancelling; if (!l) return
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim()
    if (reason.length >= 3) act.run(async () => { await post(`/api/readiness/leaves/${l.id}/cancel`, { reason }); setCancelling(null) }, 'أُلغيت الإجازة.')
  }
  const cols: Column<Leave>[] = [
    { key: 'drv', header: 'السائق', sm: 'lead', render: l => <>{l.driver}{l.current && <Badge tone="crit" className="rd-today">اليوم</Badge>}</> },
    { key: 'kind', header: 'النوع', render: l => l.kind },
    { key: 'from', header: 'من', render: l => <span className="num">{l.from}</span> },
    { key: 'to', header: 'إلى', render: l => <span className="num">{l.to}</span> },
    { key: 'note', header: 'ملاحظة', wrap: true, render: l => l.note },
    ...(edit ? [{ key: 'x', header: '', smLabel: 'إجراء', render: (l: Leave) => <Button size="sm" variant="quiet" icon={X} onClick={() => setCancelling(l)}>إلغاء</Button> }] : []),
  ]
  return (
    <Card title="إجازات السائقين (تمنع الإسناد والنقل في أيامها)" icon={CalendarOff} flush className="rd-leaves">
      {(act.banner || warn.length > 0) && <div className="rd-msgs">{act.banner}{warn.map((w, i) => <div key={i} className="sub" style={{ color: 'var(--warn)' }}>تنبيه: {w}</div>)}</div>}
      {edit && <form className="rd-leave-form" onSubmit={add}><div className="ds-form-grid">
        <Field label="السائق" required><select name="driverId" required><option value="">اختر</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="النوع" required><select name="kind" required defaultValue="إجازة سنوية"><option>إجازة سنوية</option><option>إجازة مرضية</option><option>إجازة اضطرارية</option><option>غياب</option></select></Field>
        <Field label="من" required><input name="from" type="date" required /></Field>
        <Field label="إلى" required><input name="to" type="date" required /></Field>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        <div className="rd-go"><Button type="submit" variant="primary" disabled={act.busy}>تسجيل الإجازة</Button></div>
      </div></form>}
      <DataTable columns={cols} rows={q.data} loading={q.isLoading} rowKey={l => l.id} empty={<EmptyState icon={CalendarOff} title="لا توجد إجازات حالية أو قادمة." />} />
      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="إلغاء الإجازة" width={420}>
        {cancelling && <form className="ds-stack" onSubmit={cancel}>
          <div className="sub">{cancelling.driver} · {cancelling.kind} <span className="num">{cancelling.from} ← {cancelling.to}</span></div>
          <Field label="سبب إلغاء الإجازة" required><input name="reason" required minLength={3} maxLength={500} /></Field>
          <div className="row"><Button type="submit" variant="danger" disabled={act.busy}>إلغاء الإجازة</Button><Button onClick={() => setCancelling(null)}>رجوع</Button></div>
        </form>}
      </Modal>
    </Card>
  )
}
