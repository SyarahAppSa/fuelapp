// «المشاريع والمقاولات»: progress certificates («المستخلصات») reviewed line by line by the owner / consultant, change orders («أوامر التغيير»)
// with their attachment and approval, and the contract items («بنود عقد المشروع») with what is approved and remaining.
// Contractor side = Sales: Edit (change orders also Ops: Edit); reviewer = Approve: Edit. The server enforces both; the buttons follow them.
// Items are per trip, per litre, lump-sum («مقطوع», claimed by cumulative %) or measured («بالكمية», claimed by cumulative quantity). An approved
// certificate becomes one customer invoice (Costs: Edit) and exports to Excel in the customer's format (Export: Edit).
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, ClipboardCheck, FilePlus2, FileText, GitCompareArrows, Gauge, HardHat, History, ListChecks, Paperclip, Plus, Receipt, RotateCcw, Send, Undo2, Upload, Wallet } from 'lucide-react'
import { api, can, download, post, upload } from '../api'
import { useMe } from '../App'
import { useToast } from '../ds'
import {
  AsidePanel, Badge, Button, Card, CellText, Collapsible, DataTable, DateCell, DetailLayout, EmptyState, FactList, Field, ListCard, Modal, PageHeader, SearchInput,
  StatStrip, StatTile, StatusTabs, Toolbar, shortDate, useDebounced, DocExport, ExportButton, filterText, type Column, type Tone,
} from '../ds'
import { TripLink } from '../ui'
import './projects.css'
import { CERT_FIELDS, CERT_SHEETS, CERT_STATUS, CERT_X, CO_FIELDS, CO_SHEETS, CO_STATUS, CO_X } from '../projectsX'

// ── types (as the API returns them) ─────────────────────────────────────────────────────────────────────────────
interface Totals { claimed: number; approved: number; pending: number; underReview: number; returned: number; notSent: number; beforeChanges: number; changeOrders: number; afterChanges: number; approvedChangeOrders: number }
interface CertSummary {
  id: string; no: string; contractId: string; contractNo?: string; contractTitle?: string; customer?: string; periodFrom: string; periodTo: string; status: string; statusLabel: string
  reviewerName?: string; reviewerOrg?: string; notes?: string; createdAt: string; createdBy?: string; submittedAt?: string
  lines: number; approvedLines: number; returnedLines: number; reviewLines: number; totals: Totals; invoice?: CertInvoice | null
}
export interface CertInvoice { id: string; no: string; status: 'Draft' | 'Issued'; statusLabel: string; subtotal: number; vat: number; total: number; collected: number; createdAt: string; issuedAt?: string }
interface TrailEvent { at: string; action: string; note?: string; qty?: number; amount?: number; by: string; onBehalfOf?: string; byRole?: string; line?: string; lineId?: string }
interface CertLine {
  id: string; lineNo: number; contractItemId: string; kind: 'Trip' | 'ChangeOrder' | 'Progress'; tripId?: string; changeOrderId?: string; ref: string; description: string; workDate?: string
  qty: number; unitPrice: number; amount: number; status: 'Draft' | 'Submitted' | 'Approved' | 'Returned'; statusLabel: string; approvedQty?: number; approvedAmount?: number
  returnReason?: string; correction?: string; linkedChangeOrderId?: string; linkedChangeOrderNo?: string; round: number; decidedAt?: string; decidedBy?: string; decidedRole?: string; prevProgress?: number; cumProgress?: number; trail: TrailEvent[]
}
interface ItemView {
  id: string; contractId: string; code: string; description: string; unit: string; unitLabel: string; unitPrice: number; qty: number; value: number; siteId?: string; site?: string; product?: string
  sortOrder: number; isActive: boolean; approvedQty: number; approvedAmount: number; underReviewQty: number; returnedQty: number; draftQty: number; remaining: number; overrun: number; changeOrdersApproved: number
  unitName?: string; progress?: number | null; progressCap?: number | null; openClaim?: { id: string; certificateId: string; cumProgress: number; status: string; statusLabel: string } | null
}
interface CertDetail {
  certificate: CertSummary; contract: { id: string; no: string; title: string; customerName: string }; submittedBy?: string
  groups: { item: ItemView; lines: CertLine[]; totals: Totals }[]; trail: TrailEvent[]; canEdit: boolean; invoiceable: boolean
}
interface Candidate { kind: 'Trip' | 'ChangeOrder'; id: string; ref: string; itemId?: string; item?: string; description: string; workDate: string; qty?: number; unitPrice: number; amount?: number; certifiedIn?: string; problem?: string; available: boolean }
interface ContractRow { id: string; no: string; customerId: string; customerName: string; title: string; from: string; to?: string; status: string; statusLabel: string; inForce: boolean }
export interface ChangeOrder {
  id: string; no: string; kind: 'Site' | 'Quantity' | 'Scope'; kindLabel: string; title: string; contractId?: string; contractNo?: string; contractItemId?: string; item?: string
  orderId?: string; orderNo?: string; tripId?: string; tripNo?: string; tripStatus?: string; originalValue: string; newValue: string; priceImpact: number; scheduleDays?: number; newDate?: string
  reason: string; status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected'; statusLabel: string; createdAt: string; createdBy?: string; submittedAt?: string; submittedBy?: string
  decidedAt?: string; decidedBy?: string; decidedRole?: string; decisionNote?: string; effect?: string; effectNote?: string; files: number; certificate?: { id: string; no: string; statusLabel: string } | null
}
interface Lookups { sites: { id: string; name: string; site: string; project?: string }[]; orders: { id: string; no: string; customerName: string; site: string; qtyRequested: number; contractItemId?: string; trips: { id: string; no: string; status: string; site?: string; qtyRequested: number }[] }[] }

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────
const money = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const qtyText = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 3 })
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v))
const CERT_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Returned: 'crit', PartiallyApproved: 'info', Approved: 'ok' }
const LINE_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Returned: 'crit', Approved: 'ok' }
const CO_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Approved: 'ok', Rejected: 'muted' }
const Chip = ({ tone, value, children }: { tone: Tone; value: string; children: ReactNode }) => <Badge tone={tone} dot data-status={value}>{children}</Badge>
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
const monthStart = () => today().slice(0, 8) + '01'

function useRoles() {
  const { data: me } = useMe()
  return { me, contractor: can(me, 'Sales', 'Edit'), changeEditor: can(me, 'Sales', 'Edit') || can(me, 'Ops', 'Edit'), reviewer: can(me, 'Approve', 'Edit'),
    billing: can(me, 'Costs', 'Edit'), exporter: can(me, 'Export', 'Edit') }
}
const isProgressUnit = (u: string) => u === 'Lump' || u === 'Measured'
/** «30%» for a lump-sum item, «200 م³» for a measured one. */
const progText = (item: Pick<ItemView, 'unit' | 'unitLabel'>, v?: number | null) => v == null ? '—' : item.unit === 'Lump' ? `${qtyText(v)}%` : `${qtyText(v)} ${item.unitLabel}`
/** Who decided: the consultant's own account in its portal, or staff (possibly on behalf of the reviewer). */
const roleNote = (role?: string, onBehalfOf?: string) => role === 'Consultant' ? ' (الاستشاري — من بوابته)' : onBehalfOf ? ` عن ${onBehalfOf}` : ''

/** Runs a server action, shows the toast, refreshes. */
function useRun(after?: () => void) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setError('')
    try { await fn(); toast({ tone: 'ok', text: ok }); after?.() } catch (e) { setError((e as Error).message); toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  return { run, busy, error, clear: () => setError('') }
}

function TotalsStrip({ t, lines }: { t: Totals; lines?: string }) {
  return (
    <StatStrip label="مبالغ المستخلص" min={160}>
      <StatTile label="المطالب به" value={money(t.claimed)} unit="ر.س" sub={lines} data-total="claimed" />
      <StatTile label="المعتمد" value={money(t.approved)} unit="ر.س" tone="ok" icon={CircleCheck} data-total="approved" />
      <StatTile label="المعلّق" value={money(t.pending)} unit="ر.س" tone={t.pending > 0 ? 'warn' : ''} sub={`قيد المراجعة ${money(t.underReview)} · مُعاد ${money(t.returned)}${t.notSent ? ` · لم يُرسل ${money(t.notSent)}` : ''}`} data-total="pending" />
      <StatTile label="قبل أوامر التغيير" value={money(t.beforeChanges)} unit="ر.س" data-total="before" />
      <StatTile label="بعد أوامر التغيير" value={money(t.afterChanges)} unit="ر.س" tone="info" sub={`أوامر التغيير ${signed(t.changeOrders)}`} data-total="after" />
    </StatStrip>
  )
}

