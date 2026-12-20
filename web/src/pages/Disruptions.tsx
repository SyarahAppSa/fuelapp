// «مركز معالجة التعثر»: late trips, trucks out of service or in the workshop, and readiness blocks on scheduled trips. For each: the reason,
// the affected order and site, the revised arrival and what it does to the site tank, eligible alternatives (truck + driver that pass every
// readiness check for the new time) with the arrival difference, capacity and price basis, and the trucks excluded with their block.
// The decision stays with the user (Assign: Edit): reassign to an alternative, set a new arrival time, or accept the delay — always with a note.
// Layout: a case card per trip — what is late (planned → expected), the impact on the site tank on one time line, then the three decisions
// (reassign to the best alternative / new arrival time / accept the delay) side by side with the same facts, one of them primary; the full
// list of alternatives and the excluded trucks fold underneath, and the decision form opens in a side drawer.
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Ban, CalendarClock, ChevronDown, CircleCheck, ClipboardList, Fuel, Gavel, Hourglass, Info, MapPin, Siren, TriangleExclamationPoint, Truck } from 'lucide-react'
import { api, post, type ReadinessBlock } from '../api'
import { TripLink, useAction } from '../ui'
import { fromLocalInput, toLocalInput } from '../orders'
import { Badge, Button, Card, CellText, ChoiceCard, Collapsible, DataTable, Drawer, EmptyState, Field, LevelBar, Meta, PageHeader, Skeleton, StatusChip, TimeAxis, clockText, type AxisPoint, type Column, type Tone, ExportButton, type XField } from '../ds'

interface Alternative {
  vehicleId: string; plate: string; driverId: string; driverName: string; capacity: number; fits: boolean; capacityNote: string; positionKnown: boolean; positionNote: string
  positioningHours: number; routeHours: number; arrival: string; arrivalText: string; diffMinutes?: number | null; diffText: string; tankAtArrival?: number | null; belowSafetyAtArrival: boolean
  price: { rate?: number | null; diff?: number | null; basis: string }; warnings: string[]
}
interface Item {
  tripId: string; tripNo: string; status: string; statusLabel: string; severity: 'critical' | 'high' | 'medium'; severityLabel: string
  reasons: { type: string; typeLabel: string; code: string; text: string }[]
  plannedEta?: string | null; plannedEtaText: string; revisedEta?: string | null; revisedEtaText: string; etaBasis: string; routeBasis: string; blocked: boolean
  plate?: string; driverName?: string; qty: number; product: string; station?: string
  order: { id: string; no: string; qtyRequested: number; statusLabel: string; customerRef?: string; priority: string } | null
  site: { id: string; name: string; project?: string; site: string } | null
  tank: { id: string; name: string; balance: number; safetyLevel: number; capacity: number; rate?: { perDay: number; basisLabel: string }
    impact: { belowSafetyAt?: string | null; belowSafetyText: string; emptyAt?: string | null; emptyText: string; arrival?: string | null; balanceAtArrival?: number | null; belowSafetyBeforeArrival: boolean; shortBelowSafety?: number | null; hoursBelowSafety?: number | null; text: string } | null } | null
  tankNote?: string | null
  accepted: { at: string; by?: string; note?: string } | null
  alternatives?: Alternative[] | null; excluded?: { vehicleId: string; plate: string; driverName: string; blocks: ReadinessBlock[] }[] | null; alternativesNote?: string | null
  canResolve: boolean
}
interface List { nowText: string; open: number; critical: number; accepted: number; items: Item[]; rules: { text: string } }
interface Resolved { label: string; warnings: string[]; trip: { no: string; etaText: string; plate?: string; driver?: string }; disruption: Item | null }
type Mode = 'reassign' | 'reschedule' | 'accept-delay'

const DISR_X: XField[] = [
  { path: 'tripNo', label: 'الرحلة' }, { path: 'statusLabel', label: 'حالة الرحلة' }, { path: 'severityLabel', label: 'الخطورة' }, { path: 'reasons[].text', label: 'الأسباب' },
  { path: 'plannedEtaText', label: 'الوصول المجدول' }, { path: 'revisedEtaText', label: 'الوصول المعدّل' }, { path: 'blocked', label: 'متوقفة', type: 'bool' },
  { path: 'plate', label: 'الشاحنة' }, { path: 'driverName', label: 'السائق' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'product', label: 'المنتج' },
  { path: 'order.no', label: 'الطلب' }, { path: 'site.name', label: 'الموقع' }, { path: 'tank.name', label: 'الخزان' }, { path: 'tank.impact.text', label: 'الأثر على الخزان' },
  { path: 'accepted.at', label: 'قُبل التأخير', type: 'datetime' }, { path: 'accepted.by', label: 'قبله' }, { path: 'accepted.note', label: 'ملاحظة القبول' },
]
const n = (v?: number | null) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
const fmtCap = (v: number) => `${n(v)} لتر`
const sevTone: Record<Item['severity'], Tone> = { critical: 'solid-crit', high: 'crit', medium: 'warn' }

