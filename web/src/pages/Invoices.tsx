// «الفواتير»: the register of customer invoices — tabs by state (draft / issued / unpaid / paid / overdue), customer, period and text filters,
// totals issued / collected / outstanding / overdue over the same filter (server: GET /api/invoices/register), Excel with the same rows.
// «تفاصيل الفاتورة» (/invoices/:id): lines, due date, collections, collect (Costs: Edit; one key per dialog so a re-sent payment is recorded once),
// issue a draft, and print (the page prints as the invoice document). Costs: View to read; Excel also Export: Edit.
import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlarmClock, Banknote, CircleCheck, Printer, Receipt, Send, Wallet } from 'lucide-react'
import { api, can, post } from '../api'
import { useMe } from '../App'
import { useAction } from '../ui'
import { Badge, Button, Card, compact, DataTable, DateFilter, FactList, InsightBand, InsightCard, ListCard, PageHeader, RankBars, SearchInput, StatusTabs, Toolbar, useDebounced,
  DocExport, ExportButton, xcols, useSelection, filterText } from '../ds'
import { PayModal, PaidBar, sr } from '../sales'
import { EInvoiceCard } from './EInvoicing'
import { InvoiceRows, STATE_TONE, invoiceColumns, type InvoiceListRow, type InvoiceTotals } from './ContractView'

interface Register {
  rows: InvoiceListRow[]; totals: InvoiceTotals & { unpaid: { count: number }; paid: { count: number } }
  tabs: { all: number; draft: number; issued: number; unpaid: number; paid: number; overdue: number }
  customers: { id: string; name: string; outstanding: number; overdue: number }[]; asOf: string
}

