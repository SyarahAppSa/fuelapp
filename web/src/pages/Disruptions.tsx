// «مركز معالجة التعثر»: late trips, trucks out of service or in the workshop, and readiness blocks on scheduled trips. For each: the reason,
// the affected order and site, the revised arrival and what it does to the site tank, eligible alternatives (truck + driver that pass every
// readiness check for the new time) with the arrival difference, capacity and price basis, and the trucks excluded with their block.
// The decision stays with the user (Assign: Edit): reassign to an alternative, set a new arrival time, or accept the delay — always with a note.
// Layout: a case card per trip (severity, reason, impact, alternatives), the decision in a side drawer.
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Ban, CalendarClock, CircleCheck, Clock, Fuel, Gavel, Hourglass, Info, MapPin, Siren, TriangleExclamationPoint, Truck } from 'lucide-react'
import { api, post, type ReadinessBlock } from '../api'
import { useAction } from '../ui'
import { fromLocalInput, toLocalInput } from '../orders'
import { Badge, Button, Card, DataTable, Drawer, EmptyState, Field, PageHeader, Skeleton, StatStrip, StatTile, StatusChip, type Column, type Tone } from '../ds'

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
type Mode = 'reassign' | 'reschedule' | 'accept-delay'

const n = (v?: number | null) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
const sevTone: Record<Item['severity'], Tone> = { critical: 'solid-crit', high: 'crit', medium: 'warn' }