const clock = clockText
/** «3 س 16 د» from minutes. */
const dur = (min: number) => {
  const m = Math.round(Math.abs(min)), h = Math.floor(m / 60), r = m % 60
  const hs = h === 0 ? '' : h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h <= 10 ? `${h} ساعات` : `${h} ساعة`
  return hs ? (r ? `${hs} و${r} د` : hs) : `${r} دقيقة`
}
const ms = (iso?: string | null) => (iso ? Date.parse(iso) : NaN)

export default function Disruptions() {
  const [params] = useSearchParams()
  const focus = params.get('trip')
  const q = useQuery({ queryKey: ['disruptions'], queryFn: () => api<List>('/api/disruptions'), refetchInterval: 120_000 })
  useEffect(() => { if (focus && q.data) document.getElementById(`d-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [focus, q.data])
  const d = q.data
  const header = <PageHeader title="مركز معالجة التعثر" icon={Siren}
    subtitle={<>رحلات متأخرة أو شاحنات معطلة أو موانع جاهزية، بأثرها على خزان الموقع وبدائلها المؤهلة. القرار لك ويُسجَّل.{d && <> · الآن <span className="num">{d.nowText}</span></>}</>}
    chips={d && <span className="disr-sum" role="group" aria-label="ملخص">
      <Badge tone={d.critical ? 'crit' : 'neutral'} icon={Siren}>حرجة <span className="num">{d.critical}</span></Badge>
      <Badge tone={d.open ? 'warn' : 'ok'} icon={Gavel}>تحتاج قرارًا <span className="num">{d.open}</span></Badge>
      <Badge tone="info" icon={Hourglass}>قُبل تأخيرها <span className="num">{d.accepted}</span></Badge></span>}
    actions={<ExportButton title="الرحلات المتعثرة" path="/api/disruptions" rows="items" columns={DISR_X} />} />
  if (q.isError) return <>{header}<div className="err" role="alert">{(q.error as Error).message}</div></>
  if (!d) return <>{header}<div className="ds-stack"><Skeleton h={70} /><Skeleton lines={6} h={18} gap={14} /></div></>
  return (
    <div className="disr">
      {header}
      {d.items.length === 0 && <Card><EmptyState icon={CircleCheck} title="لا توجد رحلات متعثرة الآن." text="تظهر هنا الرحلة المتأخرة أو الشاحنة المعطلة أو مانع الجاهزية فور رصده." /></Card>}
      <div className="disr-list">{d.items.map(it => <DisruptionCard key={it.tripId} it={it} focused={focus === it.tripId} />)}</div>
      <Collapsible title="كيف تُرصد الحالات؟" icon={Info} className="disr-rules">
        <p>{d.rules.text} البدائل: شاحنة مع سائقها المسند تجتاز كل فحوص الجاهزية للموعد الجديد؛ الشاحنة التي عليها مانع (حتى القابل للتجاوز) تظهر في المستبعدة مع السبب. القرار يبقى لك ويُسجَّل في سجل الرحلة والطلب ويُبلَّغ صاحب الطلب.</p>
      </Collapsible>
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
  const best = it.alternatives?.[0]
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
  const decide = (m: Mode, a?: Alternative) => { if (a) setChoice(a.vehicleId); setMode(m); setDeciding(true) }
  const pickAlt = (a: Alternative) => decide('reassign', a)
  const lateMin = !isNaN(ms(it.revisedEta)) && !isNaN(ms(it.plannedEta)) ? (ms(it.revisedEta) - ms(it.plannedEta)) / 60000 : null
  const belowAt = ms(im?.belowSafetyAt), arrAt = ms(im?.arrival ?? it.revisedEta), emptyAt = ms(im?.emptyAt)
  const tankLow = im?.belowSafetyBeforeArrival
  const altCols: Column<Alternative>[] = [
    ...(canDecide ? [{ key: 'pick', header: '', smLabel: 'اختيار', render: (a: Alternative) => <input type="radio" name={`alt-${it.tripId}`} aria-label={`اختيار ${a.plate}`} checked={choice === a.vehicleId && mode === 'reassign'} onClick={e => e.stopPropagation()} onChange={() => { setChoice(a.vehicleId); setMode('reassign') }} /> }] : []),
    { key: 'who', header: 'الشاحنة / السائق', sm: 'lead', render: a => <CellText strong mainNum main={a.plate} sub={a.driverName} /> },
    { key: 'pos', header: 'الموقع الحالي', render: a => <span className="disr-pos" title={a.positionNote}>{a.positionNote}</span> },
    { key: 'arr', header: 'الوصول المقدّر', render: a => <CellText mainNum main={clock(a.arrival)} sub={a.diffText} /> , className: a => a.diffMinutes != null && a.diffMinutes < 0 ? 'ok-t' : undefined },
    { key: 'tank', header: 'الخزان عند الوصول', num: true, render: a => <CellText mainNum main={n(a.tankAtArrival)} sub={a.tankAtArrival == null ? undefined : a.belowSafetyAtArrival ? 'تحت حد الأمان' : 'فوق حد الأمان'} />, className: a => a.belowSafetyAtArrival ? 'bad-t' : 'ok-t' },
    { key: 'cap', header: 'السعة والسعر', sm: 'hide', render: a => <CellText main={<>{a.fits ? <Badge tone="ok">تكفي</Badge> : <Badge tone="warn">أقل</Badge>} <span className="num">{fmtCap(a.capacity)}</span></>} sub={a.price.rate != null ? `${a.price.rate} · فرق ${a.price.diff ?? 0}` : a.price.basis} /> },
    ...(canDecide ? [{ key: 'go', header: '', smLabel: 'القرار', render: (a: Alternative) => <Button size="sm" variant="ghost" onClick={() => pickAlt(a)}>إسناد</Button> }] : []),
  ]
  const recReassign = !!best && !best.belowSafetyAtArrival
  const tankFact = (v?: number | null, low?: boolean) => ({ k: 'الخزان عند الوصول', v: v == null ? '—' : <><span className="num">{n(v)}</span> <small>{low ? 'تحت الحد' : 'فوق الحد'}</small></>, tone: v == null ? undefined : low ? 'crit' as const : 'ok' as const })

  return (
    <section id={`d-${it.tripId}`} className={`ds-card disr-card ${it.severity} ${focused ? 'focus' : ''} ${it.accepted ? 'accepted' : ''}`} aria-label={`الرحلة ${it.tripNo}`}>
      <header className="disr-h">
        <div className="disr-h-t">
          <Badge tone={sevTone[it.severity]} icon={it.severity === 'critical' ? Siren : TriangleExclamationPoint}>{it.severityLabel}</Badge>
          <h3><Link className="num" to={`/trips/${it.tripId}`}>{it.tripNo}</Link></h3>
          <StatusChip kind="trip" value={it.status} label={it.statusLabel} />
        </div>
        <div className="disr-h-m">
          <Meta icon={Truck}><span className="num">{it.plate}</span> · {it.driverName}</Meta>
          <Meta icon={Fuel}><span className="num">{n(it.qty)}</span> لتر {it.product}{it.station && ` من ${it.station}`}</Meta>
          {it.order && <Meta icon={ClipboardList}><Link className="num" to={`/orders/${it.order.id}`}>{it.order.no}</Link> · {it.order.priority} · {it.order.statusLabel}</Meta>}
          {it.site && <Meta icon={MapPin}><Link to={`/sites/${it.site.id}`}>{it.site.name}</Link></Meta>}
        </div>
        <div className="disr-h-a">
          {it.accepted ? <Badge tone="ok" icon={CircleCheck}>قُبل التأخير — {it.accepted.by}</Badge>
            : canDecide && <Button variant="primary" icon={Gavel} onClick={() => setDeciding(true)}>اتخاذ قرار</Button>}
        </div>
      </header>

      <div className="disr-what">
        <div className="disr-why">
          <h4><TriangleExclamationPoint size={15} aria-hidden />ما الذي تعثّر</h4>
          <ul className="disr-reasons">{it.reasons.map((r, i) => <li key={i} data-type={r.type}><Badge tone={r.type === 'late' ? 'warn' : 'crit'}>{r.typeLabel}</Badge> {r.text}</li>)}</ul>
        </div>
        <div className="disr-eta">
          <div><small>الوصول المجدول</small><b className="num">{clock(it.plannedEta) !== '—' ? clock(it.plannedEta) : it.plannedEtaText}</b></div>
          <ArrowLeft size={18} aria-hidden />
          <div className="now"><small>المتوقع الآن</small><b className="num">{it.revisedEta ? clock(it.revisedEta) : it.revisedEtaText}</b>{lateMin != null && lateMin > 0 && <span className="disr-late">متأخر {dur(lateMin)}</span>}</div>
          <p className="sub">{it.etaBasis}</p>
        </div>
      </div>

      <div className={`disr-impact ${tankLow ? 'bad' : ''}`}>
        <div className="disr-impact-h">
          <h4><Fuel size={15} aria-hidden />الأثر على {it.tank ? `«${it.tank.name}»` : 'خزان الموقع'}</h4>
          {it.tank && <span className="disr-tank-f">
            <LevelBar value={it.tank.balance} capacity={it.tank.capacity} safety={it.tank.safetyLevel} label={`الرصيد ${n(it.tank.balance)} من ${n(it.tank.capacity)}`} />
            <span className="sub">الرصيد <b className="num">{n(it.tank.balance)}</b> · حد الأمان <span className="num">{n(it.tank.safetyLevel)}</span>{it.tank.rate && <> · الاستهلاك <span className="num">{n(it.tank.rate.perDay)}</span>/يوم</>}</span></span>}
        </div>
        {it.tank && im ? <>
          {tankLow && <p className="disr-headline">ينخفض الخزان تحت حد الأمان <b className="num">{clock(im.belowSafetyAt)}</b> قبل الوصول المتوقع <b className="num">{clock(im.arrival ?? it.revisedEta)}</b>{im.hoursBelowSafety != null && <> — نحو {dur(im.hoursBelowSafety * 60)} تحت الحد</>}</p>}
          <TimeAxis tone={tankLow ? 'bad' : 'ok'} zone={tankLow && !isNaN(belowAt) && !isNaN(arrAt) ? [belowAt, arrAt] : null}
            points={[
              { key: 'now', at: Date.now(), label: 'الآن', tone: 'brand' },
              { key: 'below', at: belowAt, label: 'تحت حد الأمان', sub: clock(im.belowSafetyAt), tone: 'crit' },
              { key: 'arr', at: arrAt, label: 'الوصول المتوقع', sub: clock(im.arrival ?? it.revisedEta), tone: tankLow ? 'crit' : 'ok', solid: true, icon: Truck },
              ...(best && canDecide ? [{ key: 'alt', at: ms(best.arrival), label: `البديل ${best.plate}`, sub: clock(best.arrival), tone: (best.belowSafetyAtArrival ? 'warn' : 'ok') as AxisPoint['tone'], solid: true, icon: Truck }] : []),
              { key: 'empty', at: emptyAt, label: 'ينفد', sub: clock(im.emptyAt), tone: 'crit', solid: true },
            ]}
            verdict={<>الرصيد عند الوصول <span className="num">{n(im.balanceAtArrival)}</span>{im.shortBelowSafety ? <> — أقل من الحد بـ <span className="num">{n(im.shortBelowSafety)}</span></> : ' — فوق حد الأمان'}</>} />
          <p className="sub disr-impact-t">{im.text}{it.tank.rate && ` (${it.tank.rate.basisLabel})`}</p>
        </> : <div className="sub">{it.tankNote ?? 'لا يوجد خزان للرحلة'}</div>}
      </div>

      {!it.accepted && <div className="disr-opts">
        <h4><Gavel size={15} aria-hidden />الخيارات {canDecide ? <span className="sub">— قارن ثم اختر؛ القرار يُسجَّل بملاحظة</span> : <span className="sub">— ليست لديك صلاحية القرار</span>}</h4>
        <div className="disr-choices">
          <ChoiceCard icon={Truck} title="إسناد إلى بديل" data-option="reassign" recommended={recReassign ? 'الأنسب' : undefined} disabled={!best}
            sub={best ? <><span className="num">{best.plate}</span> · {best.driverName}</> : 'لا توجد بدائل مؤهلة الآن'}
            facts={best ? [
              { k: 'الوصول', v: <span className="num">{clock(best.arrival)}</span> },
              { k: 'عن الخطة', v: best.diffText, tone: best.diffMinutes != null && best.diffMinutes < 0 ? 'ok' : 'warn' },
              tankFact(best.tankAtArrival, best.belowSafetyAtArrival),
              { k: 'الموقع الآن', v: <span className="disr-pos">{best.positionNote}</span> },
            ] : [{ k: 'السبب', v: it.alternativesNote ?? '—' }]}
            note={best && best.warnings.length > 0 ? best.warnings.join(' · ') : undefined}
            action={canDecide && best ? <Button variant={recReassign ? 'primary' : 'secondary'} icon={Truck} onClick={() => decide('reassign', best)}>إسناد {best.plate}</Button> : undefined} />
          <ChoiceCard icon={CalendarClock} title="موعد وصول جديد" data-option="reschedule" sub={<>تبقى الشاحنة نفسها <span className="num">{it.plate}</span></>}
            facts={[
              { k: 'الوصول', v: <span className="num">{clock(it.revisedEta)}</span> },
              { k: 'عن الخطة', v: lateMin != null && lateMin > 0 ? `متأخر ${dur(lateMin)}` : '—', tone: lateMin != null && lateMin > 0 ? 'warn' : undefined },
              tankFact(im?.balanceAtArrival, tankLow),
              { k: 'العميل', v: 'يُبلَّغ بالموعد الجديد' },
            ]}
            action={canDecide ? <Button variant={!best ? 'primary' : 'secondary'} icon={CalendarClock} onClick={() => decide('reschedule')}>تحديد موعد</Button> : undefined} />
          <ChoiceCard icon={Hourglass} title="قبول التأخير" data-option="accept-delay" sub="تبقى الرحلة للمتابعة حتى تصل"
            facts={[
              { k: 'الوصول', v: <span className="num">{clock(it.revisedEta)}</span> },
              { k: 'عن الخطة', v: lateMin != null && lateMin > 0 ? `متأخر ${dur(lateMin)}` : '—', tone: lateMin != null && lateMin > 0 ? 'warn' : undefined },
              tankFact(im?.balanceAtArrival, tankLow),
              { k: 'تحت حد الأمان', v: im?.hoursBelowSafety ? dur(im.hoursBelowSafety * 60) : 'لا', tone: im?.hoursBelowSafety ? 'crit' : 'ok' },
            ]}
            action={canDecide ? <Button icon={Hourglass} onClick={() => decide('accept-delay')}>قبول التأخير</Button> : undefined} />
        </div>
      </div>}

      {((it.alternatives?.length ?? 0) > 0 || (it.excluded?.length ?? 0) > 0) && (
        <details className="disr-more">
          <summary><Truck size={15} aria-hidden /><b>كل البدائل المؤهلة</b> <span className="ds-count num">{it.alternatives?.length ?? 0}</span>
            {(it.excluded?.length ?? 0) > 0 && <span className="sub">· مستبعدة لموانع الجاهزية <span className="num">{it.excluded!.length}</span></span>}<ChevronDown size={16} className="ds-coll-c" aria-hidden /></summary>
          <div className="disr-alts">
            {it.alternativesNote && <div className="sub">{it.alternativesNote}</div>}
            {it.alternatives && it.alternatives.length > 0 ? (
              <div className="disr-alt-t ds-list"><DataTable className="ds-table stack" columns={altCols} rows={it.alternatives} rowKey={a => a.vehicleId} rowAttrs={a => ({ 'data-plate': a.plate })}
                rowClass={a => choice === a.vehicleId && mode === 'reassign' ? 'sel' : undefined} /></div>)
              : <div className="sub disr-none"><Info size={14} aria-hidden /> لا توجد بدائل مؤهلة الآن.</div>}
            {it.excluded && it.excluded.length > 0 && (
              <div className="disr-excluded"><h5><Ban size={14} aria-hidden /> مستبعدة لموانع الجاهزية ({it.excluded.length})</h5>
                <ul>{it.excluded.map(x => <li key={x.vehicleId} data-plate={x.plate}><b className="num">{x.plate}</b> <span className="sub">{x.driverName}</span><span>{x.blocks.map(b => b.text).join('، ')}</span></li>)}</ul>
              </div>)}
          </div>
        </details>)}

      {((act.banner && !deciding) || result) && <div className="disr-out">
        {!deciding && act.banner}
        {result && (
          <div className="okmsg" role="status">
            {result.label}: الرحلة <TripLink id={it.tripId} no={result.trip.no} /> — <span className="num">{result.trip.plate}</span> / {result.trip.driver} · الوصول <span className="num">{result.trip.etaText}</span>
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
