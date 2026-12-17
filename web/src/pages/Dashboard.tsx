import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart } from 'recharts'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, fmt, signed } from '../api'
import { DEF, TERMS, ksaToday } from '../glossary'
import { Legend } from '../ui'
import { Building, ChartColumn, ClipboardCheck, Droplet, Droplets, Fuel, Hourglass, Route, Scale, TriangleExclamationPoint, Truck, UserRound } from 'lucide-react'
import { Button, ChartCard, DateRange, EmptyState, PageHeader, SectionTitle, Skeleton, StatStrip, StatTile, axisTick, gridProps, tooltipProps } from '../ds'

type Point = { id?: string; label: string; value: number }
interface Summary {
  from: string; to: string
  loaded: number; delivered: number; netDifference: number; loadedNotDelivered: number; operations: number; trucks: number; drivers: number
  open: number; awaitingApproval: number; underReview: number
  byStation: Point[]; byCustomer: Point[]; byDriver: Point[]; monthly: { month: string; liters: number }[]
  counts: { customers: number; stations: number; vehicles: number; drivers: number }
  byStatus: { status: string; label: string; value: number }[]
}

// status colours follow the status chips used everywhere else
const STATUS_COLOR: Record<string, string> = {
  Approved: 'var(--ok)', AwaitingApproval: 'var(--warn)', UnderReview: 'var(--crit)', Cancelled: 'var(--ink-3)',
  WaitingLoad: 'var(--s5)', Loaded: 'var(--s2)', EnRoute: 'var(--s1)', Arrived: 'var(--s4)', Unloading: 'var(--s3)',
}

/** «الأعلى» list: the bar length is the share of the largest value, the number sits inside the bar; each row opens its operations. */
function TopList({ id, title, points, unit, link }: { id: string; title: string; points: Point[]; unit: string; link: (p: Point) => string }) {
  const max = Math.max(1, ...points.map(p => p.value))
  return (
    <ChartCard className="toplist" title={title} scope="period" data-card={id} data-scope="period">
      {points.length === 0 && <EmptyState title="لا توجد بيانات في الفترة." />}
      {points.slice(0, 6).map(p => (
        <Link className="tl-row" key={p.id ?? p.label} to={link(p)} data-value={p.value}>
          <span className="tl-name" title={p.label}>{p.label || '—'}</span>
          <span className="tl-track"><span className="tl-bar" style={{ width: `${Math.max(18, (p.value / max) * 100)}%` }}><b className="num">{fmt(p.value)} {unit}</b></span></span>
        </Link>))}
    </ChartCard>
  )
}

