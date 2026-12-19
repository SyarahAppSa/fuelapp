// «الربحية»: revenue and costs of every trip (diesel, driver allowance, carrier, tolls, waiting, other) and per truck, for a period.
// Each figure is recorded (a document: issued invoice, fuel receipt, approved allowance or bill) or estimated (order price, tariff, draft,
// average) — estimated figures are marked, and the source is in the tooltip. Excel downloads the same rows with the same filters.
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChartNoAxesCombined, CircleDollarSign, FileSpreadsheet, Percent, Receipt, Route, Truck, TriangleAlert, X } from 'lucide-react'
import { api, can, download, fmt } from '../api'
import { useMe } from '../App'
import { useCustomers, useVehicles } from '../ui'
import { useToast, CellText, DataTable, DateFilter, InsightBand, InsightCard, ListCard, PageHeader, RankBars, Tabs, Toolbar, Button, compact, type Column } from '../ds'
import { Fig, monthStart, pct, sr, today, useCarriers, type Figure } from '../sales'

interface TripRow {
  tripId: string; tripNo: string; date: string; status: string; vehicleId?: string; plate: string; driver: string; customer: string; orderNo?: string; carrierId?: string; carrier?: string; qty: number
  revenue: Figure; fuel: Figure; allowance: Figure; carrierCost: Figure; toll: Figure; waiting: Figure; other: Figure; costs: number; profit: number; margin: number | null; estimated: boolean
}
interface TripData { summary: { trips: number; revenue: number; fuel: number; allowance: number; carrier: number; toll: number; waiting: number; other: number; costs: number; profit: number; estimatedTrips: number }; rows: TripRow[] }
interface TruckRow { vehicleId: string; plate: string; carrier: boolean; trips: number; qty: number; revenue: number; fuel: number; allowance: number; carrierCost: number; toll: number; waiting: number; other: number; unattached: number; costs: number; profit: number; margin: number | null; estimatedTrips: number }
interface TruckData { summary: { trucks: number; trips: number; revenue: number; costs: number; profit: number; unattached: number; fuelLiters: number; tripProfit: number }; trucks: TruckRow[]
  unattached: { id: string; kind: string; vehicleId: string; plate: string; at: string; liters?: number; amount: number; vendor?: string; note?: string }[] }

function Margin({ m }: { m: number | null }) {
  if (m == null) return <span className="sub">—</span>
  return <span className={`sl-margin${m < 0 ? ' neg' : ''}`}><span className="num">{m}%</span><i aria-hidden><b style={{ width: `${Math.min(100, Math.abs(m))}%` }} /></i></span>
}
const Money = ({ v, strong }: { v: number; strong?: boolean }) => <span className={`num${strong ? ' b' : ''}${v < 0 ? ' sl-neg' : ''}`} style={strong ? { fontWeight: 800 } : undefined}>{sr(v)}</span>