// ═════════════════════════════════════ «المستخلصات» ═════════════════════════════════════
export function CertificatesList() {
  const nav = useNavigate()
  const { contractor } = useRoles()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 350)
  const all = useQuery({ queryKey: ['certificates', dq], queryFn: () => api<CertSummary[]>(`/api/certificates?q=${encodeURIComponent(dq)}`) })
  const rows = (all.data ?? []).filter(r => !status || r.status === status)
  const count = (s: string) => (all.data ?? []).filter(r => r.status === s).length
  const [creating, setCreating] = useState(false)
  const cols: Column<CertSummary>[] = [
    { key: 'no', header: 'المستخلص', sm: 'lead', render: r => <CellText main={<Link to={`/projects/certificates/${r.id}`} className="num">{r.no}</Link>} sub={`${r.contractNo ?? ''} · ${r.customer ?? ''}`} /> },
    { key: 'period', header: 'الفترة', render: r => <span className="num">{r.periodFrom} ← {r.periodTo}</span> },
    { key: 'rev', header: 'المراجع', render: r => <CellText main={r.reviewerName ?? '—'} sub={r.reviewerOrg} /> },
    { key: 'st', header: 'الحالة', render: r => <Chip tone={CERT_TONE[r.status]} value={r.status}>{r.statusLabel}</Chip> },
    { key: 'lines', header: 'البنود', num: true, render: r => <span title="معتمد / الكل">{r.approvedLines}/{r.lines}{r.returnedLines ? <Badge tone="crit">{r.returnedLines} مُعاد</Badge> : null}</span> },
    { key: 'claimed', header: 'المطالب به', num: true, render: r => money(r.totals.claimed) },
    { key: 'approved', header: 'المعتمد', num: true, render: r => <b>{money(r.totals.approved)}</b> },
    { key: 'pending', header: 'المعلّق', num: true, render: r => money(r.totals.pending) },
    { key: 'inv', header: 'الفاتورة', render: r => r.invoice ? <CellText main={<span className="num">{r.invoice.no}</span>} sub={r.invoice.statusLabel} /> : <span className="sub">—</span> },
  ]
  const tabs = [{ key: '', label: 'الكل', count: all.data?.length }, ...['Draft', 'Submitted', 'Returned', 'PartiallyApproved', 'Approved'].map(s => ({
    key: s, label: { Draft: 'مسودة', Submitted: 'قيد المراجعة', Returned: 'مُعاد للاستكمال', PartiallyApproved: 'معتمد جزئيًا', Approved: 'معتمد' }[s]!, count: count(s), tone: s === 'Returned' && count(s) ? 'crit' as const : undefined,
  }))]
  return (
    <div className="pj">
      <PageHeader title="المستخلصات" icon={ClipboardCheck} subtitle="مستخلصات إنجاز النقل لعقود المشاريع: ما نُفّذ، وما اعتمده المالك أو الاستشاري، وما بقي معلّقًا وسببه."
        actions={contractor && <Button variant="primary" icon={FilePlus2} onClick={() => setCreating(true)}>مستخلص جديد</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" items={tabs} value={status} onChange={setStatus} />}
        toolbar={<Toolbar end={<><span className="ds-count num">{rows.length}</span>
          <ExportButton title="المستخلصات" path={`/api/certificates?q=${encodeURIComponent(dq)}`} columns={CERT_X} where={status ? { eq: { status: [status] } } : undefined}
            filters={filterText([['الحالة', CERT_STATUS[status]], ['بحث', dq]])} /></>}><SearchInput name="q" placeholder="رقم المستخلص أو المراجع" value={q} onChange={e => setQ(e.target.value)} /></Toolbar>}>
        <DataTable className="ds-table stack" columns={cols} rows={all.data ? rows : undefined} rowKey={r => r.id} loading={all.isLoading} error={all.error}
          onRowClick={r => nav(`/projects/certificates/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no })}
          empty={<EmptyState icon={ClipboardCheck} title="لا توجد مستخلصات" text="أنشئ مستخلصًا لعقد مشروع: يجمع النظام الرحلات المعتمدة وأوامر التغيير غير المدرجة في الفترة." />} />
      </ListCard>
      {creating && <NewCertificate onClose={() => setCreating(false)} onCreated={id => nav(`/projects/certificates/${id}`)} />}
    </div>
  )
}

function NewCertificate({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const contracts = useQuery({ queryKey: ['contracts'], queryFn: () => api<ContractRow[]>('/api/contracts') })
  const [contractId, setContractId] = useState('')
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const cand = useQuery({ queryKey: ['cert-candidates', contractId, from, to], enabled: !!contractId && !!from && !!to,
    queryFn: () => api<Candidate[]>(`/api/certificates/candidates?contractId=${contractId}&from=${from}&to=${to}`) })
  const items = useQuery({ queryKey: ['contract-items', contractId], enabled: !!contractId, queryFn: () => api<ItemsResp>(`/api/contracts/${contractId}/items`) })
  const progressItems = items.data?.items.filter(i => i.isActive && isProgressUnit(i.unit)) ?? []
  const r = useRun()
  const avail = cand.data?.filter(c => c.available) ?? []
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    r.run(async () => {
      const d = await post<CertDetail>('/api/certificates', { contractId, periodFrom: from, periodTo: to, reviewerName: f.get('reviewerName') || null, reviewerOrg: f.get('reviewerOrg') || null, notes: f.get('notes') || null })
      onCreated(d.certificate.id)
    }, 'أُنشئ المستخلص')
  }
  return (
    <Modal open onClose={onClose} title="مستخلص جديد" width={640}
      actions={<><Button type="submit" form="cert-new" variant="primary" loading={r.busy} disabled={!contractId || (avail.length === 0 && progressItems.length === 0)}>إنشاء المستخلص</Button><Button onClick={onClose}>إلغاء</Button></>}>
      <form id="cert-new" onSubmit={submit} className="ds-stack" aria-label="مستخلص جديد">
        <div className="ds-form-grid">
          <Field label="عقد المشروع" required><select name="contractId" required value={contractId} onChange={e => setContractId(e.target.value)}>
            <option value="">— اختر العقد —</option>{contracts.data?.map(c => <option key={c.id} value={c.id}>{c.no} · {c.title} · {c.customerName}</option>)}</select></Field>
          <Field label="من" required><input type="date" name="from" value={from} onChange={e => setFrom(e.target.value)} required /></Field>
          <Field label="إلى" required><input type="date" name="to" value={to} min={from} onChange={e => setTo(e.target.value)} required /></Field>
          <Field label="المراجع (المالك أو الاستشاري)" hint="يمكن تحديده عند الإرسال"><input name="reviewerName" maxLength={150} /></Field>
          <Field label="جهة المراجع"><input name="reviewerOrg" maxLength={150} /></Field>
          <Field label="ملاحظات"><input name="notes" maxLength={1000} /></Field>
        </div>
        {contractId && <div className="pj-preview" data-available={avail.length}>
          <b>الأعمال المنفذة في الفترة:</b> {cand.isLoading ? 'جارٍ الحساب…' : <>
            <span className="num">{avail.length}</span> متاحة للإدراج بمبلغ <span className="num">{money(avail.reduce((s, c) => s + (c.amount ?? 0), 0))}</span>
            {cand.data && cand.data.length > avail.length && <> · <span className="sub">{cand.data.filter(c => c.certifiedIn).length} مدرجة في مستخلص سابق{cand.data.some(c => c.problem) ? ` · ${cand.data.filter(c => c.problem && !c.certifiedIn).length} بلا بند مطابق` : ''}</span></>}</>}
          {cand.data?.filter(c => c.problem && !c.certifiedIn).slice(0, 4).map(c => <div key={c.id} className="sub">{c.ref}: {c.problem}</div>)}
          {progressItems.length > 0 && <div className="sub">بنود بنسبة الإنجاز أو بالكمية ({progressItems.map(i => i.code).join('، ')}): تُضاف مطالبتها التراكمية من صفحة المستخلص بعد إنشائه.</div>}
        </div>}
        {r.error && <div className="err" role="alert">{r.error}</div>}
      </form>
    </Modal>
  )
}

export function CertificateView() {
  const { id = '' } = useParams()
  const { contractor, reviewer, billing } = useRoles()
  const q = useQuery({ queryKey: ['certificate', id], queryFn: () => api<CertDetail>(`/api/certificates/${id}`) })
  const contractId = q.data?.certificate.contractId
  const items = useQuery({ queryKey: ['contract-items', contractId], enabled: !!contractId && contractor, queryFn: () => api<ItemsResp>(`/api/contracts/${contractId}/items`) })
  const r = useRun(() => { q.refetch(); items.refetch() })
  const [claiming, setClaiming] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const [returning, setReturning] = useState<CertLine | null>(null)
  const [partial, setPartial] = useState<CertLine | null>(null)
  const [fixing, setFixing] = useState<CertLine | null>(null)
  const [sending, setSending] = useState(false)
  const [addingCo, setAddingCo] = useState(false)
  if (q.isLoading) return <div className="pj"><PageHeader title="المستخلص" icon={ClipboardCheck} /><Card><EmptyState title="جارٍ التحميل…" /></Card></div>
  if (q.error || !q.data) return <div className="pj"><PageHeader title="المستخلص" icon={ClipboardCheck} /><div className="err" role="alert">{(q.error as Error)?.message}</div></div>
  const d = q.data, c = d.certificate
  const lines = d.groups.flatMap(g => g.lines)
  const drafts = lines.filter(l => l.status === 'Draft').length
  const underReview = lines.filter(l => l.status === 'Submitted')
  const decide = (body: object, ok: string) => r.run(() => post(`/api/certificates/${id}/decide`, body), ok)
  const approveAll = () => decide({ lines: underReview.map(l => ({ lineId: l.id, approve: true })) }, `اعتُمد ${underReview.length} بندًا`)
  const progressItems = items.data?.items.filter(i => i.isActive && isProgressUnit(i.unit)) ?? []
  const inv = c.invoice

  const cols: Column<CertLine>[] = [
    { key: 'ref', header: 'التنفيذ', sm: 'lead', render: l => <CellText main={<span className="num">{l.kind === 'ChangeOrder' ? <Link to={`/projects/change-orders/${l.changeOrderId}`}>{l.ref}</Link> : l.kind === 'Trip' && l.tripId ? <TripLink id={l.tripId} no={l.ref} /> : l.ref}</span>}
      sub={l.kind === 'ChangeOrder' ? 'أمر تغيير' : l.kind === 'Progress' ? 'مطالبة إنجاز تراكمية' : l.workDate} /> },
    { key: 'desc', header: 'الوصف', wrap: true, sm: 'full', render: l => <div className="pj-desc">{l.description}
      {l.returnReason && <div className="pj-reason" data-reason>{l.status === 'Approved' ? 'ملاحظة الاعتماد: ' : 'سبب الإرجاع: '}{l.returnReason}</div>}
      {l.correction && <div className="pj-fix">الاستكمال: {l.correction}{l.linkedChangeOrderNo && <> · <Link to={`/projects/change-orders/${l.linkedChangeOrderId}`}>{l.linkedChangeOrderNo}</Link></>}</div>}</div> },
    { key: 'qty', header: 'الكمية', num: true, render: l => qtyText(l.qty) },
    { key: 'amount', header: 'المبلغ', num: true, render: l => money(l.amount) },
    { key: 'st', header: 'الحالة', render: l => <CellText main={<Chip tone={LINE_TONE[l.status]} value={l.status}>{l.statusLabel}</Chip>} sub={l.decidedBy ? `${l.decidedBy}${roleNote(l.decidedRole)} · ${shortDate(l.decidedAt)}` : l.round > 1 ? `الجولة ${l.round}` : undefined} /> },
    { key: 'ok', header: 'المعتمد', num: true, render: l => l.approvedAmount != null ? <b>{money(l.approvedAmount)}</b> : '—' },
    { key: 'act', header: <span className="sr">إجراء</span>, smLabel: 'إجراء', render: l => <div className="pj-acts">
      {reviewer && l.status === 'Submitted' && <>
        <Button size="sm" variant="primary" icon={CircleCheck} data-act="approve" disabled={r.busy} onClick={() => decide({ lines: [{ lineId: l.id, approve: true }] }, `اعتُمد ${l.ref}`)}>اعتماد</Button>
        <Button size="sm" icon={Undo2} data-act="return" onClick={() => setReturning(l)}>إعادة</Button>
        {l.qty > 1 && <Button size="sm" variant="quiet" onClick={() => setPartial(l)}>جزئي</Button>}</>}
      {contractor && l.status === 'Returned' && !inv && <Button size="sm" variant="primary" icon={RotateCcw} data-act="fix" onClick={() => setFixing(l)}>استكمال وإعادة إرسال</Button>}
      {contractor && l.status === 'Returned' && inv && <Button size="sm" icon={Undo2} data-act="release" title="المستخلص مفوتر: يُسحب البند المُعاد ليُدرج في مستخلص لاحق"
        onClick={() => r.run(() => api(`/api/certificates/${id}/lines/${l.id}`, { method: 'DELETE' }), `سُحب ${l.ref} لمستخلص لاحق`)}>سحب لمستخلص لاحق</Button>}
      {contractor && l.status === 'Draft' && <Button size="sm" variant="quiet" data-act="remove" onClick={() => r.run(() => api(`/api/certificates/${id}/lines/${l.id}`, { method: 'DELETE' }), `حُذف ${l.ref}`)}>حذف</Button>}
    </div> },
  ]
  return (
    <div className="pj">
      <PageHeader title={`المستخلص ${c.no}`} icon={ClipboardCheck} crumbs={[{ label: 'المستخلصات', to: '/projects/certificates' }]}
        chips={<Chip tone={CERT_TONE[c.status]} value={c.status}>{c.statusLabel}</Chip>}
        subtitle={<>العقد <Link to={`/contracts/${c.contractId}?tab=items`}>{d.contract.no}</Link> · {d.contract.title} · {d.contract.customerName} · الفترة <span className="num">{c.periodFrom} ← {c.periodTo}</span></>}
        actions={<>
          {contractor && d.canEdit && drafts > 0 && <Button variant="primary" icon={Send} data-act="submit" onClick={() => setSending(true)}>إرسال للمراجعة ({drafts})</Button>}
          {reviewer && underReview.length > 1 && <Button variant="primary" icon={ListChecks} data-act="approve-all" loading={r.busy} onClick={approveAll}>اعتماد كل البنود قيد المراجعة ({underReview.length})</Button>}
          {contractor && d.canEdit && <Button icon={GitCompareArrows} data-act="add-co" onClick={() => setAddingCo(true)}>إضافة أمر تغيير</Button>}
          {contractor && d.canEdit && progressItems.length > 0 && <Button icon={Gauge} data-act="progress" onClick={() => setClaiming(true)}>مطالبة بنسبة الإنجاز</Button>}
          {contractor && d.canEdit && <Button variant="quiet" icon={Plus} onClick={() => r.run(() => post(`/api/certificates/${id}/collect`), 'أُضيفت الأعمال الجديدة')}>جمع الأعمال الجديدة</Button>}
          {billing && d.invoiceable && <Button variant="primary" icon={Receipt} data-act="invoice" loading={r.busy}
            onClick={() => r.run(() => post(`/api/certificates/${id}/invoice`), 'أُنشئت مسودة فاتورة المستخلص')}>إنشاء الفاتورة</Button>}
          <DocExport title="المستخلص" no={c.no} path={`/api/certificates/${id}`} href={`/api/certificates/${id}/export`} data={d} fields={CERT_FIELDS} sheets={CERT_SHEETS} date={c.periodTo} pdf={`/api/certificates/${id}/pdf`} />
        </>} />
      <TotalsStrip t={c.totals} lines={`${c.approvedLines} معتمد من ${c.lines} بندًا`} />
      <DetailLayout
        main={<>
          {d.groups.map(g => (
            <Card key={g.item.id} flush title={`${g.item.code} — ${g.item.description}`} icon={HardHat} data-item={g.item.code}
              sub={g.item.progress != null
                ? <span className="pj-itemsub">{g.item.unit === 'Lump' ? <>مقطوع بقيمة <span className="num">{money(g.item.value)}</span></> : <>{g.item.unitLabel} × <span className="num">{money(g.item.unitPrice)}</span> · المتعاقد <span className="num">{qtyText(g.item.qty)}</span></>} · الإنجاز المعتمد <b className="num" data-progress={g.item.progress}>{progText(g.item, g.item.progress)}</b> من <span className="num">{progText(g.item, g.item.progressCap)}</span></span>
                : <span className="pj-itemsub">{g.item.unitLabel} × <span className="num">{money(g.item.unitPrice)}</span> · المتعاقد <span className="num">{qtyText(g.item.qty)}</span> · المعتمد حتى الآن <b className="num">{qtyText(g.item.approvedQty)}</b> · المتبقي <b className="num" data-remaining={g.item.remaining}>{qtyText(g.item.remaining)}</b>{g.item.overrun > 0 && <Badge tone="warn">تجاوز {qtyText(g.item.overrun)}</Badge>}</span>}>
              <DataTable className="ds-table stack" columns={cols} rows={g.lines} rowKey={l => l.id} rowAttrs={l => ({ 'data-ref': l.ref, 'data-status': l.status })}
                rowClass={l => l.status === 'Returned' ? 'flag' : l.status === 'Submitted' ? 'warnrow' : undefined} />
              <div className="pj-gtot"><span>المطالب <b className="num">{money(g.totals.claimed)}</b></span><span>المعتمد <b className="num">{money(g.totals.approved)}</b></span><span>المعلّق <b className="num">{money(g.totals.pending)}</b></span></div>
            </Card>))}
          <Collapsible title="سجل الاعتماد" icon={History} count={d.trail.length} open>
            <ol className="pj-trail" aria-label="سجل الاعتماد">
              {d.trail.map((e, i) => <li key={i} data-action={e.action}>
                <span className="pj-trail-t num">{shortDate(e.at)}</span>
                <span><b>{e.action}</b>{e.line && <> · <span className="num">{e.line}</span></>}{e.amount != null && <> · <span className="num">{money(e.amount)}</span></>}
                  <span className="sub"> — {e.by}{roleNote(e.byRole, e.onBehalfOf)}</span>{e.note && <div className="sub">{e.note}</div>}</span>
              </li>)}
            </ol>
          </Collapsible>
        </>}
        aside={<>
          <InvoicePanel cert={c} invoiceable={d.invoiceable} billing={billing} busy={r.busy}
            onIssue={() => inv && r.run(() => post(`/api/invoices/${inv.id}/issue`), `صدرت الفاتورة ${inv.no}`)} onCollect={() => setCollecting(true)} />
          <AsidePanel title="المستخلص">
            <FactList items={[
              { k: 'العقد', v: <Link to={`/contracts/${c.contractId}?tab=items`}>{d.contract.no}</Link> },
              { k: 'المراجع', v: c.reviewerName ? `${c.reviewerName}${c.reviewerOrg ? ` — ${c.reviewerOrg}` : ''}` : 'لم يُحدد' },
              { k: 'أنشأه', v: `${c.createdBy ?? ''} · ${shortDate(c.createdAt)}` },
              !!c.submittedAt && { k: 'أرسله', v: `${d.submittedBy ?? ''} · ${shortDate(c.submittedAt)}` },
              !!c.notes && { k: 'ملاحظات', v: c.notes },
            ]} />
          </AsidePanel>
          <AsidePanel title="الخلاصة">
            <FactList items={[
              { k: 'المعتمد', v: <b className="num" data-sum="approved">{money(c.totals.approved)}</b> },
              { k: 'قيد المراجعة', v: <span className="num">{money(c.totals.underReview)}</span> },
              { k: 'مُعاد للاستكمال', v: <span className="num">{money(c.totals.returned)}</span> },
              { k: 'قبل التغيير', v: <span className="num">{money(c.totals.beforeChanges)}</span> },
              { k: 'أوامر التغيير', v: <span className="num">{signed(c.totals.changeOrders)}</span> },
              { k: 'بعد التغيير', v: <b className="num" data-sum="after">{money(c.totals.afterChanges)}</b> },
            ]} />
          </AsidePanel>
        </>} />

      {returning && <ReasonModal title={`إعادة ${returning.ref} للاستكمال`} label="سبب الإرجاع" busy={r.busy} onClose={() => setReturning(null)}
        onSubmit={reason => { decide({ lines: [{ lineId: returning.id, approve: false, reason }] }, `أُعيد ${returning.ref} للاستكمال`); setReturning(null) }} />}
      {partial && <PartialModal line={partial} busy={r.busy} onClose={() => setPartial(null)}
        onSubmit={(qty, reason) => { decide({ lines: [{ lineId: partial.id, approve: true, approvedQty: qty, reason }] }, `اعتُمد ${partial.ref} جزئيًا`); setPartial(null) }} />}
      {fixing && <FixModal line={fixing} contractId={c.contractId} busy={r.busy} onClose={() => setFixing(null)}
        onSubmit={(correction, changeOrderId, cumulative) => { r.run(() => post(`/api/certificates/${id}/submit`, { corrections: [{ lineId: fixing.id, correction, changeOrderId: changeOrderId || null, cumulative }] }), `أُعيد إرسال ${fixing.ref}${drafts ? ` و${drafts} بندًا جديدًا` : ''}`); setFixing(null) }} />}
      {sending && <SendModal cert={c} drafts={drafts} busy={r.busy} onClose={() => setSending(false)}
        onSubmit={(body) => { r.run(() => post(`/api/certificates/${id}/submit`, body), 'أُرسل المستخلص للمراجعة'); setSending(false) }} />}
      {claiming && <ProgressModal items={progressItems} busy={r.busy} onClose={() => setClaiming(false)}
        onSubmit={(b) => { r.run(() => post(`/api/certificates/${id}/progress`, b), 'أُضيفت مطالبة الإنجاز'); setClaiming(false) }} />}
      {collecting && inv && <CollectModal inv={inv} busy={r.busy} onClose={() => setCollecting(false)}
        onSubmit={(b) => { r.run(() => post(`/api/invoices/${inv.id}/collect`, b), 'سُجل التحصيل'); setCollecting(false) }} />}
      {addingCo && <AddChangeOrderModal cert={c} busy={r.busy} onClose={() => setAddingCo(false)}
        onSubmit={ids => { r.run(() => post(`/api/certificates/${id}/lines`, { changeOrderIds: ids }), 'أُضيف أمر التغيير بندًا مستقلًا'); setAddingCo(false) }} />}
    </div>
  )
}

function ReasonModal({ title, label, busy, onClose, onSubmit }: { title: string; label: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [v, setV] = useState('')
  return <Modal open onClose={onClose} title={title} width={480}
    actions={<><Button variant="primary" loading={busy} disabled={!v.trim()} data-act="confirm-return" onClick={() => onSubmit(v.trim())}>إعادة للاستكمال</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <Field label={label} required><textarea name="reason" rows={3} maxLength={1000} value={v} onChange={e => setV(e.target.value)} placeholder="مثال: تغيّر موقع التفريغ؛ أرفق أمر التغيير المعتمد" /></Field>
  </Modal>
}

function PartialModal({ line, busy, onClose, onSubmit }: { line: CertLine; busy: boolean; onClose: () => void; onSubmit: (qty: number, reason: string) => void }) {
  const [qty, setQty] = useState(String(line.qty)); const [reason, setReason] = useState('')
  const n = Number(qty)
  return <Modal open onClose={onClose} title={`اعتماد ${line.ref} بكمية أقل`} width={480}
    actions={<><Button variant="primary" loading={busy} disabled={!(n > 0 && n <= line.qty) || (n < line.qty && !reason.trim())} onClick={() => onSubmit(n, reason.trim())}>اعتماد</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-form-grid">
      <Field label={`الكمية المعتمدة (من ${qtyText(line.qty)})`} required><input type="number" min={0} max={line.qty} step="any" value={qty} onChange={e => setQty(e.target.value)} /></Field>
      <Field label="السبب" required={n < line.qty}><input maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
    </div>
    <div className="sub">المبلغ المعتمد: <span className="num">{money(Math.round(n * line.unitPrice * 100) / 100)}</span></div>
  </Modal>
}

function FixModal({ line, contractId, busy, onClose, onSubmit }: { line: CertLine; contractId: string; busy: boolean; onClose: () => void; onSubmit: (correction: string, changeOrderId: string, cumulative?: number) => void }) {
  const progress = line.kind === 'Progress'
  const cos = useQuery({ queryKey: ['change-orders', contractId, 'Approved'], enabled: !progress, queryFn: () => api<ChangeOrder[]>(`/api/change-orders?contractId=${contractId}&status=Approved`) })
  const forTrip = cos.data?.filter(x => !line.tripId || x.tripId === line.tripId) ?? []
  const [co, setCo] = useState(''); const [text, setText] = useState(''); const [cum, setCum] = useState(String(line.cumProgress ?? ''))
  const chosen = co || (forTrip.length === 1 ? forTrip[0].id : '')
  if (progress) return <Modal open onClose={onClose} title={`استكمال ${line.ref}`} width={520}
    actions={<><Button variant="primary" icon={Send} loading={busy} disabled={!text.trim() || !(Number(cum) > (line.prevProgress ?? 0))} data-act="resubmit"
      onClick={() => onSubmit(text.trim(), '', Number(cum))}>إعادة الإرسال للمراجعة</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-stack">
      <div className="pj-reason">سبب الإرجاع: {line.returnReason}</div>
      <Field label="الإنجاز التراكمي المصحح" required hint={`المعتمد سابقًا ${qtyText(line.prevProgress)} — يُعاد حساب المبلغ تلقائيًا`}>
        <input type="number" name="cumulative" min={0} step="any" value={cum} onChange={e => setCum(e.target.value)} /></Field>
      <Field label="ما الذي استُكمل" required><textarea name="correction" rows={3} maxLength={1000} value={text} onChange={e => setText(e.target.value)} placeholder="أُرفق محضر الاستلام الجزئي" /></Field>
    </div>
  </Modal>
  return <Modal open onClose={onClose} title={`استكمال ${line.ref}`} width={560}
    actions={<><Button variant="primary" icon={Send} loading={busy} disabled={!text.trim() && !chosen} data-act="resubmit" onClick={() => onSubmit(text.trim(), chosen)}>إعادة الإرسال للمراجعة</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-stack">
      <div className="pj-reason">سبب الإرجاع: {line.returnReason}</div>
      <Field label="أمر التغيير المعتمد" hint={forTrip.length === 0 ? <>لا يوجد أمر تغيير معتمد لهذه الرحلة. <Link to={`/projects/change-orders/new?tripId=${line.tripId ?? ''}&contractId=${contractId}`}>افتح أمر تغيير</Link></> : 'يُرسل أمر التغيير بندًا مستقلًا في المستخلص'}>
        <select name="changeOrderId" value={chosen} onChange={e => setCo(e.target.value)}><option value="">— بدون —</option>
          {forTrip.map(x => <option key={x.id} value={x.id}>{x.no} · {x.kindLabel} · {signed(x.priceImpact)}</option>)}</select></Field>
      <Field label="ما الذي استُكمل" required={!chosen}><textarea name="correction" rows={3} maxLength={1000} value={text} onChange={e => setText(e.target.value)} placeholder="أُرفق أمر التغيير المعتمد بتكلفة التحويل" /></Field>
    </div>
  </Modal>
}

function SendModal({ cert, drafts, busy, onClose, onSubmit }: { cert: CertSummary; drafts: number; busy: boolean; onClose: () => void; onSubmit: (b: object) => void }) {
  const [name, setName] = useState(cert.reviewerName ?? ''); const [org, setOrg] = useState(cert.reviewerOrg ?? ''); const [note, setNote] = useState('')
  return <Modal open onClose={onClose} title={`إرسال ${drafts} بندًا للمراجعة`} width={520}
    actions={<><Button variant="primary" icon={Send} loading={busy} disabled={!name.trim()} data-act="confirm-submit" onClick={() => onSubmit({ reviewerName: name, reviewerOrg: org, note })}>إرسال</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-form-grid">
      <Field label="المراجع (المالك أو الاستشاري)" required><input value={name} maxLength={150} onChange={e => setName(e.target.value)} /></Field>
      <Field label="الجهة"><input value={org} maxLength={150} onChange={e => setOrg(e.target.value)} /></Field>
      <Field label="ملاحظة"><input value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></Field>
    </div>
  </Modal>
}

function AddChangeOrderModal({ cert, busy, onClose, onSubmit }: { cert: CertSummary; busy: boolean; onClose: () => void; onSubmit: (ids: string[]) => void }) {
  const cand = useQuery({ queryKey: ['cert-candidates', cert.contractId, '0001-01-01', cert.periodTo, 'co'], queryFn: () => api<Candidate[]>(`/api/certificates/candidates?contractId=${cert.contractId}&from=2000-01-01&to=${cert.periodTo}`) })
  const list = cand.data?.filter(c => c.kind === 'ChangeOrder') ?? []
  const [sel, setSel] = useState<string[]>([])
  return <Modal open onClose={onClose} title="إضافة أمر تغيير معتمد" width={620}
    actions={<><Button variant="primary" loading={busy} disabled={sel.length === 0} data-act="confirm-add-co" onClick={() => onSubmit(sel)}>إضافة ({sel.length})</Button><Button onClick={onClose}>إلغاء</Button></>}>
    {cand.isLoading ? <div className="sub">جارٍ التحميل…</div> : list.length === 0 ? <EmptyState icon={GitCompareArrows} title="لا توجد أوامر تغيير معتمدة لهذا العقد" text={<Link to="/projects/change-orders/new">افتح أمر تغيير</Link>} /> :
      <ul className="pj-pick">{list.map(c => <li key={c.id}>
        <label className={c.available ? '' : 'off'}><input type="checkbox" disabled={!c.available} checked={sel.includes(c.id)} onChange={e => setSel(e.target.checked ? [...sel, c.id] : sel.filter(x => x !== c.id))} />
          <span><b className="num">{c.ref}</b> · {signed(c.amount ?? 0)} <span className="sub">{c.description}</span>
            {!c.available && <div className="sub">{c.certifiedIn ? `مدرج في ${c.certifiedIn}` : c.problem}</div>}</span></label></li>)}</ul>}
  </Modal>
}

/** «مطالبة بنسبة الإنجاز»: the cumulative progress of a lump-sum item (%) or a measured item (quantity) at the end of the period. */
function ProgressModal({ items, busy, onClose, onSubmit }: { items: ItemView[]; busy: boolean; onClose: () => void; onSubmit: (b: object) => void }) {
  const [itemId, setItemId] = useState(items.find(i => !i.openClaim)?.id ?? '')
  const [cum, setCum] = useState(''); const [note, setNote] = useState('')
  const it = items.find(i => i.id === itemId)
  const prev = it?.progress ?? 0, cap = it?.progressCap ?? 0, n = Number(cum)
  const current = it && n > prev ? n - prev : 0
  const amount = it ? Math.round(current * (it.unit === 'Lump' ? it.unitPrice / 100 : it.unitPrice) * 100) / 100 : 0
  const bad = !it ? 'اختر البند' : it.openClaim ? `للبند مطالبة مفتوحة (${it.openClaim.statusLabel})` : !(n > prev) ? `أدخل قيمة تراكمية أكبر من المعتمد (${progText(it, prev)})` : n > cap ? `الحد الأعلى ${progText(it, cap)}` : ''
  return <Modal open onClose={onClose} title="مطالبة بنسبة الإنجاز" width={560}
    actions={<><Button variant="primary" loading={busy} disabled={!!bad} data-act="confirm-progress" onClick={() => onSubmit({ contractItemId: itemId, cumulative: n, note: note || null })}>إضافة المطالبة</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-stack">
      <div className="ds-form-grid">
        <Field label="البند" required><select name="contractItemId" value={itemId} onChange={e => { setItemId(e.target.value); setCum('') }}>
          <option value="">— اختر —</option>{items.map(i => <option key={i.id} value={i.id} disabled={!!i.openClaim}>{i.code} — {i.description} ({i.unitLabel}){i.openClaim ? ' · مطالبة مفتوحة' : ''}</option>)}</select></Field>
        <Field label={it?.unit === 'Lump' ? 'نسبة الإنجاز التراكمية %' : `الكمية التراكمية المنفذة${it ? ` (${it.unitLabel})` : ''}`} required>
          <input type="number" name="cumulative" min={0} max={cap || undefined} step="any" value={cum} onChange={e => setCum(e.target.value)} /></Field>
        <Field label="ملاحظة"><input name="note" maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="ما الذي أُنجز في الفترة" /></Field>
      </div>
      {it && <div className="pj-preview" data-progress-preview>
        <span>المعتمد سابقًا <b className="num">{progText(it, prev)}</b> · التراكمي <b className="num">{cum ? progText(it, n) : '—'}</b> · الحالي <b className="num">{progText(it, current)}</b></span>
        <span>المبلغ = الحالي × {it.unit === 'Lump' ? `قيمة البند ${money(it.unitPrice)} ÷ 100` : `سعر الوحدة ${money(it.unitPrice)}`} = <b className="num" data-amount={amount}>{money(amount)}</b> ر.س</span>
        {bad && cum && <span className="sub">{bad}</span>}
      </div>}
    </div>
  </Modal>
}

/** The certificate's invoice: none yet (and whether one can be drafted), draft → issue, issued → what is collected. */
function InvoicePanel({ cert, invoiceable, billing, busy, onIssue, onCollect }: { cert: CertSummary; invoiceable: boolean; billing: boolean; busy: boolean; onIssue: () => void; onCollect: () => void }) {
  const inv = cert.invoice
  if (!inv) return <AsidePanel title="الفاتورة">
    <div className="sub" data-invoice="none">{invoiceable
      ? <>كل البنود مقررة: تُنشأ فاتورة واحدة من البنود المعتمدة وأوامر التغيير المعتمدة بقيمة <b className="num">{money(cert.totals.approved)}</b> + الضريبة. البنود المُعادة لا تدخل الفاتورة.</>
      : cert.totals.approved > 0 ? 'تُنشأ الفاتورة بعد البت في كل بنود المستخلص (اعتماد أو إعادة).' : 'لا توجد بنود معتمدة بعد.'}</div>
  </AsidePanel>
  const rest = Math.round((inv.total - inv.collected) * 100) / 100
  return <AsidePanel title="الفاتورة">
    <FactList items={[
      { k: 'الرقم', v: <b className="num" data-invoice={inv.no}>{inv.no}</b> },
      { k: 'الحالة', v: <Chip tone={inv.status === 'Issued' ? 'ok' : 'warn'} value={inv.status}>{inv.statusLabel}</Chip> },
      { k: 'قبل الضريبة', v: <span className="num">{money(inv.subtotal)}</span> },
      { k: 'الضريبة', v: <span className="num">{money(inv.vat)}</span> },
      { k: 'الإجمالي', v: <b className="num" data-inv-total>{money(inv.total)}</b> },
      inv.status === 'Issued' && { k: 'المحصّل', v: <span className="num">{money(inv.collected)}</span> },
      inv.status === 'Issued' && { k: 'المتبقي', v: <b className="num">{money(rest)}</b> },
    ]} />
    {billing && <div className="pj-acts pj-note">
      {inv.status === 'Draft' && <Button size="sm" variant="primary" icon={Receipt} loading={busy} data-act="issue" onClick={onIssue}>إصدار الفاتورة</Button>}
      {inv.status === 'Issued' && rest > 0 && <Button size="sm" icon={Wallet} data-act="collect" onClick={onCollect}>تسجيل تحصيل</Button>}
    </div>}
    <div className="sub pj-note">المستخلص مفوتر: لا تتغير بنوده. البنود المُعادة تُسحب لمستخلص لاحق.</div>
  </AsidePanel>
}

function CollectModal({ inv, busy, onClose, onSubmit }: { inv: CertInvoice; busy: boolean; onClose: () => void; onSubmit: (b: object) => void }) {
  const rest = Math.round((inv.total - inv.collected) * 100) / 100
  const [amount, setAmount] = useState(String(rest)); const [method, setMethod] = useState('تحويل'); const [ref, setRef] = useState('')
  const n = Number(amount)
  return <Modal open onClose={onClose} title={`تحصيل الفاتورة ${inv.no}`} width={480}
    actions={<><Button variant="primary" loading={busy} disabled={!(n > 0 && n <= rest)} data-act="confirm-collect" onClick={() => onSubmit({ amount: n, method, ref: ref || null })}>تسجيل</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-form-grid">
      <Field label={`المبلغ (المتبقي ${money(rest)})`} required><input type="number" min={0} max={rest} step="0.01" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
      <Field label="الطريقة"><select value={method} onChange={e => setMethod(e.target.value)}><option>تحويل</option><option>شيك</option><option>نقدًا</option></select></Field>
      <Field label="المرجع"><input maxLength={100} value={ref} onChange={e => setRef(e.target.value)} /></Field>
    </div>
  </Modal>
}

// ═════════════════════════════════════ «أوامر التغيير» ═════════════════════════════════════
export function ChangeOrdersList() {
  const nav = useNavigate()
  const { changeEditor } = useRoles()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 350)
  const all = useQuery({ queryKey: ['change-orders', dq], queryFn: () => api<ChangeOrder[]>(`/api/change-orders?q=${encodeURIComponent(dq)}`) })
  const rows = (all.data ?? []).filter(r => !status || r.status === status)
  const count = (s: string) => (all.data ?? []).filter(r => r.status === s).length
  const cols: Column<ChangeOrder>[] = [
    { key: 'no', header: 'أمر التغيير', sm: 'lead', render: r => <CellText main={<Link to={`/projects/change-orders/${r.id}`} className="num">{r.no}</Link>} sub={r.kindLabel} /> },
    { key: 'ref', header: 'الطلب / الرحلة', render: r => <CellText main={r.tripNo ? <TripLink id={r.tripId} no={r.tripNo} /> : r.orderNo ?? '—'} sub={r.contractNo} mainNum /> },
    { key: 'chg', header: 'الأصل ← المعدّل', wrap: true, sm: 'full', render: r => <span className="pj-chg"><s>{r.originalValue}</s> ← <b>{r.newValue}</b></span> },
    { key: 'price', header: 'أثر السعر', num: true, render: r => <span className={r.priceImpact < 0 ? 'pj-neg' : undefined}>{signed(r.priceImpact)}</span> },
    { key: 'days', header: 'أثر الموعد', render: r => r.scheduleDays != null ? `${r.scheduleDays > 0 ? '+' : ''}${r.scheduleDays} يوم` : r.newDate ?? '—' },
    { key: 'st', header: 'الحالة', render: r => <CellText main={<Chip tone={CO_TONE[r.status]} value={r.status}>{r.statusLabel}</Chip>} sub={r.certificate ? `في ${r.certificate.no}` : r.decidedBy} /> },
    { key: 'at', header: 'أُنشئ', render: r => <DateCell iso={r.createdAt} /> },
  ]
  return (
    <div className="pj">
      <PageHeader title="أوامر التغيير" icon={GitCompareArrows} subtitle="تغيير موقع التفريغ أو الكمية أو نطاق العمل بعد الإسناد: الأصل والتعديل، وأثره على السعر والموعد، ومن اعتمده."
        actions={changeEditor && <Button variant="primary" icon={Plus} to="/projects/change-orders/new">أمر تغيير جديد</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" items={[{ key: '', label: 'الكل', count: all.data?.length }, { key: 'Draft', label: 'مسودة', count: count('Draft') },
        { key: 'Submitted', label: 'بانتظار الاعتماد', count: count('Submitted'), tone: count('Submitted') ? 'warn' : undefined }, { key: 'Approved', label: 'معتمد', count: count('Approved') }, { key: 'Rejected', label: 'مرفوض', count: count('Rejected') }]}
        value={status} onChange={setStatus} />}
        toolbar={<Toolbar end={<><span className="ds-count num">{rows.length}</span>
          <ExportButton title="أوامر التغيير" path={`/api/change-orders?q=${encodeURIComponent(dq)}`} columns={CO_X} where={status ? { eq: { status: [status] } } : undefined}
            filters={filterText([['الحالة', CO_STATUS[status]], ['بحث', dq]])} /></>}><SearchInput name="q" placeholder="رقم أمر التغيير أو السبب" value={q} onChange={e => setQ(e.target.value)} /></Toolbar>}>
        <DataTable className="ds-table stack" columns={cols} rows={all.data ? rows : undefined} rowKey={r => r.id} loading={all.isLoading} error={all.error}
          onRowClick={r => nav(`/projects/change-orders/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no })} rowClass={r => r.status === 'Submitted' ? 'warnrow' : undefined}
          empty={<EmptyState icon={GitCompareArrows} title="لا توجد أوامر تغيير" />} />
      </ListCard>
    </div>
  )
}