export default function Disruptions() {
  const [params] = useSearchParams()
  const focus = params.get('trip')
  const q = useQuery({ queryKey: ['disruptions'], queryFn: () => api<List>('/api/disruptions'), refetchInterval: 120_000 })
  useEffect(() => { if (focus && q.data) document.getElementById(`d-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [focus, q.data])
  const d = q.data
  const header = <PageHeader title="مركز معالجة التعثر" icon={Siren} subtitle={<>رحلات متأخرة أو شاحنات معطلة أو موانع جاهزية، بأثرها على خزان الموقع وبدائلها المؤهلة. القرار لك ويُسجَّل.{d && <> · الآن <span className="num">{d.nowText}</span></>}</>} />
  if (q.isError) return <>{header}<div className="err" role="alert">{(q.error as Error).message}</div></>
  if (!d) return <>{header}<div className="ds-stack"><Skeleton h={70} /><Skeleton lines={6} h={18} gap={14} /></div></>
  return (
    <div className="disr">
      {header}
      <StatStrip min={220} label="ملخص">
        <StatTile icon={Siren} tone={d.critical ? 'crit' : ''} label="حرجة" value={d.critical} sub="الخزان ينخفض تحت حد الأمان قبل الوصول" />
        <StatTile icon={Gavel} tone={d.open ? 'warn' : 'ok'} label="مفتوحة تحتاج قرارًا" value={d.open} sub={d.open ? 'بانتظار قرارك' : 'لا شيء ينتظر'} />
        <StatTile icon={Hourglass} tone="info" label="قُبل تأخيرها" value={d.accepted} sub="تبقى للمتابعة حتى تصل" />
      </StatStrip>
      <details className="legend-box"><summary>كيف تُرصد الحالات؟</summary><p>{d.rules.text} البدائل: شاحنة مع سائقها المسند تجتاز كل فحوص الجاهزية للموعد الجديد؛ الشاحنة التي عليها مانع (حتى القابل للتجاوز) تظهر في المستبعدة مع السبب. القرار يبقى لك ويُسجَّل في سجل الرحلة والطلب ويُبلَّغ صاحب الطلب.</p></details>
      {d.items.length === 0 && <Card><EmptyState icon={CircleCheck} title="لا توجد رحلات متعثرة الآن." /></Card>}
      <div className="disr-list">{d.items.map(it => <DisruptionCard key={it.tripId} it={it} focused={focus === it.tripId} />)}</div>
    </div>
  )
}

function DisruptionCard({ it, focused }: { it: Item; focused: boolean }) {
  const act = useAction()
  const [choice, setChoice] = useState<string>(it.alternatives?.[0]?.vehicleId ?? '')
  const [mode, setMode] = useState<Mode>(it.alternatives?.length ? 'reassign' : 'reschedule')
  const [deciding, setDeciding] = useState(false)
  const [result, setResult] = useState<Resolved | null>(null)
  const im = it.tank?.impact
  const alt = it.alternatives?.find(a => a.vehicleId === choice)
  const canDecide = it.canResolve && !it.accepted
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const body = {
      action: mode, note: String(fd.get('note') ?? ''),
      ...(mode === 'reassign' ? { vehicleId: alt?.vehicleId, driverId: alt?.driverId } : {}),
      ...(mode === 'reschedule' ? { eta: fromLocalInput(String(fd.get('eta') ?? '')) } : {}),
    }
    act.run(async () => { setResult(await post<Resolved>(`/api/disruptions/${it.tripId}/resolve`, body)); setDeciding(false) },
      mode === 'reassign' ? `أُسندت الرحلة ${it.tripNo} إلى ${alt?.plate} / ${alt?.driverName}.` : mode === 'reschedule' ? `حُدّد موعد جديد للرحلة ${it.tripNo}.` : `سُجّل قبول تأخير الرحلة ${it.tripNo}.`)
  }
  const pickAlt = (a: Alternative) => { setChoice(a.vehicleId); setMode('reassign'); setDeciding(true) }
  const altCols: Column<Alternative>[] = [
    ...(canDecide ? [{ key: 'pick', header: '', smLabel: 'اختيار', render: (a: Alternative) => <input type="radio" name={`alt-${it.tripId}`} aria-label={`اختيار ${a.plate}`} checked={choice === a.vehicleId && mode === 'reassign'} onClick={e => e.stopPropagation()} onChange={() => { setChoice(a.vehicleId); setMode('reassign') }} /> }] : []),
    { key: 'who', header: 'الشاحنة / السائق', sm: 'lead', render: a => <><b className="num">{a.plate}</b><div className="sub">{a.driverName}</div></> },
    { key: 'pos', header: 'الموقع الحالي', wrap: true, render: a => <span className="sub">{a.positionNote}</span> },
    { key: 'arr', header: 'الوصول المقدّر', render: a => <span className="num">{a.arrivalText}</span> },
    { key: 'diff', header: 'الفرق عن الخطة', render: a => a.diffText, className: a => a.diffMinutes != null && a.diffMinutes < 0 ? 'ok-t' : undefined },
    { key: 'cap', header: 'السعة', wrap: true, sm: 'hide', render: a => <>{a.fits ? <Badge tone="ok">تكفي</Badge> : <Badge tone="warn">أقل</Badge>} <span className="sub">{a.capacityNote}</span></> },
    { key: 'tank', header: 'الخزان عند الوصول', render: a => <><span className="num">{n(a.tankAtArrival)}</span>{a.tankAtArrival != null && <div className="sub">{a.belowSafetyAtArrival ? 'تحت حد الأمان' : 'فوق حد الأمان'}</div>}</>, className: a => a.belowSafetyAtArrival ? 'bad-t' : 'ok-t' },
    { key: 'price', header: 'السعر', wrap: true, sm: 'hide', render: a => <span className="sub">{a.price.rate != null && <span className="num">{a.price.rate} · فرق {a.price.diff} — </span>}{a.price.basis}</span> },
    ...(canDecide ? [{ key: 'go', header: '', smLabel: 'القرار', render: (a: Alternative) => <Button size="sm" variant="ghost" onClick={() => pickAlt(a)}>إسناد</Button> }] : []),
  ]

  return (
    <section id={`d-${it.tripId}`} className={`ds-card disr-card ${it.severity} ${focused ? 'focus' : ''} ${it.accepted ? 'accepted' : ''}`} aria-label={`الرحلة ${it.tripNo}`}>
      <div className="ds-card-h disr-h">
        <div className="ds-card-t">
          <Badge tone={sevTone[it.severity]} icon={it.severity === 'critical' ? Siren : TriangleExclamationPoint}>{it.severityLabel}</Badge>
          <h3><Link className="num" to={`/trips?open=${it.tripId}`}>{it.tripNo}</Link></h3>
          <StatusChip kind="trip" value={it.status} label={it.statusLabel} />
          <span className="sub">{it.driverName} · <span className="num">{it.plate}</span> · <span className="num">{n(it.qty)}</span> لتر {it.product}{it.station && ` من ${it.station}`}</span>
        </div>
        <div className="row">
          {it.accepted ? <Badge tone="ok" icon={CircleCheck}>قُبل التأخير — {it.accepted.by}</Badge>
            : canDecide && <Button variant="primary" size="sm" icon={Gavel} onClick={() => setDeciding(true)}>اتخاذ قرار</Button>}
        </div>
      </div>

      <div className="disr-body">
        <div className="disr-col">
          <h4><TriangleExclamationPoint size={15} aria-hidden />السبب</h4>
          <ul className="disr-reasons">{it.reasons.map((r, i) => <li key={i} data-type={r.type}><b>{r.typeLabel}:</b> {r.text}</li>)}</ul>
          <h4><MapPin size={15} aria-hidden />المتأثر</h4>
          <div>{it.order ? <>الطلب <Link className="num" to={`/orders/${it.order.id}`}>{it.order.no}</Link> ({it.order.priority} · <span className="num">{n(it.order.qtyRequested)}</span> لتر · {it.order.statusLabel})</> : 'رحلة بلا طلب عميل'}</div>
          {it.site && <div>الموقع <Link to={`/sites/${it.site.id}`}>{it.site.name} — {it.site.site}</Link></div>}
        </div>
        <div className="disr-col">
          <h4><Clock size={15} aria-hidden />الوصول</h4>
          <div className="disr-eta">
            <div><small>المجدول</small><b className="num">{it.plannedEtaText}</b></div>
            <ArrowLeft size={18} aria-hidden />
            <div className="now"><small>المتوقع الآن</small><b className="num">{it.revisedEtaText}</b></div>
          </div>
          <div className="sub">{it.etaBasis}</div>
        </div>
        <div className={`disr-tank ${im?.belowSafetyBeforeArrival ? 'bad' : ''}`}>
          <h4><Fuel size={15} aria-hidden />أثره على خزان الموقع</h4>
          {it.tank ? <>
            <div><b>{it.tank.name}</b>: الرصيد <span className="num">{n(it.tank.balance)}</span> · حد الأمان <span className="num">{n(it.tank.safetyLevel)}</span>{it.tank.rate && <> · <span className="num">{n(it.tank.rate.perDay)}</span>/يوم</>}</div>
            <div className="tg-mini"><i style={{ width: `${it.tank.capacity > 0 ? Math.min(100, it.tank.balance / it.tank.capacity * 100) : 0}%` }} /><b style={{ insetInlineStart: `${it.tank.capacity > 0 ? Math.min(100, it.tank.safetyLevel / it.tank.capacity * 100) : 0}%` }} /></div>
            {it.tank.rate && <div className="sub">{it.tank.rate.basisLabel}</div>}
            {im && <>
              <p className="disr-impact">{im.text}</p>
              <div className="disr-kv">
                <div><span className="sub">تحت حد الأمان</span><b className="num">{im.belowSafetyText}</b></div>
                <div><span className="sub">ينفد</span><b className="num">{im.emptyText}</b></div>
                <div><span className="sub">الرصيد عند الوصول</span><b className="num">{n(im.balanceAtArrival)}</b></div>
                <div><span className="sub">أقل من الحد بـ</span><b className="num">{n(im.shortBelowSafety)}</b></div>
              </div></>}
          </> : <div className="sub">{it.tankNote ?? 'لا يوجد خزان للرحلة'}</div>}
        </div>
      </div>

      <div className="disr-alts">
        <h4><Truck size={15} aria-hidden />البدائل المؤهلة <span className="sub">— {it.alternativesNote}</span></h4>
        {it.alternatives && it.alternatives.length > 0 ? (
          <div className="disr-alt-t"><DataTable columns={altCols} rows={it.alternatives} rowKey={a => a.vehicleId} rowAttrs={a => ({ 'data-plate': a.plate })}
            rowClass={a => choice === a.vehicleId && mode === 'reassign' ? 'sel' : undefined} /></div>)
          : <div className="sub disr-none"><Info size={14} aria-hidden /> لا توجد بدائل مؤهلة الآن.</div>}
        {it.excluded && it.excluded.length > 0 && (
          <details className="disr-excluded" open={it.excluded.length <= 3}><summary><Ban size={14} aria-hidden /> مستبعدة لموانع الجاهزية ({it.excluded.length})</summary>
            <ul>{it.excluded.map(x => <li key={x.vehicleId} data-plate={x.plate}><b className="num">{x.plate}</b> / {x.driverName}: {x.blocks.map(b => b.text).join('، ')}</li>)}</ul>
          </details>)}
      </div>

      {((act.banner && !deciding) || result) && <div className="disr-out">
        {!deciding && act.banner}
        {result && (
          <div className="okmsg" role="status">
            {result.label}: الرحلة <span className="num">{result.trip.no}</span> — <span className="num">{result.trip.plate}</span> / {result.trip.driver} · الوصول <span className="num">{result.trip.etaText}</span>
            {result.disruption ? ' · ما زالت في المركز' : ' · خرجت من المركز'}
            {result.warnings.length > 0 && <ul>{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
          </div>)}
      </div>}

      {canDecide && (
        <Drawer open={deciding} onClose={() => setDeciding(false)} title={`قرار الرحلة ${it.tripNo}`} width={520}>
          <form className="disr-decide" onSubmit={submit} aria-label={`قرار ${it.tripNo}`}>
            {act.banner}
            <div className="disr-modes" role="radiogroup" aria-label="القرار">
              <label className={mode === 'reassign' ? 'on' : ''}><input type="radio" checked={mode === 'reassign'} disabled={!it.alternatives?.length} onChange={() => setMode('reassign')} /><Truck size={18} aria-hidden /><span><b>إسناد للبديل المختار</b><small>{it.alternatives?.length ? `${it.alternatives.length} بديل مؤهل` : 'لا بدائل مؤهلة'}</small></span></label>
              <label className={mode === 'reschedule' ? 'on' : ''}><input type="radio" checked={mode === 'reschedule'} onChange={() => setMode('reschedule')} /><CalendarClock size={18} aria-hidden /><span><b>موعد وصول جديد</b><small>تبقى الشاحنة نفسها</small></span></label>
              <label className={mode === 'accept-delay' ? 'on' : ''}><input type="radio" checked={mode === 'accept-delay'} onChange={() => setMode('accept-delay')} /><Hourglass size={18} aria-hidden /><span><b>قبول التأخير</b><small>تبقى للمتابعة</small></span></label>
            </div>
            {mode === 'reassign' && it.alternatives && it.alternatives.length > 0 && (
              <Field label="البديل"><select value={choice} onChange={e => setChoice(e.target.value)}>{it.alternatives.map(a => <option key={a.vehicleId} value={a.vehicleId}>{a.plate} / {a.driverName} · {a.arrivalText} · {a.diffText}</option>)}</select></Field>)}
            {mode === 'reassign' && alt && <div className={`disr-pick ${alt.belowSafetyAtArrival ? 'bad' : ''}`}>
              <div><small>الوصول المقدّر</small><b className="num">{alt.arrivalText}</b></div>
              <div><small>الفرق عن الخطة</small><b>{alt.diffText}</b></div>
              <div><small>الخزان عند الوصول</small><b className="num">{n(alt.tankAtArrival)}</b></div>
              {alt.warnings.length > 0 && <ul className="disr-warn">{alt.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
            </div>}
            {mode === 'reschedule' && <Field label="موعد الوصول الجديد" required><input name="eta" type="datetime-local" required defaultValue={toLocalInput(it.revisedEta ?? undefined)} /></Field>}
            <Field label="ملاحظة القرار" required hint="تُسجَّل في سجل الرحلة والطلب ويُبلَّغ بها صاحب الطلب."><input name="note" required minLength={3} maxLength={1000} placeholder={mode === 'reassign' ? 'مثال: الشاحنة الحالية في الأحساء، البديل عند رأس تنورة' : ''} /></Field>
            <div className="row"><Button type="submit" variant="primary" icon={Gavel} disabled={act.busy || (mode === 'reassign' && !choice)}>
              {mode === 'reassign' ? `إسناد ${alt?.plate ?? ''}` : mode === 'reschedule' ? 'حفظ الموعد' : 'تسجيل قبول التأخير'}</Button>
              <Button onClick={() => setDeciding(false)}>إلغاء</Button></div>
          </form>
        </Drawer>)}
    </section>
  )
}
