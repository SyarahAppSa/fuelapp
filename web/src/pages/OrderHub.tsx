// The order hub: customer, type, prices, every truck and driver on the order, loading documents, delivered quantities,
// fill reports with their photos, and the history. Later phases add the invoice and collection here.
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, blobUrl, can, fmt, ksa, post, signed } from '../api'
import { useMe } from '../App'
import { Field, useAction } from '../ui'
import { DEF, TERMS } from '../glossary'
import { dateOnly, fillChip, fillLabel, sar, type Hub, type HubTrip } from '../orders'
import { ArrowRight, Ban, Building, Camera, ChevronLeft, CircleCheck, ClipboardList, Clock, Droplets, FileText, History, Link2, Pencil, Printer, Scale, Truck } from 'lucide-react'
import { Button, Card, DataTable, Hint, KeyValue, PageHeader, Progress, Skeleton, StatusChip, Tooltip, type Column } from '../ds'
import { OrderForm } from './Orders'
import { NextActorChip, OrderDocsPanel } from '../work'

function Photo({ id, label, onOpen }: { id: string; label: string; onOpen: (url: string, label: string) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let u: string | null = null
    blobUrl(`/api/attachments/${id}`).then(x => { u = x; setUrl(x) }).catch(() => setUrl(null))
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [id])
  return (
    <figure className="frp">
      {url ? <button className="frp-img" onClick={() => onOpen(url, label)} aria-label={`تكبير ${label}`}><img src={url} alt={label} /></button> : <div className="frp-img empty">جارٍ التحميل…</div>}
      <figcaption><b>{label}</b></figcaption>
    </figure>
  )
}

