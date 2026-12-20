// «تنزيل Excel» and «طباعة / PDF» on every page, with one mechanism (see backend Exports.cs).
//
// A list page passes the same GET it shows (its tab / filters / search in the query, or in `where` for lists filtered in the browser) and the
// columns of its table: each DataTable column carries `x` (JSON path in the endpoint's answer, type, Arabic status labels), so the table and the
// file have the same columns, plus the fields the table hides in sub-lines. The server runs the page's own endpoint (same permission checks and
// portal scope), lifts its cap / paging, and returns an RTL workbook. A record page does the same with its detail endpoint (`DocExport`):
// a header sheet of the record's fields and one sheet per list of lines; «طباعة / PDF» renders the same fields and lines as a clean A4 page.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileBadge, FileSpreadsheet, ListChecks, Printer, X } from 'lucide-react'
import { api, can, download, type Me } from '../api'
import { Button } from './core'
import { useToast } from './overlay'
import { STATUS } from './status'
import type { Column } from './table'
import './export.css'

export type XType = 'text' | 'number' | 'int' | 'money' | 'pct' | 'date' | 'datetime' | 'bool' | 'count'
/** One exported value: a JSON path in the endpoint's answer («a.b», «list[].x», «list.length»), its type and, for a status, its Arabic labels. */
export interface XCol { path: string; label?: string; type?: XType; map?: Record<string, string>; sum?: boolean; fallback?: string }
/** The page's own filter, for lists filtered in the browser (exact values of a tab, the search box, a KSA day range). */
export interface XWhere {
  eq?: Record<string, string[]>; q?: string; qPaths?: string[]; datePath?: string; from?: string; to?: string
  /** comparisons of a tab (numbers as numbers, ISO dates as text): [{ path: 'remaining', op: 'gt', value: '0' }] */
  cmp?: { path: string; op: 'gt' | 'ge' | 'lt' | 'le' | 'ne' | 'eq'; value: string }[]
}
/** A labelled value: a record field (DocExport) or a sheet column. */
export type XField = XCol & { label: string }
export interface XSheet { name: string; columns: (XCol & { label: string })[]; rows?: string; where?: XWhere; ids?: string[]; idPath?: string }
export interface XSpec { title: string; sheets?: XSheet[]; file?: string; filters?: string; fields?: (XCol & { label: string })[]; page?: string }

/** Today in Saudi time, yyyy-MM-dd (file names). */
export const ksaToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)
/** Arabic labels of a status kind of ds/status.ts, for `map`. */
export const statusMap = (kind: string) => Object.fromEntries(Object.entries(STATUS[kind] ?? {}).map(([k, v]) => [k, v.label]))
/** Pairs → «الحالة: مسودة · بحث: …» (empty values skipped). */
export const filterText = (pairs: [string, ReactNode | string | number | null | undefined | false][]) =>
  pairs.filter(([, v]) => v != null && v !== '' && v !== false).map(([k, v]) => `${k}: ${v}`).join(' · ')

/** Export columns of a table: each column's `x` (one or several values), labelled by the column header unless the value names its own. */
export function xcols<T>(columns: Column<T>[], extra: (XCol & { label: string })[] = []): (XCol & { label: string })[] {
  const out: (XCol & { label: string })[] = []
  for (const c of columns) {
    if (!c.x) continue
    const head = c.smLabel ?? (typeof c.header === 'string' ? c.header : c.key)
    for (const v of Array.isArray(c.x) ? c.x : [c.x]) out.push({ ...v, label: v.label ?? head })
  }
  return [...out, ...extra]
}