export function ChangeOrderForm() {
  const nav = useNavigate()
  const params = new URLSearchParams(location.search)
  const contracts = useQuery({ queryKey: ['contracts'], queryFn: () => api<ContractRow[]>('/api/contracts') })
  const [contractId, setContractId] = useState(params.get('contractId') ?? '')
  const look = useQuery({ queryKey: ['project-lookups', contractId], enabled: !!contractId, queryFn: () => api<Lookups>(`/api/contracts/${contractId}/items/lookups`) })
  const items = useQuery({ queryKey: ['contract-items', contractId], enabled: !!contractId, queryFn: () => api<{ items: ItemView[] }>(`/api/contracts/${contractId}/items`) })
  const [kind, setKind] = useState<'Site' | 'Quantity' | 'Scope'>('Site')
  const [tripId, setTripId] = useState(params.get('tripId') ?? '')
  const tripOrder = look.data?.orders.find(o => o.trips.some(t => t.id === tripId))
  const [orderId, setOrderId] = useState('')
  const order = tripOrder ?? look.data?.orders.find(o => o.id === orderId)
  const trip = order?.trips.find(t => t.id === tripId)
  const r = useRun()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const s = (k: string) => (String(f.get(k) ?? '').trim() || null)
    r.run(async () => {
      const co = await post<ChangeOrder>('/api/change-orders', {
        kind, orderId: order?.id ?? null, tripId: tripId || null, contractItemId: s('contractItemId'), title: s('title'), newSiteId: s('newSiteId'), newQty: s('newQty') ? Number(s('newQty')) : null,
        originalValue: s('originalValue'), newValue: s('newValue'), priceImpact: Number(s('priceImpact') ?? 0), scheduleDays: s('scheduleDays') ? Number(s('scheduleDays')) : null, newDate: s('newDate'), reason: s('reason') ?? '',
      })
      nav(`/projects/change-orders/${co.id}`)
    }, 'أُنشئ أمر التغيير')
  }
  return (
    <div className="pj">
      <PageHeader title="أمر تغيير جديد" icon={GitCompareArrows} crumbs={[{ label: 'أوامر التغيير', to: '/projects/change-orders' }]}
        subtitle="سجّل الطلب الأصلي والتعديل وأثره على السعر والموعد. بعد الاعتماد يظهر بندًا مستقلًا في المستخلص." />
      <Card>
        <form onSubmit={submit} className="ds-stack" aria-label="أمر تغيير جديد" id="co-form">
          <div className="ds-form-grid">
            <Field label="عقد المشروع" required><select name="contractId" required value={contractId} onChange={e => { setContractId(e.target.value); setTripId(''); setOrderId('') }}>
              <option value="">— اختر العقد —</option>{contracts.data?.map(c => <option key={c.id} value={c.id}>{c.no} · {c.title}</option>)}</select></Field>
            <Field label="نوع التغيير" required><select name="kind" value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
              <option value="Site">موقع التفريغ</option><option value="Quantity">الكمية</option><option value="Scope">نطاق العمل</option></select></Field>
            <Field label="الطلب" required={!tripId}><select name="orderId" value={order?.id ?? ''} onChange={e => { setOrderId(e.target.value); setTripId('') }} disabled={!look.data}>
              <option value="">— اختر —</option>{look.data?.orders.map(o => <option key={o.id} value={o.id}>{o.no} · {qtyText(o.qtyRequested)} لتر</option>)}</select></Field>
            <Field label="الرحلة" hint="اتركها فارغة لتغيير على مستوى الطلب"><select name="tripId" value={tripId} onChange={e => setTripId(e.target.value)} disabled={!order}>
              <option value="">— الطلب كاملًا —</option>{order?.trips.map(t => <option key={t.id} value={t.id}>{t.no} · {t.site}</option>)}</select></Field>
            <Field label="بند العقد" hint="يُستنتج من الرحلة إن تُرك فارغًا"><select name="contractItemId" disabled={!items.data}>
              <option value="">— تلقائي —</option>{items.data?.items.filter(i => i.isActive).map(i => <option key={i.id} value={i.id}>{i.code} — {i.description}</option>)}</select></Field>
            <Field label="العنوان"><input name="title" maxLength={150} placeholder="تلقائي" /></Field>
          </div>
          <div className="ds-form-grid pj-change">
            <Field label="الأصل">{kind === 'Scope' ? <input name="originalValue" maxLength={300} required /> : <input readOnly value={kind === 'Site' ? (trip?.site ?? (order ? `${order.customerName} — ${order.site}` : '')) : qtyText(trip?.qtyRequested ?? order?.qtyRequested) + ' لتر'} />}</Field>
            <Field label="المعدّل" required>{kind === 'Site'
              ? <select name="newSiteId" required><option value="">— الموقع الجديد —</option>{look.data?.sites.map(s => <option key={s.id} value={s.id}>{s.name} — {s.site}</option>)}</select>
              : kind === 'Quantity' ? <input name="newQty" type="number" min={1} step="any" required /> : <input name="newValue" maxLength={300} required />}</Field>
            <Field label="أثر السعر (ر.س)" hint="موجب للزيادة، سالب للتخفيض" required><input name="priceImpact" type="number" step="0.01" required defaultValue={0} /></Field>
            <Field label="أثر الموعد (أيام)"><input name="scheduleDays" type="number" step={1} /></Field>
            <Field label="الموعد الجديد"><input name="newDate" type="date" /></Field>
          </div>
          <Field label="السبب" required><textarea name="reason" rows={3} maxLength={1000} required placeholder="مثال: طلب المالك تحويل التفريغ إلى الموقع ب بعد الإسناد" /></Field>
          {r.error && <div className="err" role="alert">{r.error}</div>}
          <div className="row"><Button type="submit" variant="primary" loading={r.busy} data-act="save-co">حفظ كمسودة</Button><Button to="/projects/change-orders">إلغاء</Button></div>
        </form>
      </Card>
    </div>
  )
}

