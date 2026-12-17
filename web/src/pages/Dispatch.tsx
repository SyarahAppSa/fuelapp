// «لوحة التوزيع»: pick an open order, pick a truck (its assigned driver comes with it), then the loading station, loading request no. and quantity.
// Readiness badges come from the server. Before sending, the server's pre-check shows every cause that would block the trip (truck status,
// driver leave, time conflict with a running trip or a booking, workshop, expired documents); overridable causes need a written reason (audited).
// Layout: a selection bar (order → truck → assign), «بحاجة إلى إسناد» beside the trucks grouped by readiness (ready first, the blocked ones
// last with their reason), the drivers folded underneath, and the assignment form in a side drawer.
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, ClipboardList, FileWarning, Send, ShieldAlert, Truck, UserRound, Workflow, X } from 'lucide-react'
import { api, fmt, post } from '../api'
import { dateOnly, fromLocalInput, type OrderStatus, type Priority } from '../orders'
import { CheckNotice, RefusalView } from '../readiness'
import { useReadinessCheck } from '../readinessData'
import {
  Alert, Badge, Button, CellText, Collapsible, DataTable, DateCell, Drawer, EmptyState, Field, ListCard, PageHeader, ReasonLine, Skeleton, StatusTabs, type Column, type Tone,
} from '../ds'

interface DocBadge { type: string; mandatory: boolean; status: 'soon' | 'expired'; label: string; expiry?: string }
interface BoardTrip { id: string; no: string; status: string; statusLabel: string; phase: string; phaseLabel: string; staleReason?: string; eta?: string }
type OrderR = { id: string; no: string; customerName: string; site: string; customerRef?: string; typeLabel: string; priority: Priority; priorityLabel: string; status: OrderStatus; statusLabel: string; product: string; qtyRequested: number; requestedTo?: string; toDispatch: number; remaining: number; late: boolean; trips: number }
type TruckR = { id: string; plate: string; trailerPlate?: string; internalNo?: string; capacity: number; driverId?: string; driver?: string; state: string; states: string[]; available: boolean; blocked: boolean; openTrip?: string; runningTrip?: string; workOrder?: string; documents: DocBadge[]; trips: BoardTrip[]; statusLabel: string; statusReason?: string }
type DriverR = { id: string; name: string; empNo?: string; plate?: string; state: string; states: string[]; available: boolean; present: boolean; blocked: boolean; openTrip?: string; runningTrip?: string; documents: DocBadge[]; trips: BoardTrip[]; onLeave?: { kind: string; from: string; to: string } }
interface Board { orders: OrderR[]; trucks: TruckR[]; drivers: DriverR[]; stations: { id: string; name: string; type: string }[]; canDispatch: boolean }

/** Server state text → chip tone (kept in one place; the text comes from the server). */
const stateTone = (s: string): Tone => s === 'متاحة' || s === 'متاح' ? 'ok' : s === 'حاضر اليوم' ? 'info' : s === 'رحلة جارية' ? 'info'
  : /حجز|حجوزات/.test(s) ? 'neutral' : s === 'في الصيانة' || s === 'وثيقة تقارب الانتهاء' ? 'warn' : 'crit'

type Group = 'ready' | 'busy' | 'blocked'
const group = (t: { available: boolean; blocked: boolean }): Group => t.blocked ? 'blocked' : t.available ? 'ready' : 'busy'
const ORDER: Record<Group, number> = { ready: 0, busy: 1, blocked: 2 }

/** Open trips of a truck / driver as small chips: phase (running, booking with its day, stale to close) + the trip number, each opening the trip. */
function TripLines({ list }: { list: BoardTrip[] }) {
  if (list.length === 0) return null
  return <span className="dp-trips">{list.map(t => <Link key={t.id} to={`/trips?open=${t.id}`} onClick={e => e.stopPropagation()} className={`chip dp-trip ph-${t.phase}`} title={t.staleReason ?? (t.eta ? `${t.phaseLabel} · ${dateOnly(t.eta)}` : t.phaseLabel)}>
    <i className="dot" aria-hidden />{t.phaseLabel} <span className="num">{t.no}</span></Link>)}</span>
}
/** Trip-phase states are shown by the trip chips themselves. */
const TRIP_STATE = /رحلة جارية|حجز|حجوزات|حجزان/

