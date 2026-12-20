// «أعمار الديون»: receivables (issued customer invoices not fully collected, by customer) and payables (approved carrier / supplier bills not fully
// paid, by party) in buckets by days past the due date: current / 1–30 / 31–60 / 61–90 / > 90. A party row drills down to its documents.
// Excel with the same buckets (sheet «الأعمار» and «المستندات»). Costs: View; Excel also Export: Edit.
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Banknote, Hourglass, Scale } from 'lucide-react'
import { api } from '../api'
import { Badge, Button, Card, DataTable, PageHeader, StatStrip, StatTile, Tabs, ExportButton } from '../ds'
import { sr } from '../sales'

interface Aging {
  kind: 'receivables' | 'payables'; asOf: string; buckets: { key: string; label: string }[]
  parties: { id?: string; name: string; buckets: number[]; total: number; docs: number; overdue: number; oldest: number }[]
  totals: { buckets: number[]; total: number; docs: number; overdue: number; overdueAmount: number }
  docs: { id: string; no: string; partyId?: string; party: string; date: string; due: string; total: number; paid: number; outstanding: number; days: number; bucket: string; ref?: string }[]
}
const TONE = ['', 'warn', 'warn', 'crit', 'crit'] as const

export default function AgingPage() {
  const [params, setParams] = useSearchParams()
  const kind = params.get('tab') === 'payables' ? 'payables' : 'receivables'
  const [pick, setPick] = useState<string | null>(null)
  const url = `/api/reports/${kind === 'payables' ? 'payables' : 'receivables'}-aging`
  const q = useQuery({ queryKey: ['aging', kind], queryFn: () => api<Aging>(url) })
  const d = q.data
  const partyKey = (p: { id?: string; name: string }) => p.id ?? p.name
  const docs = d?.docs.filter(x => !pick || (x.partyId ?? x.party) === pick)
  const picked = d?.parties.find(p => partyKey(p) === pick)
  return (
    <>
      <PageHeader title="أعمار الديون" icon={Scale} subtitle={`المتبقي حسب أيام التأخير عن تاريخ الاستحقاق، حتى ${d?.asOf ?? '…'}.`}
        actions={<ExportButton title={kind === 'payables' ? 'أعمار مستحقات الناقلين' : 'أعمار ديون العملاء'} file={`${kind === 'payables' ? 'أعمار مستحقات الناقلين' : 'أعمار ديون العملاء'}${picked ? ` - ${picked.name}` : ''}`}
          href={`${url}?format=xlsx${pick ? (kind === 'payables' ? `&party=${encodeURIComponent(picked?.name ?? '')}` : `&customerId=${pick}`) : ''}`} />} />
      <div className="adm-pagetabs"><Tabs label="نوع الديون" value={kind} onChange={k => { setPick(null); setParams(k === 'payables' ? { tab: k } : {}, { replace: true }) }} items={[
        { key: 'receivables', label: 'ديون العملاء (لنا)' }, { key: 'payables', label: 'مستحقات الناقلين والموردين (علينا)' }]} /></div>
      {q.isError && <div className="err" role="alert">{(q.error as Error).message}</div>}
      <StatStrip label="الأعمار" min={140}>
        <StatTile label="الإجمالي" icon={Banknote} value={d ? sr(d.totals.total) : '…'} unit="ر.س" sub={d ? `${d.totals.docs} مستند` : undefined} data-bucket="total" />
        {d?.buckets.map((b, i) => <StatTile key={b.key} label={b.label} value={sr(d.totals.buckets[i])} unit="ر.س" tone={d.totals.buckets[i] > 0 ? TONE[i] : ''} icon={i === 0 ? undefined : Hourglass} data-bucket={b.key} />)}
      </StatStrip>
      <Card flush title={kind === 'payables' ? 'حسب الناقل / المورد' : 'حسب العميل'} sub="اختر صفًا لعرض مستنداته.">
        <DataTable rows={d?.parties} rowKey={partyKey} loading={q.isLoading} onRowClick={p => setPick(pick === partyKey(p) ? null : partyKey(p))}
          rowClass={p => pick === partyKey(p) ? 'on' : undefined} rowAttrs={p => ({ 'data-party': p.name })} empty={kind === 'payables' ? 'لا مستحقات معتمدة غير مسددة.' : 'لا فواتير صادرة غير محصلة.'}
          columns={[
            { key: 'n', header: kind === 'payables' ? 'الناقل / المورد' : 'العميل', sm: 'lead', render: p => <span className="sl-lane"><b>{p.name}</b><span><span className="num">{p.docs}</span> مستند{p.overdue ? <> · <span className="num">{p.overdue}</span> متأخر</> : ''}</span></span> },
            ...(d?.buckets ?? []).map((b, i) => ({ key: b.key, header: b.label, num: true, render: (p: Aging['parties'][number]) => p.buckets[i] ? <span className={`num${i >= 3 ? ' sl-neg' : ''}`} data-cell={b.key}>{sr(p.buckets[i])}</span> : <span className="sub">—</span> })),
            { key: 't', header: 'الإجمالي', num: true, render: p => <b className="num" data-total={p.total}>{sr(p.total)}</b> },
            { key: 'o', header: 'أقدم تأخير', num: true, sm: 'hide', render: p => p.oldest ? <span className="num">{p.oldest} يوم</span> : <span className="sub">—</span> },
          ]}
          footer={d && d.parties.length > 0 ? <tr><td><b>الإجمالي</b></td>{d.totals.buckets.map((v, i) => <td key={i} className="num">{sr(v)}</td>)}<td className="num"><b>{sr(d.totals.total)}</b></td><td /></tr> : undefined} />
      </Card>
      <Card flush title={picked ? `مستندات ${picked.name}` : 'كل المستندات'} actions={pick && <Button size="sm" variant="quiet" onClick={() => setPick(null)}>كل الأطراف</Button>} data-docs>
        <DataTable rows={docs} rowKey={x => x.id} loading={q.isLoading} empty="لا مستندات." rowAttrs={x => ({ 'data-doc': x.no })} rowClass={x => x.days > 0 ? 'flag' : undefined} columns={[
          { key: 'no', header: kind === 'payables' ? 'الفاتورة' : 'الفاتورة', sm: 'lead', render: x => kind === 'receivables'
            ? <Link className="num" to={`/invoices/${x.id}`}>{x.no}</Link> : <span className="sl-lane"><b className="num">{x.no}</b><span className="num">{x.ref}</span></span> },
          { key: 'p', header: 'الطرف', render: x => x.party },
          { key: 'd', header: 'التاريخ / الاستحقاق', render: x => <span className="sl-lane"><span className="num">{x.date}</span><span>يستحق <span className="num">{x.due}</span></span></span> },
          { key: 'a', header: 'المتبقي', num: true, render: x => <b className="num">{sr(x.outstanding)}</b> },
          { key: 'g', header: 'العمر', render: x => <Badge tone={x.days === 0 ? 'neutral' : x.days > 60 ? 'crit' : 'warn'} data-age={x.bucket}>{x.days === 0 ? 'لم يحن' : `متأخر ${x.days} يوم`}</Badge> },
        ]} />
      </Card>
    </>
  )
}
