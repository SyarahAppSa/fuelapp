import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, Camera, CircleCheck, FileCheck, Images, History, MapPin, MapPinOff, Pencil, Truck, TriangleExclamationPoint, Undo2 } from 'lucide-react'
import { api, can, fmt, ksa, post, signed } from '../api'
import { useMe } from '../App'
import { TripLink, useAction, useBlobs } from '../ui'
import { DEF, TERMS } from '../glossary'
import {
  ActionMenu, Alert, AsidePanel, Badge, Button, CellText, Collapsible, DataTable, DateCell, DateFilter, DetailLayout, EmptyState, FactList, Field, Hint, ListCard, Meta, Modal,
  PageHeader, Pager, PersonCell, PhotoGallery, PhotoProgress, PhotoTile, QtyChain, QtyFlow, SearchInput, Skeleton, StageTimeline, StatusChip, StatusTabs, Toolbar, fullDate, shortDate,
  useDebounced, useLightbox, type Column, DayChart, Donut, InsightBand, InsightCard, RankBars, daysText, type Slice,
  DocExport, ExportButton, xcols, filterText, type XField, type XSheet,
} from '../ds'

type Status = 'Draft' | 'Submitted' | 'NeedsReview' | 'Returned' | 'Approved'
interface Row { id: string; no: string; tripId?: string; tripNo: string; plate: string; driverName: string; customerName: string; deliverySite: string; status: Status; startedAt: string; submittedAt?: string; qtyRequested: number; loadedQty?: number; deliveredQty?: number; difference?: number; flagged: boolean; stagesDone: number }
interface Photo { kind: string; stage: string; label: string; id?: string; capturedAt?: string; uploadedAt: string; lat?: number; lng?: number; locationNote?: string; fromGallery: boolean; retakes: number }
interface Detail {
  id: string; no: string; tripId?: string; tripNo: string; orderId?: string; orderNo?: string; customerRef?: string; status: Status; startedAt: string; submittedAt?: string; plate: string; trailerPlate?: string; customerName: string; deliverySite: string; loadingSite: string; product: string
  driver: { name: string; nationalId?: string; phone?: string; masked: boolean }
  stages: { preFill: { done: boolean; at?: string }; postFill: { done: boolean; at?: string; loadedQty?: number; loadedFromTrip: boolean }; arrival: { done: boolean; at?: string; meterBefore?: number; secretMeterSerial?: string }; postUnload: { done: boolean; at?: string; meterAfter?: number; outcome: 'Full' | 'Partial' | 'Failed'; outcomeReason?: string; tankState?: string } }
  quantities: { requested: number; loaded?: number; delivered?: number; difference?: number; allowed: number }
  photos: Photo[]; missing: string[]; reviewReasons?: string; reviewNote?: string; reviewedAt?: string; reviewedBy?: string
  /** The trip this report drives (its stages record the trip's loading, arrival and delivery). */
  trip?: { status: string; statusLabel: string; loaded?: number; delivered?: number; receipt?: number; receiptNo?: string; loadingDocNo?: string; approvedAt?: string }
  history: { at: string; action: string; detail?: string; oldValue?: string; newValue?: string; by?: string }[]
}

