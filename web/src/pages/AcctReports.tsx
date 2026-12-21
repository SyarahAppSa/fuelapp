// «التقارير المالية»: trial balance (opening / movement / closing, by level) → ledger of an account (running balance, each line opens its entry and
// document) → statements (income, financial position, cash flow) → profitability by trip / truck / project / customer from the books, with cost per litre.
// Every figure drills down; every report downloads as the server's Excel (the same numbers as the screen).
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Scale } from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Card, DataTable, PageHeader, StatStrip, StatTile, Tabs } from '../ds'
import { AccountSelect, Amt, DocLink, FileButton, NotSetUp, Period, monthStart, today, useAcct, type R } from '../acct'

const TABS = [{ key: 'tb', label: 'ميزان المراجعة' }, { key: 'ledger', label: 'دفتر الأستاذ' }, { key: 'is', label: 'قائمة الدخل' }, { key: 'bs', label: 'المركز المالي' },
  { key: 'cf', label: 'التدفقات النقدية' }, { key: 'profit', label: 'الربحية وتكلفة اللتر' }]

export default function AcctReports() {
  const st = useAcct()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'tb'
  const [range, setRange] = useState({ from: params.get('from') ?? monthStart(), to: params.get('to') ?? today() })
  const go = (p: Record<string, string>) => setParams({ ...Object.fromEntries(params), ...p }, { replace: false })
  if (st.data && !st.data.initialized) return <><PageHeader title="التقارير المالية" icon={Scale} /><NotSetUp /></>
  return <>
    <PageHeader title="التقارير المالية" icon={Scale} subtitle="من القيود المرحّلة فقط. اضغط أي رقم لفتح ما وراءه حتى القيد والمستند." />
    <div className="adm-pagetabs"><Tabs label="التقرير" value={tab} onChange={k => go({ tab: k })} items={TABS} /></div>
    <div className="row" style={{ margin: '8px 0', gap: 10, flexWrap: 'wrap' }}>{tab !== 'bs' && <Period from={range.from} to={range.to} onChange={setRange} />}</div>
    {tab === 'tb' && <TrialBalance range={range} onAccount={id => go({ tab: 'ledger', accountId: id })} />}
    {tab === 'ledger' && <Ledger range={range} accountId={params.get('accountId') ?? ''} onAccount={id => go({ accountId: id })} />}
    {tab === 'is' && <Income range={range} onAccount={id => go({ tab: 'ledger', accountId: id })} />}
    {tab === 'bs' && <Balance at={range.to} onAccount={id => go({ tab: 'ledger', accountId: id })} />}
    {tab === 'cf' && <CashFlow range={range} />}
    {tab === 'profit' && <Profit range={range} />}
  </>
}

