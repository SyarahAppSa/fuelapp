// Dashboard v2 building blocks («لوحة التحكم»): KPI tile, board card, ranked bars, drivers × status matrix, monthly columns, daily trend, status donut.
// Colours come from tokens (dash.css); one hue per chart, the top / problem item highlighted, semantic colours only for status.
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt } from '../api'
import './dash.css'

export type Scope = 'now' | 'period' | 'months'
const SCOPE_TEXT: Record<Scope, string> = { now: 'الآن', period: 'للفترة المختارة', months: 'آخر 12 شهرًا' }

/** The scope every drill-down card carries (tests and screen readers read it); shown only where it differs from the board's period. */
export const ScopeTag = ({ scope, show }: { scope: Scope; show?: boolean }) => <span className={`scope ${show ? 'dv-scope' : 'dv-sr'}`}>{SCOPE_TEXT[scope]}</span>

/** Compact number for chart labels: 12,500 → 12.5K, 1,250,000 → 1.25M. */
export const compact = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e6) return `${+(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`
  if (a >= 1e4) return `${+(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`
  return fmt(v)
}

export type Tone = '' | 'ok' | 'warn' | 'crit'
/** KPI tile: label + big number, the whole tile opens its records; `foot` holds one line of secondary links / facts. */
export function Kpi({ id, scope, label, value, unit, to, tone = '', live, foot, icon }: {
  id: string; scope: Scope; label: string; value: string; unit?: string; to: string; tone?: Tone; live?: boolean; foot?: ReactNode; icon?: ReactNode
}) {
  return (
    <div className={`dv-kpi ${tone ? 'is-' + tone : ''}`}>
      <Link className="dv-kpi-main" to={to} data-card={id} data-scope={scope}>
        <span className="dv-kpi-l">{icon}{label}{live && <i className="dv-live" title="الوضع الآن، لا يتأثر بالفترة" />}<ScopeTag scope={scope} /></span>
        <span className="dv-kpi-v"><b className="num" data-value>{value}</b>{unit && <small>{unit}</small>}</span>
      </Link>
      {foot && <div className="dv-kpi-f">{foot}</div>}
    </div>
  )
}
/** A small secondary drill-down link (sits in a tile foot or a card header). */
export function MiniLink({ id, scope, to, value, children, tone = '' }: { id: string; scope: Scope; to: string; value: string; children: ReactNode; tone?: Tone }) {
  return <Link className={`dv-mini ${tone ? 'is-' + tone : ''}`} to={to} data-card={id} data-scope={scope}><b className="num" data-value>{value}</b> {children}<ScopeTag scope={scope} /></Link>
}

/** Board card: one question, one chart. `meta` sits at the end of the header (a total, a legend, a scope note). */
export function BoardCard({ id, scope, title, meta, children, className = '', showScope }: {
  id: string; scope: Scope; title: ReactNode; meta?: ReactNode; children: ReactNode; className?: string; showScope?: boolean
}) {
  return (
    <section className={`dv-card ${className}`} data-card={id} data-scope={scope} aria-label={typeof title === 'string' ? title : undefined}>
      <header className="dv-card-h"><h2>{title}</h2><div className="dv-card-m">{meta}<ScopeTag scope={scope} show={showScope} /></div></header>
      <div className="dv-card-b">{children}</div>
    </section>
  )
}

export function Quiet({ children }: { children: ReactNode }) { return <div className="dv-quiet">{children}</div> }

export type Point = { id?: string; label: string; value: number }
/** Ranked horizontal bars, value printed at the bar end; the first (largest) bar in the full hue, the rest muted. */
export function RankBars({ points, link, rowClass = '', listClass = '', max: maxRows = 6, empty, sel }: {
  points: Point[]; link: (p: Point) => string; rowClass?: string; listClass?: string; max?: number; empty: string; sel?: string | null
}) {
  if (points.length === 0) return <Quiet>{empty}</Quiet>
  const max = Math.max(1, ...points.map(p => p.value))
  const total = points.reduce((a, p) => a + p.value, 0)
  return (
    <ul className={`dv-rank ${listClass}`}>
      {points.slice(0, maxRows).map((p, i) => (
        <li key={p.id ?? p.label}>
          <Link className={`dv-rank-r ${rowClass} ${(sel ? p.id === sel : i === 0) ? 'top' : ''}`} to={link(p)} data-value={p.value} title={`${p.label}: ${fmt(p.value)} لتر (${Math.round(p.value / Math.max(1, total) * 100)}%)`}>
            <span className="dv-rank-n">{p.label || '—'}</span>
            <span className="dv-rank-t"><span className="dv-rank-b" style={{ width: `${Math.max(2, (p.value / max) * 100)}%` }} /><b className="num">{compact(p.value)}</b></span>
          </Link>
        </li>))}
    </ul>
  )
}

