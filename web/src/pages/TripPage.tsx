// «صفحة الرحلة» (/trips/:id): everything about one trip in one place — the timeline from creation to approval (loading, departure, arrival,
// unloading, delivery, recipient, hand-overs), the gates with their waiting and the automatic waiting charges, every stop (site tank or
// direct fueling of equipment, the recipient's confirmation), the stages of a trip carried by several carriers with the hand-overs between them,
// photos and documents, charges, costs and profit, and the links to the order, invoice, driver allowance and carrier bills.
// Money only for Costs: View (the server leaves it out otherwise).
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, Building, Camera, ClipboardList, Coins, Droplet, Droplets, Handshake, History, Hourglass, Layers, Plus, Printer, Receipt, RefreshCw,
  Route, Scale, Signature, Timer, Trash2, Truck, Wrench,
} from 'lucide-react'
import { api, can, fmt, ksa, moduleOn, post, signed, upload, type TripView } from '../api'
import TripFinanceCard from './AcctTripFinance'
import { useMe } from '../App'
import { DriverLink, formData, useAction, useBlobs, useDrivers, useVehicles } from '../ui'
import { useCarriers, sr } from '../sales'
import { NextActorChip, type NextActor } from '../work'
import { PhaseChip } from '../readiness'
import { DEF, TERMS } from '../glossary'
import {
  ActionMenu, Alert, AsidePanel, Badge, Button, Card, Collapsible, DataTable, DateCell, DetailLayout, EmptyState, FactList, Field, Hint, PageHeader, PhotoGallery, PhotoTile,
  QtyChain, Skeleton, StageTimeline, StatusChip, useLightbox, type Column, type StageItem, DocExport,
} from '../ds'
import { ApproveCard, DrawerActions } from './Trips'
import './trip-page.css'

type Source = 'App' | 'Gps' | 'Manual' | null
interface TimelineEvent { key: string; label: string; at?: string | null; done: boolean; detail?: string | null; source?: Source; sourceLabel?: string | null; by?: string | null; tone?: 'ok' | 'warn' | 'crit' | null }
interface Gate {
  key: string; label: string; point: 'loading' | 'unloading'; seq?: number | null; arrived?: string | null; arrivedSource?: Source; start?: string | null; startSource?: Source
  departed?: string | null; departedSource?: Source; minutes?: number | null; onSiteMinutes?: number | null; free?: number | null; billable: number; amount?: number | null
  carrierAmount?: number | null; chargeId?: string | null; chargeStatus?: string | null
}
interface Stop {
  id: string; seq: number; site: string; arrivedAt: string; arrivedSource?: Source; unloadStartAt?: string | null; departedAt?: string | null; submittedAt?: string | null
  meterBefore?: number | null; meterAfter?: number | null; meterQty?: number | null; received?: number | null; receiptNo?: string | null; ticketNo?: string | null; sealsBroken: boolean; sealNotes?: string | null
  target: 'tank' | 'equipment'; equipment?: string | null; equipmentMeter?: number | null; operator?: string | null
  recipient?: { name: string; phone?: string | null; method: 'Signature' | 'Code'; at: string; by?: string | null; signatureId?: string | null } | null
  codePending: boolean; codeExpiresAt?: string | null
}
interface Photo { id: string; kind: string; label: string; source: 'trip' | 'fillreport' | 'handover'; ownerId: string; at: string; by?: string | null; contentType: string; canOpen: boolean }
interface Charge { id: string; kind: string; kindLabel: string; amount?: number | null; carrierAmount?: number | null; note: string; status: 'Pending' | 'Approved' | 'Rejected'; source: string; gate?: string | null; minutes?: number | null; freeMinutes?: number | null; createdAt: string; decidedAt?: string | null; decisionNote?: string | null }
interface Stage {
  id: string; seq: number; carrierId?: string | null; carrierName: string; vehicleId?: string | null; plate?: string | null; driverId?: string | null; driverName?: string | null
  from: string; to: string; cost?: number | null; costSource?: string | null; status: 'Planned' | 'Active' | 'Done'; statusLabel: string; startedAt?: string | null; endedAt?: string | null; note?: string | null
  bill?: { id: string; no: string; status: string; amount: number } | null
}
interface Handover {
  id: string; kind: 'Driver' | 'Stage'; at: string; from?: string | null; to?: string | null; fromStageId?: string | null; toStageId?: string | null; holder?: string | null; qty?: number | null
  receivedQty?: number | null; remaining?: number | null; note: string; ack: 'Pending' | 'Confirmed' | 'Disputed'; ackAt?: string | null; ackNote?: string | null; ackBy?: string | null; by?: string | null; photos: number
}
interface ProfitLine { amount: number; basis: string; source?: string | null }
interface Detail {
  view: TripView & { trip: TripView['trip'] & { carrierId?: string | null; customerId: string } }
  nextActor?: NextActor | null
  order?: { id: string; no: string; customerRef?: string; status: string; statusLabel: string } | null
  timeline: TimelineEvent[]; gates: Gate[]
  contract?: { id: string; no: string; title: string; waitFreeMinutes?: number | null; waitRatePerHour?: number | null; waitCarrierRatePerHour?: number | null; hasWaitingTariff: boolean } | null
  stops: Stop[]; photos: Photo[]; fillReport?: { id: string; no: string; status: string } | null; charges: Charge[]
  costs: { id: string; kind: string; kindLabel: string; at: string; liters?: number | null; amount: number; vendor?: string | null; note?: string | null }[]
  profit?: { revenue: ProfitLine; fuel: ProfitLine; allowance: ProfitLine; carrierCost: ProfitLine; toll: ProfitLine; waiting: ProfitLine; other: ProfitLine; costs: number; profit: number; margin?: number | null; estimated: boolean } | null
  invoice?: { id: string; no: string; status: string; amount: number } | null
  allowance?: { id: string; amount: number; status: string; paid: boolean } | null
  carrierBills?: { id: string; no: string; status: string; partyName: string; stageId?: string | null; amount: number }[] | null
  carrier?: { id: string; name?: string | null; cost?: number | null; source?: string | null } | null
  tank?: { id: string; name: string } | null; receipt?: { id: string; tankId: string; qty: number; seq: number; at: string } | null; directQty: number
  stages: Stage[]; handovers: Handover[]
  audit: { at: string; action: string; detail?: string | null; by?: string | null; oldValue?: string | null; newValue?: string | null }[]
  can: { ops: boolean; approve: boolean; costs: boolean; driver: boolean; sales: boolean; fillReports: boolean }
}