const CHUNK = 6000, MAX_CHUNKS = 6
function b64url(s: string) {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
/** The spec travels in request headers (a GET has no body), split in chunks so no single header line is long. */
function specHeaders(spec: XSpec): Record<string, string> {
  const enc = b64url(JSON.stringify(spec))
  if (enc.length > CHUNK * MAX_CHUNKS) throw new Error('التحديد كبير جدًا للتنزيل دفعة واحدة؛ حدّد صفوفًا أقل أو استخدم الفلاتر.')
  const h: Record<string, string> = {}
  for (let i = 0; i * CHUNK < enc.length; i++) h[i === 0 ? 'X-FuelUp-Export' : `X-FuelUp-Export-${i + 1}`] = enc.slice(i * CHUNK, (i + 1) * CHUNK)
  return h
}
/** The list's own URL without paging and the summary band: the server returns every matching row in export mode. */
export function exportPath(path: string) {
  const [p, q = ''] = path.split('?')
  const s = new URLSearchParams(q); s.delete('page'); s.delete('size'); s.delete('insights')
  const qs = s.toString()
  return qs ? `${p}?${qs}` : p
}
/** Runs one export: the page's GET + the spec → the workbook, saved as «<file>.xlsx». */
export function exportXlsx(path: string, spec: XSpec) {
  const file = spec.file ?? `${spec.title} ${ksaToday()}`
  return download(exportPath(path), `${file.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`, specHeaders({ ...spec, file }))
}

export function useMeLite() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me'), staleTime: 60_000, retry: false }).data
}
/** «Export: Edit» (the server checks it again); portal pages export their own scoped data. */
export function useCanExport(portal = false) {
  const me = useMeLite()
  return portal || can(me, 'Export', 'Edit')
}

/** The one list button: «تنزيل Excel» (all rows matching the tab, filters and search), and «تنزيل المحدد (n)» when rows are ticked.
 *  Without `columns` it downloads a bespoke report (`href`, a server «format=xlsx» endpoint) with the same look. */
export function ExportButton({ title, path, columns, rows, where, filters, sheets, selected, onClearSelection, href, file, portal, label = 'تنزيل Excel', disabled, only }: {
  title: string; path?: string; columns?: (XCol & { label: string })[]; rows?: string; where?: XWhere; filters?: string; sheets?: XSheet[]
  /** a small list filtered in the browser by rules the server cannot repeat: the ids («id») of the rows on screen (ignored above 500; «where» then applies) */
  only?: string[]
  selected?: string[]; onClearSelection?: () => void; href?: string; file?: string; portal?: boolean; label?: string; disabled?: boolean
}) {
  const ok = useCanExport(portal)
  const toast = useToast()
  const { pathname } = useLocation()
  const [busy, setBusy] = useState<'' | 'all' | 'sel'>('')
  if (!ok) return null
  async function run(kind: 'all' | 'sel') {
    setBusy(kind)
    try {
      const name = `${file ?? title} ${ksaToday()}`
      if (href) await download(href, `${name.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`)
      else if (path) {
        const ids = kind === 'sel' ? selected : only && only.length <= MAX_ONLY ? only : undefined
        const sh = sheets ?? [{ name: title, columns: columns ?? [], rows, where: ids ? undefined : where, ids }]
        await exportXlsx(path, { title, file: kind === 'sel' ? `${name} (المحدد)` : name, page: pathname, sheets: sh,
          filters: kind === 'sel' ? `الصفوف المحددة (${ids!.length})` : filters })
      }
      toast({ tone: 'ok', text: kind === 'sel' ? `نُزّل ملف Excel بالصفوف المحددة (${selected!.length}).` : 'نُزّل ملف Excel.' })
    } catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy('') }
  }
  return <span className="ds-xbtns" data-export={title}>
    {!!selected?.length && <span className="ds-xsel">
      <Button size="sm" variant="primary" icon={ListChecks} loading={busy === 'sel'} onClick={() => run('sel')} data-act="export-selected" title={`تنزيل الصفوف المحددة (${selected.length}) Excel`}>
        <span className="ds-xlbl">تنزيل المحدد</span> <b className="num">{selected.length}</b></Button>
      {onClearSelection && <button type="button" className="btn sm quiet icon" aria-label="إلغاء التحديد" title="إلغاء التحديد" onClick={onClearSelection}><X size={15} aria-hidden /></button>}
    </span>}
    <Button size="sm" variant="quiet" className="ds-xbtn" icon={busy === 'all' ? undefined : FileSpreadsheet} loading={busy === 'all'} disabled={disabled}
      onClick={() => run('all')} data-act={href ? 'excel' : 'export'} aria-label={label} title={`${label}: كل الصفوف المطابقة للتبويب والفلاتر والبحث`}><span className="ds-xlbl">{label}</span></Button>
  </span>
}

