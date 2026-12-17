// «مركز معالجة التعثر»: late trips, trucks out of service or in the workshop, and readiness blocks on scheduled trips. For each: the reason,
// the affected order and site, the revised arrival and what it does to the site tank, eligible alternatives (truck + driver that pass every
// readiness check for the new time) with the arrival difference, capacity and price basis, and the trucks excluded with their block.
// The decision stays with the user (Assign: Edit): reassign to an alternative, set a new arrival time, or accept the delay — always with a note.
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, post, type ReadinessBlock } from '../api'
import { Field, useAction } from '../ui'
import { fromLocalInput, toLocalInput } from '../orders'

interface Alternative {
  vehicleId: string; plate: string; driverId: string; driverName: string; capacity: number; fits: boolean; capacityNote: string; positionKnown: boolean; positionNote: string
  positioningHours: number; routeHours: number; arrival: string; arrivalText: string; diffMinutes?: number | null; diffText: string; tankAtArrival?: number | null; belowSafetyAtArrival: boolean
  price: { rate?: number | null; diff?: number | null; basis: string }; warnings: string[]
}
interface Item {
  tripId: string; tripNo: string; status: string; statusLabel: string; severity: 'critical' | 'high' | 'medium'; severityLabel: string
  reasons: { type: string; typeLabel: string; code: string; text: string }[]
  plannedEtaText: string; revisedEta?: string | null; revisedEtaText: string; etaBasis: string; routeBasis: string; blocked: boolean
  plate?: string; driverName?: string; qty: number; product: string; station?: string
  order: { id: string; no: string; qtyRequested: number; statusLabel: string; customerRef?: string; priority: string } | null
  site: { id: string; name: string; project?: string; site: string } | null
  tank: { id: string; name: string; balance: number; safetyLevel: number; capacity: number; rate?: { perDay: number; basisLabel: string }
    impact: { belowSafetyText: string; emptyText: string; balanceAtArrival?: number | null; belowSafetyBeforeArrival: boolean; shortBelowSafety?: number | null; hoursBelowSafety?: number | null; text: string } | null } | null
  tankNote?: string | null
  accepted: { at: string; by?: string; note?: string } | null
  alternatives?: Alternative[] | null; excluded?: { vehicleId: string; plate: string; driverName: string; blocks: ReadinessBlock[] }[] | null; alternativesNote?: string | null
  canResolve: boolean
}
interface List { nowText: string; open: number; critical: number; accepted: number; items: Item[]; rules: { text: string } }
interface Resolved { label: string; warnings: string[]; trip: { no: string; etaText: string; plate?: string; driver?: string }; disruption: Item | null }

const n = (v?: number | null) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
const sevChip = { critical: 'st-UnderReview', high: 'st-AwaitingApproval', medium: 'st-WaitingLoad' } as const

