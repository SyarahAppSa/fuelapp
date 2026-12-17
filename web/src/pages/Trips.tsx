import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { NextActorChip, type NextActor } from '../work'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, can, fmt, ksa, post, signed, type Paged, type Trip, type TripPhase, type TripStatus, type TripView } from '../api'
import { useMe } from '../App'
import { Field, formData, Hint, useAction, useCustomers, useDrivers, useStations, useVehicles } from '../ui'
import { fromLocalInput } from '../orders'
import { CheckNotice, PhaseChip, RefusalView } from '../readiness'
import { PHASES, useReadinessCheck } from '../readinessData'
import { DEF, TERMS } from '../glossary'

const STATUS_LABEL: Record<TripStatus, string> = {
  WaitingLoad: 'بانتظار التحميل', Loaded: 'محمّلة', EnRoute: 'في الطريق', Arrived: 'وصلت', Unloading: 'قيد التفريغ',
  AwaitingApproval: 'بانتظار الاعتماد', Approved: 'المعتمدة', UnderReview: 'تحت المراجعة', Cancelled: 'ملغاة',
}

/**
 * The trips list. Its filters live in the address so a dashboard number opens exactly its records:
 * ?phase=… (readiness classification: «رحلة جارية» / «حجز قادم» / «بانتظار الاعتماد» / «رحلة قديمة تحتاج إغلاقًا» / «مغلقة», counts from the server),
 * ?vehicle=…, ?driver=… (one driver's trips, from the search), ?scope=open (open now), ?status=…, ?from=…&to=… (KSA days of the loading; with dateBy=created, of the creation).
 */