export interface MatrixRow { id: string; label: string; loaded: number; running: number; awaitingApproval: number; underReview: number; approved: number; total: number }
const COLS = [
  { k: 'running', label: 'جارية', tone: '' }, { k: 'awaitingApproval', label: 'بانتظار الاعتماد', tone: 'warn' },
  { k: 'underReview', label: 'تحت المراجعة', tone: 'crit' }, { k: 'approved', label: 'معتمدة', tone: '' },
] as const
/** Drivers × trip status cross-tab with totals (row = the driver's operations in the report); cells tinted by count, problems in their status ink. */
export function Matrix({ rows, totals, link }: { rows: MatrixRow[]; totals: Omit<MatrixRow, 'id' | 'label'> & { drivers: number }; link: (r: MatrixRow) => string }) {
  if (rows.length === 0) return <Quiet>لا سائقون نفّذوا عمليات في الفترة.</Quiet>
  const max = Math.max(1, ...rows.flatMap(r => COLS.map(c => r[c.k])))
  return (
    <div className="dv-mx" role="table" aria-label="السائقون حسب حالة الرحلة">
      <div className="dv-mx-r dv-mx-h" role="row">
        <span role="columnheader">السائق</span>{COLS.map(c => <span key={c.k} role="columnheader" className="c">{c.label}</span>)}
        <span role="columnheader" className="c">الإجمالي</span><span role="columnheader" className="c l">المحمّل</span>
      </div>
      {rows.map(r => (
        <Link key={r.id} role="row" className="dv-mx-r tl-row" to={link(r)} data-value={r.loaded}>
          <span role="cell" className="n" title={r.label}>{r.label || '—'}</span>
          {COLS.map(c => {
            const v = r[c.k]
            return <span key={c.k} role="cell" className={`c num v ${v && c.tone ? 'is-' + c.tone : ''} ${v ? '' : 'zero'}`}
              style={{ ['--a' as string]: v ? 0.08 + 0.32 * (v / max) : 0 }}>{v || '·'}</span>
          })}
          <span role="cell" className="c num t">{r.total}</span>
          <span role="cell" className="c l num">{compact(r.loaded)}</span>
        </Link>))}
      <div className="dv-mx-r dv-mx-f" role="row">
        <span role="cell" className="n">الإجمالي <small className="num">({totals.drivers} سائق)</small></span>
        {COLS.map(c => <span key={c.k} role="cell" className={`c num ${totals[c.k] && c.tone ? 'is-' + c.tone : ''}`}>{totals[c.k]}</span>)}
        <span role="cell" className="c num t">{totals.total}</span><span role="cell" className="c l num">{compact(totals.loaded)}</span>
      </div>
    </div>
  )
}

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
/** Twelve monthly columns (HTML, each column a link); months inside the selected period in the full hue, the rest muted. */
export function MonthBars({ months, inPeriod, link }: { months: { month: string; liters: number }[]; inPeriod: (m: string) => boolean; link: (m: string) => string }) {
  const max = Math.max(1, ...months.map(m => m.liters))
  return (
    <div className="dv-months">
      {months.map((m, i) => {
        const first = i === 0 || m.month.endsWith('-01')
        return (
          <Link key={m.month} to={link(m.month)} data-month={m.month} data-value={m.liters} className={`dv-mo ${inPeriod(m.month) ? 'on' : ''} ${m.liters ? '' : 'zero'}`}
            title={`${monthName(m.month)}: ${fmt(m.liters)} لتر`}>
            <span className="dv-mo-t"><span className="dv-mo-b" style={{ height: `${m.liters ? Math.max(3, (m.liters / max) * 100) : 0}%` }}>
              {m.liters > 0 && (inPeriod(m.month) || m.liters === max) && <span className="dv-mo-v num">{compact(m.liters)}</span>}</span></span>
            <span className="dv-mo-l num">{Number(m.month.slice(5))}{first && <small>{m.month.slice(2, 4)}</small>}</span>
          </Link>)
      })}
    </div>
  )
}

