// «التخليص الجمركي» (docs/TRADE.md): clearance quotes and contracts, the transaction from documents received to delivery, document receipt,
// payment requests (duties and fees paid on the customer's behalf), revenue vs pass-through charges, the clearance invoice, reports.
// Section «Customs»: View reads, Edit records; accepting / activating agreements, approving payment requests and issuing invoices need «الاعتماد».
import { useState, type FormEvent } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Anchor, BadgeDollarSign, BookOpen, ChartPie, ClipboardList, FileCheck2, FileSignature, FileStack, Landmark, Link2, ListOrdered, Plus, ReceiptText, Scale, Send, ShieldCheck, Tags, Wallet } from 'lucide-react'
import { api, can, post, type Me } from '../../api'
import { Alert, Badge, Button, Card, CellText, DataTable, DateCell, DocExport, EmptyState, ExportButton, Field, ListCard, Modal, PageHeader, Skeleton, StageTimeline, StatStrip, StatTile, StatusTabs, filterText, type XField } from '../../ds'
import {
  BalancesPage, ChargesCard, EditBtn, EventsPage, Facts, FilesCard, InvoicesPage, LookupSelect, LookupsPage, ModuleHome, OpeningsPage, ProfitTiles, ReportPage, StatementPage,
  day, formOf, ksaToday, money, useAct, useLookups, useTradeCustomers, type Charge, type FileRow, type Profit, type ReportDef, type ScreenGroups,
} from './kit'

const API = '/api/customs'
const STAGE: Record<string, string> = { DocsReceived: 'استلام المستندات', DeclarationFiled: 'تقديم البيان', Inspection: 'المعاينة', DutiesPaid: 'سداد الرسوم', Released: 'الإفراج', Delivered: 'التسليم', Cancelled: 'ملغاة' }
const FLOW = ['DocsReceived', 'DeclarationFiled', 'Inspection', 'DutiesPaid', 'Released', 'Delivered']
const DOC: Record<string, string> = { BillOfLading: 'بوليصة الشحن', AirWaybill: 'بوليصة الشحن الجوي', Manifest: 'المانيفست', CommercialInvoice: 'الفاتورة التجارية', PackingList: 'قائمة التعبئة', CertificateOfOrigin: 'شهادة المنشأ', DeliveryOrder: 'إذن التسليم', ImportLicense: 'رخصة الاستيراد', Other: 'أخرى' }
const AG_STATUS: Record<string, string> = { Draft: 'مسودة', Sent: 'مرسل', Accepted: 'مقبول', Rejected: 'مرفوض', Active: 'ساري', Expired: 'منتهٍ' }

interface Txn {
  id: string; no: string; customerId: string; customerName: string; importer?: string; direction: string; directionLabel: string; mode: string; modeLabel: string; docType: string; docNo: string
  portId?: string; port?: string; officeId?: string; office?: string; agentId?: string; agent?: string; hsCodeId?: string; hsCode?: string; agreementId?: string; shipmentId?: string; shipmentNo?: string
  arrivalDate?: string; daysSinceArrival?: number; containers: { no: string; size: string; type?: string; seal?: string; weightKg?: number }[]; containerCount: number; teu: number; packages: number; weightKg?: number
  goodsValue?: number; goods?: string; declarationNo?: string; declarationDate?: string; stage: string; stageLabel: string; stageIndex: number; stageAt?: string; tripIds: string[]; note?: string; createdAt: string
  docs: number; profit?: Profit | null; invoiced: boolean
}
interface Agreement { id: string; no: string; kind: string; kindLabel: string; customerId: string; customerName: string; title: string; from: string; to?: string; paymentDays: number; status: string; statusLabel: string; lines: { chargeTypeId?: string; name: string; basis: string; basisLabel: string; rate: number; vatable: boolean }[]; note?: string; createdAt: string }
interface PayReq { id: string; no: string; txnId: string; payee: string; lines: { chargeTypeId?: string; name: string; amount: number }[]; amount: number; status: string; statusLabel: string; note?: string; requestedAt: string; decidedAt?: string; decisionNote?: string; paidAt?: string; paidRef?: string }

export default function Customs({ me }: { me?: Me }) {
  return (
    <Routes>
      <Route index element={<Home me={me} />} />
      <Route path="agreements" element={<Agreements me={me} />} />
      <Route path="agreements/:id" element={<AgreementView />} />
      <Route path="txns" element={<Txns me={me} />} />
      <Route path="txns/:id" element={<TxnView />} />
      <Route path="payment-requests" element={<PayReqs />} />
      <Route path="invoices" element={<InvoicesPage module="customs" back="التخليص الجمركي" />} />
      <Route path="statement" element={<StatementPage module="customs" back="التخليص الجمركي" />} />
      <Route path="balances" element={<BalancesPage module="customs" back="التخليص الجمركي" />} />
      <Route path="openings" element={<OpeningsPage module="customs" back="التخليص الجمركي" />} />
      <Route path="events" element={<EventsPage module="customs" back="التخليص الجمركي" />} />
      <Route path="lookups" element={<LookupsPage module="customs" title="بيانات التخليص الأساسية" back="التخليص الجمركي" />} />
      <Route path="reports/:name?" element={<ReportPage module="customs" api={`${API}/reports`} reports={REPORTS} back="التخليص الجمركي" rowLink={r => r.id && r.no && String(r.no).startsWith('CL') ? `/customs/txns/${r.id}` : undefined} />} />
    </Routes>
  )
}

const REPORTS: ReportDef[] = [
  { name: 'profit', title: 'ربحية المعاملات (تفصيلي)', text: 'إيراد الخدمات وتكلفة الوكلاء والربح لكل معاملة، والمصروفات على حساب العميل المستردة وغير المستردة.', period: true },
  { name: 'profit-total', title: 'ربحية المعاملات (إجمالي)', text: 'الإجمالي حسب العميل والشهر.', period: true },
  { name: 'uninvoiced', title: 'المعاملات غير المفوترة', text: 'بنود إيراد ومصروفات مفتوحة لم تدخل فاتورة.' },
  { name: 'outstanding', title: 'الفواتير غير المحصلة', text: 'فواتير التخليص الصادرة بمتبقٍ وأيام التأخير.' },
  { name: 'status', title: 'المعاملات حسب الحالة وتاريخ الوصول', text: 'عدد المعاملات في كل مرحلة وحسب تاريخ الوصول.', period: true },
  { name: 'bl', title: 'تقرير البوالص', text: 'البوالص ونوعها والحاويات والميناء والوكيل والمرحلة.', period: true },
]