interface CoDetail { changeOrder: ChangeOrder; files: { id: string; kind: string; fileName: string; contentType: string; size: number; uploadedAt: string; by?: string }[]; history: { at: string; action: string; detail?: string; by?: string }[] }

export function ChangeOrderView() {
  const { id = '' } = useParams()
  const { changeEditor, reviewer } = useRoles()
  const q = useQuery({ queryKey: ['change-order', id], queryFn: () => api<CoDetail>(`/api/change-orders/${id}`) })
  const r = useRun(() => q.refetch())
  const [rejecting, setRejecting] = useState(false)
  if (q.isLoading) return <div className="pj"><PageHeader title="أمر التغيير" icon={GitCompareArrows} /></div>
  if (!q.data) return <div className="pj"><PageHeader title="أمر التغيير" icon={GitCompareArrows} /><div className="err" role="alert">{(q.error as Error)?.message}</div></div>
  const { changeOrder: c, files, history } = q.data
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return
    const fd = new FormData(); fd.append('file', f); fd.append('kind', 'approval')
    r.run(() => upload(`/api/change-orders/${id}/files`, fd), `أُرفق ${f.name}`)
    e.target.value = ''
  }
  return (
    <div className="pj">
      <PageHeader title={`أمر التغيير ${c.no}`} icon={GitCompareArrows} crumbs={[{ label: 'أوامر التغيير', to: '/projects/change-orders' }]}
        chips={<Chip tone={CO_TONE[c.status]} value={c.status}>{c.statusLabel}</Chip>} subtitle={c.title}
        actions={<>
          {changeEditor && c.status === 'Draft' && <Button variant="primary" icon={Send} data-act="co-submit" loading={r.busy} onClick={() => r.run(() => post(`/api/change-orders/${id}/submit`, {}), 'أُرسل أمر التغيير للاعتماد')}>إرسال للاعتماد</Button>}
          {reviewer && c.status === 'Submitted' && <>
            <Button variant="primary" icon={CircleCheck} data-act="co-approve" loading={r.busy} onClick={() => r.run(() => post(`/api/change-orders/${id}/approve`, {}), 'اعتُمد أمر التغيير')}>اعتماد</Button>
            <Button icon={Undo2} onClick={() => setRejecting(true)}>رفض</Button></>}
          <DocExport title="أمر التغيير" no={c.no} path={`/api/change-orders/${id}`} data={q.data} fields={CO_FIELDS} sheets={CO_SHEETS} date={c.createdAt} />
        </>} />
      <DetailLayout
        main={<>
          <Card title="التغيير" icon={GitCompareArrows}>
            <div className="pj-cmp" data-kind={c.kind}>
              <div><span className="sub">الأصل</span><b data-original>{c.originalValue}</b></div>
              <span aria-hidden className="pj-arrow">←</span>
              <div><span className="sub">المعدّل</span><b data-new>{c.newValue}</b></div>
            </div>
            <StatStrip label="أثر التغيير" min={150}>
              <StatTile label="أثر السعر" value={signed(c.priceImpact)} unit="ر.س" tone={c.priceImpact > 0 ? 'warn' : c.priceImpact < 0 ? 'ok' : ''} data-impact={c.priceImpact} />
              <StatTile label="أثر الموعد" value={c.scheduleDays != null ? `${c.scheduleDays > 0 ? '+' : ''}${c.scheduleDays}` : '—'} unit="يوم" sub={c.newDate ? `الموعد الجديد ${c.newDate}` : undefined} />
              <StatTile label="المستخلص" value={c.certificate ? c.certificate.no : 'لم يُدرج'} sub={c.certificate?.statusLabel} to={c.certificate ? `/projects/certificates/${c.certificate.id}` : undefined} />
            </StatStrip>
            <p className="pj-reasonp"><b>السبب: </b>{c.reason}</p>
            {c.effectNote && <div className={`pj-effect ${c.effect}`} data-effect={c.effect}><b>{c.effect === 'applied' ? 'طُبّق على التشغيل: ' : 'سُجّل فقط: '}</b>{c.effectNote}</div>}
            {c.decisionNote && <div className="sub">ملاحظة القرار: {c.decisionNote}</div>}
          </Card>
          <Card title="المرفقات" icon={Paperclip} actions={changeEditor && c.status !== 'Approved' && <label className="btn sm"><Upload size={15} aria-hidden />إرفاق مستند<input type="file" accept="image/*,application/pdf" hidden onChange={onFile} data-upload /></label>}>
            {files.length === 0 ? <div className="sub">لا توجد مرفقات. أرفق موافقة المالك على التكلفة أو خطاب التحويل.</div> :
              <ul className="pj-files">{files.map(f => <li key={f.id}><FileText size={16} aria-hidden />
                <button type="button" className="linklike" onClick={() => download(`/api/change-orders/${id}/files/${f.id}`, f.fileName || 'file')}>{f.fileName || 'ملف'}</button>
                <span className="sub">{Math.ceil(f.size / 1024)} KB · {f.by} · {shortDate(f.uploadedAt)}</span></li>)}</ul>}
          </Card>
          <Collapsible title="السجل" icon={History} count={history.length} open>
            <ol className="pj-trail">{history.map((h, i) => <li key={i}><span className="pj-trail-t num">{shortDate(h.at)}</span><span><b>{h.action}</b><span className="sub"> — {h.by}</span>{h.detail && <div className="sub">{h.detail}</div>}</span></li>)}</ol>
          </Collapsible>
        </>}
        aside={<AsidePanel title="البيانات">
          <FactList items={[
            { k: 'النوع', v: c.kindLabel },
            !!c.contractNo && { k: 'العقد', v: <Link to={`/contracts/${c.contractId}?tab=items`}>{c.contractNo}</Link> },
            !!c.item && { k: 'بند العقد', v: c.item },
            !!c.orderNo && { k: 'الطلب', v: <Link to={`/orders/${c.orderId}`}>{c.orderNo}</Link> },
            !!c.tripNo && { k: 'الرحلة', v: <TripLink id={c.tripId} no={c.tripNo} /> },
            { k: 'أنشأه', v: `${c.createdBy ?? ''} · ${shortDate(c.createdAt)}` },
            !!c.submittedAt && { k: 'أرسله', v: `${c.submittedBy ?? ''} · ${shortDate(c.submittedAt)}` },
            !!c.decidedAt && { k: c.status === 'Rejected' ? 'رفضه' : 'اعتمده', v: <span data-decided-by>{c.decidedBy}{roleNote(c.decidedRole)} · {shortDate(c.decidedAt)}</span> },
          ]} />
        </AsidePanel>} />
      {rejecting && <ReasonModal title={`رفض ${c.no}`} label="سبب الرفض" busy={r.busy} onClose={() => setRejecting(false)}
        onSubmit={note => { r.run(() => post(`/api/change-orders/${id}/reject`, { note }), 'رُفض أمر التغيير'); setRejecting(false) }} />}
    </div>
  )
}

