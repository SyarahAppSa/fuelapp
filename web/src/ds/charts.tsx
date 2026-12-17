// Recharts with the design tokens: series colours, axis/grid/tooltip props, and ChartCard (title + scope chip + drill links).
import type { ReactNode } from 'react'
import { ScopeChip, type Scope } from './core'

/** Categorical series colours, in order (CSS variables, so they follow the theme). */
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)']
export const axisTick = { fill: 'var(--ink-3)', fontSize: 11 }
export const gridProps = { stroke: 'var(--line)', vertical: false } as const
export const tooltipProps = {
  contentStyle: { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, color: 'var(--ink)', fontSize: 12 },
  labelStyle: { color: 'var(--ink)', fontWeight: 600 }, itemStyle: { color: 'var(--ink-2)' }, cursor: { fill: 'var(--surface-2)' },
}

/** A chart card. Pass data-card / data-scope for drill-down tests; `scope` prints the scope chip (or `scopeLabel` for others). */
export function ChartCard({ title, scope, scopeLabel, sub, actions, children, className = '', ...data }: {
  title: ReactNode; scope?: Scope | 'other'; scopeLabel?: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string
} & { [k: `data-${string}`]: string | undefined }) {
  return (
    <section className={`ds-card ds-chart ${className}`.trim()} {...data}>
      <div className="ds-chart-h"><div><h2>{title}{scope && <ScopeChip scope={scope} label={scopeLabel} />}</h2>{sub && <div className="sub">{sub}</div>}</div>{actions}</div>
      {children}
    </section>
  )
}
