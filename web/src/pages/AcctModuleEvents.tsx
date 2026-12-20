// «أحداث الوحدات في الدفاتر»: the accounting events of the trade modules (customs, shipping, yards) and of purchasing / warehouses / the service
// centre, each with its entry. An event is posted automatically under its own key, once; what could not be posted (accounting off, auto-posting
// off, a closed period, an unmapped account) waits as «بانتظار الدفاتر» and is posted from here in order. Events dated before «بداية الترحيل» are
// history (covered by the opening balances) and are never posted.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Boxes, Ship, type LucideIcon } from 'lucide-react'
import { api } from '../api'
import { Alert, Button, Card, DataTable, PageHeader, StatusTabs } from '../ds'
import { Amt, NotSetUp, StateBadge, postJson, useAcct, useRun, type R } from '../acct'

interface Cfg { api: string; title: string; icon: LucideIcon; subtitle: string; empty: string; kind: (x: R) => string; source: (x: R) => string | null }

const TRADE_KIND: Record<string, string> = { Revenue: 'إصدار فاتورة', Disbursement: 'صرف نيابة عن العميل', Cost: 'تكلفة وكيل / خط', Receipt: 'تحصيل', Reversal: 'عكس (إلغاء)' }
const TRADE_MOD: Record<string, string> = { customs: 'التخليص', shipping: 'الشحن الدولي', yards: 'الساحات' }
const INV_EVENT: Record<string, string> = {
  goods_receipt: 'استلام بضاعة', purchase_return: 'مرتجع مشتريات', landed_cost: 'تكاليف الشحن والاستيراد', supplier_invoice_matched: 'فاتورة مورد مطابقة',
  stock_issue: 'صرف مخزني', transfer_ship: 'شحن تحويل', transfer_receive: 'استلام تحويل', stock_adjustment: 'تسوية مخزون', workshop_invoice: 'فاتورة مركز الخدمة',
}

const INV_LINK: Record<string, (id: string) => string> = {
  grn: id => `/purchasing/receipts/${id}`, wsjob: id => `/workshop/jobs/${id}`, issue: id => `/inventory/issues/${id}`, transfer: id => `/inventory/transfers/${id}`,
  adjustment: id => `/inventory/adjustments/${id}`, 'invoice-match': () => '/purchasing/matches', 'landed-cost': () => '/purchasing/landed-costs', 'purchase-return': () => '/purchasing/returns',
}

const CFG: Record<'trade' | 'inventory', Cfg> = {
  trade: {
    api: '/api/accounting/trade-events', title: 'أحداث التجارة في الدفاتر', icon: Ship, empty: 'لا أحداث تجارة بعد.',
    subtitle: 'فواتير التخليص والشحن والتخزين وتحصيلها، والمصروفات نيابة عن العملاء، وتكاليف الوكلاء: قيد واحد لكل حدث بمفتاحه. المصروفات المستردة ليست إيرادًا ولا ضريبة عليها.',
    kind: x => `${TRADE_MOD[x.module] ?? x.module} · ${TRADE_KIND[x.kind] ?? x.kind}`,
    source: x => x.sourceType === 'tradeinvoice' ? `/trade/invoices/${x.sourceId}` : null,
  },
  inventory: {
    api: '/api/accounting/inventory-events', title: 'أحداث المخزون والمشتريات في الدفاتر', icon: Boxes, empty: 'لا أحداث مخزون أو مشتريات بعد.',
    subtitle: 'الاستلام والمرتجعات وتكاليف الشحن ومطابقة فواتير الموردين والصرف والتحويل والتسويات وفواتير مركز الخدمة: قيد واحد لكل حدث بمفتاحه.',
    kind: x => INV_EVENT[x.event] ?? x.event,
    source: x => INV_LINK[x.sourceType]?.(x.sourceId) ?? null,
  },
}

function ModuleEvents({ which }: { which: 'trade' | 'inventory' }) {
  const c = CFG[which]
  const st = useAcct()
  const run = useRun()
  const [status, setStatus] = useState('')
  const q = useQuery({ queryKey: ['acct', `${which}-events`, status], enabled: !!st.data?.initialized, queryFn: () => api<R>(`${c.api}${status ? `?status=${status}` : ''}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title={c.title} icon={c.icon} /><NotSetUp /></>
  const pending = q.data?.pending ?? 0
  return <>
    <PageHeader title={c.title} icon={c.icon} subtitle={c.subtitle}
      actions={st.can.post && pending > 0 && <Button variant="primary" loading={run.busy} onClick={() => run.run(async () => {
        const r = await postJson<R>(`${c.api}/post-pending`)
        await q.refetch()
        if (r.problems?.length) throw new Error(`رُحّل ${r.posted}، وبقي: ${r.problems.slice(0, 3).join(' ')}`)
      }, 'رُحّلت الأحداث المعلقة.')}>ترحيل المعلق ({pending})</Button>} />
    {run.banner}
    {pending > 0 && <Alert tone="warn">{pending} حدث بانتظار الدفاتر — غالبًا لأن الترحيل التلقائي متوقف، أو الفترة مقفلة، أو حساب غير مربوط في «ربط الحسابات». السبب ظاهر في كل صف.</Alert>}
    <Card flush>
      <StatusTabs label="الحالة" value={status} onChange={setStatus} items={[{ key: '', label: 'الكل' }, { key: 'pending-gl', label: 'بانتظار الدفاتر', count: pending }, { key: 'posted', label: 'مرحّلة' }, { key: 'history', label: 'قبل بداية الترحيل' }]} />
      <DataTable rows={q.data?.rows as R[] | undefined} rowKey={x => x.id} loading={q.isLoading} empty={c.empty} rowAttrs={x => ({ 'data-gl-event': x.key, 'data-status': x.status })} columns={[
        { key: 'n', header: 'المصدر', sm: 'lead', render: x => { const to = c.source(x); return <span className="sl-lane">{to ? <Link className="num" to={to}><b>{x.sourceNo}</b></Link> : <b className="num">{x.sourceNo}</b>}<span>{c.kind(x)}</span></span> } },
        { key: 'd', header: 'التاريخ', render: x => <span className="num">{x.date}</span> },
        { key: 'm', header: 'البيان', wrap: true, render: x => x.memo ?? x.party ?? '—' },
        { key: 't', header: 'المبلغ', num: true, render: x => <Amt v={x.total ?? x.amount} /> },
        { key: 's', header: 'الحالة', wrap: true, render: x => <><StateBadge status={x.status === 'posted' ? 'Posted' : x.status === 'history' ? 'Draft' : 'Pending'} label={x.statusLabel} />{x.problem && x.status !== 'posted' && <div className="sub">{x.problem}</div>}</> },
        { key: 'e', header: 'القيد', render: x => x.entryNo ? <a className="num" href={`/accounting/journal?q=${encodeURIComponent(x.entryNo)}`}>{x.entryNo}</a> : '—' },
      ]} />
    </Card>
  </>
}

export function AcctTradeEvents() { return <ModuleEvents which="trade" /> }
export function AcctInventoryEvents() { return <ModuleEvents which="inventory" /> }