function Home({ me }: { me?: Me }) {
  const q = useQuery({ queryKey: ['customs', 'txns', 'home'], queryFn: () => api<{ counts: Record<string, number> }>(`${API}/txns?open=true`) })
  const pr = useQuery({ queryKey: ['customs', 'pr', 'home'], queryFn: () => api<{ rows: unknown[] }>(`${API}/payment-requests?status=Requested`) })
  const c = q.data?.counts ?? {}
  const open = FLOW.slice(0, 5).reduce((s, k) => s + (c[k] ?? 0), 0)
  const groups: ScreenGroups = [
    ['البيانات الأساسية', [
      { to: '/customs/lookups?kind=customs.charge', label: 'بنود المعاملات', icon: Tags, text: 'خدمات، مصروفات على حساب العميل، تكاليف' },
      { to: '/customs/lookups?kind=trade.agent', label: 'الوكلاء الملاحيون', icon: Anchor },
      { to: '/customs/lookups?kind=trade.port', label: 'الموانئ والمنافذ', icon: Anchor },
      { to: '/customs/lookups?kind=customs.office', label: 'المكاتب الجمركية', icon: Landmark },
      { to: '/customs/lookups?kind=customs.hs', label: 'رموز النظام المنسق', icon: ListOrdered },
      { to: '/customs/openings', label: 'الأرصدة الافتتاحية', icon: Scale },
    ]],
    ['الإدخالات اليومية', [
      { to: '/customs/agreements', label: 'عروض الأسعار والعقود', icon: FileSignature },
      { to: '/customs/txns', label: 'معاملات التخليص', icon: ClipboardList, text: 'من استلام المستندات إلى التسليم' },
      { to: '/customs/payment-requests', label: 'طلبات الصرف', icon: Wallet, text: 'رسوم وجمارك على حساب العميل' },
      { to: '/customs/invoices', label: 'فواتير التخليص', icon: ReceiptText },
    ]],
    ['التقارير', [...REPORTS.map(r => ({ to: `/customs/reports/${r.name}`, label: r.title, icon: ChartPie, text: r.text })),
      { to: '/customs/statement', label: 'كشف حساب عميل', icon: BookOpen }, { to: '/customs/balances', label: 'أرصدة العملاء وأعمار الديون', icon: Scale }]],
    ['الإعدادات', [{ to: '/customs/events', label: 'الأحداث المحاسبية', icon: BadgeDollarSign, text: 'ما رُفع لوحدة المحاسبة' }, { to: '/modules', label: 'تفعيل الوحدة', icon: ShieldCheck, show: can(me, 'Users') }]],
  ]
  return <ModuleHome module="customs" title="التخليص الجمركي" icon={FileCheck2} subtitle="معاملات العملاء من استلام المستندات حتى التسليم، بإيراداتها ومصروفاتها وفواتيرها." groups={groups} tiles={
    <StatStrip label="ملخص" min={150}>
      <StatTile label="معاملات مفتوحة" value={q.data ? open : '—'} to="/customs/txns" data-k="open" />
      <StatTile label="بانتظار تقديم البيان" value={c.DocsReceived ?? '—'} to="/customs/txns?tab=DocsReceived" data-k="docs" />
      <StatTile label="أُفرج عنها ولم تُسلّم" value={c.Released ?? '—'} to="/customs/txns?tab=Released" data-k="released" />
      <StatTile label="طلبات صرف بانتظار الاعتماد" value={pr.data?.rows.length ?? '—'} tone={pr.data?.rows.length ? 'warn' : ''} to="/customs/payment-requests" data-k="pr" />
    </StatStrip>} />
}

// ───────────── agreements ─────────────