function TrialBalance({ range, onAccount }: { range: { from: string; to: string }; onAccount: (id: string) => void }) {
  const [level, setLevel] = useState('')
  const url = `/api/accounting/reports/trial-balance?from=${range.from}&to=${range.to}${level ? `&level=${level}` : ''}`
  const q = useQuery({ queryKey: ['acct', 'tb', url], queryFn: () => api<R>(url) })
  const t = q.data?.totals
  return <>
    {q.data && <Alert tone={q.data.balanced ? 'ok' : 'crit'}>{q.data.balanced ? 'الميزان متوازن.' : 'الميزان غير متوازن!'}</Alert>}
    <Card flush title="ميزان المراجعة" sub={`${range.from} → ${range.to}`} data-tb data-balanced={q.data?.balanced}
      actions={<span className="row" style={{ gap: 6 }}>
        <select aria-label="المستوى" value={level} onChange={e => setLevel(e.target.value)}><option value="">الحسابات الفرعية</option><option value="1">المستوى 1</option><option value="2">المستوى 2</option><option value="3">المستوى 3</option></select>
        <FileButton href={`${url}&format=xlsx`} file={`ميزان المراجعة ${range.from} - ${range.to}.xlsx`} />
      </span>}>
      <DataTable rows={q.data?.rows as R[] | undefined} rowKey={r => r.accountId} loading={q.isLoading} empty="لا حركات." onRowClick={r => onAccount(r.accountId)} rowAttrs={r => ({ 'data-account': r.code })} columns={[
        { key: 'a', header: 'الحساب', sm: 'lead', render: r => <span><b className="num">{r.code}</b> {r.name}</span> },
        { key: 'od', header: 'أول المدة مدين', num: true, sm: 'hide', render: r => <Amt v={r.openDebit} /> }, { key: 'oc', header: 'أول المدة دائن', num: true, sm: 'hide', render: r => <Amt v={r.openCredit} /> },
        { key: 'md', header: 'حركة مدين', num: true, render: r => <Amt v={r.moveDebit} /> }, { key: 'mc', header: 'حركة دائن', num: true, render: r => <Amt v={r.moveCredit} /> },
        { key: 'cd', header: 'آخر المدة مدين', num: true, render: r => <span data-close-debit={r.closeDebit}><Amt v={r.closeDebit} /></span> }, { key: 'cc', header: 'آخر المدة دائن', num: true, render: r => <span data-close-credit={r.closeCredit}><Amt v={r.closeCredit} /></span> },
      ]} footer={t && <tr data-tb-total><td><b>الإجمالي</b></td><td className="num">{t.openDebit}</td><td className="num">{t.openCredit}</td><td className="num">{t.moveDebit}</td><td className="num">{t.moveCredit}</td><td className="num"><b data-total-close-debit={t.closeDebit}>{t.closeDebit}</b></td><td className="num"><b>{t.closeCredit}</b></td></tr>} />
    </Card>
  </>
}

function Ledger({ range, accountId, onAccount }: { range: { from: string; to: string }; accountId: string; onAccount: (id: string) => void }) {
  const url = `/api/accounting/reports/ledger?accountId=${accountId}&from=${range.from}&to=${range.to}`
  const q = useQuery({ queryKey: ['acct', 'ledger', url], enabled: !!accountId, queryFn: () => api<R>(url) })
  const d = q.data
  return <>
    <div className="row" style={{ gap: 8, marginBottom: 8 }}><AccountSelect postable={false} value={accountId} onChange={onAccount} /></div>
    {!accountId && <Alert tone="info">اختر حسابًا، أو اضغط صفًا في ميزان المراجعة.</Alert>}
    {d && <>
      <StatStrip label="الأستاذ" min={150}>
        <StatTile label="رصيد أول المدة" value={<Amt v={d.opening} zero="0.00" />} /><StatTile label="مدين" value={<Amt v={d.debit} zero="0.00" />} />
        <StatTile label="دائن" value={<Amt v={d.credit} zero="0.00" />} /><StatTile label="رصيد آخر المدة" value={<Amt v={d.closing} zero="0.00" />} data-closing={d.closing} />
      </StatStrip>
      <Card flush title={`${d.account.code} · ${d.account.name}`} data-ledger actions={<FileButton href={`${url}&format=xlsx`} file={`أستاذ ${d.account.code} ${range.from}.xlsx`} />}>
        <DataTable rows={d.rows as R[]} rowKey={r => r.id} empty="لا حركات في الفترة." rowAttrs={r => ({ 'data-entry': r.entryNo })} columns={[
          { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.date}</span> },
          { key: 'e', header: 'القيد', sm: 'lead', render: r => <Link className="num" to={`/accounting/journal/${r.entryId}`}>{r.entryNo}</Link> },
          { key: 'm', header: 'البيان', render: r => <span className="sl-lane"><span>{r.memo}</span><span>{[r.party, r.tripNo && `رحلة ${r.tripNo}`].filter(Boolean).join(' · ')}</span></span> },
          { key: 's', header: 'المستند', render: r => r.docNo ? <DocLink link={r.link}>{r.sourceLabel} {r.docNo}</DocLink> : '—' },
          { key: 'dr', header: 'مدين', num: true, render: r => <Amt v={r.debit} /> }, { key: 'cr', header: 'دائن', num: true, render: r => <Amt v={r.credit} /> },
          { key: 'b', header: 'الرصيد', num: true, render: r => <Amt v={r.balance} zero="0.00" /> },
        ]} />
      </Card>
    </>}
  </>
}

