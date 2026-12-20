// The order hub: customer, type, prices, every truck and driver on the order, loading documents, delivered quantities,
// fill reports with their photos, and the history. Later phases add the invoice and collection here.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, can, fmt, ksa, post, signed } from '../api'
import { useMe } from '../App'
import { Field, useAction, useBlobs } from '../ui'
import { DEF, TERMS } from '../glossary'
import { dateOnly, fillChip, fillLabel, sar, type Hub, type HubTrip } from '../orders'
import { ArrowRight, Ban, Building, Camera, CircleCheck, ClipboardList, Clock, Droplets, History, Link2, Pencil, Printer, Scale, Truck } from 'lucide-react'
import { ActionMenu, AsidePanel, Button, Card, Collapsible, DataTable, DateCell, DetailLayout, FactList, Hint, PageHeader, PhotoGallery, PhotoTile, Progress, Skeleton, StatusChip, Tooltip, useLightbox, type Column, DocExport } from '../ds'
import { OrderForm } from './Orders'
import { NextActorChip, OrderDocsPanel } from '../work'

export default function OrderHub() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const { data: me } = useMe()
  const act = useAction()
  const [mode, setMode] = useState<'' | 'edit' | 'close' | 'cancel' | 'link'>('')
  const q = useQuery({ queryKey: ['order', id], queryFn: () => api<Hub>(`/api/orders/${id}`) })
  const urls = useBlobs((q.data?.photos?.items ?? []).map(p => p.id))
  const lb = useLightbox((q.data?.photos?.items ?? []).map(p => ({ src: urls[p.id] ?? '', label: p.label })))
  const linkable = useQuery({ queryKey: ['order', id, 'linkable'], queryFn: () => api<{ id: string; no: string; statusLabel: string; qtyRequested: number; createdAt: string; driver?: string; plate?: string }[]>(`/api/orders/${id}/linkable`), enabled: mode === 'link' })
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  const h = q.data
  if (!h) return <div className="ds-stack"><Skeleton w={240} h={28} /><Skeleton lines={6} h={18} gap={14} /></div>
  const o = h.order, t = o.totals
  const edit = can(me, 'Ops', 'Edit') && o.status !== 'Closed' && o.status !== 'Cancelled'

  function reasonAction(e: FormEvent<HTMLFormElement>, kind: 'close' | 'cancel') {
    e.preventDefault()
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '')
    act.run(async () => { await post(`/api/orders/${id}/${kind}`, { reason }); setMode('') }, kind === 'close' ? 'أُغلق الطلب.' : 'أُلغي الطلب.')
  }
  function link(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const tripId = String(new FormData(e.currentTarget).get('tripId') ?? '')
    act.run(async () => { await post(`/api/orders/${id}/link-trip`, { tripId }); setMode('') }, 'رُبطت الرحلة بالطلب.')
  }

  const qtyParts = [
    { value: t.delivered, color: 'var(--ok)', label: TERMS.delivered },
    { value: Math.max(0, t.loaded - t.delivered), color: 'var(--info)', label: 'محمّل في الطريق' },
    { value: Math.max(0, t.planned - Math.max(t.loaded, t.delivered)), color: 'var(--brand-line)', label: 'مخطط لم يُحمَّل' },
  ]
  // Grouped to fit 1240px: who (driver + truck), filling (station + refs), the five quantities stacked, dates in a tooltip.
  // Each quantity carries data-q (planned|loaded|delivered|receipt|diff); the quantities cell gets class "diff" when flagged.
  const qRow = (k: string, l: string, v: string, sub?: string, title?: string) =>
    <div className={`oh-q-r q-${k}`} title={title}><span className="oh-q-l">{l}</span><span className="num" data-q={k}>{v}</span>{sub && <small className="sub num">{sub}</small>}</div>
  const tripCols: Column<HubTrip>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: x => <span className="oh-tno">
      <Link to={`/trips/${x.id}`} className="num"><b>{x.no}</b></Link>
      <Tooltip text={`أُنشئت ${ksa(x.createdAt)} · تحميل ${ksa(x.loadedAt)} · تسليم ${ksa(x.deliveredAt)}`}><span className="oh-when num" tabIndex={0}><Clock size={12} aria-hidden />{dateOnly(x.createdAt)}</span></Tooltip></span> },
    { key: 'st', header: 'الحالة', render: x => <span className={`chip st-${x.status}`}><i className="dot" aria-hidden />{x.statusLabel}</span> },
    { key: 'who', header: 'السائق / الشاحنة', wrap: true, render: x => <div className="oh-who"><b>{x.driver}</b><span className="num sub">{x.plate}{x.trailerPlate && ` · مقطورة ${x.trailerPlate}`}</span></div> },
    { key: 'fill', header: 'التعبئة', wrap: true, sm: 'hide', render: x => <div className="oh-fill"><span>{x.station}</span><span className="num sub" title="طلب التحميل / سند التعبئة">{x.sourceRef} · {x.loadingDocNo ?? '—'}</span></div> },
    { key: 'q', header: 'الكميات (لتر)', wrap: true, className: x => x.differenceFlag ? 'diff oh-qc' : 'oh-qc', render: x => <div className="oh-q">
      {qRow('planned', 'المخطط', fmt(x.qtyRequested))}
      {qRow('loaded', TERMS.loaded, fmt(x.loaded))}
      {qRow('delivered', TERMS.delivered, fmt(x.delivered))}
      {qRow('receipt', TERMS.receipt, fmt(x.receipt), x.receiptNo || undefined)}
      {qRow('diff', 'الفرق', signed(x.difference), undefined, DEF.loadedVsDelivered)}</div> },
    { key: 'fr', header: 'تقرير التعبئة', render: x => x.fillReport ? <Link to={`/fill-reports/${x.fillReport.id}`} className="num oh-fr">{x.fillReport.no} <span className={`chip ${fillChip[x.fillReport.status]}`}>{fillLabel[x.fillReport.status]}</span></Link> : <span className="sub">—</span> },
  ]

  const photoItems = h.photos?.items ?? []
  const facts = [
    { k: 'العميل', v: o.customerName }, { k: 'موقع التسليم', v: o.site },
    { k: 'نوع الطلب', v: o.typeLabel }, { k: 'المنتج', v: o.product },
    { k: 'أمر الشراء', v: <span className="num">{o.customerRef || '—'}</span> },
    { k: 'التسليم', v: <span className="num">{dateOnly(o.requestedFrom)} ← {dateOnly(o.requestedTo)}</span> },
    { k: 'أنشأه', v: <>{h.createdBy ?? '—'}<span className="sub num">{ksa(o.createdAt)}</span></> },
    ...(o.statusReason ? [{ k: 'سبب الحالة', v: o.statusReason }] : []),
  ]
  const moneyFacts = h.money ? [
    { k: 'الأجرة / سعر الوقود', v: <span className="num">{sar(h.money.transportRatePerLiter)}{o.type === 'TransportAndSupply' ? ` / ${sar(h.money.fuelPricePerLiter)}` : ''}</span>, title: 'ريال/لتر' },
    { k: 'قيمة الطلب', v: <span className="num">{sar(h.money.orderValue)} ريال</span> },
    { k: 'الإيراد التقديري (المسلّم)', v: <><span className="num">{sar(h.money.revenueEstimate)} ريال</span><span className="sub num">{h.money.ratePerLiter != null ? `${sar(h.money.ratePerLiter)} للتر` : `${sar(h.money.ratePerTrip ?? 0)} للرحلة`}</span></> },
  ] : []
  const toggle = (m: typeof mode) => setMode(mode === m ? '' : m)
  const pr = h.pricing
  const priceFacts = pr && (pr.quoteId || pr.carrierId || pr.contractId) ? [
    !!pr.quoteId && { k: 'عرض السعر', v: can(me, 'Sales') ? <Link className="num" to={`/quotes/${pr.quoteId}`}>{pr.quoteNo}</Link> : <span className="num">{pr.quoteNo}</span> },
    !!pr.contractNo && { k: 'العقد', v: <span className="num">{pr.contractNo}</span> },
    { k: 'أساس السعر', v: pr.rateBasis === 'PerTrip' ? 'للرحلة' : 'للتر' },
    { k: 'المنفّذ', v: pr.carrierName ? <>{pr.carrierName}{pr.carrierRate != null && <span className="sub num">شراء {sar(pr.carrierRate)} {pr.rateBasis === 'PerTrip' ? 'للرحلة' : 'للتر'}</span>}</> : 'أسطول الشركة' },
  ] : []

  const main = <>
    <NextActorChip next={h.nextActor} />
    {mode === 'edit' && <Card title="تعديل الطلب" icon={Pencil}><OrderForm order={o} onDone={() => setMode('')} /></Card>}
    {(mode === 'close' || mode === 'cancel') && (
      <Card title={mode === 'close' ? 'إغلاق الطلب' : 'إلغاء الطلب'} icon={mode === 'close' ? CircleCheck : Ban}>
        <form className="hub-form" onSubmit={e => reasonAction(e, mode)}>
          <Field label={mode === 'close' ? 'سبب الإغلاق *' : 'سبب الإلغاء *'}><input name="reason" required minLength={3} maxLength={500} /></Field>
          <div className="sub">{mode === 'close' ? 'يُغلق الطلب بعد اكتمال تفريغ كل رحلاته.' : 'يُلغى الطلب فقط إذا لم تبدأ أي رحلة؛ الرحلات المنتظرة تُلغى معه.'}</div>
          <div className="row"><button className={`btn ${mode === 'cancel' ? 'danger' : 'pri'}`} disabled={act.busy}>{mode === 'close' ? 'إغلاق الطلب' : 'إلغاء الطلب'}</button><Button variant="quiet" onClick={() => setMode('')}>تراجع</Button></div>
        </form></Card>)}
    {mode === 'link' && (
      <Card title="ربط رحلة سابقة" icon={Link2}>
        <form className="hub-form" onSubmit={link}>
          <Field label="رحلة سابقة لنفس العميل غير مرتبطة بطلب"><select name="tripId" required><option value="">اختر</option>
            {linkable.data?.map(x => <option key={x.id} value={x.id}>{x.no} · {x.statusLabel} · {fmt(x.qtyRequested)} لتر · {x.plate ?? ''} · {dateOnly(x.createdAt)}</option>)}</select></Field>
          {linkable.data?.length === 0 && <div className="sub">لا توجد رحلات غير مرتبطة لهذا العميل.</div>}
          <div className="row"><button className="btn pri" disabled={act.busy}>ربط</button><Button variant="quiet" onClick={() => setMode('')}>تراجع</Button></div>
        </form></Card>)}
    <Card title="كميات الطلب" icon={Droplets} className="hub-qty" sub={<span className="num">{t.trips} رحلة · مفتوحة {t.openTrips} · للإسناد {fmt(t.toDispatch)} لتر</span>}>
      <ol className="hub-flow">
        <li><span>المطلوب</span><b className="num">{fmt(t.requested)}</b><small>مخطط <span className="num">{fmt(t.planned)}</span></small></li>
        <li><span>{TERMS.loaded}</span><b className="num">{fmt(t.loaded)}</b><small>من سند التحميل</small></li>
        <li><span>{TERMS.delivered}</span><b className="num">{fmt(t.delivered)}</b><small>{TERMS.receipt} <span className="num">{fmt(t.receipt)}</span> <Hint text={DEF.meterVsReceipt} /></small></li>
        <li className={t.remaining > 0 ? 'rem' : 'done'}><span>المتبقي للتسليم</span><b className="num">{fmt(t.remaining)}</b><small>{t.late ? 'متأخر عن موعد التسليم' : 'ضمن الموعد'}</small></li>
      </ol>
      <Progress total={Math.max(t.requested, t.planned, t.loaded, t.delivered)} parts={qtyParts} label={`المسلّم ${fmt(t.delivered)} من ${fmt(t.requested)} لتر`} />
      <div className="hub-legend">{qtyParts.map(p => <span key={p.label}><i style={{ background: p.color }} />{p.label} <b className="num">{fmt(p.value)}</b></span>)}<span><i style={{ background: 'var(--surface-3)' }} />المتبقي <b className="num">{fmt(t.remaining)}</b></span></div>
      <div className={`tile hub-diff ${t.differenceFlag ? 'bad' : 'okd'}`}>
        <div><span>{TERMS.loadedVsDelivered}</span> <Hint text={DEF.loadedVsDelivered} /></div>
        <b className="num">{signed(t.difference)}</b>
        <span className={`chip ${t.differenceFlag ? 'tone-crit' : 'tone-ok'}`}>{t.differenceFlag ? 'يتجاوز المسموح' : 'ضمن المسموح'} (±{fmt(t.tolerance)})</span>
      </div>
    </Card>
    <Card title="الشاحنات والرحلات" icon={Truck} flush actions={<span className="ds-count num">{h.trips.length}</span>} className="hub-trips">
      <DataTable columns={tripCols} rows={h.trips} rowKey={x => x.id} empty="لم تُسند شاحنات لهذا الطلب بعد." />
    </Card>
    {h.photos && (
      <Card title="صور آخر تقرير تعبئة" icon={Camera} sub={<>{h.photos.reportNo} · الرحلة <span className="num">{h.photos.tripNo}</span></>} actions={<Button size="sm" variant="quiet" to={`/fill-reports/${h.photos.reportId}`}>فتح التقرير</Button>}>
        <PhotoGallery min={130}>{photoItems.map((p, i) => <PhotoTile key={p.id} className="frp" label={p.label} src={urls[p.id]} onOpen={() => lb.open(i)} />)}</PhotoGallery>
      </Card>)}
    <Collapsible title="سجل الطلب" icon={History} count={h.history.length}>
      <DataTable rows={h.history.slice().reverse()} rowKey={(_, i) => String(i)} columns={[
        { key: 'at', header: 'الوقت', render: x => <DateCell iso={x.at} /> },
        { key: 'a', header: 'الإجراء', sm: 'lead', render: x => <b>{x.action}</b> },
        { key: 'by', header: 'بواسطة', render: x => x.by ?? '—' },
        { key: 'd', header: 'التفاصيل', wrap: true, render: x => x.detail },
        { key: 'o', header: 'القيمة السابقة', wrap: true, render: x => <span className="num" style={{ fontSize: 12 }}>{x.oldValue ?? ''}</span>, sm: 'hide' },
        { key: 'n', header: 'القيمة الجديدة', wrap: true, render: x => <span className="num" style={{ fontSize: 12 }}>{x.newValue ?? ''}</span>, sm: 'hide' },
      ]} />
    </Collapsible>
  </>
  const aside = <>
    <AsidePanel title="تفاصيل الطلب"><FactList items={facts} />{o.notes && <div className="hub-notes"><b>ملاحظات:</b> {o.notes}</div>}</AsidePanel>
    {moneyFacts.length > 0 && <AsidePanel title="القيمة (ريال)"><FactList items={moneyFacts} /></AsidePanel>}
    {priceFacts.length > 0 && <AsidePanel title="مصدر السعر والمنفّذ" data-price-trail><FactList items={priceFacts} />{pr?.priceNote && <div className="hub-notes" data-price-note>{pr.priceNote}</div>}</AsidePanel>}
    <OrderDocsPanel orderId={o.id} me={me} open={o.status !== 'Closed' && o.status !== 'Cancelled'} />
  </>

  return (
    <>
      <PageHeader className="noprint hub-head" crumbs={[{ label: 'طلبات العملاء', to: '/orders' }]} icon={ClipboardList}
        title={<span className="num">{o.no}</span>}
        chips={<>
          <StatusChip kind="order" value={o.status} label={o.statusLabel} />
          {o.priority === 'Urgent' && <span className="chip tone-crit">{o.priorityLabel}</span>}
          {t.late && <span className="chip tone-crit"><Clock size={12} aria-hidden />متأخر</span>}
          {(h.missingDocuments?.length ?? 0) > 0 && <span className="chip tone-crit" data-doc-missing>ناقص مستند: {h.missingDocuments!.map(m => m.name).join('، ')}</span>}
        </>}
        subtitle={<>{o.customerName} — {o.site} · {o.typeLabel} · {o.product} · {o.priorityLabel}</>}
        actions={<>
          {edit && <Button variant="primary" icon={Truck} to={`/dispatch?order=${o.id}`}>إسناد شاحنة</Button>}
          <Button icon={Scale} to={`/orders/${o.id}/reconciliation`}>مطابقة الشحنة</Button>
          <ActionMenu items={[
            { label: 'تشغيل الموقع', icon: Building, to: `/sites/${o.customerId}`, hidden: !can(me, 'Sites') },
            { label: 'تعديل الطلب', icon: Pencil, onClick: () => toggle('edit'), hidden: !edit, pressed: mode === 'edit' },
            { label: 'ربط رحلة سابقة', icon: Link2, onClick: () => toggle('link'), hidden: !edit, pressed: mode === 'link' },
            { label: 'إغلاق الطلب', icon: CircleCheck, onClick: () => toggle('close'), hidden: !edit, pressed: mode === 'close' },
            { label: 'طباعة', icon: Printer, onClick: () => window.print() },
            { label: 'رجوع', icon: ArrowRight, onClick: () => nav(-1) },
            { label: 'إلغاء الطلب', icon: Ban, onClick: () => toggle('cancel'), hidden: !edit, danger: true, pressed: mode === 'cancel' },
          ]} />
          <DocExport title="طلب عميل" no={o.no} path={`/api/orders/${o.id}`} data={h} date={o.createdAt} fields={ORDER_FIELDS} sheets={ORDER_SHEETS} />
        </>} />
      {act.banner}
      <DetailLayout className="hub-detail" main={main} aside={aside} />
      {lb.el}
    </>
  )
}