/* ── selection («تنزيل المحدد») ─────────────────────────────────────────── */

const MAX_SELECTED = 300
const MAX_ONLY = 500
/** Ticked rows of a list (kept across pages of the same list; cleared by the page when its filter changes). */
export function useSelection() {
  const [ids, setIds] = useState<string[]>([])
  return useMemo(() => {
    const set = new Set(ids)
    return {
      ids, has: (id: string) => set.has(id), clear: () => setIds([]),
      toggle: (id: string) => setIds(l => l.includes(id) ? l.filter(x => x !== id) : l.length >= MAX_SELECTED ? l : [...l, id]),
      setMany: (list: string[], on: boolean) => setIds(l => on ? [...new Set([...l, ...list])].slice(0, MAX_SELECTED) : l.filter(x => !list.includes(x))),
    }
  }, [ids])
}
export type Selection = ReturnType<typeof useSelection>
/** The checkbox column (first column; the header box ticks / clears the rows shown). Clicks never open the row. */
export function selectColumn<T>(sel: Selection, rows: T[] | undefined, id: (r: T) => string, label = 'تحديد'): Column<T> {
  const shown = (rows ?? []).map(id)
  const all = shown.length > 0 && shown.every(sel.has)
  const some = !all && shown.some(sel.has)
  return {
    key: '__sel', width: 36, sm: 'hide', smLabel: label,
    header: <input type="checkbox" className="ds-xcheck" aria-label="تحديد كل الصفوف الظاهرة" checked={all} ref={el => { if (el) el.indeterminate = some }}
      onChange={e => sel.setMany(shown, e.target.checked)} />,
    render: r => <span className="ds-xcheck-w" onClick={e => e.stopPropagation()}>
      <input type="checkbox" className="ds-xcheck" data-sel={id(r)} aria-label={`${label} الصف`} checked={sel.has(id(r))} onChange={() => sel.toggle(id(r))} /></span>,
  }
}

/* ── records: Excel + print / PDF ───────────────────────────────────────── */

