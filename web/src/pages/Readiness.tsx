// Fleet readiness screens: the truck's readiness tab (operating status, workshop, its trips classified as running / booking / awaiting / stale),
// the operating status control (في الخدمة / موقوفة / خارج الخدمة, with a reason) and the drivers' leaves. The server enforces every rule and audits changes.
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, can, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { Field, Panel, formData, useAction, useDrivers } from '../ui'
import { dateOnly } from '../orders'
import { PhaseChip } from '../readiness'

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
    <form className="row" onSubmit={submit} style={{ gap: 6, alignItems: 'end', flexWrap: 'wrap' }}>
      <Field label="حالة التشغيل"><select name="status" defaultValue={current} aria-label="حالة التشغيل">{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="السبب *"><input name="reason" required minLength={3} maxLength={500} aria-label="سبب تغيير الحالة" /></Field>
      <button className="btn" disabled={act.busy}>حفظ الحالة</button>
      {act.banner}
    </form>
  )
}

/** «الجاهزية والرحلات» tab of the truck file. */
export function TruckReadiness({ vehicleId }: { vehicleId: string }) {
  const { data: me } = useMe()
  const q = useQuery({ queryKey: ['readiness', 'vehicle', vehicleId], queryFn: () => api<TruckReady>(`/api/readiness/vehicles/${vehicleId}`) })
  const f = q.data
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  if (!f) return <div className="sub">جارٍ التحميل…</div>
  const v = f.vehicle
  const rows = (list: TripRow[]) => list.map(t => (
    <tr key={t.id}><td className="num"><Link to={`/trips?open=${t.id}`}><b>{t.no}</b></Link></td><td><PhaseChip phase={t.phase} label={t.phaseLabel} />{t.staleReason && <div className="sub" style={{ color: 'var(--crit)' }}>{t.staleReason}</div>}</td>
      <td><span className={`chip st-${t.status}`}>{t.statusLabel}</span></td><td>{t.driver}</td><td>{t.customer}</td><td className="num">{fmt(t.qtyRequested)}</td>
      <td className="num">{t.eta ? ksa(t.eta) : '—'}</td><td className="num">{ksa(t.lastActivity)}</td></tr>))
  const head = <thead><tr><th>الرحلة</th><th>التصنيف</th><th>الحالة</th><th>السائق</th><th>العميل</th><th>الكمية</th><th>الوصول المتوقع</th><th>آخر حركة</th></tr></thead>
  return (
    <>
      <Panel title="حالة التشغيل والجاهزية">
        <div style={{ padding: 14 }}>
          <div className="row" style={{ gap: 8 }}><span className={`chip ${v.status === 'Active' ? 'st-Approved' : 'st-UnderReview'}`}>{v.statusLabel}</span>
            {v.statusReason && <span>{v.statusReason}{v.statusSince ? ` · منذ ${dateOnly(v.statusSince)}` : ''}</span>}</div>
          {f.workOrders.map(w => <div key={w.id} className="diff">في الصيانة: أمر الصيانة <b className="num">{w.no}</b> ({w.type}) مفتوح منذ {dateOnly(w.openedAt)}</div>)}
          <div className="sub" style={{ marginTop: 6 }}>السائق المسند: {f.driver?.name ?? '—'}{f.leaves.map(l => <span key={l.id} className="diff"> · {l.kind} {dateOnly(l.from)} ← {dateOnly(l.to)}</span>)}</div>
          <div className="sub">رحلة قديمة تحتاج إغلاقًا: بانتظار التحميل بعد موعدها بأكثر من {f.limits.waitingHours} ساعة، أو جارية دون حركة {f.limits.runningHours} ساعة، أو سُلّمت ولم تُعتمد {f.limits.approvalDays} أيام.</div>
          {can(me, 'Assign', 'Edit') && <div style={{ marginTop: 10 }}><VehicleStatusForm vehicleId={v.id} current={v.status} onDone={() => q.refetch()} /></div>}
        </div>
      </Panel>
      <Panel title={`الرحلات المفتوحة — جارية ${f.counts.running ?? 0} · حجوزات ${f.counts.upcoming ?? 0} · بانتظار الاعتماد ${f.counts.awaiting ?? 0} · قديمة ${f.counts.stale ?? 0}`}
        actions={<Link className="btn" to={`/trips?vehicle=${v.id}&phase=stale`}>القديمة في شاشة الرحلات</Link>}>
        <div className="tblw"><table>{head}<tbody>{rows(f.trips)}</tbody></table></div>
        {f.trips.length === 0 && <div className="sub" style={{ padding: 16 }}>لا توجد رحلات مفتوحة لهذه المركبة.</div>}
      </Panel>
      <Panel title="آخر الرحلات المغلقة"><div className="tblw"><table>{head}<tbody>{rows(f.closed)}</tbody></table></div></Panel>
      {f.history.length > 0 && <Panel title="سجل حالة التشغيل"><div className="tblw"><table><tbody>{f.history.map((h, i) => <tr key={i}><td className="num">{ksa(h.at)}</td><td style={{ whiteSpace: 'normal' }}>{h.detail}</td></tr>)}</tbody></table></div></Panel>}
    </>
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
  const q = useQuery({ queryKey: ['readiness', 'leaves'], queryFn: () => api<Leave[]>('/api/readiness/leaves') })
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const b = formData(form)
    act.run(async () => { const r = await post<{ warnings: string[] }>('/api/readiness/leaves', b); setWarn(r.warnings); form.reset() }, 'سُجّلت الإجازة.')
  }
  function cancel(id: string) {
    const reason = window.prompt('سبب إلغاء الإجازة')
    if (reason && reason.trim().length >= 3) act.run(() => post(`/api/readiness/leaves/${id}/cancel`, { reason }), 'أُلغيت الإجازة.')
  }
  return (
    <Panel title="إجازات السائقين (تمنع الإسناد والنقل في أيامها)">
      {act.banner}{warn.map((w, i) => <div key={i} className="sub" style={{ color: 'var(--warn)', padding: '0 14px' }}>تنبيه: {w}</div>)}
      {edit && <form className="filter" onSubmit={add} style={{ boxShadow: 'none' }}><div className="fg">
        <Field label="السائق *"><select name="driverId" required><option value="">اختر</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="النوع *"><select name="kind" required defaultValue="إجازة سنوية"><option>إجازة سنوية</option><option>إجازة مرضية</option><option>إجازة اضطرارية</option><option>غياب</option></select></Field>
        <Field label="من *"><input name="from" type="date" required /></Field>
        <Field label="إلى *"><input name="to" type="date" required /></Field>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
      </div><div className="actions"><button className="btn pri" disabled={act.busy}>تسجيل الإجازة</button></div></form>}
      <div className="tblw"><table><thead><tr><th>السائق</th><th>النوع</th><th>من</th><th>إلى</th><th>ملاحظة</th>{edit && <th />}</tr></thead>
        <tbody>{q.data?.map(l => <tr key={l.id}><td>{l.driver}{l.current && <span className="chip st-UnderReview" style={{ marginInlineStart: 6 }}>اليوم</span>}</td><td>{l.kind}</td>
          <td className="num">{l.from}</td><td className="num">{l.to}</td><td>{l.note}</td>{edit && <td><button className="btn" onClick={() => cancel(l.id)}>إلغاء</button></td>}</tr>)}</tbody></table></div>
      {q.data?.length === 0 && <div className="sub" style={{ padding: 16 }}>لا توجد إجازات حالية أو قادمة.</div>}
    </Panel>
  )
}
