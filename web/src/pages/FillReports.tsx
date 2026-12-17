import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, Camera, CircleCheck, FileCheck, History, ListFilter, MapPin, Pencil, Search, Undo2 } from 'lucide-react'
import { api, blobUrl, can, fmt, ksa, post, signed } from '../api'
import { useMe } from '../App'
import { useAction } from '../ui'
import { DEF, TERMS } from '../glossary'
import { Alert, Badge, Button, Card, DataTable, Field, Hint, KeyValue, PageHeader, SearchInput, Skeleton, StatusChip, type Column } from '../ds'

type Status = 'Draft' | 'Submitted' | 'NeedsReview' | 'Returned' | 'Approved'
interface Row { id: string; no: string; tripNo: string; plate: string; driverName: string; customerName: string; deliverySite: string; status: Status; startedAt: string; submittedAt?: string; qtyRequested: number; loadedQty?: number; deliveredQty?: number; difference?: number; flagged: boolean; stagesDone: number }
interface Photo { kind: string; stage: string; label: string; id?: string; capturedAt?: string; uploadedAt: string; lat?: number; lng?: number; locationNote?: string; fromGallery: boolean; retakes: number }
interface Detail {
  id: string; no: string; tripNo: string; orderId?: string; orderNo?: string; customerRef?: string; status: Status; startedAt: string; submittedAt?: string; plate: string; trailerPlate?: string; customerName: string; deliverySite: string; loadingSite: string; product: string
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

/** A protected photo: loaded with the reviewer's own session, opened full size on click. */
function Thumb({ p, onOpen }: { p: Photo; onOpen: (url: string, label: string) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!p.id) return
    let u: string | null = null
    blobUrl(`/api/attachments/${p.id}`).then(x => { u = x; setUrl(x) }).catch(() => setUrl(null))
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [p.id])
  return (
    <figure className="frp">
      {p.id ? (url ? <button className="frp-img" onClick={() => onOpen(url, p.label)} aria-label={`تكبير صورة ${p.label}`}><img src={url} alt={p.label} /></button> : <div className="frp-img empty"><Skeleton h={120} /></div>)
        : <div className="frp-img empty missing"><Camera size={20} aria-hidden />لم تُلتقط</div>}
      <figcaption><b>{p.label}</b>
        {p.id && <div className="sub num">{ksa(p.capturedAt ?? p.uploadedAt)}{p.retakes > 0 && ` · أُعيدت ${p.retakes}`}</div>}
        {p.id && <div className="sub fr-loc"><MapPin size={12} aria-hidden />{p.lat != null ? <span className="num">{p.lat.toFixed(4)}, {p.lng?.toFixed(4)}</span> : <>{p.locationNote}</>}</div>}
        {p.fromGallery && <Badge tone="crit">وقت الالتقاط قديم أو غير مرسل</Badge>}</figcaption>
    </figure>
  )
}