const statusLabel: Record<Status, string> = { Draft: 'قيد التوثيق', Submitted: 'مُرسل', NeedsReview: 'بحاجة إلى مراجعة', Returned: 'أُعيد للسائق', Approved: 'معتمد' }
const outcomeLabel = { Full: 'تفريغ كامل', Partial: 'تفريغ جزئي', Failed: 'تعذّر التفريغ' }
const stageNames: [keyof Detail['stages'], string][] = [['preFill', 'قبل التعبئة'], ['postFill', 'بعد التعبئة'], ['arrival', 'الوصول إلى العميل'], ['postUnload', 'بعد التفريغ']]
const stageKey = { preFill: 'pre-fill', postFill: 'post-fill', arrival: 'arrival', postUnload: 'post-unload' } as const
const FILL_FIELDS: XField[] = [
  { path: 'no', label: 'رقم التقرير' }, { path: 'status', label: 'الحالة', map: statusLabel }, { path: 'tripNo', label: 'الرحلة' }, { path: 'orderNo', label: 'الطلب' },
  { path: 'customerRef', label: 'أمر الشراء لدى العميل' }, { path: 'customerName', label: 'العميل' }, { path: 'deliverySite', label: 'موقع التسليم' }, { path: 'loadingSite', label: 'موقع التحميل' },
  { path: 'product', label: 'المنتج' }, { path: 'driver.name', label: 'السائق' }, { path: 'plate', label: 'اللوحة' }, { path: 'trailerPlate', label: 'المقطورة' },
  { path: 'startedAt', label: 'البدء', type: 'datetime' }, { path: 'submittedAt', label: 'الإرسال', type: 'datetime' },
  { path: 'quantities.requested', label: 'المطلوب (لتر)', type: 'number' }, { path: 'quantities.loaded', label: 'المحمّل (لتر)', type: 'number' },
  { path: 'quantities.delivered', label: 'المسلّم (لتر)', type: 'number' }, { path: 'quantities.difference', label: 'الفرق (لتر)', type: 'number' }, { path: 'quantities.allowed', label: 'السماحية (لتر)', type: 'number' },
  { path: 'stages.arrival.meterBefore', label: 'العداد قبل التفريغ', type: 'number' }, { path: 'stages.postUnload.meterAfter', label: 'العداد بعد التفريغ', type: 'number' },
  { path: 'stages.postUnload.outcome', label: 'نتيجة التفريغ', map: outcomeLabel }, { path: 'stages.postUnload.outcomeReason', label: 'سبب النتيجة' },
  { path: 'trip.receiptNo', label: 'سند الاستلام' }, { path: 'trip.loadingDocNo', label: 'سند التحميل' }, { path: 'missing', label: 'الناقص' },
  { path: 'reviewReasons', label: 'أسباب المراجعة' }, { path: 'reviewNote', label: 'ملاحظة المراجع' }, { path: 'reviewedBy', label: 'راجعه' }, { path: 'reviewedAt', label: 'وقت المراجعة', type: 'datetime' },
]
const FILL_SHEETS: XSheet[] = [
  { name: 'الصور', rows: 'photos', columns: [{ path: 'label', label: 'الصورة' }, { path: 'stage', label: 'المرحلة' }, { path: 'capturedAt', label: 'وقت الالتقاط', type: 'datetime' },
    { path: 'uploadedAt', label: 'وقت الرفع', type: 'datetime' }, { path: 'lat', label: 'خط العرض', type: 'number' }, { path: 'lng', label: 'خط الطول', type: 'number' },
    { path: 'fromGallery', label: 'من المعرض', type: 'bool' }, { path: 'retakes', label: 'إعادة التصوير', type: 'int' }] },
  { name: 'السجل', rows: 'history', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'action', label: 'الإجراء' }, { path: 'by', label: 'بواسطة' }, { path: 'detail', label: 'التفاصيل' },
    { path: 'oldValue', label: 'القيمة الأصلية' }, { path: 'newValue', label: 'القيمة الجديدة' }] },
]
const tabOrder: (Status | '')[] = ['', 'NeedsReview', 'Submitted', 'Returned', 'Draft', 'Approved']

interface FillInsights {
  total: number; byStatus: Record<string, number>; missingPhotos: number; noGps: number; gallery: number; flagged: number
  issues: { id: string; label: string; value: number }[]; days: { from: string; to: string; points: { key: string; value: number }[] }
}
const FILL_COLOR: Record<Status, Slice['color']> = { NeedsReview: 'crit', Submitted: 'warn', Returned: 'b2', Draft: 'b3', Approved: 'ok' }

