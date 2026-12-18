// Insight band («الملخص») above the main lists: a row of compact KPI tiles + 2–3 small chart cards (donut, ranked bars, daily trend),
// in the dashboard's visual language (ds/insights.css). One hue per chart, semantic colours only for status; clicking a tile, a segment,
// a bar or a day applies the list's own filter. Collapsible, remembered per page. See ds/README.md «شريط الملخص».
import { useState, type ReactNode } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronDown, ChevronUp, type LucideIcon } from 'lucide-react'
import './insights.css'

const int = (v?: number | null) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
/** Compact number for chart labels: 12,500 → 12.5K, 1,250,000 → 1.25M (shared with the dashboard). */
export const compact = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e6) return `${+(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`
  if (a >= 1e4) return `${+(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`
  return int(v)
}
/** Recharts tooltip styled like the board cards (shared with the dashboard; colours from tokens). */
export const chartTip = {
  contentStyle: { background: 'var(--dv-tip-bg, var(--surface))', border: '1px solid var(--dv-line, var(--line))', borderRadius: 10, color: 'var(--ink)', fontSize: 12, boxShadow: 'var(--shadow-lg)', direction: 'rtl' as const, textAlign: 'right' as const },
  labelStyle: { color: 'var(--ink)', fontWeight: 700, marginBottom: 2 }, itemStyle: { color: 'var(--ink-2)', padding: 0 },
}

export type InsightTone = '' | 'ok' | 'warn' | 'crit'
export interface KpiTile {
  key: string; label: string; value: number | string | null | undefined; unit?: string; sub?: ReactNode; tone?: InsightTone; icon?: LucideIcon
  /** applies the list's filter that shows exactly these records */
  onClick?: () => void; active?: boolean; title?: string
}
/** Compact KPI tiles: label, big number, one short sub line; a tone edge for problems; clickable when the list has the matching filter. */
export function KpiRow({ items, loading }: { items: KpiTile[]; loading?: boolean }) {
  return (
    <div className="ins-kpis" style={{ ['--ins-n' as string]: items.length }}>
      {items.map(k => {
        const tone = k.tone && Number(k.value) > 0 ? k.tone : ''
        const body = <>
          <span className="ins-kpi-l">{k.icon && <k.icon size={15} aria-hidden />}<span>{k.label}</span></span>
          <span className="ins-kpi-v">{loading ? <i className="ins-shim" aria-hidden /> : <><b className="num">{typeof k.value === 'number' ? int(k.value) : k.value ?? '—'}</b>{k.unit && <small>{k.unit}</small>}</>}</span>
          <span className="ins-kpi-s">{loading ? '\u00a0' : k.sub ?? '\u00a0'}</span>
        </>
        const cls = `ins-kpi${tone ? ' is-' + tone : ''}${k.active ? ' on' : ''}${k.onClick ? ' click' : ''}`
        return k.onClick
          ? <button key={k.key} type="button" className={cls} onClick={k.onClick} aria-pressed={!!k.active} title={k.title ?? 'اضغط لتصفية القائمة'} data-kpi={k.key}>{body}</button>
          : <div key={k.key} className={cls} title={k.title} data-kpi={k.key}>{body}</div>
      })}
    </div>
  )
}