export default function Profit() {
  const { data: me } = useMe()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'trucks' ? 'trucks' : 'trips'
  const from = params.get('from') ?? monthStart(), to = params.get('to') ?? today()
  const vehicleId = params.get('vehicleId') ?? '', customerId = params.get('customerId') ?? '', carrierId = params.get('carrierId') ?? ''
  const set = (kv: Record<string, string>) => { const p = new URLSearchParams(params); Object.entries(kv).forEach(([k, v]) => v ? p.set(k, v) : p.delete(k)); setParams(p, { replace: true }) }
  const vehicles = useVehicles(), customers = useCustomers(), carriers = useCarriers()
  const tripQs = new URLSearchParams(Object.entries({ from, to, vehicleId, customerId, carrierId }).filter(([, v]) => v)).toString()
  const truckQs = new URLSearchParams(Object.entries({ from, to, vehicleId }).filter(([, v]) => v)).toString()
  const trips = useQuery({ queryKey: ['profit', 'trips', tripQs], queryFn: () => api<TripData>(`/api/reports/trip-profit?${tripQs}`), enabled: tab === 'trips', placeholderData: p => p })
  const trucks = useQuery({ queryKey: ['profit', 'trucks', truckQs], queryFn: () => api<TruckData>(`/api/reports/truck-profit?${truckQs}`), enabled: tab === 'trucks', placeholderData: p => p })
  const [busy, setBusy] = useState(false)
  const plate = vehicles.data?.find(v => v.id === vehicleId)?.plate
  const exportXlsx = async () => {
    setBusy(true)
    try { await download(tab === 'trips' ? `/api/reports/trip-profit?${tripQs}&format=xlsx` : `/api/reports/truck-profit?${truckQs}&format=xlsx`, `${tab === 'trips' ? 'ربحية-الرحلات' : 'ربحية-الشاحنات'}-${from}-${to}.xlsx`) }
    catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }

  const s = trips.data?.summary, ts = trucks.data?.summary
  const revenue = tab === 'trips' ? s?.revenue : ts?.revenue, costs = tab === 'trips' ? s?.costs : ts?.costs, profit = tab === 'trips' ? s?.profit : ts?.profit
  const margin = revenue ? pct(profit ?? 0, revenue) : null
  const loading = tab === 'trips' ? trips.isLoading : trucks.isLoading
  const scope = `${from} — ${to}${plate ? ` · ${plate}` : ''}`

  const tripCols: Column<TripRow>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: r => <CellText main={<Link to={`/trips?open=${r.tripId}`} className="num" data-trip={r.tripNo}>{r.tripNo}</Link>} sub={r.date} subNum /> },
    { key: 'w', header: 'الشاحنة / العميل', render: r => <CellText main={<span className="num">{r.plate || '—'}</span>} sub={[r.customer, r.carrier ?? undefined].filter(Boolean).join(' · ')} /> },
    { key: 'q', header: 'الكمية', num: true, sm: 'hide', render: r => fmt(r.qty) },
    { key: 'rev', header: 'الإيراد', num: true, render: r => <Fig f={r.revenue} strong /> },
    { key: 'fu', header: 'الديزل', num: true, render: r => <Fig f={r.fuel} /> },
    { key: 'al', header: 'مستحق السائق', num: true, render: r => <Fig f={r.allowance} /> },
    { key: 'ca', header: 'تكلفة الناقل', num: true, render: r => <Fig f={r.carrierCost} /> },
    { key: 'ot', header: 'طريق / انتظار / أخرى', num: true, sm: 'hide', render: r => { const sum = r.toll.amount + r.waiting.amount + r.other.amount
      return sum ? <span className="sl-fig rec" title={`رسوم الطريق ${sr(r.toll.amount)} · الانتظار ${sr(r.waiting.amount)} · أخرى ${sr(r.other.amount)}`} tabIndex={0}><span className="num">{sr(sum)}</span></span> : <span className="sl-fig none">—</span> } },
    { key: 'pr', header: 'الربح', num: true, render: r => <Money v={r.profit} strong /> },
    { key: 'm', header: 'الهامش', num: true, render: r => <Margin m={r.margin} /> },
  ]
  const truckCols: Column<TruckRow>[] = [
    { key: 'p', header: 'الشاحنة', sm: 'lead', render: r => <CellText main={<span className="num">{r.plate}</span>} sub={r.carrier ? 'ناقل خارجي' : 'أسطول الشركة'} strong /> },
    { key: 't', header: 'الرحلات', num: true, render: r => <CellText main={String(r.trips)} sub={r.estimatedTrips ? `${r.estimatedTrips} تقديرية` : 'كلها مسجّلة'} mainNum /> },
    { key: 'q', header: 'الكمية', num: true, sm: 'hide', render: r => fmt(r.qty) },
    { key: 'rev', header: 'الإيراد', num: true, render: r => <Money v={r.revenue} /> },
    { key: 'fu', header: 'الديزل', num: true, render: r => <Money v={r.fuel} /> },
    { key: 'al', header: 'مستحق السائق', num: true, render: r => <Money v={r.allowance} /> },
    { key: 'ca', header: 'تكلفة الناقل', num: true, sm: 'hide', render: r => <Money v={r.carrierCost} /> },
    { key: 'ot', header: 'أخرى', num: true, sm: 'hide', render: r => <span title={`طريق ${sr(r.toll)} · انتظار ${sr(r.waiting)} · أخرى ${sr(r.other)} · منها بلا رحلة ${sr(r.unattached)}`}><Money v={r.toll + r.waiting + r.other} /></span> },
    { key: 'c', header: 'التكاليف', num: true, render: r => <Money v={r.costs} /> },
    { key: 'pr', header: 'الربح', num: true, render: r => <Money v={r.profit} strong /> },
    { key: 'm', header: 'الهامش', num: true, render: r => <Margin m={r.margin} /> },
  ]
  const costParts = s ? [{ key: 'fuel', label: 'الديزل', value: s.fuel }, { key: 'al', label: 'مستحق السائقين', value: s.allowance }, { key: 'ca', label: 'الناقلون', value: s.carrier },
    { key: 'to', label: 'رسوم الطريق', value: s.toll }, { key: 'wa', label: 'الانتظار', value: s.waiting }, { key: 'ot', label: 'أخرى', value: s.other }].filter(x => x.value > 0) : []

  return (
    <>
      <PageHeader title="الربحية" icon={ChartNoAxesCombined} subtitle="ربح كل رحلة وكل شاحنة للفترة: الإيراد ناقص الديزل ومستحق السائق وتكلفة الناقل والرسوم. الرقم التقديري معلَّم، ومصدره في التلميح."
        actions={can(me, 'Export', 'Edit') && <Button icon={FileSpreadsheet} loading={busy} onClick={exportXlsx} data-export>تصدير Excel</Button>} />
      <div className="adm-pagetabs"><Tabs label="الربحية" value={tab} onChange={k => set({ tab: k === 'trucks' ? 'trucks' : '' })} items={[{ key: 'trips', label: 'حسب الرحلة' }, { key: 'trucks', label: 'حسب الشاحنة' }]} /></div>
      <InsightBand id="profit" loading={loading} error={tab === 'trips' ? trips.error : trucks.error} scope={scope} kpis={[
        { key: 'rev', label: 'الإيراد', icon: Receipt, value: revenue != null ? compact(revenue) : undefined, unit: 'ر.س', sub: tab === 'trips' ? <><b className="num">{s?.trips ?? 0}</b> رحلة</> : <><b className="num">{ts?.trucks ?? 0}</b> شاحنة · <b className="num">{ts?.trips ?? 0}</b> رحلة</> },
        { key: 'cost', label: 'التكاليف', icon: CircleDollarSign, value: costs != null ? compact(costs) : undefined, unit: 'ر.س', sub: tab === 'trucks' && ts ? <>منها بلا رحلة <b className="num">{sr(ts.unattached)}</b></> : 'ديزل، سائقون، ناقلون، رسوم' },
        { key: 'pro', label: 'الربح', icon: ChartNoAxesCombined, value: profit != null ? compact(profit) : undefined, unit: 'ر.س', tone: profit != null && profit < 0 ? 'crit' : 'ok', sub: 'الإيراد − التكاليف' },
        { key: 'mar', label: 'هامش الربح', icon: Percent, value: margin != null ? `${margin}%` : '—', sub: 'من الإيراد' },
        tab === 'trips'
          ? { key: 'est', label: 'رحلات فيها تقدير', icon: TriangleAlert, value: s?.estimatedTrips, tone: 'warn', sub: 'رقم واحد على الأقل تقديري' }
          : { key: 'lit', label: 'لترات الديزل', icon: Truck, value: ts ? compact(ts.fuelLiters) : undefined, unit: 'لتر', sub: 'تعبئة الشاحنات في الفترة' },
      ]} cards={tab === 'trips' && trips.data && trips.data.rows.length > 0 ? <>
        <InsightCard title="التكاليف حسب البند" meta="ر.س"><RankBars points={costParts} unit="ر.س" empty="لا تكاليف مسجّلة أو تقديرية." /></InsightCard>
        <InsightCard title="أعلى الرحلات ربحًا" meta="ر.س"><RankBars points={[...trips.data.rows].sort((a, b) => b.profit - a.profit).slice(0, 5).map(r => ({ key: r.tripId, label: r.tripNo, value: Math.max(0, r.profit) }))} unit="ر.س" empty="—" /></InsightCard>
      </> : tab === 'trucks' && trucks.data && trucks.data.trucks.length > 0 ? <>
        <InsightCard title="الربح حسب الشاحنة" meta="اضغط لفتح رحلاتها"><RankBars points={trucks.data.trucks.filter(t => t.profit > 0).map(t => ({ key: t.vehicleId, label: t.plate, value: t.profit }))} unit="ر.س"
          onPick={k => set({ tab: '', vehicleId: k })} empty="—" /></InsightCard>
      </> : undefined} />

      <ListCard className="sl-prof"
        toolbar={<Toolbar end={<span className="sl-legend"><span className="sl-fig rec"><span className="num">1,000.00</span></span>مسجّل بمستند<span className="sl-fig est"><span className="num">1,000.00</span><small>تقديري</small></span></span>}>
          <DateFilter from={from} to={to} onChange={r => set({ from: r.from, to: r.to })} />
          <select aria-label="الشاحنة" value={vehicleId} data-empty={vehicleId ? undefined : ''} onChange={e => set({ vehicleId: e.target.value })}><option value="">كل الشاحنات</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select>
          {tab === 'trips' && <>
            <select aria-label="العميل" value={customerId} data-empty={customerId ? undefined : ''} onChange={e => set({ customerId: e.target.value })}><option value="">كل العملاء</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select>
            {(carriers.data?.length ?? 0) > 0 && <select aria-label="الناقل" value={carrierId} data-empty={carrierId ? undefined : ''} onChange={e => set({ carrierId: e.target.value })}><option value="">كل المنفّذين</option>{carriers.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          </>}
          {plate && <span className="sl-drill" data-drill>{plate}<button type="button" aria-label="إلغاء تصفية الشاحنة" onClick={() => set({ vehicleId: '' })}><X size={13} /></button></span>}
        </Toolbar>}>
        {tab === 'trips'
          ? <DataTable columns={tripCols} rows={trips.data?.rows} rowKey={r => r.tripId} loading={trips.isLoading} error={trips.error} rowAttrs={r => ({ 'data-id': r.tripId })}
              rowClass={r => r.profit < 0 ? 'flag' : r.estimated ? 'warnrow' : undefined} empty="لا رحلات في هذه الفترة."
              footer={s && trips.data!.rows.length > 0 ? <tr><td>الإجمالي <span className="num">({s.trips})</span></td><td /><td className="num hide-sm">{fmt(trips.data!.rows.reduce((a, r) => a + r.qty, 0))}</td>
                <td className="num">{sr(s.revenue)}</td><td className="num">{sr(s.fuel)}</td><td className="num">{sr(s.allowance)}</td><td className="num">{sr(s.carrier)}</td><td className="num hide-sm">{sr(s.toll + s.waiting + s.other)}</td>
                <td className="num">{sr(s.profit)}</td><td className="num">{margin != null ? `${margin}%` : '—'}</td></tr> : undefined} />
          : <DataTable columns={truckCols} rows={trucks.data?.trucks} rowKey={r => r.vehicleId} loading={trucks.isLoading} error={trucks.error} rowAttrs={r => ({ 'data-id': r.vehicleId })}
              onRowClick={r => set({ tab: '', vehicleId: r.vehicleId })} rowClass={r => r.profit < 0 ? 'flag' : undefined} empty="لا شاحنات لها رحلات أو تكاليف في هذه الفترة."
              footer={ts && trucks.data!.trucks.length > 0 ? <tr><td>الإجمالي</td><td className="num">{trucks.data!.trucks.reduce((a, r) => a + r.trips, 0)}</td><td className="num hide-sm">{fmt(trucks.data!.trucks.reduce((a, r) => a + r.qty, 0))}</td>
                <td className="num">{sr(ts.revenue)}</td><td className="num">{sr(trucks.data!.trucks.reduce((a, r) => a + r.fuel, 0))}</td><td className="num">{sr(trucks.data!.trucks.reduce((a, r) => a + r.allowance, 0))}</td>
                <td className="num hide-sm">{sr(trucks.data!.trucks.reduce((a, r) => a + r.carrierCost, 0))}</td><td className="num hide-sm">{sr(trucks.data!.trucks.reduce((a, r) => a + r.toll + r.waiting + r.other, 0))}</td>
                <td className="num">{sr(ts.costs)}</td><td className="num">{sr(ts.profit)}</td><td className="num">{margin != null ? `${margin}%` : '—'}</td></tr> : undefined} />}
      </ListCard>
      {tab === 'trucks' && (trucks.data?.unattached.length ?? 0) > 0 && <ListCard toolbar={<Toolbar end={<span className="sub"><b className="num">{sr(ts?.unattached)}</b> ر.س</span>}><span className="ds-list-t"><Route size={17} aria-hidden />تكاليف الشاحنات بلا رحلة</span></Toolbar>}>
        <DataTable rows={trucks.data!.unattached} rowKey={u => u.id} columns={[
          { key: 'p', header: 'الشاحنة', sm: 'lead', render: u => <span className="num">{u.plate}</span> },
          { key: 'k', header: 'النوع', render: u => u.kind },
          { key: 'd', header: 'التاريخ', render: u => <span className="num">{u.at.slice(0, 10)}</span> },
          { key: 'l', header: 'اللترات', num: true, render: u => u.liters ? fmt(u.liters) : '—' },
          { key: 'a', header: 'المبلغ', num: true, render: u => <b className="num">{sr(u.amount)}</b> },
          { key: 'v', header: 'المورد', render: u => u.vendor ?? '—' },
        ]} />
      </ListCard>}
    </>
  )
}
