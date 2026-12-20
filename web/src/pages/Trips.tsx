import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CircleCheck, ClipboardList, ExternalLink, Droplet, Droplets, FileText, Gauge, History, Plus, Route, Scale, TriangleExclamationPoint, UserRoundCog, X, XCircle, Archive } from 'lucide-react'
import { NextActorChip, type NextActor } from '../work'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, can, fmt, ksa, post, signed, type Paged, type Trip, type TripPhase, type TripStatus, type TripView } from '../api'
import { useMe } from '../App'
import { DriverLink, formData, useAction, useCustomers, useDrivers, useStations, useVehicles } from '../ui'
import { fromLocalInput } from '../orders'
import { CheckNotice, PhaseChip, RefusalView } from '../readiness'
import { PHASES, useReadinessCheck } from '../readinessData'
import { DEF, TERMS } from '../glossary'
import { DayChart, Donut, InsightBand, InsightCard, RankBars, TrendKey, compact, daysText, type Slice } from '../ds'
import { Alert, Badge, Button, Card, CellText, DataTable, Drawer, Field, Hint, ListCard, PageHeader, Pager, PersonCell, QtyFlow, Skeleton, StatStrip, StatTile, StatusCell, StatusChip, StatusTabs, fullDate, shortDate, type Column,
  ExportButton, Toolbar, xcols, selectColumn, useSelection, statusMap } from '../ds'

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
  const { data, isLoading, error } = useQuery({ queryKey: ['trips', fq, page], queryFn: () => api<Paged<TripView>>(`/api/trips?page=${page}&size=20${fq ? '&' + fq : ''}`) })
  // the summary band: the same filters without the phase (the phase split stays whole)
  const bq = new URLSearchParams(filter); bq.delete('phase')
  const band = useQuery({ queryKey: ['trips', 'insights', bq.toString()], queryFn: () => api<{ insights: TripInsights }>(`/api/trips?page=1&size=1&insights=true${bq.toString() ? '&' + bq : ''}`), placeholderData: p => p })
  const ins = band.data?.insights
  const chips = [
    params.get('scope') === 'open' && 'المفتوحة الآن (لم تُعتمد ولم تُلغَ)',
    (params.get('from') || params.get('to')) && `${params.get('dateBy') === 'created' ? 'أُنشئت' : 'حُمّلت'} من ${params.get('from') ?? '…'} إلى ${params.get('to') ?? '…'} (توقيت السعودية)`,
    status && `الحالة: ${STATUS_LABEL[status] ?? status}`,
    driverId && 'رحلات سائق واحد (من البحث)',
  ].filter(Boolean) as string[]
  const { data: me } = useMe()
  const [creating, setCreating] = useState(false)

  const sel = useSelection()
  useEffect(() => { sel.clear() }, [fq])   // eslint-disable-line react-hooks/exhaustive-deps
  const cols: Column<TripView>[] = [
    selectColumn(sel, isLoading ? undefined : data?.items, v => v.trip.id, 'تحديد الرحلة'),
    { key: 'no', header: 'رقم الرحلة', sm: 'lead', render: v => <CellText main={<Link to={`/trips/${v.trip.id}`} className="num" onClick={e => e.stopPropagation()} data-trip-link>{v.trip.no}</Link>} strong sub={<span title={fullDate(v.trip.createdAt)}>{shortDate(v.trip.createdAt, false)}</span>} />,
      x: [{ path: 'trip.no' }, { path: 'trip.createdAt', label: 'تاريخ الإنشاء', type: 'datetime' }] },
    { key: 'order', header: 'طلب العميل', render: v => v.orderNo && v.trip.orderId ? <Link className="num" to={`/orders/${v.trip.orderId}`} onClick={e => e.stopPropagation()}>{v.orderNo}</Link> : <span className="sub">—</span>,
      x: [{ path: 'orderNo' }, { path: 'customerRef', label: 'أمر الشراء لدى العميل' }] },
    { key: 'st', header: 'الحالة', render: v => <StatusCell tone="crit" reasons={[v.staleReason]} chip={<span className="tr-st"><StatusChip kind="trip" value={v.trip.status} label={v.statusLabel} />
      {(v.phase === 'stale' || v.phase === 'upcoming') && <PhaseChip phase={v.phase} label={v.phaseLabel} reason={v.staleReason} />}</span>} />,
      x: [{ path: 'statusLabel' }, { path: 'phaseLabel', label: 'التصنيف' }, { path: 'staleReason', label: 'سبب التصنيف' }] },
    { key: 'cust', header: 'العميل', render: v => <CellText main={v.trip.snapshot?.customerName ?? '—'} sub={v.trip.snapshot?.site} />,
      x: [{ path: 'trip.snapshot.customerName' }, { path: 'trip.snapshot.site', label: 'الموقع' }, { path: 'trip.snapshot.stationName', label: 'موقع التحميل' }] },
    { key: 'drv', header: 'السائق / المركبة', render: v => <PersonCell name={v.trip.snapshot?.driverName && <DriverLink id={v.trip.driverId} name={v.trip.snapshot.driverName} />} sub={v.trip.snapshot?.plate} />,
      x: [{ path: 'trip.snapshot.driverName', label: 'السائق' }, { path: 'trip.snapshot.plate', label: 'المركبة' }] },
    { key: 'q', header: <>{TERMS.loaded} ← {TERMS.delivered} <Hint text={DEF.loadedVsDelivered} /></>, smLabel: 'الكميات', title: DEF.loadedVsDelivered,
      className: v => v.reconciliation.differenceFlag ? 'diff' : undefined,
      render: v => <CellText main={<QtyFlow loaded={v.reconciliation.loaded} delivered={v.reconciliation.delivered} diff={v.reconciliation.difference} flagged={v.reconciliation.differenceFlag} fmt={fmt} />}
        sub={v.reconciliation.receipt != null ? <>{TERMS.receipt} <span className="num" data-q="receipt">{fmt(v.reconciliation.receipt)}</span></> : undefined} />,
      x: [{ path: 'reconciliation.loaded', label: `${TERMS.loaded} (لتر)`, type: 'number', sum: true }, { path: 'reconciliation.delivered', label: `${TERMS.delivered} (لتر)`, type: 'number', sum: true },
        { path: 'reconciliation.difference', label: 'الفرق (لتر)', type: 'number', sum: true }, { path: 'reconciliation.differenceFlag', label: 'خارج السماحية', type: 'bool' },
        { path: 'reconciliation.receipt', label: `${TERMS.receipt} (لتر)`, type: 'number', sum: true }] },
  ]
  const xextra = [{ path: 'trip.product', label: 'المنتج' }, { path: 'trip.qtyRequested', label: 'المطلوب (لتر)', type: 'number' as const, sum: true },
    { path: 'trip.loading.docNo', label: 'سند التحميل' }, { path: 'trip.loading.at', label: 'وقت التحميل', type: 'datetime' as const },
    { path: 'trip.deliveries[].receiptNo', label: 'سندات الاستلام' }, { path: 'trip.approvedAt', label: 'وقت الاعتماد', type: 'datetime' as const }, { path: 'trip.sourceRef', label: 'المرجع' }]
  const exportBtn = <ExportButton title="الرحلات" path={`/api/trips?${fq}`} columns={xcols(cols, xextra)} selected={sel.ids} onClearSelection={sel.clear}
    filters={[phase && `التصنيف: ${statusMap('phase')[phase] ?? phase}`, ...chips, vehicleId && 'مركبة واحدة'].filter(Boolean).join(' · ')} />

  return (
    <>
      <PageHeader title="الرحلات" icon={Route} subtitle="كل رحلة بحالتها وكمياتها. اضغط الرحلة لفتح تفاصيلها واعتمادها."
        actions={can(me, 'Ops', 'Edit') && <Button variant={creating ? 'secondary' : 'primary'} icon={creating ? X : Plus} onClick={() => setCreating(!creating)}>{creating ? 'إغلاق' : 'طلب نقل جديد'}</Button>} />
      {creating && <Card title="طلب نقل جديد" icon={Plus} className="tr-new"><NewTrip onDone={() => setCreating(false)} /></Card>}

      <InsightBand id="trips" loading={band.isLoading} error={band.error}
        scope={params.get('from') || params.get('to') ? `${params.get('from') ?? '…'} — ${params.get('to') ?? '…'}` : chips.length || vehicleId ? 'بالتصفية الحالية' : 'كل الرحلات'} kpis={[
          { key: 'running', label: 'جارية', icon: Route, value: ins?.phases.running, sub: 'محمّلة، في الطريق أو تفرّغ', active: phase === 'running', onClick: () => setPhase(phase === 'running' ? '' : 'running') },
          { key: 'awaiting', label: 'بانتظار الاعتماد', icon: CircleCheck, value: ins?.phases.awaiting, tone: 'warn', sub: 'اكتمل التفريغ، تنتظر المعتمد',
            active: phase === 'awaiting', onClick: () => setPhase(phase === 'awaiting' ? '' : 'awaiting') },
          { key: 'review', label: 'تحت المراجعة', icon: Scale, value: ins?.underReview, tone: 'crit', sub: 'تحتاج قرارًا قبل الاعتماد', active: status === 'UnderReview',
            onClick: () => { edit({ status: status === 'UnderReview' ? null : 'UnderReview', phase: null, open: null }); setPage(1) } },
          { key: 'stale', label: 'رحلات قديمة', icon: History, value: ins?.phases.stale, tone: 'crit', sub: 'تحتاج إغلاقًا بسبب مسجّل', active: phase === 'stale', onClick: () => setPhase(phase === 'stale' ? '' : 'stale') },
          { key: 'diff', label: 'فروقات خارج السماحية', icon: TriangleExclamationPoint, value: ins?.flagged, tone: 'crit', sub: 'المسلّم عن المحمّل', title: 'رحلات فرق المسلّم عن المحمّل فيها أكبر من الحد المسموح' },
        ]} cards={ins && <>
          <InsightCard title="المفتوحة حسب التصنيف" meta={<button type="button" className="ins-link" onClick={() => setPhase(phase === 'closed' ? '' : 'closed')}>مغلقة <b className="num">{fmt(ins.closed)}</b></button>}>
            <Donut unit="مفتوحة" sel={phase || undefined} onPick={k => setPhase(phase === k ? '' : k as TripPhase)} empty="لا رحلات مفتوحة في هذه التصفية."
              data={PHASES.filter(([k]) => k !== 'closed').map(([k, l]) => ({ key: k, label: l, value: ins.phases[k] ?? 0, color: PHASE_COLOR[k] }))} /></InsightCard>
          <InsightCard title={`اللترات يوميًا · ${daysText(ins.days)}`} meta={<TrendKey a={TERMS.loaded} b={TERMS.delivered} />}>
            <DayChart kind="area" points={ins.days.points} unit="لتر" names={[TERMS.loaded, TERMS.delivered]} empty="لا عمليات تحميل في هذه الأيام."
              onPick={d => { edit({ from: d, to: d, dateBy: null, open: null }); setPage(1) }} /></InsightCard>
          <InsightCard title="أكثر السائقين رحلات" meta="عدد الرحلات"><RankBars points={ins.topDrivers.map(d => ({ key: d.id, label: d.label, value: d.value }))} unit="رحلة" fmtValue={compact}
            sel={driverId ?? undefined} onPick={id => { edit({ driver: driverId === id ? null : id, open: null }); setPage(1) }} empty="لا رحلات في هذه التصفية." /></InsightCard>
        </>} />
      <ListCard className="tr-list"
        tabs={<StatusTabs label="تصنيف الرحلات" value={phase} onChange={k => setPhase(k as TripPhase | '')} items={[
          { key: '', label: 'الكل', count: phase === '' && data ? fmt(data.total) : undefined },
          ...PHASES.map(([k, l]) => {
            const n = k !== 'closed' ? data?.phases?.[k] : undefined
            return { key: k, label: <><i className={`dot ph-${k}`} aria-hidden />{l}</>, count: n ?? (phase === k && data ? fmt(data.total) : undefined), tone: k === 'stale' && n ? 'crit' as const : undefined, className: k === 'stale' && n ? 'crit' : undefined }
          }),
        ]} />}
        toolbar={<Toolbar end={exportBtn}>{(chips.length > 0 || vehicleId) && <div className="filter-chips tr-filters" data-filters={chips.length > 0 ? '' : undefined}>
          {chips.map(c => <span key={c} className="chip tone-info">{c}</span>)}
          {vehicleId && <span className="chip tone-brand">رحلات مركبة واحدة <button type="button" className="tr-x" aria-label="كل المركبات" onClick={() => edit({ vehicle: null })}><X size={12} /></button></span>}
          {chips.length > 0 && <span className="sub num" data-total={data?.total}>({data?.total ?? '…'} رحلة)</span>}
          <Button variant="quiet" size="sm" icon={X} onClick={() => { setParams({}); setPage(1) }}>إزالة الفلاتر</Button></div>}</Toolbar>}
        footer={data && data.total > 0 && <Pager page={page} size={data.size} total={data.total} onPage={setPage} unit="رحلة" />}>
        <DataTable columns={cols} rows={isLoading ? undefined : data?.items} loading={isLoading} error={error} rowKey={v => v.trip.id}
          onRowClick={v => setOpen(v.trip.id)} rowClass={v => v.reconciliation.differenceFlag || v.phase === 'stale' ? 'flag' : undefined} rowAttrs={v => ({ 'data-id': v.trip.id })} empty="لا توجد رحلات مطابقة." />
      </ListCard>
      {open && <TripDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  )
}

