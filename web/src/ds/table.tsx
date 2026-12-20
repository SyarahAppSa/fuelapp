// DataTable: sticky header, hairline rows, numeric columns aligned, row click, loading / error / empty states,
// and stacked cards on phones (≤640px, each cell labelled by its column header).
import type { ReactNode } from 'react'
import { TriangleExclamationPoint } from 'lucide-react'
import { EmptyState, Skeleton } from './core'
import type { XCol } from './export'

export interface Column<T> {
  key: string; header: ReactNode; render: (row: T, index: number) => ReactNode
  /** numeric: tabular digits, aligned to the end */
  num?: boolean; title?: string; width?: number | string; wrap?: boolean
  /** phone layout: 'lead' = card title (no label), 'hide' = hidden on phones, 'full' = own line at the bottom of the card (ListCard) */
  sm?: 'lead' | 'hide' | 'full'; className?: (row: T) => string | undefined
  /** label on phones when the header is not plain text */
  smLabel?: string
  /** «تنزيل Excel»: the value(s) of this column in the endpoint's answer (see ds/export.tsx); several for a cell with a sub-line */
  x?: XCol | XCol[] | false
}
export function DataTable<T>({ columns, rows, rowKey, onRowClick, rowClass, rowAttrs, loading, error, empty, stack = true, caption, footer, className = '' }: {
  columns: Column<T>[]; rows: T[] | undefined; rowKey: (row: T, i: number) => string; onRowClick?: (row: T) => void; rowClass?: (row: T) => string | undefined
  /** extra attributes on each <tr> (e.g. data-id for tests and deep links) */
  rowAttrs?: (row: T) => Record<`data-${string}`, string | undefined>
  loading?: boolean; error?: unknown; empty?: ReactNode; stack?: boolean; caption?: string; footer?: ReactNode; className?: string
}) {
  const label = (c: Column<T>) => c.smLabel ?? (typeof c.header === 'string' ? c.header : '')
  return (
    <div className="tblw">
      <table className={`ds-table${stack ? ' stack' : ''} ${className}`.trim()}>
        {caption && <caption className="sr">{caption}</caption>}
        <thead><tr>{columns.map(c => <th key={c.key} className={c.num ? 'n' : undefined} title={c.title} style={c.width ? { width: c.width } : undefined}>{c.header}</th>)}</tr></thead>
        <tbody>
          {rows?.map((r, i) => (
            <tr key={rowKey(r, i)} className={[onRowClick ? 'click' : '', rowClass?.(r) ?? ''].join(' ').trim() || undefined}
              onClick={onRowClick ? () => onRowClick(r) : undefined} {...rowAttrs?.(r)}>
              {columns.map(c => <td key={c.key} data-label={label(c)}
                className={[c.num ? 'num' : '', c.wrap ? 'wrap' : '', c.sm === 'lead' ? 'lead' : c.sm === 'hide' ? 'hide-sm' : c.sm === 'full' ? 'full' : '', c.className?.(r) ?? ''].filter(Boolean).join(' ') || undefined}>{c.render(r, i)}</td>)}
            </tr>))}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
      {loading && !rows && <div style={{ padding: 16 }}><Skeleton lines={4} h={16} gap={12} /></div>}
      {!!error && <div className="ds-table-state err" role="alert"><TriangleExclamationPoint size={16} aria-hidden /> {(error as Error).message ?? String(error)}</div>}
      {rows && rows.length === 0 && !error && (typeof empty === 'string' || !empty ? <EmptyState title={(empty as string) ?? 'لا توجد بيانات.'} /> : empty)}
    </div>
  )
}