const ORDER_FIELDS = [
  { path: 'order.no', label: 'رقم الطلب' }, { path: 'order.statusLabel', label: 'الحالة' }, { path: 'order.statusReason', label: 'سبب الحالة' },
  { path: 'order.createdAt', label: 'تاريخ الطلب', type: 'datetime' as const }, { path: 'createdBy', label: 'أنشأه' },
  { path: 'order.customerName', label: 'العميل' }, { path: 'order.site', label: 'الموقع' }, { path: 'order.customerRef', label: 'أمر الشراء لدى العميل' },
  { path: 'order.typeLabel', label: 'النوع' }, { path: 'order.product', label: 'المنتج' }, { path: 'order.priorityLabel', label: 'الأولوية' },
  { path: 'order.requestedFrom', label: 'التسليم من', type: 'datetime' as const }, { path: 'order.requestedTo', label: 'التسليم حتى', type: 'datetime' as const },
  { path: 'order.qtyRequested', label: 'المطلوب (لتر)', type: 'number' as const }, { path: 'order.totals.loaded', label: 'المحمّل (لتر)', type: 'number' as const },
  { path: 'order.totals.delivered', label: 'المسلّم (لتر)', type: 'number' as const }, { path: 'order.totals.receipt', label: 'حسب سندات الاستلام (لتر)', type: 'number' as const },
  { path: 'order.totals.remaining', label: 'المتبقي (لتر)', type: 'number' as const }, { path: 'order.totals.difference', label: 'الفرق (لتر)', type: 'number' as const },
  { path: 'order.totals.trips', label: 'عدد الرحلات', type: 'int' as const },
  { path: 'pricing.quoteNo', label: 'عرض السعر' }, { path: 'pricing.contractNo', label: 'العقد' }, { path: 'pricing.carrierName', label: 'الناقل' },
  { path: 'money.transportRatePerLiter', label: 'أجرة النقل (ر.س/لتر)', type: 'number' as const }, { path: 'money.fuelPricePerLiter', label: 'سعر الوقود (ر.س/لتر)', type: 'number' as const },
  { path: 'money.orderValue', label: 'قيمة الطلب (ر.س)', type: 'money' as const }, { path: 'order.notes', label: 'ملاحظات' },
]
const ORDER_SHEETS = [
  { name: 'الرحلات', rows: 'trips', columns: [
    { path: 'no', label: 'الرحلة' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'driver', label: 'السائق' }, { path: 'plate', label: 'اللوحة' }, { path: 'station', label: 'موقع التحميل' },
    { path: 'loadingDocNo', label: 'سند التحميل' }, { path: 'qtyRequested', label: 'المطلوب (لتر)', type: 'number' as const, sum: true }, { path: 'loaded', label: 'المحمّل (لتر)', type: 'number' as const, sum: true },
    { path: 'delivered', label: 'المسلّم (لتر)', type: 'number' as const, sum: true }, { path: 'receipt', label: 'سند الاستلام (لتر)', type: 'number' as const, sum: true }, { path: 'receiptNo', label: 'رقم سند الاستلام' },
    { path: 'difference', label: 'الفرق (لتر)', type: 'number' as const, sum: true }, { path: 'loadedAt', label: 'التحميل', type: 'datetime' as const }, { path: 'deliveredAt', label: 'التسليم', type: 'datetime' as const },
    { path: 'fillReport.no', label: 'تقرير التعبئة' }] },
  { name: 'السجل', rows: 'history', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' as const }, { path: 'action', label: 'الإجراء' }, { path: 'by', label: 'بواسطة' }, { path: 'detail', label: 'التفاصيل' }] },
]