/** Why a truck / driver is not free: status reason, work order, documents — one muted line (the rest in the tooltip). */
const reasonsOf = (x: { documents: DocBadge[]; statusReason?: string; statusLabel?: string; workOrder?: string; onLeave?: DriverR['onLeave'] }) => [
  x.statusReason ? `${x.statusLabel}: ${x.statusReason}` : null,
  x.workOrder ? `أمر صيانة ${x.workOrder}` : null,
  x.onLeave ? `${x.onLeave.kind} ${dateOnly(x.onLeave.from)} ← ${dateOnly(x.onLeave.to)}` : null,
  ...x.documents.map(d => `${d.type}: ${d.label} ${dateOnly(d.expiry)}`),
]
const reasonTone = (x: { documents: DocBadge[]; blocked: boolean }) => x.blocked || x.documents.some(d => d.status === 'expired') ? 'crit' as const : 'warn' as const

const States = ({ states, trips }: { states: string[]; trips: BoardTrip[] }) => <span className="dp-states">{states.filter(s => trips.length === 0 || !TRIP_STATE.test(s)).map(s => <Badge key={s} tone={stateTone(s)} dot>{s}</Badge>)}</span>

export default function Dispatch() {
  const [params] = useSearchParams()
  const qc = useQueryClient()
  const [orderId, setOrderId] = useState<string | null>(params.get('order'))
  const [truckId, setTruckId] = useState<string | null>(null)
  const [eta, setEta] = useState('')
  const [oTab, setOTab] = useState('')
  const [tTab, setTTab] = useState('')
  const [result, setResult] = useState<{ tripId: string; tripNo: string; warnings: string[] } | null>(null)
  const board = useQuery({ queryKey: ['dispatch'], queryFn: () => api<Board>('/api/dispatch'), refetchInterval: 60_000 })
  const [pickedDriver, setPickedDriver] = useState<string>('')
  const pickedTruck = board.data?.trucks.find(t => t.id === truckId)
  const check = useReadinessCheck(pickedTruck?.id, pickedDriver || pickedTruck?.driverId, fromLocalInput(eta || undefined))
  const send = useMutation({
    mutationFn: (body: Record<string, unknown>) => post<{ tripId: string; tripNo: string; warnings: string[] }>(`/api/orders/${orderId}/trips`, body),
    onSuccess: (r) => { setResult(r); setTruckId(null); setEta(''); qc.invalidateQueries() },
  })
  const b = board.data
  const header = <PageHeader title="لوحة التوزيع" icon={Workflow} subtitle="اختر طلبًا ينتظر الإسناد، ثم شاحنة جاهزة، ثم أكمل بيانات التحميل. يظهر أي مانع وسببه قبل الإرسال." />
  if (board.isError) return <>{header}<div className="err" role="alert">{(board.error as Error).message}</div></>
  if (!b) return <>{header}<div className="ds-stack"><Skeleton h={64} /><div className="ds-grid-2"><Skeleton lines={6} h={18} gap={14} /><Skeleton lines={6} h={18} gap={14} /></div></div></>
  const order = b.orders.find(o => o.id === orderId)
  const truck = b.trucks.find(t => t.id === truckId)
  const pickTruck = (t: TruckR) => { setTruckId(t.id); setPickedDriver(''); send.reset() }
  const pickOrder = (o: OrderR) => { setOrderId(o.id); setResult(null); send.reset() }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const v = (k: string) => { const s = String(f.get(k) ?? '').trim(); return s === '' ? undefined : s }
    setResult(null)
    send.mutate({ vehicleId: truckId, driverId: v('driverId'), stationId: v('stationId'), sourceRef: v('sourceRef'), qty: Number(v('qty')), eta: fromLocalInput(v('eta')), overrideReason: v('overrideReason') })
  }

  const late = b.orders.filter(o => o.late).length, urgent = b.orders.filter(o => o.priority === 'Urgent').length
  const orders = b.orders.filter(o => !oTab || (oTab === 'late' ? o.late : o.priority === 'Urgent'))
  const toDispatch = b.orders.reduce((a, o) => a + (o.toDispatch || 0), 0)
  const count = (g: Group) => b.trucks.filter(t => group(t) === g).length
  const trucks = b.trucks.filter(t => !tTab || group(t) === tTab).sort((x, y) => ORDER[group(x)] - ORDER[group(y)])
  const driversFree = b.drivers.filter(d => d.available).length

  const orderCols: Column<OrderR>[] = [
    { key: 'no', header: 'الطلب', sm: 'lead', render: o => <span className="dp-ono"><span className="dp-ono-t"><b className="num">{o.no}</b>{o.priority === 'Urgent' && <Badge tone="crit">{o.priorityLabel}</Badge>}{o.late && <Badge tone="crit" dot>متأخر</Badge>}</span>
      <span className={`ds-cell-s${o.late ? ' dp-late' : ''}`}>التسليم حتى <DateCell iso={o.requestedTo} time={false} /></span></span> },
    { key: 'cust', header: 'العميل والموقع', render: o => <CellText main={o.customerName} sub={`${o.site} · ${o.typeLabel}`} /> },
    { key: 'qty', header: 'للإسناد', num: true, render: o => {
      const done = Math.max(0, o.qtyRequested - o.toDispatch)
      return <span className="dp-qty"><b className="num">{fmt(o.toDispatch)}</b><span className="dp-qty-bar" title={`مُسند ${fmt(done)} من ${fmt(o.qtyRequested)}`}><i style={{ width: `${o.qtyRequested ? done / o.qtyRequested * 100 : 0}%` }} /></span><span className="sub num">من {fmt(o.qtyRequested)} · {o.trips} {o.trips === 1 ? 'رحلة' : 'رحلات'}</span></span>
    } },
  ]
  const truckCols: Column<TruckR>[] = [
    { key: 'plate', header: 'الشاحنة', sm: 'lead', render: t => <CellText strong mainNum main={t.plate} sub={`${fmt(t.capacity)} لتر${t.trailerPlate ? ` · مقطورة ${t.trailerPlate}` : ''}`} /> },
    { key: 'drv', header: 'السائق المسند', render: t => t.driver ?? <span className="sub">بلا سائق</span> },
    { key: 'st', header: 'الجاهزية والرحلات المفتوحة', sm: 'full', render: t => <span className="ds-stcell"><span className="dp-chips"><States states={t.states} trips={t.trips} /><TripLines list={t.trips} /></span><ReasonLine reasons={reasonsOf(t)} tone={reasonTone(t)} /></span> },
  ]
  const driverCols: Column<DriverR>[] = [
    { key: 'name', header: 'السائق', sm: 'lead', render: d => <CellText strong main={d.name} sub={d.empNo} subNum /> },
    { key: 'plate', header: 'الشاحنة', render: d => <span className="num">{d.plate ?? '—'}</span> },
    { key: 'st', header: 'الحالة والرحلات المفتوحة', sm: 'full', render: d => <span className="ds-stcell"><span className="dp-chips"><States states={d.states} trips={d.trips} /><TripLines list={d.trips} /></span><ReasonLine reasons={reasonsOf(d)} tone={reasonTone(d)} /></span> },
  ]
  const clear = (what: 'order' | 'truck') => { if (what === 'order') setOrderId(null); else setTruckId(null); send.reset() }

  return (
    <>
      {header}
      {result && <div className="okmsg dp-result" role="status"><CircleCheck size={17} aria-hidden /><div>أُسندت الرحلة <Link to={`/trips?open=${result.tripId}`} className="num">{result.tripNo}</Link> وأُرسل إشعار للسائق.
        {result.warnings.map((w, i) => <div key={i} className="dp-warn">تنبيه: {w}</div>)}</div></div>}

      <ol className="dp-steps" aria-label="خطوات الإسناد">
        <li className={order ? 'done' : 'now'}><span className="dp-n">{order ? <CircleCheck size={16} aria-hidden /> : 1}</span><div><small>الطلب</small>{order ? <b><span className="num">{order.no}</span> <span className="sub">{order.customerName} · <span className="num">{fmt(order.toDispatch)}</span> لتر</span></b> : <b>اختر طلبًا من «بحاجة إلى إسناد»</b>}</div>
          {order && <button type="button" className="dp-x" aria-label="إلغاء اختيار الطلب" onClick={() => clear('order')}><X size={14} aria-hidden /></button>}</li>
        <li className={truck ? 'done' : order ? 'now' : ''}><span className="dp-n">{truck ? <CircleCheck size={16} aria-hidden /> : 2}</span><div><small>الشاحنة</small>{truck ? <b><span className="num">{truck.plate}</span> <span className="sub">{truck.driver ?? 'بلا سائق مسند'}</span></b> : <b>اختر شاحنة جاهزة</b>}</div></li>
        <li className={order && truck ? 'now' : ''}><span className="dp-n">3</span><div><small>الإسناد</small><b>{b.canDispatch ? 'موقع التعبئة ورقم الطلب والكمية' : 'ليست لديك صلاحية الإسناد'}</b></div></li>
      </ol>

      <div className="dispatch dp-board">
        <ListCard className="dp-orders" data-step="1"
          tabs={<><div className="dp-card-h"><span className="dp-n sm">1</span><h2>بحاجة إلى إسناد</h2><span className="sub"><b className="num">{fmt(toDispatch)}</b> لتر</span></div>
            <StatusTabs label="الطلبات" value={oTab} onChange={setOTab} items={[
              { key: '', label: 'الكل', count: b.orders.length },
              { key: 'late', label: 'متأخرة', count: late, tone: late ? 'crit' : undefined },
              { key: 'urgent', label: 'عاجلة', count: urgent, tone: urgent ? 'warn' : undefined }]} /></>}>
          <DataTable className="ds-table stack" columns={orderCols} rows={orders} rowKey={o => o.id} onRowClick={pickOrder}
            rowClass={o => [o.id === orderId ? 'picked' : '', o.late ? 'flag' : ''].join(' ').trim() || undefined}
            empty={<EmptyState icon={ClipboardList} title={oTab ? 'لا طلبات هنا.' : 'لا توجد طلبات بحاجة إلى إسناد.'} />} />
        </ListCard>

        <div className="dp-side">
          <ListCard className="dp-trucks" data-step="2"
            tabs={<><div className="dp-card-h"><span className="dp-n sm">2</span><h2>الشاحنات</h2><span className="sub">اضغط شاحنة لإسنادها</span></div>
              <StatusTabs label="جاهزية الشاحنات" value={tTab} onChange={setTTab} items={[
                { key: '', label: 'الكل', count: b.trucks.length },
                { key: 'ready', label: 'جاهزة', count: count('ready'), tone: 'ok', title: 'بلا رحلة جارية ولا مانع' },
                { key: 'busy', label: 'مشغولة', count: count('busy'), title: 'رحلة جارية أو في الصيانة' },
                { key: 'blocked', label: 'عليها مانع', count: count('blocked'), tone: count('blocked') ? 'crit' : undefined }]} /></>}>
            <DataTable className="ds-table stack" columns={truckCols} rows={trucks} rowKey={t => t.id} onRowClick={pickTruck}
              rowClass={t => [t.id === truckId ? 'picked' : '', group(t) === 'blocked' ? 'flag' : group(t) === 'busy' ? 'dp-busy' : ''].join(' ').trim() || undefined}
              empty={<EmptyState icon={Truck} title="لا شاحنات هنا." />} />
          </ListCard>
          <Collapsible title="السائقون" icon={UserRound} count={b.drivers.length} className="dp-drivers">
            <div className="dp-drv-sum sub">متاحون <b className="num">{driversFree}</b> من <span className="num">{b.drivers.length}</span> · حاضرون اليوم <b className="num">{b.drivers.filter(d => d.present).length}</b></div>
            <div className="ds-list"><DataTable className="ds-table stack" columns={driverCols} rows={b.drivers} rowKey={d => d.id} rowClass={d => d.blocked ? 'flag' : undefined} empty="لا يوجد سائقون." /></div>
          </Collapsible>
        </div>
      </div>

      {b.canDispatch && (
        <Drawer open={!!(order && truck)} onClose={() => { setTruckId(null); send.reset() }} title="إسناد رحلة" width={600} className="dp-drawer">
          {order && truck && (
            <form className="dp-form" onSubmit={submit} key={`${orderId}-${truckId}`}>
              <div className="dp-pick">
                <div><small><ClipboardList size={13} aria-hidden /> الطلب</small><b className="num">{order.no}</b><span className="sub">{order.customerName} · للإسناد <span className="num">{fmt(order.toDispatch)}</span> لتر</span></div>
                <div><small><Truck size={13} aria-hidden /> الشاحنة</small><b className="num">{truck.plate}</b><span className="sub">{truck.driver ?? 'بلا سائق مسند'} · <span className="num">{fmt(truck.capacity)}</span> لتر</span></div>
              </div>
              {!truck.available && <Alert tone={truck.blocked ? 'crit' : 'warn'}><b>حالة الشاحنة: {truck.states.join('، ')}</b>
                {reasonsOf(truck).filter(Boolean).map((r, i) => <div key={i} className="sub"><FileWarning size={12} aria-hidden /> {r}</div>)}</Alert>}
              <div className="ds-form-grid">
                <Field label="السائق"><select name="driverId" defaultValue={truck.driverId ?? ''} onChange={e => { setPickedDriver(e.target.value); send.reset() }}><option value="">— السائق المسند للشاحنة —</option>
                  {b.drivers.map(d => <option key={d.id} value={d.id}>{d.name} · {d.state}</option>)}</select></Field>
                <Field label="موقع التعبئة" required><select name="stationId" required><option value="">اختر</option>{b.stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
                <Field label="رقم طلب التحميل" required><input name="sourceRef" required maxLength={60} /></Field>
                <Field label="الكمية (لتر)" required><input name="qty" type="number" min={1} max={200000} required defaultValue={Math.min(order.toDispatch || order.qtyRequested, truck.capacity || order.qtyRequested)} /></Field>
                <Field label="الوصول المتوقع" hint="لفحص تعارض المواعيد"><input name="eta" type="datetime-local" value={eta} onChange={e => { setEta(e.target.value); send.reset() }} /></Field>
              </div>
              {!send.error && check.data && (check.data.blocked || check.data.warnings.length > 0) && (
                <div className={`dp-check ${check.data.blocked ? (check.data.overridable ? 'ov' : 'no') : 'ok'}`}>
                  <div className="dp-check-h"><ShieldAlert size={16} aria-hidden /><b>{check.data.blocked ? (check.data.overridable ? 'موانع تقبل التجاوز بسبب مكتوب' : 'موانع لا تقبل التجاوز') : 'تنبيهات'}</b></div>
                  <CheckNotice check={check.data} />
                  {check.data.blocked && check.data.overridable && (
                    <Field label="سبب التجاوز (يُسجّل في سجل الطلب والرحلة)"><textarea name="overrideReason" maxLength={500} rows={2} /></Field>)}
                </div>)}
              <RefusalView error={send.error} />
              <div className="dp-actions"><Button type="submit" variant="primary" icon={Send} loading={send.isPending}>إسناد الرحلة</Button>
                <Button onClick={() => { setTruckId(null); send.reset() }}>إلغاء</Button></div>
            </form>)}
        </Drawer>)}
    </>
  )
}