const SRC_TONE: Record<string, 'brand' | 'info' | 'warn'> = { App: 'brand', Gps: 'info', Manual: 'warn' }
const SRC_LABEL: Record<string, string> = { App: 'التطبيق', Gps: 'GPS', Manual: 'يدوي' }
const SrcBadge = ({ s }: { s?: Source }) => s ? <Badge tone={SRC_TONE[s]} className="tp-src" data-source={s}>{SRC_LABEL[s]}</Badge> : null
const mins = (m?: number | null) => m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} س ${m % 60 ? `${m % 60} د` : ''}`.trim() : `${m} د`
const CHARGE: Record<Charge['status'], { tone: 'warn' | 'ok' | 'muted'; label: string }> = { Pending: { tone: 'warn', label: 'بانتظار الاعتماد' }, Approved: { tone: 'ok', label: 'معتمدة' }, Rejected: { tone: 'muted', label: 'مرفوضة' } }
const ACK: Record<Handover['ack'], { tone: 'warn' | 'ok' | 'crit'; label: string }> = { Pending: { tone: 'warn', label: 'بانتظار تأكيد المستلم' }, Confirmed: { tone: 'ok', label: 'أكّد المستلم' }, Disputed: { tone: 'crit', label: 'اعتراض' } }
const STAGE_TONE: Record<Stage['status'], 'neutral' | 'brand' | 'ok'> = { Planned: 'neutral', Active: 'brand', Done: 'ok' }
const toLocal = (iso?: string | null) => { if (!iso) return ''; const d = new Date(new Date(iso).getTime() + 3 * 3600e3); return d.toISOString().slice(0, 16) }
const fromKsaLocal = (v: string) => new Date(v + ':00+03:00').toISOString()

export default function TripPage() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const { data: me } = useMe()
  const q = useQuery({ queryKey: ['trip-detail', id], queryFn: () => api<Detail>(`/api/trips/${id}/detail`) })
  const d = q.data
  const images = (d?.photos ?? []).filter(p => p.canOpen && p.contentType.startsWith('image/'))
  const urls = useBlobs(images.map(p => p.id))
  const lb = useLightbox(images.map(p => ({ src: urls[p.id] ?? '', label: p.label })))
  const [mode, setMode] = useState<'' | 'time' | 'stage' | 'handover' | 'manage'>('')
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  if (!d) return <div className="ds-stack"><Skeleton w={240} h={28} /><Skeleton lines={8} h={18} gap={14} /></div>
  const { trip: t, reconciliation: c, statusLabel, phase, phaseLabel } = d.view
  const closed = t.status === 'Approved' || t.status === 'Cancelled'
  const pendingWaiting = d.charges.filter(x => x.kind === 'Waiting' && x.status === 'Pending')
  const toggle = (m: typeof mode) => setMode(mode === m ? '' : m)

  // ── timeline ──
  const tl: StageItem[] = d.timeline.map(e => ({
    key: e.key, done: e.done, title: e.label,
    at: e.at ? ksa(e.at) : undefined,
    badge: <>{e.source && <SrcBadge s={e.source} />}{e.tone === 'crit' && <Badge tone="crit">تنبيه</Badge>}{e.tone === 'warn' && <Badge tone="warn">معلّق</Badge>}</>,
    children: (e.detail || e.by) ? <div className="tp-ev">{e.detail && <span>{e.detail}</span>}{e.by && <span className="sub">بواسطة {e.by}</span>}</div> : undefined,
    attrs: { 'data-ev': e.key },
  }))

  const qtySteps = [
    { label: 'المطلوب', value: fmt(t.qtyRequested) },
    { label: TERMS.loaded, value: fmt(c.loaded) },
    { label: TERMS.delivered, value: fmt(c.delivered) },
    { label: TERMS.receipt, value: fmt(c.receipt), tone: c.differenceFlag ? 'crit' as const : 'ok' as const, sub: <>الفرق <span className="num">{signed(c.difference)}</span> <Hint text={DEF.loadedVsDelivered} /></> },
  ]

  const main = <>
    <NextActorChip next={d.nextActor} />
    {t.reviewReason && t.status === 'UnderReview' && <Alert tone="crit">سبب المراجعة: {t.reviewReason}</Alert>}
    {d.can.approve && <ApproveCard trip={t} />}
    <Card title="كميات الرحلة" icon={Droplets} sub={d.directQty > 0 ? <>منها <span className="num">{fmt(d.directQty)}</span> لتر تزويد مباشر للمعدات</> : undefined}>
      <QtyChain steps={qtySteps} />
    </Card>
    <Card title="مسار الرحلة" icon={Route} className="tp-timeline" data-timeline>
      <StageTimeline items={tl} label="مسار الرحلة من الإنشاء حتى الاعتماد" />
    </Card>
    <GatesCard d={d} open={mode === 'time'} onToggle={() => toggle('time')} />
    <StopsCard d={d} urls={urls} openPhoto={(pid) => { const i = images.findIndex(p => p.id === pid); if (i >= 0) lb.open(i) }} />
    {(d.stages.length > 0 || (d.can.ops && !closed)) && <StagesCard d={d} mode={mode} setMode={setMode} />}
    {d.handovers.some(h => h.kind === 'Driver') && <DriverHandovers d={d} />}
    <Card title="الصور والمستندات" icon={Camera} actions={<span className="ds-count num">{d.photos.length}</span>} data-photos>
      {d.photos.length === 0 ? <EmptyState icon={Camera} title="لا صور بعد" text="تظهر هنا صور التحميل والتفريغ وتقرير التعبئة والتوقيع وصور التسليم بين المراحل." />
        : <PhotoGallery min={140}>{d.photos.map(p => {
          const i = images.findIndex(x => x.id === p.id)
          return <PhotoTile key={p.id} className="tp-ph" label={p.label} src={p.canOpen ? urls[p.id] : undefined} missing={!p.canOpen} missingText="لا تملك صلاحية الاطلاع"
            onOpen={i >= 0 ? () => lb.open(i) : undefined} meta={<span className="num">{ksa(p.at)}{p.by ? ` · ${p.by}` : ''}</span>}
            badge={p.source === 'fillreport' ? <Badge tone="info">تقرير التعبئة</Badge> : p.source === 'handover' ? <Badge tone="brand">تسليم</Badge> : p.kind === 'signature' ? <Badge tone="ok">توقيع</Badge> : undefined} data-kind={p.kind} />
        })}</PhotoGallery>}
      {d.fillReport && <div className="tp-more"><Link to={`/fill-reports/${d.fillReport.id}`}>تقرير التعبئة <span className="num">{d.fillReport.no}</span></Link></div>}
    </Card>
    <ChargesCard d={d} />
    {can(me, 'Accounting') && moduleOn(me, 'accounting') && <TripFinanceCard tripId={t.id} />}
    {d.can.costs && d.costs.length > 0 && <Card title="التكاليف المسجّلة على الرحلة" icon={Coins} flush>
      <DataTable rows={d.costs} rowKey={x => x.id} columns={[
        { key: 'k', header: 'النوع', sm: 'lead', render: x => <b>{x.kindLabel}</b> },
        { key: 'at', header: 'التاريخ', render: x => <DateCell iso={x.at} time={false} /> },
        { key: 'l', header: 'لتر', num: true, render: x => fmt(x.liters) },
        { key: 'a', header: 'المبلغ', num: true, render: x => sr(x.amount) },
        { key: 'v', header: 'الجهة', wrap: true, render: x => x.vendor ?? '—' },
      ]} />
    </Card>}
    {d.can.ops && <DrawerActions trip={t} stale={phase === 'stale'} canOps={d.can.ops} canApprove={d.can.approve} />}
    <Collapsible title="سجل الرحلة" icon={History} count={d.audit.length}>
      <DataTable rows={d.audit.slice().reverse()} rowKey={(_, i) => String(i)} columns={[
        { key: 'at', header: 'الوقت', render: x => <DateCell iso={x.at} /> },
        { key: 'a', header: 'الإجراء', sm: 'lead', render: x => <b>{x.action}</b> },
        { key: 'by', header: 'بواسطة', render: x => x.by ?? '—' },
        { key: 'd', header: 'التفاصيل', wrap: true, render: x => x.detail },
        { key: 'o', header: 'السابقة ← الجديدة', wrap: true, sm: 'hide', render: x => x.oldValue || x.newValue ? <span className="num tp-chg">{x.oldValue ?? '—'} ← {x.newValue ?? '—'}</span> : '' },
      ]} />
    </Collapsible>
  </>

  const s = t.snapshot
  const facts = [
    { k: 'العميل', v: <>{s?.customerName}<span className="sub">{s?.site}</span></> },
    { k: 'موقع التعبئة', v: s?.stationName },
    { k: 'السائق / الشاحنة', v: <><DriverLink id={t.driverId} name={s?.driverName} /><span className="sub num">{s?.plate}</span></> },
    { k: 'المنتج', v: t.product },
    { k: 'طلب التحميل', v: <span className="num">{t.sourceRef}</span> },
    { k: 'المنفّذ', v: d.stages.length > 1 ? `${d.stages.length} مراحل` : d.carrier?.name ?? 'أسطول الشركة' },
    !!d.tank && { k: 'خزان الموقع', v: <>{d.tank.name}{d.receipt && <span className="sub num">استلام #{d.receipt.seq} · {fmt(d.receipt.qty)} لتر</span>}</> },
  ]
  const links = [
    d.order && { k: 'طلب العميل', v: <Link to={`/orders/${d.order.id}`} className="num" data-link="order">{d.order.no}</Link>, key: 'order' },
    d.order && { k: 'مطابقة الشحنة', v: <Link to={`/orders/${d.order.id}/reconciliation`} data-link="reconciliation">فتح المطابقة</Link>, key: 'rec' },
    d.invoice && { k: 'فاتورة العميل', v: (d.order ? <Link to={`/orders/${d.order.id}/reconciliation`} className="num" data-link="invoice">{d.invoice.no}</Link> : <span className="num" data-link="invoice">{d.invoice.no}</span>), key: 'inv' },
    d.allowance && { k: 'رد السائق', v: <Link to="/allowances" data-link="allowance"><span className="num">{sr(d.allowance.amount)}</span> · {d.allowance.paid ? 'مدفوع' : d.allowance.status === 'Approved' ? 'معتمد' : 'بانتظار الاعتماد'}</Link>, key: 'al' },
    ...(d.carrierBills ?? []).map(b => ({ k: b.stageId ? `فاتورة الناقل (المرحلة ${d.stages.find(x => x.id === b.stageId)?.seq ?? ''})` : 'فاتورة الناقل', v: <Link to={`/carrier-bills?open=${b.id}`} className="num" data-link="bill">{b.no}</Link>, key: b.id })),
    d.fillReport && { k: 'تقرير التعبئة', v: <Link to={`/fill-reports/${d.fillReport.id}`} className="num" data-link="fill-report">{d.fillReport.no}</Link>, key: 'fr' },
    d.contract && { k: 'العقد', v: <span className="num">{d.contract.no}</span>, key: 'ct' },
  ]
  const p = d.profit
  const pl = (k: string, l?: ProfitLine) => l && l.amount !== 0 ? { k, v: <span className="num" title={l.source ?? undefined}>{sr(l.amount)}{l.basis === 'estimated' && <small className="sub"> تقديري</small>}</span> } : null
  const aside = <>
    <AsidePanel title="تفاصيل الرحلة"><FactList items={facts} /></AsidePanel>
    <AsidePanel title="الروابط" data-links><FactList items={links.filter(Boolean).length ? links : [{ k: 'لا روابط بعد', v: '—' }]} /></AsidePanel>
    {p && <AsidePanel title="ربحية الرحلة (ريال)" data-profit>
      <FactList items={[pl('الإيراد', p.revenue), pl('الوقود', p.fuel), pl('رد السائق', p.allowance), pl('الناقل', p.carrierCost), pl('رسوم الطريق', p.toll), pl('حصة الناقل من الانتظار', p.waiting), pl('أخرى', p.other),
        { k: 'التكاليف', v: <span className="num">{sr(p.costs)}</span> }]} />
      <div className={`tp-profit ${p.profit < 0 ? 'neg' : ''}`}><span>صافي الربح{p.estimated && <small> (تقديري)</small>}</span><b className="num">{sr(p.profit)}</b>{p.margin != null && <small className="num">{p.margin}%</small>}</div>
    </AsidePanel>}
  </>

  return (
    <>
      <PageHeader className="noprint tp-head" crumbs={[{ label: 'الرحلات', to: '/trips' }]} icon={Truck}
        title={<span className="num" data-trip-no>{t.no}</span>}
        chips={<>
          <StatusChip kind="trip" value={t.status} label={statusLabel} />
          <PhaseChip phase={phase} label={phaseLabel} />
          {pendingWaiting.length > 0 && <Badge tone="warn" icon={Hourglass}>رسوم انتظار بانتظار الاعتماد ({pendingWaiting.length})</Badge>}
          {d.stages.length > 1 && <Badge tone="brand" icon={Layers}>{d.stages.length} مراحل</Badge>}
          {d.directQty > 0 && <Badge tone="info" icon={Wrench}>تزويد مباشر</Badge>}
        </>}
        subtitle={<>{s?.customerName} — {s?.site} · {t.product} · <span className="num">{fmt(t.qtyRequested)}</span> لتر</>}
        actions={<>
          {d.order && <Button icon={ClipboardList} to={`/orders/${d.order.id}`}>الطلب <span className="num">{d.order.no}</span></Button>}
          <ActionMenu items={[
            { label: 'مطابقة الشحنة', icon: Scale, to: d.order ? `/orders/${d.order.id}/reconciliation` : undefined, hidden: !d.order },
            { label: 'تشغيل الموقع', icon: Building, to: `/sites/${t.customerId}`, hidden: !can(me, 'Sites') },
            { label: 'تقرير الانتظار', icon: Timer, to: '/reports/waiting', hidden: !can(me, 'Ops') },
            { label: 'طباعة', icon: Printer, onClick: () => window.print() },
            { label: 'رجوع', icon: ArrowRight, onClick: () => nav(-1) },
          ]} />
          <DocExport title="رحلة" no={t.no} path={`/api/trips/${t.id}/detail`} data={d} date={t.createdAt} fields={TRIP_FIELDS} sheets={TRIP_SHEETS} />
        </>} />
      <DetailLayout className="tp-detail" main={main} aside={aside} />
      {lb.el}
    </>
  )
}

const T = 'view.trip.', R = 'view.reconciliation.'
const TRIP_FIELDS = [
  { path: T + 'no', label: 'رقم الرحلة' }, { path: 'view.statusLabel', label: 'الحالة' }, { path: 'view.phaseLabel', label: 'التصنيف' }, { path: T + 'createdAt', label: 'تاريخ الإنشاء', type: 'datetime' as const },
  { path: 'order.no', label: 'طلب العميل' }, { path: 'order.customerRef', label: 'أمر الشراء لدى العميل' }, { path: 'contract.no', label: 'العقد' },
  { path: T + 'snapshot.customerName', label: 'العميل' }, { path: T + 'snapshot.site', label: 'الموقع' }, { path: T + 'snapshot.stationName', label: 'موقع التحميل' },
  { path: T + 'snapshot.driverName', label: 'السائق' }, { path: T + 'snapshot.plate', label: 'المركبة' }, { path: 'carrier.name', label: 'الناقل' },
  { path: T + 'product', label: 'المنتج' }, { path: T + 'qtyRequested', label: 'المطلوب (لتر)', type: 'number' as const },
  { path: T + 'loading.docNo', label: 'سند التحميل' }, { path: T + 'loading.at', label: 'وقت التحميل', type: 'datetime' as const },
  { path: R + 'loaded', label: 'المحمّل (لتر)', type: 'number' as const }, { path: R + 'delivered', label: 'المسلّم (لتر)', type: 'number' as const },
  { path: R + 'receipt', label: 'حسب سند الاستلام (لتر)', type: 'number' as const }, { path: R + 'difference', label: 'الفرق (لتر)', type: 'number' as const },
  { path: R + 'tolerance', label: 'السماحية (لتر)', type: 'number' as const }, { path: T + 'approvedAt', label: 'وقت الاعتماد', type: 'datetime' as const },
  { path: T + 'reviewReason', label: 'سبب المراجعة' }, { path: T + 'resolution', label: 'القرار' }, { path: 'fillReport.no', label: 'تقرير التعبئة' },
  { path: 'invoice.no', label: 'الفاتورة' }, { path: 'profit.revenue.amount', label: 'الإيراد (ر.س)', type: 'money' as const }, { path: 'profit.costs', label: 'التكاليف (ر.س)', type: 'money' as const },
  { path: 'profit.profit', label: 'الربح (ر.س)', type: 'money' as const },
]
const TRIP_SHEETS = [
  { name: 'التسليمات', rows: 'stops', columns: [{ path: 'seq', label: '#', type: 'int' as const }, { path: 'site', label: 'الموقع' }, { path: 'arrivedAt', label: 'الوصول', type: 'datetime' as const },
    { path: 'departedAt', label: 'المغادرة', type: 'datetime' as const }, { path: 'meterBefore', label: 'العداد قبل', type: 'number' as const }, { path: 'meterAfter', label: 'العداد بعد', type: 'number' as const },
    { path: 'received', label: 'المستلم (لتر)', type: 'number' as const, sum: true }, { path: 'receiptNo', label: 'سند الاستلام' }, { path: 'sealsBroken', label: 'أختام مكسورة', type: 'bool' as const },
    { path: 'equipment', label: 'المعدة' }, { path: 'recipient.name', label: 'المستلم' }] },
  { name: 'المراحل', rows: 'timeline', columns: [{ path: 'label', label: 'المرحلة' }, { path: 'at', label: 'الوقت', type: 'datetime' as const }, { path: 'sourceLabel', label: 'المصدر' }, { path: 'by', label: 'بواسطة' }, { path: 'detail', label: 'التفاصيل' }] },
  { name: 'البوابات والانتظار', rows: 'gates', columns: [{ path: 'label', label: 'البوابة' }, { path: 'arrived', label: 'الوصول', type: 'datetime' as const }, { path: 'departed', label: 'المغادرة', type: 'datetime' as const },
    { path: 'minutes', label: 'الانتظار (دقيقة)', type: 'int' as const, sum: true }, { path: 'billable', label: 'المحتسب (دقيقة)', type: 'int' as const, sum: true }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money' as const, sum: true }] },
  { name: 'الرسوم', rows: 'charges', columns: [{ path: 'kindLabel', label: 'النوع' }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money' as const, sum: true }, { path: 'status', label: 'الحالة', map: { Pending: 'بانتظار الاعتماد', Approved: 'معتمدة', Rejected: 'مرفوضة' } }, { path: 'note', label: 'ملاحظة' }] },
  { name: 'التكاليف', rows: 'costs', columns: [{ path: 'kindLabel', label: 'النوع' }, { path: 'at', label: 'التاريخ', type: 'datetime' as const }, { path: 'liters', label: 'لتر', type: 'number' as const }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money' as const, sum: true }, { path: 'vendor', label: 'المورّد' }, { path: 'note', label: 'ملاحظة' }] },
  { name: 'مراحل النقل', rows: 'stages', columns: [{ path: 'seq', label: '#', type: 'int' as const }, { path: 'carrierName', label: 'الناقل' }, { path: 'plate', label: 'المركبة' }, { path: 'driverName', label: 'السائق' }, { path: 'from', label: 'من' }, { path: 'to', label: 'إلى' }, { path: 'cost', label: 'التكلفة (ر.س)', type: 'money' as const, sum: true }, { path: 'statusLabel', label: 'الحالة' }] },
  { name: 'السجل', rows: 'audit', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' as const }, { path: 'action', label: 'الإجراء' }, { path: 'by', label: 'بواسطة' }, { path: 'detail', label: 'التفاصيل' }] },
]

// ───────────── gates and waiting ─────────────
function GatesCard({ d, open, onToggle }: { d: Detail; open: boolean; onToggle: () => void }) {
  const act = useAction()
  const t = d.view.trip
  const closed = t.status === 'Approved' || t.status === 'Cancelled'
  const [point, setPoint] = useState('stationArrival')
  const perStop = ['stopArrival', 'unloadStart', 'siteDeparture'].includes(point)
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const b = formData(e.currentTarget, ['seq'])
    act.run(() => fetchPut(`/api/trips/${t.id}/times`, { point: b.point, seq: perStop ? b.seq : undefined, at: fromKsaLocal(String(b.at)), source: b.source, reason: b.reason }), 'سُجّل الوقت، وتحدّثت مقترحات رسوم الانتظار.')
  }
  const cols: Column<Gate>[] = [
    { key: 'g', header: 'البوابة', sm: 'lead', render: g => <b>{g.label}</b> },
    { key: 'a', header: 'الوصول', render: g => <span className="tp-tm"><span className="num">{ksa(g.arrived ?? undefined)}</span><SrcBadge s={g.arrivedSource} /></span> },
    { key: 's', header: 'البدء', render: g => <span className="tp-tm"><span className="num">{ksa(g.start ?? undefined)}</span><SrcBadge s={g.startSource} /></span> },
    { key: 'd', header: 'المغادرة', render: g => <span className="tp-tm"><span className="num">{ksa(g.departed ?? undefined)}</span><SrcBadge s={g.departedSource} /></span> },
    { key: 'w', header: 'الانتظار', render: g => <span className={`num tp-wait ${g.billable > 0 ? 'over' : ''}`} data-minutes={g.minutes ?? ''}>{mins(g.minutes)}</span> },
    { key: 'o', header: 'في الموقع', sm: 'hide', render: g => <span className="num">{mins(g.onSiteMinutes)}</span> },
    { key: 'b', header: 'المحتسب', render: g => g.free == null ? <span className="sub">—</span> : <span className="num">{mins(g.billable)}</span> },
    ...(d.can.costs ? [{ key: 'm', header: 'الرسوم (ريال)', render: (g: Gate) => g.amount ? <span className="tp-amt"><span className="num">{sr(g.amount)}</span>{g.carrierAmount != null && <small className="sub num">الناقل {sr(g.carrierAmount)}</small>}</span> : <span className="sub">—</span> }] : []),
    { key: 'c', header: 'المطالبة', render: g => g.chargeStatus ? <Badge tone={CHARGE[g.chargeStatus as Charge['status']]?.tone ?? 'neutral'}>{CHARGE[g.chargeStatus as Charge['status']]?.label}</Badge> : <span className="sub">—</span> },
  ]
  const ct = d.contract
  return (
    <Card title="البوابات والانتظار" icon={Timer} flush data-gates
      sub={ct ? (ct.hasWaitingTariff ? <>العقد <span className="num">{ct.no}</span>: <span className="num">{ct.waitFreeMinutes}</span> دقيقة مجانية{ct.waitRatePerHour != null && <> ثم <span className="num">{sr(ct.waitRatePerHour)}</span> ريال/ساعة</>}</> : <>العقد <span className="num">{ct.no}</span> بلا تعرفة انتظار</>) : 'لا يوجد عقد ساري للعميل: لا تُقترح رسوم انتظار'}
      actions={d.can.ops && !closed ? <>
        <Button size="sm" variant="quiet" icon={RefreshCw} loading={act.busy} onClick={() => act.run(() => post(`/api/trips/${t.id}/waiting/propose`, {}), 'أُعيد احتساب رسوم الانتظار.')} data-propose>إعادة الاحتساب</Button>
        <Button size="sm" icon={Plus} onClick={onToggle} aria-expanded={open} data-time-toggle>تسجيل وقت</Button></> : undefined}>
      {act.banner}
      {open && <form className="tp-form" onSubmit={save} data-time-form>
        <div className="ds-form-grid">
          <Field label="الوقت" required><select name="point" value={point} onChange={e => setPoint(e.target.value)}>
            <option value="stationArrival">الوصول لموقع التحميل</option><option value="loadStart">بدء التحميل</option><option value="departure">بدء الرحلة</option>
            <option value="stopArrival">الوصول لموقع العميل</option><option value="unloadStart">بدء التفريغ</option><option value="siteDeparture">المغادرة من موقع العميل</option></select></Field>
          {perStop && <Field label="المحطة" required><select name="seq" defaultValue={d.stops[d.stops.length - 1]?.seq ?? 1}>{d.stops.map(s => <option key={s.seq} value={s.seq}>{s.seq} — {s.site}</option>)}</select></Field>}
          <Field label="التاريخ والوقت (السعودية)" required><input name="at" type="datetime-local" required max={toLocal(new Date().toISOString())} /></Field>
          <Field label="المصدر" required hint="وقت «التطبيق» يسجله السائق فقط"><select name="source" defaultValue="Manual"><option value="Manual">يدوي (سجل البوابة)</option><option value="Gps">GPS</option></select></Field>
          <Field label="السبب" required><input name="reason" required minLength={3} maxLength={500} placeholder="مثال: سجل بوابة أرامكو" /></Field>
        </div>
        <div className="tr-actions"><Button type="submit" variant="primary" loading={act.busy}>حفظ الوقت</Button><Button variant="quiet" onClick={onToggle}>إغلاق</Button></div>
      </form>}
      <DataTable rows={d.gates} rowKey={g => g.key} columns={cols} rowAttrs={g => ({ 'data-gate': g.key })} empty="لا بوابات بعد." />
      <div className="tp-note sub">الانتظار = من الوصول للبوابة حتى بدء التحميل أو التفريغ. تُقترح رسوم الانتظار تلقائيًا بعد الدقائق المجانية وتحتاج الاعتماد المعتاد؛ المقترح المعلّق يتبع الأوقات، والمعتمد أو المرفوض لا يتغير.</div>
    </Card>
  )
}

async function fetchPut(path: string, body: unknown) { return api(path, { method: 'PUT', body: JSON.stringify(body) }) }

// ───────────── stops: tank or equipment, recipient ─────────────
function StopsCard({ d, urls, openPhoto }: { d: Detail; urls: Record<string, string>; openPhoto: (id: string) => void }) {
  if (d.stops.length === 0) return <Card title="محطات التسليم" icon={Droplet}><EmptyState icon={Droplet} title="لم تصل الشاحنة لموقع العميل بعد" /></Card>
  return (
    <Card title="محطات التسليم" icon={Droplet} className="tp-stops" data-stops>
      <ol className="tp-stoplist">{d.stops.map(s => (
        <li key={s.id} data-stop={s.seq} data-target={s.target}>
          <div className="tp-stop-h">
            <span className="tp-seq num">{s.seq}</span>
            <div className="tp-stop-t"><b>{s.site}</b><span className="sub num">وصول {ksa(s.arrivedAt)}{s.submittedAt && ` · تسليم ${ksa(s.submittedAt)}`}</span></div>
            {s.target === 'equipment' ? <Badge tone="info" icon={Wrench}>تزويد مباشر لمعدة</Badge> : <Badge tone="neutral" icon={Droplets}>خزان الموقع</Badge>}
          </div>
          <div className="tp-stop-g">
            <FactList items={[
              { k: TERMS.delivered, v: <span className="num">{fmt(s.meterQty)} لتر</span> },
              { k: TERMS.receipt, v: <><span className="num">{fmt(s.received)} لتر</span>{s.receiptNo && <span className="sub num">سند {s.receiptNo}</span>}</> },
              s.target === 'equipment' && { k: 'المعدة', v: <><b>{s.equipment}</b>{s.equipmentMeter != null && <span className="sub num">العداد {fmt(s.equipmentMeter)}</span>}</> },
              s.target === 'equipment' && !!s.operator && { k: 'المشغّل', v: s.operator },
              s.sealsBroken && { k: 'الأختام', v: <span className="crit">{s.sealNotes ?? 'مختلفة'}</span> },
            ]} />
            <div className={`tp-rcp ${s.recipient ? 'ok' : ''}`} data-recipient={s.recipient?.method ?? 'none'}>
              <div className="tp-rcp-h"><Signature size={16} aria-hidden /><b>تأكيد المستلم</b></div>
              {s.recipient ? <>
                <div><b>{s.recipient.name}</b>{s.recipient.phone && <span className="sub num"> · {s.recipient.phone}</span>}</div>
                <div className="sub">{s.recipient.method === 'Code' ? 'برمز لمرة واحدة أُرسل للموقع' : 'بالتوقيع'} · <span className="num">{ksa(s.recipient.at)}</span>{s.recipient.by && ` · سجّله ${s.recipient.by}`}</div>
                {s.recipient.signatureId && (urls[s.recipient.signatureId]
                  ? <button type="button" className="tp-sig" onClick={() => openPhoto(s.recipient!.signatureId!)} aria-label="عرض التوقيع"><img src={urls[s.recipient.signatureId]} alt="توقيع المستلم" /></button>
                  : <span className="sub">التوقيع محفوظ</span>)}
              </> : <div className="sub">{s.codePending ? <>أُرسل رمز للموقع، صالح حتى <span className="num">{ksa(s.codeExpiresAt ?? undefined)}</span></> : 'لم يؤكد المستلم بعد (من تطبيق السائق).'}</div>}
            </div>
          </div>
        </li>))}</ol>
    </Card>
  )
}

// ───────────── charges ─────────────
function ChargesCard({ d }: { d: Detail }) {
  const act = useAction()
  const canDecide = d.can.approve
  if (d.charges.length === 0) return null
  return (
    <Card title="رسوم الرحلة" icon={Receipt} flush data-charges>
      {act.banner}
      <DataTable rows={d.charges} rowKey={x => x.id} rowAttrs={x => ({ 'data-charge': x.source, 'data-status': x.status })} columns={[
        { key: 'k', header: 'النوع', sm: 'lead', render: x => <span className="tp-ck"><b>{x.kindLabel}</b>{x.source === 'auto' && <Badge tone="brand">تلقائية</Badge>}{x.source === 'withdrawn' && <Badge tone="muted">سُحبت</Badge>}</span> },
        { key: 'n', header: 'البيان', wrap: true, render: x => <>{x.note}{x.decisionNote && <div className="sub">{x.decisionNote}</div>}</> },
        ...(d.can.costs ? [{ key: 'a', header: 'المبلغ', num: true, render: (x: Charge) => <>{sr(x.amount)}{x.carrierAmount != null && <div className="sub num">الناقل {sr(x.carrierAmount)}</div>}</> }] : []),
        { key: 's', header: 'الحالة', render: x => <Badge tone={CHARGE[x.status].tone}>{CHARGE[x.status].label}</Badge> },
        ...(canDecide ? [{ key: 'x', header: '', render: (x: Charge) => x.status === 'Pending' ? <div className="row tp-dec">
          <Button size="sm" variant="primary" loading={act.busy} onClick={() => act.run(() => post(`/api/charges/${x.id}/approve`, { note: 'من صفحة الرحلة' }), 'اعتُمدت الرسوم.')} data-approve-charge>اعتماد</Button>
          <Button size="sm" variant="quiet" loading={act.busy} onClick={() => { const n = window.prompt('سبب الرفض'); if (n) act.run(() => post(`/api/charges/${x.id}/reject`, { note: n }), 'رُفضت الرسوم.') }}>رفض</Button></div> : null }] : []),
      ]} />
    </Card>
  )
}

// ───────────── stages and hand-overs between carriers ─────────────
function StagesCard({ d, mode, setMode }: { d: Detail; mode: string; setMode: (m: '' | 'time' | 'stage' | 'handover' | 'manage') => void }) {
  const act = useAction()
  const t = d.view.trip
  const closed = t.status === 'Approved' || t.status === 'Cancelled'
  const edit = d.can.ops && !closed
  const carriers = useCarriers(edit && mode === 'stage')
  const vehicles = useVehicles(), drivers = useDrivers()
  const [carrierId, setCarrierId] = useState('')
  const [hoFor, setHoFor] = useState<string | null>(null)
  const [files, setFiles] = useState<FileList | null>(null)
  const myVehicles = (vehicles.data ?? []).filter(v => (v.carrierId ?? '') === carrierId)
  const myDrivers = (drivers.data ?? []).filter(x => (x.carrierId ?? '') === carrierId)
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const b = formData(e.currentTarget, ['cost'])
    act.run(async () => { await post(`/api/trips/${t.id}/stages`, { ...b, carrierId: b.carrierId || null }); setMode('') }, d.stages.length === 0 ? 'قُسّمت الرحلة إلى مرحلتين.' : 'أُضيفت المرحلة.')
  }
  function handover(e: FormEvent<HTMLFormElement>, sid: string) {
    e.preventDefault()
    const b = formData(e.currentTarget, ['qty'])
    const picked = files
    act.run(async () => {
      const h = await post<{ id: string }>(`/api/trips/${t.id}/stages/${sid}/handover`, { qty: b.qty, holder: b.holder, note: b.note, at: b.at ? fromKsaLocal(String(b.at)) : undefined })
      for (const f of Array.from(picked ?? [])) {
        const fd = new FormData(); fd.append('file', f); fd.append('ownerType', 'handover'); fd.append('ownerId', h.id); fd.append('kind', 'handover')
        await upload('/api/attachments', fd)
      }
      setHoFor(null); setFiles(null)
    }, 'سُجّل التسليم بين المراحل، وبانتظار تأكيد المستلم.')
  }
  const hoOf = (sid: string) => d.handovers.find(h => h.toStageId === sid)
  return (
    <Card title="مراحل النقل والتسليم بين الناقلين" icon={Layers} data-stages
      sub={d.stages.length ? <>تكلفة الرحلة = مجموع المراحل؛ كل ناقل يرى ويفوتر مرحلته فقط</> : 'رحلة بمرحلة واحدة. قسّمها إن كان ناقل آخر سيكمل النقل.'}
      actions={edit ? <Button size="sm" icon={Plus} onClick={() => setMode(mode === 'stage' ? '' : 'stage')} aria-expanded={mode === 'stage'} data-stage-toggle>{d.stages.length ? 'إضافة مرحلة' : 'تقسيم إلى مراحل'}</Button> : undefined}>
      {act.banner}
      {mode === 'stage' && <form className="tp-form" onSubmit={add} data-stage-form>
        {d.stages.length === 0 && <Alert tone="info">تصبح الرحلة الحالية (شاحنتها وسائقها وناقلها وسعرها) المرحلة الأولى حتى نقطة التسليم، وتضاف المرحلة الجديدة بعدها.</Alert>}
        <div className="ds-form-grid">
          <Field label="الناقل"><select name="carrierId" value={carrierId} onChange={e => setCarrierId(e.target.value)}><option value="">أسطول الشركة</option>{(carriers.data ?? []).filter(x => x.approved !== false).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="الشاحنة"><select name="vehicleId"><option value="">— تحدد لاحقًا —</option>{myVehicles.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>
          <Field label="السائق"><select name="driverId"><option value="">— يحدد لاحقًا —</option>{myDrivers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="من (نقطة التسليم)" required><input name="from" required maxLength={150} placeholder="مثال: ساحة التبادل — الجبيل" /></Field>
          <Field label="إلى" required><input name="to" required maxLength={150} defaultValue={t.snapshot?.site} /></Field>
          {d.can.costs && <Field label="تكلفة المرحلة (ريال)" hint="فارغ = من تعرفة الشراء للناقل"><input name="cost" type="number" min={0} step="0.01" /></Field>}
          <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        </div>
        <div className="tr-actions"><Button type="submit" variant="primary" loading={act.busy}>حفظ المرحلة</Button><Button variant="quiet" onClick={() => setMode('')}>إغلاق</Button></div>
      </form>}
      {d.stages.length > 0 && <ol className="tp-stages">{d.stages.map((s, i) => {
        const ho = hoOf(s.id)
        const prev = d.stages[i - 1]
        const canHo = edit && !!prev && !ho && !!t.loading && (i === 1 || !!hoOf(prev.id))
        const last = i === d.stages.length - 1
        return <li key={s.id} className={`st-${s.status}`} data-stage={s.seq}>
          {ho && <div className="tp-ho" data-handover={ho.ack}>
            <Handshake size={16} aria-hidden />
            <div><b>تسليم الحمولة</b> · <span className="num">{ksa(ho.at)}</span>{ho.qty != null && <> · <span className="num">{fmt(ho.qty)}</span> لتر</>}{ho.receivedQty != null && <> · استلم <span className="num">{fmt(ho.receivedQty)}</span></>}
              <div className="sub">في عهدة {ho.holder ?? '—'} · {ho.note}{ho.photos > 0 && <> · <span className="num">{ho.photos}</span> صورة</>}</div>
              {ho.ackNote && <div className="sub">ملاحظة المستلم: {ho.ackNote}</div>}</div>
            <Badge tone={ACK[ho.ack].tone}>{ACK[ho.ack].label}</Badge>
            {ho.ack === 'Pending' && d.can.ops && <Button size="sm" variant="quiet" loading={act.busy} onClick={() => act.run(() => post(`/api/trips/${t.id}/handovers/${ho.id}/ack`, { confirmed: true, note: 'سجّله التشغيل نيابة عن المستلم' }), 'سُجّل تأكيد الاستلام.')}>تأكيد نيابة عن المستلم</Button>}
          </div>}
          <div className="tp-stage">
            <span className="tp-seq num">{s.seq}</span>
            <div className="tp-stage-b">
              <div className="tp-stage-t"><b>{s.carrierName}</b><Badge tone={STAGE_TONE[s.status]}>{s.statusLabel}</Badge></div>
              <div className="sub">{s.from} ← {s.to}</div>
              <div className="sub">{s.plate ? <span className="num">{s.plate}</span> : 'شاحنة لم تحدد'}{s.driverName && ` · ${s.driverName}`}</div>
            </div>
            {d.can.costs && <div className="tp-stage-c"><span className="num">{sr(s.bill?.amount ?? s.cost)}</span><small className="sub">{s.bill ? <>فاتورة <span className="num">{s.bill.no}</span></> : s.costSource === 'tariff' ? 'تعرفة الناقل' : s.costSource === 'trip' ? 'سعر الرحلة' : s.cost != null ? 'تكلفة متفق عليها' : 'بلا سعر'}</small></div>}
            <div className="tp-stage-a">
              {canHo && <Button size="sm" variant="primary" icon={Handshake} onClick={() => setHoFor(hoFor === s.id ? null : s.id)} data-handover-toggle>تسليم الحمولة</Button>}
              {edit && last && !ho && !s.bill && d.stages.length > 1 && <Button size="sm" variant="quiet" icon={Trash2} loading={act.busy} onClick={() => { if (window.confirm(`حذف المرحلة ${s.seq}؟`)) act.run(() => fetchDelete(`/api/trips/${t.id}/stages/${s.id}`), 'حُذفت المرحلة.') }} aria-label={`حذف المرحلة ${s.seq}`} />}
            </div>
          </div>
          {hoFor === s.id && <form className="tp-form" onSubmit={e => handover(e, s.id)} data-handover-form>
            <div className="ds-form-grid">
              <Field label="الكمية المسلّمة (لتر)"><input name="qty" type="number" min={0} defaultValue={t.loading?.qty} /></Field>
              <Field label="في عهدة"><input name="holder" maxLength={150} placeholder={`${s.carrierName}${s.driverName ? ` — ${s.driverName}` : ''}`} /></Field>
              <Field label="وقت التسليم (السعودية)"><input name="at" type="datetime-local" max={toLocal(new Date().toISOString())} /></Field>
              <Field label="الوصف وحالة الأختام" required><input name="note" required minLength={3} maxLength={1000} /></Field>
              <Field label="صور التسليم"><input type="file" accept="image/*" multiple onChange={e => setFiles(e.target.files)} /></Field>
            </div>
            <div className="tr-actions"><Button type="submit" variant="primary" loading={act.busy}>تسجيل التسليم</Button><Button variant="quiet" onClick={() => setHoFor(null)}>إغلاق</Button></div>
          </form>}
        </li>
      })}</ol>}
    </Card>
  )
}

async function fetchDelete(path: string) { return api(path, { method: 'DELETE' }) }

function DriverHandovers({ d }: { d: Detail }) {
  return (
    <Card title="نقل الرحلة بين السائقين" icon={Handshake} flush>
      <DataTable rows={d.handovers.filter(h => h.kind === 'Driver')} rowKey={h => h.id} columns={[
        { key: 'at', header: 'الوقت', render: h => <DateCell iso={h.at} /> },
        { key: 'w', header: 'من ← إلى', sm: 'lead', render: h => <b>{h.from} ← {h.to}</b> },
        { key: 'q', header: 'المتبقي', num: true, render: h => fmt(h.remaining) },
        { key: 'n', header: 'السبب', wrap: true, render: h => h.note },
        { key: 'a', header: 'التأكيد', render: h => <Badge tone={ACK[h.ack].tone}>{ACK[h.ack].label}</Badge> },
      ]} />
    </Card>
  )
}