export default function FillReports() {
  const { data: me } = useMe()
  const [filters, setFilters] = useState<{ q: string; status: string; from: string; to: string }>({ q: '', status: '', from: '', to: '' })
  const { id: openId } = useParams()
  const nav = useNavigate()
  const setOpenId = (id: string | null) => nav(id ? `/fill-reports/${id}` : '/fill-reports')
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['fill-reports', qs], queryFn: () => api<{ total: number; items: Row[] }>(`/api/fill-reports?${qs}`) })

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setFilters({ q: String(f.get('q') ?? ''), status: String(f.get('status') ?? ''), from: String(f.get('from') ?? ''), to: String(f.get('to') ?? '') })
  }

  if (openId) return <ReportView id={openId} canEdit={can(me, 'FillReports', 'Edit')} canApproveTrip={can(me, 'Approve', 'Edit')} onBack={() => setOpenId(null)} />
  const cols: Column<Row>[] = [
    { key: 'no', header: 'رقم التقرير', sm: 'lead', render: r => <span className="num"><b>{r.no}</b><div className="sub">{r.tripNo}</div></span> },
    { key: 'at', header: 'التاريخ', render: r => <span className="num">{ksa(r.submittedAt ?? r.startedAt)}</span> },
    { key: 'who', header: 'السائق / اللوحة', render: r => <>{r.driverName}<div className="sub num">{r.plate}</div></> },
    { key: 'cust', header: 'العميل', wrap: true, render: r => <>{r.customerName}<div className="sub">{r.deliverySite}</div></> },
    { key: 'loaded', header: 'المحمّل', num: true, render: r => fmt(r.loadedQty) },
    { key: 'deliv', header: 'المسلّم (عداد)', num: true, render: r => fmt(r.deliveredQty) },
    { key: 'diff', header: <>{TERMS.loadedVsDelivered} <Hint text={DEF.loadedVsDelivered} /></>, smLabel: TERMS.loadedVsDelivered, title: DEF.loadedVsDelivered, num: true, render: r => signed(r.difference), className: r => r.flagged ? 'diff' : undefined },
    { key: 'stages', header: 'المراحل', render: r => <span className="fr-dots" aria-label={`${r.stagesDone} من 4 مراحل`}>{[0, 1, 2, 3].map(i => <i key={i} className={i < r.stagesDone ? 'on' : ''} />)}<span className="num sub">{r.stagesDone}/4</span></span> },
    { key: 'st', header: 'الحالة', render: r => <StatusChip kind="fill" value={r.status} label={statusLabel[r.status]} /> },
  ]
  return (
    <>
      <PageHeader title="تقارير التعبئة" icon={FileCheck} subtitle="تقارير السائقين بمراحلها الأربع وصورها. افتح التقرير لمراجعته واعتماده أو إعادته للسائق." />
      <form className="ord-filter" onSubmit={search} role="search">
        <label className="ord-q"><span className="sr">بحث: رقم التقرير، اللوحة، السائق، العميل</span><SearchInput name="q" defaultValue={filters.q} maxLength={60} placeholder="ابحث برقم التقرير أو اللوحة أو السائق أو العميل" /></label>
        <Field label="الحالة"><select name="status" defaultValue={filters.status}><option value="">الكل</option>{(Object.keys(statusLabel) as Status[]).map(s => <option key={s} value={s}>{statusLabel[s]}</option>)}</select></Field>
        <Field label="من تاريخ"><input name="from" type="date" defaultValue={filters.from} /></Field>
        <Field label="إلى تاريخ"><input name="to" type="date" defaultValue={filters.to} /></Field>
        <div className="ord-go"><Button type="submit" variant="primary" icon={Search}>بحث</Button></div>
      </form>
      <Card flush title="التقارير" icon={ListFilter} actions={<span className="sub"><b className="num">{list.data?.total ?? 0}</b> تقرير</span>}>
        <DataTable columns={cols} rows={list.data?.items} loading={list.isLoading} error={list.error} rowKey={r => r.id} onRowClick={r => setOpenId(r.id)}
          rowClass={r => r.flagged ? 'flag' : undefined} empty="لا توجد تقارير مطابقة." />
      </Card>
    </>
  )
}