export default function Trips() {
  const [params, setParams] = useSearchParams()
  const phase = (params.get('phase') ?? '') as TripPhase | ''
  const status = (params.get('status') ?? '') as TripStatus | ''
  const vehicleId = params.get('vehicle')
  const driverId = params.get('driver')
  const [page, setPage] = useState(1)
  const open = params.get('open')
  const edit = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(change)) { if (v) next.set(k, v); else next.delete(k) }
    setParams(next)
  }
  const setOpen = (id: string | null) => edit({ open: id })
  const setPhase = (k: TripPhase | '') => { edit({ phase: k || null, open: null }); setPage(1) }
  const filter = new URLSearchParams()
  for (const k of ['phase', 'status', 'from', 'to', 'dateBy', 'scope']) { const v = params.get(k); if (v) filter.set(k, v) }
  if (vehicleId) filter.set('vehicleId', vehicleId)
  if (driverId) filter.set('driverId', driverId)
  const fq = filter.toString()
  const { data, isLoading } = useQuery({ queryKey: ['trips', fq, page], queryFn: () => api<Paged<TripView>>(`/api/trips?page=${page}&size=20${fq ? '&' + fq : ''}`) })
  const chips = [
    params.get('scope') === 'open' && 'المفتوحة الآن (لم تُعتمد ولم تُلغَ)',
    (params.get('from') || params.get('to')) && `${params.get('dateBy') === 'created' ? 'أُنشئت' : 'حُمّلت'} من ${params.get('from') ?? '…'} إلى ${params.get('to') ?? '…'} (توقيت السعودية)`,
    status && `الحالة: ${STATUS_LABEL[status] ?? status}`,
    driverId && 'رحلات سائق واحد (من البحث)',
  ].filter(Boolean) as string[]
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1
  const { data: me } = useMe()
  const [creating, setCreating] = useState(false)
  return (
    <>
      <div className="spread"><h1>الرحلات</h1>
        {can(me, 'Ops', 'Edit') && <button className="btn pri" onClick={() => setCreating(!creating)}>{creating ? 'إغلاق' : 'طلب نقل جديد'}</button>}</div>
      {creating && <NewTrip onDone={() => setCreating(false)} />}
      {chips.length > 0 && <div className="filter-chips" data-filters>{chips.map(c => <span key={c} className="chip st-EnRoute">{c}</span>)}
        <span className="sub num" data-total={data?.total}>({data?.total ?? '…'} رحلة)</span>
        <button className="btn ghost" onClick={() => { setParams({}); setPage(1) }}>إزالة الفلاتر</button></div>}
      <div className="spread" style={{ marginTop: 10 }}>{vehicleId ? <span className="sub">رحلات مركبة واحدة · <button className="btn" onClick={() => edit({ vehicle: null })}>كل المركبات</button></span> : <span />}
        <div className="row" role="group" aria-label="تصنيف الرحلات">
          <button className={`btn ${phase === '' ? 'pri' : ''}`} onClick={() => setPhase('')}>الكل</button>
          {PHASES.map(([k, l]) => <button key={k} className={`btn ${phase === k ? 'pri' : ''}`} onClick={() => setPhase(k)}>{l}{k !== 'closed' && data?.phases ? ` (${data.phases[k] ?? 0})` : ''}</button>)}</div></div>
      <section className="panel" style={{ marginTop: 14 }}>
        {isLoading ? <div className="sub" style={{ padding: 16 }}>جارٍ التحميل…</div> : (
          <div className="tblw"><table>
            <thead><tr><th>رقم الرحلة</th><th>طلب العميل</th><th>الحالة</th><th>التصنيف</th><th>العميل</th><th>السائق / المركبة</th><th>{TERMS.loaded}</th><th>{TERMS.delivered}</th><th>{TERMS.receipt}</th><th title={DEF.loadedVsDelivered}>{TERMS.loadedVsDelivered} <Hint text={DEF.loadedVsDelivered} /></th></tr></thead>
            <tbody>{data?.items.map(({ trip: t, reconciliation: c, statusLabel, orderNo, phase: ph, phaseLabel: pl, staleReason }) => {
              const bad = c.differenceFlag
              return (
                <tr key={t.id} className="click" onClick={() => setOpen(t.id)}>
                  <td className="num">{t.no}</td><td className="num">{orderNo && t.orderId ? <Link to={`/orders/${t.orderId}`} onClick={e => e.stopPropagation()}>{orderNo}</Link> : <span className="sub">—</span>}</td>
                  <td><span className={`chip st-${t.status}`}>{statusLabel}</span></td>
                  <td><PhaseChip phase={ph} label={pl} reason={staleReason} />{staleReason && <div className="sub" style={{ color: 'var(--crit)' }}>{staleReason}</div>}</td><td>{t.snapshot?.customerName}</td>
                  <td>{t.snapshot?.driverName}<div className="sub num">{t.snapshot?.plate}</div></td>
                  <td className="num">{fmt(c.loaded)}</td><td className="num">{fmt(c.delivered)}</td><td className="num">{fmt(c.receipt)}</td><td className={`num ${bad ? 'diff' : ''}`}>{signed(c.difference)}</td>
                </tr>)
            })}</tbody>
          </table></div>)}
        {pages > 1 && <div className="pager">{Array.from({ length: pages }, (_, i) => i + 1).map(p => <button key={p} className={p === page ? 'on' : ''} onClick={() => setPage(p)}>{p}</button>)}</div>}
      </section>
      {open && <TripDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  )
}

/** A dispatcher creates a transport order; with no driver chosen, the customer's default driver gets it (server rule).
 * The readiness pre-check shows what would block it (truck status, leave, time conflict, workshop, documents) before sending. */
