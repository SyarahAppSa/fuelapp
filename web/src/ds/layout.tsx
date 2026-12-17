// Page structure: PageHeader, Card/Section, StatTile + StatStrip, Tabs, KeyValue.
import type { HTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, type LucideIcon } from 'lucide-react'
import { Hint, ScopeChip, type Scope } from './core'

type DataAttrs = { [k: `data-${string}`]: string | number | boolean | undefined }

export interface Crumb { label: string; to?: string }
/** The top of every page: breadcrumbs, title (the page's only <h1>), subtitle, status chips beside the title, scope chip, actions. */
export function PageHeader({ title, subtitle, crumbs, actions, scope, icon: Icon, chips, className = '' }: {
  title: ReactNode; subtitle?: ReactNode; crumbs?: Crumb[]; actions?: ReactNode; scope?: Scope; icon?: LucideIcon; chips?: ReactNode; className?: string
}) {
  return (
    <header className={`ds-ph ${className}`.trim()}>
      <div className="ds-ph-main">
        {crumbs && crumbs.length > 0 && (
          <div className="ds-crumbs" role="navigation" aria-label="مسار الصفحة">
            {crumbs.map((c, i) => <span key={i} className="row" style={{ gap: 4 }}>{c.to ? <Link to={c.to}>{c.label}</Link> : <span>{c.label}</span>}<ChevronLeft size={14} aria-hidden /></span>)}
          </div>)}
        <div className="ds-ph-title">
          {Icon && <span className="ds-ph-ic"><Icon size={22} aria-hidden /></span>}
          <h1>{title}</h1>{scope && <ScopeChip scope={scope} />}{chips}
        </div>
        {subtitle && <div className="ds-ph-sub">{subtitle}</div>}
      </div>
      {actions && <div className="ds-ph-actions">{actions}</div>}
    </header>
  )
}

/** A white rounded card with an optional header (title, icon, subtitle, actions) and footer. `flush` removes body padding (tables, lists). */
export function Card({ title, icon: Icon, sub, actions, footer, children, flush, className = '', as = 'section', headingLevel = 2, ...rest }: {
  title?: ReactNode; icon?: LucideIcon; sub?: ReactNode; actions?: ReactNode; footer?: ReactNode; children?: ReactNode; flush?: boolean; className?: string; as?: 'section' | 'div' | 'article'; headingLevel?: 2 | 3
} & DataAttrs & Pick<HTMLAttributes<HTMLElement>, 'id' | 'aria-labelledby' | 'aria-label' | 'style'>) {
  const Tag = as
  const H = headingLevel === 3 ? 'h3' : 'h2'
  return (
    <Tag className={`ds-card ${className}`.trim()} {...rest}>
      {(title || actions) && (
        <div className="ds-card-h">
          <div className="ds-card-t">{Icon && <Icon size={18} aria-hidden />}{title && <H>{title}</H>}</div>
          {actions && <div className="row" style={{ gap: 8 }}>{actions}</div>}
          {sub && <div className="ds-card-sub">{sub}</div>}
        </div>)}
      <div className={`ds-card-b${flush ? ' flush' : ''}`}>{children}</div>
      {footer && <div className="ds-card-f">{footer}</div>}
    </Tag>
  )
}
/** Section title between cards (h2), with an optional note. */
export function SectionTitle({ children, note, scope }: { children: ReactNode; note?: ReactNode; scope?: Scope }) {
  return <h2 className="ds-sec-t">{children}{scope && <ScopeChip scope={scope} />}{note && <span className="sub">{note}</span>}</h2>
}

export type TileTone = '' | 'ok' | 'warn' | 'crit' | 'info'
export interface StatTileProps extends DataAttrs {
  label: ReactNode; value: ReactNode; unit?: string; icon?: LucideIcon; sub?: ReactNode; delta?: { value: string; dir: 'up' | 'down' | 'flat' }
  to?: string; onClick?: () => void; tone?: TileTone; scope?: Scope; scopeLabel?: string; hint?: string; active?: boolean; compact?: boolean; title?: string; ariaLabel?: string
  /** extra classes (e.g. legacy hooks tests select on) */
  className?: string
}
/** A compact number tile: icon, label, value (+unit), subtitle/delta; a Link when `to` (drill-down), a toggle button when `onClick`.
 *  The value carries data-value; the scope chip renders as `.scope`. Pass data-* (e.g. data-card) straight through. */
export function StatTile({ label, value, unit, icon: Icon, sub, delta, to, onClick, tone = '', scope, scopeLabel, hint, active, compact, title, ariaLabel, className, ...data }: StatTileProps) {
  const cls = ['ds-tile', tone ? `tone-${tone}` : '', active ? 'on' : '', compact ? 'compact' : '', className ?? ''].filter(Boolean).join(' ')
  const body = <>
    {Icon && <span className="ds-tile-ic"><Icon size={compact ? 18 : 20} aria-hidden /></span>}
    <span className="ds-tile-tx">
      <span className="ds-tile-l">{label}{hint && <Hint text={hint} />}</span>
      <span className="ds-tile-v"><span className="num" data-value>{value}</span>{unit && <small>{unit}</small>}</span>
      {(sub || delta || scope) && <span className="ds-tile-s">{scope && <ScopeChip scope={scope} label={scopeLabel} />}{delta && <span className={`ds-delta num ${delta.dir}`}>{delta.value}</span>}{sub}</span>}
    </span>
  </>
  const common = { className: cls, title, 'aria-label': ariaLabel, ...data }
  if (to) return <Link to={to} {...common}>{body}</Link>
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={active} {...common}>{body}</button>
  return <div {...common}>{body}</div>
}
/** A wrapping row of tiles with no holes: each tile grows to fill its line (min width `min`, default 190px). */
export function StatStrip({ children, min = 190, label, className = '' }: { children: ReactNode; min?: number; label?: string; className?: string }) {
  return <div className={`ds-strip ${className}`.trim()} style={{ ['--tile-min' as string]: `${min}px` }} role={label ? 'group' : undefined} aria-label={label}>{children}</div>
}

export interface TabItem { key: string; label: ReactNode; count?: number; crit?: boolean; attrs?: DataAttrs }
/** Tabs. variant "line" (underlined, for switching lists/sections) or "seg" (pill segmented control, rendered as `.seg`). */
export function Tabs({ items, value, onChange, variant = 'line', label }: { items: TabItem[]; value: string; onChange: (key: string) => void; variant?: 'line' | 'seg'; label: string }) {
  return (
    <div className={variant === 'seg' ? 'seg' : 'ds-tabs'} role="tablist" aria-label={label}>
      {items.map(t => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={value === t.key ? 'on' : ''} onClick={() => onChange(t.key)} {...t.attrs}>
          {t.label}{t.count != null && <span className={`ds-count num${t.crit ? ' crit' : ''}`}>{t.count}</span>}
        </button>))}
    </div>
  )
}

/** Facts as label → value pairs in a responsive grid. */
export function KeyValue({ items, min }: { items: { k: ReactNode; v: ReactNode; key?: string }[]; min?: number }) {
  return <dl className="ds-kv" style={min ? { gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` } : undefined}>
    {items.map((x, i) => <div key={x.key ?? i}><dt>{x.k}</dt><dd>{x.v}</dd></div>)}
  </dl>
}
