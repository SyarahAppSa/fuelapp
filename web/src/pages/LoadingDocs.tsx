import { useState, type FormEvent, type ReactNode } from "react"
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { Camera, CircleCheck, CloudUpload, Download, ExternalLink, FileImage, FileText, History, MapPin, MapPinOff, RefreshCw, Send, TriangleExclamationPoint, Truck, UserRound } from 'lucide-react'
import { api, can, download, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { TripLink, useAction, useBlobs } from '../ui'
import {
  ActionMenu, Alert, AsidePanel, Badge, Button, CellText, Collapsible, DataTable, DateCell, DateFilter, DetailLayout, Drawer, EmptyState, FactList, Field, ListCard, Meta, Modal,
  PageHeader, Pager, PersonCell, PhotoGallery, PhotoProgress, PhotoTile, PhotoTool, QtyChain, SearchInput, Skeleton, StatusCell, StatusTabs, Toolbar, shortDate, fullDate, useDebounced, useLightbox, useToast, DocExport, ExportButton, type XField, type XSheet,
  type Column, type LightboxItem, type Tone, DayChart, Donut, InsightBand, InsightCard, RankBars, daysText,
} from '../ds'

// «توثيق التعبئة»: the four mandatory tank photos of every operation (start of filling, after filling, before unloading, after unloading)
// and the loading document, in one record linked to the order and the trip; «مكتمل» once the four have arrived.
// Viewing and downloading photos: Fill reports «View». «طلب إعادة التصوير»: Fill reports «Edit». Excel: Export, as in the other reports.
// The list is one block (status tabs with counts + one toolbar + table); a row opens a preview drawer with the photos, the record opens from there.

type DocStatus = 'Incomplete' | 'Complete' | 'NeedsReview' | 'NotStarted'
type Source = 'Aramco' | 'Station' | 'MaysanYard'
interface PhotoInfo { id: string; capturedAt?: string; uploadedAt: string; lat?: number; lng?: number; locationNote?: string; fromGallery: boolean; lateMinutes?: number; versions: number }
interface Row {
  id: string; no: string; tripId: string; tripNo: string; orderId?: string; orderNo?: string; driverName: string; plate: string; trailerPlate?: string
  source: Source; sourceLabel: string; facility: string; city?: string; product: string; qtyRequested: number; loadedQty?: number
  loadingDocNo?: string; loadingDocNoFrom?: 'driver' | 'loading' | 'sourceRef'; loadingDocLabel: string
  preFill?: PhotoInfo; postFill?: PhotoInfo; loadingDoc?: PhotoInfo; firstPhotoAt: string; status: DocStatus; statusLabel: string; reasons: string[]; openRetakes: number; reportStatus: string
  stages: { order: number; kind: string; stage: string; photo?: PhotoInfo }[]; missing: string[]
}
interface Totals { all: number; incomplete: number; needsReview: number; complete: number }
interface Insights { missingPhotos: number; noGps: number; issues: { id: string; label: string; value: number }[]; days: { from: string; to: string; points: { key: string; value: number }[] } }
interface ListResp { totals: Totals; total: number; page: number; size: number; items: Row[]; insights?: Insights }
interface Version { id: string; version: number; current: boolean; capturedAt?: string; uploadedAt: string; lat?: number; lng?: number; locationNote?: string; fromGallery: boolean; lateMinutes?: number; by?: string; retakeNote?: string }
interface Slot { kind: string; stage: string; label: string; loading: boolean; openRetake?: { id: string; note: string; requestedAt: string; by?: string }; versions: Version[] }
interface DetailResp {
  record: Row; report: { customerName: string; deliverySite: string; startedAt: string; submittedAt?: string }; canRequestRetake: boolean; slots: Slot[]
  retakeRequests: { id: string; kind: string; label: string; note: string; requestedAt: string; by?: string; resolvedAt?: string; resolvedAttachmentId?: string }[]
}

const LD_FIELDS: XField[] = [
  { path: 'record.no', label: 'رقم التقرير' }, { path: 'record.statusLabel', label: 'حالة التوثيق' }, { path: 'record.orderNo', label: 'الطلب' }, { path: 'record.tripNo', label: 'الرحلة' },
  { path: 'report.customerName', label: 'العميل' }, { path: 'report.deliverySite', label: 'موقع التسليم' }, { path: 'record.driverName', label: 'السائق' }, { path: 'record.plate', label: 'الشاحنة' },
  { path: 'record.sourceLabel', label: 'مصدر التحميل' }, { path: 'record.facility', label: 'المنشأة' }, { path: 'record.city', label: 'المدينة' }, { path: 'record.product', label: 'المنتج' },
  { path: 'record.qtyRequested', label: 'المطلوب (لتر)', type: 'number' }, { path: 'record.loadedQty', label: 'المحمّل (لتر)', type: 'number' },
  { path: 'record.loadingDocNo', label: 'سند التحميل' }, { path: 'record.firstPhotoAt', label: 'أول صورة', type: 'datetime' }, { path: 'record.reasons', label: 'الأسباب' }, { path: 'record.missing', label: 'الناقص' },
]
const LD_SHEETS: XSheet[] = [
  { name: 'الصور', rows: 'slots', columns: [{ path: 'label', label: 'الصورة' }, { path: 'stage', label: 'المرحلة' }, { path: 'versions.length', label: 'النسخ', type: 'int' },
    { path: 'versions.0.capturedAt', label: 'وقت الالتقاط', type: 'datetime' }, { path: 'versions.0.uploadedAt', label: 'وقت الرفع', type: 'datetime' },
    { path: 'versions.0.lat', label: 'خط العرض', type: 'number' }, { path: 'versions.0.lng', label: 'خط الطول', type: 'number' }, { path: 'versions.0.by', label: 'بواسطة' }, { path: 'openRetake.note', label: 'طلب إعادة تصوير' }] },
  { name: 'طلبات إعادة التصوير', rows: 'retakeRequests', columns: [{ path: 'label', label: 'الصورة' }, { path: 'note', label: 'السبب' }, { path: 'requestedAt', label: 'الطلب', type: 'datetime' },
    { path: 'by', label: 'بواسطة' }, { path: 'resolvedAt', label: 'الحل', type: 'datetime' }] },
]
const statusTone: Record<DocStatus, Tone> = { Incomplete: 'warn', Complete: 'ok', NeedsReview: 'crit', NotStarted: 'neutral' }
const sourceOptions: [Source, string][] = [['Aramco', 'أرامكو'], ['Station', 'محطة'], ['MaysanYard', 'حوش ميسان']]
const docFrom = { driver: 'أدخله السائق', loading: 'من سجل التحميل', sourceRef: 'رقم أمر التحميل' }

/** «وصلت بعد ساعتين و5 دقائق»: time between taking the photo and its arrival (sent later from the phone's offline queue). */
function lateText(min?: number) {
  if (min == null) return null
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60
  return 'وصلت بعد ' + [d && `${d} يوم`, h && `${h} ساعة`, m && `${m} دقيقة`].filter(Boolean).join(' و')
}
/** GPS of a photo: a map link, or «بدون موقع» with the phone's note. */
const where = (p: { lat?: number; lng?: number; locationNote?: string }, short = false) => p.lat != null && p.lng != null
  ? <a className="ds-meta num ld-where" href={`https://maps.google.com/?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer noopener" title="فتح الموقع على الخريطة"><MapPin size={13} aria-hidden />{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</a>
  : <Meta icon={MapPinOff} tone="crit" title={p.locationNote}>بدون موقع{p.locationNote && !short ? ` — ${p.locationNote}` : ''}</Meta>
const reasonsOf = (r: Row) => [...(r.missing.length ? [`مطلوبة: ${r.missing.join('، ')}`] : []), ...r.reasons]

export default function LoadingDocs() {
  const { id } = useParams()
  return id ? <LoadingRecord id={id} /> : <LoadingList />
}

function LoadingList() {
  const act = useAction()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [source, setSource] = useState('')
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<Row | null>(null)
  const dq = useDebounced(q.trim(), 300)
  const f = { q: dq, from: range.from, to: range.to, source, status }
  const qs = new URLSearchParams(Object.entries({ ...f, page: String(page), insights: 'true' }).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['loading-docs', qs], queryFn: () => api<ListResp>(`/api/fill-reports/loading?${qs}`), placeholderData: p => p })
  const t = list.data?.totals
  const ins = list.data?.insights
  const pick = (k: string) => { setStatus(status === k ? '' : k); setPage(1) }
  const xlsxQs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1) }

  const cols: Column<Row>[] = [
    { key: 'ord', header: 'الطلب / الرحلة', sm: 'lead', render: r => <CellText main={r.orderNo ?? <TripLink id={r.tripId} no={r.tripNo} />} sub={r.orderNo ? <TripLink id={r.tripId} no={r.tripNo} /> : 'بدون طلب عميل'} mainNum subNum={!!r.orderNo} strong /> },
    { key: 'at', header: 'أول صورة', render: r => <DateCell iso={r.firstPhotoAt} /> },
    { key: 'drv', header: 'السائق / الشاحنة', render: r => <PersonCell name={r.driverName} sub={r.plate} /> },
    { key: 'src', header: 'مصدر التحميل', sm: 'hide', render: r => <CellText main={r.sourceLabel} sub={`${r.facility}${r.city ? ` — ${r.city}` : ''}`} /> },
    { key: 'qty', header: 'المحمّل (لتر)', num: true, render: r => <CellText main={<b>{fmt(r.loadedQty)}</b>} sub={<>{r.product} · المطلوب <span className="num">{fmt(r.qtyRequested)}</span></>} mainNum /> },
    { key: 'doc', header: 'سند التحميل', sm: 'hide', render: r => <CellText main={r.loadingDocNo ?? '—'} mainNum sub={r.loadingDoc ? 'صورة السند مرفقة' : undefined} /> },
    { key: 'ph', header: 'الصور', render: r => <PhotoProgress slots={r.stages.map(x => ({ key: x.kind, label: x.stage, done: !!x.photo }))} /> },
    { key: 'st', header: 'حالة التوثيق', sm: 'full', render: r => <StatusCell chip={<Badge tone={statusTone[r.status]} dot>{r.statusLabel}</Badge>} reasons={reasonsOf(r)} tone={r.status === 'NeedsReview' ? 'crit' : 'muted'} /> },
  ]

  return (
    <>
      <PageHeader title="توثيق التعبئة" icon={Camera} subtitle="الصور الأربع الإلزامية وسند التحميل لكل عملية، مرتبطة بالطلب والرحلة."
        />
      {act.banner}
      <InsightBand id="loading-docs" loading={list.isLoading} error={list.error} scope={range.from || range.to ? `${range.from || '…'} — ${range.to || '…'}` : dq || source ? 'بالتصفية الحالية' : 'كل العمليات'} kpis={[
        { key: 'done', label: 'مكتملة', icon: CircleCheck, value: t?.complete, tone: 'ok', sub: t && t.all ? <><b className="num">{Math.round(t.complete / t.all * 100)}%</b> من العمليات</> : '—', active: status === 'Complete', onClick: () => pick('Complete') },
        { key: 'review', label: 'تحتاج مراجعة', icon: TriangleExclamationPoint, value: t?.needsReview, tone: 'crit', sub: 'سبب مذكور في السجل', active: status === 'NeedsReview', onClick: () => pick('NeedsReview') },
        { key: 'waiting', label: 'بانتظار صور', icon: Camera, value: t?.incomplete, tone: 'warn', sub: 'صور ما زالت مطلوبة من السائق', active: status === 'Incomplete', onClick: () => pick('Incomplete') },
        { key: 'gps', label: 'بلا موقع GPS', icon: MapPinOff, value: ins?.noGps, tone: 'warn', sub: 'صورة واحدة على الأقل' },
      ]} cards={ins && t && <>
        <InsightCard title="حالة التوثيق" meta="اضغط للتصفية"><Donut unit="عملية" sel={status || undefined} onPick={pick} empty="لا عمليات في هذه التصفية."
          data={[{ key: 'Complete', label: 'مكتملة', value: t.complete, color: 'ok' }, { key: 'Incomplete', label: 'غير مكتملة', value: t.incomplete, color: 'warn' }, { key: 'NeedsReview', label: 'يحتاج مراجعة', value: t.needsReview, color: 'crit' }]} /></InsightCard>
        <InsightCard title="المشكلات حسب السبب" meta="عدد العمليات"><RankBars tone="warn" points={ins.issues.map(x => ({ key: x.id, label: x.label, value: x.value }))} unit="عملية" fmtValue={v => String(v)} empty="لا مشكلات توثيق في هذه التصفية." /></InsightCard>
        <InsightCard title="العمليات يوميًا" meta={daysText(ins.days)}><DayChart points={ins.days.points} unit="عملية" names={['عمليات بدأ توثيقها']}
          sel={range.from && range.from === range.to ? range.from : undefined} onPick={d => reset(setRange)(range.from === d && range.to === d ? { from: '', to: '' } : { from: d, to: d })} /></InsightCard>
      </>} />
      <ListCard className="ld-list"
        tabs={<StatusTabs label="حالة التوثيق (اضغط للتصفية)" value={status} onChange={reset(setStatus)} items={[
          { key: '', label: 'الكل', count: <span data-total="all">{fmt(t?.all)}</span>, className: 'stat' },
          { key: 'NeedsReview', label: 'يحتاج مراجعة', count: <span data-total="review">{fmt(t?.needsReview)}</span>, tone: t?.needsReview ? 'crit' : undefined, className: 'stat crit' },
          { key: 'Incomplete', label: 'غير مكتملة', count: <span data-total="awaiting">{fmt(t?.incomplete)}</span>, tone: t?.incomplete ? 'warn' : undefined, className: 'stat warn', title: 'صور ما زالت مطلوبة من السائق' },
          { key: 'Complete', label: 'مكتملة', count: fmt(t?.complete), className: 'stat ok' },
        ]} />}
        toolbar={<Toolbar className="ld-filter" onSubmit={() => setPage(1)} end={<><ExportButton title="توثيق التعبئة" href={`/api/fill-reports/loading?format=xlsx&${xlsxQs}`} />
          <span className="sub"><b className="num">{fmt(list.data?.total ?? 0)}</b> عملية</span></>}>
          <SearchInput name="q" value={q} onChange={e => { setQ(e.target.value); setPage(1) }} maxLength={60} placeholder="ابحث باللوحة أو السائق أو رقم الطلب أو الرحلة" aria-label="بحث: اللوحة، السائق، رقم الطلب أو الرحلة" />
          <DateFilter from={range.from} to={range.to} onChange={reset(setRange)} />
          <select name="source" aria-label="مصدر التحميل" value={source} data-empty={source ? undefined : ''} onChange={e => reset(setSource)(e.target.value)}>
            <option value="">كل المصادر</option>{sourceOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Toolbar>}
        footer={list.data && list.data.total > 0 && <Pager page={page} size={list.data.size} total={list.data.total} onPage={setPage} unit="عملية" />}>
        <DataTable className="ld-table" columns={cols} rows={list.data?.items} loading={list.isLoading} error={list.error} rowKey={r => r.id}
          onRowClick={r => setPreview(r)} rowClass={r => r.status === 'NeedsReview' ? 'flag' : r.status === 'Incomplete' ? 'warnrow' : undefined} rowAttrs={r => ({ 'data-id': r.id })}
          empty={<EmptyState icon={Camera} title="لا توجد عمليات تعبئة مطابقة." text="تظهر العملية هنا بمجرد وصول أول صورة تعبئة من تطبيق السائق." />} />
      </ListCard>
      {preview && <Preview r={preview} onClose={() => setPreview(null)} />}
    </>
  )
}

/** Row preview: the four photos large enough to judge, the reasons and the key facts; the full record one click away. */
function Preview({ r, onClose }: { r: Row; onClose: () => void }) {
  const urls = useBlobs(r.stages.map(x => x.photo?.id))
  const shots = r.stages.filter(x => x.photo)
  const lb = useLightbox(shots.map(x => ({ src: urls[x.photo!.id] ?? '', label: `${x.order}. ${x.stage}` })))
  return (
    <Drawer open onClose={onClose} width={620} className="ld-preview" title={<span className="num">{r.orderNo ?? r.tripNo}</span>}
      footer={<><Button variant="primary" icon={ExternalLink} to={`/loading-docs/${r.id}`}>فتح سجل التوثيق</Button><Button icon={FileText} to={`/fill-reports/${r.id}`}>تقرير التعبئة {r.no}</Button></>}>
      <div className="ld-pv-h">
        <Badge tone={statusTone[r.status]} dot>{r.statusLabel}</Badge>
        <PhotoProgress slots={r.stages.map(x => ({ key: x.kind, label: x.stage, done: !!x.photo }))} />
        <span className="sub">الرحلة <TripLink id={r.tripId} no={r.tripNo} /> · {r.driverName} · <span className="num">{r.plate}</span></span>
      </div>
      {reasonsOf(r).length > 0 && <Alert tone={r.status === 'NeedsReview' ? 'crit' : 'warn'}><ul className="ld-reasons">{reasonsOf(r).map((x, i) => <li key={i}>{x}</li>)}</ul></Alert>}
      <PhotoGallery min={240}>
        {r.stages.map(x => {
          const i = shots.indexOf(x)
          return <PhotoTile key={x.kind} label={`${x.order}. ${x.stage}`} missing={!x.photo} missingText="لم تصل بعد" src={x.photo ? urls[x.photo.id] : undefined} onOpen={() => lb.open(i)}
            meta={x.photo && <><Meta icon={Camera} title={fullDate(x.photo.capturedAt ?? x.photo.uploadedAt)}>{shortDate(x.photo.capturedAt ?? x.photo.uploadedAt)}</Meta>{x.photo.lat == null && <Meta icon={MapPinOff} tone="crit">بدون موقع</Meta>}{x.photo.lateMinutes != null && <Meta icon={CloudUpload} tone="warn">{lateText(x.photo.lateMinutes)}</Meta>}</>} />
        })}
      </PhotoGallery>
      <FactList items={[
        { k: 'مصدر التحميل', v: <>{r.sourceLabel} — {r.facility}{r.city && ` — ${r.city}`}</> },
        { k: 'المطلوب / المحمّل', v: <span className="num">{fmt(r.qtyRequested)} / {fmt(r.loadedQty)} لتر</span> },
        { k: r.loadingDocLabel, v: <span className="num">{r.loadingDocNo ?? '—'}</span> },
        { k: 'أول صورة', v: <span className="num">{ksa(r.firstPhotoAt)}</span> },
      ]} />
      {lb.el}
    </Drawer>
  )
}

/** One photo slot of the record: the current version, its capture facts in one compact row, download and «طلب إعادة التصوير» (a small dialog). */
function PhotoCard({ slot, rec, src, canRetake, onOpen, title, extra }: { slot: Slot; rec: Row; src?: string; canRetake: boolean; onOpen: () => void; title?: string; extra?: ReactNode }) {
  const cur = slot.versions[slot.versions.length - 1]
  const qc = useQueryClient()
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const optional = slot.kind === 'loading-doc'
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const note = String(new FormData(e.currentTarget).get('note') ?? '').trim()
    setBusy(true); setErr(null)
    try {
      await post(`/api/fill-reports/${rec.id}/retakes`, { kind: slot.kind, note })
      setAsking(false); toast({ tone: 'ok', text: 'أُرسل طلب إعادة التصوير إلى السائق.' })
      await qc.invalidateQueries({ queryKey: ['loading-doc', rec.id] }); qc.invalidateQueries({ queryKey: ['loading-docs'] })
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const at = cur ? cur.capturedAt ?? cur.uploadedAt : undefined
  return (
    <PhotoTile data-kind={slot.kind} className={`ld-photo ${slot.openRetake ? 'retake attn' : ''} ${cur?.fromGallery || (cur && cur.lat == null) ? 'crit' : ''}`.trim()}
      label={title ?? slot.label} src={src} onOpen={onOpen} missing={!cur} missingText={optional ? 'لم يُرفق (اختياري)' : 'مطلوبة — لم تصل بعد'}
      badge={cur ? (slot.versions.length > 1 ? <Badge tone="info">النسخة {slot.versions.length}</Badge> : null) : <Badge tone={optional ? 'neutral' : 'warn'}>{optional ? 'اختياري' : 'مطلوبة'}</Badge>}
      meta={cur && <>
        <Meta icon={Camera} title={fullDate(at)}><span className="sr">وقت الالتقاط (السعودية)</span><span className="num">{shortDate(at)}</span></Meta>
        {where(cur, true)}
        {cur.lateMinutes != null ? <Meta icon={CloudUpload} tone="warn" title={`وصلت إلى النظام ${ksa(cur.uploadedAt)}`}>{lateText(cur.lateMinutes)}</Meta>
          : <Meta icon={CloudUpload} title={`وصلت إلى النظام ${ksa(cur.uploadedAt)}`}>وصلت فورًا</Meta>}
        {cur.by && <Meta icon={UserRound}>{cur.by}</Meta>}
        {cur.fromGallery && <Meta icon={TriangleExclamationPoint} tone="crit" title="وقت الالتقاط أقدم من 48 ساعة عند الرفع أو غير مرسل">وقت الالتقاط غير موثوق</Meta>}
      </>}
      tools={cur && <>
        <PhotoTool icon={Download} label="تنزيل" onClick={() => download(`/api/attachments/${cur.id}`, `${rec.tripNo}-${slot.kind}-v${cur.version}.jpg`).catch(x => toast({ tone: 'crit', text: (x as Error).message }))} />
        {canRetake && !slot.openRetake && <PhotoTool icon={RefreshCw} label="طلب إعادة التصوير" onClick={() => setAsking(true)} />}
      </>}>
      {extra}
      {slot.openRetake && <div className="ld-open"><RefreshCw size={13} aria-hidden /><div><b>طلب إعادة تصوير مفتوح:</b> {slot.openRetake.note}<div className="sub">{slot.openRetake.by} · <span className="num">{ksa(slot.openRetake.requestedAt)}</span></div></div></div>}
      <Modal open={asking} onClose={() => setAsking(false)} title={`طلب إعادة تصوير: ${slot.label}`} width={440}>
        <form className="ld-ask" onSubmit={ask}>
          <Field label="ملاحظة للسائق (مطلوبة)" hint="يصل إشعار للسائق وتُفتح هذه الخانة وحدها للتصوير من جديد."><textarea name="note" required minLength={3} maxLength={500} rows={3} placeholder="مثال: الصورة مظلمة ولا يظهر مستوى الوقود" /></Field>
          {err && <div className="err" role="alert">{err}</div>}
          <div className="row" style={{ gap: 8 }}><Button type="submit" variant="primary" icon={Send} loading={busy}>إرسال الطلب</Button><Button variant="quiet" onClick={() => setAsking(false)}>إلغاء</Button></div>
        </form>
      </Modal>
    </PhotoTile>
  )
}

function VersionThumb({ src, label, onOpen }: { src?: string; label: string; onOpen: () => void }) {
  return src ? <button className="ld-vthumb" onClick={onOpen} aria-label={`تكبير ${label}`}><img src={src} alt={label} /></button> : <span className="ld-vthumb" />
}

function LoadingRecord({ id }: { id: string }) {
  const { data: me } = useMe()
  const q = useQuery({ queryKey: ['loading-doc', id], queryFn: () => api<DetailResp>(`/api/fill-reports/${id}/loading`) })
  const act = useAction()
  const qc = useQueryClient()
  const [askOther, setAskOther] = useState(false)
  const d = q.data
  const allVersions = d ? d.slots.flatMap(s => s.versions.map(v => ({ s, v }))) : []
  const urls = useBlobs(allVersions.map(x => x.v.id))
  // lightbox: current photos first (in slot order), then older versions
  const cur = d ? d.slots.map(s => ({ s, v: s.versions[s.versions.length - 1] })).filter(x => x.v) : []
  const old = allVersions.filter(x => !x.v.current && x.s.versions[x.s.versions.length - 1] !== x.v)
  const lbList = [...cur, ...old]
  const items: LightboxItem[] = lbList.map(x => ({ src: urls[x.v.id] ?? '', label: x.v === x.s.versions[x.s.versions.length - 1] ? x.s.label : `${x.s.label} — النسخة ${x.v.version}`,
    onDownload: () => { download(`/api/attachments/${x.v.id}`, `${d?.record.tripNo}-${x.v.id.slice(0, 8)}.jpg`) } }))
  const lb = useLightbox(items)
  const openV = (vid: string) => lb.open(Math.max(0, lbList.findIndex(x => x.v.id === vid)))

  if (q.error) return <><PageHeader crumbs={[{ label: 'توثيق التعبئة', to: '/loading-docs' }]} title="سجل التوثيق" icon={Camera} /><div className="err" role="alert">{(q.error as Error).message}</div></>
  if (!d) return <div className="ds-stack"><Skeleton w={240} h={28} /><Skeleton lines={6} h={18} gap={14} /></div>
  const r = d.record
  const slot = (k: string) => d.slots.find(s => s.kind === k)!
  const history = d.slots.filter(s => s.versions.length > 1 || d.retakeRequests.some(x => x.kind === s.kind))
  const got = 4 - r.missing.length
  const openRetakes = d.retakeRequests.filter(x => !x.resolvedAt).length

  function sendOther(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    act.run(async () => { await post(`/api/fill-reports/${id}/retakes`, { kind: f.get('kind'), note: String(f.get('note') ?? '').trim() }); setAskOther(false); await qc.invalidateQueries({ queryKey: ['loading-doc', id] }) }, 'أُرسل طلب إعادة التصوير إلى السائق.')
  }
  const orderEl = r.orderNo && r.orderId ? (can(me, 'Ops') ? <Link className="num" to={`/orders/${r.orderId}`}>{r.orderNo}</Link> : <span className="num">{r.orderNo}</span>) : '—'
  const loadingDocSlot = slot('loading-doc')

  const aside = <>
    <AsidePanel title="حالة التوثيق" className="ld-a-status">
      <div className="ld-a-st"><Badge tone={statusTone[r.status]} dot>{r.statusLabel}</Badge><PhotoProgress slots={r.stages.map(x => ({ key: x.kind, label: x.stage, done: !!x.photo }))} /></div>
      <div className="sub">{got === 4 ? 'وصلت الصور الأربع الإلزامية.' : <>وصلت <b className="num">{got}</b> من 4 — ما زالت مطلوبة من السائق: <b>{r.missing.join('، ')}</b></>}</div>
      {openRetakes > 0 && <Badge tone="warn" icon={RefreshCw}>{openRetakes} طلب إعادة تصوير مفتوح</Badge>}
    </AsidePanel>
    <AsidePanel title="العملية">
      <div className="fr-plate"><Truck size={16} aria-hidden /> <span className="num">{r.plate}</span>{r.trailerPlate && <small> · مقطورة <span className="num">{r.trailerPlate}</span></small>}</div>
      <FactList items={[
        { k: 'طلب العميل', v: orderEl }, { k: 'الرحلة', v: <TripLink id={r.tripId} no={r.tripNo} /> },
        { k: 'السائق', v: r.driverName }, { k: 'العميل', v: <>{d.report.customerName}<span className="sub">{d.report.deliverySite}</span></> },
        { k: 'مصدر التحميل', v: <>{r.sourceLabel}<span className="sub">{r.facility}{r.city && ` — ${r.city}`}</span></> },
        { k: r.loadingDocLabel, v: <><span className="num">{r.loadingDocNo ?? '—'}</span>{r.loadingDocNoFrom && <span className="sub">{docFrom[r.loadingDocNoFrom]}</span>}</> },
      ]} />
    </AsidePanel>
    <AsidePanel title={`الكمية · ${r.product}`}>
      <QtyChain steps={[{ label: 'المطلوب', value: fmt(r.qtyRequested) }, { label: 'المحمّل فعليًا', value: fmt(r.loadedQty), tone: r.loadedQty != null ? 'ok' : undefined }]} />
    </AsidePanel>
  </>

  const main = <>
    {r.reasons.length > 0 && <Alert tone="crit"><b>أسباب المراجعة</b><ul className="ld-reasons">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul></Alert>}
    <section className="ds-card ld-card">
      <div className="ds-card-h"><div className="ds-card-t"><Camera size={18} aria-hidden /><h2>الصور الإلزامية</h2><span className={`ds-count num${got === 4 ? '' : ' crit'}`}>{got}/4</span></div>
        <span className="sub">التاريخ والوقت والموقع مطبوعة على كل صورة لحظة الالتقاط (الكاميرا فقط).</span></div>
      <PhotoGallery className="ld-photos ld-four" min={170}>
        {r.stages.map(x => { const s = slot(x.kind); const v = s.versions[s.versions.length - 1]
          return <PhotoCard key={x.kind} slot={s} title={`${x.order}. ${x.stage}`} rec={r} canRetake={d.canRequestRetake} src={v ? urls[v.id] : undefined} onOpen={() => v && openV(v.id)} /> })}
      </PhotoGallery>
    </section>
    <section className="ds-card ld-card ld-doc">
      <div className="ds-card-h"><div className="ds-card-t"><FileImage size={18} aria-hidden /><h2>سند التحميل</h2></div></div>
      <div className="ld-doc-b">
        <div className="ld-photos ld-one">
          <PhotoCard slot={loadingDocSlot} rec={r} canRetake={d.canRequestRetake} src={loadingDocSlot.versions.length ? urls[loadingDocSlot.versions[loadingDocSlot.versions.length - 1].id] : undefined}
            onOpen={() => { const v = loadingDocSlot.versions[loadingDocSlot.versions.length - 1]; if (v) openV(v.id) }} />
        </div>
        <FactList items={[
          { k: r.loadingDocLabel, v: <span className="num">{r.loadingDocNo ?? '—'}</span> },
          r.loadingDocNoFrom && { k: 'مصدر الرقم', v: docFrom[r.loadingDocNoFrom] },
          { k: 'المحمّل فعليًا', v: <span className="num">{fmt(r.loadedQty)} لتر</span> },
          { k: 'صورة السند', v: loadingDocSlot.versions.length ? 'مرفقة' : 'لم تُرفق (اختيارية)' },
        ]} />
      </div>
    </section>
    {d.retakeRequests.length > 0 && (
      <Collapsible title="طلبات إعادة التصوير" icon={RefreshCw} count={d.retakeRequests.length} open={openRetakes > 0}>
        <DataTable rows={d.retakeRequests} rowKey={x => x.id} columns={[
          { key: 'l', header: 'الصورة', sm: 'lead', render: x => <b>{x.label}</b> },
          { key: 'n', header: 'الملاحظة', wrap: true, render: x => x.note },
          { key: 'by', header: 'طلبها', render: x => x.by ?? '—' },
          { key: 'at', header: 'الوقت', render: x => <DateCell iso={x.requestedAt} /> },
          { key: 'st', header: 'الحالة', render: x => x.resolvedAt ? <Badge tone="ok" dot>أُعيد التصوير <span className="num">{shortDate(x.resolvedAt)}</span></Badge> : <Badge tone="warn" dot>بانتظار السائق</Badge> },
        ]} />
      </Collapsible>)}
    {history.length > 0 && (
      <Collapsible title="سجل نسخ الصور" icon={History} count={history.reduce((a, s) => a + s.versions.length, 0)}>
        <DataTable rows={history.flatMap(s => s.versions.map(v => ({ s, v })))} rowKey={x => x.v.id} rowAttrs={x => ({ 'data-version': `${x.s.kind}-${x.v.version}` })} columns={[
          { key: 't', header: 'معاينة', render: x => <VersionThumb src={urls[x.v.id]} label={`${x.s.label} النسخة ${x.v.version}`} onOpen={() => openV(x.v.id)} /> },
          { key: 'l', header: 'الصورة', sm: 'lead', render: x => <CellText main={x.s.label} sub={<>النسخة <span className="num">{x.v.version}</span>{x.v.current && ' · الحالية'}</>} strong /> },
          { key: 'by', header: 'التقطها', render: x => x.v.by ?? '—' },
          { key: 'c', header: 'الالتقاط', render: x => <DateCell iso={x.v.capturedAt} /> },
          { key: 'u', header: 'وصلت', render: x => <CellText main={<DateCell iso={x.v.uploadedAt} />} sub={lateText(x.v.lateMinutes) ?? undefined} /> },
          { key: 'w', header: 'الموقع', sm: 'hide', render: x => where(x.v) },
          { key: 'n', header: 'بطلب', wrap: true, render: x => x.v.retakeNote ?? '' },
        ]} />
      </Collapsible>)}
  </>

  return (
    <>
      <PageHeader crumbs={[{ label: 'توثيق التعبئة', to: '/loading-docs' }]} icon={Camera} title={<span className="num">{r.orderNo ?? r.tripNo}</span>}
        chips={<Badge tone={statusTone[r.status]} dot data-status={r.status}>{r.statusLabel}</Badge>}
        subtitle={<>الرحلة <TripLink id={r.tripId} no={r.tripNo} /> · {r.driverName} · {d.report.customerName} — {d.report.deliverySite}</>}
        actions={<>
          <Button icon={FileText} to={`/fill-reports/${r.id}`}>تقرير التعبئة الكامل {r.no}</Button>
          <ActionMenu items={[{ label: 'طلب إعادة تصوير صورة…', icon: RefreshCw, onClick: () => { act.clear(); setAskOther(true) }, hidden: !d.canRequestRetake }]} />
          <DocExport title="توثيق تعبئة" no={r.orderNo ?? r.tripNo} path={`/api/fill-reports/${r.id}/loading`} data={d} date={r.firstPhotoAt} fields={LD_FIELDS} sheets={LD_SHEETS} />
        </>} />
      {act.banner}
      <DetailLayout className="ld-detail" main={main} aside={aside} />
      <Modal open={askOther} onClose={() => setAskOther(false)} title="طلب إعادة تصوير صورة من التقرير" width={460}>
        <form className="ld-ask" onSubmit={sendOther}>
          <Field label="الصورة"><select name="kind" required>{d.slots.filter(s => !s.openRetake).map(s => <option key={s.kind} value={s.kind}>{s.label}</option>)}</select></Field>
          <Field label="ملاحظة للسائق (مطلوبة)"><textarea name="note" required minLength={3} maxLength={500} rows={3} /></Field>
          <div className="row" style={{ gap: 8 }}><Button type="submit" variant="primary" icon={RefreshCw} loading={act.busy}>طلب إعادة التصوير</Button><Button variant="quiet" onClick={() => setAskOther(false)}>إلغاء</Button></div>
        </form>
      </Modal>
      {lb.el}
    </>
  )
}