/** One question, one chart: a rounded card with a short title and an optional note at the end of its header. */
export function InsightCard({ title, meta, children, className = '' }: { title: ReactNode; meta?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ins-card ${className}`.trim()} aria-label={typeof title === 'string' ? title : undefined}>
      <header className="ins-card-h"><h2>{title}</h2>{meta && <span className="ins-card-m">{meta}</span>}</header>
      <div className="ins-card-b">{children}</div>
    </section>
  )
}

export function Quiet({ children }: { children: ReactNode }) { return <div className="ins-quiet">{children}</div> }

/** Slice colours: status tones (semantic) or steps of the one brand hue for states that are not good/bad. */
export type SliceColor = 'ok' | 'warn' | 'crit' | 'info' | 'muted' | 'b1' | 'b2' | 'b3' | 'b4'
const SLICE: Record<SliceColor, string> = {
  ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)', info: 'var(--ins-b2)', muted: 'var(--ins-muted)',
  b1: 'var(--ins-b1)', b2: 'var(--ins-b2)', b3: 'var(--ins-b3)', b4: 'var(--ins-b4)',
}
export interface Slice { key: string; label: string; value: number; color: SliceColor }
/** Donut with the total in its centre and a legend of counts and shares; a segment or a legend row applies its filter. */
export function Donut({ data, unit, onPick, sel, empty = 'لا سجلات في هذه التصفية.' }: { data: Slice[]; unit: string; onPick?: (key: string) => void; sel?: string; empty?: string }) {
  const shown = data.filter(d => d.value > 0)
  const total = shown.reduce((a, b) => a + b.value, 0)
  if (total === 0) return <Quiet>{empty}</Quiet>
  return (
    <div className="ins-donut">
      <div className="ins-donut-c">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="label" innerRadius="68%" outerRadius="96%" stroke="var(--ins-card-solid)" strokeWidth={2}
              startAngle={90} endAngle={-270} isAnimationActive={false} cursor={onPick ? 'pointer' : 'default'} onClick={(p: { key?: string }) => p.key && onPick?.(p.key)}>
              {shown.map(x => <Cell key={x.key} fill={SLICE[x.color]} opacity={sel && sel !== x.key ? 0.35 : 1} />)}
            </Pie>
            <Tooltip {...chartTip} formatter={(v: number) => `${int(v)} ${unit} (${Math.round(v / total * 100)}%)`} />
          </PieChart>
        </ResponsiveContainer>
        <div className="ins-donut-t"><b className="num">{compact(total)}</b><span>{unit}</span></div>
      </div>
      <ul className="ins-legend">
        {shown.map(x => {
          const inner = <><i style={{ background: SLICE[x.color] }} /><span className="t">{x.label}</span><b className="num">{int(x.value)}</b><small className="num">{Math.round(x.value / total * 100)}%</small></>
          return <li key={x.key}>{onPick
            ? <button type="button" className={sel === x.key ? 'on' : undefined} aria-pressed={sel === x.key} onClick={() => onPick(x.key)}>{inner}</button>
            : <span className="ins-legend-r">{inner}</span>}</li>
        })}
      </ul>
    </div>
  )
}

export interface RankPoint { key: string; label: string; value: number; title?: string }
/** Ranked horizontal bars, the value printed at the bar end; one hue, the top (or selected / problem) item in full strength. */
export function RankBars({ points, onPick, sel, tone = '', max = 5, empty, fmtValue = compact, unit = '' }: {
  points: RankPoint[]; onPick?: (key: string) => void; sel?: string; tone?: InsightTone; max?: number; empty: string; fmtValue?: (v: number) => string; unit?: string
}) {
  const rows = points.filter(p => p.value > 0).slice(0, max)
  if (rows.length === 0) return <Quiet>{empty}</Quiet>
  const top = Math.max(1, ...rows.map(p => p.value))
  return (
    <ul className={`ins-rank${tone ? ' t-' + tone : ''}`}>
      {rows.map((p, i) => {
        const hi = sel ? p.key === sel : i === 0
        const inner = <>
          <span className="ins-rank-n" title={p.label}>{p.label || '—'}</span>
          <span className="ins-rank-t"><span className="ins-rank-b" style={{ width: `${Math.max(3, (p.value / top) * 100)}%` }} /><b className="num">{fmtValue(p.value)}</b></span>
        </>
        const cls = `ins-rank-r${hi ? ' top' : ''}`
        const title = p.title ?? `${p.label}: ${int(p.value)}${unit ? ' ' + unit : ''}`
        return <li key={p.key}>{onPick
          ? <button type="button" className={cls} onClick={() => onPick(p.key)} aria-pressed={sel === p.key} title={title}>{inner}</button>
          : <span className={cls} title={title}>{inner}</span>}</li>
      })}
    </ul>
  )
}

export interface DayPoint { key: string; value: number; value2?: number }
const dayLabel = (k: string) => String(Number(k.slice(8, 10)))
/** Daily trend: columns with the value printed on them (counts), or an area (+ an optional dashed second line, e.g. loaded vs delivered).
 * Time flows from the right (RTL). Clicking a day applies that day as the list's period. */
export function DayChart({ points, kind = 'column', unit, names, onPick, sel, empty = 'لا نشاط في هذه الأيام.', xLabel = dayLabel, tipLabel = (k: string) => k }: {
  points: DayPoint[]; kind?: 'column' | 'area'; unit: string; names?: [string, string?]; onPick?: (day: string) => void; sel?: string; empty?: string
  xLabel?: (key: string) => string; tipLabel?: (key: string) => string
}) {
  const any = points.some(p => p.value || p.value2)
  const click = (e: { activeLabel?: string } | null) => { if (any && e?.activeLabel && onPick) onPick(e.activeLabel) }
  const fmtTip = (v: number, n: string) => [`${int(v)} ${unit}`, n === 'value2' ? names?.[1] ?? '' : names?.[0] ?? '']
  const axis = <XAxis dataKey="key" reversed tickFormatter={xLabel} tick={{ fill: 'var(--ink-3)', fontSize: 11 }} tickLine={false} axisLine={{ stroke: 'var(--ins-line)' }} interval="preserveStartEnd" minTickGap={10} />
  const yaxis = <YAxis hide={!any} orientation="right" tickFormatter={compact} tick={{ fill: 'var(--ink-3)', fontSize: 11 }} tickLine={false} axisLine={false} width={38} tickCount={4} allowDecimals={false} />
  const grid = <CartesianGrid stroke="var(--ins-grid)" vertical={false} />
  const tip = <Tooltip {...chartTip} cursor={kind === 'column' ? { fill: 'var(--ins-track)' } : { stroke: 'var(--ins-line)' }} labelFormatter={tipLabel} formatter={fmtTip} />
  const labels = points.length <= 16
  return (
    <div className="ins-trend">
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'column' ? (
          <BarChart data={points} margin={{ top: 16, right: 0, bottom: 0, left: 2 }} onClick={click} style={{ cursor: any && onPick ? 'pointer' : 'default' }} barCategoryGap="22%">
            {grid}{axis}{yaxis}{tip}
            <Bar dataKey="value" radius={[4, 4, 1, 1]} isAnimationActive={false} maxBarSize={26}>
              {points.map(p => <Cell key={p.key} fill={sel ? (p.key === sel ? 'var(--ins-bar)' : 'var(--ins-bar-mute)') : 'var(--ins-bar)'} />)}
              {labels && <LabelList dataKey="value" position="top" formatter={(v: number) => (v ? compact(v) : '')} style={{ fill: 'var(--ink-2)', fontSize: 10.5, fontWeight: 700 }} />}
            </Bar>
          </BarChart>
        ) : (
          <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 2 }} onClick={click} style={{ cursor: any && onPick ? 'pointer' : 'default' }}>
            <defs><linearGradient id="ins-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--ins-bar)" stopOpacity={0.32} /><stop offset="100%" stopColor="var(--ins-bar)" stopOpacity={0.02} /></linearGradient></defs>
            {grid}{axis}{yaxis}{tip}
            <Area dataKey="value" type="monotone" stroke="var(--ins-bar)" strokeWidth={2} fill="url(#ins-area)" isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--ins-card-solid)' }} />
            {points.some(p => p.value2 != null) && <Area dataKey="value2" type="monotone" stroke="var(--ins-b2nd)" strokeWidth={2} strokeDasharray="5 3" fill="none" isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--ins-card-solid)' }} />}
          </AreaChart>
        )}
      </ResponsiveContainer>
      {!any && <div className="ins-trend-empty">{empty}</div>}
    </div>
  )
}
/** Legend chips for a two-series trend (identity never by colour alone: the second series is dashed). */
export function TrendKey({ a, b }: { a: string; b?: string }) {
  return <span className="ins-key"><span><i />{a}</span>{b && <span><i className="b" />{b}</span>}</span>
}

const STORE = 'fuelup:band:'
function readOpen(id: string) { try { return localStorage.getItem(STORE + id) !== 'hidden' } catch { return true } }
/**
 * The band: KPI row + a row of 2–3 insight cards. `scope` says what the numbers cover (the list's filter / period); `id` keys the
 * collapsed state per page (localStorage, private mode safe). Loading shows quiet placeholders, an error one line — never the page's `.err`.
 */
export function InsightBand({ id, kpis, cards, loading, error, scope, label = 'ملخص القائمة' }: {
  id: string; kpis: KpiTile[]; cards?: ReactNode; loading?: boolean; error?: unknown; scope?: ReactNode; label?: string
}) {
  const [open, setOpen] = useState(() => readOpen(id))
  const toggle = () => { const v = !open; setOpen(v); try { if (v) localStorage.removeItem(STORE + id); else localStorage.setItem(STORE + id, 'hidden') } catch { /* private mode */ } }
  return (
    <section className={`ins-band${open ? '' : ' closed'}`} aria-label={label} data-band={id}>
      <div className="ins-band-h">
        <span className="ins-band-t">{label}{scope && <span className="ins-scope">{scope}</span>}</span>
        <button type="button" className="ins-toggle" onClick={toggle} aria-expanded={open}>
          {open ? <><ChevronUp size={14} aria-hidden />إخفاء الملخص</> : <><ChevronDown size={14} aria-hidden />إظهار الملخص</>}</button>
      </div>
      {open && (error ? <div className="ins-error" role="status">تعذّر تحميل الملخص: {(error as Error).message}</div> : <>
        <KpiRow items={kpis} loading={loading} />
        {cards && <div className="ins-cards">{loading ? <><div className="ins-card ins-ghost" /><div className="ins-card ins-ghost" /><div className="ins-card ins-ghost" /></> : cards}</div>}
      </>)}
    </section>
  )
}

const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`
/** Arabic count of days: يوم واحد، يومان، 3 أيام، 14 يومًا. */
export const daysWord = (n: number) => n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n <= 10 ? `${n} أيام` : `${n} يومًا`
/** «5/12 — 18/12» label of a day window (day/month, KSA days). */
export function daysText(w?: { from: string; to: string } | null) {
  if (!w) return ''
  return w.from === w.to ? dm(w.from) : `${dm(w.from)} — ${dm(w.to)}`
}