interface TripInsights {
  total: number; phases: Partial<Record<TripPhase, number>>; closed: number; underReview: number; awaitingApproval: number; flagged: number
  topDrivers: { id: string; label: string; value: number }[]; days: { from: string; to: string; points: { key: string; value: number; value2: number }[] }
}
const PHASE_COLOR: Record<TripPhase, Slice['color']> = { running: 'b1', upcoming: 'b3', awaiting: 'warn', stale: 'crit', closed: 'ok' }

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
    <form onSubmit={submit} onChange={e => {
      const f = e.currentTarget; const v = (k: string) => (f.elements.namedItem(k) as HTMLInputElement | null)?.value || undefined
      setSel({ vehicleId: v('vehicleId'), driverId: v('driverId'), eta: v('eta') })
    }}>
      {warnings && <div className="okmsg" role="status">أُنشئ الطلب وأُرسل إشعار للسائق.{warnings.map((w, i) => <div key={i} style={{ color: 'var(--warn)' }}>تنبيه: {w}</div>)}</div>}
      <div className="ds-form-grid">
        <Field label="العميل" required><select name="customerId" required><option value="">اختر</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
        <Field label="موقع التعبئة" required><select name="stationId" required><option value="">اختر</option>{stations.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="السائق" hint="افتراضي العميل إن تُرك"><select name="driverId"><option value="">— السائق الافتراضي —</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="المركبة"><select name="vehicleId"><option value="">— يحددها السائق —</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>
        <Field label="رقم طلب التحميل" required><input name="sourceRef" required maxLength={60} /></Field>
        <Field label="المنتج" required><input name="product" required defaultValue="ديزل" maxLength={40} /></Field>
        <Field label="الكمية المطلوبة (لتر)" required><input name="qtyRequested" type="number" min={1} max={200000} required /></Field>
        <Field label="الوصول المتوقع" hint="لفحص تعارض المواعيد"><input name="eta" type="datetime-local" /></Field>
      </div>
      <CheckNotice check={check.data} />
      <RefusalView error={send.error} />
      <div className="tr-actions"><Button type="submit" variant="primary" loading={send.isPending}>إنشاء الطلب</Button>{warnings && <Button onClick={onDone}>إغلاق</Button>}</div>
    </form>
  )
}

function TripDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: me } = useMe()
  const { data } = useQuery({ queryKey: ['trip', id], queryFn: () => api<{ view: TripView; audit: { at: string; action: string; detail?: string }[]; nextActor?: NextActor | null }>(`/api/trips/${id}`) })
  if (!data) return <Drawer open onClose={onClose} title="الرحلة" width={720} className="drawer tr-drawer"><Skeleton lines={8} h={18} gap={14} /></Drawer>
  const { trip: t, reconciliation: c, statusLabel, orderNo, customerRef, phase, phaseLabel: pLabel, staleReason } = data.view
  const canApprove = can(me, 'Approve', 'Edit')
  return (
    <Drawer open onClose={onClose} title={`الرحلة ${t.no}`} width={720} className="drawer tr-drawer">
      <div className="row tr-dh"><StatusChip kind="trip" value={t.status} label={statusLabel} /><PhaseChip phase={phase} label={pLabel} />
        <span className="sub">{t.snapshot?.driverName} · <span className="num">{t.snapshot?.plate}</span> · {t.snapshot?.stationName}</span>
        <Button size="sm" variant="quiet" icon={ExternalLink} to={`/trips/${t.id}`} data-open-page>فتح صفحة الرحلة</Button></div>
      <NextActorChip next={data.nextActor} />
      {orderNo && t.orderId && <div className="tr-order"><ClipboardList size={16} aria-hidden /><span>ضمن طلب العميل <Link className="num" to={`/orders/${t.orderId}`}><b>{orderNo}</b></Link>{customerRef && <span className="sub"> · أمر الشراء {customerRef}</span>} · {t.snapshot?.customerName}</span></div>}
      <StatStrip min={150} label="كميات الرحلة">
        <StatTile compact icon={Droplet} label={TERMS.loaded} value={fmt(c.loaded)} unit="لتر" sub={<>سند <span className="num">{t.loading?.docNo ?? '—'}</span></>} />
        <StatTile compact icon={Droplets} label="المسلّم (عداد التفريغ)" value={fmt(c.delivered)} unit="لتر" />
        <StatTile compact icon={FileText} label="السند (المعتمد من العميل)" value={fmt(c.receipt)} unit="لتر" />
      </StatStrip>
      <div className={`tr-diff ${c.differenceFlag ? 'bad' : ''}`}>
        <div><Scale size={16} aria-hidden /><span>{TERMS.loadedVsDelivered}</span> <Hint text={DEF.loadedVsDelivered} /><b className="num">{signed(c.difference)}</b><small>لتر</small></div>
        <div><span>{TERMS.meterVsReceipt}</span> <Hint text={DEF.meterVsReceipt} /><b className="num">{signed(c.meterVsReceipt)}</b><small>لتر</small></div>
        <Badge tone={c.differenceFlag ? 'crit' : 'ok'}>حد التنبيه ±<span className="num">{fmt(c.tolerance)}</span></Badge>
      </div>
      {staleReason && <Alert tone="crit">رحلة قديمة تحتاج إغلاقًا: {staleReason}
        {(t.status === 'AwaitingApproval' || t.status === 'UnderReview') && <div className="sub">تُغلق بالاعتماد{t.status === 'UnderReview' ? ' مع قرار المراجعة' : ''} أدناه.</div>}</Alert>}
      {t.reviewReason && <Alert tone="crit">سبب المراجعة: {t.reviewReason}</Alert>}
      {t.loading?.meterStart != null && <div className="tr-meter"><Gauge size={16} aria-hidden /> عداد التعبئة: <span className="num">{fmt(t.loading.meterStart)} ← {fmt(t.loading.meterEnd)}</span></div>}
      {canApprove && <ApproveCard trip={t} />}
      <DrawerActions trip={t} stale={phase === 'stale'} canOps={can(me, 'Ops', 'Edit')} canApprove={canApprove} />
      <Card title="سجل التدقيق" icon={History} flush headingLevel={3}>
        <DataTable rows={data.audit.slice().reverse()} rowKey={(_, i) => String(i)} empty="لا يوجد سجل." columns={[
          { key: 'at', header: 'الوقت', render: a => <span className="num">{ksa(a.at)}</span> },
          { key: 'a', header: 'الإجراء', sm: 'lead', render: a => <b>{a.action}</b> },
          { key: 'd', header: 'التفاصيل', wrap: true, render: a => a.detail },
        ]} />
      </Card>
    </Drawer>
  )
}

