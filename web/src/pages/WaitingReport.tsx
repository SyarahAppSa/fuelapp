// «الانتظار عند البوابات»: how long trucks waited at each gate (loading station and every unloading stop) for a period — from arrival to the start
// of loading or unloading — by customer, site and carrier, with the waiting charges claimed and approved (amounts only with «التكاليف»).
// Excel downloads the same rows and groups with the same filters.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Building, Clock, Coins, FileSpreadsheet, Hourglass, MapPin, Timer, Truck } from 'lucide-react'
import { api, can, download } from '../api'
import { useMe } from '../App'
import { TripLink, useCustomers } from '../ui'
import { Badge, Button, Card, CellText, DataTable, DateFilter, ListCard, PageHeader, StatStrip, StatTile, Tabs, Toolbar, useToast, type Column } from '../ds'
import { monthStart, sr, today, useCarriers } from '../sales'

interface Row {
  tripId: string; tripNo: string; orderNo?: string; gate: string; gateLabel: string; at: string; arrived: string; customerId: string; customer: string; site: string
  carrierId?: string; carrier: string; minutes?: number; onSiteMinutes?: number; free?: number; billable?: number; source?: string
  claimed?: number; approved?: number; carrierApproved?: number; chargeStatus?: string; status: string
}
interface Group { id?: string; name: string; gates: number; measured: number; totalMinutes: number; avgMinutes?: number; maxMinutes?: number; billableMinutes: number; claimed?: number; approved?: number; carrierApproved?: number }
interface Data {
  summary: { gates: number; measured: number; trips: number; totalMinutes: number; avgMinutes?: number; billableMinutes: number; overFree: number; claimed?: number; approved?: number; pending?: number; carrierApproved?: number }
  byCustomer: Group[]; bySite: Group[]; byCarrier: Group[]; rows: Row[]; money: boolean
}

/** minutes as «س:د» (hours and minutes) */
export const hm = (m?: number | null) => m == null ? '—' : `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`

type GroupKey = 'customer' | 'site' | 'carrier'
const GROUPS: { key: GroupKey; label: string; icon: typeof Building }[] = [
  { key: 'customer', label: 'حسب العميل', icon: Building }, { key: 'site', label: 'حسب الموقع', icon: MapPin }, { key: 'carrier', label: 'حسب الناقل', icon: Truck },
]