function NewTrip({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient()
  const customers = useCustomers(), stations = useStations(), drivers = useDrivers(), vehicles = useVehicles()
  const [sel, setSel] = useState<{ vehicleId?: string; driverId?: string; eta?: string }>({})
  const check = useReadinessCheck(sel.vehicleId, sel.driverId, fromLocalInput(sel.eta))
  const [warnings, setWarnings] = useState<string[] | null>(null)
  const send = useMutation({
    mutationFn: (body: Record<string, unknown>) => post<{ warnings?: string[] }>('/api/trips', body),
    onSuccess: (r) => { qc.invalidateQueries(); setWarnings(r.warnings ?? []); if (!r.warnings?.length) onDone() },
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = formData(e.currentTarget, ['qtyRequested'])
    send.mutate({ ...body, eta: fromLocalInput(body.eta) })
  }
  return (
    <form className="filter" onSubmit={submit} style={{ marginTop: 12 }} onChange={e => {
      const f = e.currentTarget; const v = (k: string) => (f.elements.namedItem(k) as HTMLInputElement | null)?.value || undefined
      setSel({ vehicleId: v('vehicleId'), driverId: v('driverId'), eta: v('eta') })
    }}>
      {warnings && <div className="okmsg" role="status">أُنشئ الطلب وأُرسل إشعار للسائق.{warnings.map((w, i) => <div key={i} style={{ color: 'var(--warn)' }}>تنبيه: {w}</div>)}</div>}
      <div className="fg">
        <Field label="العميل *"><select name="customerId" required><option value="">اختر</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
        <Field label="موقع التعبئة *"><select name="stationId" required><option value="">اختر</option>{stations.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="السائق (افتراضي العميل إن تُرك)"><select name="driverId"><option value="">— السائق الافتراضي —</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="المركبة"><select name="vehicleId"><option value="">— يحددها السائق —</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>
        <Field label="رقم طلب التحميل *"><input name="sourceRef" required maxLength={60} /></Field>
        <Field label="المنتج *"><input name="product" required defaultValue="ديزل" maxLength={40} /></Field>
        <Field label="الكمية المطلوبة (لتر) *"><input name="qtyRequested" type="number" min={1} max={200000} required /></Field>
        <Field label="الوصول المتوقع (لفحص تعارض المواعيد)"><input name="eta" type="datetime-local" /></Field>
      </div>
      <CheckNotice check={check.data} />
      <RefusalView error={send.error} />
      <div className="actions"><button className="btn pri" disabled={send.isPending}>إنشاء الطلب</button>{warnings && <button type="button" className="btn" onClick={onDone}>إغلاق</button>}</div>
    </form>
  )
}

function TripDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient()
  const { data: me } = useMe()
  const [note, setNote] = useState('')
  const { data } = useQuery({ queryKey: ['trip', id], queryFn: () => api<{ view: TripView; audit: { at: string; action: string; detail?: string }[]; nextActor?: NextActor | null }>(`/api/trips/${id}`) })
  const act = useMutation({
    mutationFn: (kind: 'approve' | 'resolve') => post(`/api/trips/${id}/${kind}`, { note }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['trips'] }); qc.invalidateQueries({ queryKey: ['trip', id] }); qc.invalidateQueries({ queryKey: ['fill-report'] }); qc.invalidateQueries({ queryKey: ['fill-reports'] }) },
  })
  if (!data) return null
  const { trip: t, reconciliation: c, statusLabel, orderNo, customerRef, phase, phaseLabel: pLabel, staleReason } = data.view
  const canApprove = can(me, 'Approve', 'Edit')
  return (
    <div className="drawer-scrim" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-label={`الرحلة ${t.no}`}>
        <div className="spread"><div className="row"><h2 className="num">{t.no}</h2><span className={`chip st-${t.status}`}>{statusLabel}</span><PhaseChip phase={phase} label={pLabel} /></div><button className="btn" onClick={onClose}>إغلاق</button></div>
        <NextActorChip next={data.nextActor} />
        {orderNo && t.orderId && <div className="card" style={{ padding: 12 }}>ضمن طلب العميل <Link className="num" to={`/orders/${t.orderId}`}><b>{orderNo}</b></Link>{customerRef && <span className="sub"> · أمر الشراء {customerRef}</span>} · {t.snapshot?.customerName}</div>}
        <div className="q3">
          <div className="q"><div className="sub">المحمّل</div><div className="v">{fmt(c.loaded)}</div><div className="sub">سند {t.loading?.docNo ?? '—'}</div></div>
          <div className="q"><div className="sub">المسلّم (عداد التفريغ)</div><div className="v">{fmt(c.delivered)}</div></div>
          <div className="q"><div className="sub">السند (المعتمد من العميل)</div><div className="v">{fmt(c.receipt)}</div></div>
        </div>
        <div className="card" style={{ padding: 12 }}>{TERMS.loadedVsDelivered} <Hint text={DEF.loadedVsDelivered} />: <b className="num">{signed(c.difference)}</b> لتر · {TERMS.meterVsReceipt} <Hint text={DEF.meterVsReceipt} />: <b className="num">{signed(c.meterVsReceipt)}</b> لتر · حد التنبيه <span className="num">{fmt(c.tolerance)}</span></div>
        {staleReason && <div className="card" style={{ padding: 12, color: 'var(--crit)' }}>رحلة قديمة تحتاج إغلاقًا: {staleReason}
          {(t.status === 'AwaitingApproval' || t.status === 'UnderReview') && <div className="sub">تُغلق بالاعتماد{t.status === 'UnderReview' ? ' مع قرار المراجعة' : ''} أدناه.</div>}</div>}
        {t.reviewReason && <div className="card" style={{ padding: 12, color: 'var(--crit)' }}>سبب المراجعة: {t.reviewReason}</div>}
        {t.loading?.meterStart != null && <div className="card" style={{ padding: 12 }}>عداد التعبئة: <span className="num">{fmt(t.loading.meterStart)} ← {fmt(t.loading.meterEnd)}</span></div>}
        {canApprove && (t.status === 'AwaitingApproval' || t.status === 'UnderReview') && (
          <div className="card" style={{ padding: 12 }}>
            <label className="fl" htmlFor="note">{t.status === 'UnderReview' ? 'قرار المراجعة وسببه *' : 'ملاحظة الاعتماد'}<textarea id="note" value={note} onChange={e => setNote(e.target.value)} /></label>
            {act.error && <div className="err">{(act.error as Error).message}</div>}
            <div className="actions"><button className="btn ok" disabled={act.isPending || (t.status === 'UnderReview' && !note.trim())} onClick={() => act.mutate(t.status === 'UnderReview' ? 'resolve' : 'approve')}>اعتماد العملية</button></div>
            <div className="sub">يعتمد الرحلة وتقرير التعبئة المرسل لها معًا (اعتماد واحد للعملية).</div>
          </div>)}
        <DrawerActions trip={t} stale={phase === 'stale'} canOps={can(me, 'Ops', 'Edit')} canApprove={canApprove} />
        <section className="panel"><div className="hd"><h3>سجل التدقيق</h3></div>
          <div className="tblw"><table><tbody>{data.audit.slice().reverse().map((a, i) => <tr key={i}><td className="num">{ksa(a.at)}</td><td><b>{a.action}</b></td><td style={{ whiteSpace: 'normal' }}>{a.detail}</td></tr>)}</tbody></table></div>
        </section>
      </div>
    </div>
  )
}

