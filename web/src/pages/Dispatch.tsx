// «لوحة التوزيع»: pick an open order, pick a truck (its assigned driver comes with it), then the loading station, loading request no. and quantity.
// Readiness badges come from the server. Before sending, the server's pre-check shows every cause that would block the trip (truck status,
// driver leave, time conflict with a running trip or a booking, workshop, expired documents); overridable causes need a written reason (audited).
// Layout: a 3-step bar (order → truck → assign), the orders list beside the trucks and drivers, and the assignment form in a side drawer.
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, FileWarning, Send, Truck, UserRound, Workflow } from 'lucide-react'
import { api, fmt, post } from '../api'
import { dateOnly, fromLocalInput, type OrderStatus, type Priority } from '../orders'
import { CheckNotice, PhaseChip, RefusalView } from '../readiness'
import { useReadinessCheck } from '../readinessData'
import { Badge, Button, Card, DataTable, Drawer, EmptyState, Field, PageHeader, Skeleton, StatStrip, StatTile, type Column, type Tone } from '../ds'

interface DocBadge { type: string; mandatory: boolean; status: 'soon' | 'expired'; label: string; expiry?: string }
interface BoardTrip { id: string; no: string; status: string; statusLabel: string; phase: string; phaseLabel: string; staleReason?: string; eta?: string }
type OrderR = { id: string; no: string; customerName: string; site: string; customerRef?: string; typeLabel: string; priority: Priority; priorityLabel: string; status: OrderStatus; statusLabel: string; product: string; qtyRequested: number; requestedTo?: string; toDispatch: number; remaining: number; late: boolean; trips: number }
type TruckR = { id: string; plate: string; trailerPlate?: string; internalNo?: string; capacity: number; driverId?: string; driver?: string; state: string; states: string[]; available: boolean; blocked: boolean; openTrip?: string; runningTrip?: string; workOrder?: string; documents: DocBadge[]; trips: BoardTrip[]; statusLabel: string; statusReason?: string }
type DriverR = { id: string; name: string; empNo?: string; plate?: string; state: string; states: string[]; available: boolean; present: boolean; blocked: boolean; openTrip?: string; runningTrip?: string; documents: DocBadge[]; trips: BoardTrip[]; onLeave?: { kind: string; from: string; to: string } }
interface Board { orders: OrderR[]; trucks: TruckR[]; drivers: DriverR[]; stations: { id: string; name: string; type: string }[]; canDispatch: boolean }

/** Server state text → chip tone (kept in one place; the text comes from the server). */
const stateTone = (s: string): Tone => s === 'متاحة' || s === 'متاح' ? 'ok' : s === 'حاضر اليوم' ? 'info' : s === 'رحلة جارية' ? 'info'
  : /حجز|حجوزات/.test(s) ? 'neutral' : s === 'في الصيانة' || s === 'وثيقة تقارب الانتهاء' ? 'warn' : 'crit'

/** Open trips of a truck / driver by phase: running, bookings (with ETA) and stale ones to close. */
function TripLines({ list }: { list: BoardTrip[] }) {
  if (list.length === 0) return null
  return <div className="dp-trips">{list.map(t => <div key={t.id} className="sub num"><Link to={`/trips?open=${t.id}`} onClick={e => e.stopPropagation()}>{t.no}</Link> <PhaseChip phase={t.phase} label={t.phaseLabel} reason={t.staleReason} />{t.eta ? ` ${dateOnly(t.eta)}` : ''}</div>)}</div>
}

function Docs({ list, hideEmpty }: { list: DocBadge[]; hideEmpty?: boolean }) {
  if (list.length === 0) return hideEmpty ? null : <span className="sub">—</span>
  return <div className="dp-docs">{list.map((d, i) => <div key={i} className={d.status === 'expired' ? 'diff' : 'sub'}><FileWarning size={13} aria-hidden /> {d.type}: {d.label} <span className="num">{dateOnly(d.expiry)}</span></div>)}</div>
}

const States = ({ states }: { states: string[] }) => <div className="row dp-states">{states.map(s => <Badge key={s} tone={stateTone(s)} dot>{s}</Badge>)}</div>

