// Small pieces shared by the admin / fleet / custody pages (master data, users, security, attendance, documents, custody):
// part-status chips, button tabs, a reason dialog (replaces window.prompt) and a client-side text filter.
// Their page styles live in ds/pages-admin.css, imported here once.
import '../ds/pages-admin.css'
import { useEffect, useState, type ReactNode } from 'react'
import { Badge, Button, Modal, type Tone } from '../ds'
import type { PartStatus } from '../custody'

export const PART_TONE: Record<PartStatus, Tone> = {
  Stock: 'neutral', Issued: 'info', Installed: 'ok', Repair: 'warn', ReturnedToSupplier: 'muted', Damaged: 'crit', Lost: 'crit', Scrapped: 'muted',
}
/** Status of a spare part (مركّبة / بالمستودع / عهدة / تحت الإصلاح …) with the server's label. */
export function PartChip({ s, label }: { s: PartStatus; label: string }) {
  return <Badge tone={PART_TONE[s] ?? 'neutral'} dot data-status={s}>{label}</Badge>
}

/** Underlined tabs rendered as plain buttons (aria-pressed): for pages whose checks find each tab as a button. */
export function BtnTabs<K extends string>({ items, value, onChange, label, className = '' }: { items: [K, ReactNode, number?][]; value: K; onChange: (k: K) => void; label: string; className?: string }) {
  return (
    <div className={`ds-tabs adm-tabs ${className}`.trim()} role="group" aria-label={label}>
      {items.map(([k, l, n]) => <button key={k} type="button" aria-pressed={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}{n != null && <span className="ds-count num">{n}</span>}</button>)}
    </div>
  )
}

/** Asks for a written reason before a refusal (replaces window.prompt). */
export function ReasonModal({ open, title, label = 'السبب', confirm = 'تأكيد', busy, onSubmit, onClose }: { open: boolean; title: string; label?: string; confirm?: string; busy?: boolean; onSubmit: (reason: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const ok = text.trim().length >= 2
  return (
    <Modal open={open} onClose={() => { setText(''); onClose() }} title={title} width={440}
      actions={<><Button variant="danger" disabled={!ok} loading={busy} onClick={() => { onSubmit(text.trim()); setText('') }}>{confirm}</Button><Button onClick={() => { setText(''); onClose() }}>إلغاء</Button></>}>
      <label className="fl"><span>{label} *</span><textarea value={text} onChange={e => setText(e.target.value)} maxLength={500} rows={3} autoFocus /></label>
    </Modal>
  )
}

/** Arabic-insensitive text match (أ/إ/آ → ا، ة → ه، ى → ي) for the quick filters above the lists. */
const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim()
export function matches(q: string, ...fields: (string | number | null | undefined)[]) {
  const k = norm(q)
  return !k || fields.some(f => f != null && norm(String(f)).includes(k))
}

/** A small count line for card headers («12 سجل»). */
export function Count({ n, unit }: { n?: number; unit: string }) {
  return <span className="sub"><b className="num">{n ?? 0}</b> {unit}</span>
}

/** Client-side pages for lists the server returns whole (users, documents, attendance…). `key` resets to page 1 when the filters change. */
export function usePaged<T>(rows: T[] | undefined, size = 20, key = '') {
  const [page, setPage] = useState(1)
  useEffect(() => { setPage(1) }, [key])
  const total = rows?.length ?? 0
  const max = Math.max(1, Math.ceil(total / size))
  const p = Math.min(page, max)
  return { page: p, setPage, size, total, rows: rows?.slice((p - 1) * size, p * size) }
}

/** «12 يومًا» / «يوم واحد» … for the short reason lines. */
export const daysText = (n: number) => n === 0 ? 'اليوم' : n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يومًا`