type Correction = { id: string; field: string; oldValue?: string; newValue: string; reason: string; state: string }
type FullTrip = Trip & { corrections?: Correction[] }
const fieldName: Record<string, string> = { qty: 'الكمية', docNo: 'رقم السند', odometer: 'عداد الكيلومترات' }

function DrawerActions({ trip, stale, canOps, canApprove }: { trip: FullTrip; stale: boolean; canOps: boolean; canApprove: boolean }) {
  const act = useAction()
  const qc = useQueryClient()
  const move = useMutation({
    mutationFn: (body: Record<string, unknown>) => post(`/api/trips/${trip.id}/handover`, body),
    onSuccess: () => { qc.invalidateQueries() },
  })
  const drivers = useDrivers()
  const open = !['AwaitingApproval', 'Approved', 'UnderReview', 'Cancelled'].includes(trip.status)
  const pending = (trip.corrections ?? []).filter(c => c.state === 'Pending')
  function handover(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const b = formData(e.currentTarget, ['meterReading', 'remaining'])
    move.mutate({ ...b, moveVehicle: b.moveVehicle === 'on' })
  }
  function closeStale(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = formData(e.currentTarget)
    act.run(() => post(`/api/trips/${trip.id}/close-stale`, body), trip.status === 'WaitingLoad' ? 'أُغلقت الرحلة القديمة.' : 'حُوّلت الرحلة للمراجعة لإغلاقها بقرار.')
  }
  function cancel(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = formData(e.currentTarget)   // read now: React clears currentTarget before the request runs
    act.run(() => post(`/api/trips/${trip.id}/cancel`, body), 'أُلغي الطلب.')
  }
  return (
    <>
      {act.banner}
      {pending.length > 0 && <section className="panel"><div className="hd"><h3>طلبات تصحيح بانتظار القرار</h3></div>
        <div className="tblw"><table><tbody>{pending.map(c => (
          <tr key={c.id}><td>{fieldName[c.field] ?? c.field}: <span className="num">{c.oldValue} ← {c.newValue}</span><div className="sub">{c.reason}</div></td>
            {canApprove && <td className="row"><button className="btn ok" onClick={() => act.run(() => post(`/api/trips/${trip.id}/corrections/${c.id}/decide`, { approve: true }), 'اعتُمد التصحيح.')}>اعتماد</button>
              <button className="btn" onClick={() => act.run(() => post(`/api/trips/${trip.id}/corrections/${c.id}/decide`, { approve: false }), 'رُفض التصحيح.')}>رفض</button></td>}</tr>))}</tbody></table></div></section>}
      {canOps && open && <section className="panel"><div className="hd"><h3>نقل الطلب لسائق آخر</h3></div>
        <form className="filter" onSubmit={handover} style={{ boxShadow: 'none' }}><div className="fg">
          <Field label="إلى السائق *"><select name="toDriverId" required><option value="">اختر</option>{drivers.data?.filter(d => d.id !== trip.driverId).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          {trip.loading && <Field label="قراءة العداد عند التسليم"><input name="meterReading" type="number" min={0} /></Field>}
          {trip.loading && <Field label="الكمية المتبقية (لتر)"><input name="remaining" type="number" min={0} /></Field>}
          <Field label="السبب *"><input name="note" required maxLength={1000} /></Field>
          <label className="fl" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><input type="checkbox" name="moveVehicle" /> نقل المركبة معه</label>
        </div><RefusalView error={move.error} />{move.isSuccess && <div className="okmsg" role="status">نُقل الطلب، وسيؤكد السائق المستلم من التطبيق.</div>}
        <div className="actions"><button className="btn pri" disabled={move.isPending}>نقل</button></div></form></section>}
      {canOps && stale && ['WaitingLoad', 'Loaded', 'EnRoute', 'Arrived', 'Unloading'].includes(trip.status) && <section className="panel"><div className="hd"><h3>إغلاق رحلة قديمة</h3></div>
        <form className="filter" onSubmit={closeStale} style={{ boxShadow: 'none' }}>
          <div className="sub">{trip.status === 'WaitingLoad' ? 'لم تُحمّل: تُلغى (وإن كان لها تقرير تعبئة مرسل تُحوّل للمراجعة).' : 'حُمّلت بالوقود: تُحوّل «تحت المراجعة» ليغلقها المشرف بقرار.'}</div>
          <div className="fg"><Field label="سبب الإغلاق *"><input name="reason" required minLength={3} maxLength={500} /></Field></div>
          <div className="actions"><button className="btn" disabled={act.busy}>إغلاق الرحلة القديمة</button></div></form></section>}
      {canOps && open && <section className="panel"><div className="hd"><h3>إلغاء الطلب</h3></div>
        <form className="filter" onSubmit={cancel} style={{ boxShadow: 'none' }}><div className="fg"><Field label="سبب الإلغاء *"><input name="note" required maxLength={1000} /></Field></div>
          <div className="actions"><button className="btn" disabled={act.busy}>إلغاء الطلب</button></div></form></section>}
    </>
  )
}
