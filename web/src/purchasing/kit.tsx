// Shared pieces of «المشتريات» / «المستودعات» / «الصيانة» / «مركز الخدمة»: query + action hooks, the status badge, the generic list page,
// the document page (header, facts, lines, Excel / print) and the lines editor used by requests, orders, issues, transfers and adjustments.
// Every list and record is the server's own answer; the browser filters only by status tab and search, and the Excel export repeats that filter.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, type LucideIcon } from 'lucide-react'
import { api, post } from '../api'
import {
  Alert, AsidePanel, Badge, Button, Card, DataTable, DetailLayout, DocExport, EmptyState, ExportButton, FactList, Field, ListCard, Modal, PageHeader, SearchInput,
  StatusTabs, Toolbar, useDebounced, useToast, xcols, type Column, type Tone, type XField, type XSheet,
} from '../ds'
import '../ds/pages-sitegaps.css'
import './purchasing.css'

/* ── formatting ─────────────────────────────────────────────────────────── */
export const n2 = (v?: number | null) => v == null ? '—' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export const sar = (v?: number | null) => v == null ? '—' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const day = (iso?: string | null) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—'
export const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)

const TONE: Record<string, Tone> = {
  Draft: 'neutral', Submitted: 'warn', PendingApproval: 'warn', Approved: 'ok', Rejected: 'crit', Cancelled: 'muted', Ordered: 'brand', Sent: 'info',
  Awarded: 'ok', NotAwarded: 'muted', Received: 'ok', PartiallyReceived: 'info', Closed: 'brand', Posted: 'ok', InTransit: 'info', Frozen: 'warn',
  Matched: 'ok', PriceVariance: 'crit', QtyOverInvoiced: 'crit', NotReceived: 'crit', OverReceived: 'warn',
  Open: 'neutral', Diagnosis: 'info', WaitingParts: 'warn', InProgress: 'info', QualityCheck: 'warn', Done: 'ok',
  CheckedIn: 'neutral', Estimated: 'info', AwaitingApproval: 'warn', CustomerApproved: 'ok', CustomerDeclined: 'crit', Ready: 'ok', Delivered: 'brand', Invoiced: 'brand',
  Ok: 'ok', Soon: 'warn', Due: 'crit',
}
/** A document status as a badge: the server's Arabic label, the tone by value. */
export function St({ s, label }: { s: string; label?: string | null }) {
  return <Badge tone={TONE[s] ?? 'neutral'} dot data-status={s}>{label ?? s}</Badge>
}

/* ── data ───────────────────────────────────────────────────────────────── */
/** GET with the module's shared cache key: every action invalidates ['pur'] so all lists and records refresh. */
export function useJ<T>(path: string | null, enabled = true) {
  return useQuery({ queryKey: ['pur', path], queryFn: () => api<T>(path!), enabled: enabled && !!path })
}
/** POST / PUT an action, toast the result, refresh the module. Returns the answer, or undefined after an error (shown as a toast). */
export function useAct() {
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState('')
  async function run<T = unknown>(key: string, path: string, body: unknown, ok: string, method: 'POST' | 'PUT' = 'POST'): Promise<T | undefined> {
    setBusy(key)
    try {
      const r = method === 'POST' ? await post<T>(path, body ?? {}) : await api<T>(path, { method, body: JSON.stringify(body ?? {}) })
      toast({ tone: 'ok', text: ok })
      await qc.invalidateQueries({ queryKey: ['pur'] })
      return r
    } catch (e) { toast({ tone: 'crit', text: (e as Error).message }); return undefined } finally { setBusy('') }
  }
  return { run, busy }
}

export interface Item {
  id: string; code: string; name: string; type: string; typeLabel: string; tracking: string; unit: string; units: { unit: string; factor: number; barcode?: string | null }[]
  isKit: boolean; onHand: number; avgCost?: number | null; lastCost?: number | null; isActive: boolean
}
export const useItems = () => useJ<{ rows: Item[] }>('/api/inventory/items')
export interface WhPick { id: string; name: string; code?: string | null; kind: string; frozenNo?: string | null; bins: string[] }