export default function Invoices() {
  const [params, setParams] = useSearchParams()
  const st = params.get('status') ?? ''
  const customerId = params.get('customerId') ?? ''
  const [range, setRange] = useState({ from: params.get('from') ?? '', to: params.get('to') ?? '' })
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 350)
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const qs = (extra: Record<string, string> = {}) => new URLSearchParams(Object.entries({ status: st, customerId, from: range.from, to: range.to, q: dq.trim(), ...extra }).filter(([, v]) => v)).toString()
  const reg = useQuery({ queryKey: ['invoices', 'register', st, customerId, range.from, range.to, dq], queryFn: () => api<Register>(`/api/invoices/register?${qs()}`) })
  const d = reg.data, t = d?.totals
  const toggle = (k: string) => set('status', st === k ? '' : k)
  const customerName = d?.customers.find(c => c.id === customerId)?.name ?? d?.rows.find(r => r.customerId === customerId)?.customerName
  const sel = useSelection()
  useEffect(() => { sel.clear() }, [qs()])   // eslint-disable-line react-hooks/exhaustive-deps
  const TABS: Record<string, string> = { Draft: 'مسودة', Issued: 'صادرة', unpaid: 'غير محصلة', overdue: 'متأخرة', paid: 'محصلة' }
  return (
    <>
      <PageHeader title="الفواتير" icon={Receipt} subtitle="فواتير العملاء: الصادر والمحصل والمتبقي، وتاريخ الاستحقاق (الإصدار + مهلة السداد في العقد) والمتأخر."
        />
      <InsightBand id="invoices" loading={reg.isLoading} error={reg.error} scope={range.from || range.to ? `${range.from || '…'} ← ${range.to || '…'}` : 'كل الفترات'} kpis={[
        { key: 'issued', label: 'الصادر', icon: Send, value: t ? compact(t.issued.amount) : null, unit: 'ر.س', sub: <><b className="num">{t?.issued.count ?? 0}</b> فاتورة</>, active: st === 'Issued', onClick: () => toggle('Issued') },
        { key: 'collected', label: 'المحصل', icon: CircleCheck, value: t ? compact(t.collected) : null, unit: 'ر.س', tone: 'ok', sub: <><b className="num">{t?.paid.count ?? 0}</b> محصلة بالكامل</>, active: st === 'paid', onClick: () => toggle('paid') },
        { key: 'outstanding', label: 'المتبقي', icon: Wallet, value: t ? compact(t.outstanding) : null, unit: 'ر.س', tone: 'warn', sub: <><b className="num">{t?.unpaid.count ?? 0}</b> غير محصلة</>, active: st === 'unpaid', onClick: () => toggle('unpaid') },
        { key: 'overdue', label: 'متأخرة السداد', icon: AlarmClock, value: t?.overdue.count, tone: 'crit', sub: <><b className="num">{sr(t?.overdue.amount ?? 0)}</b> ر.س</>, active: st === 'overdue', onClick: () => toggle('overdue') },
      ]} cards={d && d.customers.length > 0 && <InsightCard title="المتبقي حسب العميل" meta={<Link to="/aging">أعمار الديون</Link>}>
        <RankBars points={d.customers.map(c => ({ key: c.id, label: c.name, value: c.outstanding, title: c.overdue ? `منها متأخر ${sr(c.overdue)}` : undefined }))} unit="ر.س" sel={customerId || undefined}
          onPick={k => set('customerId', customerId === k ? '' : k)} empty="—" /></InsightCard>} />
      <ListCard tabs={<StatusTabs label="حالة الفاتورة" value={st} onChange={k => set('status', k)} items={[
        { key: '', label: 'الكل', count: d?.tabs.all }, { key: 'Draft', label: 'مسودة', count: d?.tabs.draft, tone: 'warn' }, { key: 'Issued', label: 'صادرة', count: d?.tabs.issued },
        { key: 'unpaid', label: 'غير محصلة', count: d?.tabs.unpaid }, { key: 'overdue', label: 'متأخرة', count: d?.tabs.overdue, tone: 'crit', attrs: { 'data-tab': 'overdue' } },
        { key: 'paid', label: 'محصلة', count: d?.tabs.paid }]} />}
        toolbar={<Toolbar end={<><ExportButton title="الفواتير" path={`/api/invoices/register?${qs()}`} rows="rows" columns={xcols(invoiceColumns(), [{ path: 'createdAt', label: 'تاريخ الإنشاء', type: 'datetime' }, { path: 'lines', label: 'عدد البنود', type: 'int' }])}
            selected={sel.ids} onClearSelection={sel.clear} filters={filterText([['الحالة', TABS[st]], ['العميل', customerId ? customerName : ''], ['من', range.from], ['إلى', range.to], ['بحث', dq.trim()]])} />
          <span className="sub"><b className="num">{d?.rows.length ?? 0}</b> فاتورة</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم الفاتورة أو العميل" aria-label="بحث في الفواتير" maxLength={60} />
          <DateFilter from={range.from} to={range.to} onChange={r => { setRange(r); const p = new URLSearchParams(params); for (const k of ['from', 'to'] as const) { if (r[k]) p.set(k, r[k]); else p.delete(k) } setParams(p, { replace: true }) }} />
          {customerId && <Button size="sm" variant="quiet" onClick={() => set('customerId', '')}>العميل: {customerName ?? '…'} ✕</Button>}
        </Toolbar>}>
        <InvoiceRows rows={d?.rows} sel={sel} empty={d?.tabs.all ? 'لا فواتير مطابقة.' : 'لا فواتير بعد. تُنشأ الفاتورة من الطلب بعد اعتماد رحلاته.'} />
      </ListCard>
    </>
  )
}

interface InvoiceDetail {
  invoice: { id: string; no: string; status: 'Draft' | 'Issued'; statusLabel: string; currency: string; vatRate: number; subtotal: number; vat: number; total: number; createdAt: string; createdBy?: string
    issuedAt?: string; issuedBy?: string; customerName: string; orderId?: string; orderNo?: string; certificateId?: string; certificateNo?: string; lines: { id: string; lineNo: number; kind: string; tripId: string; description: string; qty: number; unitPrice: number; amount: number }[] }
  money: InvoiceListRow
  collections: { id: string; amount: number; date: string; method?: string; ref?: string; note?: string; createdAt: string; by?: string }[]
  company: { name: string; currency: string; vatRate: number }
}