export default function Disruptions() {
  const [params] = useSearchParams()
  const focus = params.get('trip')
  const q = useQuery({ queryKey: ['disruptions'], queryFn: () => api<List>('/api/disruptions'), refetchInterval: 120_000 })
  useEffect(() => { if (focus && q.data) document.getElementById(`d-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [focus, q.data])
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const d = q.data
  if (!d) return <div className="sub">جارٍ التحميل…</div>
  return (
    <div className="disr">
      <div className="spread"><h1>مركز معالجة التعثر</h1><span className="sub">الآن <span className="num">{d.nowText}</span></span></div>
      <section className="kpis" aria-label="ملخص">
        <div className={`kpi ${d.critical ? 'attn' : ''}`}><div className="l">حرجة (الخزان ينخفض تحت حد الأمان قبل الوصول)</div><div className="v">{d.critical}</div></div>
        <div className="kpi"><div className="l">مفتوحة تحتاج قرارًا</div><div className="v">{d.open}</div></div>
        <div className="kpi"><div className="l">قُبل تأخيرها</div><div className="v">{d.accepted}</div></div>
      </section>
      <details className="legend-box"><summary>كيف تُرصد الحالات؟</summary><p style={{ padding: '0 14px' }}>{d.rules.text} البدائل: شاحنة مع سائقها المسند تجتاز كل فحوص الجاهزية للموعد الجديد؛ الشاحنة التي عليها مانع (حتى القابل للتجاوز) تظهر في المستبعدة مع السبب. القرار يبقى لك ويُسجَّل في سجل الرحلة والطلب ويُبلَّغ صاحب الطلب.</p></details>
      {d.items.length === 0 && <div className="card" style={{ padding: 16, marginTop: 14 }}>لا توجد رحلات متعثرة الآن.</div>}
      {d.items.map(it => <DisruptionCard key={it.tripId} it={it} focused={focus === it.tripId} />)}
    </div>
  )
}

function DisruptionCard({ it, focused }: { it: Item; focused: boolean }) {
  const act = useAction()
  const [choice, setChoice] = useState<string>(it.alternatives?.[0]?.vehicleId ?? '')
  const [mode, setMode] = useState<'reassign' | 'reschedule' | 'accept-delay'>(it.alternatives?.length ? 'reassign' : 'reschedule')
  const [result, setResult] = useState<Resolved | null>(null)
  const im = it.tank?.impact
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const alt = it.alternatives?.find(a => a.vehicleId === choice)
    const body = {
      action: mode, note: String(fd.get('note') ?? ''),
      ...(mode === 'reassign' ? { vehicleId: alt?.vehicleId, driverId: alt?.driverId } : {}),
      ...(mode === 'reschedule' ? { eta: fromLocalInput(String(fd.get('eta') ?? '')) } : {}),
    }
    act.run(async () => setResult(await post<Resolved>(`/api/disruptions/${it.tripId}/resolve`, body)),
      mode === 'reassign' ? `أُسندت الرحلة ${it.tripNo} إلى ${alt?.plate} / ${alt?.driverName}.` : mode === 'reschedule' ? `حُدّد موعد جديد للرحلة ${it.tripNo}.` : `سُجّل قبول تأخير الرحلة ${it.tripNo}.`)
  }
  return (
    <section id={`d-${it.tripId}`} className={`panel disr-card ${it.severity} ${focused ? 'focus' : ''} ${it.accepted ? 'accepted' : ''}`} aria-label={`الرحلة ${it.tripNo}`} style={{ marginTop: 14 }}>
      <div className="hd spread">
        <div className="row">
          <span className={`chip ${sevChip[it.severity]}`}>{it.severityLabel}</span>
          <h3><Link className="num" to={`/trips?open=${it.tripId}`}>{it.tripNo}</Link></h3>
          <span className={`chip st-${it.status}`}>{it.statusLabel}</span>
          <span className="sub">{it.driverName} · <span className="num">{it.plate}</span> · <span className="num">{n(it.qty)}</span> لتر {it.product}{it.station && ` من ${it.station}`}</span>
        </div>
        {it.accepted && <span className="chip st-Approved">قُبل التأخير — {it.accepted.by}</span>}
      </div>
      <div className="disr-body">
        <div>
          <h4>السبب</h4>
          <ul className="disr-reasons">{it.reasons.map((r, i) => <li key={i} data-type={r.type}><b>{r.typeLabel}:</b> {r.text}</li>)}</ul>
          <h4>المتأثر</h4>
          <div>{it.order ? <>الطلب <Link className="num" to={`/orders/${it.order.id}`}>{it.order.no}</Link> ({it.order.priority} · <span className="num">{n(it.order.qtyRequested)}</span> لتر · {it.order.statusLabel})</> : 'رحلة بلا طلب عميل'}</div>
          {it.site && <div>الموقع <Link to={`/sites/${it.site.id}`}>{it.site.name} — {it.site.site}</Link></div>}
          <h4>الوصول</h4>
          <div>المجدول <span className="num">{it.plannedEtaText}</span> · المتوقع الآن <b className="num">{it.revisedEtaText}</b></div>
          <div className="sub">{it.etaBasis}</div>
        </div>
        <div className={`disr-tank ${im?.belowSafetyBeforeArrival ? 'bad' : ''}`}>
          <h4>أثره على خزان الموقع</h4>
          {it.tank ? <>
            <div><b>{it.tank.name}</b>: الرصيد <span className="num">{n(it.tank.balance)}</span> · حد الأمان <span className="num">{n(it.tank.safetyLevel)}</span>{it.tank.rate && <> · <span className="num">{n(it.tank.rate.perDay)}</span>/يوم</>}</div>
            {it.tank.rate && <div className="sub">{it.tank.rate.basisLabel}</div>}
            {im && <>
              <p className="disr-impact">{im.text}</p>
              <div className="so-kv">
                <div><span className="sub">تحت حد الأمان</span><b className="num">{im.belowSafetyText}</b></div>
                <div><span className="sub">ينفد</span><b className="num">{im.emptyText}</b></div>
                <div><span className="sub">الرصيد عند الوصول</span><b className="num">{n(im.balanceAtArrival)}</b></div>
                <div><span className="sub">أقل من الحد بـ</span><b className="num">{n(im.shortBelowSafety)}</b></div>
              </div></>}
          </> : <div className="sub">{it.tankNote ?? 'لا يوجد خزان للرحلة'}</div>}
        </div>
      </div>

      <div className="disr-alts">
        <h4>البدائل المؤهلة <span className="sub">— {it.alternativesNote}</span></h4>
        {it.alternatives && it.alternatives.length > 0 && (
          <div className="tblw"><table>
            <thead><tr>{it.canResolve && !it.accepted && <th />}<th>الشاحنة / السائق</th><th>الموقع الحالي</th><th>الوصول المقدّر</th><th>الفرق عن الخطة</th><th className="hide-sm">السعة</th><th>الخزان عند الوصول</th><th className="hide-sm">السعر</th></tr></thead>
            <tbody>{it.alternatives.map(a => (
              <tr key={a.vehicleId} className={choice === a.vehicleId && mode === 'reassign' ? 'sel' : ''} data-plate={a.plate}>
                {it.canResolve && !it.accepted && <td><input type="radio" name={`alt-${it.tripId}`} aria-label={`اختيار ${a.plate}`} checked={choice === a.vehicleId && mode === 'reassign'} onChange={() => { setChoice(a.vehicleId); setMode('reassign') }} /></td>}
                <td><b className="num">{a.plate}</b><div className="sub">{a.driverName}</div></td>
                <td className="sub" style={{ whiteSpace: 'normal' }}>{a.positionNote}</td>
                <td className="num">{a.arrivalText}</td>
                <td className={a.diffMinutes != null && a.diffMinutes < 0 ? 'ok-t' : ''}>{a.diffText}</td>
                <td className="hide-sm" style={{ whiteSpace: 'normal' }}>{a.capacityNote}</td>
                <td className={a.belowSafetyAtArrival ? 'bad-t' : 'ok-t'}><span className="num">{n(a.tankAtArrival)}</span>{a.tankAtArrival != null && <div className="sub">{a.belowSafetyAtArrival ? 'تحت حد الأمان' : 'فوق حد الأمان'}</div>}</td>
                <td className="hide-sm sub" style={{ whiteSpace: 'normal' }}>{a.price.rate != null && <span className="num">{a.price.rate} · فرق {a.price.diff} — </span>}{a.price.basis}</td>
              </tr>))}</tbody>
          </table></div>)}
        {it.excluded && it.excluded.length > 0 && (
          <details className="disr-excluded" open={it.excluded.length <= 3}><summary>مستبعدة لموانع الجاهزية ({it.excluded.length})</summary>
            <ul>{it.excluded.map(x => <li key={x.vehicleId} data-plate={x.plate}><b className="num">{x.plate}</b> / {x.driverName}: {x.blocks.map(b => b.text).join('، ')}</li>)}</ul>
          </details>)}
      </div>

      {act.banner}
      {result && (
        <div className="okmsg" role="status" style={{ margin: '0 16px 12px' }}>
          {result.label}: الرحلة <span className="num">{result.trip.no}</span> — <span className="num">{result.trip.plate}</span> / {result.trip.driver} · الوصول <span className="num">{result.trip.etaText}</span>
          {result.disruption ? ' · ما زالت في المركز' : ' · خرجت من المركز'}
          {result.warnings.length > 0 && <ul>{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </div>)}
      {it.canResolve && !it.accepted && (
        <form className="disr-decide" onSubmit={submit} aria-label={`قرار ${it.tripNo}`}>
          <div className="row" role="radiogroup" aria-label="القرار">
            <label><input type="radio" checked={mode === 'reassign'} disabled={!it.alternatives?.length} onChange={() => setMode('reassign')} /> إسناد للبديل المختار</label>
            <label><input type="radio" checked={mode === 'reschedule'} onChange={() => setMode('reschedule')} /> موعد وصول جديد</label>
            <label><input type="radio" checked={mode === 'accept-delay'} onChange={() => setMode('accept-delay')} /> قبول التأخير</label>
          </div>
          <div className="fg">
            {mode === 'reschedule' && <Field label="موعد الوصول الجديد *"><input name="eta" type="datetime-local" required defaultValue={toLocalInput(it.revisedEta ?? undefined)} /></Field>}
            <Field label="ملاحظة القرار *"><input name="note" required minLength={3} maxLength={1000} placeholder={mode === 'reassign' ? 'مثال: الشاحنة الحالية في الأحساء، البديل عند رأس تنورة' : ''} /></Field>
          </div>
          <div className="actions"><button className="btn pri" disabled={act.busy || (mode === 'reassign' && !choice)}>
            {mode === 'reassign' ? `إسناد ${it.alternatives?.find(a => a.vehicleId === choice)?.plate ?? ''}` : mode === 'reschedule' ? 'حفظ الموعد' : 'تسجيل قبول التأخير'}</button></div>
        </form>)}
    </section>
  )
}