// ═════════════════════════════════════ «بنود عقود المشاريع» ═════════════════════════════════════
export function ProjectContracts() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['contracts'], queryFn: () => api<(ContractRow & { tariffs: number })[]>('/api/contracts') })
  const cols: Column<ContractRow>[] = [
    { key: 'no', header: 'العقد', sm: 'lead', render: c => <CellText main={<Link to={`/contracts/${c.id}?tab=items`} className="num">{c.no}</Link>} sub={c.title} /> },
    { key: 'cust', header: 'العميل / الموقع', render: c => c.customerName },
    { key: 'from', header: 'السريان', render: c => <span className="num">{c.from}{c.to ? ` ← ${c.to}` : ''}</span> },
    { key: 'st', header: 'الحالة', render: c => <Chip tone={c.inForce ? 'ok' : 'muted'} value={c.status}>{c.statusLabel}</Chip> },
  ]
  return (
    <div className="pj">
      <PageHeader title="عقود المشاريع" icon={HardHat} subtitle="اختر عقدًا لإدارة بنوده (جدول الكميات) ومتابعة المعتمد والمتبقي لكل بند." />
      <Card flush><DataTable className="ds-table stack" columns={cols} rows={q.data} rowKey={c => c.id} loading={q.isLoading} error={q.error} onRowClick={c => nav(`/contracts/${c.id}?tab=items`)}
        empty={<EmptyState icon={HardHat} title="لا توجد عقود" text="تُنشأ العقود من «المبيعات والعقود»." />} /></Card>
    </div>
  )
}

