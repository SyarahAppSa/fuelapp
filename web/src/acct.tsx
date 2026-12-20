// «المحاسبة والمالية»: shared types, hooks and small pieces of the accounting pages (docs/ACCOUNTING.md).
// Every permission is checked by the server; `useAcct().can` only hides buttons the server would refuse.
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { LucideIcon } from 'lucide-react'
import { api, download, upload } from './api'
import { Badge, Button, type Tone } from './ds'
import { useAction } from './ui'
import { sr, today, monthStart } from './sales'
import './ds/pages-acct.css'

export { sr, today, monthStart }
/* eslint-disable @typescript-eslint/no-explicit-any */
export type R = Record<string, any>

export interface AcctStatus {
  initialized: boolean
  settings?: { autoPost: boolean; separateDuties: boolean; postingFrom: string; inventoryMethod: string; initializedAt: string } | null
  counts?: { accounts: number; entries: number; posted: number; drafts: number } | null
  can: { edit: boolean; review: boolean; approve: boolean; post: boolean; pay: boolean; close: boolean; export: boolean }
  roleTemplates: { key: string; label: string; levels: Record<string, string> }[]
}
export interface Account {
  id: string; code: string; name: string; type: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense'; typeLabel: string; normal: 'Debit' | 'Credit'; parentId?: string | null; level: number
  isPostable: boolean; control?: string | null; controlLabel?: string | null; isActive: boolean; system: boolean; description?: string | null; balance: number; used: boolean
}
export interface Bank { id: string; name: string; kind: 'Bank' | 'Cash' | 'Card' | 'Cheques'; kindLabel: string; bankName?: string; iban?: string; accountId: string; code?: string; account?: string; currency: string; isActive: boolean; isDefault: boolean; balance: number; pendingLines: number; lastStatementTo?: string | null }

export const useAcct = () => {
  const q = useQuery({ queryKey: ['acct', 'status'], queryFn: () => api<AcctStatus>('/api/accounting/status'), staleTime: 30_000, retry: false })
  return { ...q, can: q.data?.can ?? { edit: false, review: false, approve: false, post: false, pay: false, close: false, export: false } }
}
export const useAccounts = (enabled = true) => useQuery({ queryKey: ['acct', 'accounts'], queryFn: () => api<Account[]>('/api/accounting/accounts'), enabled, staleTime: 30_000 })
export const useBanks = (enabled = true) => useQuery({ queryKey: ['acct', 'banks'], queryFn: () => api<Bank[]>('/api/accounting/banks'), enabled, staleTime: 30_000 })
export const useProjects = () => useQuery({ queryKey: ['contracts'], queryFn: () => api<{ id: string; no: string; title: string }[]>('/api/contracts'), staleTime: 60_000, retry: false })

/** Amounts: two decimals, «—» for nothing. A negative is shown in brackets the way accountants read it. */
export const money = (n?: number | null) => n == null ? '—' : n < 0 ? `(${sr(-n)})` : sr(n)
export const Amt = ({ v, strong, zero = '—' }: { v?: number | null; strong?: boolean; zero?: string }) => {
  if (v == null || v === 0) return <span className="sub num">{zero}</span>
  return strong ? <b className="num" data-amount={v}>{money(v)}</b> : <span className="num" data-amount={v}>{money(v)}</span>
}

const STATUS_TONE: Record<string, Tone> = {
  Draft: 'warn', Submitted: 'info', Reviewed: 'info', Approved: 'brand', Posted: 'ok', Cancelled: 'muted', Issued: 'ok', Filed: 'ok',
  Open: 'ok', SoftClosed: 'warn', Closed: 'muted', InHand: 'info', Deposited: 'info', Collected: 'ok', Bounced: 'crit', Cleared: 'ok', Settled: 'ok',
  NotSubmitted: 'warn', Pending: 'warn', Cleared2: 'ok', Reported: 'ok', Rejected: 'crit', Failed: 'crit', Matched: 'ok', Active: 'ok', Disposed: 'muted',
}
export const StateBadge = ({ status, label }: { status: string; label?: string }) => <Badge tone={STATUS_TONE[status] ?? 'neutral'} dot data-status={status}>{label ?? status}</Badge>

/** A link to the document behind a figure (invoice, bill, voucher, trip…), from the server's `link`. */
export const DocLink = ({ link, children }: { link?: string | null; children: ReactNode }) => link ? <Link to={link}>{children}</Link> : <>{children}</>
export const EntryLink = ({ id, no }: { id?: string | null; no?: string | null }) => id ? <Link className="num" to={`/accounting/journal/${id}`} data-entry={no}>{no}</Link> : <span className="num">{no ?? '—'}</span>