const StmtTable = ({ lines, onAccount }: { lines: R[]; onAccount: (id: string) => void }) =>
  <DataTable rows={lines} rowKey={l => l.accountId} onRowClick={l => !l.header && onAccount(l.accountId)} rowClass={l => l.header ? 'acct-head' : undefined} rowAttrs={l => ({ 'data-account': l.code })} columns={[
    { key: 'n', header: 'البند', sm: 'lead', render: l => <span style={{ paddingInlineStart: (l.level - 1) * 14 }}>{l.header ? <b>{l.name}</b> : l.name} <span className="sub num">{l.code}</span></span> },
    { key: 'a', header: 'المبلغ', num: true, render: l => <Amt v={l.amount} strong={l.header} /> },
  ]} />

function Income({ range, onAccount }: { range: { from: string; to: string }; onAccount: (id: string) => void }) {
  const url = `/api/accounting/reports/income-statement?from=${range.from}&to=${range.to}`
  const q = useQuery({ queryKey: ['acct', 'is', url], queryFn: () => api<R>(url) })
  const d = q.data
  return <>
    {d && <StatStrip label="الدخل" min={150}><StatTile label="الإيرادات" value={<Amt v={d.revenue} zero="0.00" />} /><StatTile label="التكاليف والمصروفات" value={<Amt v={d.expenses} zero="0.00" />} />
      <StatTile label="صافي الربح" value={<Amt v={d.net} zero="0.00" />} tone={d.net < 0 ? 'crit' : 'ok'} data-net={d.net} /></StatStrip>}
    <Card flush title="قائمة الدخل" actions={<FileButton href={`${url}&format=xlsx`} file={`قائمة الدخل ${range.from}.xlsx`} />}>
      {d && <StmtTable lines={[...d.revenueLines, ...d.expenseLines]} onAccount={onAccount} />}
    </Card>
  </>
}

function Balance({ at, onAccount }: { at: string; onAccount: (id: string) => void }) {
  const url = `/api/accounting/reports/balance-sheet?at=${at}`
  const q = useQuery({ queryKey: ['acct', 'bs', url], queryFn: () => api<R>(url) })
  const d = q.data
  return <>
    {d && <><Alert tone={d.balanced ? 'ok' : 'crit'}>الأصول {d.assets} = الخصوم وحقوق الملكية ونتيجة الفترة {d.liabilitiesAndEquity}</Alert>
      <StatStrip label="المركز" min={150}><StatTile label="الأصول" value={<Amt v={d.assets} zero="0.00" />} /><StatTile label="الخصوم" value={<Amt v={d.liabilities} zero="0.00" />} />
        <StatTile label="حقوق الملكية" value={<Amt v={d.equity} zero="0.00" />} /><StatTile label="نتيجة غير مقفلة" value={<Amt v={d.result} zero="0.00" />} /></StatStrip></>}
    <Card flush title={`قائمة المركز المالي في ${at}`} actions={<FileButton href={`${url}&format=xlsx`} file={`المركز المالي ${at}.xlsx`} />}>
      {d && <StmtTable lines={[...d.assetLines, ...d.liabilityLines, ...d.equityLines]} onAccount={onAccount} />}
    </Card>
  </>
}