export default function FillReports() {
  const { data: me } = useMe()
  const { id: openId } = useParams()
  const nav = useNavigate()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [page, setPage] = useState(1)
  const dq = useDebounced(q.trim(), 300)
  const qs = new URLSearchParams(Object.entries({ q: dq, status, from: range.from, to: range.to, page: String(page) }).filter(([k, v]) => v && !(k === 'page' && v === '1'))).toString()
  const list = useQuery({ queryKey: ['fill-reports', qs], queryFn: () => api<{ total: number; items: Row[] }>(`/api/fill-reports?${qs}`), enabled: !openId, placeholderData: p => p })
  // the summary band: the same search and period, every status
  const bqs = new URLSearchParams(Object.entries({ q: dq, from: range.from, to: range.to, insights: 'true' }).filter(([, v]) => v)).toString()
  const band = useQuery({ queryKey: ['fill-reports', 'insights', bqs], queryFn: () => api<{ insights: FillInsights }>(`/api/fill-reports?${bqs}`), enabled: !openId, placeholderData: p => p })

  if (openId) return <ReportView id={openId} canEdit={can(me, 'FillReports', 'Edit')} canApproveTrip={can(me, 'Approve', 'Edit')} onBack={() => nav('/fill-reports')} />
  const cols: Column<Row>[] = [
    { key: 'no', header: 'رقم التقرير', sm: 'lead', render: r => <CellText main={r.no} sub={<TripLink id={r.tripId} no={r.tripNo} />} mainNum strong />, x: [{ path: 'no' }, { path: 'tripNo', label: 'الرحلة' }] },
    { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.submittedAt ?? r.startedAt} />, x: [{ path: 'startedAt', label: 'البدء', type: 'datetime' }, { path: 'submittedAt', label: 'الإرسال', type: 'datetime' }] },
    { key: 'who', header: 'السائق / اللوحة', render: r => <PersonCell name={r.driverName} sub={r.plate} />, x: [{ path: 'driverName', label: 'السائق' }, { path: 'plate', label: 'اللوحة' }] },
    { key: 'cust', header: 'العميل', render: r => <CellText main={r.customerName} sub={r.deliverySite} />, x: [{ path: 'customerName' }, { path: 'deliverySite', label: 'موقع التسليم' }] },
    { key: 'q', header: <>{TERMS.loaded} ← {TERMS.delivered} <Hint text={DEF.loadedVsDelivered} /></>, smLabel: 'الكميات', title: DEF.loadedVsDelivered,
      className: r => r.flagged ? 'diff' : undefined, render: r => <QtyFlow loaded={r.loadedQty} delivered={r.deliveredQty} diff={r.difference} flagged={r.flagged} fmt={fmt} />,
      x: [{ path: 'qtyRequested', label: 'المطلوب (لتر)', type: 'number', sum: true }, { path: 'loadedQty', label: `${TERMS.loaded} (لتر)`, type: 'number', sum: true },
        { path: 'deliveredQty', label: `${TERMS.delivered} (لتر)`, type: 'number', sum: true }, { path: 'difference', label: 'الفرق (لتر)', type: 'number', sum: true }, { path: 'flagged', label: 'خارج السماحية', type: 'bool' }] },
    { key: 'stages', header: 'المراحل', render: r => <PhotoProgress label="المراحل" slots={stageNames.map(([k, l], i) => ({ key: k, label: l, done: i < r.stagesDone }))} />,
      x: { path: 'stagesDone', label: 'المراحل المنجزة (من 4)', type: 'int' } },
    { key: 'st', header: 'الحالة', sm: 'full', render: r => <StatusChip kind="fill" value={r.status} label={statusLabel[r.status]} />, x: { path: 'status', map: statusLabel } },
  ]
  const total = list.data?.total ?? 0
  const ins = band.data?.insights
  const pick = (k: string) => { setStatus(status === k ? '' : k); setPage(1) }
  return (
    <>
      <PageHeader title="تقارير التعبئة" icon={FileCheck} subtitle="تقارير السائقين بمراحلها الأربع وصورها. افتح التقرير لمراجعته واعتماده أو إعادته للسائق." />
      <InsightBand id="fill-reports" loading={band.isLoading} error={band.error} scope={range.from || range.to ? `${range.from || '…'} — ${range.to || '…'}` : dq ? 'بالبحث الحالي' : 'كل التقارير'} kpis={[
        { key: 'review', label: 'تحتاج مراجعة', icon: TriangleExclamationPoint, value: ins?.byStatus.NeedsReview, tone: 'crit', sub: 'فرق أو مشكلة في التوثيق', active: status === 'NeedsReview', onClick: () => pick('NeedsReview') },
        { key: 'sent', label: 'بانتظار المراجعة', icon: FileCheck, value: ins?.byStatus.Submitted, tone: 'warn', sub: 'أرسلها السائق', active: status === 'Submitted', onClick: () => pick('Submitted') },
        { key: 'ok', label: 'معتمدة', icon: CircleCheck, value: ins?.byStatus.Approved, sub: ins && ins.total ? <><b className="num">{Math.round(ins.byStatus.Approved / ins.total * 100)}%</b> من التقارير</> : '—', active: status === 'Approved', onClick: () => pick('Approved') },
        { key: 'photos', label: 'صور ناقصة', icon: Images, value: ins?.missingPhotos, tone: 'warn', sub: 'في تقارير مُرسلة' },
        { key: 'gps', label: 'بلا موقع GPS', icon: MapPinOff, value: ins?.noGps, tone: 'warn', sub: 'صورة واحدة على الأقل' },
      ]} cards={ins && <>
        <InsightCard title="التقارير حسب الحالة" meta="اضغط للتصفية"><Donut unit="تقرير" sel={status || undefined} onPick={pick} empty="لا تقارير في هذه التصفية."
          data={tabOrder.filter(Boolean).map(k => ({ key: k, label: statusLabel[k as Status], value: ins.byStatus[k] ?? 0, color: FILL_COLOR[k as Status] }))} /></InsightCard>
        <InsightCard title="المشكلات حسب السبب" meta="عدد التقارير"><RankBars tone="warn" points={ins.issues.map(x => ({ key: x.id, label: x.label, value: x.value }))} unit="تقرير" fmtValue={v => String(v)}
          empty="لا مشكلات توثيق في هذه التصفية." /></InsightCard>
        <InsightCard title="التقارير يوميًا" meta={daysText(ins.days)}><DayChart points={ins.days.points} unit="تقرير" names={['تقارير بدأت']}
          sel={range.from && range.from === range.to ? range.from : undefined} onPick={d => { setRange(range.from === d && range.to === d ? { from: '', to: '' } : { from: d, to: d }); setPage(1) }} /></InsightCard>
      </>} />
      <ListCard className="fr-list"
        tabs={<StatusTabs label="حالة التقرير" value={status} onChange={k => { setStatus(k); setPage(1) }}
          items={tabOrder.map(k => ({ key: k, label: k ? statusLabel[k] : 'الكل', count: k === status && list.data ? fmt(total) : ins ? fmt(k ? ins.byStatus[k] : ins.total) : undefined, tone: k === 'NeedsReview' ? 'crit' : undefined }))} />}
        toolbar={<Toolbar onSubmit={() => setPage(1)} end={<><ExportButton title="تقارير التعبئة" path={`/api/fill-reports?${qs}`} columns={xcols(cols)}
            filters={filterText([['الحالة', statusLabel[status as Status]], ['بحث', dq], ['من', range.from], ['إلى', range.to]])} />
          <span className="sub"><b className="num">{fmt(total)}</b> تقرير</span></>}>
          <SearchInput name="q" value={q} onChange={e => { setQ(e.target.value); setPage(1) }} maxLength={60} placeholder="ابحث برقم التقرير أو اللوحة أو السائق أو العميل" aria-label="بحث: رقم التقرير، اللوحة، السائق، العميل" />
          <DateFilter from={range.from} to={range.to} onChange={r => { setRange(r); setPage(1) }} />
        </Toolbar>}
        footer={total > 0 && <Pager page={page} size={30} total={total} onPage={setPage} unit="تقرير" />}>
        <DataTable columns={cols} rows={list.data?.items} loading={list.isLoading} error={list.error} rowKey={r => r.id} onRowClick={r => nav(`/fill-reports/${r.id}`)}
          rowClass={r => r.flagged || r.status === 'NeedsReview' ? 'flag' : undefined} rowAttrs={r => ({ 'data-id': r.id })}
          empty={<EmptyState icon={FileCheck} title="لا توجد تقارير مطابقة." />} />
      </ListCard>
    </>
  )
}