type Json = unknown
/** Values at a path, with the server's semantics (Exports.cs Get). */
export function xget(obj: Json, path: string): Json[] {
  let cur: Json[] = [obj]
  for (const raw of path.split('.').filter(Boolean)) {
    const many = raw.endsWith('[]'), seg = many ? raw.slice(0, -2) : raw
    const next: Json[] = []
    for (const x of cur) {
      let v: Json
      if (Array.isArray(x) && seg === 'length') { next.push(x.length); continue }
      if (Array.isArray(x) && many && seg === '') { next.push(...x.filter(z => z != null)); continue }   // «[].lines[]»: every element of a root list
      if (Array.isArray(x) && /^\d+$/.test(seg)) v = x[Number(seg)]
      else if (x && typeof x === 'object' && seg in (x as object)) v = (x as Record<string, Json>)[seg]
      else continue
      if (v == null) continue
      if (many && Array.isArray(v)) next.push(...v.filter(z => z != null)); else next.push(v)
    }
    cur = next
  }
  return cur
}
const nf = (min: number, max: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max })
const N = { money: nf(2, 2), int: nf(0, 0), number: nf(0, 2), pct: nf(0, 1) }
const pad = (n: number) => String(n).padStart(2, '0')
function ksaText(s: string, time: boolean) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const t = new Date(s); if (isNaN(t.getTime())) return s
  const d = new Date(t.getTime() + 3 * 3600_000)
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  return time ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day
}
function one(v: Json, c: XCol): string {
  if (v == null) return ''
  const s = typeof v === 'object' ? (Array.isArray(v) ? v.map(x => one(x, c)).filter(Boolean).join('، ') : '') : String(v)
  if (c.map) return c.map[s] ?? s
  if (typeof v === 'boolean') return v ? 'نعم' : 'لا'
  switch (c.type) {
    case 'money': case 'int': case 'number': case 'pct': { const n = typeof v === 'number' ? v : Number(s); return isNaN(n) || s === '' ? s : N[c.type].format(n) }
    case 'date': return ksaText(s, false)
    case 'datetime': return ksaText(s, true)
    default: return s
  }
}
/** The text of one exported value (print view). */
export function xtext(obj: Json, c: XCol): string {
  const vals = xget(obj, c.path)
  if (c.type === 'count') return String(vals.length === 1 && Array.isArray(vals[0]) ? vals[0].length : vals.length)
  if (vals.length === 0) return c.fallback ?? ''
  const t = vals.map(v => one(v, c)).filter(Boolean).join('، ')
  return t || (c.fallback ?? '')
}
function rowsAt(data: Json, path?: string): Json[] {
  if (!path) return Array.isArray(data) ? data : []
  const f = xget(data, path)
  return f.length === 1 && Array.isArray(f[0]) ? f[0] : f
}

/** «PDF رسمي»: downloads the server-made official PDF of one record (GET …/pdf: the office page's right, or the portal account's own record; audited).
 *  Used by DocExport and on its own where a portal record is a card or a table row (carrier bills, invoices, quotes). */
