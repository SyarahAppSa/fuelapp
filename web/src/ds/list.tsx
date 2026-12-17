// List pattern (one block per list page): ListCard = status tabs with counts + one slim toolbar + the table + a pager,
// and compact single-line cells (DateCell, PersonCell, QtyFlow, PhotoProgress, ReasonLine). See ds/README.md «القوائم».
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, SlidersHorizontal, X, type LucideIcon } from 'lucide-react'
import type { Tone } from './status'

type DataAttrs = { [k: `data-${string}`]: string | number | boolean | undefined }

/** Value after `ms` of no change (filter-as-you-type). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

/** Closes on outside click and Escape. */
export function usePopover<T extends HTMLElement = HTMLDivElement>() {
  const [open, setOpen] = useState(false)
  const ref = useRef<T>(null)
  useEffect(() => {
    if (!open) return
    const click = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('mousedown', click); addEventListener('keydown', key)
    return () => { removeEventListener('mousedown', click); removeEventListener('keydown', key) }
  }, [open])
  return { open, setOpen, ref }
}

export interface StatusTab { key: string; label: ReactNode; count?: ReactNode; tone?: Tone; className?: string; attrs?: DataAttrs; title?: string }
/** Status segments with counts that filter the list («الكل 25 · يحتاج مراجعة 18 …»). A tone colours the count (crit/warn) when not zero. */
export function StatusTabs({ items, value, onChange, label }: { items: StatusTab[]; value: string; onChange: (key: string) => void; label: string }) {
  return (
    <div className="ds-stabs" role="group" aria-label={label}>
      {items.map(t => (
        <button key={t.key} type="button" aria-pressed={value === t.key} title={t.title} className={[value === t.key ? 'on' : '', t.className ?? ''].join(' ').trim() || undefined}
          onClick={() => onChange(t.key)} {...t.attrs}>
          <span className="ds-stabs-l">{t.label}</span>
          {t.count != null && <span className={`ds-stabs-n num${t.tone ? ' t-' + t.tone : ''}`}>{t.count}</span>}
        </button>))}
    </div>
  )
}

/** The slim row above a table: search, dates, a couple of selects, the «تصفية» popover; `end` holds quiet actions (export). A <form> so Enter applies at once. */
export function Toolbar({ children, end, onSubmit, className = '' }: { children: ReactNode; end?: ReactNode; onSubmit?: () => void; className?: string }) {
  return (
    <form className={`ds-toolbar ${className}`.trim()} role="search" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit?.() }}>
      <div className="ds-toolbar-f">{children}</div>
      {end && <div className="ds-toolbar-e">{end}</div>}
    </form>
  )
}