export default function WaitingReport() {
  const { data: me } = useMe()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const from = params.get('from') ?? monthStart(), to = params.get('to') ?? today()
  const customerId = params.get('customerId') ?? '', carrierId = params.get('carrierId') ?? ''
  const by = (['site', 'carrier'].includes(params.get('by') ?? '') ? params.get('by') : 'customer') as GroupKey
  const set = (kv: Record<string, string>) => { const p = new URLSearchParams(params); Object.entries(kv).forEach(([k, v]) => v ? p.set(k, v) : p.delete(k)); setParams(p, { replace: true }) }
  const customers = useCustomers(), carriers = useCarriers()
  const qs = new URLSearchParams(Object.entries({ from, to, customerId, carrierId }).filter(([, v]) => v)).toString()
  const q = useQuery({ queryKey: ['reports', 'waiting', qs], queryFn: () => api<Data>(`/api/reports/waiting?${qs}`), placeholderData: p => p })
  const [busy, setBusy] = useState(false)
  const exportXlsx = async () => {
    setBusy(true)
    try { await download(`/api/reports/waiting?${qs}&format=xlsx`, `الانتظار-${from}-${to}.xlsx`) }
    catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  const s = q.data?.summary, money = !!q.data?.money
  const groups = by === 'site' ? q.data?.bySite : by === 'carrier' ? q.data?.byCarrier : q.data?.byCustomer

  const gcols: Column<Group>[] = [
    { key: 'n', header: by === 'site' ? 'الموقع' : by === 'carrier' ? 'الناقل' : 'العميل', sm: 'lead', wrap: true, render: g => <b>{g.name || '—'}</b> },
    { key: 'g', header: 'البوابات', num: true, render: g => <CellText main={String(g.gates)} sub={g.measured < g.gates ? `${g.measured} مقاسة` : undefined} mainNum /> },
    { key: 'a', header: 'متوسط الانتظار', num: true, render: g => <b className="num">{hm(g.avgMinutes)}</b> },
    { key: 'mx', header: 'أطول انتظار', num: true, sm: 'hide', render: g => <span className="num">{hm(g.maxMinutes)}</span> },
    { key: 't', header: 'الانتظار الكلي', num: true, render: g => <span className="num">{hm(g.totalMinutes)}</span> },
    { key: 'b', header: 'المحتسب', num: true, render: g => g.billableMinutes ? <span className="num wr-over">{hm(g.billableMinutes)}</span> : <span className="sub">—</span> },
    ...(money ? [
      { key: 'c', header: 'المطالب بها', num: true, render: (g: Group) => <span className="num">{sr(g.claimed)}</span> },
      { key: 'ap', header: 'المعتمدة', num: true, render: (g: Group) => <b className="num">{sr(g.approved)}</b> },
    ] : []),
  ]
  const cols: Column<Row>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: r => <CellText main={<TripLink id={r.tripId} no={r.tripNo} />} sub={r.orderNo ? `الطلب ${r.orderNo}` : undefined} subNum /> },
    { key: 'g', header: 'البوابة', render: r => <CellText main={r.gateLabel} sub={r.at} subNum /> },
    { key: 'cs', header: 'العميل / الموقع', wrap: true, render: r => <CellText main={r.customer} sub={r.site} /> },
    { key: 'cr', header: 'الناقل', wrap: true, sm: 'hide', render: r => r.carrier },
    { key: 'w', header: 'الانتظار', num: true, render: r => <CellText main={<b className={`num${r.billable ? ' wr-over' : ''}`} data-minutes={r.minutes ?? ''}>{hm(r.minutes)}</b>}
      sub={r.free != null ? `مجاني ${hm(r.free)}${r.billable ? ` · محتسب ${hm(r.billable)}` : ''}` : 'بلا تعرفة انتظار'} /> },
    { key: 'os', header: 'البقاء في الموقع', num: true, sm: 'hide', render: r => <span className="num">{hm(r.onSiteMinutes)}</span> },
    { key: 'src', header: 'مصدر الوقت', sm: 'hide', render: r => <span className="sub">{r.source ?? '—'}</span> },
    ...(money ? [{ key: 'm', header: 'الرسوم (ريال)', num: true, render: (r: Row) => r.claimed != null
      ? <CellText main={<span className="num">{sr(r.claimed)}</span>} sub={r.chargeStatus} />
      : <span className="sub">—</span> }] : [
      { key: 'cst', header: 'الرسوم', render: (r: Row) => r.chargeStatus ? <Badge tone={r.chargeStatus === 'معتمدة' ? 'ok' : 'warn'}>{r.chargeStatus}</Badge> : <span className="sub">—</span> }]),
  ]

  return (
    <>
      <PageHeader title="الانتظار عند البوابات" icon={Timer}
        subtitle="مدة انتظار الشاحنات في محطة التحميل وكل موقع تفريغ: من الوصول للبوابة حتى بدء التحميل أو التفريغ، ورسوم الانتظار المطالب بها والمعتمدة."
        actions={can(me, 'Export', 'Edit') && <Button icon={FileSpreadsheet} loading={busy} onClick={exportXlsx} data-export>تصدير Excel</Button>} />
      <StatStrip label="إجماليات الفترة" min={170}>
        <StatTile label="البوابات" icon={MapPin} value={s ? s.gates : '—'} sub={s ? `${s.trips} رحلة · ${s.measured} مقاسة` : undefined} scopeLabel={`${from} — ${to}`} data-total="gates" />
        <StatTile label="متوسط الانتظار" icon={Clock} value={hm(s?.avgMinutes)} unit="س:د" tone="info" data-total="avg" />
        <StatTile label="الانتظار الكلي" icon={Hourglass} value={hm(s?.totalMinutes)} unit="س:د" data-total="total" />
        <StatTile label="تجاوزت المجاني" icon={Timer} value={s ? s.overFree : '—'} sub={s?.billableMinutes ? `محتسب ${hm(s.billableMinutes)}` : undefined} tone={s?.overFree ? 'warn' : ''} data-total="over" />
        {money && <StatTile label="رسوم الانتظار المعتمدة" icon={Coins} value={sr(s?.approved)} unit="ر.س" tone="ok"
          sub={s?.pending ? `بانتظار الاعتماد ${sr(s.pending)}` : `المطالب بها ${sr(s?.claimed)}`} data-total="approved" />}
      </StatStrip>
      <ListCard data-list="waiting" toolbar={<Toolbar end={<span className="ds-count num">{q.data?.rows.length ?? 0}</span>}>
        <DateFilter from={from} to={to} onChange={r => set({ from: r.from, to: r.to })} />
        <select aria-label="العميل" value={customerId} data-empty={customerId ? undefined : ''} onChange={e => set({ customerId: e.target.value })}><option value="">كل العملاء</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select>
        {(carriers.data?.length ?? 0) > 0 && <select aria-label="الناقل" value={carrierId} data-empty={carrierId ? undefined : ''} onChange={e => set({ carrierId: e.target.value })}><option value="">كل الناقلين</option>{carriers.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      </Toolbar>}>
        <div className="adm-pagetabs wr-tabs"><Tabs label="التجميع" variant="seg" value={by} onChange={k => set({ by: k === 'customer' ? '' : k })} items={GROUPS.map(g => ({ key: g.key, label: g.label, attrs: { 'data-group': g.key } }))} /></div>
        <DataTable columns={gcols} rows={groups} rowKey={g => (g.id ?? '') + g.name} loading={q.isLoading} error={q.error} rowAttrs={g => ({ 'data-group-row': g.name })}
          empty="لا بوابات لها أوقات وصول في هذه الفترة." />
      </ListCard>
      <Card title="البوابات" icon={Clock} flush data-rows>
        <DataTable columns={cols} rows={q.data?.rows} rowKey={r => r.tripId + r.gate} loading={q.isLoading} rowAttrs={r => ({ 'data-trip': r.tripNo, 'data-gate': r.gate })}
          rowClass={r => r.billable ? 'warnrow' : undefined} empty="لا بوابات في هذه الفترة. تُسجَّل أوقات الوصول من تطبيق السائق أو من صفحة الرحلة." />
      </Card>
    </>
  )
}