/** «اعتماد العملية» / «قرار المراجعة»: approves the trip and its fill report together (one approval for the operation). */
export function ApproveCard({ trip: t }: { trip: Trip }) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const act = useMutation({
    mutationFn: (kind: 'approve' | 'resolve') => post(`/api/trips/${t.id}/${kind}`, { note }),
    onSuccess: () => { qc.invalidateQueries() },
  })
  if (t.status !== 'AwaitingApproval' && t.status !== 'UnderReview') return null
  return (
    <Card title={t.status === 'UnderReview' ? 'قرار المراجعة' : 'اعتماد العملية'} icon={CircleCheck} headingLevel={3} className="tr-approve">
      <label className="fl" htmlFor={`note-${t.id}`}>{t.status === 'UnderReview' ? 'قرار المراجعة وسببه *' : 'ملاحظة الاعتماد'}<textarea id={`note-${t.id}`} value={note} onChange={e => setNote(e.target.value)} /></label>
      {act.error && <div className="err" role="alert">{(act.error as Error).message}</div>}
      <div className="tr-actions"><button className="btn ok" disabled={act.isPending || (t.status === 'UnderReview' && !note.trim())} onClick={() => act.mutate(t.status === 'UnderReview' ? 'resolve' : 'approve')}><CircleCheck size={17} aria-hidden />اعتماد العملية</button></div>
      <div className="sub">يعتمد الرحلة وتقرير التعبئة المرسل لها معًا (اعتماد واحد للعملية).</div>
    </Card>)
}