interface ItemsResp {
  contract: { id: string; no: string; title: string; customerId: string; customerName: string; from: string; to?: string; statusLabel: string }
  items: ItemView[]; orders: { id: string; no: string; contractItemId?: string; qtyRequested: number; status: string }[]
  totals: { contractValue: number; approved: number; underReview: number; returned: number }
}

export function ContractItems() {
  const { id = '' } = useParams()
  const { contractor } = useRoles()
  const q = useQuery({ queryKey: ['contract-items', id], queryFn: () => api<ItemsResp>(`/api/contracts/${id}/items`) })
  const look = useQuery({ queryKey: ['project-lookups', id], queryFn: () => api<Lookups>(`/api/contracts/${id}/items/lookups`) })
  const r = useRun(() => q.refetch())
  const [edit, setEdit] = useState<ItemView | 'new' | null>(null)
  if (!q.data) return <div className="pj"><PageHeader title="بنود العقد" icon={HardHat} />{q.error && <div className="err" role="alert">{(q.error as Error).message}</div>}</div>
  const d = q.data
  const cols: Column<ItemView>[] = [
    { key: 'code', header: 'البند', sm: 'lead', render: i => <CellText main={<b className="num">{i.code}</b>} sub={i.isActive ? undefined : 'موقوف'} /> },
    { key: 'desc', header: 'الوصف', wrap: true, render: i => <CellText main={i.description} sub={[i.site, i.product].filter(Boolean).join(' · ') || 'أي موقع'} /> },
    { key: 'unit', header: 'الوحدة', render: i => i.unitLabel },
    { key: 'price', header: 'سعر الوحدة', num: true, render: i => money(i.unitPrice) },
    { key: 'qty', header: 'المتعاقد', num: true, render: i => qtyText(i.qty) },
    { key: 'value', header: 'القيمة', num: true, render: i => money(i.value) },
    { key: 'appr', header: 'المعتمد', num: true, render: i => i.progress != null
      ? <CellText main={<b data-progress={i.progress}>{progText(i, i.progress)}</b>} sub={money(i.approvedAmount)} />
      : <b>{qtyText(i.approvedQty)}</b> },
    { key: 'rev', header: 'قيد المراجعة', num: true, render: i => i.openClaim ? <CellText main={progText(i, i.openClaim.cumProgress)} sub={i.openClaim.statusLabel} /> : qtyText(i.underReviewQty + i.returnedQty + i.draftQty) },
    { key: 'rem', header: 'المتبقي', num: true, render: i => i.progress != null ? <span data-remaining={i.remaining}>{progText(i, (i.progressCap ?? 0) - i.progress)}</span>
      : <span data-remaining={i.remaining}>{qtyText(i.remaining)}{i.overrun > 0 && <Badge tone="warn">+{qtyText(i.overrun)}</Badge>}</span> },
    { key: 'co', header: 'أوامر تغيير معتمدة', num: true, render: i => signed(i.changeOrdersApproved) },
    { key: 'e', header: <span className="sr">تعديل</span>, smLabel: 'تعديل', render: i => contractor ? <Button size="sm" variant="quiet" onClick={e => { e.stopPropagation(); setEdit(i) }}>تعديل</Button> : null },
  ]
  return (
    <div className="pj">
      <PageHeader title={`بنود العقد ${d.contract.no}`} icon={HardHat} crumbs={[{ label: 'عقود المشاريع', to: '/contracts?type=project' }]}
        subtitle={`${d.contract.title} · ${d.contract.customerName} · ${d.contract.statusLabel}`}
        actions={contractor && <Button variant="primary" icon={Plus} data-act="add-item" onClick={() => setEdit('new')}>إضافة بند</Button>} />
      <StatStrip label="قيمة العقد" min={170}>
        <StatTile label="قيمة البنود" value={money(d.totals.contractValue)} unit="ر.س" />
        <StatTile label="المعتمد في المستخلصات" value={money(d.totals.approved)} unit="ر.س" tone="ok" />
        <StatTile label="قيد المراجعة" value={money(d.totals.underReview)} unit="ر.س" tone={d.totals.underReview ? 'warn' : ''} />
        <StatTile label="مُعاد للاستكمال" value={money(d.totals.returned)} unit="ر.س" tone={d.totals.returned ? 'crit' : ''} />
      </StatStrip>
      <Card flush title="البنود (جدول الكميات)" icon={ListChecks}>
        <DataTable className="ds-table stack" columns={cols} rows={d.items} rowKey={i => i.id} rowAttrs={i => ({ 'data-code': i.code })}
          empty={<EmptyState icon={ListChecks} title="لا توجد بنود" text="أضف بنود العقد: الرمز والوصف والوحدة (رحلة / لتر / مقطوع بنسبة إنجاز / بالكمية) والسعر والكمية." />} />
      </Card>
      <Card flush title="طلبات العقد" icon={FileText} sub="رحلات هذه الطلبات المعتمدة هي الأعمال المنفذة للعقد. حدّد البند إن لم يُستنتج من الموقع.">
        <DataTable className="ds-table stack" columns={[
          { key: 'no', header: 'الطلب', sm: 'lead', render: (o: ItemsResp['orders'][number]) => <Link className="num" to={`/orders/${o.id}`}>{o.no}</Link> },
          { key: 'qty', header: 'الكمية', num: true, render: o => qtyText(o.qtyRequested) },
          { key: 'trips', header: 'الرحلات', num: true, render: o => look.data?.orders.find(x => x.id === o.id)?.trips.length ?? '—' },
          { key: 'item', header: 'البند', render: o => contractor ? <select aria-label={`بند الطلب ${o.no}`} value={o.contractItemId ?? ''} disabled={r.busy}
              onChange={e => r.run(() => api(`/api/orders/${o.id}/contract`, { method: 'PUT', body: JSON.stringify({ contractId: id, contractItemId: e.target.value || null }) }), 'رُبط الطلب بالبند')}>
              <option value="">تلقائي حسب الموقع</option>{d.items.filter(i => i.isActive).map(i => <option key={i.id} value={i.id}>{i.code} — {i.description}</option>)}</select>
            : d.items.find(i => i.id === o.contractItemId)?.code ?? 'تلقائي' },
        ]} rows={d.orders} rowKey={o => o.id} empty="لا توجد طلبات مرتبطة بالعقد بعد (تُربط عند تحويل عرض السعر أو من صفحة الطلب)." />
      </Card>
      {edit && <ItemModal contractId={id} item={edit === 'new' ? null : edit} sites={look.data?.sites ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); q.refetch() }} />}
    </div>
  )
}

