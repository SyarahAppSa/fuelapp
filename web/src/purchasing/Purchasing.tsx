// «المشتريات»: purchase requisitions with approval, requests for quotation (PDF, send), supplier quotations and the comparison, purchase orders
// with approval levels, partial goods receipts, purchase returns, landed costs, three-way match of the supplier invoice, suppliers and their KPIs.
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BadgeCheck, ClipboardList, FileSearch, FileSignature, Handshake, PackageCheck, PackageX, Plus, Receipt, Send, Settings2, ShipWheel, Undo2 } from 'lucide-react'
import { download } from '../api'
import { Alert, Button, Card, CellText, DataTable, DateCell, EmptyState, Field, Skeleton, type Column } from '../ds'
import {
  DocPage, FormModal, LinesCard, LinesEditor, ListPage, NoteModal, St, blankLine, day, docLines, fn, fv, n2, sar, today, useAct, useItems, useJ, type EdLine, type WhPick,
} from './kit'

const C = 'المشتريات'
interface Meta {
  departments: string[]; landedKinds: string[]; priorities: string[]; vatRate: number; currency: string; approvalLevels: number[]; tolerance: { qtyPct: number; pricePct: number; priceAbs: number }
  warehouses: WhPick[]; suppliers: { id: string; code: string; name: string; paymentDays: number; approved: boolean }[]
  can: { request: boolean; approve: boolean; purchase: boolean; receive: boolean; match: boolean; cost: boolean; export: boolean }
}
const useMeta = () => useJ<Meta>('/api/purchasing/meta')
interface DLine { lineNo: number; catalogId?: string | null; description: string; unit?: string | null; factor?: number; qty: number; unitPrice?: number | null; total?: number | null; note?: string | null; receivedQty?: number | null; returnedQty?: number | null; invoicedQty?: number | null; openQty?: number | null }
const dlineCols = (extra: Column<DLine>[] = [], price = true): Column<DLine>[] => [
  { key: 'n', header: '#', render: l => l.lineNo },
  { key: 'd', header: 'البند', sm: 'lead', render: l => <CellText strong main={l.catalogId ? <Link to={`/inventory/items/${l.catalogId}`}>{l.description}</Link> : l.description} sub={l.note ?? undefined} /> },
  { key: 'q', header: 'الكمية', num: true, render: l => <CellText mainNum main={n2(l.qty)} sub={l.unit ?? undefined} /> },
  ...(price ? [{ key: 'p', header: 'السعر', num: true, render: (l: DLine) => sar(l.unitPrice) }, { key: 't', header: 'الإجمالي', num: true, render: (l: DLine) => sar(l.total) }] : []),
  ...extra,
]
const dlineSheet = (rows = 'lines') => ({ name: 'البنود', rows, columns: [{ path: 'lineNo', label: '#', type: 'int' as const }, { path: 'description', label: 'البند' }, { path: 'unit', label: 'الوحدة' },
  { path: 'qty', label: 'الكمية', type: 'number' as const }, { path: 'unitPrice', label: 'السعر', type: 'number' as const }, { path: 'total', label: 'الإجمالي', type: 'money' as const, sum: true }] })
const toEd = (l: DLine): EdLine => ({ catalogId: l.catalogId ?? '', description: l.catalogId ? undefined : l.description, unit: l.unit ?? undefined, qty: String(l.qty), unitPrice: l.unitPrice == null ? '' : String(l.unitPrice), note: l.note ?? undefined })