function CashFlow({ range }: { range: { from: string; to: string } }) {
  const url = `/api/accounting/reports/cash-flow?from=${range.from}&to=${range.to}`
  const q = useQuery({ queryKey: ['acct', 'cf', url], queryFn: () => api<R>(url) })
  const d = q.data
  const rows: [string, number][] = d ? [['صافي الربح (الخسارة)', d.result], ['يضاف: الإهلاك', d.depreciation], ['التغير في رأس المال العامل', d.workingCapital], ['صافي التدفق التشغيلي', d.operating],
    ['صافي التدفق الاستثماري', d.investing], ['صافي التدفق التمويلي', d.financing], ['صافي التغير في النقد', d.cashChange], ['النقد أول الفترة', d.cashOpen], ['النقد آخر الفترة', d.cashClose]] : []
  return <>
    {d && <Alert tone={d.reconciles ? 'ok' : 'warn'}>{d.reconciles ? 'التدفقات تطابق التغير في النقد.' : 'فرق بين التدفقات والتغير في النقد.'}</Alert>}
    <Card flush title="قائمة التدفقات النقدية (الطريقة غير المباشرة)" actions={<FileButton href={`${url}&format=xlsx`} file={`التدفقات النقدية ${range.from}.xlsx`} />}>
      <DataTable rows={rows} rowKey={r => r[0]} loading={q.isLoading} columns={[{ key: 'n', header: 'البند', render: r => r[0] }, { key: 'v', header: 'المبلغ', num: true, render: r => <Amt v={r[1]} zero="0.00" /> }]} />
    </Card>
  </>
}

function Profit({ range }: { range: { from: string; to: string } }) {
  const [by, setBy] = useState('trip')
  const url = `/api/accounting/reports/profitability?by=${by}&from=${range.from}&to=${range.to}`
  const q = useQuery({ queryKey: ['acct', 'profit', url], queryFn: () => api<R>(url) })
  const link = (r: R) => by === 'trip' ? `/trips/${r.id}` : by === 'contract' ? `/contracts/${r.id}` : null
  return <Card flush title="الربحية من الدفاتر" sub="الإيراد والتكلفة المرحّلة على كل رحلة / شاحنة / مشروع / عميل، وتكلفة اللتر من الكميات المسلّمة."
    actions={<span className="row" style={{ gap: 6 }}><select aria-label="التجميع" value={by} onChange={e => setBy(e.target.value)}>
      <option value="trip">الرحلة</option><option value="vehicle">الشاحنة</option><option value="contract">المشروع / العقد</option><option value="customer">العميل</option></select>
      <FileButton href={`${url}&format=xlsx`} file={`الربحية ${by}.xlsx`} /></span>}>
    <DataTable rows={q.data?.rows as R[] | undefined} rowKey={r => r.id} loading={q.isLoading} empty="لا حركات مرتبطة." rowAttrs={r => ({ 'data-row': r.name })} columns={[
      { key: 'n', header: 'البند', sm: 'lead', render: r => link(r) ? <Link to={link(r)!}>{r.name}</Link> : r.name },
      { key: 'r', header: 'الإيراد', num: true, render: r => <Amt v={r.revenue} /> }, { key: 'c', header: 'التكلفة', num: true, render: r => <Amt v={r.cost} /> },
      { key: 'p', header: 'الربح', num: true, render: r => <Amt v={r.profit} strong /> },
      { key: 'm', header: 'الهامش', num: true, render: r => r.margin == null ? '—' : <Badge tone={r.margin < 0 ? 'crit' : r.margin < 10 ? 'warn' : 'ok'}>{r.margin}٪</Badge> },
      { key: 'l', header: 'اللترات', num: true, sm: 'hide', render: r => r.litres ? <span className="num">{r.litres.toLocaleString('en-US')}</span> : '—' },
      { key: 'cpl', header: 'تكلفة اللتر', num: true, render: r => r.costPerLitre == null ? '—' : <span className="num">{r.costPerLitre}</span> },
    ]} />
  </Card>
}