type Correction = { id: string; field: string; oldValue?: string; newValue: string; reason: string; state: string }
type FullTrip = Trip & { corrections?: Correction[] }
const fieldName: Record<string, string> = { qty: 'الكمية', docNo: 'رقم السند', odometer: 'عداد الكيلومترات' }

export function DrawerActions({ trip, stale, canOps, canApprove }: { trip: FullTrip; stale: boolean; canOps: boolean; canApprove: boolean }) {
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
      {pending.length > 0 && <Card title="طلبات تصحيح بانتظار القرار" icon={TriangleExclamationPoint} flush headingLevel={3}>
        <ul className="tr-corr">{pending.map(c => (
          <li key={c.id}><div><b>{fieldName[c.field] ?? c.field}:</b> <span className="num">{c.oldValue} ← {c.newValue}</span><div className="sub">{c.reason}</div></div>
            {canApprove && <div className="row"><button className="btn ok sm" onClick={() => act.run(() => post(`/api/trips/${trip.id}/corrections/${c.id}/decide`, { approve: true }), 'اعتُمد التصحيح.')}>اعتماد</button>
              <button className="btn sm" onClick={() => act.run(() => post(`/api/trips/${trip.id}/corrections/${c.id}/decide`, { approve: false }), 'رُفض التصحيح.')}>رفض</button></div>}</li>))}</ul>
      </Card>}
      {canOps && open && <Card title="نقل الطلب لسائق آخر" icon={UserRoundCog} headingLevel={3}>
        <form onSubmit={handover}><div className="ds-form-grid">
          <Field label="إلى السائق" required><select name="toDriverId" required><option value="">اختر</option>{drivers.data?.filter(d => d.id !== trip.driverId).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          {trip.loading && <Field label="قراءة العداد عند التسليم"><input name="meterReading" type="number" min={0} /></Field>}
          {trip.loading && <Field label="الكمية المتبقية (لتر)"><input name="remaining" type="number" min={0} /></Field>}
          <Field label="السبب" required><input name="note" required maxLength={1000} /></Field>
          <label className="fl inline tr-check"><input type="checkbox" name="moveVehicle" /> نقل المركبة معه</label>
        </div><RefusalView error={move.error} />{move.isSuccess && <div className="okmsg" role="status">نُقل الطلب، وسيؤكد السائق المستلم من التطبيق.</div>}
        <div className="tr-actions"><Button type="submit" variant="primary" loading={move.isPending}>نقل</Button></div></form></Card>}
      {canOps && stale && ['WaitingLoad', 'Loaded', 'EnRoute', 'Arrived', 'Unloading'].includes(trip.status) && <Card title="إغلاق رحلة قديمة" icon={Archive} headingLevel={3}>
        <form onSubmit={closeStale}>
          <div className="sub" style={{ marginBottom: 10 }}>{trip.status === 'WaitingLoad' ? 'لم تُحمّل: تُلغى (وإن كان لها تقرير تعبئة مرسل تُحوّل للمراجعة).' : 'حُمّلت بالوقود: تُحوّل «تحت المراجعة» ليغلقها المشرف بقرار.'}</div>
          <Field label="سبب الإغلاق" required><input name="reason" required minLength={3} maxLength={500} /></Field>
          <div className="tr-actions"><Button type="submit" loading={act.busy}>إغلاق الرحلة القديمة</Button></div></form></Card>}
      {canOps && open && <Card title="إلغاء الطلب" icon={XCircle} headingLevel={3} className="tr-cancel">
        <form onSubmit={cancel}><Field label="سبب الإلغاء" required><input name="note" required maxLength={1000} /></Field>
          <div className="tr-actions"><Button type="submit" className="danger-ghost" loading={act.busy}>إلغاء الطلب</Button></div></form></Card>}
    </>
  )
}