export default function OrderHub() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const { data: me } = useMe()
  const act = useAction()
  const [mode, setMode] = useState<'' | 'edit' | 'close' | 'cancel' | 'link'>('')
  const [zoom, setZoom] = useState<{ url: string; label: string } | null>(null)
  const q = useQuery({ queryKey: ['order', id], queryFn: () => api<Hub>(`/api/orders/${id}`) })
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
      <Link to={`/trips?open=${x.id}`} className="num"><b>{x.no}</b></Link>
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

  return (
    <>
      <PageHeader className="noprint hub-head" crumbs={[{ label: 'طلبات العملاء', to: '/orders' }]} icon={ClipboardList}
        title={<span className="num">{o.no}</span>}
        chips={<>
          <StatusChip kind="order" value={o.status} label={o.statusLabel} />
          <span className={`chip ${o.priority === 'Urgent' ? 'tone-crit' : 'tone-neutral'}`}>{o.priorityLabel}</span>
          {t.late && <span className="chip tone-crit"><Clock size={12} aria-hidden />متأخر</span>}
          {(h.missingDocuments?.length ?? 0) > 0 && <span className="chip tone-crit" data-doc-missing>ناقص مستند: {h.missingDocuments!.map(m => m.name).join('، ')}</span>}
        </>}
        subtitle={<>{o.customerName} — {o.site} · {o.typeLabel} · {o.product}</>}
        actions={<>
          {edit && <Button variant="primary" icon={Truck} to={`/dispatch?order=${o.id}`}>إسناد شاحنة</Button>}
          <Button icon={Scale} to={`/orders/${o.id}/reconciliation`}>مطابقة الشحنة</Button>
          {can(me, 'Sites') && <Button icon={Building} to={`/sites/${o.customerId}`}>تشغيل الموقع</Button>}
        </>} />
      <div className="hub-tools noprint">
        <Button variant="quiet" size="sm" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button>
        <span className="hub-sep" aria-hidden />
        {edit && <Button variant="quiet" size="sm" icon={Pencil} aria-pressed={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? '' : 'edit')}>تعديل</Button>}
        {edit && <Button variant="quiet" size="sm" icon={Link2} aria-pressed={mode === 'link'} onClick={() => setMode(mode === 'link' ? '' : 'link')}>ربط رحلة سابقة</Button>}
        {edit && <Button variant="quiet" size="sm" icon={CircleCheck} aria-pressed={mode === 'close'} onClick={() => setMode(mode === 'close' ? '' : 'close')}>إغلاق الطلب</Button>}
        {edit && <Button variant="quiet" size="sm" icon={Ban} className="hub-danger" aria-pressed={mode === 'cancel'} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>إلغاء الطلب</Button>}
        <Button variant="quiet" size="sm" icon={Printer} onClick={() => window.print()}>طباعة</Button>
      </div>
      {act.banner}
      <NextActorChip next={h.nextActor} />
      {mode === 'edit' && <OrderForm order={o} onDone={() => setMode('')} />}
      {(mode === 'close' || mode === 'cancel') && (
        <form className="filter" onSubmit={e => reasonAction(e, mode)}>
          <div className="fg"><Field label={mode === 'close' ? 'سبب الإغلاق *' : 'سبب الإلغاء *'}><input name="reason" required minLength={3} maxLength={500} /></Field></div>
          <div className="sub">{mode === 'close' ? 'يُغلق الطلب بعد اكتمال تفريغ كل رحلاته.' : 'يُلغى الطلب فقط إذا لم تبدأ أي رحلة؛ الرحلات المنتظرة تُلغى معه.'}</div>
          <div className="actions"><button className={`btn ${mode === 'cancel' ? 'danger' : 'pri'}`} disabled={act.busy}>{mode === 'close' ? 'إغلاق الطلب' : 'إلغاء الطلب'}</button></div>
        </form>)}
      {mode === 'link' && (
        <form className="filter" onSubmit={link}>
          <div className="fg"><Field label="رحلة سابقة لنفس العميل غير مرتبطة بطلب"><select name="tripId" required><option value="">اختر</option>
            {linkable.data?.map(x => <option key={x.id} value={x.id}>{x.no} · {x.statusLabel} · {fmt(x.qtyRequested)} لتر · {x.plate ?? ''} · {dateOnly(x.createdAt)}</option>)}</select></Field></div>
          {linkable.data?.length === 0 && <div className="sub">لا توجد رحلات غير مرتبطة لهذا العميل.</div>}
          <div className="actions"><button className="btn pri" disabled={act.busy}>ربط</button></div>
        </form>)}

      <div className="ds-grid-main hub-top">
        <div className="ds-stack">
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
          <OrderDocsPanel orderId={o.id} me={me} open={o.status !== 'Closed' && o.status !== 'Cancelled'} />
        </div>
        <div className="ds-stack">
          <Card title="تفاصيل الطلب" icon={FileText}>
            <KeyValue min={150} items={[
              { k: 'العميل', v: o.customerName }, { k: 'موقع التسليم', v: o.site },
              { k: 'نوع الطلب', v: o.typeLabel }, { k: 'المنتج', v: o.product },
              { k: 'أمر الشراء', v: <span className="num">{o.customerRef || '—'}</span> },
              { k: 'التسليم', v: <span className="num">{dateOnly(o.requestedFrom)} ← {dateOnly(o.requestedTo)}</span> },
              { k: 'أنشأه', v: <>{h.createdBy ?? '—'} <span className="sub num">{ksa(o.createdAt)}</span></> },
              ...(o.statusReason ? [{ k: 'سبب الحالة', v: o.statusReason }] : []),
              ...(h.money ? [
                { k: 'الأجرة / سعر الوقود (ريال/لتر)', v: <span className="num">{sar(h.money.transportRatePerLiter)}{o.type === 'TransportAndSupply' ? ` / ${sar(h.money.fuelPricePerLiter)}` : ''}</span> },
                { k: 'قيمة الطلب', v: <span className="num">{sar(h.money.orderValue)} ريال</span> },
                { k: 'الإيراد التقديري (المسلّم)', v: <span className="num">{sar(h.money.revenueEstimate)} ريال · {sar(h.money.ratePerLiter)} للتر</span> },
              ] : []),
            ]} />
            {o.notes && <div className="hub-notes"><b>ملاحظات:</b> {o.notes}</div>}
          </Card>
          <div className="hub-links noprint">
            <Link to={`/orders/${o.id}/reconciliation`}><span><Scale size={18} aria-hidden /></span><div><b>مطابقة الشحنة</b><small>من سند التحميل والعداد إلى رصيد الخزان والفاتورة</small></div><ChevronLeft size={16} aria-hidden /></Link>
            {can(me, 'Sites') && <Link to={`/sites/${o.customerId}`}><span><Building size={18} aria-hidden /></span><div><b>تشغيل الموقع</b><small>الخزانات والشحنات القادمة لهذا الموقع</small></div><ChevronLeft size={16} aria-hidden /></Link>}
          </div>
        </div>
      </div>

      <Card title="الشاحنات والرحلات" icon={Truck} flush actions={<span className="ds-count num">{h.trips.length}</span>} className="hub-trips">
        <DataTable columns={tripCols} rows={h.trips} rowKey={x => x.id} empty="لم تُسند شاحنات لهذا الطلب بعد." />
      </Card>

      {h.photos && (
        <Card title={`صور آخر تقرير تعبئة — ${h.photos.reportNo} (الرحلة ${h.photos.tripNo})`} icon={Camera} actions={<Button size="sm" to={`/fill-reports/${h.photos.reportId}`}>فتح التقرير</Button>}>
          <div className="frphotos">{h.photos.items.map(p => <Photo key={p.id} id={p.id} label={p.label} onOpen={(url, label) => setZoom({ url, label })} />)}</div>
        </Card>)}

      <Card title="سجل الطلب" icon={History} flush>
        <DataTable rows={h.history.slice().reverse()} rowKey={(_, i) => String(i)} columns={[
          { key: 'at', header: 'الوقت', render: x => <span className="num">{ksa(x.at)}</span> },
          { key: 'a', header: 'الإجراء', sm: 'lead', render: x => <b>{x.action}</b> },
          { key: 'by', header: 'بواسطة', render: x => x.by ?? '—' },
          { key: 'd', header: 'التفاصيل', wrap: true, render: x => x.detail },
          { key: 'o', header: 'القيمة السابقة', wrap: true, render: x => <span className="num" style={{ fontSize: 12 }}>{x.oldValue ?? ''}</span>, sm: 'hide' },
          { key: 'n', header: 'القيمة الجديدة', wrap: true, render: x => <span className="num" style={{ fontSize: 12 }}>{x.newValue ?? ''}</span>, sm: 'hide' },
        ]} />
      </Card>
      {zoom && <div className="lightbox" role="dialog" aria-label={zoom.label} onClick={() => setZoom(null)}><img src={zoom.url} alt={zoom.label} /><div className="lightbox-cap">{zoom.label} — اضغط للإغلاق</div></div>}
    </>
  )
}