/** «تصفية» button with the number of active extra filters, opening a small panel of fields. */
export function FilterPopover({ count = 0, children, onClear, label = 'تصفية' }: { count?: number; children: ReactNode; onClear?: () => void; label?: string }) {
  const { open, setOpen, ref } = usePopover()
  return (
    <div className="ds-fpop" ref={ref}>
      <button type="button" className={`btn${count ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <SlidersHorizontal size={15} aria-hidden />{label}{count > 0 && <span className="ds-count brand num">{count}</span>}
      </button>
      {open && <div className="pop ds-fpop-p" role="dialog" aria-label={label}>
        <div className="ds-fpop-b">{children}</div>
        <div className="ds-fpop-f">{onClear && <button type="button" className="btn sm quiet" onClick={() => { onClear(); setOpen(false) }}><X size={14} aria-hidden />مسح</button>}
          <button type="button" className="btn sm pri" onClick={() => setOpen(false)}>تم</button></div>
      </div>}
    </div>
  )
}

/** A compact date filter (two native date inputs in one pill). */
export function DateFilter({ from, to, onChange, names = ['from', 'to'] }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void; names?: [string, string] }) {
  return (
    <div className="ds-dfilter" role="group" aria-label="الفترة">
      <label><span className="sr">من تاريخ</span><input name={names[0]} type="date" value={from} max={to || undefined} onChange={e => onChange({ from: e.target.value, to })} /></label>
      <span className="sep" aria-hidden>←</span>
      <label><span className="sr">إلى تاريخ</span><input name={names[1]} type="date" value={to} min={from || undefined} onChange={e => onChange({ from, to: e.target.value })} /></label>
    </div>
  )
}

/** The list block: tabs on top, toolbar, then the table and the pager — one card instead of three stacked blocks. */
export function ListCard({ tabs, toolbar, children, footer, className = '', ...data }: { tabs?: ReactNode; toolbar?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string } & DataAttrs) {
  return (
    <section className={`ds-card ds-list ${className}`.trim()} {...data}>
      {(tabs || toolbar) && <div className="ds-list-h">{tabs}{toolbar}</div>}
      {children}
      {footer && <div className="ds-list-f">{footer}</div>}
    </section>
  )
}

/** «1–20 من 94» + previous / next. */
export function Pager({ page, size, total, onPage, unit = '' }: { page: number; size: number; total: number; onPage: (p: number) => void; unit?: string }) {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, size)))
  const a = total === 0 ? 0 : (page - 1) * size + 1, b = Math.min(total, page * size)
  return (
    <div className="ds-pager">
      <span className="sub"><span className="num">{a}–{b}</span> من <b className="num">{total.toLocaleString('en-US')}</b>{unit && ` ${unit}`}</span>
      {pages > 1 && <span className="row" style={{ gap: 4 }}>
        <button type="button" className="btn sm quiet icon" aria-label="الصفحة السابقة" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronRight size={16} aria-hidden /></button>
        <span className="num sub">{page} / {pages}</span>
        <button type="button" className="btn sm quiet icon" aria-label="الصفحة التالية" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronLeft size={16} aria-hidden /></button>
      </span>}
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')
/** Saudi-time parts of an ISO time. */
export function ksaParts(iso?: string | null) {
  if (!iso) return null
  const d = new Date(new Date(iso).getTime() + 3 * 3600_000)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() }
}
/** «17/12 · 05:03» (the year only when not this year); full date and time in the tooltip. */
export function shortDate(iso?: string | null, time = true) {
  const p = ksaParts(iso); if (!p) return '—'
  const now = ksaParts(new Date().toISOString())!
  const day = `${pad(p.d)}/${pad(p.m)}${p.y !== now.y ? '/' + String(p.y).slice(2) : ''}`
  return time ? `${day} · ${pad(p.h)}:${pad(p.min)}` : day
}
export const fullDate = (iso?: string | null) => { const p = ksaParts(iso); return p ? `${pad(p.d)}/${pad(p.m)}/${p.y} ${pad(p.h)}:${pad(p.min)} (توقيت السعودية)` : '' }
export function DateCell({ iso, time = true }: { iso?: string | null; time?: boolean }) {
  return <span className="ds-date num" title={fullDate(iso)}>{shortDate(iso, time)}</span>
}

/** Primary text + one muted line, both single-line with ellipsis. */
export function CellText({ main, sub, mainNum, subNum, strong }: { main: ReactNode; sub?: ReactNode; mainNum?: boolean; subNum?: boolean; strong?: boolean }) {
  const t = (x: ReactNode) => typeof x === 'string' ? x : undefined
  return <span className="ds-cell">
    <span className={`ds-cell-m${mainNum ? ' num' : ''}${strong ? ' b' : ''}`} title={t(main)}>{main}</span>
    {sub != null && sub !== '' && <span className={`ds-cell-s${subNum ? ' num' : ''}`} title={t(sub)}>{sub}</span>}
  </span>
}
export const PersonCell = ({ name, sub }: { name?: ReactNode; sub?: ReactNode }) => <CellText main={name ?? '—'} sub={sub} subNum />

/** loaded → delivered (+ the difference as a chip, red only when outside the tolerance). Each value carries data-q. */
export function QtyFlow({ loaded, delivered, diff, flagged, fmt, unit }: { loaded?: number | null; delivered?: number | null; diff?: number | null; flagged?: boolean; fmt: (n?: number | null) => string; unit?: string }) {
  const sgn = (n?: number | null) => n == null ? '—' : (n > 0 ? '+' : '') + fmt(n)
  if (loaded == null && delivered == null) return <span className="ds-qty none"><span className="sub" data-q="loaded">—</span></span>
  return <span className="ds-qty">
    <span className="num" data-q="loaded" title="المحمّل">{fmt(loaded)}</span>
    <span className="ds-qty-a" aria-hidden>←</span>
    <span className="num b" data-q="delivered" title="المسلّم">{fmt(delivered)}</span>
    {diff != null && <span className={`ds-qty-d num${flagged ? ' bad' : diff === 0 ? ' zero' : ''}`} data-q="diff" title={flagged ? 'الفرق يتجاوز المسموح' : 'الفرق ضمن المسموح'}>{sgn(diff)}</span>}
    {unit && <span className="sub">{unit}</span>}
  </span>
}

/** N segments: filled = present, hollow = missing (amber when required). «3/4» beside. */
export function PhotoProgress({ slots, label = 'الصور' }: { slots: { key: string; label: string; done: boolean; required?: boolean }[]; label?: string }) {
  const done = slots.filter(s => s.done).length
  const all = done === slots.length
  return <span className={`ds-pprog${all ? ' all' : ''}`} role="img" aria-label={`${label}: ${done} من ${slots.length} — ${slots.map(s => `${s.label} ${s.done ? 'موجودة' : 'ناقصة'}`).join('، ')}`} data-photos={done}>
    <span className="ds-pprog-s">{slots.map(s => <i key={s.key} className={s.done ? 'on' : s.required !== false ? 'miss' : ''} title={`${s.label}: ${s.done ? 'وصلت' : 'لم تصل'}`} />)}</span>
    <span className="num">{done}/{slots.length}</span>
  </span>
}

/** One short muted line under a status (the first reason; the rest in the tooltip and a «+n»). */
export function ReasonLine({ reasons, tone = 'muted' }: { reasons: (string | null | undefined)[]; tone?: 'muted' | 'crit' | 'warn' }) {
  const list = reasons.filter(Boolean) as string[]
  if (list.length === 0) return null
  return <span className={`ds-reason t-${tone}`} title={list.join('\n')}><span className="ds-reason-t">{list[0]}</span>{list.length > 1 && <span className="ds-reason-n num">+{list.length - 1}</span>}</span>
}

/** Status chip + reason line, stacked tight. */
export function StatusCell({ chip, reasons, tone }: { chip: ReactNode; reasons?: (string | null | undefined)[]; tone?: 'muted' | 'crit' | 'warn' }) {
  return <span className="ds-stcell">{chip}{reasons && <ReasonLine reasons={reasons} tone={tone} />}</span>
}

/** Icon + text, used in compact meta rows. */
export function Meta({ icon: Icon, children, title, tone }: { icon: LucideIcon; children: ReactNode; title?: string; tone?: 'warn' | 'crit' | 'ok' }) {
  return <span className={`ds-meta${tone ? ' t-' + tone : ''}`} title={title}><Icon size={13} aria-hidden />{children}</span>
}
