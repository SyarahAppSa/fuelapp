import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Camera, CircleCheck, Clock, Download, FileImage, FileSpreadsheet, FileText, History, ListFilter, MapPin, RefreshCw, Search, Send, TriangleExclamationPoint, Truck, X, Fuel, Droplets, Paperclip } from 'lucide-react'
import { api, blobUrl, can, download, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { useAction } from '../ui'
import { Alert, Badge, Button, Card, DataTable, EmptyState, Field, KeyValue, PageHeader, SearchInput, Skeleton, StatStrip, StatTile, type Column, type Tone } from '../ds'

// «توثيق التعبئة»: the four mandatory tank photos of every operation (start of filling, after filling, before unloading, after unloading)
// and the loading document, in one record linked to the order and the trip; «مكتمل» once the four have arrived.
// Viewing and downloading photos: Fill reports «View». «طلب إعادة التصوير»: Fill reports «Edit». Excel: Export, as in the other reports.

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
interface ListResp { totals: Totals; total: number; page: number; size: number; items: Row[] }
interface Version { id: string; version: number; current: boolean; capturedAt?: string; uploadedAt: string; lat?: number; lng?: number; locationNote?: string; fromGallery: boolean; lateMinutes?: number; by?: string; retakeNote?: string }
interface Slot { kind: string; stage: string; label: string; loading: boolean; openRetake?: { id: string; note: string; requestedAt: string; by?: string }; versions: Version[] }
interface DetailResp {
  record: Row; report: { customerName: string; deliverySite: string; startedAt: string; submittedAt?: string }; canRequestRetake: boolean; slots: Slot[]
  retakeRequests: { id: string; kind: string; label: string; note: string; requestedAt: string; by?: string; resolvedAt?: string; resolvedAttachmentId?: string }[]
}

const statusTone: Record<DocStatus, Tone> = { Incomplete: 'warn', Complete: 'ok', NeedsReview: 'crit', NotStarted: 'neutral' }
const sourceTone: Record<Source, Tone> = { Aramco: 'info', Station: 'ok', MaysanYard: 'brand' }
const statusOptions: [DocStatus, string][] = [['Incomplete', 'غير مكتمل (صور مطلوبة)'], ['Complete', 'مكتمل'], ['NeedsReview', 'يحتاج مراجعة']]
const sourceOptions: [Source, string][] = [['Aramco', 'أرامكو'], ['Station', 'محطة'], ['MaysanYard', 'حوش ميسان']]
const docFrom = { driver: 'أدخله السائق', loading: 'من سجل التحميل', sourceRef: 'رقم أمر التحميل' }

/** «وصلت بعد ساعتين و5 دقائق»: time between taking the photo and its arrival (sent later from the phone's offline queue). */
function lateText(min?: number) {
  if (min == null) return null
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60
  return 'وصلت بعد ' + [d && `${d} يوم`, h && `${h} ساعة`, m && `${m} دقيقة`].filter(Boolean).join(' و')
}
const where = (p: { lat?: number; lng?: number; locationNote?: string }) => p.lat != null && p.lng != null
  ? <a className="num ld-where" href={`https://maps.google.com/?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer noopener"><MapPin size={13} aria-hidden />{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</a>
  : <span className="diff ld-where"><MapPin size={13} aria-hidden />بدون موقع{p.locationNote ? ` — ${p.locationNote}` : ''}</span>

/** A protected photo loaded with the viewer's own session (the server checks Fill reports «View»). */
function useBlob(id?: string) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!id) { setUrl(null); return }
    let u: string | null = null, live = true
    blobUrl(`/api/attachments/${id}`).then(x => { u = x; if (live) setUrl(x); else URL.revokeObjectURL(x) }).catch(() => setUrl(null))
    return () => { live = false; if (u) URL.revokeObjectURL(u) }
  }, [id])
  return url
}

function Mini({ p, label }: { p?: PhotoInfo; label: string }) {
  const url = useBlob(p?.id)
  return (
    <span className={`ld-mini ${p ? '' : 'none'}`} title={label}>
      {p ? (url ? <img src={url} alt={label} /> : <i>…</i>) : <i>—</i>}
      <small>{label}</small>
    </span>
  )
}

export default function LoadingDocs() {
  const { id } = useParams()
  return id ? <LoadingRecord id={id} /> : <LoadingList />
}

function LoadingList() {
  const { data: me } = useMe()
  const nav = useNavigate()
  const act = useAction()
  const [f, setF] = useState({ q: '', from: '', to: '', source: '', status: '' })
  const [page, setPage] = useState(1)
  const qs = new URLSearchParams(Object.entries({ ...f, page: String(page) }).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['loading-docs', qs], queryFn: () => api<ListResp>(`/api/fill-reports/loading?${qs}`) })
  const t = list.data?.totals
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.size)) : 1

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const g = (k: string) => String(d.get(k) ?? '')
    setF({ q: g('q').trim(), from: g('from'), to: g('to'), source: g('source'), status: g('status') }); setPage(1)
  }
  const pick = (status: string) => { setF({ ...f, status }); setPage(1) }
  const xlsxQs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
  const cols: Column<Row>[] = [
    { key: 'at', header: 'أول صورة', render: r => <span className="num">{ksa(r.firstPhotoAt)}</span> },
    { key: 'ord', header: 'الطلب / الرحلة', sm: 'lead', render: r => <span className="num"><b>{r.orderNo ?? '—'}</b><div className="sub">{r.tripNo}</div></span> },
    { key: 'drv', header: 'السائق / الشاحنة', render: r => <>{r.driverName}<div className="sub num">{r.plate}</div></> },
    { key: 'src', header: 'مصدر التحميل', wrap: true, render: r => <><Badge tone={sourceTone[r.source]}>{r.sourceLabel}</Badge><div className="sub">{r.facility}{r.city && ` — ${r.city}`}</div></> },
    { key: 'ph', header: 'الصور الأربع', render: r => <span className="ld-pair">{r.stages.map(x => <Mini key={x.kind} p={x.photo} label={`${x.order}. ${x.stage}`} />)}</span> },
    { key: 'qty', header: 'الوقود (لتر)', num: true, render: r => <>{r.product}<div className="sub">المطلوب {fmt(r.qtyRequested)}</div><div className="sub">المحمّل <b>{fmt(r.loadedQty)}</b></div></> },
    { key: 'doc', header: 'سند التحميل', render: r => <span className="num">{r.loadingDocNo ?? '—'}{r.loadingDoc && <div className="sub ld-clip"><Paperclip size={12} aria-hidden />صورة السند</div>}</span> },
    { key: 'st', header: 'حالة التوثيق', wrap: true, render: r => <><Badge tone={statusTone[r.status]} dot>{r.statusLabel}</Badge>
      {r.missing.length > 0 && <div className="sub">مطلوبة: {r.missing.join('، ')}</div>}
      {r.reasons.length > 0 && <ul className="ld-reasons">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}</> },
  ]

  return (
    <>
      <PageHeader title="توثيق التعبئة" icon={Camera} subtitle="الصور الأربع الإلزامية لكل عملية وسند التحميل في سجل واحد مرتبط بالطلب والرحلة."
        actions={can(me, 'Export', 'Edit') && <Button icon={FileSpreadsheet} onClick={() => act.run(() => download(`/api/fill-reports/loading?format=xlsx&${xlsxQs}`, 'توثيق-التعبئة.xlsx'), 'نُزّل ملف Excel.')}>تصدير Excel</Button>} />
      {act.banner}
      <StatStrip min={200} label="الإجماليات (اضغط للتصفية)" className="ld-stats">
        <StatTile className="stat" icon={Droplets} label="كل عمليات التعبئة" value={<span data-total="all">{fmt(t?.all)}</span>} active={f.status === ''} onClick={() => pick('')} />
        <StatTile className="stat warn" tone="warn" icon={Clock} label="غير مكتملة (صور ما زالت مطلوبة)" value={<span data-total="awaiting">{fmt(t?.incomplete)}</span>} active={f.status === 'Incomplete'} onClick={() => pick('Incomplete')} />
        <StatTile className="stat crit" tone="crit" icon={TriangleExclamationPoint} label="يحتاج مراجعة" value={<span data-total="review">{fmt(t?.needsReview)}</span>} active={f.status === 'NeedsReview'} onClick={() => pick('NeedsReview')} />
        <StatTile className="stat ok" tone="ok" icon={CircleCheck} label="مكتملة" value={fmt(t?.complete)} active={f.status === 'Complete'} onClick={() => pick('Complete')} />
      </StatStrip>

      <form className="filter ord-filter ld-filter" onSubmit={search} key={JSON.stringify(f)} role="search">
        <label className="ord-q"><span className="sr">بحث: اللوحة، السائق، رقم الطلب أو الرحلة</span><SearchInput name="q" defaultValue={f.q} maxLength={60} placeholder="ابحث باللوحة أو السائق أو رقم الطلب أو الرحلة" /></label>
        <Field label="من تاريخ (أول صورة)"><input name="from" type="date" defaultValue={f.from} /></Field>
        <Field label="إلى تاريخ"><input name="to" type="date" defaultValue={f.to} /></Field>
        <Field label="مصدر التحميل"><select name="source" defaultValue={f.source}><option value="">الكل</option>{sourceOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="حالة التوثيق"><select name="status" defaultValue={f.status}><option value="">الكل</option>{statusOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <div className="ord-go"><Button type="submit" variant="primary" icon={Search}>بحث</Button>
          {Object.values(f).some(Boolean) && <Button variant="quiet" icon={X} onClick={() => { setF({ q: '', from: '', to: '', source: '', status: '' }); setPage(1) }}>مسح</Button>}</div>
      </form>

      <Card flush title="العمليات" icon={ListFilter} actions={<span className="sub"><b className="num">{list.data?.total ?? 0}</b> عملية</span>}>
        <DataTable className="ld-table" columns={cols} rows={list.data?.items} loading={list.isLoading} error={list.error} rowKey={r => r.id}
          onRowClick={r => nav(`/loading-docs/${r.id}`)} rowClass={r => r.status === 'NeedsReview' ? 'flag' : undefined} rowAttrs={r => ({ 'data-id': r.id })}
          empty={<EmptyState icon={Camera} title="لا توجد عمليات تعبئة مطابقة." text="تظهر العملية هنا بمجرد وصول أول صورة تعبئة من تطبيق السائق." />} />
        {pages > 1 && <div className="ld-pager">
          <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</Button><span className="num">{page} / {pages}</span>
          <Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>التالي</Button></div>}
      </Card>
    </>
  )
}

function PhotoCard({ slot, rec, canRetake, onZoom, children, title }: { slot: Slot; rec: Row; canRetake: boolean; onZoom: (url: string, label: string, id: string) => void; children?: ReactNode; title?: string }) {
  const cur = slot.versions[slot.versions.length - 1]
  const url = useBlob(cur?.id)
  const act = useAction()
  const qc = useQueryClient()
  const [asking, setAsking] = useState(false)
  function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const note = String(new FormData(e.currentTarget).get('note') ?? '').trim()
    act.run(async () => { await post(`/api/fill-reports/${rec.id}/retakes`, { kind: slot.kind, note }); setAsking(false); await qc.invalidateQueries({ queryKey: ['loading-doc', rec.id] }); qc.invalidateQueries({ queryKey: ['loading-docs'] }) },
      'أُرسل طلب إعادة التصوير إلى السائق.')
  }
  return (
    <figure className={`ld-photo ${slot.openRetake ? 'retake' : ''} ${cur ? 'has' : 'none'}`} data-kind={slot.kind}>
      <figcaption className="ld-photo-h"><b>{title ?? slot.label}</b>{cur ? (slot.versions.length > 1 ? <Badge tone="info">النسخة {slot.versions.length}</Badge> : <Badge tone="ok" icon={CircleCheck}>وصلت</Badge>) : <Badge tone={slot.kind === 'loading-doc' ? 'neutral' : 'warn'}>{slot.kind === 'loading-doc' ? 'اختياري' : 'مطلوبة'}</Badge>}</figcaption>
      {cur ? (url ? <button className="frp-img" onClick={() => onZoom(url, slot.label, cur.id)} aria-label={`تكبير صورة ${slot.label}`}><img src={url} alt={slot.label} /></button> : <div className="frp-img empty"><Skeleton h={140} /></div>)
        : <div className="frp-img empty missing"><FileImage size={22} aria-hidden />{slot.kind === 'loading-doc' ? 'لم يُرفق (اختياري)' : 'مطلوبة — لم تصل بعد'}</div>}
      {cur && <div className="ld-meta">
        <div><span className="sub">وقت الالتقاط (السعودية)</span> <b className="num">{ksa(cur.capturedAt ?? cur.uploadedAt)}</b></div>
        <div><span className="sub">وصلت إلى النظام</span> <span className="num">{ksa(cur.uploadedAt)}</span>{cur.lateMinutes != null && <Badge tone="warn" className="ld-late">{lateText(cur.lateMinutes)}</Badge>}</div>
        <div>{where(cur)}</div>
        {cur.fromGallery && <Badge tone="crit">وقت الالتقاط أقدم من 48 ساعة عند الرفع أو غير مرسل</Badge>}
        {cur.by && <div className="sub">بواسطة {cur.by}</div>}
      </div>}
      {children}
      {slot.openRetake && <div className="ld-open"><RefreshCw size={14} aria-hidden /> طلب إعادة تصوير مفتوح: {slot.openRetake.note}<div className="sub">{slot.openRetake.by} · {ksa(slot.openRetake.requestedAt)}</div></div>}
      {act.banner}
      {(cur || (canRetake && !slot.openRetake)) && <div className="ld-btns">
        {cur && <Button size="sm" icon={Download} onClick={() => act.run(() => download(`/api/attachments/${cur.id}`, `${rec.tripNo}-${slot.kind}-v${cur.version}.jpg`), 'نُزّلت الصورة.')}>تنزيل</Button>}
        {canRetake && cur && !slot.openRetake && !asking && <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => setAsking(true)}>طلب إعادة التصوير</Button>}
      </div>}
      {asking && <form className="ld-ask" onSubmit={ask}>
        <Field label="ملاحظة للسائق (مطلوبة)"><textarea name="note" required minLength={3} maxLength={500} rows={2} placeholder="مثال: الصورة مظلمة ولا يظهر مستوى الوقود" /></Field>
        <div className="row" style={{ gap: 6 }}><Button type="submit" size="sm" variant="primary" icon={Send} disabled={act.busy}>إرسال الطلب</Button><Button size="sm" variant="quiet" onClick={() => setAsking(false)}>إلغاء</Button></div>
      </form>}
    </figure>
  )
}

function VersionThumb({ v, label, onZoom }: { v: Version; label: string; onZoom: (url: string, label: string, id: string) => void }) {
  const url = useBlob(v.id)
  return url ? <button className="ld-vthumb" onClick={() => onZoom(url, `${label} — النسخة ${v.version}`, v.id)}><img src={url} alt={`${label} النسخة ${v.version}`} /></button> : <span className="ld-vthumb" />
}

function LoadingRecord({ id }: { id: string }) {
  const { data: me } = useMe()
  const q = useQuery({ queryKey: ['loading-doc', id], queryFn: () => api<DetailResp>(`/api/fill-reports/${id}/loading`) })
  const [zoom, setZoom] = useState<{ url: string; label: string; id: string } | null>(null)
  const act = useAction()
  const qc = useQueryClient()
  if (q.error) return <><PageHeader crumbs={[{ label: 'توثيق التعبئة', to: '/loading-docs' }]} title="سجل التوثيق" icon={Camera} /><div className="err" role="alert">{(q.error as Error).message}</div></>
  const d = q.data
  if (!d) return <div className="ds-stack"><Skeleton w={240} h={28} /><Skeleton lines={6} h={18} gap={14} /></div>
  const r = d.record
  const slot = (k: string) => d.slots.find(s => s.kind === k)!
  const onZoom = (url: string, label: string, pid: string) => setZoom({ url, label, id: pid })
  const history = d.slots.filter(s => s.versions.length > 1 || d.retakeRequests.some(x => x.kind === s.kind))
  const got = 4 - r.missing.length

  function askOther(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const form = e.currentTarget
    act.run(async () => { await post(`/api/fill-reports/${id}/retakes`, { kind: f.get('kind'), note: String(f.get('note') ?? '').trim() }); form.reset(); await qc.invalidateQueries({ queryKey: ['loading-doc', id] }) }, 'أُرسل طلب إعادة التصوير إلى السائق.')
  }
  const orderEl = r.orderNo && r.orderId ? (can(me, 'Ops') ? <Link className="num" to={`/orders/${r.orderId}`}>{r.orderNo}</Link> : <span className="num">{r.orderNo}</span>) : '—'

  return (
    <>
      <PageHeader crumbs={[{ label: 'توثيق التعبئة', to: '/loading-docs' }]} icon={Camera} title={<span className="num">{r.orderNo ?? r.tripNo}</span>}
        chips={<Badge tone={statusTone[r.status]} data-status={r.status}>{r.statusLabel}</Badge>}
        subtitle={<>الرحلة <span className="num">{r.tripNo}</span> · {d.report.customerName} — {d.report.deliverySite}</>}
        actions={<Button icon={FileText} to={`/fill-reports/${r.id}`}>تقرير التعبئة الكامل {r.no}</Button>} />

      <div className="ld-sum">
        <Card className="ld-sum-who" title="العملية" icon={Truck} headingLevel={3}>
          <div className="fr-plate"><span className="num">{r.plate}</span>{r.trailerPlate && <small> · مقطورة <span className="num">{r.trailerPlate}</span></small>}</div>
          <KeyValue min={140} items={[
            { k: 'طلب العميل', v: orderEl }, { k: 'الرحلة', v: <span className="num">{r.tripNo}</span> },
            { k: 'السائق', v: r.driverName }, { k: 'العميل والموقع', v: <>{d.report.customerName} — {d.report.deliverySite}</> },
          ]} />
        </Card>
        <StatStrip min={180} className="ld-sum-tiles">
          <StatTile compact icon={Fuel} label="مصدر التحميل" value={r.sourceLabel} sub={<>{r.facility}{r.city && ` — ${r.city}`}</>} />
          <StatTile compact icon={Droplets} label={`${r.product} · المطلوب / المحمّل فعليًا`} value={`${fmt(r.qtyRequested)} / ${fmt(r.loadedQty)}`} unit="لتر" />
          <StatTile compact icon={FileText} label={r.loadingDocLabel} value={r.loadingDocNo ?? '—'} sub={r.loadingDocNoFrom && docFrom[r.loadingDocNoFrom]} />
          <StatTile compact icon={Camera} tone={got === 4 ? 'ok' : 'warn'} label="الصور الإلزامية" value={`${got} من 4`} sub={got === 4 ? 'اكتملت' : 'ما زالت مطلوبة من السائق'} />
        </StatStrip>
      </div>

      {(r.reasons.length > 0 || r.missing.length > 0) && <div className="ds-stack fr-notes">
        {r.reasons.length > 0 && <Alert tone="crit"><b>أسباب المراجعة:</b><ul className="ld-reasons">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul></Alert>}
        {r.missing.length > 0 && <Alert tone="warn">وصلت {got} من 4 صور. ما زالت مطلوبة من السائق: <b>{r.missing.join('، ')}</b>.</Alert>}
      </div>}

      <Card title={`صور التوثيق الإلزامية (${got} من 4)`} icon={Camera} flush className="ld-card">
        <div className="ld-photos ld-four">
          {r.stages.map(x => <PhotoCard key={x.kind} slot={slot(x.kind)} title={`${x.order}. ${x.stage}`} rec={r} canRetake={d.canRequestRetake} onZoom={onZoom} />)}
        </div>
      </Card>

      <div className="ld-under">
        <Card title="سند التحميل" icon={FileImage} flush className="ld-card">
          <div className="ld-photos ld-one">
            <PhotoCard slot={slot('loading-doc')} rec={r} canRetake={d.canRequestRetake} onZoom={onZoom}>
              <div className="sub" style={{ marginTop: 4 }}>{r.loadingDocLabel}: <b className="num">{r.loadingDocNo ?? '—'}</b></div>
            </PhotoCard>
          </div>
          <div className="sub ld-foot">التاريخ والوقت والموقع مطبوعة أيضًا على كل صورة من تطبيق السائق لحظة الالتقاط (الكاميرا فقط، لا يُسمح بالمعرض).</div>
        </Card>
        {d.canRequestRetake && (
          <Card title="طلب إعادة تصوير صورة أخرى من التقرير" icon={RefreshCw}>
            {act.banner}
            <form onSubmit={askOther}>
              <div className="ds-form-grid">
                <Field label="الصورة"><select name="kind" required>{d.slots.filter(s => !s.openRetake).map(s => <option key={s.kind} value={s.kind}>{s.label}</option>)}</select></Field>
                <Field label="ملاحظة للسائق (مطلوبة)"><input name="note" required minLength={3} maxLength={500} /></Field>
              </div>
              <div className="tr-actions"><Button type="submit" icon={RefreshCw} disabled={act.busy}>طلب إعادة التصوير</Button></div>
            </form>
          </Card>)}
      </div>

      {history.length > 0 && (
        <Card title="سجل نسخ الصور (من الأقدم إلى الأحدث)" icon={History} flush className="ld-card">
          <DataTable rows={history.flatMap(s => s.versions.map(v => ({ s, v })))} rowKey={x => x.v.id} rowAttrs={x => ({ 'data-version': `${x.s.kind}-${x.v.version}` })} columns={[
            { key: 'l', header: 'الصورة', sm: 'lead', render: x => <b>{x.s.label}</b> },
            { key: 'v', header: 'النسخة', render: x => <span className="num">{x.v.version}{x.v.current && <Badge tone="ok" className="ld-cur">الحالية</Badge>}</span> },
            { key: 't', header: 'معاينة', render: x => <VersionThumb v={x.v} label={x.s.label} onZoom={onZoom} /> },
            { key: 'by', header: 'التقطها', render: x => x.v.by ?? '—' },
            { key: 'c', header: 'وقت الالتقاط', render: x => <span className="num">{ksa(x.v.capturedAt)}</span> },
            { key: 'u', header: 'وصلت', render: x => <><span className="num">{ksa(x.v.uploadedAt)}</span>{x.v.lateMinutes != null && <div className="sub">{lateText(x.v.lateMinutes)}</div>}</> },
            { key: 'w', header: 'الموقع', sm: 'hide', render: x => where(x.v) },
            { key: 'n', header: 'بطلب', wrap: true, render: x => x.v.retakeNote ?? '' },
          ]} />
        </Card>)}

      {d.retakeRequests.length > 0 && (
        <Card title="طلبات إعادة التصوير" icon={RefreshCw} flush className="ld-card">
          <DataTable rows={d.retakeRequests} rowKey={x => x.id} columns={[
            { key: 'l', header: 'الصورة', sm: 'lead', render: x => <b>{x.label}</b> },
            { key: 'n', header: 'الملاحظة', wrap: true, render: x => x.note },
            { key: 'by', header: 'طلبها', render: x => x.by ?? '—' },
            { key: 'at', header: 'الوقت', render: x => <span className="num">{ksa(x.requestedAt)}</span> },
            { key: 'st', header: 'الحالة', render: x => x.resolvedAt ? <Badge tone="ok">أُعيد التصوير {ksa(x.resolvedAt)}</Badge> : <Badge tone="crit">مفتوح — بانتظار السائق</Badge> },
          ]} />
        </Card>)}

      {zoom && (
        <div className="lightbox" role="dialog" aria-label={zoom.label} onClick={() => setZoom(null)}>
          <img src={zoom.url} alt={zoom.label} />
          <div className="lightbox-cap">{zoom.label} — اضغط للإغلاق{' '}
            <button className="btn" onClick={e => { e.stopPropagation(); download(`/api/attachments/${zoom.id}`, `${r.tripNo}-${zoom.id.slice(0, 8)}.jpg`) }}><Download size={15} aria-hidden />تنزيل</button></div>
        </div>)}
    </>
  )
}