/* ── requisitions ───────────────────────────────────────────────────────── */
interface PrRow { id: string; no: string; department: string; purpose?: string | null; neededBy?: string | null; warehouseId?: string | null; warehouse?: string | null; contractId?: string | null; contract?: string; costCenter?: string | null; vehicleId?: string | null; plate?: string; workOrderId?: string | null; priority?: string | null; status: string; statusLabel: string; createdAt: string; createdById?: string; createdBy: string; submittedAt?: string | null; decidedAt?: string | null; decidedBy?: string | null; decisionNote?: string | null; lines: DLine[]; items: number; estimate?: number | null }
const PR_TABS = [{ key: 'Draft', label: 'مسودة' }, { key: 'Submitted', label: 'بانتظار الاعتماد' }, { key: 'Approved', label: 'معتمد' }, { key: 'Ordered', label: 'صدر له أمر' }, { key: 'Rejected', label: 'مرفوض' }, { key: 'Cancelled', label: 'ملغى' }]
const prCols: Column<PrRow>[] = [
  { key: 'no', header: 'الطلب', sm: 'lead', render: r => <CellText strong main={<Link to={`/purchasing/requests/${r.id}`}>{r.no}</Link>} sub={r.department} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'department', label: 'الإدارة' }] },
  { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.createdAt} />, x: { path: 'createdAt', type: 'datetime' } },
  { key: 'p', header: 'الغرض', sm: 'full', render: r => <CellText main={r.purpose ?? '—'} sub={[r.plate, r.contract, r.costCenter].filter(Boolean).join(' · ') || undefined} />, x: [{ path: 'purpose', label: 'الغرض' }, { path: 'costCenter', label: 'مركز التكلفة' }] },
  { key: 'n', header: 'مطلوب قبل', render: r => <CellText main={day(r.neededBy)} sub={r.priority ?? undefined} />, x: [{ path: 'neededBy', type: 'date' }, { path: 'priority', label: 'الأولوية' }] },
  { key: 'e', header: 'التقدير', num: true, render: r => sar(r.estimate), x: { path: 'estimate', type: 'money', sum: true } },
  { key: 'by', header: 'الطالب', sm: 'hide', render: r => r.createdBy, x: { path: 'createdBy' } },
  { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } },
]
export function RequestsPage() {
  const meta = useMeta()
  const [sp, setSp] = useSearchParams()
  const reorder = sp.get('new') === 'reorder'
  const [open, setOpen] = useState(reorder)
  return <>
    <ListPage<PrRow> id="pur-requests" title="طلبات الشراء" icon={ClipboardList} crumbs={C} subtitle="طلب داخلي من الإدارات يعتمده المعتمد قبل طلب العروض أو أمر الشراء."
      path="/api/purchasing/requests" columns={prCols} link={r => `/purchasing/requests/${r.id}`} statusPath="status" tabs={PR_TABS} flag={r => r.status === 'Submitted'}
      search={r => `${r.no} ${r.department} ${r.purpose ?? ''} ${r.createdBy}`} qPaths={['no', 'department', 'purpose', 'createdBy']}
      actions={meta.data?.can.request && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-request">طلب شراء</Button>} />
    {open && meta.data && <RequestForm meta={meta.data} reorder={reorder} onClose={() => { setOpen(false); if (reorder) setSp({}, { replace: true }) }} />}
  </>
}
function RequestForm({ meta, pr, reorder, onClose }: { meta: Meta; pr?: PrRow; reorder?: boolean; onClose: () => void }) {
  const items = useItems()
  const ro = useJ<{ rows: { catalogId: string; unit: string; suggested: number; lastCost?: number | null }[] }>(reorder ? '/api/inventory/reports/reorder' : null)
  const vehicles = useJ<{ vehicles: { id: string; plate: string }[] }>('/api/maintenance/meta')
  const { run } = useAct()
  const nav = useNavigate()
  const [lines, setLines] = useState<EdLine[] | null>(pr ? pr.lines.map(toEd) : reorder ? null : [blankLine()])
  const shown = lines ?? (ro.data ? (ro.data.rows.length ? ro.data.rows.map(r => ({ catalogId: r.catalogId, unit: r.unit, qty: String(r.suggested), unitPrice: r.lastCost == null ? '' : String(r.lastCost) })) : [blankLine()]) : null)
  return <FormModal id="request-form" title={pr ? `تعديل ${pr.no}` : 'طلب شراء'} width={860} onClose={onClose} submit={pr ? 'حفظ' : 'حفظ المسودة'} onSubmit={async f => {
    const body = { department: fv(f, 'department'), purpose: fv(f, 'purpose'), neededBy: fv(f, 'neededBy'), warehouseId: fv(f, 'warehouseId'), contractId: pr?.contractId ?? null,
      costCenter: fv(f, 'costCenter'), vehicleId: fv(f, 'vehicleId'), workOrderId: pr?.workOrderId ?? null, priority: fv(f, 'priority'), lines: docLines(shown ?? []) }
    const r = await run<{ id: string }>('pr', pr ? `/api/purchasing/requests/${pr.id}` : '/api/purchasing/requests', body, 'حُفظ طلب الشراء.', pr ? 'PUT' : 'POST')
    if (r && !pr) nav(`/purchasing/requests/${r.id}`)
    return !!r
  }}>
    <div className="pu-grid">
      <Field label="الإدارة الطالبة" required><input name="department" list="pr-deps" required minLength={2} maxLength={60} defaultValue={pr?.department ?? meta.departments[0]} /><datalist id="pr-deps">{meta.departments.map(d => <option key={d} value={d} />)}</datalist></Field>
      <Field label="مطلوب قبل"><input name="neededBy" type="date" defaultValue={pr?.neededBy ?? ''} /></Field>
      <Field label="الأولوية"><select name="priority" defaultValue={pr?.priority ?? meta.priorities[0]}>{meta.priorities.map(p => <option key={p}>{p}</option>)}</select></Field>
      <Field label="مستودع الاستلام"><select name="warehouseId" defaultValue={pr?.warehouseId ?? ''}><option value="">—</option>{meta.warehouses.filter(w => w.kind === 'General').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="مركز التكلفة"><input name="costCenter" maxLength={100} defaultValue={pr?.costCenter ?? ''} /></Field>
      <Field label="للمركبة"><select name="vehicleId" defaultValue={pr?.vehicleId ?? ''}><option value="">—</option>{vehicles.data?.vehicles.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>
      <div className="wide"><Field label="الغرض"><input name="purpose" maxLength={500} defaultValue={pr?.purpose ?? (reorder ? 'إعادة طلب أصناف وصلت حد الطلب' : '')} /></Field></div>
    </div>
    {shown ? <LinesEditor lines={shown} setLines={setLines} items={items.data?.rows ?? []} price free /> : <Skeleton lines={3} />}
    <p className="pu-note">السعر تقديري؛ يُستبدل بسعر المورد في عرض السعر أو أمر الشراء.</p>
  </FormModal>
}
export function RequestView() {
  const { id = '' } = useParams()
  const d = useJ<{ request: PrRow; orders: { id: string; no: string; status: string; statusLabel: string }[]; rfqs: { id: string; no: string; status: string; statusLabel: string }[]; canApprove: boolean; canEdit: boolean }>(`/api/purchasing/requests/${id}`)
  const meta = useMeta()
  const { run, busy } = useAct()
  const [ask, setAsk] = useState<'' | 'approve' | 'reject' | 'cancel'>('')
  const [edit, setEdit] = useState(false)
  const [rfq, setRfq] = useState(false)
  const [po, setPo] = useState(false)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const r = d.data.request
  const can = meta.data?.can
  return <DocPage id="pur-request" title="طلب شراء" no={r.no} status={r.status} statusLabel={r.statusLabel} path={`/api/purchasing/requests/${id}`} data={d.data} date={r.createdAt} icon={ClipboardList}
    crumbs={[{ label: C }, { label: 'طلبات الشراء', to: '/purchasing/requests' }]}
    fields={[{ path: 'request.no', label: 'الرقم' }, { path: 'request.department', label: 'الإدارة' }, { path: 'request.purpose', label: 'الغرض' }, { path: 'request.neededBy', label: 'مطلوب قبل', type: 'date' }, { path: 'request.statusLabel', label: 'الحالة' }, { path: 'request.createdBy', label: 'الطالب' }, { path: 'request.decidedBy', label: 'المعتمد' }, { path: 'request.estimate', label: 'التقدير', type: 'money' }]}
    sheets={[dlineSheet('request.lines')]}
    actions={<>
      {r.status === 'Draft' && d.data.canEdit && <><Button onClick={() => setEdit(true)} data-act="edit">تعديل</Button><Button variant="primary" icon={Send} loading={busy === 'submit'} onClick={() => run('submit', `/api/purchasing/requests/${id}/submit`, {}, 'أُرسل الطلب للاعتماد.')} data-act="submit">إرسال للاعتماد</Button></>}
      {r.status === 'Submitted' && d.data.canApprove && <><Button variant="primary" onClick={() => setAsk('approve')} data-act="approve">اعتماد</Button><Button variant="danger" onClick={() => setAsk('reject')} data-act="reject">رفض</Button></>}
      {r.status === 'Approved' && can?.purchase && <><Button variant="primary" icon={FileSearch} onClick={() => setRfq(true)} data-act="to-rfq">طلب عروض أسعار</Button><Button icon={FileSignature} onClick={() => setPo(true)} data-act="to-po">أمر شراء مباشر</Button></>}
      {['Draft', 'Submitted', 'Approved'].includes(r.status) && (d.data.canEdit || can?.purchase) && <Button variant="quiet" onClick={() => setAsk('cancel')} data-act="cancel">إلغاء</Button>}</>}
    facts={[{ k: 'الإدارة', v: r.department }, { k: 'الغرض', v: r.purpose ?? '—' }, { k: 'مطلوب قبل', v: `${day(r.neededBy)}${r.priority ? ` · ${r.priority}` : ''}` }, r.warehouse && { k: 'مستودع الاستلام', v: r.warehouse },
      r.plate && { k: 'المركبة', v: r.plate }, r.costCenter && { k: 'مركز التكلفة', v: r.costCenter }, { k: 'الطالب', v: `${r.createdBy} · ${day(r.createdAt)}` },
      r.decidedBy && { k: 'القرار', v: `${r.decidedBy} · ${day(r.decidedAt)}` }, r.decisionNote && { k: 'ملاحظة القرار', v: r.decisionNote }, { k: 'التقدير', v: <b className="num">{sar(r.estimate)}</b> },
      d.data.rfqs.length > 0 && { k: 'طلبات العروض', v: d.data.rfqs.map(x => <Link key={x.id} to={`/purchasing/rfqs/${x.id}`}>{x.no} </Link>) },
      d.data.orders.length > 0 && { k: 'أوامر الشراء', v: d.data.orders.map(x => <Link key={x.id} to={`/purchasing/orders/${x.id}`}>{x.no} </Link>) }]}>
    <LinesCard title="البنود" rows={r.lines} columns={dlineCols()} />
    {ask && <NoteModal title={{ approve: 'اعتماد طلب الشراء', reject: 'رفض طلب الشراء', cancel: 'إلغاء طلب الشراء' }[ask]} required={ask !== 'approve'} danger={ask !== 'approve'} label={ask === 'approve' ? 'ملاحظة' : 'السبب'} busy={!!busy}
      onClose={() => setAsk('')} onSave={async note => { if (await run(ask, `/api/purchasing/requests/${id}/${ask}`, { note: note || null }, 'تم.')) setAsk('') }} />}
    {edit && meta.data && <RequestForm meta={meta.data} pr={r} onClose={() => setEdit(false)} />}
    {rfq && meta.data && <RfqForm meta={meta.data} pr={r} onClose={() => setRfq(false)} />}
    {po && meta.data && <OrderForm meta={meta.data} pr={r} onClose={() => setPo(false)} />}
  </DocPage>
}

/* ── RFQ + quotations + comparison ──────────────────────────────────────── */
interface Rfq { id: string; no: string; title: string; requestIds: string[]; supplierIds: string[]; suppliers: { id: string; name: string }[]; lines: DLine[]; dueDate?: string | null; terms?: string | null; status: string; statusLabel: string; sentAt?: string | null; createdAt: string; createdBy: string }
interface Quote { id: string; supplierId: string; supplier: string; supplierRef?: string | null; date?: string | null; validUntil?: string | null; deliveryDays: number; paymentDays?: number | null; paymentTerms?: string | null; vatRate: number; subtotal: number; vat: number; total: number; status: string; note?: string | null; lines: { lineNo: number; qty: number; unitPrice: number; note?: string | null }[]; complete: boolean; lowest: boolean; performance?: Kpi | null }
interface Kpi { orders: number; ordersValue: number; receipts: number; onTimePct?: number | null; avgLeadDays?: number | null; rejectPct?: number | null; returnsValue: number; quotes: number; awarded: number; invoices: number; invoiceMatchPct?: number | null }
const pct = (v?: number | null) => v == null ? '—' : `${n2(v)}%`
const rfqCols: Column<{ rfq: Rfq; quotes: number }>[] = [
  { key: 'no', header: 'طلب العروض', sm: 'lead', render: r => <CellText strong main={<Link to={`/purchasing/rfqs/${r.rfq.id}`}>{r.rfq.no}</Link>} sub={r.rfq.title} />, x: [{ path: 'rfq.no', label: 'الرقم' }, { path: 'rfq.title', label: 'العنوان' }] },
  { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.rfq.createdAt} />, x: { path: 'rfq.createdAt', type: 'datetime' } },
  { key: 's', header: 'الموردون', render: r => <CellText main={r.rfq.suppliers.map(s => s.name).join('، ')} sub={`${r.quotes} عرض مستلم`} />, x: [{ path: 'rfq.suppliers[].name', label: 'الموردون' }, { path: 'quotes', label: 'العروض', type: 'int' }] },
  { key: 'd', header: 'آخر موعد', render: r => day(r.rfq.dueDate), x: { path: 'rfq.dueDate', type: 'date' } },
  { key: 'st', header: 'الحالة', render: r => <St s={r.rfq.status} label={r.rfq.statusLabel} />, x: { path: 'rfq.statusLabel', label: 'الحالة' } },
]
export function RfqsPage() {
  return <ListPage<{ rfq: Rfq; quotes: number }> id="pur-rfqs" title="طلبات عروض الأسعار" icon={FileSearch} crumbs={C} subtitle="يُرسل لعدة موردين، تُسجّل عروضهم، ويُرسى على الأفضل في جدول المقارنة."
    path="/api/purchasing/rfqs" columns={rfqCols} rowKey={r => r.rfq.id} link={r => `/purchasing/rfqs/${r.rfq.id}`} search={r => `${r.rfq.no} ${r.rfq.title} ${r.rfq.suppliers.map(s => s.name).join(' ')}`} qPaths={['rfq.no', 'rfq.title']}
    actions={<Button variant="quiet" to="/purchasing/requests">من طلب شراء معتمد</Button>} empty="لا طلبات عروض. افتح طلب شراء معتمدًا واختر «طلب عروض أسعار»." />
}
function RfqForm({ meta, pr, onClose }: { meta: Meta; pr: PrRow; onClose: () => void }) {
  const { run } = useAct()
  const nav = useNavigate()
  const [sel, setSel] = useState<string[]>([])
  return <FormModal id="rfq-form" title={`طلب عروض أسعار لـ ${pr.no}`} onClose={onClose} submit="إنشاء" onSubmit={async f => {
    const r = await run<{ id: string }>('rfq', '/api/purchasing/rfqs', { title: fv(f, 'title'), requestIds: [pr.id], supplierIds: sel, lines: null, dueDate: fv(f, 'dueDate'), terms: fv(f, 'terms') }, 'أُنشئ طلب العروض.')
    if (r) nav(`/purchasing/rfqs/${r.id}`)
    return !!r
  }}>
    <div className="pu-grid"><Field label="العنوان" required><input name="title" required minLength={2} maxLength={150} defaultValue={pr.purpose ?? pr.department} /></Field>
      <Field label="آخر موعد للعروض"><input name="dueDate" type="date" /></Field>
      <div className="wide"><Field label="الشروط"><textarea name="terms" rows={2} maxLength={1000} /></Field></div></div>
    <Field label="الموردون" required hint="اختر مورّدَين على الأقل للمقارنة">
      <div className="pu-kpis">{meta.suppliers.filter(s => s.approved).map(s => <label key={s.id} className="chip"><input type="checkbox" name="sup" value={s.id} checked={sel.includes(s.id)} onChange={e => setSel(e.target.checked ? [...sel, s.id] : sel.filter(x => x !== s.id))} /> {s.name}</label>)}</div>
    </Field>
  </FormModal>
}
export function RfqView() {
  const { id = '' } = useParams()
  const d = useJ<{ rfq: Rfq; quotes: Quote[]; comparison: { lineNo: number; description: string; unit?: string | null; qty: number; best?: number | null; offers: { quoteId: string; qty: number; unitPrice: number; total: number; lowest: boolean }[] }[]; lowestQuoteId?: string | null; order?: { id: string; no: string; status: string } | null; canEdit: boolean }>(`/api/purchasing/rfqs/${id}`)
  const meta = useMeta()
  const nav = useNavigate()
  const { run, busy } = useAct()
  const [quote, setQuote] = useState<string | null>(null)
  const [award, setAward] = useState<Quote | null>(null)
  const [pdf, setPdf] = useState(false)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const { rfq: r, quotes } = d.data
  const open = r.status === 'Draft' || r.status === 'Sent'
  const quoted = new Set(quotes.map(q => q.supplierId))
  return <DocPage id="pur-rfq" title="طلب عروض أسعار" no={r.no} status={r.status} statusLabel={r.statusLabel} path={`/api/purchasing/rfqs/${id}`} data={d.data} date={r.createdAt} icon={FileSearch}
    crumbs={[{ label: C }, { label: 'طلبات العروض', to: '/purchasing/rfqs' }]}
    fields={[{ path: 'rfq.no', label: 'الرقم' }, { path: 'rfq.title', label: 'العنوان' }, { path: 'rfq.dueDate', label: 'آخر موعد', type: 'date' }, { path: 'rfq.statusLabel', label: 'الحالة' }]}
    sheets={[dlineSheet('rfq.lines'), { name: 'العروض', rows: 'quotes', columns: [{ path: 'supplier', label: 'المورد' }, { path: 'supplierRef', label: 'مرجع المورد' }, { path: 'deliveryDays', label: 'التوريد (يوم)', type: 'int' }, { path: 'paymentDays', label: 'السداد (يوم)', type: 'int' }, { path: 'subtotal', label: 'قبل الضريبة', type: 'money' }, { path: 'vat', label: 'الضريبة', type: 'money' }, { path: 'total', label: 'الإجمالي', type: 'money' }, { path: 'lowest', label: 'الأقل', type: 'bool' }] }]}
    actions={<>
      <Button loading={pdf} onClick={async () => { setPdf(true); try { await download(`/api/purchasing/rfqs/${id}/pdf`) } finally { setPdf(false) } }} data-act="rfq-pdf">PDF للمورد</Button>
      {open && d.data.canEdit && <Button icon={Send} loading={busy === 'send'} onClick={() => run('send', `/api/purchasing/rfqs/${id}/send`, {}, 'أُرسل طلب العروض للموردين.')} data-act="send">إرسال للموردين</Button>}
      {open && d.data.canEdit && <Button variant="quiet" loading={busy === 'cancel'} onClick={() => run('cancel', `/api/purchasing/rfqs/${id}/cancel`, {}, 'أُلغي طلب العروض.')} data-act="cancel">إلغاء</Button>}</>}
    facts={[{ k: 'العنوان', v: r.title }, { k: 'آخر موعد', v: day(r.dueDate) }, { k: 'أُرسل', v: r.sentAt ? day(r.sentAt) : 'لم يُرسل' }, { k: 'أنشأه', v: r.createdBy }, r.terms && { k: 'الشروط', v: r.terms },
      d.data.order && { k: 'أمر الشراء', v: <Link to={`/purchasing/orders/${d.data.order.id}`}>{d.data.order.no}</Link> }]}>
    <LinesCard title="البنود المطلوبة" rows={r.lines} columns={dlineCols([], false)} />
    <Card title="الموردون والعروض" sub="سجّل عرض كل مورد كما وصل (بالبريد أو الورق)">
      <div className="ds-stack">{r.suppliers.map(s => { const q = quotes.find(x => x.supplierId === s.id); return <div key={s.id} className="pu-grid" data-supplier={s.name}>
        <b>{s.name}</b>{q ? <span className="num">{sar(q.total)} · توريد {q.deliveryDays} يوم {q.lowest && <St s="Awarded" label="الأقل سعرًا" />} {q.status === 'Awarded' && <St s="Ok" label="مُرسى عليه" />}</span> : <span className="pu-note">لم يصل عرض</span>}
        {open && d.data!.canEdit && !quoted.has(s.id) && <Button size="sm" icon={Plus} onClick={() => setQuote(s.id)} data-act="add-quote">تسجيل العرض</Button>}
        {open && d.data!.canEdit && q && <Button size="sm" variant="primary" icon={BadgeCheck} onClick={() => setAward(q)} data-act="award">ترسية</Button>}</div> })}</div>
    </Card>
    {d.data.comparison.length > 0 && quotes.length > 0 && <Card flush title="جدول المقارنة" sub="الأقل سعرًا لكل بند مظلّل؛ أداء المورد من أوامره السابقة">
      <div className="pu-scroll"><table className="ds-table pu-cmp"><thead><tr><th>البند</th><th className="n">الكمية</th>{quotes.map(q => <th key={q.id} className="n">{q.supplier}</th>)}</tr></thead>
        <tbody>{d.data.comparison.map(c => <tr key={c.lineNo}><td>{c.description}</td><td className="n num">{n2(c.qty)} {c.unit}</td>
          {quotes.map(q => { const o = c.offers.find(x => x.quoteId === q.id); return <td key={q.id} className={`n num${o?.lowest ? ' best' : ''}`}>{o ? `${sar(o.unitPrice)} (${sar(o.total)})` : '—'}</td> })}</tr>)}
          <tr><td><b>الإجمالي شامل الضريبة</b></td><td />{quotes.map(q => <td key={q.id} className={`n num${q.id === d.data!.lowestQuoteId ? ' best' : ''}`}><b>{sar(q.total)}</b>{!q.complete && <div className="pu-note">عرض ناقص</div>}</td>)}</tr>
          <tr><td>التوريد / السداد</td><td />{quotes.map(q => <td key={q.id} className="n num">{q.deliveryDays} / {q.paymentDays ?? '—'} يوم</td>)}</tr>
          <tr><td>الالتزام بالموعد / المرفوض</td><td />{quotes.map(q => <td key={q.id} className="n num">{pct(q.performance?.onTimePct)} / {pct(q.performance?.rejectPct)}</td>)}</tr></tbody></table></div>
    </Card>}
    {quote && <QuoteForm rfq={r} supplierId={quote} onClose={() => setQuote(null)} />}
    {award && meta.data && <FormModal id="award-form" title={`ترسية على ${award.supplier}`} onClose={() => setAward(null)} submit="ترسية وإنشاء أمر الشراء" onSubmit={async f => {
      const o = await run<{ id: string }>('award', `/api/purchasing/rfqs/${id}/award`, { quoteId: award.id, warehouseId: fv(f, 'warehouseId'), expectedDate: fv(f, 'expectedDate'), note: fv(f, 'note') }, 'أُرسي العرض وأُنشئ أمر الشراء.')
      if (o) nav(`/purchasing/orders/${o.id}`)
      return !!o
    }}>
      {award.id !== d.data.lowestQuoteId && <Alert tone="warn">هذا ليس أقل العروض سعرًا؛ اذكر السبب في الملاحظة.</Alert>}
      <div className="pu-grid"><Field label="مستودع الاستلام"><select name="warehouseId">{meta.data.warehouses.filter(w => w.kind === 'General').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Field label="موعد التوريد المتوقع"><input name="expectedDate" type="date" /></Field><div className="wide"><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></div></div>
    </FormModal>}
  </DocPage>
}
function QuoteForm({ rfq, supplierId, onClose }: { rfq: Rfq; supplierId: string; onClose: () => void }) {
  const { run } = useAct()
  const [prices, setPrices] = useState<Record<number, string>>({})
  return <FormModal id="quote-form" title={`عرض ${rfq.suppliers.find(s => s.id === supplierId)?.name ?? ''}`} width={720} onClose={onClose} onSubmit={async f => !!(await run('quote', `/api/purchasing/rfqs/${rfq.id}/quotes`, {
    supplierId, supplierRef: fv(f, 'ref'), date: fv(f, 'date'), validUntil: fv(f, 'validUntil'), deliveryDays: fn(f, 'deliveryDays') ?? 0, paymentDays: fn(f, 'paymentDays'), paymentTerms: fv(f, 'paymentTerms'),
    vatRate: null, note: fv(f, 'note'), lines: rfq.lines.filter(l => prices[l.lineNo]).map(l => ({ lineNo: l.lineNo, qty: l.qty, unitPrice: Number(prices[l.lineNo]) })),
  }, 'سُجّل العرض.'))}>
    <div className="pu-grid">
      <Field label="مرجع المورد"><input name="ref" maxLength={60} /></Field><Field label="تاريخ العرض"><input name="date" type="date" defaultValue={today()} /></Field>
      <Field label="صالح حتى"><input name="validUntil" type="date" /></Field><Field label="مدة التوريد (يوم)" required><input name="deliveryDays" type="number" min={0} max={365} required defaultValue={7} /></Field>
      <Field label="السداد (يوم)"><input name="paymentDays" type="number" min={0} max={365} /></Field><Field label="شروط السداد"><input name="paymentTerms" maxLength={200} /></Field>
    </div>
    {rfq.lines.map(l => <div key={l.lineNo} className="pu-grid"><span>{l.lineNo}. {l.description} <span className="pu-note">({n2(l.qty)} {l.unit})</span></span>
      <Field label="سعر الوحدة قبل الضريبة"><input type="number" min={0} step="any" name={`qp-${l.lineNo}`} value={prices[l.lineNo] ?? ''} onChange={e => setPrices({ ...prices, [l.lineNo]: e.target.value })} /></Field></div>)}
    <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
  </FormModal>
}

/* ── purchase orders ────────────────────────────────────────────────────── */
interface Po { id: string; no: string; supplierId: string; supplier: string; rfqId?: string | null; requestIds: string[]; date: string; expectedDate?: string | null; warehouseId?: string | null; warehouse?: string | null; contract?: string; costCenter?: string | null; paymentDays: number; paymentTerms?: string | null; vatRate: number; lines: DLine[]; subtotal: number; vat: number; total: number; requiredApprovals: number; approvals: { level: number; byName: string; at: string; note?: string | null }[]; status: string; statusLabel: string; note?: string | null; closeReason?: string | null; createdAt: string; createdBy: string; approvedAt?: string | null; received: number; late: boolean }
const PO_TABS = [{ key: 'Draft', label: 'مسودة' }, { key: 'PendingApproval', label: 'بانتظار الاعتماد' }, { key: 'Approved', label: 'معتمد' }, { key: 'PartiallyReceived', label: 'مستلم جزئيًا' }, { key: 'Received', label: 'مستلم' }, { key: 'Closed', label: 'مغلق' }, { key: 'Cancelled', label: 'ملغى' }, { key: 'Rejected', label: 'مرفوض' }]
const poCols: Column<Po>[] = [
  { key: 'no', header: 'أمر الشراء', sm: 'lead', render: r => <CellText strong main={<Link to={`/purchasing/orders/${r.id}`}>{r.no}</Link>} sub={r.supplier} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'supplier', label: 'المورد' }] },
  { key: 'd', header: 'التاريخ', render: r => <CellText main={day(r.date)} sub={r.expectedDate ? `التوريد ${day(r.expectedDate)}` : undefined} />, x: [{ path: 'date', type: 'date' }, { path: 'expectedDate', label: 'التوريد المتوقع', type: 'date' }] },
  { key: 'w', header: 'المستودع', sm: 'hide', render: r => r.warehouse ?? '—', x: { path: 'warehouse' } },
  { key: 'r', header: 'المستلم', num: true, render: r => <span className="num">{n2(r.received)}%</span>, x: { path: 'received', label: 'نسبة الاستلام', type: 'number' } },
  { key: 't', header: 'الإجمالي', num: true, render: r => sar(r.total), x: [{ path: 'subtotal', label: 'قبل الضريبة', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }, { path: 'total', type: 'money', sum: true }] },
  { key: 's', header: 'الحالة', render: r => <><St s={r.status} label={r.statusLabel} />{r.late && <St s="Due" label="متأخر" />}</>, x: [{ path: 'statusLabel', label: 'الحالة' }, { path: 'late', label: 'متأخر', type: 'bool' }] },
]
export function OrdersPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  return <>
    <ListPage<Po> id="pur-orders" title="أوامر الشراء" icon={FileSignature} crumbs={C} subtitle="مستويات الاعتماد حسب القيمة؛ الاستلام الجزئي؛ مطابقة ثلاثية مع فاتورة المورد."
      path="/api/purchasing/orders" columns={poCols} link={r => `/purchasing/orders/${r.id}`} statusPath="status" tabs={PO_TABS} flag={r => r.late || r.status === 'PendingApproval'}
      search={r => `${r.no} ${r.supplier} ${r.warehouse ?? ''}`} qPaths={['no', 'supplier']}
      actions={meta.data?.can.purchase && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-order">أمر شراء</Button>} />
    {open && meta.data && <OrderForm meta={meta.data} onClose={() => setOpen(false)} />}
  </>
}
function OrderForm({ meta, pr, po, onClose }: { meta: Meta; pr?: PrRow; po?: Po; onClose: () => void }) {
  const items = useItems()
  const { run } = useAct()
  const nav = useNavigate()
  const [lines, setLines] = useState<EdLine[]>(po ? po.lines.map(toEd) : pr ? pr.lines.map(toEd) : [blankLine()])
  return <FormModal id="order-form" title={po ? `تعديل ${po.no}` : pr ? `أمر شراء من ${pr.no}` : 'أمر شراء'} width={880} onClose={onClose} submit="حفظ المسودة" onSubmit={async f => {
    const body = { supplierId: fv(f, 'supplierId'), requestIds: po?.requestIds ?? (pr ? [pr.id] : null), date: fv(f, 'date'), expectedDate: fv(f, 'expectedDate'), warehouseId: fv(f, 'warehouseId'),
      contractId: null, costCenter: fv(f, 'costCenter'), paymentDays: fn(f, 'paymentDays'), paymentTerms: fv(f, 'paymentTerms'), vatRate: null, note: fv(f, 'note'),
      lines: docLines(lines).map((l, i) => pr && !po ? { ...l, requestId: pr.id, requestLineNo: pr.lines[i]?.lineNo ?? null } : l) }
    const r = await run<{ id: string }>('po', po ? `/api/purchasing/orders/${po.id}` : '/api/purchasing/orders', body, 'حُفظ أمر الشراء.', po ? 'PUT' : 'POST')
    if (r && !po) nav(`/purchasing/orders/${r.id}`)
    return !!r
  }}>
    <div className="pu-grid">
      <Field label="المورد" required><select name="supplierId" required defaultValue={po?.supplierId}>{meta.suppliers.filter(s => s.approved).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="التاريخ"><input name="date" type="date" defaultValue={po?.date ?? today()} /></Field>
      <Field label="التوريد المتوقع"><input name="expectedDate" type="date" defaultValue={po?.expectedDate ?? ''} /></Field>
      <Field label="مستودع الاستلام"><select name="warehouseId" defaultValue={po?.warehouseId ?? pr?.warehouseId ?? ''}>{meta.warehouses.filter(w => w.kind === 'General').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="مركز التكلفة"><input name="costCenter" maxLength={100} defaultValue={po?.costCenter ?? pr?.costCenter ?? ''} /></Field>
      <Field label="السداد (يوم)"><input name="paymentDays" type="number" min={0} max={365} defaultValue={po?.paymentDays ?? ''} /></Field>
      <Field label="شروط السداد"><input name="paymentTerms" maxLength={200} defaultValue={po?.paymentTerms ?? ''} /></Field>
      <Field label="ملاحظة"><input name="note" maxLength={500} defaultValue={po?.note ?? ''} /></Field>
    </div>
    <LinesEditor lines={lines} setLines={setLines} items={items.data?.rows ?? []} price free />
    <p className="pu-note">الأسعار قبل ضريبة القيمة المضافة ({n2(meta.vatRate * 100)}%). مستويات الاعتماد: {meta.approvalLevels.map(v => `فوق ${sar(v)}`).join('، ') || 'معتمد واحد'}.</p>
  </FormModal>
}
interface Grn { id: string; no: string; purchaseOrderId: string; purchaseOrderNo: string; supplier: string; warehouse: string; date: string; deliveryNote?: string | null; status: string; statusLabel: string; note?: string | null; createdAt: string; createdBy: string; postedAt?: string | null; postedBy?: string | null; lines: { lineNo: number; poLineNo: number; catalogId?: string | null; description: string; unit?: string | null; qty: number; rejectedQty: number; rejectReason?: string | null; bin?: string | null; lotNo?: string | null; expiryDate?: string | null; serials: string[]; returnedQty: number; unitPrice: number; value: number; landedCost: number }[]; value: number; landedTotal: number }
export function OrderView() {
  const { id = '' } = useParams()
  const d = useJ<{ order: Po; receipts: { id: string; no: string; date: string; status: string; statusLabel: string; value: number }[]; returns: { id: string; no: string; date: string; value: number; reason: string }[]; matches: { id: string; supplierInvoiceNo: string; invoiceDate: string; total: number; matched: boolean; overrideReason?: string | null }[]; canApprove: boolean; canEdit: boolean; canReceive: boolean }>(`/api/purchasing/orders/${id}`)
  const meta = useMeta()
  const { run, busy } = useAct()
  const [ask, setAsk] = useState<'' | 'approve' | 'reject' | 'close' | 'cancel'>('')
  const [edit, setEdit] = useState(false)
  const [grn, setGrn] = useState(false)
  const [match, setMatch] = useState(false)
  const [pdf, setPdf] = useState(false)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const o = d.data.order
  const receivable = ['Approved', 'PartiallyReceived'].includes(o.status)
  return <DocPage id="pur-order" title="أمر شراء" no={o.no} status={o.status} statusLabel={o.statusLabel} path={`/api/purchasing/orders/${id}`} data={d.data} date={o.date} icon={FileSignature}
    crumbs={[{ label: C }, { label: 'أوامر الشراء', to: '/purchasing/orders' }]}
    fields={[{ path: 'order.no', label: 'الرقم' }, { path: 'order.supplier', label: 'المورد' }, { path: 'order.date', label: 'التاريخ', type: 'date' }, { path: 'order.expectedDate', label: 'التوريد المتوقع', type: 'date' }, { path: 'order.warehouse', label: 'المستودع' }, { path: 'order.paymentTerms', label: 'شروط السداد' }, { path: 'order.subtotal', label: 'قبل الضريبة', type: 'money' }, { path: 'order.vat', label: 'الضريبة', type: 'money' }, { path: 'order.total', label: 'الإجمالي', type: 'money' }, { path: 'order.statusLabel', label: 'الحالة' }]}
    sheets={[{ ...dlineSheet('order.lines'), columns: [...dlineSheet().columns, { path: 'receivedQty', label: 'المستلم', type: 'number' }, { path: 'returnedQty', label: 'المرتجع', type: 'number' }, { path: 'invoicedQty', label: 'المفوتر', type: 'number' }, { path: 'openQty', label: 'المتبقي', type: 'number' }] }]}
    actions={<>
      <Button loading={pdf} onClick={async () => { setPdf(true); try { await download(`/api/purchasing/orders/${id}/pdf`) } finally { setPdf(false) } }} data-act="po-pdf">PDF للمورد</Button>
      {o.status === 'Draft' && d.data.canEdit && <><Button onClick={() => setEdit(true)} data-act="edit">تعديل</Button><Button variant="primary" icon={Send} loading={busy === 'submit'} onClick={() => run('submit', `/api/purchasing/orders/${id}/submit`, {}, 'أُرسل أمر الشراء للاعتماد.')} data-act="submit">إرسال للاعتماد</Button></>}
      {o.status === 'PendingApproval' && d.data.canApprove && <><Button variant="primary" onClick={() => setAsk('approve')} data-act="approve">اعتماد</Button><Button variant="danger" onClick={() => setAsk('reject')} data-act="reject">رفض</Button></>}
      {receivable && d.data.canReceive && <Button variant="primary" icon={PackageCheck} onClick={() => setGrn(true)} data-act="receive">استلام</Button>}
      {['PartiallyReceived', 'Received'].includes(o.status) && meta.data?.can.match && <Button icon={Receipt} onClick={() => setMatch(true)} data-act="match">مطابقة فاتورة المورد</Button>}
      {receivable && d.data.canEdit && <Button variant="quiet" onClick={() => setAsk('close')} data-act="close">إغلاق الباقي</Button>}
      {['Draft', 'PendingApproval', 'Approved'].includes(o.status) && d.data.canEdit && <Button variant="quiet" onClick={() => setAsk('cancel')} data-act="cancel">إلغاء</Button>}</>}
    facts={[{ k: 'المورد', v: o.supplier }, { k: 'التاريخ', v: day(o.date) }, { k: 'التوريد المتوقع', v: <>{day(o.expectedDate)} {o.late && <St s="Due" label="متأخر" />}</> }, { k: 'المستودع', v: o.warehouse ?? '—' },
      { k: 'السداد', v: `${o.paymentDays} يوم${o.paymentTerms ? ` · ${o.paymentTerms}` : ''}` }, { k: 'قبل الضريبة', v: sar(o.subtotal) }, { k: `الضريبة ${n2(o.vatRate * 100)}%`, v: sar(o.vat) }, { k: 'الإجمالي', v: <b className="num">{sar(o.total)}</b> },
      { k: 'الاعتمادات', v: `${o.approvals.length} من ${o.requiredApprovals}${o.approvals.length ? ': ' + o.approvals.map(x => `${x.byName} (${day(x.at)})`).join('، ') : ''}` },
      { k: 'نسبة الاستلام', v: `${n2(o.received)}%` }, o.rfqId && { k: 'طلب العروض', v: <Link to={`/purchasing/rfqs/${o.rfqId}`}>فتح المقارنة</Link> },
      o.requestIds.length > 0 && { k: 'طلبات الشراء', v: o.requestIds.map((r, i) => <Link key={r} to={`/purchasing/requests/${r}`}>طلب {i + 1} </Link>) }, o.closeReason && { k: 'سبب الإغلاق', v: o.closeReason }, { k: 'أنشأه', v: o.createdBy }]}>
    <LinesCard title="البنود" rows={o.lines} columns={dlineCols([{ key: 'rc', header: 'مستلم / مفوتر', num: true, render: l => `${n2(l.receivedQty ?? 0)} / ${n2(l.invoicedQty ?? 0)}` }, { key: 'op', header: 'المتبقي', num: true, render: l => <b className="num">{n2(l.openQty ?? 0)}</b> }])} />
    <LinesCard title="الاستلامات" rows={d.data.receipts} columns={[{ key: 'n', header: 'الاستلام', sm: 'lead', render: g => <Link to={`/purchasing/receipts/${g.id}`}>{g.no}</Link> }, { key: 'd', header: 'التاريخ', render: g => day(g.date) }, { key: 'v', header: 'القيمة', num: true, render: g => sar(g.value) }, { key: 's', header: 'الحالة', render: g => <St s={g.status} label={g.statusLabel} /> }]} empty="لا استلامات بعد." />
    {d.data.returns.length > 0 && <LinesCard title="المرتجعات" rows={d.data.returns} columns={[{ key: 'n', header: 'المرتجع', render: g => g.no }, { key: 'd', header: 'التاريخ', render: g => day(g.date) }, { key: 'r', header: 'السبب', render: g => g.reason }, { key: 'v', header: 'القيمة', num: true, render: g => sar(g.value) }]} />}
    {d.data.matches.length > 0 && <LinesCard title="فواتير المورد المطابقة" rows={d.data.matches} columns={[{ key: 'n', header: 'فاتورة المورد', render: g => g.supplierInvoiceNo }, { key: 'd', header: 'التاريخ', render: g => day(g.invoiceDate) }, { key: 'v', header: 'الإجمالي', num: true, render: g => sar(g.total) }, { key: 's', header: 'المطابقة', render: g => g.matched ? <St s="Matched" label="مطابقة" /> : <St s="PriceVariance" label={`بفروقات: ${g.overrideReason ?? ''}`} /> }]} />}
    {ask && <NoteModal title={{ approve: 'اعتماد أمر الشراء', reject: 'رفض أمر الشراء', close: 'إغلاق الكمية المتبقية', cancel: 'إلغاء أمر الشراء' }[ask]} required={ask !== 'approve'} danger={ask !== 'approve'} label={ask === 'approve' ? 'ملاحظة' : 'السبب'} busy={!!busy}
      onClose={() => setAsk('')} onSave={async note => { if (await run(ask, `/api/purchasing/orders/${id}/${ask}`, ask === 'close' ? { reason: note } : { note: note || null }, 'تم.')) setAsk('') }} />}
    {edit && meta.data && <OrderForm meta={meta.data} po={o} onClose={() => setEdit(false)} />}
    {grn && meta.data && <GrnForm meta={meta.data} po={o} onClose={() => setGrn(false)} />}
    {match && <MatchForm po={o} onClose={() => setMatch(false)} />}
  </DocPage>
}
function GrnForm({ meta, po, onClose }: { meta: Meta; po: Po; onClose: () => void }) {
  const { run } = useAct()
  const nav = useNavigate()
  const [client] = useState(() => crypto.randomUUID())
  const open = po.lines.filter(l => (l.openQty ?? 0) > 0 && l.catalogId)
  const [q, setQ] = useState<Record<number, { qty: string; rej: string; reason: string; bin: string; lot: string; serials: string }>>(Object.fromEntries(open.map(l => [l.lineNo, { qty: String(l.openQty), rej: '0', reason: '', bin: '', lot: '', serials: '' }])))
  const wh = meta.warehouses.find(w => w.id === po.warehouseId)
  return <FormModal id="grn-form" title={`استلام على ${po.no}`} width={880} onClose={onClose} submit="حفظ الاستلام" onSubmit={async f => {
    const r = await run<{ id: string }>('grn', '/api/purchasing/receipts', { purchaseOrderId: po.id, warehouseId: fv(f, 'warehouseId'), date: fv(f, 'date'), deliveryNote: fv(f, 'deliveryNote'), note: fv(f, 'note'), clientId: client,
      lines: open.filter(l => Number(q[l.lineNo].qty) > 0 || Number(q[l.lineNo].rej) > 0).map(l => { const x = q[l.lineNo]; return { poLineNo: l.lineNo, qty: Number(x.qty), rejectedQty: Number(x.rej || 0), rejectReason: x.reason || null, bin: x.bin || null, lotNo: x.lot || null, expiryDate: null, serials: x.serials ? x.serials.split(/[,\s]+/).filter(Boolean) : null } }) }, 'حُفظ الاستلام؛ رحّله ليدخل المخزون.')
    if (r) nav(`/purchasing/receipts/${r.id}`)
    return !!r
  }}>
    <div className="pu-grid">
      <Field label="المستودع"><select name="warehouseId" defaultValue={po.warehouseId ?? ''}>{meta.warehouses.filter(w => w.kind === 'General').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="التاريخ"><input name="date" type="date" defaultValue={today()} /></Field><Field label="رقم سند التسليم"><input name="deliveryNote" maxLength={60} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
    </div>
    {open.length === 0 && <Alert tone="info">لا كمية متبقية للاستلام.</Alert>}
    {open.map(l => { const x = q[l.lineNo]; const s = (p: Partial<typeof x>) => setQ({ ...q, [l.lineNo]: { ...x, ...p } }); return <div className="pu-line" key={l.lineNo} data-line={l.lineNo}>
      <span><b>{l.lineNo}. {l.description}</b><br /><span className="pu-note">المتبقي {n2(l.openQty)} {l.unit}</span></span>
      <Field label="المستلم المقبول"><input type="number" min={0} step="any" name={`grn-${l.lineNo}`} value={x.qty} onChange={e => s({ qty: e.target.value })} /></Field>
      <Field label="المرفوض"><input type="number" min={0} step="any" value={x.rej} onChange={e => s({ rej: e.target.value })} /></Field>
      {Number(x.rej) > 0 && <Field label="سبب الرفض"><input value={x.reason} maxLength={200} onChange={e => s({ reason: e.target.value })} /></Field>}
      <Field label="الموقع"><input list={`bins-${l.lineNo}`} value={x.bin} maxLength={40} onChange={e => s({ bin: e.target.value })} /><datalist id={`bins-${l.lineNo}`}>{wh?.bins.map(b => <option key={b} value={b} />)}</datalist></Field>
      <Field label="الدفعة"><input value={x.lot} maxLength={40} onChange={e => s({ lot: e.target.value })} /></Field>
      <Field label="الأرقام التسلسلية" hint="للقطع الفردية، مفصولة بفاصلة"><input value={x.serials} dir="ltr" onChange={e => s({ serials: e.target.value })} /></Field></div> })}
  </FormModal>
}
function MatchForm({ po, onClose }: { po: Po; onClose: () => void }) {
  const basis = useJ<{ lines: { lineNo: number; description: string; unit?: string | null; ordered: number; received: number; invoiced: number; openToInvoice: number; unitPrice: number; receipts: { no: string; qty: number }[] }[]; vatRate: number }>(`/api/purchasing/orders/${po.id}/match-basis`)
  const { run } = useAct()
  const [v, setV] = useState<Record<number, { qty: string; price: string }>>({})
  const [check, setCheck] = useState<{ matched: boolean; duplicate: boolean; subtotal: number; vat: number; total: number; expectedVat: number; lines: { poLineNo: number; state: string; stateLabel: string; message: string }[] } | null>(null)
  const lines = basis.data?.lines ?? []
  const val = (l: (typeof lines)[number]) => v[l.lineNo] ?? { qty: String(l.openToInvoice), price: String(l.unitPrice) }
  const body = (f: FormData) => ({ purchaseOrderId: po.id, supplierInvoiceNo: fv(f, 'inv'), invoiceDate: fv(f, 'date'), vat: fn(f, 'vat'), overrideReason: fv(f, 'override'), externalRef: null,
    lines: lines.filter(l => Number(val(l).qty) > 0).map(l => ({ poLineNo: l.lineNo, qty: Number(val(l).qty), unitPrice: Number(val(l).price) })) })
  return <FormModal id="match-form" title={`مطابقة فاتورة ${po.supplier}`} width={900} onClose={onClose} submit="تسجيل المطابقة" onSubmit={async f => {
    const c = await run<NonNullable<typeof check>>('check', '/api/purchasing/match/check', body(f), 'فُحصت الفاتورة.')
    setCheck(c ?? null)
    if (!c || (!c.matched && !fv(f, 'override'))) return false
    return !!(await run('match', '/api/purchasing/matches', body(f), c.matched ? 'سُجّلت الفاتورة مطابقة.' : 'سُجّلت الفاتورة بفروقات معتمدة.'))
  }}>
    <p className="pu-note">المطابقة الثلاثية: كمية الفاتورة ≤ المستلم ناقص المفوتر سابقًا، وسعرها = سعر أمر الشراء ضمن السماحية. القيد المحاسبي (ذمم المورد) تسجّله وحدة المحاسبة من هذا الحدث.</p>
    <div className="pu-grid"><Field label="رقم فاتورة المورد" required><input name="inv" required maxLength={60} /></Field><Field label="تاريخ الفاتورة" required><input name="date" type="date" required defaultValue={today()} /></Field>
      <Field label="الضريبة في الفاتورة" hint="فارغ = تُحسب"><input name="vat" type="number" min={0} step="any" /></Field></div>
    {lines.map(l => <div className="pu-line" key={l.lineNo}><span><b>{l.lineNo}. {l.description}</b><br /><span className="pu-note">طُلب {n2(l.ordered)} · استُلم {n2(l.received)} ({l.receipts.map(r => r.no).join('، ')}) · فوتر {n2(l.invoiced)} · سعر الأمر {sar(l.unitPrice)}</span></span>
      <Field label="كمية الفاتورة"><input type="number" min={0} step="any" name={`mq-${l.lineNo}`} value={val(l).qty} onChange={e => setV({ ...v, [l.lineNo]: { ...val(l), qty: e.target.value } })} /></Field>
      <Field label="سعر الفاتورة"><input type="number" min={0} step="any" name={`mp-${l.lineNo}`} value={val(l).price} onChange={e => setV({ ...v, [l.lineNo]: { ...val(l), price: e.target.value } })} /></Field>
      {check && <St s={check.lines.find(x => x.poLineNo === l.lineNo)?.state ?? 'Matched'} label={check.lines.find(x => x.poLineNo === l.lineNo)?.message} />}</div>)}
    {check && !check.matched && <><Alert tone="warn">الفاتورة غير مطابقة. يقبلها بفروقات من يملك صلاحية «اعتماد المشتريات» مع ذكر السبب.</Alert>
      <Field label="سبب قبول الفروقات"><input name="override" maxLength={300} /></Field></>}
    {check && <p className="num">الإجمالي {sar(check.total)} (ضريبة {sar(check.vat)}، المتوقع {sar(check.expectedVat)}){check.duplicate ? ' · رقم الفاتورة مسجّل من قبل' : ''}</p>}
  </FormModal>
}

/* ── receipts, returns, landed costs, matches ───────────────────────────── */
const grnCols: Column<Grn>[] = [
  { key: 'no', header: 'الاستلام', sm: 'lead', render: r => <CellText strong main={<Link to={`/purchasing/receipts/${r.id}`}>{r.no}</Link>} sub={`${r.purchaseOrderNo} · ${r.supplier}`} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'purchaseOrderNo', label: 'أمر الشراء' }, { path: 'supplier', label: 'المورد' }] },
  { key: 'd', header: 'التاريخ', render: r => <CellText main={day(r.date)} sub={r.deliveryNote ?? undefined} />, x: [{ path: 'date', type: 'date' }, { path: 'deliveryNote', label: 'سند التسليم' }] },
  { key: 'w', header: 'المستودع', sm: 'hide', render: r => r.warehouse, x: { path: 'warehouse' } },
  { key: 'v', header: 'القيمة', num: true, render: r => <CellText mainNum main={sar(r.value)} sub={r.landedTotal ? `+ تكاليف ${sar(r.landedTotal)}` : undefined} />, x: [{ path: 'value', type: 'money', sum: true }, { path: 'landedTotal', label: 'تكاليف الشحن', type: 'money', sum: true }] },
  { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } },
]
export function ReceiptsPage() {
  return <ListPage<Grn> id="pur-receipts" title="استلام المشتريات" icon={PackageCheck} crumbs={C} subtitle="الاستلام يُدخل المخزون بسعر أمر الشراء ويحدّث متوسط التكلفة؛ المرفوض لا يدخل."
    path="/api/purchasing/receipts" columns={grnCols} link={r => `/purchasing/receipts/${r.id}`} statusPath="status" tabs={[{ key: 'Draft', label: 'مسودة' }, { key: 'Posted', label: 'مرحّل' }, { key: 'Cancelled', label: 'ملغى' }]}
    search={r => `${r.no} ${r.purchaseOrderNo} ${r.supplier} ${r.deliveryNote ?? ''}`} qPaths={['no', 'purchaseOrderNo', 'supplier']} flag={r => r.status === 'Draft'} />
}
export function ReceiptView() {
  const { id = '' } = useParams()
  const d = useJ<{ receipt: Grn; returns: { id: string; no: string; date: string; reason: string }[]; canPost: boolean }>(`/api/purchasing/receipts/${id}`)
  const meta = useMeta()
  const { run, busy } = useAct()
  const [ret, setRet] = useState(false)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const g = d.data.receipt
  return <DocPage id="pur-receipt" title="استلام مشتريات" no={g.no} status={g.status} statusLabel={g.statusLabel} path={`/api/purchasing/receipts/${id}`} data={d.data} date={g.date} icon={PackageCheck}
    crumbs={[{ label: C }, { label: 'الاستلام', to: '/purchasing/receipts' }]}
    fields={[{ path: 'receipt.no', label: 'الرقم' }, { path: 'receipt.purchaseOrderNo', label: 'أمر الشراء' }, { path: 'receipt.supplier', label: 'المورد' }, { path: 'receipt.warehouse', label: 'المستودع' }, { path: 'receipt.date', label: 'التاريخ', type: 'date' }, { path: 'receipt.deliveryNote', label: 'سند التسليم' }, { path: 'receipt.value', label: 'القيمة', type: 'money' }]}
    sheets={[{ name: 'البنود', rows: 'receipt.lines', columns: [{ path: 'description', label: 'البند' }, { path: 'unit', label: 'الوحدة' }, { path: 'qty', label: 'المقبول', type: 'number' }, { path: 'rejectedQty', label: 'المرفوض', type: 'number' }, { path: 'rejectReason', label: 'سبب الرفض' }, { path: 'bin', label: 'الموقع' }, { path: 'lotNo', label: 'الدفعة' }, { path: 'unitPrice', label: 'السعر', type: 'number' }, { path: 'value', label: 'القيمة', type: 'money', sum: true }, { path: 'landedCost', label: 'تكاليف موزعة', type: 'money', sum: true }, { path: 'returnedQty', label: 'المرتجع', type: 'number' }] }]}
    actions={meta.data?.can.receive && <>
      {g.status === 'Draft' && <><Button variant="primary" loading={busy === 'post'} onClick={() => run('post', `/api/purchasing/receipts/${id}/post`, {}, 'رُحّل الاستلام إلى المخزون.')} data-act="post">ترحيل إلى المخزون</Button>
        <Button variant="quiet" loading={busy === 'cancel'} onClick={() => run('cancel', `/api/purchasing/receipts/${id}/cancel`, {}, 'أُلغي الاستلام.')} data-act="cancel">إلغاء</Button></>}
      {g.status === 'Posted' && <Button icon={Undo2} onClick={() => setRet(true)} data-act="return">مرتجع للمورد</Button>}</>}
    facts={[{ k: 'أمر الشراء', v: <Link to={`/purchasing/orders/${g.purchaseOrderId}`}>{g.purchaseOrderNo}</Link> }, { k: 'المورد', v: g.supplier }, { k: 'المستودع', v: g.warehouse }, { k: 'التاريخ', v: day(g.date) },
      g.deliveryNote && { k: 'سند التسليم', v: g.deliveryNote }, { k: 'القيمة', v: <b className="num">{sar(g.value)}</b> }, g.landedTotal > 0 && { k: 'تكاليف موزعة', v: sar(g.landedTotal) },
      { k: 'أنشأه', v: g.createdBy }, g.postedBy && { k: 'رحّله', v: `${g.postedBy} · ${day(g.postedAt)}` }]}>
    {g.status === 'Draft' && <Alert tone="info">لم يدخل المخزون بعد: راجع الكميات ثم «ترحيل إلى المخزون».</Alert>}
    <LinesCard title="البنود" rows={g.lines} columns={[
      { key: 'd', header: 'البند', sm: 'lead', render: l => <CellText strong main={l.description} sub={[l.bin, l.lotNo && `دفعة ${l.lotNo}`, l.serials?.length ? `${l.serials.length} رقم تسلسلي` : ''].filter(Boolean).join(' · ') || undefined} /> },
      { key: 'q', header: 'المقبول', num: true, render: l => <CellText mainNum main={n2(l.qty)} sub={l.unit ?? undefined} /> },
      { key: 'r', header: 'المرفوض', num: true, render: l => l.rejectedQty ? <CellText mainNum main={n2(l.rejectedQty)} sub={l.rejectReason ?? undefined} /> : '—' },
      { key: 'p', header: 'السعر', num: true, render: l => sar(l.unitPrice) }, { key: 'v', header: 'القيمة', num: true, render: l => sar(l.value) },
      { key: 'l', header: 'تكاليف موزعة', num: true, render: l => l.landedCost ? sar(l.landedCost) : '—' }, { key: 'rt', header: 'المرتجع', num: true, render: l => l.returnedQty ? n2(l.returnedQty) : '—' }]} />
    {ret && <FormModal id="return-form" title={`مرتجع من ${g.no}`} onClose={() => setRet(false)} submit="ترحيل المرتجع" onSubmit={async f => !!(await run('ret', '/api/purchasing/returns', {
      goodsReceiptId: g.id, reason: fv(f, 'reason'), lines: g.lines.filter(l => Number(f.get(`rq-${l.lineNo}`) || 0) > 0).map(l => ({ grnLineNo: l.lineNo, qty: Number(f.get(`rq-${l.lineNo}`)), partIds: null, reason: null })),
    }, 'رُحّل المرتجع وخرج من المخزون.'))}>
      <Field label="السبب" required><input name="reason" required minLength={3} maxLength={300} /></Field>
      {g.lines.map(l => <div className="pu-grid" key={l.lineNo}><span>{l.description} <span className="pu-note">(المتاح {n2(l.qty * 1 - l.returnedQty)})</span></span><Field label="الكمية المرتجعة"><input type="number" min={0} step="any" name={`rq-${l.lineNo}`} /></Field></div>)}
      <p className="pu-note">يُرد بسعر أمر الشراء؛ تكاليف الشحن الموزعة تبقى على المخزون.</p>
    </FormModal>}
  </DocPage>
}
export function ReturnsPage() {
  return <ListPage<{ id: string; no: string; goodsReceiptId: string; goodsReceiptNo: string; supplier: string; warehouse: string; date: string; reason: string; status: string; statusLabel: string; value: number; lines: unknown[] }>
    id="pur-returns" title="مرتجعات المشتريات" icon={PackageX} crumbs={C} subtitle="ما رُدّ للمورد بعد الاستلام؛ يُنشأ من صفحة الاستلام."
    path="/api/purchasing/returns" search={r => `${r.no} ${r.goodsReceiptNo} ${r.supplier} ${r.reason}`} qPaths={['no', 'goodsReceiptNo', 'supplier', 'reason']} columns={[
      { key: 'no', header: 'المرتجع', sm: 'lead', render: r => <CellText strong main={r.no} sub={r.supplier} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'supplier', label: 'المورد' }] },
      { key: 'g', header: 'الاستلام', render: r => <Link to={`/purchasing/receipts/${r.goodsReceiptId}`}>{r.goodsReceiptNo}</Link>, x: { path: 'goodsReceiptNo' } },
      { key: 'd', header: 'التاريخ', render: r => day(r.date), x: { path: 'date', type: 'date' } },
      { key: 'r', header: 'السبب', sm: 'full', render: r => r.reason, x: { path: 'reason' } },
      { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', type: 'money', sum: true } },
      { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } }]} />
}
interface Lc { id: string; no: string; goodsReceiptIds: string[]; receipts: string[]; method: string; charges: { kind: string; vendor?: string | null; ref?: string | null; amount: number }[]; allocations: { goodsReceiptNo: string; description: string; basis: number; amount: number; toStock: number; toExpense: number }[]; total: number; date: string; status: string; statusLabel: string; note?: string | null; createdBy: string }
const METHOD: Record<string, string> = { Value: 'حسب القيمة', Qty: 'حسب الكمية', Weight: 'حسب الوزن' }
export function LandedCostsPage() {
  const meta = useMeta()
  const { run, busy } = useAct()
  const grns = useJ<Grn[]>('/api/purchasing/receipts')
  const [open, setOpen] = useState(false)
  const [charges, setCharges] = useState([{ kind: '', vendor: '', ref: '', amount: '' }])
  const [sel, setSel] = useState<string[]>([])
  return <>
    <ListPage<Lc> id="pur-landed" title="تكاليف الاستيراد والشحن" icon={ShipWheel} crumbs={C} subtitle="شحن وجمارك وتأمين تُوزّع على بنود الاستلام فتدخل تكلفة المخزون (وما صُرف منه يذهب للمصروف)."
      path="/api/purchasing/landed-costs" search={r => `${r.no} ${r.receipts.join(' ')}`} qPaths={['no']} statusPath="status" tabs={[{ key: 'Draft', label: 'مسودة' }, { key: 'Posted', label: 'مرحّل' }]}
      actions={meta.data?.can.purchase && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-landed">تكلفة جديدة</Button>}
      columns={[
        { key: 'no', header: 'المستند', sm: 'lead', render: r => <CellText strong main={r.no} sub={r.receipts.join('، ')} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'receipts[]', label: 'الاستلامات' }] },
        { key: 'd', header: 'التاريخ', render: r => day(r.date), x: { path: 'date', type: 'date' } },
        { key: 'c', header: 'البنود', render: r => <CellText main={r.charges.map(c => c.kind).join('، ')} sub={METHOD[r.method]} />, x: [{ path: 'charges[].kind', label: 'النوع' }, { path: 'method', label: 'التوزيع', map: METHOD }] },
        { key: 't', header: 'الإجمالي', num: true, render: r => sar(r.total), x: { path: 'total', type: 'money', sum: true } },
        { key: 's', header: 'الحالة', render: r => <>{<St s={r.status} label={r.statusLabel} />}{r.status === 'Draft' && meta.data?.can.purchase && <Button size="sm" loading={busy === r.id} onClick={e => { e.stopPropagation(); run(r.id, `/api/purchasing/landed-costs/${r.id}/post`, {}, 'رُحّلت التكلفة ووُزّعت.') }} data-act="post-landed">ترحيل</Button>}</>, x: { path: 'statusLabel', label: 'الحالة' } }]} />
    {open && meta.data && <FormModal id="landed-form" title="تكلفة استيراد / شحن" width={760} onClose={() => setOpen(false)} submit="حفظ" onSubmit={async f => !!(await run('lc', '/api/purchasing/landed-costs', {
      goodsReceiptIds: sel, method: fv(f, 'method'), date: fv(f, 'date'), note: fv(f, 'note'), charges: charges.filter(c => c.kind && c.amount).map(c => ({ kind: c.kind, vendor: c.vendor || null, ref: c.ref || null, amount: Number(c.amount) })),
    }, 'حُفظت التكلفة؛ رحّلها لتوزيعها.'))}>
      <Field label="الاستلامات" required><div className="pu-kpis">{grns.data?.filter(g => g.status === 'Posted').map(g => <label key={g.id} className="chip"><input type="checkbox" checked={sel.includes(g.id)} onChange={e => setSel(e.target.checked ? [...sel, g.id] : sel.filter(x => x !== g.id))} /> {g.no} · {g.supplier}</label>)}</div></Field>
      <div className="pu-grid"><Field label="طريقة التوزيع"><select name="method">{Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="التاريخ"><input name="date" type="date" defaultValue={today()} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></div>
      {charges.map((c, i) => <div className="pu-grid" key={i}>
        <Field label="النوع"><input list="lc-kinds" value={c.kind} onChange={e => setCharges(charges.map((x, j) => j === i ? { ...x, kind: e.target.value } : x))} maxLength={40} /></Field>
        <Field label="الجهة"><input value={c.vendor} onChange={e => setCharges(charges.map((x, j) => j === i ? { ...x, vendor: e.target.value } : x))} maxLength={150} /></Field>
        <Field label="المرجع"><input value={c.ref} onChange={e => setCharges(charges.map((x, j) => j === i ? { ...x, ref: e.target.value } : x))} maxLength={60} /></Field>
        <Field label="المبلغ"><input type="number" min={0.01} step="any" value={c.amount} onChange={e => setCharges(charges.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} /></Field></div>)}
      <datalist id="lc-kinds">{meta.data.landedKinds.map(k => <option key={k} value={k} />)}</datalist>
      <Button size="sm" variant="quiet" icon={Plus} onClick={() => setCharges([...charges, { kind: '', vendor: '', ref: '', amount: '' }])}>بند تكلفة</Button>
    </FormModal>}
  </>
}
export function MatchesPage() {
  return <ListPage<{ id: string; purchaseOrderId: string; purchaseOrderNo: string; supplier: string; supplierInvoiceNo: string; invoiceDate: string; subtotal: number; vat: number; total: number; matched: boolean; overrideReason?: string | null; by: string }>
    id="pur-matches" title="مطابقة فواتير الموردين" icon={Receipt} crumbs={C} subtitle="أمر الشراء ↔ الاستلام ↔ فاتورة المورد. تُسجّل من صفحة أمر الشراء."
    path="/api/purchasing/matches" search={r => `${r.supplierInvoiceNo} ${r.purchaseOrderNo} ${r.supplier}`} qPaths={['supplierInvoiceNo', 'purchaseOrderNo', 'supplier']} flag={r => !r.matched} columns={[
      { key: 'i', header: 'فاتورة المورد', sm: 'lead', render: r => <CellText strong main={r.supplierInvoiceNo} sub={r.supplier} />, x: [{ path: 'supplierInvoiceNo', label: 'الفاتورة' }, { path: 'supplier', label: 'المورد' }] },
      { key: 'p', header: 'أمر الشراء', render: r => <Link to={`/purchasing/orders/${r.purchaseOrderId}`}>{r.purchaseOrderNo}</Link>, x: { path: 'purchaseOrderNo' } },
      { key: 'd', header: 'التاريخ', render: r => day(r.invoiceDate), x: { path: 'invoiceDate', type: 'date' } },
      { key: 't', header: 'الإجمالي', num: true, render: r => <CellText mainNum main={sar(r.total)} sub={`ضريبة ${sar(r.vat)}`} />, x: [{ path: 'subtotal', label: 'قبل الضريبة', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }, { path: 'total', type: 'money', sum: true }] },
      { key: 's', header: 'المطابقة', render: r => r.matched ? <St s="Matched" label="مطابقة" /> : <St s="PriceVariance" label="بفروقات معتمدة" />, x: [{ path: 'matched', label: 'مطابقة', type: 'bool' }, { path: 'overrideReason', label: 'سبب القبول' }] }]} />
}

/* ── suppliers + KPIs + settings ────────────────────────────────────────── */
interface Sup { id: string; code: string; name: string; vatNo?: string | null; crNo?: string | null; contactName?: string | null; phone?: string | null; email?: string | null; address?: string | null; paymentDays: number; paymentTerms?: string | null; categories: string[]; approved: boolean; isActive: boolean; notes?: string | null; orders: number; ordersTotal: number }
export function SuppliersPage() {
  const meta = useMeta()
  const perf = useJ<{ supplierId: string; kpi: Kpi }[]>('/api/purchasing/reports/supplier-performance')
  const [edit, setEdit] = useState<Sup | 'new' | null>(null)
  const [settings, setSettings] = useState(false)
  const { run } = useAct()
  const k = (id: string) => perf.data?.find(p => p.supplierId === id)?.kpi
  const nav = useNavigate()
  return <>
    <ListPage<Sup> id="pur-suppliers" title="الموردون" icon={Handshake} crumbs={C} subtitle="بيانات الموردين وأداؤهم: الالتزام بالموعد، نسبة المرفوض، المرتجعات ومطابقة الفواتير."
      path="/api/purchasing/suppliers" search={s => `${s.code} ${s.name} ${s.vatNo ?? ''} ${s.contactName ?? ''}`} qPaths={['code', 'name', 'vatNo']}
      actions={<>{meta.data?.can.approve && <Button variant="quiet" icon={Settings2} onClick={() => setSettings(true)} data-act="settings">حدود الاعتماد والسماحية</Button>}
        {meta.data?.can.purchase && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')} data-act="new-supplier">مورد جديد</Button>}</>}
      columns={[
        { key: 'n', header: 'المورد', sm: 'lead', render: s => <CellText strong main={meta.data?.can.purchase ? <a href="#" onClick={e => { e.preventDefault(); setEdit(s) }}>{s.name}</a> : s.name} sub={<span className="num">{s.code}{s.vatNo ? ` · ${s.vatNo}` : ''}</span>} />, x: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'المورد' }, { path: 'vatNo', label: 'الرقم الضريبي' }] },
        { key: 'c', header: 'التواصل', sm: 'hide', render: s => <CellText main={s.contactName ?? '—'} sub={s.phone ?? undefined} />, x: [{ path: 'contactName', label: 'المسؤول' }, { path: 'phone', label: 'الجوال' }, { path: 'email', label: 'البريد' }] },
        { key: 'p', header: 'السداد', render: s => `${s.paymentDays} يوم`, x: { path: 'paymentDays', label: 'أيام السداد', type: 'int' } },
        { key: 'o', header: 'الأوامر', num: true, render: s => <CellText mainNum main={n2(s.orders)} sub={sar(s.ordersTotal)} />, x: [{ path: 'orders', type: 'int' }, { path: 'ordersTotal', label: 'قيمة الأوامر', type: 'money', sum: true }] },
        { key: 'k', header: 'الأداء', render: s => { const x = k(s.id); return x ? <CellText main={`بالموعد ${pct(x.onTimePct)} · مرفوض ${pct(x.rejectPct)}`} sub={`ترسية ${x.awarded}/${x.quotes} · مطابقة ${pct(x.invoiceMatchPct)}`} /> : '—' }, x: false },
        { key: 's', header: 'الحالة', render: s => !s.isActive ? <St s="Cancelled" label="موقوف" /> : s.approved ? <St s="Approved" label="معتمد" /> : <St s="Draft" label="غير معتمد" />, x: [{ path: 'approved', label: 'معتمد', type: 'bool' }, { path: 'isActive', label: 'نشط', type: 'bool' }] }]} />
    {edit && <FormModal id="supplier-form" title={edit === 'new' ? 'مورد جديد' : `تعديل «${edit.name}»`} width={720} onClose={() => setEdit(null)} onSubmit={async f => {
      const s = edit === 'new' ? null : edit
      return !!(await run('sup', s ? `/api/purchasing/suppliers/${s.id}` : '/api/purchasing/suppliers', { code: fv(f, 'code'), name: fv(f, 'name'), vatNo: fv(f, 'vatNo'), crNo: fv(f, 'crNo'), contactName: fv(f, 'contactName'), phone: fv(f, 'phone'), email: fv(f, 'email'), address: fv(f, 'address'),
        paymentDays: fn(f, 'paymentDays') ?? 0, paymentTerms: fv(f, 'paymentTerms'), categories: String(f.get('categories') ?? '').split(/[,،]+/).map(x => x.trim()).filter(Boolean), approved: f.get('approved') === 'on', isActive: f.get('isActive') === 'on', notes: fv(f, 'notes') }, 'حُفظ المورد.', s ? 'PUT' : 'POST'))
    }}>{(() => { const s = edit === 'new' ? null : edit; return <>
      <div className="pu-grid">
        <Field label="الرمز" required><input name="code" required maxLength={20} defaultValue={s?.code} dir="ltr" /></Field><Field label="الاسم" required><input name="name" required minLength={2} maxLength={150} defaultValue={s?.name} /></Field>
        <Field label="الرقم الضريبي" hint="15 رقمًا يبدأ وينتهي بـ 3"><input name="vatNo" maxLength={15} pattern="3[0-9]{13}3" defaultValue={s?.vatNo ?? ''} dir="ltr" /></Field><Field label="السجل التجاري"><input name="crNo" maxLength={20} defaultValue={s?.crNo ?? ''} dir="ltr" /></Field>
        <Field label="المسؤول"><input name="contactName" maxLength={100} defaultValue={s?.contactName ?? ''} /></Field><Field label="الجوال"><input name="phone" maxLength={30} defaultValue={s?.phone ?? ''} dir="ltr" /></Field>
        <Field label="البريد"><input name="email" type="email" maxLength={150} defaultValue={s?.email ?? ''} dir="ltr" /></Field><Field label="أيام السداد"><input name="paymentDays" type="number" min={0} max={365} defaultValue={s?.paymentDays ?? 30} /></Field>
        <Field label="شروط السداد"><input name="paymentTerms" maxLength={200} defaultValue={s?.paymentTerms ?? ''} /></Field><Field label="الفئات" hint="مفصولة بفاصلة"><input name="categories" defaultValue={s?.categories.join('، ') ?? ''} /></Field>
        <div className="wide"><Field label="العنوان"><input name="address" maxLength={300} defaultValue={s?.address ?? ''} /></Field></div>
        <div className="wide"><Field label="ملاحظات"><input name="notes" maxLength={500} defaultValue={s?.notes ?? ''} /></Field></div></div>
      <div className="sg-actions"><Field label="معتمد" inline><input type="checkbox" name="approved" defaultChecked={s?.approved ?? true} /></Field><Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={s?.isActive ?? true} /></Field></div>
      {s && <Button variant="quiet" onClick={() => nav(`/purchasing/orders`)}>أوامر الشراء</Button>}</> })()}
    </FormModal>}
    {settings && meta.data && <FormModal id="pur-settings" title="حدود الاعتماد وسماحية المطابقة" onClose={() => setSettings(false)} onSubmit={async f => !!(await run('set', '/api/purchasing/settings', {
      approvalLevels: fv(f, 'levels') ?? '', pricePct: (fn(f, 'pricePct') ?? 0) / 100, priceAbs: fn(f, 'priceAbs') ?? 0, qtyPct: (fn(f, 'qtyPct') ?? 0) / 100 }, 'حُفظت الإعدادات.', 'PUT'))}>
      <Field label="حدود الاعتماد (ر.س)" hint="مثل 10000, 50000: أمر فوق 10,000 يحتاج معتمدَين، وفوق 50,000 ثلاثة (أشخاص مختلفون)"><input name="levels" defaultValue={meta.data.approvalLevels.join(', ')} dir="ltr" /></Field>
      <div className="pu-grid"><Field label="سماحية السعر %"><input name="pricePct" type="number" min={0} max={50} step="any" defaultValue={meta.data.tolerance.pricePct * 100} /></Field>
        <Field label="سماحية السعر (ر.س للوحدة)"><input name="priceAbs" type="number" min={0} step="any" defaultValue={meta.data.tolerance.priceAbs} /></Field>
        <Field label="سماحية الكمية %"><input name="qtyPct" type="number" min={0} max={50} step="any" defaultValue={meta.data.tolerance.qtyPct * 100} /></Field></div>
    </FormModal>}
    {perf.data && <Card flush title="مؤشرات أداء الموردين">
      <DataTable className="ds-table stack" rows={perf.data as (Sup & { supplierId: string; kpi: Kpi })[]} rowKey={r => r.supplierId} columns={[
        { key: 'n', header: 'المورد', sm: 'lead', render: r => (r as unknown as { name: string }).name }, { key: 'o', header: 'الأوامر', num: true, render: r => `${r.kpi.orders} (${sar(r.kpi.ordersValue)})` },
        { key: 't', header: 'بالموعد', num: true, render: r => pct(r.kpi.onTimePct) }, { key: 'l', header: 'متوسط التوريد', num: true, render: r => r.kpi.avgLeadDays == null ? '—' : `${n2(r.kpi.avgLeadDays)} يوم` },
        { key: 'r', header: 'المرفوض', num: true, render: r => pct(r.kpi.rejectPct) }, { key: 'rv', header: 'المرتجعات', num: true, render: r => sar(r.kpi.returnsValue) },
        { key: 'q', header: 'العروض / الترسية', num: true, render: r => `${r.kpi.quotes} / ${r.kpi.awarded}` }, { key: 'm', header: 'مطابقة الفواتير', num: true, render: r => pct(r.kpi.invoiceMatchPct) }]} empty={<EmptyState title="لا بيانات." />} />
    </Card>}
  </>
}
