// Operations visuals shared by «تشغيل المواقع»، «مركز معالجة التعثر» and «لوحة التوزيع»: tank level bars and gauges, a time axis
// (now → under safety → arrival → empty), comparable choice cards, and a selectable record row. Styles in pages-ops.css («ops2»).
import type { ReactNode } from 'react'
import { Check, type LucideIcon } from 'lucide-react'

const ymd = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(iso))
/** Short Saudi time: «22:00» today, «الجمعة 09:54» within the week, «19/12 18:14» later. */
export function clockText(iso?: string | null) {
  if (!iso) return '—'
  const d = new Date(iso)
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
  if (ymd(iso) === ymd(new Date().toISOString())) return t
  if (Math.abs(d.getTime() - Date.now()) < 6 * 86400_000) return `${new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', weekday: 'long' }).format(d)} ${t}`
  const [, m, dd] = ymd(iso).split('-')
  return `${dd}/${m} ${t}`
}

const pct = (v: number | null | undefined, cap: number) => (cap > 0 && v != null ? Math.max(0, Math.min(100, (v / cap) * 100)) : 0)

/** A thin horizontal level: the fill, the safety level as a tick; red when at or under safety. */
export function LevelBar({ value, capacity, safety, label, showPct = true }: { value: number; capacity: number; safety?: number | null; label?: string; showPct?: boolean }) {
  const p = pct(value, capacity), s = safety != null ? pct(safety, capacity) : null
  const low = safety != null && value <= safety
  const warn = !low && safety != null && value <= safety * 1.25
  return (
    <span className={`ds-level${low ? ' low' : warn ? ' warn' : ''}`} role="img" aria-label={label ?? `${Math.round(p)}% من السعة`}>
      <span className="ds-level-b"><i style={{ width: `${p}%` }} />{s != null && <b style={{ insetInlineStart: `${s}%` }} title="حد الأمان" />}</span>
      {showPct && <span className="ds-level-p num">{Math.round(p)}%</span>}
    </span>
  )
}

/** A vertical tank: liquid up to the balance, a dashed safety line, the sensor reading as a side tick. */
export function TankGauge({ balance, capacity, safety, sensor, label, size = 'md' }: { balance: number; capacity: number; safety: number; sensor?: number | null; label: string; size?: 'sm' | 'md' }) {
  const p = pct(balance, capacity), s = pct(safety, capacity), r = sensor != null ? pct(sensor, capacity) : null
  const low = balance <= safety
  return (
    <div className={`ds-tank ${size}${low ? ' low' : ''}`} role="img" aria-label={label}>
      <div className="ds-tank-v">
        <div className="ds-tank-l" style={{ height: `${p}%` }} />
        <div className="ds-tank-s" style={{ bottom: `${s}%` }}><span>حد الأمان</span></div>
        {r != null && <div className="ds-tank-r" style={{ bottom: `${r}%` }} title="قراءة الحساس" />}
        <span className="ds-tank-p num">{Math.round(p)}%</span>
      </div>
    </div>
  )
}

export interface AxisPoint { key: string; at: number; label: ReactNode; sub?: ReactNode; tone?: 'brand' | 'crit' | 'ok' | 'warn' | 'muted'; icon?: LucideIcon; solid?: boolean }
/** Points on one time line from now; an optional red zone (e.g. under safety until the arrival) and a verdict pill under it. */
export function TimeAxis({ points, zone, verdict, tone = 'ok', now = Date.now() }: { points: AxisPoint[]; zone?: [number, number] | null; verdict?: ReactNode; tone?: 'ok' | 'warn' | 'bad'; now?: number }) {
  const ps = points.filter(p => !isNaN(p.at))
  const end = Math.max(...ps.map(p => p.at), now + 3600e3)
  const span = Math.max(1, (end - now) * 1.04)
  const pos = (x: number) => Math.max(0, Math.min(100, ((x - now) / span) * 100))
  // labels alternate above / below when two points sit close together
  const sorted = [...ps].sort((a, b) => a.at - b.at)
  const side: Record<string, 'up' | 'down'> = {}
  let lastDown = -1e9, lastUp = -1e9
  for (const p of sorted) {
    const x = pos(p.at)
    if (x - lastDown >= 24 || x - lastUp < 24 && lastUp > lastDown) { side[p.key] = 'down'; lastDown = x } else { side[p.key] = 'up'; lastUp = x }
  }
  return (
    <div className={`ds-axis t-${tone}`}>
      <div className="ds-axis-t">
        {zone && <span className="ds-axis-z" style={{ insetInlineStart: `${pos(zone[0])}%`, width: `${Math.max(0, pos(zone[1]) - pos(zone[0]))}%` }} />}
        {ps.map(p => {
          const I = p.icon
          const x = pos(p.at)
          const edge = x > 88 ? ' end' : x < 6 ? ' start' : ''
          return <span key={p.key} className={`ds-axis-p t-${p.tone ?? 'muted'}${p.solid ? ' solid' : ''} ${side[p.key]}${edge}`} style={{ insetInlineStart: `${x}%` }}>
            <i>{I && <I size={11} aria-hidden />}</i><span className="ds-axis-c"><b>{p.label}</b>{p.sub && <small className="num">{p.sub}</small>}</span>
          </span>
        })}
      </div>
      <ul className="ds-axis-lg" aria-hidden>{sorted.map(p => <li key={p.key} className={`t-${p.tone ?? 'muted'}${p.solid ? ' solid' : ''}`}><i /><b>{p.label}</b>{p.sub && <small className="num">{p.sub}</small>}</li>)}</ul>
      {verdict && <div className="ds-axis-v">{verdict}</div>}
    </div>
  )
}

/** One of several options laid side by side (same fact rows in each, so they compare); one can be marked as recommended. */
export function ChoiceCard({ icon: Icon, title, sub, facts, action, recommended, selected, disabled, note, className = '', ...data }: {
  icon: LucideIcon; title: ReactNode; sub?: ReactNode; facts: { k: ReactNode; v: ReactNode; tone?: 'ok' | 'crit' | 'warn' }[]; action?: ReactNode
  recommended?: ReactNode; selected?: boolean; disabled?: boolean; note?: ReactNode; className?: string
} & { [k: `data-${string}`]: string | undefined }) {
  return (
    <article className={`ds-choice${recommended ? ' rec' : ''}${selected ? ' on' : ''}${disabled ? ' off' : ''} ${className}`.trim()} {...data}>
      {recommended && <span className="ds-choice-rec"><Check size={12} strokeWidth={3} aria-hidden />{recommended}</span>}
      <header><span className="ds-choice-ic"><Icon size={18} aria-hidden /></span><div><h4>{title}</h4>{sub && <span className="sub">{sub}</span>}</div></header>
      <dl>{facts.map((f, i) => <div key={i}><dt>{f.k}</dt><dd className={f.tone ? 't-' + f.tone : undefined}>{f.v}</dd></div>)}</dl>
      {note && <div className="ds-choice-n">{note}</div>}
      {action && <div className="ds-choice-a">{action}</div>}
    </article>
  )
}