function ReportView({ id, canEdit, canApproveTrip, onBack }: { id: string; canEdit: boolean; canApproveTrip: boolean; onBack: () => void }) {
  const { data: me } = useMe()
  const act = useAction()
  const q = useQuery({ queryKey: ['fill-report', id], queryFn: () => api<Detail>(`/api/fill-reports/${id}`) })
  const [zoom, setZoom] = useState<{ url: string; label: string } | null>(null)
  const r = q.data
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
    act.run(() => api(`/api/fill-reports/${id}/fields`, { method: 'PUT', body: JSON.stringify(body) }), 'حُفظ التعديل في سجل التعديلات.')
  }
  const photosOf = (stage: string) => r.photos.filter(p => p.stage === stage)
  const stageKey = { preFill: 'pre-fill', postFill: 'post-fill', arrival: 'arrival', postUnload: 'post-unload' } as const
  const orderLink = r.orderNo && r.orderId ? (can(me, 'Ops') ? <Link to={`/orders/${r.orderId}`} className="num">{r.orderNo}</Link> : <span className="num">{r.orderNo}</span>) : null

  return (
    <>
      <PageHeader crumbs={[{ label: 'تقارير التعبئة', to: '/fill-reports' }]} icon={FileCheck} title={<span className="num">{r.no}</span>}
        chips={<StatusChip kind="fill" value={r.status} label={statusLabel[r.status]} />}
        subtitle={<>{r.customerName} — {r.deliverySite} · الرحلة <span className="num">{r.tripNo}</span></>}
        actions={<><Button variant="quiet" icon={ArrowRight} onClick={onBack}>القائمة</Button><Button icon={Camera} to={`/loading-docs/${r.id}`}>توثيق التعبئة</Button></>} />
      {act.banner}

      <section className="hero fr-sum" aria-label="ملخص التقرير">
        <div className="fr-sum-main">
          <div className="fr-plate"><span className="num">{r.plate}</span>{r.trailerPlate && <small> · مقطورة <span className="num">{r.trailerPlate}</span></small>}</div>
          <KeyValue min={150} items={[
            { k: 'المسار', v: <>{r.loadingSite} ← {r.deliverySite}</> },
            { k: 'العميل', v: r.customerName },
            { k: 'الرحلة · المنتج', v: <><span className="num">{r.tripNo}</span> · {r.product}</> },
            ...(orderLink ? [{ k: 'طلب العميل', v: <>طلب العميل {orderLink}{r.customerRef && <span className="num sub"> · أمر الشراء {r.customerRef}</span>}</> }] : []),
            { k: 'السائق', v: <>{r.driver.name}<div className="sub num">الهوية {r.driver.nationalId ?? '—'} · الجوال {r.driver.phone ?? '—'}</div>{r.driver.masked && <div className="sub">مخفية جزئيًا حسب صلاحيتك</div>}</> },
          ]} />
        </div>
        <ol className="hub-flow fr-q">
          <li><span>المطلوب</span><b className="num">{fmt(qd.requested)}</b><small>لتر</small></li>
          <li><span>{TERMS.loaded}</span><b className="num">{fmt(qd.loaded)}</b><small>لتر</small></li>
          <li><span>{TERMS.delivered}</span><b className="num">{fmt(qd.delivered)}</b><small>لتر</small></li>
          <li className={over ? 'bad' : 'done'}><span>{TERMS.loadedVsDelivered} <Hint text={DEF.loadedVsDelivered} /></span><b className="num">{signed(qd.difference)}</b><small>المسموح ±<span className="num">{fmt(qd.allowed)}</span></small></li>
        </ol>
      </section>

      <div className="ds-stack fr-notes">
        {(r.reviewReasons || over) && <Alert tone="crit"><b>أسباب المراجعة:</b> {r.reviewReasons ?? 'الفرق يتجاوز المسموح'}</Alert>}
        {r.reviewNote && <Alert tone="info"><b>ملاحظة المراجعة:</b> {r.reviewNote} {r.reviewedBy && <span className="sub">— {r.reviewedBy} {ksa(r.reviewedAt)}</span>}</Alert>}
        {r.trip && <div className="fr-trip">
          <b>الرحلة <span className="num">{r.tripNo}</span></b> <StatusChip kind="trip" value={r.trip.status} label={r.trip.statusLabel} />
          <span className="num">المحمّل {fmt(r.trip.loaded)} · المسلّم {fmt(r.trip.delivered)} · السند {fmt(r.trip.receipt)}{r.trip.receiptNo && ` (${r.trip.receiptNo})`}</span>
          <div className="sub">مراحل هذا التقرير تسجّل تحميل الرحلة ووصولها وتسليمها؛ لا يُعاد إدخالها في الرحلة.</div></div>}
        {r.missing.length > 0 && <Alert tone="warn"><b>ناقص:</b> {r.missing.join('، ')}</Alert>}
      </div>

      <ol className="fr-steps" aria-label="مراحل التقرير">
        {stageNames.map(([k, name], i) => { const st = r.stages[k]; return <li key={k} className={st.done ? 'done' : ''}><span className="dp-n">{st.done ? <CircleCheck size={16} aria-hidden /> : i + 1}</span><div><b>{name}</b><small className="num">{st.done ? ksa(st.at) : 'لم يُوثّق'}</small></div></li> })}
      </ol>

      <div className="fr-stages">
        {stageNames.map(([k, name], i) => {
          const st = r.stages[k]
          return (
            <Card key={k} title={`${i + 1}. ${name}`} icon={Camera} flush actions={st.done ? <Badge tone="ok" dot>تم · <span className="num">{ksa(st.at)}</span></Badge> : <Badge tone="neutral" dot>لم يُوثّق</Badge>}>
              <div className="frstage">
                <div className="frphotos">{photosOf(stageKey[k]).map(p => <Thumb key={p.kind} p={p} onOpen={(url, label) => setZoom({ url, label })} />)}</div>
                <div className="frfacts">
                  {k === 'preFill' && <div className="sub">صورة الصهريج قبل بدء التعبئة.</div>}
                  {k === 'postFill' && <div><span className="sub">الكمية المحمّلة</span><div className="v num">{fmt(r.stages.postFill.loadedQty)} لتر</div><div className="sub">{r.stages.postFill.loadedFromTrip ? 'من سجل التحميل' : 'أدخلها السائق'}</div></div>}
                  {k === 'arrival' && <div><span className="sub">قراءة العداد قبل التفريغ</span><div className="v num">{fmt(r.stages.arrival.meterBefore)}</div><div className="sub num">العداد {r.stages.arrival.secretMeterSerial ?? '—'}</div></div>}
                  {k === 'postUnload' && <>
                    <div><span className="sub">قراءة العداد بعد التفريغ</span><div className="v num">{fmt(r.stages.postUnload.meterAfter)}</div></div>
                    <div><span className="sub">الكمية المسلّمة (بعد − قبل)</span><div className={`v num ${over ? 'diff' : ''}`}>{fmt(qd.delivered)} لتر</div></div>
                    <div><span className="sub">النتيجة</span><div>{outcomeLabel[r.stages.postUnload.outcome]}{r.stages.postUnload.outcomeReason && ` — ${r.stages.postUnload.outcomeReason}`}</div><div className="sub">حالة الصهريج: {r.stages.postUnload.tankState ?? '—'}</div></div>
                  </>}
                </div>
              </div>
            </Card>)
        })}
      </div>

      {canEdit && reviewable && (
        <Card title="القرار" icon={CircleCheck} className="fr-decision">
          <div className="frdecide">
            <form className="fr-box ok" onSubmit={e => decide(e, 'approve')}>
              <Field label={r.status === 'NeedsReview' ? 'قرار المراجعة (مطلوب)' : 'ملاحظة (اختياري)'}><input name="note" maxLength={1000} required={r.status === 'NeedsReview'} /></Field>
              <div className="tr-actions"><button className="btn ok" disabled={act.busy}><CircleCheck size={17} aria-hidden />اعتماد العملية</button></div>
              <div className="sub">{canApproveTrip
                ? `يعتمد التقرير والرحلة ${r.tripNo} معًا${r.trip && r.trip.status !== 'AwaitingApproval' && r.trip.status !== 'UnderReview' ? ` (الرحلة «${r.trip.statusLabel}» الآن فلا تُعتمد معه)` : r.trip?.status === 'UnderReview' ? ' (الرحلة تحت المراجعة: القرار مطلوب)' : ''}.`
                : 'يعتمد التقرير فقط؛ اعتماد الرحلة يحتاج صلاحية «الاعتماد».'}</div>
            </form>
            <form className="fr-box" onSubmit={e => decide(e, 'return')}>
              <Field label="المطلوب من السائق تحديدًا"><input name="note" required maxLength={1000} placeholder="مثال: صورة العداد بعد التفريغ غير واضحة، أعد تصويرها" /></Field>
              <div className="tr-actions"><Button type="submit" icon={Undo2} disabled={act.busy}>إعادة للسائق</Button></div>
            </form>
          </div>
          <details className="fr-edit">
            <summary><Pencil size={14} aria-hidden /> تعديل حقل في التقرير (يُسجَّل في سجل التعديلات)</summary>
            <form onSubmit={edit}>
              <div className="ds-form-grid">
                <Field label="تعديل حقل"><select name="field" required><option value="meterBefore">قراءة العداد قبل التفريغ</option><option value="meterAfter">قراءة العداد بعد التفريغ</option>
                  <option value="loadedQty">الكمية المحمّلة</option><option value="secretMeterSerial">الرقم التسلسلي للعداد</option><option value="tankState">حالة الصهريج</option></select></Field>
                <Field label="القيمة الجديدة"><input name="value" required maxLength={60} /></Field>
                <Field label="سبب التعديل"><input name="reason" required minLength={3} maxLength={500} /></Field>
              </div>
              <div className="tr-actions"><Button type="submit" disabled={act.busy}>حفظ التعديل</Button></div>
            </form>
          </details>
        </Card>)}

      <Card title="سجل التقرير والتعديلات" icon={History} flush className="fr-history">
        <DataTable rows={r.history} rowKey={(_, i) => String(i)} empty="لا يوجد سجل." columns={[
          { key: 'at', header: 'الوقت', render: h => <span className="num">{ksa(h.at)}</span> },
          { key: 'a', header: 'الإجراء', sm: 'lead', render: h => <b>{h.action}</b> },
          { key: 'by', header: 'بواسطة', render: h => h.by ?? '—' },
          { key: 'd', header: 'التفاصيل', wrap: true, render: h => h.detail },
          { key: 'o', header: 'القيمة الأصلية', sm: 'hide', render: h => <span className="num">{h.oldValue ?? ''}</span> },
          { key: 'n', header: 'القيمة الجديدة', sm: 'hide', render: h => <span className="num">{h.newValue ?? ''}</span> },
        ]} />
      </Card>

      {zoom && (
        <div className="lightbox" role="dialog" aria-label={zoom.label} onClick={() => setZoom(null)}>
          <img src={zoom.url} alt={zoom.label} /><div className="lightbox-cap">{zoom.label} — اضغط للإغلاق</div>
        </div>)}
    </>
  )
}