const AG_X: XField[] = [{ path: 'no', label: 'الرقم' }, { path: 'kindLabel', label: 'النوع' }, { path: 'customerName', label: 'العميل' }, { path: 'title', label: 'العنوان' }, { path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' }, { path: 'paymentDays', label: 'أيام السداد', type: 'int' }, { path: 'statusLabel', label: 'الحالة' }]

function Agreements({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const kind = sp.get('kind') ?? ''
  const q = useQuery({ queryKey: ['customs', 'agreements', kind], queryFn: () => api<Agreement[]>(`${API}/agreements${kind ? `?kind=${kind}` : ''}`) })
  const [adding, setAdding] = useState(false)
  return (
    <div className="ds-stack" data-page="customs-agreements">
      <PageHeader title="عروض الأسعار والعقود" crumbs={[{ label: 'التخليص الجمركي', to: '/customs' }]} subtitle="أسعار الخدمات للعميل (للمعاملة أو للحاوية أو للطرد)؛ تُطبق على المعاملة بضغطة."
        actions={can(me, 'Customs', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>عرض أو عقد</Button>} />
      <ListCard tabs={<StatusTabs label="النوع" value={kind} onChange={v => setSp(v ? { kind: v } : {}, { replace: true })} items={[{ key: '', label: 'الكل' }, { key: 'Quote', label: 'عروض الأسعار' }, { key: 'Contract', label: 'العقود' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.length ?? ''}</span><ExportButton title="عروض وعقود التخليص" path={`${API}/agreements${kind ? `?kind=${kind}` : ''}`} columns={AG_X} /></div>}>
        <DataTable className="ds-table stack" rows={q.data} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/customs/agreements/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no, 'data-status': r.status })} empty={<EmptyState icon={FileSignature} title="لا عروض ولا عقود." />} columns={[
          { key: 't', header: 'العنوان', sm: 'lead', render: r => <CellText strong main={r.title} sub={`${r.no} · ${r.kindLabel}`} /> },
          { key: 'c', header: 'العميل', render: r => r.customerName },
          { key: 'p', header: 'الفترة', render: r => <span className="num">{day(r.from)} — {day(r.to)}</span> },
          { key: 'l', header: 'البنود', num: true, render: r => r.lines.length },
          { key: 's', header: 'الحالة', render: r => <Badge tone={r.status === 'Active' || r.status === 'Accepted' ? 'ok' : r.status === 'Rejected' || r.status === 'Expired' ? 'muted' : 'info'} dot>{r.statusLabel}</Badge> },
        ]} />
      </ListCard>
      {adding && <AgreementForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function AgreementForm({ ag, onClose }: { ag?: Agreement; onClose: () => void }) {
  const custs = useTradeCustomers(); const lk = useLookups('customs'); const nav = useNavigate()
  const [lines, setLines] = useState<{ chargeTypeId?: string; name: string; basis: string; rate: number; vatable: boolean }[]>(ag?.lines.map(l => ({ chargeTypeId: l.chargeTypeId, name: l.name, basis: l.basis, rate: l.rate, vatable: l.vatable })) ?? [{ chargeTypeId: '', name: '', basis: 'PerTxn', rate: 0, vatable: true }])
  const { busy, err, act } = useAct([['customs']])
  const items = lk.of('customs.charge').filter(r => r.group === 'Service')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    const body = { kind: s('kind'), customerId: s('customerId'), title: s('title'), from: s('from'), to: s('to'), paymentDays: n('paymentDays') ?? 30, note: s('note'),
      lines: lines.map(l => ({ chargeTypeId: l.chargeTypeId || null, name: l.name || null, basis: l.basis, rate: Number(l.rate), vatable: l.vatable })) }
    act(() => ag ? api<Agreement>(`${API}/agreements/${ag.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<Agreement>(`${API}/agreements`, body), 'حُفظ.', r => { onClose(); if (!ag && r) nav(`/customs/agreements/${r.id}`) })
  }
  const upd = (i: number, k: string, v: unknown) => setLines(ls => ls.map((l, j) => j === i ? { ...l, [k]: v } : l))
  return (
    <Modal open onClose={onClose} title={ag ? `تعديل ${ag.no}` : 'عرض سعر أو عقد تخليص'} width={720}>
      <form className="ds-stack" onSubmit={submit} aria-label="اتفاقية تخليص">
        <div className="sg-form">
          <Field label="النوع"><select name="kind" defaultValue={ag?.kind ?? 'Quote'}><option value="Quote">عرض سعر</option><option value="Contract">عقد</option></select></Field>
          <LookupSelect name="customerId" label="العميل" required empty="اختر" rows={custs.data ?? []} value={ag?.customerId} />
          <Field label="العنوان" required><input name="title" required minLength={3} maxLength={150} defaultValue={ag?.title} /></Field>
          <Field label="من" required><input name="from" type="date" required defaultValue={ag?.from ?? ksaToday()} /></Field>
          <Field label="إلى"><input name="to" type="date" defaultValue={ag?.to} /></Field>
          <Field label="أيام السداد"><input name="paymentDays" type="number" min={0} max={365} defaultValue={ag?.paymentDays ?? 30} /></Field>
        </div>
        <Card title="البنود" actions={<Button size="sm" icon={Plus} onClick={() => setLines([...lines, { chargeTypeId: '', name: '', basis: 'PerTxn', rate: 0, vatable: true }])}>بند</Button>}>
          {lines.map((l, i) => <div key={i} className="sg-form trade-line" data-line={i}>
            <Field label="البند"><select value={l.chargeTypeId ?? ''} onChange={e => upd(i, 'chargeTypeId', e.target.value)}><option value="">اسم حر</option>{items.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <Field label="الاسم"><input value={l.name ?? ''} onChange={e => upd(i, 'name', e.target.value)} maxLength={150} /></Field>
            <Field label="الأساس"><select value={l.basis} onChange={e => upd(i, 'basis', e.target.value)}><option value="PerTxn">للمعاملة</option><option value="PerContainer">للحاوية</option><option value="PerPackage">للطرد</option></select></Field>
            <Field label="السعر"><input type="number" min={0} step="any" value={l.rate} onChange={e => upd(i, 'rate', e.target.value)} required /></Field>
            <label className="row"><input type="checkbox" checked={l.vatable} onChange={e => upd(i, 'vatable', e.target.checked)} /> ضريبة</label>
            {lines.length > 1 && <Button size="sm" variant="quiet" onClick={() => setLines(lines.filter((_, j) => j !== i))}>حذف</Button>}
          </div>)}
        </Card>
        <Field label="ملاحظة"><input name="note" maxLength={1000} defaultValue={ag?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

function AgreementView() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['customs', 'agreement', id], queryFn: () => api<{ agreement: Agreement; txns: { id: string; no: string; docNo: string; stage: string }[]; can: { edit: boolean; approve: boolean } }>(`${API}/agreements/${id}`) })
  const { busy, err, act } = useAct([['customs']])
  const [editing, setEditing] = useState(false)
  const d = q.data, g = d?.agreement
  if (!d || !g) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  const move = (s: string, ok: string) => act(() => post(`${API}/agreements/${id}/status`, { status: s }), ok)
  const quote = g.kind === 'Quote'
  return (
    <div className="ds-stack" data-page="customs-agreement" data-status={g.status}>
      <PageHeader title={g.title} crumbs={[{ label: 'التخليص الجمركي', to: '/customs' }, { label: 'العروض والعقود', to: '/customs/agreements' }]} chips={<><Badge tone="info" dot>{g.statusLabel}</Badge><span className="num">{g.no}</span> · {g.kindLabel}</>}
        actions={<>
          {d.can.edit && <EditBtn onClick={() => setEditing(true)} />}
          {g.status === 'Draft' && d.can.edit && <Button icon={Send} loading={busy} onClick={() => move('Sent', 'أُرسل.')}>تم الإرسال للعميل</Button>}
          {d.can.approve && quote && (g.status === 'Draft' || g.status === 'Sent') && <><Button variant="primary" loading={busy} onClick={() => move('Accepted', 'قُبل العرض.')}>قبول العميل</Button><Button variant="quiet" onClick={() => move('Rejected', 'رُفض.')}>رفض</Button></>}
          {d.can.approve && !quote && (g.status === 'Draft' || g.status === 'Sent') && <Button variant="primary" loading={busy} onClick={() => move('Active', 'اعتُمد العقد.')}>اعتماد العقد</Button>}
          {(g.status === 'Active' || g.status === 'Accepted') && <Button variant="quiet" onClick={() => move('Expired', 'انتهى.')}>إنهاء</Button>}
          <DocExport compact title={g.kindLabel} no={g.no} path={`${API}/agreements/${id}`} data={d as never} fields={AG_X.map(c => ({ ...c, path: `agreement.${c.path}` }))} date={g.from}
            sheets={[{ name: 'البنود', rows: 'agreement.lines', columns: [{ path: 'name', label: 'البند' }, { path: 'basisLabel', label: 'الأساس' }, { path: 'rate', label: 'السعر', type: 'money' }, { path: 'vatable', label: 'ضريبة', type: 'bool' }] }]} />
        </>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {editing && <AgreementForm ag={g} onClose={() => setEditing(false)} />}
      <Facts title="البيانات" items={[{ k: 'العميل', v: g.customerName }, { k: 'الفترة', v: <span className="num">{day(g.from)} — {day(g.to)}</span> }, { k: 'أيام السداد', v: g.paymentDays }, g.note ? { k: 'ملاحظة', v: g.note } : null]} />
      <Card title="البنود" flush><div className="ds-list"><DataTable className="ds-table stack" rows={g.lines} rowKey={(l, i) => `${l.name}-${i}`} columns={[
        { key: 'n', header: 'البند', sm: 'lead', render: l => l.name }, { key: 'b', header: 'الأساس', render: l => l.basisLabel }, { key: 'r', header: 'السعر', num: true, render: l => money(l.rate) }, { key: 'v', header: 'ضريبة', render: l => l.vatable ? 'نعم' : 'لا' },
      ]} /></div></Card>
      <Card title="المعاملات على هذه الاتفاقية" flush>{d.txns.length === 0 ? <EmptyState title="لا معاملات." /> : <ul className="trade-files">{d.txns.map(t => <li key={t.id}><Link to={`/customs/txns/${t.id}`}>{t.no}</Link> <small>{t.docNo} · {STAGE[t.stage]}</small></li>)}</ul>}</Card>
    </div>
  )
}

// ───────────── transactions ─────────────

const TXN_X: XField[] = [
  { path: 'no', label: 'المعاملة' }, { path: 'customerName', label: 'العميل' }, { path: 'directionLabel', label: 'الاتجاه' }, { path: 'modeLabel', label: 'النوع' }, { path: 'docNo', label: 'البوليصة' },
  { path: 'port', label: 'الميناء' }, { path: 'agent', label: 'الوكيل' }, { path: 'arrivalDate', label: 'الوصول', type: 'date' }, { path: 'containerCount', label: 'الحاويات', type: 'int', sum: true },
  { path: 'packages', label: 'الطرود', type: 'int', sum: true }, { path: 'declarationNo', label: 'البيان' }, { path: 'stageLabel', label: 'المرحلة' },
  { path: 'profit.revenue', label: 'الإيراد', type: 'money', sum: true }, { path: 'profit.cost', label: 'التكلفة', type: 'money', sum: true }, { path: 'profit.profit', label: 'الربح', type: 'money', sum: true },
  { path: 'profit.disbursements', label: 'مصروفات العميل', type: 'money', sum: true }, { path: 'profit.uninvoiced', label: 'غير مفوتر', type: 'money', sum: true },
]

function Txns({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? 'open'; const qtext = sp.get('q') ?? ''; const cust = sp.get('customer') ?? ''
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  const qs = new URLSearchParams({ ...(tab === 'open' ? { open: 'true' } : tab === 'uninvoiced' ? { uninvoiced: 'true' } : tab !== 'all' ? { stage: tab } : {}), ...(qtext ? { q: qtext } : {}), ...(cust ? { customerId: cust } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) })
  const q = useQuery({ queryKey: ['customs', 'txns', qs.toString()], queryFn: () => api<{ counts: Record<string, number>; rows: Txn[] }>(`${API}/txns?${qs}`) })
  const custs = useTradeCustomers()
  const [adding, setAdding] = useState(false)
  const [sel, setSel] = useState<string[]>([])
  const { busy, err, act } = useAct([['customs'], ['trade']])
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const c = q.data?.counts ?? {}
  const selRows = q.data?.rows.filter(r => sel.includes(r.id)) ?? []
  const oneCustomer = selRows.length > 0 && selRows.every(r => r.customerId === selRows[0].customerId)
  return (
    <div className="ds-stack" data-page="customs-txns">
      <PageHeader title="معاملات التخليص" crumbs={[{ label: 'التخليص الجمركي', to: '/customs' }]} subtitle="حدد معاملات لنفس العميل لإصدار فاتورة مجمعة."
        actions={<>{sel.length > 0 && <Button icon={ReceiptText} disabled={!oneCustomer} loading={busy} onClick={() => act(() => post<{ id: string; no: string }>(`${API}/invoices`, { txnIds: sel, note: null }), 'أُنشئت فاتورة مسودة.', r => r && nav(`/trade/invoices/${r.id}`))}>فاتورة مجمعة ({sel.length})</Button>}
          {can(me, 'Customs', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>معاملة</Button>}</>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {sel.length > 0 && !oneCustomer && <Alert tone="warn">الفاتورة المجمعة لعميل واحد.</Alert>}
      <ListCard tabs={<StatusTabs label="المرحلة" value={tab} onChange={v => set('tab', v)} items={[{ key: 'open', label: 'المفتوحة' }, ...FLOW.map(s => ({ key: s, label: STAGE[s], count: c[s] })), { key: 'uninvoiced', label: 'غير مفوترة', tone: 'warn' as const }, { key: 'Cancelled', label: 'ملغاة', count: c.Cancelled }, { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar">
          <input type="search" aria-label="بحث" placeholder="رقم المعاملة أو البوليصة أو البيان" defaultValue={qtext} onKeyDown={e => { if (e.key === 'Enter') set('q', (e.target as HTMLInputElement).value.trim()) }} />
          <select aria-label="العميل" value={cust} onChange={e => set('customer', e.target.value)}><option value="">كل العملاء</option>{custs.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <label>وصول من <input type="date" value={from} onChange={e => set('from', e.target.value)} /></label><label>إلى <input type="date" value={to} onChange={e => set('to', e.target.value)} /></label>
          <span className="ds-count num">{q.data?.rows.length ?? ''}</span>
          <ExportButton title="معاملات التخليص" path={`${API}/txns?${qs}`} rows="rows" columns={TXN_X} filters={filterText([['المرحلة', STAGE[tab] ?? tab], ['العميل', cust && custs.data?.find(x => x.id === cust)?.name], ['من', from], ['إلى', to]])} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/customs/txns/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no, 'data-stage': r.stage })}
          empty={<EmptyState icon={ClipboardList} title="لا معاملات." />} columns={[
            { key: 'x', header: 'تحديد', render: r => <input type="checkbox" aria-label={`تحديد ${r.no}`} checked={sel.includes(r.id)} onClick={e => e.stopPropagation()} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(i => i !== r.id))} /> },
            { key: 'n', header: 'المعاملة', sm: 'lead', render: r => <CellText strong main={r.no} sub={`${r.customerName} · ${r.docNo}`} mainNum /> },
            { key: 'm', header: 'النوع', render: r => <CellText main={r.directionLabel} sub={r.modeLabel} /> },
            { key: 'p', header: 'الميناء / الوصول', render: r => <CellText main={r.port ?? '—'} sub={r.arrivalDate ? `${day(r.arrivalDate)}${r.daysSinceArrival != null && r.daysSinceArrival > 0 ? ` · منذ ${r.daysSinceArrival} يوم` : ''}` : undefined} subNum /> },
            { key: 'c', header: 'الحاويات', num: true, render: r => r.containerCount || r.packages },
            { key: 's', header: 'المرحلة', render: r => <Badge tone={r.stage === 'Delivered' ? 'ok' : r.stage === 'Cancelled' ? 'muted' : 'info'} dot>{r.stageLabel}</Badge> },
            { key: 'pr', header: 'الربح', num: true, render: r => r.profit ? <CellText main={money(r.profit.profit)} sub={r.profit.uninvoiced || r.profit.unrecovered ? 'غير مفوتر' : undefined} /> : '—' },
          ]} />
      </ListCard>
      {adding && <TxnForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function TxnForm({ t, onClose }: { t?: Txn; onClose: () => void }) {
  const custs = useTradeCustomers(); const lk = useLookups('customs'); const nav = useNavigate()
  const [cust, setCust] = useState(t?.customerId ?? '')
  const ags = useQuery({ queryKey: ['customs', 'agreements', 'for', cust], queryFn: () => api<Agreement[]>(`${API}/agreements?customerId=${cust}`), enabled: !!cust })
  const [boxes, setBoxes] = useState(t?.containers.map(c => ({ ...c })) ?? [])
  const { busy, err, act } = useAct([['customs']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    const body = { customerId: cust, importer: s('importer'), direction: s('direction'), mode: s('mode'), docType: s('docType'), docNo: s('docNo'), portId: s('portId'), officeId: s('officeId'), agentId: s('agentId'),
      agreementId: s('agreementId'), hsCodeId: s('hsCodeId'), arrivalDate: s('arrivalDate'), containers: boxes.filter(b => b.no.trim()), packages: n('packages') ?? 0, weightKg: n('weightKg'), goodsValue: n('goodsValue'),
      goods: s('goods'), declarationNo: s('declarationNo'), declarationDate: s('declarationDate'), note: s('note') }
    act(() => t ? api<{ txn: Txn }>(`${API}/txns/${t.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{ txn: Txn }>(`${API}/txns`, body), 'حُفظت المعاملة.', r => { onClose(); if (!t && r) nav(`/customs/txns/${r.txn.id}`) })
  }
  return (
    <Modal open onClose={onClose} title={t ? `تعديل ${t.no}` : 'معاملة تخليص جديدة'} width={760}>
      <form className="ds-stack" onSubmit={submit} aria-label="معاملة تخليص">
        <div className="sg-form">
          <Field label="العميل" required><select required value={cust} onChange={e => setCust(e.target.value)}><option value="">اختر</option>{custs.data?.map(c => <option key={c.id} value={c.id}>{c.name}{c.site ? ` — ${c.site}` : ''}</option>)}</select></Field>
          <Field label="المستورد / المصدّر"><input name="importer" maxLength={150} defaultValue={t?.importer} /></Field>
          <Field label="الاتجاه"><select name="direction" defaultValue={t?.direction ?? 'Import'}><option value="Import">استيراد</option><option value="Export">تصدير</option></select></Field>
          <Field label="النوع"><select name="mode" defaultValue={t?.mode ?? 'Sea'}><option value="Sea">بحري</option><option value="Air">جوي</option><option value="Land">بري</option></select></Field>
          <Field label="المستند"><select name="docType" defaultValue={t?.docType ?? 'BL'}><option value="BL">بوليصة شحن</option><option value="AWB">بوليصة جوية</option><option value="Manifest">مانيفست</option></select></Field>
          <Field label="رقم البوليصة" required><input name="docNo" required minLength={2} maxLength={60} defaultValue={t?.docNo} dir="ltr" /></Field>
          <LookupSelect name="portId" label="الميناء / المنفذ" rows={lk.of('trade.port')} value={t?.portId} />
          <LookupSelect name="officeId" label="المكتب الجمركي" rows={lk.of('customs.office')} value={t?.officeId} />
          <LookupSelect name="agentId" label="الوكيل الملاحي" rows={lk.of('trade.agent')} value={t?.agentId} />
          <Field label="الاتفاقية"><select name="agreementId" defaultValue={t?.agreementId ?? ''}><option value="">بدون</option>{ags.data?.filter(a => a.status === 'Active' || a.status === 'Accepted').map(a => <option key={a.id} value={a.id}>{a.no} — {a.title}</option>)}</select></Field>
          <LookupSelect name="hsCodeId" label="رمز النظام المنسق" rows={lk.of('customs.hs')} value={t?.hsCodeId} />
          <Field label="تاريخ الوصول"><input name="arrivalDate" type="date" defaultValue={t?.arrivalDate} /></Field>
          <Field label="الطرود"><input name="packages" type="number" min={0} defaultValue={t?.packages ?? 0} /></Field>
          <Field label="الوزن (كجم)"><input name="weightKg" type="number" min={0} step="any" defaultValue={t?.weightKg} /></Field>
          <Field label="قيمة البضاعة"><input name="goodsValue" type="number" min={0} step="any" defaultValue={t?.goodsValue} /></Field>
          <Field label="رقم البيان"><input name="declarationNo" maxLength={40} defaultValue={t?.declarationNo} dir="ltr" /></Field>
          <Field label="تاريخ البيان"><input name="declarationDate" type="date" defaultValue={t?.declarationDate} /></Field>
        </div>
        <Field label="البضاعة"><input name="goods" maxLength={500} defaultValue={t?.goods} /></Field>
        <ContainersEditor boxes={boxes} setBoxes={setBoxes} />
        <Field label="ملاحظة"><input name="note" maxLength={1000} defaultValue={t?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

export type Box = { no: string; size: string; type?: string; seal?: string; weightKg?: number }
export function ContainersEditor({ boxes, setBoxes }: { boxes: Box[]; setBoxes: (b: Box[]) => void }) {
  const upd = (i: number, k: keyof Box, v: string) => setBoxes(boxes.map((b, j) => j === i ? { ...b, [k]: k === 'weightKg' ? (v ? Number(v) : undefined) : v } : b))
  return (
    <Card title={`الحاويات (${boxes.length})`} actions={<Button size="sm" icon={Plus} onClick={() => setBoxes([...boxes, { no: '', size: '40' }])}>حاوية</Button>}>
      {boxes.length === 0 ? <small className="sub">لا حاويات (شحنة سائبة أو طرود).</small> : boxes.map((b, i) => <div key={i} className="sg-form trade-line" data-box={i}>
        <Field label="رقم الحاوية"><input value={b.no} onChange={e => upd(i, 'no', e.target.value.toUpperCase())} maxLength={15} dir="ltr" required /></Field>
        <Field label="الحجم"><select value={b.size} onChange={e => upd(i, 'size', e.target.value)}><option value="20">20</option><option value="40">40</option><option value="45">45</option><option value="LCL">LCL</option></select></Field>
        <Field label="النوع"><input value={b.type ?? ''} onChange={e => upd(i, 'type', e.target.value)} maxLength={20} placeholder="HC / RF" dir="ltr" /></Field>
        <Field label="الختم"><input value={b.seal ?? ''} onChange={e => upd(i, 'seal', e.target.value)} maxLength={30} dir="ltr" /></Field>
        <Button size="sm" variant="quiet" onClick={() => setBoxes(boxes.filter((_, j) => j !== i))}>حذف</Button>
      </div>)}
    </Card>
  )
}

interface TxnDetail {
  txn: Txn; agreement?: { id: string; no: string; title: string } | null; trips: { id: string; no: string; status: string }[]; yardItems: { id: string; no: string; ref: string; status: string }[]
  charges: Charge[]; documents: { id: string; type: string; typeLabel: string; ref?: string; original: boolean; receivedAt: string; note?: string; by?: string }[]
  stages: { stage: string; label: string; at?: string; done: boolean }[]; events: { stage: string; label: string; at: string; note?: string; by?: string }[]
  paymentRequests: PayReq[]; invoices: { id: string; no: string; status: string; statusLabel: string; total: number; paid: number }[]; files: FileRow[]
  fasah: { connected: boolean; status: string; message: string; reference?: string }
  can: { edit: boolean; charge: boolean; invoice: boolean; approve: boolean }
}

function TxnView() {
  const { id } = useParams(); const nav = useNavigate()
  const key = ['customs', 'txn', id!]
  const q = useQuery({ queryKey: key, queryFn: () => api<TxnDetail>(`${API}/txns/${id}`) })
  const lk = useLookups('customs')
  const { busy, err, act } = useAct([['customs'], ['trade']])
  const [mode, setMode] = useState<'' | 'edit' | 'stage' | 'doc' | 'pr' | 'link'>('')
  const [prLines, setPrLines] = useState([{ chargeTypeId: '', name: '', amount: '' }])
  const d = q.data, t = d?.txn
  if (!d || !t) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={10} h={18} />
  const nexts = FLOW.filter((_, i) => i > t.stageIndex)
  return (
    <div className="ds-stack" data-page="customs-txn" data-stage={t.stage} data-no={t.no}>
      <PageHeader title={<>معاملة <span className="num">{t.no}</span></>} crumbs={[{ label: 'التخليص الجمركي', to: '/customs' }, { label: 'المعاملات', to: '/customs/txns' }]}
        subtitle={`${t.customerName} · ${t.directionLabel} ${t.modeLabel} · ${t.docNo}`} chips={<Badge tone={t.stage === 'Delivered' ? 'ok' : t.stage === 'Cancelled' ? 'muted' : 'info'} dot>{t.stageLabel}</Badge>}
        actions={<>
          {d.can.edit && nexts.length > 0 && <Button variant="primary" onClick={() => setMode('stage')}>المرحلة التالية</Button>}
          {d.can.edit && <Button icon={FileStack} onClick={() => setMode('doc')}>استلام مستند</Button>}
          {d.can.charge && <Button icon={Wallet} onClick={() => setMode('pr')}>طلب صرف</Button>}
          {d.can.invoice && <Button icon={ReceiptText} loading={busy} onClick={() => act(() => post<{ id: string }>(`${API}/invoices`, { txnIds: [t.id], note: null }), 'أُنشئت فاتورة مسودة.', r => r && nav(`/trade/invoices/${r.id}`))}>فاتورة</Button>}
          {d.can.edit && <Button variant="quiet" icon={Link2} onClick={() => setMode('link')}>ربط</Button>}
          {d.can.edit && <EditBtn onClick={() => setMode('edit')} />}
          <DocExport compact title="معاملة تخليص" no={t.no} path={`${API}/txns/${id}`} data={d as never} fields={TXN_X.map(c => ({ ...c, path: `txn.${c.path}`, sum: undefined }))} date={t.createdAt}
            sheets={[{ name: 'البنود', rows: 'charges', columns: [{ path: 'sideLabel', label: 'النوع' }, { path: 'name', label: 'البند' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'vendorName', label: 'الوكيل' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'invoiceNo', label: 'الفاتورة' }] },
              { name: 'المستندات', rows: 'documents', columns: [{ path: 'typeLabel', label: 'المستند' }, { path: 'ref', label: 'المرجع' }, { path: 'original', label: 'أصل', type: 'bool' }, { path: 'receivedAt', label: 'الاستلام', type: 'datetime' }] },
              { name: 'المراحل', rows: 'events', columns: [{ path: 'label', label: 'المرحلة' }, { path: 'at', label: 'التاريخ', type: 'datetime' }, { path: 'by', label: 'بواسطة' }, { path: 'note', label: 'ملاحظة' }] }]} />
        </>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'stage' && <Card title="المرحلة التالية"><form className="sg-form" aria-label="مرحلة المعاملة" onSubmit={e => { e.preventDefault(); const { s } = formOf(e)
        act(() => post(`${API}/txns/${id}/stage`, { stage: s('stage'), note: s('note'), at: s('at') ? new Date(`${s('at')}:00+03:00`).toISOString() : null }), 'حُدّثت المرحلة.', () => setMode('')) }}>
        <Field label="المرحلة"><select name="stage" defaultValue={nexts[0]}>{nexts.map(s => <option key={s} value={s}>{STAGE[s]}</option>)}<option value="Cancelled">إلغاء المعاملة</option></select></Field>
        <Field label="الوقت"><input name="at" type="datetime-local" /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'doc' && <Card title="استلام مستند من العميل"><form className="sg-form" aria-label="استلام مستند" onSubmit={e => { e.preventDefault(); const { s, b } = formOf(e)
        act(() => post(`${API}/txns/${id}/documents`, { type: s('type'), ref: s('ref'), original: b('original'), receivedAt: null, note: s('note') }), 'سُجّل الاستلام.', () => setMode('')) }}>
        <Field label="المستند"><select name="type">{Object.entries(DOC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="المرجع"><input name="ref" maxLength={80} dir="ltr" /></Field><label className="row"><input type="checkbox" name="original" /> أصل</label>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field><Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'pr' && <Card title="طلب صرف على حساب العميل" sub="يُعتمد ثم يُصرف؛ يصبح مصروفًا مستردًا في فاتورة العميل بالتكلفة."><form className="ds-stack" aria-label="طلب صرف" onSubmit={e => { e.preventDefault(); const { s } = formOf(e)
        act(() => post(`${API}/payment-requests`, { txnId: id, payee: s('payee'), note: s('note'), lines: prLines.filter(l => Number(l.amount) > 0).map(l => ({ chargeTypeId: l.chargeTypeId || null, name: l.name || null, amount: Number(l.amount) })) }), 'أُرسل طلب الصرف للاعتماد.', () => { setMode(''); setPrLines([{ chargeTypeId: '', name: '', amount: '' }]) }) }}>
        <Field label="المستفيد" required><input name="payee" required minLength={2} maxLength={150} defaultValue="هيئة الزكاة والضريبة والجمارك" /></Field>
        {prLines.map((l, i) => <div key={i} className="sg-form"><Field label="البند"><select value={l.chargeTypeId} onChange={e => setPrLines(prLines.map((x, j) => j === i ? { ...x, chargeTypeId: e.target.value } : x))}><option value="">اسم حر</option>{lk.of('customs.charge').filter(r => r.group === 'Disbursement').map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <Field label="الاسم"><input value={l.name} maxLength={150} onChange={e => setPrLines(prLines.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></Field>
          <Field label="المبلغ" required><input type="number" min={0.01} step="0.01" required value={l.amount} onChange={e => setPrLines(prLines.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} /></Field></div>)}
        <div className="sg-actions"><Button size="sm" icon={Plus} onClick={() => setPrLines([...prLines, { chargeTypeId: '', name: '', amount: '' }])}>بند</Button></div>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field><Button type="submit" variant="primary" loading={busy}>إرسال للاعتماد</Button></form></Card>}
      {mode === 'link' && <LinkForm id={t.id} shipmentId={t.shipmentId} tripIds={t.tripIds} customerId={t.customerId} onClose={() => setMode('')} />}
      {mode === 'edit' && <TxnForm t={t} onClose={() => setMode('')} />}
      <StageTimeline label="مراحل المعاملة" items={d.stages.map(s => ({ key: s.stage, title: s.label, done: s.done, at: s.at ? <DateCell iso={s.at} /> : undefined, attrs: { 'data-stage': s.stage } }))} />
      <ProfitTiles p={t.profit} />
      <div className="trade-groups">
        <Facts title="الشحنة" items={[
          { k: 'البوليصة', v: <span className="num" dir="ltr">{t.docNo}</span> }, { k: 'الميناء', v: t.port ?? '—' }, { k: 'المكتب الجمركي', v: t.office ?? '—' }, { k: 'الوكيل', v: t.agent ?? '—' },
          { k: 'الوصول', v: <span className="num">{day(t.arrivalDate)}</span> }, { k: 'الحاويات', v: t.containers.map(c => `${c.no} (${c.size})`).join('، ') || '—' }, { k: 'الطرود / الوزن', v: <span className="num">{t.packages} / {t.weightKg ?? '—'}</span> },
          { k: 'البضاعة', v: t.goods ?? '—' }, { k: 'رمز النظام المنسق', v: t.hsCode ?? '—' }, { k: 'قيمة البضاعة', v: <span className="num">{money(t.goodsValue)}</span> },
        ]} />
        <Facts title="البيان والارتباطات" items={[
          { k: 'رقم البيان', v: <span className="num">{t.declarationNo ?? '—'}</span> }, { k: 'تاريخ البيان', v: <span className="num">{day(t.declarationDate)}</span> },
          { k: 'فسح', v: <CellText main={d.fasah.connected ? d.fasah.status : 'غير مربوط'} sub={d.fasah.message} /> },
          d.agreement ? { k: 'الاتفاقية', v: <Link to={`/customs/agreements/${d.agreement.id}`}>{d.agreement.no} — {d.agreement.title}</Link> } : null,
          t.shipmentNo ? { k: 'الشحنة', v: <Link to={`/shipping/shipments/${t.shipmentId}`}>{t.shipmentNo}</Link> } : null,
          d.trips.length ? { k: 'رحلات النقل', v: <>{d.trips.map(x => <Link key={x.id} to={`/trips/${x.id}`} className="num">{x.no} </Link>)}</> } : null,
          d.yardItems.length ? { k: 'في الساحة', v: <>{d.yardItems.map(x => <Link key={x.id} to={`/yards/items/${x.id}`} className="num">{x.ref} </Link>)}</> } : null,
          d.invoices.length ? { k: 'الفواتير', v: <>{d.invoices.map(x => <Link key={x.id} to={`/trade/invoices/${x.id}`} className="num">{x.no} ({x.statusLabel}) </Link>)}</> } : null,
        ]} actions={d.can.edit && <Button size="sm" variant="quiet" onClick={() => act(() => post<{ message: string }>(`${API}/txns/${id}/fasah`), undefined, r => r && alert(r.message))}>إرسال لفسح</Button>} />
      </div>
      <ChargesCard base={`${API}/txns/${id}`} charges={d.charges} module="customs" canEdit={d.can.charge} invalidate={[key, ['customs', 'txns']]}
        extra={d.can.charge && t.agreementId && <Button size="sm" variant="quiet" loading={busy} onClick={() => act(() => post(`${API}/txns/${id}/charges/from-agreement`), 'أُضيفت بنود الاتفاقية.')}>بنود الاتفاقية</Button>} />
      <Card title="طلبات الصرف" flush>{d.paymentRequests.length === 0 ? <EmptyState title="لا طلبات صرف." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.paymentRequests} rowKey={p => p.id} rowAttrs={p => ({ 'data-pr': p.status })} columns={prCols} /></div>}</Card>
      <Card title="المستندات المستلمة" flush>{d.documents.length === 0 ? <EmptyState title="لم يُسجّل استلام مستند." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.documents} rowKey={x => x.id} columns={[
        { key: 't', header: 'المستند', sm: 'lead', render: x => <CellText strong main={x.typeLabel} sub={x.ref} /> }, { key: 'o', header: 'أصل', render: x => x.original ? 'أصل' : 'نسخة' },
        { key: 'a', header: 'الاستلام', render: x => <CellText main={<DateCell iso={x.receivedAt} />} sub={x.by} /> }, { key: 'n', header: 'ملاحظة', render: x => x.note ?? '' }]} /></div>}</Card>
      <FilesCard ownerType="clearance" ownerId={t.id} files={d.files} canEdit={d.can.edit} invalidate={[key]} kinds={['مستند', 'البيان', 'إذن التسليم', 'صورة']} />
    </div>
  )
}

function LinkForm({ id, shipmentId, tripIds, customerId, onClose }: { id: string; shipmentId?: string; tripIds: string[]; customerId: string; onClose: () => void }) {
  const ships = useQuery({ queryKey: ['shipping', 'for', customerId], queryFn: () => api<{ rows: { id: string; no: string; bookingNo?: string }[] }>(`/api/shipping/shipments?customerId=${customerId}`).catch(() => ({ rows: [] })) })
  const trips = useQuery({ queryKey: ['trips', 'for', customerId], queryFn: () => api<{ items: { trip: { id: string; no: string; customerId: string } }[] }>(`/api/trips?size=100`).catch(() => ({ items: [] })) })
  const [sel, setSel] = useState<string[]>(tripIds)
  const { busy, err, act } = useAct([['customs']])
  const mine = trips.data?.items.map(x => x.trip).filter(t => t.customerId === customerId || sel.includes(t.id)) ?? []
  return (
    <Card title="ربط بالشحنة ورحلات النقل"><form className="ds-stack" aria-label="ربط" onSubmit={e => { e.preventDefault(); const { s } = formOf(e); act(() => post(`${API}/txns/${id}/links`, { shipmentId: s('shipmentId'), tripIds: sel }), 'حُفظ الربط.', onClose) }}>
      <Field label="الشحنة الدولية"><select name="shipmentId" defaultValue={shipmentId ?? ''}><option value="">بدون</option>{ships.data?.rows.map(x => <option key={x.id} value={x.id}>{x.no}{x.bookingNo ? ` — ${x.bookingNo}` : ''}</option>)}</select></Field>
      <Field label="رحلات النقل الداخلي">{mine.length === 0 ? <small className="sub">لا رحلات للعميل (أو لا صلاحية للتشغيل).</small> : <div className="trade-checks">{mine.map(t => <label key={t.id} className="row"><input type="checkbox" checked={sel.includes(t.id)} onChange={e => setSel(e.target.checked ? [...sel, t.id] : sel.filter(x => x !== t.id))} /> <span className="num">{t.no}</span></label>)}</div>}</Field>
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
    </form></Card>
  )
}

const prCols = [
  { key: 'n', header: 'الطلب', sm: 'lead' as const, render: (p: PayReq) => <CellText strong main={p.no} sub={p.payee} mainNum /> },
  { key: 'l', header: 'البنود', render: (p: PayReq) => p.lines.map(l => l.name).join('، ') },
  { key: 'a', header: 'المبلغ', num: true, render: (p: PayReq) => money(p.amount) },
  { key: 's', header: 'الحالة', render: (p: PayReq) => <CellText main={<Badge tone={p.status === 'Paid' ? 'ok' : p.status === 'Rejected' ? 'muted' : p.status === 'Approved' ? 'info' : 'warn'} dot>{p.statusLabel}</Badge>} sub={p.paidRef ?? p.decisionNote} /> },
  { key: 'd', header: 'التاريخ', render: (p: PayReq) => <DateCell iso={p.paidAt ?? p.decidedAt ?? p.requestedAt} /> },
]

function PayReqs() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'Requested'
  const q = useQuery({ queryKey: ['customs', 'pr', tab], queryFn: () => api<{ can: { approve: boolean; pay: boolean }; rows: { request: PayReq; txnNo?: string; customer?: string; docNo?: string; requestedBy?: string; decidedBy?: string }[] }>(`${API}/payment-requests${tab !== 'all' ? `?status=${tab}` : ''}`) })
  const { busy, err, act } = useAct([['customs']])
  const c = q.data?.can
  return (
    <div className="ds-stack" data-page="customs-pr">
      <PageHeader title="طلبات الصرف" crumbs={[{ label: 'التخليص الجمركي', to: '/customs' }]} subtitle="الرسوم والجمارك التي ندفعها على حساب العميل: طلب ← اعتماد ← صرف (يصبح مصروفًا مستردًا في فاتورته)." />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => setSp({ tab: v }, { replace: true })} items={[{ key: 'Requested', label: 'بانتظار الاعتماد' }, { key: 'Approved', label: 'معتمدة للصرف' }, { key: 'Paid', label: 'مصروفة' }, { key: 'Rejected', label: 'مرفوضة' }, { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.rows.length ?? ''}</span><ExportButton title="طلبات الصرف" path={`${API}/payment-requests${tab !== 'all' ? `?status=${tab}` : ''}`} rows="rows"
          columns={[{ path: 'request.no', label: 'الطلب' }, { path: 'txnNo', label: 'المعاملة' }, { path: 'customer', label: 'العميل' }, { path: 'request.payee', label: 'المستفيد' }, { path: 'request.amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'request.statusLabel', label: 'الحالة' }, { path: 'requestedBy', label: 'طلبه' }, { path: 'decidedBy', label: 'قرّره' }, { path: 'request.paidRef', label: 'مرجع الصرف' }]} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.request.id} rowAttrs={r => ({ 'data-no': r.request.no, 'data-status': r.request.status })} empty={<EmptyState icon={Wallet} title="لا طلبات." />} columns={[
          ...prCols.map(col => ({ ...col, render: (r: { request: PayReq }) => col.render(r.request) })),
          { key: 't', header: 'المعاملة', render: r => <Link to={`/customs/txns/${r.request.txnId}`}>{r.txnNo}</Link> },
          { key: 'x', header: '', render: r => <div className="sg-actions">
            {c?.approve && r.request.status === 'Requested' && <><Button size="sm" variant="primary" loading={busy} onClick={() => act(() => post(`${API}/payment-requests/${r.request.id}/decide`, { approve: true, note: null }), 'اعتُمد.')}>اعتماد</Button>
              <Button size="sm" variant="quiet" onClick={() => { const n = prompt('سبب الرفض'); if (n) act(() => post(`${API}/payment-requests/${r.request.id}/decide`, { approve: false, note: n }), 'رُفض.') }}>رفض</Button></>}
            {c?.pay && r.request.status === 'Approved' && <Button size="sm" variant="primary" loading={busy} onClick={() => { const ref = prompt('مرجع السداد (سداد / تحويل)'); if (ref && ref.trim().length >= 2) act(() => post(`${API}/payment-requests/${r.request.id}/pay`, { ref: ref.trim(), paidAt: null }), 'سُجّل الصرف.') }}>تسجيل الصرف</Button>}
          </div> },
        ]} />
      </ListCard>
    </div>
  )
}

export { STAGE as CLEARANCE_STAGE, AG_STATUS }