const INVOICE_FIELDS = [
  { path: 'invoice.no', label: 'رقم الفاتورة' }, { path: 'money.stateLabel', label: 'الحالة' }, { path: 'invoice.customerName', label: 'العميل' },
  { path: 'invoice.orderNo', label: 'الطلب' }, { path: 'invoice.certificateNo', label: 'المستخلص' }, { path: 'money.contractNo', label: 'العقد' },
  { path: 'money.issueDate', label: 'تاريخ الإصدار', type: 'date' as const }, { path: 'money.paymentDays', label: 'مهلة السداد (يوم)', type: 'int' as const },
  { path: 'money.dueDate', label: 'تاريخ الاستحقاق', type: 'date' as const }, { path: 'money.daysOverdue', label: 'أيام التأخير', type: 'int' as const },
  { path: 'invoice.subtotal', label: 'المجموع قبل الضريبة', type: 'money' as const }, { path: 'invoice.vat', label: 'الضريبة', type: 'money' as const },
  { path: 'invoice.total', label: 'الإجمالي', type: 'money' as const }, { path: 'invoice.currency', label: 'العملة' },
  { path: 'money.collected', label: 'المحصل', type: 'money' as const }, { path: 'money.outstanding', label: 'المتبقي', type: 'money' as const },
  { path: 'invoice.createdBy', label: 'أنشأها' }, { path: 'invoice.issuedBy', label: 'أصدرها' },
]
const INVOICE_SHEETS = [
  { name: 'البنود', rows: 'invoice.lines', columns: [{ path: 'lineNo', label: '#', type: 'int' as const }, { path: 'description', label: 'الوصف' }, { path: 'qty', label: 'الكمية', type: 'number' as const, sum: true },
    { path: 'unitPrice', label: 'سعر الوحدة', type: 'number' as const }, { path: 'amount', label: 'المبلغ', type: 'money' as const, sum: true }] },
  { name: 'التحصيل', rows: 'collections', columns: [{ path: 'date', label: 'التاريخ', type: 'date' as const }, { path: 'amount', label: 'المبلغ', type: 'money' as const, sum: true },
    { path: 'method', label: 'الطريقة' }, { path: 'ref', label: 'المرجع' }, { path: 'by', label: 'سجّله' }, { path: 'note', label: 'ملاحظة' }] },
]

