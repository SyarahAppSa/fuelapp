import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart } from 'recharts'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, fmt, signed } from '../api'
import { DEF, TERMS, ksaToday } from '../glossary'
import { Hint, Legend } from '../ui'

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

const I = (d: string) => <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
const icons = {
  customers: I('M3 21h18M5 21V7l7-4 7 4v14M9 9h1m4 0h1M9 13h1m4 0h1M9 17h1m4 0h1'),
  stations: I('M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M7 8h4M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3'),
  trucks: I('M2 6h11v10H2zM13 9h4l4 4v3h-8M6.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'),
  drivers: I('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0'),
  ops: I('M12 3v4M12 17v4M3 12h4M17 12h4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'),
  liters: I('M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z'),
}

type Scope = 'now' | 'period'
const SCOPE_LABEL: Record<Scope, string> = { now: 'الآن', period: 'للفترة المختارة' }
const ScopeTag = ({ scope }: { scope: Scope }) => <span className={`scope scope-${scope}`}>{SCOPE_LABEL[scope]}</span>

/** A dashboard number: always a link to the records behind it, and always says whether it is the current state or the chosen period. */
function Stat({ id, icon, label, value, unit, to, scope, hint, tone }: { id: string; icon?: ReactNode; label: string; value: string; unit?: string; to: string; scope: Scope; hint?: string; tone?: '' | 'warn' | 'crit' }) {
  return (
    <Link className={`stat ${tone ?? ''}`} to={to} data-card={id} data-scope={scope} title={hint}>
      {icon && <span className="stat-ic">{icon}</span>}
      <span className="stat-tx"><span className="stat-l">{label} {hint && <Hint text={hint} />}</span><span className="stat-v num" data-value>{value}{unit && <small> {unit}</small>}</span><ScopeTag scope={scope} /></span>
    </Link>
  )
}