/* ── generic list page ──────────────────────────────────────────────────── */
export interface ListProps<T> {
  id: string; title: string; icon: LucideIcon; subtitle?: string; crumbs?: string; path: string; rowsOf?: (d: unknown) => T[]; rowsPath?: string
  columns: Column<T>[]; link?: (r: T) => string; rowKey?: (r: T) => string; statusPath?: string; tabs?: { key: string; label: string }[]
  search?: (r: T) => string; qPaths?: string[]; actions?: ReactNode; empty?: string; children?: ReactNode; stats?: (rows: T[]) => ReactNode; flag?: (r: T) => boolean
}
export function ListPage<T extends object>(p: ListProps<T>) {
  const q = useJ<unknown>(p.path)
  const nav = useNavigate()
  const [tab, setTab] = useState('')
  const [text, setText] = useState('')
  const dq = useDebounced(text, 300)
  const all = useMemo(() => q.data == null ? undefined : (p.rowsOf ? p.rowsOf(q.data) : Array.isArray(q.data) ? q.data as T[] : ((q.data as { rows?: T[] }).rows ?? [])), [q.data, p])
  const st = (r: T) => p.statusPath ? String((r as Record<string, unknown>)[p.statusPath] ?? '') : ''
  const rows = all?.filter(r => (!tab || st(r) === tab) && (!dq || (p.search?.(r) ?? JSON.stringify(r)).toLowerCase().includes(dq.toLowerCase())))
  const tabs = p.tabs && all ? [{ key: '', label: 'الكل', count: all.length }, ...p.tabs.map(t => ({ ...t, count: all.filter(r => st(r) === t.key).length })).filter(t => t.count > 0)] : null
  return (
    <div className="ds-stack" data-page={p.id}>
      <PageHeader title={p.title} icon={p.icon} subtitle={p.subtitle} crumbs={p.crumbs ? [{ label: p.crumbs }] : undefined} actions={p.actions} />
      {p.stats && all && p.stats(all)}
      {p.children}
      <ListCard className="ds-list" tabs={tabs && tabs.length > 2 ? <StatusTabs label="الحالة" items={tabs} value={tab} onChange={setTab} /> : undefined}
        toolbar={<Toolbar end={<><span className="ds-count num">{rows?.length ?? ''}</span>
          <ExportButton title={p.title} path={p.path} rows={p.rowsPath} columns={xcols(p.columns)}
            where={{ eq: tab && p.statusPath ? { [p.statusPath]: [tab] } : undefined, q: dq || undefined, qPaths: p.qPaths }} /></>}>
          <SearchInput aria-label="بحث" placeholder="بحث بالرقم أو الاسم…" value={text} onChange={e => setText(e.target.value)} />
        </Toolbar>}>
        <DataTable className="ds-table stack" columns={p.columns} rows={rows} loading={q.isLoading} error={q.error}
          rowKey={r => p.rowKey?.(r) ?? String((r as { id?: string }).id)} onRowClick={p.link ? r => nav(p.link!(r)) : undefined}
          rowClass={r => p.flag?.(r) ? 'flag' : undefined} rowAttrs={r => ({ 'data-id': String((r as { id?: string }).id ?? ''), 'data-no': String((r as { no?: string }).no ?? '') })}
          empty={<EmptyState icon={p.icon} title={p.empty ?? 'لا توجد سجلات بعد.'} />} />
      </ListCard>
    </div>
  )
}

/* ── document page ──────────────────────────────────────────────────────── */
export function DocPage({ id, title, no, status, statusLabel, path, data, fields, sheets = [], facts, actions, crumbs, children, date, pdf, icon }: {
  id: string; title: string; no: string; status: string; statusLabel?: string | null; path: string; data: object; fields: XField[]; sheets?: XSheet[]
  facts: ({ k: ReactNode; v: ReactNode } | false | null | undefined | '' | 0)[]; actions?: ReactNode; crumbs: { label: string; to?: string }[]; children: ReactNode; date?: string | null
  pdf?: string; icon?: LucideIcon
}) {
  return (
    <div className="ds-stack" data-page={id} data-doc={no}>
      <PageHeader title={`${title} ${no}`} icon={icon} crumbs={crumbs} chips={<St s={status} label={statusLabel} />}
        actions={<>{actions}<DocExport title={title} no={no} path={path} data={data as never} fields={fields} sheets={sheets} date={date} pdf={pdf} /></>} />
      <DetailLayout main={<>{children}</>} aside={<AsidePanel title="البيانات"><FactList items={facts.map(f => f || null)} /></AsidePanel>} />
    </div>
  )
}

/** A card with a plain lines table. */
export function LinesCard<T>({ title, rows, columns, empty = 'لا بنود.', actions }: { title: string; rows: T[]; columns: Column<T>[]; empty?: string; actions?: ReactNode }) {
  return <Card flush title={title} actions={actions}>
    <DataTable className="ds-table stack" columns={columns} rows={rows} rowKey={(_, i) => String(i)} empty={<EmptyState title={empty} />} />
  </Card>
}

/* ── «ملاحظة / سبب» before an approval, rejection or close ─────────────── */
export function NoteModal({ title, label = 'ملاحظة', required, onClose, onSave, busy, danger }: {
  title: string; label?: string; required?: boolean; onClose: () => void; onSave: (note: string) => void; busy?: boolean; danger?: boolean
}) {
  const [v, setV] = useState('')
  return <Modal open onClose={onClose} title={title} actions={<>
    <Button variant="quiet" onClick={onClose}>إلغاء</Button>
    <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={required && v.trim().length < 3} onClick={() => onSave(v.trim())} data-act="note-save">تأكيد</Button></>}>
    <Field label={label} required={required} hint={required ? 'ثلاثة أحرف على الأقل' : 'اختياري'}><textarea value={v} onChange={e => setV(e.target.value)} maxLength={300} rows={3} name="note" /></Field>
  </Modal>
}