type SeriesPoint = { key: string; loaded: number; delivered: number; operations: number }
const tip = {
  contentStyle: { background: 'var(--dv-tip-bg)', border: '1px solid var(--dv-line)', borderRadius: 10, color: 'var(--ink)', fontSize: 12, boxShadow: 'var(--shadow-lg)', direction: 'rtl' as const, textAlign: 'right' as const },
  labelStyle: { color: 'var(--ink)', fontWeight: 700, marginBottom: 2 }, itemStyle: { color: 'var(--ink-2)', padding: 0 },
}
/** Loaded (filled area) vs delivered (line) per day or month of the period; time flows from the right (RTL). Click a day → its operations. */
export function Trend({ points, by, link }: { points: SeriesPoint[]; by: 'day' | 'month'; link: (key: string) => string }) {
  const nav = useNavigate()
  const any = points.some(p => p.loaded || p.delivered)
  const label = (k: string) => by === 'day' ? String(Number(k.slice(8, 10))) : String(Number(k.slice(5, 7)))
  return (
    <div className="dv-trend">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 6, right: 0, bottom: 0, left: 4 }} style={{ cursor: any ? 'pointer' : 'default' }}
          onClick={(e: { activeLabel?: string } | null) => { if (any && e?.activeLabel) nav(link(e.activeLabel)) }}>
          <defs><linearGradient id="dv-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--dv-a)" stopOpacity={0.34} /><stop offset="100%" stopColor="var(--dv-a)" stopOpacity={0.02} /></linearGradient></defs>
          <CartesianGrid stroke="var(--dv-grid)" vertical={false} />
          <XAxis dataKey="key" reversed tickFormatter={label} tick={{ fill: 'var(--ink-3)', fontSize: 11 }} tickLine={false} axisLine={{ stroke: 'var(--dv-line)' }}
            interval="preserveStartEnd" minTickGap={14} />
          <YAxis hide={!any} orientation="right" tickFormatter={compact} tick={{ fill: 'var(--ink-3)', fontSize: 11 }} tickLine={false} axisLine={false} width={42} tickCount={4} />
          <Tooltip {...tip} cursor={{ stroke: 'var(--dv-line)', strokeWidth: 1 }}
            labelFormatter={(k: string) => by === 'day' ? k : monthName(k)}
            formatter={(v: number, name: string) => [`${fmt(v)} لتر`, name === 'loaded' ? 'المحمّل' : 'المسلّم']} />
          <Area dataKey="loaded" name="loaded" type="monotone" stroke="var(--dv-a)" strokeWidth={2} fill="url(#dv-area)" activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--dv-card-solid)' }} isAnimationActive={false} />
          <Area dataKey="delivered" name="delivered" type="monotone" stroke="var(--dv-b)" strokeWidth={2} strokeDasharray="5 3" fill="none" activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--dv-card-solid)' }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
      {!any && <div className="dv-trend-empty">لا عمليات تحميل في هذه الفترة</div>}
    </div>
  )
}

export type StatusSlice = { status: string; label: string; value: number }
// status colours follow the status chips used everywhere else (semantic: approved ok, awaiting warn, review crit, cancelled grey; moving states in the brand family)
export const STATUS_COLOR: Record<string, string> = {
  Approved: 'var(--ok)', AwaitingApproval: 'var(--warn)', UnderReview: 'var(--crit)', Cancelled: 'var(--dv-muted)',
  WaitingLoad: 'var(--dv-st-wait)', Loaded: 'var(--dv-st-1)', EnRoute: 'var(--dv-st-2)', Arrived: 'var(--dv-st-3)', Unloading: 'var(--dv-st-4)',
}
/** Status donut with the total in the centre; the legend rows are the drill-down links. */
export function StatusDonut({ data, link }: { data: StatusSlice[]; link: (s: string) => string }) {
  const nav = useNavigate()
  const total = data.reduce((a, b) => a + b.value, 0)
  return (
    <div className="dv-donut">
      <div className="dv-donut-c">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={total ? data : [{ status: 'none', label: '', value: 1 }]} dataKey="value" nameKey="label" innerRadius="70%" outerRadius="98%" stroke="var(--dv-card-solid)" strokeWidth={2}
              startAngle={90} endAngle={-270} paddingAngle={0} isAnimationActive={false} cursor={total ? 'pointer' : 'default'}
              onClick={(p: { status?: string }) => p.status && p.status !== 'none' && nav(link(p.status))}>
              {(total ? data : [{ status: 'none' }]).map(x => <Cell key={x.status} fill={STATUS_COLOR[x.status] ?? 'var(--dv-grid)'} />)}
            </Pie>
            {total > 0 && <Tooltip {...tip} formatter={(v: number) => `${v} رحلة`} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="dv-donut-t"><b className="num">{total}</b><span>رحلة</span></div>
      </div>
      {total === 0 ? <Quiet>لم تُنشأ رحلات في الفترة.</Quiet> :
        <ul className="legend dv-legend">{data.map(x => (
          <li key={x.status}><Link to={link(x.status)} data-value={x.value}>
            <i style={{ background: STATUS_COLOR[x.status] ?? 'var(--dv-a)' }} /><span className="t">{x.label}</span>
            <b className="num">{x.value}</b><small className="num">{Math.round(x.value / total * 100)}%</small></Link></li>))}
        </ul>}
    </div>
  )
}