/** «الأعلى» list: the bar length is the share of the largest value, the number sits inside the bar; each row opens its operations. */
function TopList({ id, title, points, unit, link }: { id: string; title: string; points: Point[]; unit: string; link: (p: Point) => string }) {
  const max = Math.max(1, ...points.map(p => p.value))
  return (
    <section className="card toplist" data-card={id} data-scope="period"><h2>{title} <ScopeTag scope="period" /></h2>
      {points.length === 0 && <div className="sub">لا توجد بيانات في الفترة.</div>}
      {points.slice(0, 6).map(p => (
        <Link className="tl-row" key={p.id ?? p.label} to={link(p)} data-value={p.value}>
          <span className="tl-name" title={p.label}>{p.label || '—'}</span>
          <span className="tl-track"><span className="tl-bar" style={{ width: `${Math.max(18, (p.value / max) * 100)}%` }}><b className="num">{fmt(p.value)} {unit}</b></span></span>
        </Link>))}
    </section>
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
  const axis = { fill: 'var(--ink-3)', fontSize: 11 }
  const totalStatus = s?.byStatus.reduce((a, b) => a + b.value, 0) ?? 0
  const report = (extra = '') => `/fill-report?${qs}${extra}`
  const periodText = !wholeMonths ? `${from} إلى ${to}` : range.from === range.to ? range.from : `${range.from} إلى ${range.to}`

  return (
    <>
      <div className="dash-head">
        <h1>لوحة التحكم</h1>
        <div className="range" aria-label="الفترة">
          <label><span className="sr">من</span><input type="month" value={range.from} max={range.to} onChange={e => e.target.value && setRange({ ...range, from: e.target.value })} /></label>
          <span className="sub">إلى</span>
          <label><span className="sr">إلى</span><input type="month" value={range.to} min={range.from} max={now} onChange={e => e.target.value && setRange({ ...range, to: e.target.value })} /></label>
        </div>
      </div>
      {isLoading && <div className="sub">جارٍ التحميل…</div>}
      {badParam && <div className="err" role="alert">الفترة في الرابط غير صالحة ({pf ?? '…'} إلى {pt ?? '…'})؛ اكتبها بالشكل 2026-11 أو 2026-11-01. المعروض: {from} إلى {to}.</div>}
      {error && <div className="err">{(error as Error).message}</div>}
      {s && <>
        <h2 className="dash-sec">الوضع الآن <span className="sub">(لا يتأثر بالفترة)</span></h2>
        <div className="stats">
          <Stat id="customers" scope="now" icon={icons.customers} label="العملاء والمواقع" value={fmt(s.counts.customers)} to="/master" />
          <Stat id="stations" scope="now" icon={icons.stations} label="مواقع التحميل" value={fmt(s.counts.stations)} to="/master" />
          <Stat id="vehicles" scope="now" icon={icons.trucks} label="الشاحنات المسجّلة" value={fmt(s.counts.vehicles)} to="/assign" />
          <Stat id="drivers" scope="now" icon={icons.drivers} label="السائقون المسجّلون" value={fmt(s.counts.drivers)} to="/assign" />
        </div>
        <div className="alerts">
          <Stat id="open" scope="now" label="رحلات مفتوحة" value={fmt(s.open)} to="/trips?scope=open" hint="كل رحلة لم تُعتمد ولم تُلغَ بعد، أيًا كان تاريخها." />
          <Stat id="awaitingApproval" scope="now" tone={s.awaitingApproval ? 'warn' : ''} label="بانتظار الاعتماد" value={fmt(s.awaitingApproval)} to="/trips?status=AwaitingApproval" />
          <Stat id="underReview" scope="now" tone={s.underReview ? 'crit' : ''} label="تحت المراجعة (فروقات)" value={fmt(s.underReview)} to="/trips?status=UnderReview" />
        </div>

        <h2 className="dash-sec">للفترة المختارة <span className="sub num">({periodText} · حسب تاريخ التحميل)</span></h2>
        <div className="stats">
          <Stat id="operations" scope="period" icon={icons.ops} label="عمليات التعبئة" value={fmt(s.operations)} to={report()} />
          <Stat id="loaded" scope="period" icon={icons.liters} label="المحمّل" value={fmt(s.loaded)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <Stat id="delivered" scope="period" icon={icons.liters} label="المسلّم (عداد)" value={fmt(s.delivered)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <Stat id="netDifference" scope="period" icon={icons.ops} tone={s.netDifference ? 'warn' : ''} label={`صافي ${TERMS.loadedVsDelivered}`} value={signed(s.netDifference)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <Stat id="loadedNotDelivered" scope="period" icon={icons.liters} label={TERMS.loadedNotDelivered} value={fmt(s.loadedNotDelivered)} unit="لتر" to={report()} hint={DEF.loadedVsDelivered} />
          <Stat id="trucks" scope="period" icon={icons.trucks} label="شاحنات عملت" value={fmt(s.trucks)} to={report()} />
          <Stat id="activeDrivers" scope="period" icon={icons.drivers} label="سائقون نفّذوا عمليات" value={fmt(s.drivers)} to={report()} />
        </div>

        <div className="charts2">
          <section className="card chart" data-card="byStation" data-scope="period"><h2>المحمّل حسب موقع التحميل <ScopeTag scope="period" /></h2>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={s.byStation} margin={{ top: 8, bottom: 8 }}>
                <defs><linearGradient id="barg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--hero-b)" /><stop offset="100%" stopColor="var(--hero-a)" /></linearGradient></defs>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="label" tick={axis} reversed interval={0} angle={-20} textAnchor="end" height={60} />
                <YAxis orientation="right" tick={axis} tickFormatter={v => fmt(v)} width={70} />
                <Tooltip formatter={(v: number) => [fmt(v) + ' لتر', 'المحمّل']} cursor={{ fill: 'var(--surface-2)' }} />
                <Bar dataKey="value" fill="url(#barg)" radius={[8, 8, 0, 0]} maxBarSize={42} cursor="pointer" onClick={(p: { id?: string }) => p.id && nav(report(`&stationId=${p.id}`))} />
              </BarChart>
            </ResponsiveContainer>
            <ul className="chart-links">{s.byStation.map(p => <li key={p.id}><Link to={report(`&stationId=${p.id}`)} data-value={p.value}>{p.label}: <b className="num">{fmt(p.value)}</b> لتر</Link></li>)}</ul>
          </section>
          <section className="card chart" data-card="byStatus" data-scope="period"><h2>حالات الرحلات المُنشأة في الفترة <ScopeTag scope="period" /></h2>
            <div className="sub">حسب تاريخ إنشاء الرحلة، وتشمل الملغاة.</div>
            <div className="donut">
              <ul className="legend">{s.byStatus.map(x => (
                <li key={x.status}><Link to={`/trips?${qs}&dateBy=created&status=${x.status}`} data-value={x.value}><i style={{ background: STATUS_COLOR[x.status] ?? 'var(--s1)' }} />{x.label} <span className="sub num">({x.value} رحلة)</span></Link></li>))}</ul>
              <div className="donut-chart">
                <ResponsiveContainer width="100%" height={240}>
                  <PieChart><Pie data={s.byStatus} dataKey="value" nameKey="label" innerRadius={62} outerRadius={100} stroke="var(--surface)" strokeWidth={2} startAngle={90} endAngle={-270} cursor="pointer"
                    onClick={(p: { status?: string }) => p.status && nav(`/trips?${qs}&dateBy=created&status=${p.status}`)}>
                    {s.byStatus.map(x => <Cell key={x.status} fill={STATUS_COLOR[x.status] ?? 'var(--s1)'} />)}</Pie>
                    <Tooltip formatter={(v: number) => `${v} رحلة`} /></PieChart>
                </ResponsiveContainer>
                <div className="donut-c"><b className="num">{totalStatus}</b><span>رحلة</span></div>
              </div>
            </div>
          </section>
        </div>

        <div className="charts2">
          <TopList id="byCustomer" title="أعلى العملاء استلامًا (المسلّم حسب العداد)" points={s.byCustomer} unit="لتر" link={p => report(`&customerId=${p.id}`)} />
          <TopList id="byDriver" title="أعلى السائقين تعبئة (المحمّل)" points={s.byDriver} unit="لتر" link={p => report(`&driverId=${p.id}`)} />
        </div>

        <section className="card chart" style={{ marginTop: 16 }} data-card="monthly" data-scope="months"><h2>المحمّل خلال آخر 12 شهرًا <span className="scope">آخر 12 شهرًا</span></h2>
          <ResponsiveContainer width="100%" height={220}><AreaChart data={s.monthly} onClick={(e: { activeLabel?: string } | null) => e?.activeLabel && nav(`/fill-report?from=${e.activeLabel}-01&to=${lastDay(e.activeLabel)}`)} style={{ cursor: 'pointer' }}><CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="month" tick={axis} reversed /><YAxis orientation="right" tick={axis} tickFormatter={v => fmt(v)} width={70} /><Tooltip formatter={(v: number) => [fmt(v) + ' لتر', 'المحمّل']} /><Area dataKey="liters" stroke="var(--brand)" strokeWidth={2} fill="var(--brand)" fillOpacity={0.12} /></AreaChart></ResponsiveContainer>
          <ul className="chart-links">{s.monthly.filter(m => m.liters > 0).map(m => <li key={m.month}><Link to={`/fill-report?from=${m.month}-01&to=${lastDay(m.month)}`} data-month={m.month} data-value={m.liters}><span className="num">{m.month}</span>: <b className="num">{fmt(m.liters)}</b></Link></li>)}</ul>
        </section>
        <Legend />
      </>}
    </>
  )
}