function ReportView({ id, canEdit, canApproveTrip, onBack }: { id: string; canEdit: boolean; canApproveTrip: boolean; onBack: () => void }) {
  const { data: me } = useMe()
  const act = useAction()
  const q = useQuery({ queryKey: ['fill-report', id], queryFn: () => api<Detail>(`/api/fill-reports/${id}`) })
  const [editing, setEditing] = useState(false)
  const r = q.data
  const shots = (r?.photos ?? []).filter(p => p.id)
  const urls = useBlobs(shots.map(p => p.id))
  const lb = useLightbox(shots.map(p => ({ src: urls[p.id!] ?? '', label: p.label })))
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  if (!r) return <div className="ds-stack"><Skeleton w={240} h={28} /><Skeleton lines={6} h={18} gap={14} /></div>
  const reviewable = r.status === 'Submitted' || r.status === 'NeedsReview'
  const qd = r.quantities
  const over = qd.difference != null && Math.abs(qd.difference) > qd.allowed

  function decide(e: FormEvent<HTMLFormElement>, kind: 'approve' | 'return') {
    e.preventDefault()
    const note = String(new FormData(e.currentTarget).get('note') ?? '')
    act.run(() => post(`/api/fill-reports/${id}/${kind}`, { note }), kind === 'approve' ? 'اعتُمدت العملية: التقرير والرحلة.' : 'أُعيد التقرير للسائق مع ملاحظتك؛ الرحلة تحت المراجعة حتى يعيد إرساله.')
  }
  function edit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = { field: f.get('field'), value: f.get('value'), reason: f.get('reason') }
    act.run(async () => { await api(`/api/fill-reports/${id}/fields`, { method: 'PUT', body: JSON.stringify(body) }); setEditing(false) }, 'حُفظ التعديل في سجل التعديلات.')
  }
  const photosOf = (stage: string) => r.photos.filter(p => p.stage === stage)
  const orderLink = r.orderNo && r.orderId ? (can(me, 'Ops') ? <Link to={`/orders/${r.orderId}`} className="num">{r.orderNo}</Link> : <span className="num">{r.orderNo}</span>) : null
  const pu = r.stages.postUnload

  const stageFacts = (k: keyof Detail['stages']) => {
    if (k === 'postFill') return <div className="ds-inline-facts"><div><span>الكمية المحمّلة</span><b className="num">{fmt(r.stages.postFill.loadedQty)} لتر</b><small>{r.stages.postFill.loadedFromTrip ? 'من سجل التحميل' : 'أدخلها السائق'}</small></div></div>
    if (k === 'arrival') return <div className="ds-inline-facts"><div><span>قراءة العداد قبل التفريغ</span><b className="num">{fmt(r.stages.arrival.meterBefore)}</b></div><div><span>العداد</span><b className="num">{r.stages.arrival.secretMeterSerial ?? '—'}</b></div></div>
    if (k === 'postUnload') return <div className="ds-inline-facts">
      <div><span>قراءة العداد بعد التفريغ</span><b className="num">{fmt(pu.meterAfter)}</b></div>
      <div><span>الكمية المسلّمة (بعد − قبل)</span><b className={`num ${over ? 'bad diff' : ''}`}>{fmt(qd.delivered)} لتر</b></div>
      <div><span>النتيجة</span><b>{outcomeLabel[pu.outcome]}</b>{pu.outcomeReason && <small>{pu.outcomeReason}</small>}</div>
      <div><span>حالة الصهريج</span><b>{pu.tankState ?? '—'}</b></div></div>
    return <div className="ds-inline-facts"><div><span>التعبئة من</span><b>{r.loadingSite}</b><small>صورة الصهريج قبل بدء التعبئة</small></div></div>
  }

  const aside = <>
    <AsidePanel as="section" className="hero fr-sum" aria-label="ملخص التقرير" title="العملية">
      <div className="fr-plate"><Truck size={16} aria-hidden /> <span className="num">{r.plate}</span>{r.trailerPlate && <small> · مقطورة <span className="num">{r.trailerPlate}</span></small>}</div>
      <FactList items={[
        orderLink && { k: 'طلب العميل', v: <>{orderLink}{r.customerRef && <span className="sub num">أمر الشراء {r.customerRef}</span>}</> },
        { k: 'الرحلة', v: <><TripLink id={r.tripId} no={r.tripNo} />{r.trip && <span className="sub">{r.trip.statusLabel}</span>}</> },
        { k: 'العميل', v: <>{r.customerName}<span className="sub">{r.deliverySite}</span></> },
        { k: 'التعبئة من', v: r.loadingSite },
        { k: 'المنتج', v: r.product },
        { k: 'السائق', v: <>{r.driver.name}<span className="sub num">الهوية {r.driver.nationalId ?? '—'} · الجوال {r.driver.phone ?? '—'}</span>{r.driver.masked && <span className="sub">مخفية جزئيًا حسب صلاحيتك</span>}</> },
      ]} />
    </AsidePanel>
    <AsidePanel title="الكميات (لتر)">
      <QtyChain unit="" steps={[
        { label: 'المطلوب', value: fmt(qd.requested) },
        { label: TERMS.loaded, value: fmt(qd.loaded) },
        { label: TERMS.delivered, value: fmt(qd.delivered), sub: r.trip?.receipt != null ? <>السند <span className="num">{fmt(r.trip.receipt)}</span></> : undefined },
        { label: <>{TERMS.loadedVsDelivered} <Hint text={DEF.loadedVsDelivered} /></>, value: signed(qd.difference), sub: <>المسموح ±<span className="num">{fmt(qd.allowed)}</span></>, tone: qd.difference == null ? undefined : over ? 'crit' : 'ok' },
      ]} />
      {r.trip && <div className="sub fr-trip-n">مراحل هذا التقرير تسجّل تحميل الرحلة ووصولها وتسليمها{r.trip.receiptNo ? <> · سند الاستلام <span className="num">{r.trip.receiptNo}</span></> : null}.</div>}
    </AsidePanel>
    {canEdit && reviewable && (
      <AsidePanel title="القرار" className="fr-decision">
        <form className="fr-box ok" onSubmit={e => decide(e, 'approve')}>
          <Field label={r.status === 'NeedsReview' ? 'قرار المراجعة (مطلوب)' : 'ملاحظة (اختياري)'}><input name="note" maxLength={1000} required={r.status === 'NeedsReview'} /></Field>
          <button className="btn ok" disabled={act.busy}><CircleCheck size={17} aria-hidden />اعتماد العملية</button>
          <div className="sub">{canApproveTrip
            ? `يعتمد التقرير والرحلة ${r.tripNo} معًا${r.trip && r.trip.status !== 'AwaitingApproval' && r.trip.status !== 'UnderReview' ? ` (الرحلة «${r.trip.statusLabel}» الآن فلا تُعتمد معه)` : r.trip?.status === 'UnderReview' ? ' (الرحلة تحت المراجعة: القرار مطلوب)' : ''}.`
            : 'يعتمد التقرير فقط؛ اعتماد الرحلة يحتاج صلاحية «الاعتماد».'}</div>
        </form>
        <form className="fr-box" onSubmit={e => decide(e, 'return')}>
          <Field label="المطلوب من السائق تحديدًا"><input name="note" required maxLength={1000} placeholder="مثال: صورة العداد بعد التفريغ غير واضحة" /></Field>
          <Button type="submit" icon={Undo2} disabled={act.busy}>إعادة للسائق</Button>
        </form>
      </AsidePanel>)}
  </>

  const main = <>
    {act.banner}
    {(r.reviewReasons || over || r.reviewNote || r.missing.length > 0) && <div className="ds-stack fr-notes">
      {(r.reviewReasons || over) && <Alert tone="crit"><b>أسباب المراجعة:</b> {r.reviewReasons ?? 'الفرق يتجاوز المسموح'}</Alert>}
      {r.missing.length > 0 && <Alert tone="warn"><b>ناقص:</b> {r.missing.join('، ')}</Alert>}
      {r.reviewNote && <Alert tone="info"><b>ملاحظة المراجعة:</b> {r.reviewNote} {r.reviewedBy && <span className="sub">— {r.reviewedBy} <span className="num">{ksa(r.reviewedAt)}</span></span>}</Alert>}
    </div>}
    <section className="ds-card fr-stages">
      <div className="ds-card-h"><div className="ds-card-t"><Camera size={18} aria-hidden /><h2>مراحل التوثيق</h2>
        <span className="ds-count num">{stageNames.filter(([k]) => r.stages[k].done).length}/4</span></div>
        <span className="sub">اضغط أي صورة لتكبيرها، والأسهم للتنقل بين الصور.</span></div>
      <div className="ds-card-b">
        <StageTimeline label="مراحل التقرير" items={stageNames.map(([k, name], i) => {
          const st = r.stages[k]
          return {
            key: k, title: `${i + 1}. ${name}`, done: st.done, at: st.done ? <span title={fullDate(st.at)}>{shortDate(st.at)}</span> : 'لم يُوثّق', attrs: { 'data-stage': stageKey[k] },
            children: <div className="fr-stage-b">
              <PhotoGallery className="fr-ph" min={164} fixed={Math.max(1, photosOf(stageKey[k]).length)}>{photosOf(stageKey[k]).map(p => {
                const at = p.capturedAt ?? p.uploadedAt
                return <PhotoTile key={p.kind} className="frp" label={p.label} missing={!p.id} src={p.id ? urls[p.id] : undefined} onOpen={() => lb.open(shots.indexOf(p))}
                  badge={p.retakes > 0 ? <Badge tone="info">أُعيدت {p.retakes}</Badge> : undefined}
                  meta={p.id && <>
                    <Meta icon={Camera} title={fullDate(at)}><span className="num">{shortDate(at)}</span></Meta>
                    {p.lat != null ? <a className="ds-meta num" href={`https://maps.google.com/?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer noopener" title="فتح الموقع على الخريطة"><MapPin size={13} aria-hidden />{p.lat.toFixed(4)}, {p.lng?.toFixed(4)}</a>
                      : <Meta icon={MapPinOff} tone="crit" title={p.locationNote}>بدون موقع</Meta>}
                    {p.fromGallery && <Meta icon={TriangleExclamationPoint} tone="crit" title="وقت الالتقاط قديم أو غير مرسل">وقت غير موثوق</Meta>}
                  </>} />
              })}</PhotoGallery>
              {stageFacts(k)}
            </div>,
          }
        })} />
      </div>
    </section>
    <Collapsible title="سجل التقرير والتعديلات" icon={History} count={r.history.length} className="fr-history">
      <DataTable rows={r.history} rowKey={(_, i) => String(i)} empty="لا يوجد سجل." columns={[
        { key: 'at', header: 'الوقت', render: h => <DateCell iso={h.at} /> },
        { key: 'a', header: 'الإجراء', sm: 'lead', render: h => <b>{h.action}</b> },
        { key: 'by', header: 'بواسطة', render: h => h.by ?? '—' },
        { key: 'd', header: 'التفاصيل', wrap: true, render: h => h.detail },
        { key: 'o', header: 'القيمة الأصلية', sm: 'hide', render: h => <span className="num">{h.oldValue ?? ''}</span> },
        { key: 'n', header: 'القيمة الجديدة', sm: 'hide', render: h => <span className="num">{h.newValue ?? ''}</span> },
      ]} />
    </Collapsible>
  </>

  return (
    <>
      <PageHeader crumbs={[{ label: 'تقارير التعبئة', to: '/fill-reports' }]} icon={FileCheck} title={<span className="num">{r.no}</span>}
        chips={<StatusChip kind="fill" value={r.status} label={statusLabel[r.status]} />}
        subtitle={<>{r.customerName} — {r.deliverySite} · الرحلة <TripLink id={r.tripId} no={r.tripNo} />{r.submittedAt && <> · أُرسل <span className="num" title={fullDate(r.submittedAt)}>{shortDate(r.submittedAt)}</span></>}</>}
        actions={<>
          <Button icon={Camera} to={`/loading-docs/${r.id}`}>توثيق التعبئة</Button>
          <ActionMenu items={[
            { label: 'تعديل حقل في التقرير…', icon: Pencil, onClick: () => { act.clear(); setEditing(true) }, hidden: !(canEdit && reviewable) },
            { label: 'عرض كل الصور', icon: Images, onClick: () => lb.open(0), hidden: shots.length === 0 },
            { label: 'العودة إلى القائمة', icon: ArrowRight, onClick: onBack },
          ]} />
          <DocExport title="تقرير تعبئة" no={r.no} path={`/api/fill-reports/${r.id}`} data={r} date={r.submittedAt ?? r.startedAt} fields={FILL_FIELDS} sheets={FILL_SHEETS} />
        </>} />
      <DetailLayout className="fr-detail" main={main} aside={aside} />
      <Modal open={editing} onClose={() => setEditing(false)} title="تعديل حقل في التقرير" width={480}>
        <form className="ld-ask" onSubmit={edit}>
          <div className="sub">يُسجَّل التعديل وسببه في سجل التعديلات مع القيمة الأصلية.</div>
          <Field label="الحقل"><select name="field" required><option value="meterBefore">قراءة العداد قبل التفريغ</option><option value="meterAfter">قراءة العداد بعد التفريغ</option>
            <option value="loadedQty">الكمية المحمّلة</option><option value="secretMeterSerial">الرقم التسلسلي للعداد</option><option value="tankState">حالة الصهريج</option></select></Field>
          <Field label="القيمة الجديدة"><input name="value" required maxLength={60} /></Field>
          <Field label="سبب التعديل"><input name="reason" required minLength={3} maxLength={500} /></Field>
          {act.banner}
          <div className="row" style={{ gap: 8 }}><Button type="submit" variant="primary" loading={act.busy}>حفظ التعديل</Button><Button variant="quiet" onClick={() => setEditing(false)}>إلغاء</Button></div>
        </form>
      </Modal>
      {lb.el}
    </>
  )
}