const lastDay = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}` }
const isMonth = (v: string | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
/** A real calendar day yyyy-mm-dd (2026-02-30 is refused). */
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v

export default function Dashboard() {
  const nav = useNavigate()
  const now = ksaToday().slice(0, 7)
  // the period lives in the address so a link or a refresh keeps it: whole months (?from=2026-11&to=2026-11)
  // or KSA days (?from=2026-11-01&to=2026-11-15), as the report links carry them
  const [params, setParams] = useSearchParams()
  const pf = params.get('from'), pt = params.get('to')
  const badParam = (pf !== null && !isMonth(pf) && !isDay(pf)) || (pt !== null && !isMonth(pt) && !isDay(pt))
  const from = isDay(pf) ? pf : isMonth(pf) ? `${pf}-01` : `${now}-01`
  const to = isDay(pt) ? pt : isMonth(pt) ? lastDay(pt) : lastDay(now)
  const range = { from: from.slice(0, 7), to: to.slice(0, 7) }
  const setRange = (r: { from: string; to: string }) => setParams({ from: r.from, to: r.to }, { replace: true })
  const wholeMonths = from.endsWith('-01') && to === lastDay(range.to)
  const qs = `from=${from}&to=${to}`
  const { data: s, isLoading, error } = useQuery({ queryKey: ['dashboard', qs], queryFn: () => api<Summary>(`/api/dashboard/summary?${qs}`), refetchInterval: 60_000 })
  const totalStatus = s?.byStatus.reduce((a, b) => a + b.value, 0) ?? 0
  const report = (extra = '') => `/fill-report?${qs}${extra}`
  const periodText = !wholeMonths ? `${from} إلى ${to}` : range.from === range.to ? range.from : `${range.from} إلى ${range.to}`

  return (
    <>
      <PageHeader className="dash-head" title="لوحة التحكم" icon={ChartColumn} subtitle="مؤشرات التشغيل والكميات · كل رقم يفتح السجلات التي خلفه · بتوقيت السعودية"
        actions={<>
          <DateRange type="month" from={range.from} to={range.to} max={now} onChange={setRange} />
          {(range.from !== now || range.to !== now) && <Button variant="quiet" size="sm" onClick={() => setRange({ from: now, to: now })}>الشهر الحالي</Button>}
        </>} />
      {badParam && <div className="err" role="alert">الفترة في الرابط غير صالحة ({pf ?? '…'} إلى {pt ?? '…'})؛ اكتبها بالشكل 2026-11 أو 2026-11-01. المعروض: {from} إلى {to}.</div>}
      {error && <div className="err">{(error as Error).message}</div>}
      {isLoading && <div className="ds-stack"><StatStrip min={230}>{Array.from({ length: 4 }, (_, i) => <div key={i} className="ds-tile"><Skeleton lines={2} h={18} /></div>)}</StatStrip><div className="ds-card" style={{ height: 300 }} /></div>}
      {s && <>
        <SectionTitle scope="now" note="الوضع الحالي، لا يتأثر بالفترة">الوضع الآن</SectionTitle>
        <StatStrip min={230} label="الوضع الآن" className="dash-strip">
          <StatTile compact data-card="open" data-scope="now" scope="now" icon={Route} label="رحلات مفتوحة" value={fmt(s.open)} to="/trips?scope=open" hint="كل رحلة لم تُعتمد ولم تُلغَ بعد، أيًا كان تاريخها." />
          <StatTile compact data-card="awaitingApproval" data-scope="now" scope="now" icon={Hourglass} tone={s.awaitingApproval ? 'warn' : ''} label="بانتظار الاعتماد" value={fmt(s.awaitingApproval)} to="/trips?status=AwaitingApproval" />
          <StatTile compact data-card="underReview" data-scope="now" scope="now" icon={TriangleExclamationPoint} tone={s.underReview ? 'crit' : ''} label="تحت المراجعة (فروقات)" value={fmt(s.underReview)} to="/trips?status=UnderReview" />
          <StatTile compact data-card="customers" data-scope="now" scope="now" icon={Building} label="العملاء والمواقع" value={fmt(s.counts.customers)} to="/master" />
          <StatTile compact data-card="stations" data-scope="now" scope="now" icon={Fuel} label="مواقع التحميل" value={fmt(s.counts.stations)} to="/master" />
          <StatTile compact data-card="vehicles" data-scope="now" scope="now" icon={Truck} label="الشاحنات المسجّلة" value={fmt(s.counts.vehicles)} to="/assign" />
          <StatTile compact data-card="drivers" data-scope="now" scope="now" icon={UserRound} label="السائقون المسجّلون" value={fmt(s.counts.drivers)} to="/assign" />
        </StatStrip>

        <SectionTitle scope="period" note={<span className="num">{periodText} · حسب تاريخ التحميل</span>}>للفترة المختارة</SectionTitle>
        <StatStrip min={230} label="للفترة المختارة" className="dash-strip">
          <StatTile compact data-card="loaded" data-scope="period" scope="period" icon={Droplet} label="المحمّل" value={fmt(s.loaded)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <StatTile compact data-card="delivered" data-scope="period" scope="period" icon={Droplets} label="المسلّم (عداد)" value={fmt(s.delivered)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <StatTile compact data-card="netDifference" data-scope="period" scope="period" icon={Scale} tone={s.netDifference ? 'warn' : ''} label={`صافي ${TERMS.loadedVsDelivered}`} value={signed(s.netDifference)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <StatTile compact data-card="loadedNotDelivered" data-scope="period" scope="period" icon={Hourglass} label={TERMS.loadedNotDelivered} value={fmt(s.loadedNotDelivered)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <StatTile compact data-card="operations" data-scope="period" scope="period" icon={ClipboardCheck} label="عمليات التعبئة" value={fmt(s.operations)} to={report()} />
          <StatTile compact data-card="trucks" data-scope="period" scope="period" icon={Truck} label="شاحنات عملت" value={fmt(s.trucks)} to={report()} />
          <StatTile compact data-card="activeDrivers" data-scope="period" scope="period" icon={UserRound} label="سائقون نفّذوا عمليات" value={fmt(s.drivers)} to={report()} />
        </StatStrip>

        <div className="ds-grid-2" style={{ marginTop: 16 }}>
          <ChartCard title="المحمّل حسب موقع التحميل" scope="period" data-card="byStation" data-scope="period">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={s.byStation} margin={{ top: 8, bottom: 8, left: 28, right: 8 }}>
                <defs><linearGradient id="barg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--hero-b)" /><stop offset="100%" stopColor="var(--hero-a)" /></linearGradient></defs>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="label" tick={axisTick} reversed interval={0} angle={-20} textAnchor="end" height={60} />
                <YAxis orientation="right" tick={axisTick} tickFormatter={v => fmt(v)} width={70} />
                <Tooltip {...tooltipProps} formatter={(v: number) => [fmt(v) + ' لتر', 'المحمّل']} />
                <Bar dataKey="value" fill="url(#barg)" radius={[6, 6, 0, 0]} maxBarSize={40} cursor="pointer" onClick={(p: { id?: string }) => p.id && nav(report(`&stationId=${p.id}`))} />
              </BarChart>
            </ResponsiveContainer>
            <ul className="chart-links">{s.byStation.map(p => <li key={p.id}><Link to={report(`&stationId=${p.id}`)} data-value={p.value}>{p.label}: <b className="num">{fmt(p.value)}</b> لتر</Link></li>)}</ul>
          </ChartCard>
          <ChartCard title="حالات الرحلات المُنشأة في الفترة" scope="period" sub="حسب تاريخ إنشاء الرحلة، وتشمل الملغاة." data-card="byStatus" data-scope="period">
            <div className="donut">
              <ul className="legend">{s.byStatus.map(x => (
                <li key={x.status}><Link to={`/trips?${qs}&dateBy=created&status=${x.status}`} data-value={x.value}><i style={{ background: STATUS_COLOR[x.status] ?? 'var(--s1)' }} />{x.label} <span className="sub num">({x.value} رحلة)</span></Link></li>))}</ul>
              <div className="donut-chart">
                <ResponsiveContainer width="100%" height={230}>
                  <PieChart><Pie data={s.byStatus} dataKey="value" nameKey="label" innerRadius={62} outerRadius={96} stroke="var(--surface)" strokeWidth={2} startAngle={90} endAngle={-270} cursor="pointer"
                    onClick={(p: { status?: string }) => p.status && nav(`/trips?${qs}&dateBy=created&status=${p.status}`)}>
                    {s.byStatus.map(x => <Cell key={x.status} fill={STATUS_COLOR[x.status] ?? 'var(--s1)'} />)}</Pie>
                    <Tooltip {...tooltipProps} formatter={(v: number) => `${v} رحلة`} /></PieChart>
                </ResponsiveContainer>
                <div className="donut-c"><b className="num">{totalStatus}</b><span>رحلة</span></div>
              </div>
            </div>
          </ChartCard>
          <TopList id="byCustomer" title="أعلى العملاء استلامًا (المسلّم حسب العداد)" points={s.byCustomer} unit="لتر" link={p => report(`&customerId=${p.id}`)} />
          <TopList id="byDriver" title="أعلى السائقين تعبئة (المحمّل)" points={s.byDriver} unit="لتر" link={p => report(`&driverId=${p.id}`)} />
        </div>

        <ChartCard title="المحمّل خلال آخر 12 شهرًا" scope="other" scopeLabel="آخر 12 شهرًا" className="dash-monthly" data-card="monthly" data-scope="months">
          <ResponsiveContainer width="100%" height={220}><AreaChart data={s.monthly} onClick={(e: { activeLabel?: string } | null) => e?.activeLabel && nav(`/fill-report?from=${e.activeLabel}-01&to=${lastDay(e.activeLabel)}`)} style={{ cursor: 'pointer' }}>
            <defs><linearGradient id="areag" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--brand)" stopOpacity={0.25} /><stop offset="100%" stopColor="var(--brand)" stopOpacity={0.02} /></linearGradient></defs>
            <CartesianGrid {...gridProps} /><XAxis dataKey="month" tick={axisTick} reversed /><YAxis orientation="right" tick={axisTick} tickFormatter={v => fmt(v)} width={70} />
            <Tooltip {...tooltipProps} formatter={(v: number) => [fmt(v) + ' لتر', 'المحمّل']} /><Area dataKey="liters" stroke="var(--brand)" strokeWidth={2} fill="url(#areag)" /></AreaChart></ResponsiveContainer>
          <ul className="chart-links">{s.monthly.filter(m => m.liters > 0).map(m => <li key={m.month}><Link to={`/fill-report?from=${m.month}-01&to=${lastDay(m.month)}`} data-month={m.month} data-value={m.liters}><span className="num">{m.month}</span>: <b className="num">{fmt(m.liters)}</b></Link></li>)}</ul>
        </ChartCard>
        <Legend />
      </>}
    </>
  )
}