export function OfficialPdfButton({ path, name, compact }: { path: string; /** «فاتورة ناقل CB-…» for the tooltip */ name: string; compact?: boolean }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  async function official() {
    setBusy(true)
    try { await download(path); toast({ tone: 'ok', text: 'نُزّل PDF الرسمي.' }) } catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  return <Button size={compact ? 'sm' : 'md'} variant="quiet" icon={FileBadge} loading={busy} onClick={official} data-act="doc-pdf" aria-label="PDF رسمي" title={`تنزيل ${name} PDF رسمي من الخادم`}><span className="ds-xlbl">PDF رسمي</span></Button>
}

/** «تنزيل Excel» + «طباعة / PDF» of one record: a header block (fields) and its lines (sheets). Same spec for both. */
export function DocExport({ title, no, path, data, fields, sheets = [], date, file, portal, compact, print = true, href, pdf }: {
  /** e.g. «عرض سعر» */ title: string; /** the record number */ no?: string; /** the detail GET */ path: string; data: Json
  fields: (XCol & { label: string })[]; sheets?: XSheet[]; /** the record's date (ISO or yyyy-MM-dd) shown on the print header */ date?: string | null
  file?: string; portal?: boolean; compact?: boolean
  /** false: the page has its own print layout (custody record, truck file); only Excel here */ print?: boolean
  /** the record's own richer workbook (e.g. the certificate's) instead of the generic one */ href?: string
  /** «PDF رسمي»: the server-made official PDF of the record (GET …/pdf, same right as reading it; audited) */ pdf?: string
}) {
  const ok = useCanExport(portal)
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const { pathname } = useLocation()
  const full = no ? `${title} ${no}` : title
  async function xlsx() {
    setBusy(true)
    try {
      if (href) await download(href, `${(file ?? full).replace(/[\\/:*?"<>|]/g, '-')} ${ksaToday()}.xlsx`)
      else await exportXlsx(path, { title: full, file: (file ?? full), page: pathname, fields, sheets })
      toast({ tone: 'ok', text: 'نُزّل ملف Excel.' })
    } catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  return <span className="ds-xbtns ds-xdoc noprint" data-doc-export={title}>
    {ok && <Button size={compact ? 'sm' : 'md'} variant="quiet" icon={FileSpreadsheet} loading={busy} onClick={xlsx} data-act={href ? 'excel' : 'doc-excel'} aria-label="تنزيل Excel" title={`تنزيل ${full} Excel`}><span className="ds-xlbl">Excel</span></Button>}
    {print && <Button size={compact ? 'sm' : 'md'} variant="quiet" icon={Printer} onClick={() => setPrinting(true)} data-act="doc-print" aria-label="طباعة / PDF" title={`طباعة ${full} أو حفظه PDF`}><span className="ds-xlbl">طباعة / PDF</span></Button>}
    {pdf && <OfficialPdfButton path={pdf} name={full} compact={compact} />}
    {printing && <PrintDoc title={title} no={no} date={date} data={data} fields={fields} sheets={sheets} onDone={() => setPrinting(false)} />}
  </span>
}

function useCompanyName() {
  return useQuery({ queryKey: ['settings', 'company'], queryFn: () => api<{ name: string }>('/api/settings/company'), staleTime: 5 * 60_000, retry: false }).data?.name
}

/** The A4 print page: company and logo, record title / number / date, the fields, then each list of lines. Printed by the browser (Save as PDF). */
export function PrintDoc({ title, no, date, data, fields, sheets, onDone }: { title: string; no?: string; date?: string | null; data: Json; fields: (XCol & { label: string })[]; sheets: XSheet[]; onDone: () => void }) {
  const company = useCompanyName()
  useEffect(() => {
    const html = document.documentElement
    html.classList.add('xprinting')
    const done = () => { html.classList.remove('xprinting'); onDone() }
    addEventListener('afterprint', done)
    const t = setTimeout(() => window.print(), 150)   // after the logo and the portal are painted
    return () => { clearTimeout(t); removeEventListener('afterprint', done); html.classList.remove('xprinting') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const shown = fields.map(f => [f.label, xtext(data, f)] as const).filter(([, v]) => v !== '')
  return createPortal(
    <div className="xprint" dir="rtl" lang="ar" data-print={title}>
      <header className="xprint-h">
        <img src="/logo_full.png" alt="" className="xprint-logo" />
        <div className="xprint-co"><b>{company ?? 'فيول آب'}</b><span>{title}</span></div>
        <div className="xprint-meta">
          {no && <div><span>الرقم</span><b className="num">{no}</b></div>}
          {date && <div><span>التاريخ</span><b className="num">{ksaText(date, false)}</b></div>}
          <div><span>طُبع في</span><b className="num">{ksaText(new Date().toISOString(), true)}</b></div>
        </div>
      </header>
      <h1 className="xprint-t">{title}{no ? ` ${no}` : ''}</h1>
      {shown.length > 0 && <dl className="xprint-f">{shown.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {sheets.map(s => {
        const rows = rowsAt(data, s.rows)
        if (rows.length === 0) return null
        const sums = s.columns.map(c => c.sum ? rows.reduce<number>((a, r) => a + (xget(r, c.path).reduce<number>((b, v) => b + (Number(v) || 0), 0)), 0) : null)
        return <section key={s.name} className="xprint-s">
          <h2>{s.name} <span className="num">({rows.length})</span></h2>
          <table><thead><tr>{s.columns.map(c => <th key={c.path + c.label}>{c.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{s.columns.map(c => <td key={c.path + c.label} className={c.type && c.type !== 'text' && !c.map ? 'num' : undefined}>{xtext(r, c)}</td>)}</tr>)}</tbody>
            {sums.some(x => x != null) && <tfoot><tr>{s.columns.map((c, i) => <td key={c.path + c.label} className="num">{i === 0 && sums[0] == null ? 'الإجمالي' : sums[i] != null ? one(sums[i], c) : ''}</td>)}</tr></tfoot>}
          </table>
        </section>
      })}
      <footer className="xprint-foot">{company ?? 'فيول آب'} · {title}{no ? ` ${no}` : ''}</footer>
    </div>, document.body)
}