/* ── lines editor ───────────────────────────────────────────────────────── */
export interface EdLine { catalogId: string; description?: string; unit?: string; qty: string; unitPrice?: string; note?: string; lotNo?: string; partIds?: string }
export const blankLine = (): EdLine => ({ catalogId: '', qty: '1' })
/** Item + unit + quantity (+ price) rows. `free` allows a description without an item (services bought once); `negative` allows −qty (adjustments). */
export function LinesEditor({ lines, setLines, items, price, free, negative, lot }: {
  lines: EdLine[]; setLines: (l: EdLine[]) => void; items: Item[]; price?: boolean; free?: boolean; negative?: boolean; lot?: boolean
}) {
  const set = (i: number, patch: Partial<EdLine>) => setLines(lines.map((l, j) => j === i ? { ...l, ...patch } : l))
  return <div className="pu-lines" data-lines={lines.length}>
    {lines.map((l, i) => {
      const it = items.find(x => x.id === l.catalogId)
      return <div className="pu-line" key={i} data-line={i + 1}>
        <Field label={`البند ${i + 1}`}><select name={`item-${i}`} value={l.catalogId} onChange={e => { const x = items.find(y => y.id === e.target.value); set(i, { catalogId: e.target.value, unit: x?.unit, unitPrice: l.unitPrice || (x?.lastCost ?? x?.avgCost ?? '') + '' }) }} required={!free}>
          <option value="">{free ? 'بند وصفي (بدون صنف)' : 'اختر الصنف'}</option>
          {items.filter(x => x.isActive).map(x => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></Field>
        {free && !l.catalogId && <Field label="الوصف"><input value={l.description ?? ''} onChange={e => set(i, { description: e.target.value })} maxLength={200} required /></Field>}
        {it && it.units.length > 0 && <Field label="الوحدة"><select value={l.unit ?? it.unit} onChange={e => set(i, { unit: e.target.value })}>
          <option value={it.unit}>{it.unit}</option>{it.units.map(u => <option key={u.unit} value={u.unit}>{u.unit} ({n2(u.factor)} {it.unit})</option>)}</select></Field>}
        <Field label={`الكمية${it && !it.units.length ? ` (${it.unit})` : ''}`}><input name={`qty-${i}`} type="number" step="any" min={negative ? undefined : 0.0001} value={l.qty} onChange={e => set(i, { qty: e.target.value })} required className="num" /></Field>
        {price && <Field label="سعر الوحدة"><input name={`price-${i}`} type="number" step="any" min={0} value={l.unitPrice ?? ''} onChange={e => set(i, { unitPrice: e.target.value })} className="num" /></Field>}
        {lot && it?.tracking === 'Individual' && <Field label="معرّفات القطع" hint="مفصولة بفاصلة (للقطع الفردية)"><input value={l.partIds ?? ''} onChange={e => set(i, { partIds: e.target.value })} dir="ltr" /></Field>}
        {lot && it?.tracking !== 'Individual' && <Field label="رقم الدفعة"><input value={l.lotNo ?? ''} onChange={e => set(i, { lotNo: e.target.value })} maxLength={40} /></Field>}
        <Button variant="quiet" iconOnly icon={Trash2} aria-label={`حذف البند ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))} />
      </div>
    })}
    <Button variant="quiet" size="sm" icon={Plus} onClick={() => setLines([...lines, blankLine()])} data-act="add-line">إضافة بند</Button>
  </div>
}
export const docLines = (lines: EdLine[]) => lines.filter(l => l.catalogId || l.description).map(l => ({
  catalogId: l.catalogId || null, description: l.description || null, unit: l.unit || null, qty: Number(l.qty),
  unitPrice: l.unitPrice === undefined || l.unitPrice === '' ? null : Number(l.unitPrice), note: l.note || null,
}))
export const stockLines = (lines: EdLine[]) => lines.filter(l => l.catalogId).map(l => ({
  catalogId: l.catalogId, qty: Number(l.qty), unit: l.unit || null, lotNo: l.lotNo || null, note: l.note || null,
  unitCost: l.unitPrice ? Number(l.unitPrice) : null, partIds: l.partIds ? l.partIds.split(/[,\s]+/).filter(Boolean) : null,
}))

/** A form in a modal: fields + submit; `onSubmit` gets the FormData and returns true to close. */
export function FormModal({ title, width = 640, onClose, onSubmit, children, submit = 'حفظ', id }: {
  title: string; width?: number; onClose: () => void; onSubmit: (f: FormData) => Promise<boolean>; children: ReactNode; submit?: string; id: string
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(''); setBusy(true)
    try { if (await onSubmit(new FormData(e.currentTarget))) onClose() } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return <Modal open onClose={onClose} title={title} width={width}>
    <form className="ds-stack" onSubmit={go} id={id} aria-label={title}>
      {children}
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      <div className="sg-actions"><Button type="submit" variant="primary" loading={busy} data-act="submit">{submit}</Button><Button variant="quiet" onClick={onClose}>إلغاء</Button></div>
    </form>
  </Modal>
}
/** FormData field → trimmed string or null. */
export const fv = (f: FormData, k: string) => { const v = String(f.get(k) ?? '').trim(); return v || null }
export const fn = (f: FormData, k: string) => { const v = fv(f, k); return v == null ? null : Number(v) }