export function InvoiceView() {
  const { id = '' } = useParams()
  const { data: me } = useMe()
  const act = useAction()
  const [paying, setPaying] = useState(false)
  const q = useQuery({ queryKey: ['invoices', id, 'detail'], queryFn: () => api<InvoiceDetail>(`/api/invoices/${id}?detail=true`) })
  const crumbs = [{ label: 'الفواتير', to: '/invoices' }]
  if (q.isError) return <><PageHeader title="الفاتورة" icon={Receipt} crumbs={crumbs} /><div className="err" role="alert">{(q.error as Error).message}</div></>
  if (!q.data) return <PageHeader title="الفاتورة" icon={Receipt} crumbs={crumbs} subtitle="جارٍ التحميل…" />
  const { invoice: inv, money: m, collections, company } = q.data
  return (
    <div className="inv-page" data-invoice={inv.no} data-state={m.state}>
      <PageHeader title={`الفاتورة ${inv.no}`} icon={Receipt} crumbs={crumbs} subtitle={`${inv.customerName}${m.contractNo ? ` · العقد ${m.contractNo}` : ''}`}
        chips={<span className="row" style={{ gap: 6 }}><Badge tone={STATE_TONE[m.state]} dot>{m.stateLabel}</Badge>{m.overdue && <span className="chip tone-crit" data-overdue>متأخرة {m.daysOverdue} يوم</span>}</span>}
        actions={<span className="row noprint" style={{ gap: 6, flexWrap: 'wrap' }}>
          {inv.status === 'Draft' && can(me, 'Costs', 'Edit') && <Button variant="primary" icon={Send} loading={act.busy} onClick={() => act.run(() => post(`/api/invoices/${inv.id}/issue`), 'صدرت الفاتورة؛ لا تتغير بعد الإصدار.')}>إصدار الفاتورة</Button>}
          {m.outstanding > 0 && can(me, 'Costs', 'Edit') && <Button variant="primary" icon={Banknote} onClick={() => setPaying(true)}>تسجيل تحصيل</Button>}
          <Button icon={Printer} onClick={() => window.print()}>طباعة</Button>
          <DocExport title="فاتورة" no={inv.no} path={`/api/invoices/${inv.id}?detail=true`} data={q.data} date={inv.issuedAt ?? inv.createdAt} fields={INVOICE_FIELDS} sheets={INVOICE_SHEETS} pdf={`/api/invoices/${inv.id}/pdf`} />
        </span>} />
      {act.banner}
      <div className="inv-doc">
        <header className="inv-head"><div><b>{company.name}</b><span className="sub">فاتورة {inv.status === 'Issued' ? 'ضريبية' : '(مسودة — لم تصدر)'}</span></div>
          <div className="num inv-no">{inv.no}</div></header>
        <Card title="بيانات الفاتورة">
          <FactList items={[
            { k: 'العميل', v: inv.customerName },
            inv.certificateId ? { k: 'المستخلص', v: <Link className="num" to={`/projects/certificates/${inv.certificateId}`}>{inv.certificateNo ?? '—'}</Link> }
              : { k: 'الطلب', v: inv.orderId ? <Link className="num" to={`/orders/${inv.orderId}`}>{inv.orderNo ?? '—'}</Link> : '—' },
            m.contractId ? { k: 'العقد', v: <Link className="num" to={`/contracts/${m.contractId}`}>{m.contractNo}</Link> } : null,
            { k: 'تاريخ الإصدار', v: <span className="num">{m.issueDate ?? '—'}</span> },
            { k: 'مهلة السداد', v: inv.status === 'Issued' ? <span><b className="num">{m.paymentDays}</b> يوم</span> : 'تُحدد عند الإصدار من العقد' },
            { k: 'تاريخ الاستحقاق', v: m.dueDate ? <span className={m.overdue ? 'sl-neg' : undefined} data-due={m.dueDate}><span className="num">{m.dueDate}</span>{m.overdue && ` · متأخرة ${m.daysOverdue} يوم`}</span> : '—' },
            { k: 'أصدرها', v: inv.issuedBy ? `${inv.issuedBy}` : '—' },
          ]} />
        </Card>
        <Card flush title="البنود">
          <DataTable rows={inv.lines} rowKey={l => l.id} columns={[
            { key: 'n', header: '#', render: l => <span className="num">{l.lineNo}</span> },
            { key: 'd', header: 'الوصف', sm: 'lead', wrap: true, render: l => l.description },
            { key: 'q', header: 'الكمية', num: true, render: l => <span className="num">{l.qty.toLocaleString('en-US')}</span> },
            { key: 'u', header: 'سعر الوحدة', num: true, render: l => <span className="num">{l.unitPrice.toLocaleString('en-US', { maximumFractionDigits: 4 })}</span> },
            { key: 'a', header: 'المبلغ', num: true, render: l => <b className="num">{sr(l.amount)}</b> },
          ]} footer={<><tr><td colSpan={4}>المجموع قبل الضريبة</td><td className="num">{sr(inv.subtotal)}</td></tr>
            <tr><td colSpan={4}>الضريبة ({Math.round(inv.vatRate * 10000) / 100}%)</td><td className="num">{sr(inv.vat)}</td></tr>
            <tr><td colSpan={4}><b>الإجمالي ({inv.currency})</b></td><td className="num"><b>{sr(inv.total)}</b></td></tr></>} />
        </Card>
        <EInvoiceCard invoiceId={inv.id} />
        {inv.status === 'Issued' && <Card flush title="التحصيل" actions={<PaidBar total={inv.total} paid={m.collected} />}>
          <DataTable rows={collections} rowKey={p => p.id} empty="لا تحصيل بعد." rowAttrs={p => ({ 'data-amount': String(p.amount) })} columns={[
            { key: 'd', header: 'التاريخ', sm: 'lead', render: p => <span className="num">{p.date}</span> },
            { key: 'a', header: 'المبلغ', num: true, render: p => <b className="num">{sr(p.amount)}</b> },
            { key: 'm', header: 'الطريقة', render: p => p.method ?? '—' },
            { key: 'r', header: 'المرجع', render: p => <span className="num">{p.ref ?? '—'}</span> },
            { key: 'b', header: 'سجّله', sm: 'hide', render: p => p.by ?? '—' },
          ]} footer={<tr><td>المتبقي</td><td className="num" colSpan={4}><b data-remaining={m.outstanding}>{sr(m.outstanding)}</b></td></tr>} />
        </Card>}
      </div>
      <PayModal open={paying} title={`تحصيل ${inv.no} — ${inv.customerName}`} remaining={m.outstanding} busy={act.busy} onClose={() => setPaying(false)}
        onPay={b => act.run(async () => { await post(`/api/invoices/${inv.id}/collect`, b); setPaying(false) }, 'سُجّل التحصيل.')} />
    </div>
  )
}