function ItemModal({ contractId, item, sites, onClose, onSaved }: { contractId: string; item: ItemView | null; sites: Lookups['sites']; onClose: () => void; onSaved: () => void }) {
  const r = useRun(onSaved)
  const [unit, setUnit] = useState(item?.unit ?? 'Trip')
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = {
      code: f.get('code'), description: f.get('description'), unit, unitPrice: Number(f.get('unitPrice')), qty: unit === 'Lump' ? 1 : Number(f.get('qty')), unitName: unit === 'Measured' ? f.get('unitName') : null,
      siteId: f.get('siteId') || null, product: f.get('product') || null, sortOrder: Number(f.get('sortOrder') || 0), isActive: f.get('isActive') === 'on',
    }
    r.run(() => item ? api(`/api/contracts/${contractId}/items/${item.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post(`/api/contracts/${contractId}/items`, body), item ? 'حُفظ البند' : 'أُضيف البند')
  }
  return <Modal open onClose={onClose} title={item ? `تعديل البند ${item.code}` : 'بند جديد'} width={640}
    actions={<><Button type="submit" form="item-form" variant="primary" loading={r.busy} data-act="save-item">حفظ</Button>
      {item && <Button variant="danger" onClick={() => r.run(() => api(`/api/contracts/${contractId}/items/${item.id}`, { method: 'DELETE' }), 'حُذف البند أو أُوقف')}>حذف</Button>}<Button onClick={onClose}>إلغاء</Button></>}>
    <form id="item-form" onSubmit={submit} className="ds-stack" aria-label="بند العقد">
      <div className="ds-form-grid">
        <Field label="الرمز" required><input name="code" required maxLength={20} defaultValue={item?.code} /></Field>
        <Field label="الوصف" required><input name="description" required maxLength={300} defaultValue={item?.description} /></Field>
        <Field label="الوحدة" required hint={unit === 'Lump' ? 'يُطالب به بنسبة إنجاز تراكمية حتى 100%' : unit === 'Measured' ? 'يُطالب به بالكمية التراكمية المنفذة × سعر الوحدة' : undefined}>
          <select name="unit" value={unit} onChange={e => setUnit(e.target.value)}><option value="Trip">رحلة</option><option value="Liter">لتر</option><option value="Lump">مقطوع (نسبة إنجاز)</option><option value="Measured">بالكمية (م³ / طن / م…)</option></select></Field>
        {unit === 'Measured' && <Field label="اسم الوحدة" required><input name="unitName" required maxLength={20} defaultValue={item?.unitName ?? ''} placeholder="م³" /></Field>}
        <Field label={unit === 'Lump' ? 'قيمة البند المقطوع (ر.س)' : 'سعر الوحدة (ر.س)'} required><input name="unitPrice" type="number" min={0} step={unit === 'Lump' ? '0.01' : '0.0001'} required defaultValue={item?.unitPrice} /></Field>
        {unit !== 'Lump' && <Field label="الكمية المتعاقد عليها" required><input name="qty" type="number" min={0} step="any" required defaultValue={item?.qty} /></Field>}
        {!isProgressUnit(unit) && <Field label="موقع التسليم" hint="رحلات هذا الموقع تُحسب على البند"><select name="siteId" defaultValue={item?.siteId ?? ''}><option value="">أي موقع</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name} — {s.site}</option>)}</select></Field>}
        {!isProgressUnit(unit) && <Field label="المنتج"><input name="product" maxLength={40} defaultValue={item?.product ?? ''} placeholder="ديزل" /></Field>}
        <Field label="الترتيب"><input name="sortOrder" type="number" defaultValue={item?.sortOrder ?? 0} /></Field>
        <Field label="ساري" inline><input name="isActive" type="checkbox" defaultChecked={item?.isActive ?? true} /></Field>
      </div>
      {r.error && <div className="err" role="alert">{r.error}</div>}
    </form>
  </Modal>
}