export function AccountSelect({ value, onChange, postable = true, name, required, filter, id, label = 'الحساب' }: {
  value: string; onChange: (v: string) => void; postable?: boolean; name?: string; required?: boolean; filter?: (a: Account) => boolean; id?: string; label?: string
}) {
  const acc = useAccounts()
  const list = (acc.data ?? []).filter(a => (!postable || a.isPostable) && a.isActive && (!filter || filter(a)))
  return <select id={id} name={name} aria-label={label} required={required} value={value} onChange={e => onChange(e.target.value)}>
    <option value="">— اختر الحساب —</option>
    {list.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
  </select>
}

export function BankSelect({ value, onChange, kinds, name, label = 'الحساب البنكي / الصندوق' }: { value: string; onChange: (v: string) => void; kinds?: Bank['kind'][]; name?: string; label?: string }) {
  const b = useBanks()
  return <select name={name} aria-label={label} value={value} onChange={e => onChange(e.target.value)} required>
    <option value="">— اختر —</option>
    {(b.data ?? []).filter(x => x.isActive && (!kinds || kinds.includes(x.kind))).map(x => <option key={x.id} value={x.id}>{x.name} ({x.kindLabel})</option>)}
  </select>
}

export const PARTY_KINDS: [string, string][] = [['Customer', 'عميل'], ['Carrier', 'ناقل'], ['Supplier', 'مورد'], ['Driver', 'سائق'], ['Other', 'أخرى']]
/** The party of a voucher / cheque / statement: customers, carriers and drivers by id, suppliers and others by name. */
export function PartyPicker({ kind, id, name, onChange, kinds = PARTY_KINDS }: {
  kind: string; id: string; name: string; onChange: (v: { kind: string; id: string; name: string }) => void; kinds?: [string, string][]
}) {
  const list = useQuery({
    queryKey: ['acct', 'partylist', kind], enabled: ['Customer', 'Carrier', 'Driver'].includes(kind),
    queryFn: async () => kind === 'Customer' ? (await api<{ id: string; name: string; site?: string }[]>('/api/master/customers')).map(c => ({ id: c.id, name: c.name }))
      : kind === 'Carrier' ? (await api<{ id: string; name: string }[]>('/api/carriers')).map(c => ({ id: c.id, name: c.name }))
      : (await api<{ id: string; name: string }[]>('/api/master/drivers')).map(c => ({ id: c.id, name: c.name })),
  })
  return <div className="acct-party">
    <select aria-label="نوع الطرف" value={kind} onChange={e => onChange({ kind: e.target.value, id: '', name: '' })}>
      {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
    {['Customer', 'Carrier', 'Driver'].includes(kind)
      ? <select aria-label="الطرف" value={id} onChange={e => onChange({ kind, id: e.target.value, name: list.data?.find(x => x.id === e.target.value)?.name ?? '' })} required>
          <option value="">— اختر —</option>
          {(list.data ?? []).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      : <input aria-label="اسم الطرف" placeholder="اسم المورد / الطرف" value={name} onChange={e => onChange({ kind, id: '', name: e.target.value })} required />}
  </div>
}

/** A date range of two date inputs (KSA days). */
export function Period({ from, to, onChange }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void }) {
  return <span className="acct-period">
    <label><span className="sub">من</span> <input type="date" name="from" value={from} max={to} onChange={e => onChange({ from: e.target.value, to })} /></label>
    <label><span className="sub">إلى</span> <input type="date" name="to" value={to} min={from} onChange={e => onChange({ from, to: e.target.value })} /></label>
  </span>
}

/** Excel / PDF of a server report (the file the server builds is the one checked against the screen). */
export function FileButton({ href, file, label = 'تنزيل Excel', icon }: { href: string; file?: string; label?: string; icon?: LucideIcon }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  return <>
    <Button variant="quiet" size="sm" icon={icon} loading={busy} data-file={href} onClick={async () => { setBusy(true); setErr(''); try { await download(href, file) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }}>{label}</Button>
    {err && <span className="err" role="alert">{err}</span>}
  </>
}

/** useAction from ui.tsx, re-exported for the accounting pages. */
export const useRun = useAction

export const postJson = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) })
export const putJson = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) })
export const uploadFile = <T,>(path: string, file: File, fields: Record<string, string> = {}) => {
  const f = new FormData(); f.append('file', file)
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  return upload<T>(path, f)
}

/** «غير مهيأة»: what a finance page shows before the approver sets accounting up. */
export function NotSetUp() {
  return <div className="acct-empty" data-acct="not-set-up"><b>لم تُهيأ المحاسبة بعد.</b> <Link to="/accounting">ابدأ التهيئة من «لوحة المحاسبة»</Link> (صلاحية «إقفال الفترات والإعدادات»).</div>
}