export default function Dispatch() {
  const [params] = useSearchParams()
  const qc = useQueryClient()
  const [orderId, setOrderId] = useState<string | null>(params.get('order'))
  const [truckId, setTruckId] = useState<string | null>(null)
  const [eta, setEta] = useState('')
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
  const header = <PageHeader title="لوحة التوزيع" icon={Workflow} subtitle="اختر طلبًا مفتوحًا، ثم شاحنة جاهزة، ثم أكمل بيانات التحميل. الفحص المسبق يُظهر أي مانع قبل الإرسال." />
  if (board.isError) return <>{header}<div className="err" role="alert">{(board.error as Error).message}</div></>
  if (!b) return <>{header}<div className="ds-stack"><Skeleton h={64} /><div className="ds-grid-2"><Skeleton lines={6} h={18} gap={14} /><Skeleton lines={6} h={18} gap={14} /></div></div></>
  const order = b.orders.find(o => o.id === orderId)
  const truck = b.trucks.find(t => t.id === truckId)
  const pickTruck = (t: TruckR) => { setTruckId(t.id); setPickedDriver(''); send.reset() }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const v = (k: string) => { const s = String(f.get(k) ?? '').trim(); return s === '' ? undefined : s }
    setResult(null)
    send.mutate({ vehicleId: truckId, driverId: v('driverId'), stationId: v('stationId'), sourceRef: v('sourceRef'), qty: Number(v('qty')), eta: fromLocalInput(v('eta')), overrideReason: v('overrideReason') })
  }

  const orderCols: Column<OrderR>[] = [
    { key: 'no', header: 'الطلب', sm: 'lead', render: o => <div><b className="num">{o.no}</b><div className="row dp-chips">{o.priority === 'Urgent' ? <Badge tone="crit">{o.priorityLabel}</Badge> : <Badge tone="neutral">{o.priorityLabel}</Badge>}{o.late && <Badge tone="crit">متأخر</Badge>}</div><div className="sub num dp-due">حتى {dateOnly(o.requestedTo)}</div></div> },
    { key: 'cust', header: 'العميل', wrap: true, render: o => <>{o.customerName}<div className="sub">{o.site} · {o.typeLabel}</div></> },
    { key: 'qty', header: 'للإسناد (لتر)', num: true, render: o => <>{fmt(o.toDispatch)}<div className="sub">من {fmt(o.qtyRequested)} · {o.trips} رحلة</div></> },
  ]
  const truckCols: Column<TruckR>[] = [
    { key: 'plate', header: 'الشاحنة', sm: 'lead', render: t => <div><b className="num">{t.plate}</b><div className="sub num">{t.trailerPlate ? `مقطورة ${t.trailerPlate} · ` : ''}{fmt(t.capacity)} لتر</div></div> },
    { key: 'drv', header: 'السائق المسند', render: t => t.driver ?? <span className="sub">—</span> },
    { key: 'st', header: 'الحالة', wrap: true, render: t => <><States states={t.states} />
      {t.statusReason && <div className="sub">{t.statusLabel}: {t.statusReason}</div>}
      {t.workOrder && <div className="sub num">أمر صيانة {t.workOrder}</div>}<TripLines list={t.trips} /><Docs list={t.documents} hideEmpty /></> },
  ]
  const driverCols: Column<DriverR>[] = [
    { key: 'name', header: 'السائق', sm: 'lead', render: d => <div><b>{d.name}</b><div className="sub num">{d.empNo}</div></div> },
    { key: 'plate', header: 'الشاحنة', render: d => <span className="num">{d.plate ?? '—'}</span> },
    { key: 'st', header: 'الحالة', wrap: true, render: d => <><States states={d.states} />
      {d.onLeave && <div className="sub num">{d.onLeave.kind} {dateOnly(d.onLeave.from)} ← {dateOnly(d.onLeave.to)}</div>}<TripLines list={d.trips} /><Docs list={d.documents} hideEmpty /></> },
  ]
  const ready = b.trucks.filter(t => t.available).length
  const blocked = b.trucks.filter(t => t.blocked).length
  const toDispatch = b.orders.reduce((a, o) => a + (o.toDispatch || 0), 0)

  return (
    <>
      {header}
      {result && <div className="okmsg dp-result" role="status">أُسندت الرحلة <Link to={`/trips?open=${result.tripId}`} className="num">{result.tripNo}</Link> وأُرسل إشعار للسائق.
        {result.warnings.map((w, i) => <div key={i} style={{ color: 'var(--warn)' }}>تنبيه: {w}</div>)}</div>}

      <StatStrip min={180} label="ملخص التوزيع" className="dp-strip">
        <StatTile compact icon={ClipboardList} label="طلبات بحاجة إلى إسناد" value={b.orders.length} sub={<><span className="num">{fmt(toDispatch)}</span> لتر للإسناد</>} tone={b.orders.some(o => o.late) ? 'warn' : ''} />
        <StatTile compact icon={Truck} tone="ok" label="شاحنات متاحة" value={`${ready}/${b.trucks.length}`} sub="بلا رحلة جارية ولا مانع" />
        <StatTile compact icon={FileWarning} tone={blocked ? 'crit' : ''} label="شاحنات عليها مانع" value={blocked} sub={blocked ? 'تظهر الموانع في الحالة' : 'لا موانع'} />
        <StatTile compact icon={UserRound} tone="info" label="سائقون متاحون" value={`${b.drivers.filter(d => d.available).length}/${b.drivers.length}`} sub={`حاضرون اليوم ${b.drivers.filter(d => d.present).length}`} />
      </StatStrip>

      <ol className="dp-steps" aria-label="خطوات الإسناد">
        <li className={order ? 'done' : 'now'}><span className="dp-n">1</span><div><small>الطلب</small>{order ? <b className="num">{order.no} <span className="sub">{order.customerName}</span></b> : <b>اختر طلبًا من القائمة</b>}</div></li>
        <li className={truck ? 'done' : order ? 'now' : ''}><span className="dp-n">2</span><div><small>الشاحنة</small>{truck ? <b className="num">{truck.plate} <span className="sub">{truck.driver ?? 'بلا سائق مسند'}</span></b> : <b>اختر شاحنة</b>}</div></li>
        <li className={order && truck ? 'now' : ''}><span className="dp-n">3</span><div><small>الإسناد</small><b>{b.canDispatch ? 'موقع التعبئة ورقم الطلب والكمية' : 'ليست لديك صلاحية الإسناد'}</b></div></li>
      </ol>

      <div className="dispatch">
        <Card flush title="الطلبات المفتوحة" icon={ClipboardList} actions={<span className="ds-count num">{b.orders.length}</span>}>
          <DataTable columns={orderCols} rows={b.orders} rowKey={o => o.id}
            onRowClick={o => { setOrderId(o.id); setResult(null); send.reset() }}
            rowClass={o => [o.id === orderId ? 'picked' : '', o.late ? 'flag' : ''].join(' ').trim() || undefined}
            empty={<EmptyState title="لا توجد طلبات بحاجة إلى إسناد." />} />
        </Card>
        <div className="ds-stack">
          <Card flush title="الشاحنات" icon={Truck} actions={<span className="sub">اضغط شاحنة لإسنادها</span>}>
            <DataTable columns={truckCols} rows={b.trucks} rowKey={t => t.id} onRowClick={pickTruck} rowClass={t => t.id === truckId ? 'picked' : undefined} empty="لا توجد شاحنات." />
          </Card>
          <Card flush title="السائقون" icon={UserRound}>
            <DataTable columns={driverCols} rows={b.drivers} rowKey={d => d.id} empty="لا يوجد سائقون." />
          </Card>
        </div>
      </div>

      {b.canDispatch && (
        <Drawer open={!!(order && truck)} onClose={() => { setTruckId(null); send.reset() }} title="إسناد رحلة" width={600} className="dp-drawer">
          {order && truck && (
            <form className="dp-form" onSubmit={submit} key={`${orderId}-${truckId}`}>
              <div className="dp-pick">
                <div><small>الطلب</small><b className="num">{order.no}</b><span className="sub">{order.customerName} · للإسناد <span className="num">{fmt(order.toDispatch)}</span> لتر</span></div>
                <div><small>الشاحنة</small><b className="num">{truck.plate}</b><span className="sub">{truck.driver ?? 'بلا سائق مسند'} · <span className="num">{fmt(truck.capacity)}</span> لتر</span></div>
              </div>
              {!truck.available && <div className="diff">حالة الشاحنة: {truck.states.join('، ')}</div>}
              <div className="ds-form-grid">
                <Field label="السائق"><select name="driverId" defaultValue={truck.driverId ?? ''} onChange={e => { setPickedDriver(e.target.value); send.reset() }}><option value="">— السائق المسند للشاحنة —</option>
                  {b.drivers.map(d => <option key={d.id} value={d.id}>{d.name} · {d.state}</option>)}</select></Field>
                <Field label="موقع التعبئة" required><select name="stationId" required><option value="">اختر</option>{b.stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
                <Field label="رقم طلب التحميل" required><input name="sourceRef" required maxLength={60} /></Field>
                <Field label="الكمية (لتر)" required><input name="qty" type="number" min={1} max={200000} required defaultValue={Math.min(order.toDispatch || order.qtyRequested, truck.capacity || order.qtyRequested)} /></Field>
                <Field label="الوصول المتوقع" hint="لفحص تعارض المواعيد"><input name="eta" type="datetime-local" value={eta} onChange={e => { setEta(e.target.value); send.reset() }} /></Field>
              </div>
              {!send.error && <CheckNotice check={check.data} />}
              {!send.error && check.data?.blocked && check.data.overridable && (
                <Field label="سبب التجاوز (يُسجّل في سجل الطلب والرحلة)"><textarea name="overrideReason" maxLength={500} rows={2} /></Field>)}
              <RefusalView error={send.error} />
              <div className="dp-actions"><Button type="submit" variant="primary" icon={Send} loading={send.isPending}>إسناد الرحلة</Button>
                <Button onClick={() => { setTruckId(null); send.reset() }}>إلغاء</Button></div>
            </form>)}
        </Drawer>)}
    </>
  )
}
