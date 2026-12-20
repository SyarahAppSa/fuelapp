// «المالية» on the trip page: transport / supply value, diesel cost, carrier or driver dues, approved waiting charges — each with its state
// (estimated / recorded / approved / posted) — the profit by the operations formula and by the ledger, the pre-invoicing checks (order, approved rate,
// delivered quantity, progress certificate) with their evidence, and the journal entries of the trip (docs/ACCOUNTING.md).
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Landmark } from 'lucide-react'
import { api } from '../api'
import { Badge, Card, DataTable, StatStrip, StatTile } from '../ds'
import { Amt, DocLink, EntryLink, StateBadge, type R } from '../acct'

const STATE_TONE: Record<string, string> = { estimated: 'Draft', recorded: 'Submitted', approved: 'Approved', posted: 'Posted', none: 'Cancelled' }

export default function TripFinanceCard({ tripId }: { tripId: string }) {
  const q = useQuery({ queryKey: ['acct', 'trip', tripId], queryFn: () => api<R>(`/api/accounting/trips/${tripId}/finance`), retry: false })
  if (q.isError) return null   // accounting not set up, or no access: the card stays hidden
  const d = q.data
  return <Card title="المالية" icon={Landmark} flush data-trip-finance>
    {d && <StatStrip label="ربحية الرحلة" min={140}>
      <StatTile label="الربح (التشغيل)" value={<Amt v={d.profit} zero="0.00" />} sub={d.estimated ? 'يتضمن تقديرات' : undefined} tone={d.profit < 0 ? 'crit' : ''} />
      <StatTile label="الهامش" value={d.margin == null ? '—' : `${d.margin}%`} />
      <StatTile label="الإيراد (الأستاذ)" value={<Amt v={d.gl?.revenue} zero="0.00" />} /><StatTile label="التكلفة (الأستاذ)" value={<Amt v={d.gl?.cost} zero="0.00" />} />
      <StatTile label="الربح (الأستاذ)" value={<Amt v={d.gl?.profit} zero="0.00" />} data-gl-profit={d.gl?.profit} />
    </StatStrip>}
    <DataTable rows={d?.parts as R[] | undefined} rowKey={p => p.key} loading={q.isLoading} rowAttrs={p => ({ 'data-part': p.key, 'data-state': p.state })} columns={[
      { key: 'l', header: 'البند', sm: 'lead', render: p => <span className="sl-lane"><b>{p.label}</b><span>{p.basis}</span></span> },
      { key: 'a', header: 'المبلغ', num: true, render: p => <Amt v={p.amount} strong /> },
      { key: 's', header: 'الحالة', render: p => <StateBadge status={STATE_TONE[p.state] ?? p.state} label={p.stateLabel} /> },
      { key: 'src', header: 'المصدر', sm: 'hide', render: p => p.source ?? '—' },
    ]} />
    {d && <div className="acct-checks" data-checks>
      <h3>مطابقة ما قبل الفوترة</h3>
      <ul>{(d.checks as R[]).map(c => <li key={c.key} data-check={c.key} data-ok={c.ok ? '1' : '0'}>
        <Badge tone={c.ok ? 'ok' : 'crit'} dot>{c.ok ? 'مطابق' : 'فرق'}</Badge> <b>{c.label}</b> <span className="sub">{c.detail}</span>
        {c.evidence && <> · <DocLink link={c.evidence}>السند</DocLink></>}
      </li>)}</ul>
      {(d.corrections as R[]).length > 0 && <p className="sub">تصحيحات موثقة: {(d.corrections as R[]).map((c, i) => <span key={i}>{c.field}: {c.oldValue} ← {c.newValue} ({c.reason}) </span>)}</p>}
      {(d.invoices as R[]).length > 0 && <p>الفواتير: {(d.invoices as R[]).map(i => <Link key={i.id} className="num" to={`/invoices/${i.id}`} style={{ marginInlineEnd: 8 }}>{i.no}</Link>)}</p>}
    </div>}
    <DataTable rows={d?.entries as R[] | undefined} rowKey={e => e.id} empty="لا قيود على الرحلة بعد." columns={[
      { key: 'n', header: 'القيد', sm: 'lead', render: e => <EntryLink id={e.id} no={e.no} /> }, { key: 'd', header: 'التاريخ', render: e => <span className="num">{e.date}</span> },
      { key: 'm', header: 'البيان', render: e => e.memo }, { key: 'a', header: 'المبلغ', num: true, render: e => <Amt v={e.amount} /> },
      { key: 's', header: 'الحالة', render: e => <StateBadge status={e.status} /> }]} />
  </Card>
}
