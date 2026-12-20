// «التجارة واللوجستيات» shared screens (docs/TRADE.md): module home (screens in four groups with search), master-data lookups, trade invoices with
// issue / cancel / collect, customer statement and balances, accounting events, charges and files of a record, and a generic report view.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, CircleDollarSign, FileUp, Paperclip, Pencil, Plus, Search, Send, type LucideIcon } from 'lucide-react'
import { api, post, upload, type Me } from '../../api'
import '../../ds/pages-trade.css'
import { EInvoiceCard } from '../EInvoicing'
import {
  Alert, Badge, Button, Card, CellText, DataTable, DateCell, DocExport, EmptyState, ExportButton, FactList, Field, ListCard, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusTabs,
  filterText, useToast, type Column, type XField,
} from '../../ds'

// ───────────── helpers ─────────────

export const money = (n?: number | null) => n == null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const n0 = (n?: number | null) => n == null ? '—' : Math.round(n).toLocaleString('en-US')
export const day = (s?: string | null) => s ? s.slice(0, 10) : '—'
export const ksaToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)
export const plusDays = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 10)
/** Form values: trimmed text or null, numbers or null. */
export function formOf(e: FormEvent<HTMLFormElement>) {
  const f = new FormData(e.currentTarget)
  const s = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v || null }
  const n = (k: string) => s(k) == null ? null : Number(s(k))
  const b = (k: string) => f.get(k) === 'on' || f.get(k) === 'true'
  return { f, s, n, b }
}
export function useAct(keys: string[][]) {
  const qc = useQueryClient(); const toast = useToast()
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  async function act<T>(fn: () => Promise<T>, ok?: string, then?: (r: T) => void) {
    setBusy(true); setErr('')
    try { const r = await fn(); if (ok) toast({ tone: 'ok', text: ok }); keys.forEach(k => qc.invalidateQueries({ queryKey: k })); then?.(r); return r }
    catch (x) { setErr((x as Error).message); return undefined } finally { setBusy(false) }
  }
  return { busy, err, setErr, act }
}

export interface Pick { id: string; name: string; site?: string; code?: string | null; group?: string | null; rate?: number | null; vatable?: boolean }
/** Customers for the pickers of the trade modules (any trade section). */
export const useTradeCustomers = (enabled = true) => useQuery({ queryKey: ['trade', 'customers'], queryFn: () => api<Pick[]>('/api/trade/customers'), enabled, staleTime: 60_000 })
export interface LookupRow { id: string; kind: string; code?: string | null; name: string; nameEn?: string | null; group?: string | null; groupLabel?: string | null; rate?: number | null; vatable: boolean; seq: number; phone?: string | null; email?: string | null; note?: string | null; isActive: boolean }
export interface KindInfo { key: string; module: string; modules: string[]; label: string; single: string; groups?: string[] | null; groupLabels?: Record<string, string> | null; groupLabel?: string | null; rateLabel?: string | null; hasVat: boolean; hasContact: boolean; hasCode: boolean; canEdit: boolean }
interface LookupData { kinds: KindInfo[]; rows: LookupRow[] }
/** Lookups of a module (all its kinds), for the pickers. */
export function useLookups(module: string) {
  const q = useQuery({ queryKey: ['trade', 'lookups', module], queryFn: () => api<LookupData>(`/api/trade/lookups?module=${module}`), staleTime: 60_000 })
  return { ...q, of: (kind: string) => (q.data?.rows ?? []).filter(r => r.kind === kind) }
}
export function LookupSelect({ name, rows, value, empty = 'بدون', required, label }: { name: string; rows: LookupRow[] | Pick[]; value?: string | null; empty?: string; required?: boolean; label: string }) {
  return <Field label={label} required={required}><select name={name} defaultValue={value ?? ''} required={required}><option value="">{empty}</option>
    {rows.map(r => <option key={r.id} value={r.id}>{r.code ? `${r.code} — ` : ''}{r.name}{'site' in r && r.site ? ` — ${r.site}` : ''}</option>)}</select></Field>
}

export const TONE: Record<string, 'ok' | 'warn' | 'crit' | 'info' | 'muted' | 'neutral'> = {
  Draft: 'muted', Issued: 'info', Cancelled: 'crit', Open: 'info', Invoiced: 'ok', Void: 'muted',
}

// ───────────── module home ─────────────

export interface Screen { to: string; label: string; icon: LucideIcon; text?: string; show?: boolean }
export type ScreenGroups = [string, Screen[]][]
/** «الشاشة الرئيسية للوحدة»: the module's screens in four groups (البيانات الأساسية / الإدخالات اليومية / التقارير / الإعدادات) with a search box. */
export function ModuleHome({ title, icon, subtitle, groups, tiles, module }: { title: string; icon: LucideIcon; subtitle: string; groups: ScreenGroups; tiles?: ReactNode; module: string }) {
  const [q, setQ] = useState('')
  const t = q.trim()
  const shown = groups.map(([g, items]) => [g, items.filter(s => s.show !== false && (!t || s.label.includes(t) || (s.text ?? '').includes(t)))] as [string, Screen[]]).filter(([, s]) => s.length)
  return (
    <div className="ds-stack trade-home" data-page={`${module}-home`}>
      <PageHeader title={title} icon={icon} subtitle={subtitle} />
      {tiles}
      <div className="trade-search"><Search size={16} aria-hidden /><input type="search" placeholder="ابحث عن شاشة…" aria-label="بحث في الشاشات" value={q} onChange={e => setQ(e.target.value)} /></div>
      {shown.length === 0 && <EmptyState icon={Search} title="لا توجد شاشة بهذا الاسم." />}
      <div className="trade-groups">
        {shown.map(([g, items]) => (
          <Card key={g} title={g} className="trade-group" data-group={g}>
            <ul className="trade-screens">{items.map(s => <li key={s.to}><Link to={s.to} data-screen={s.to}><s.icon size={18} aria-hidden /><span><b>{s.label}</b>{s.text && <small>{s.text}</small>}</span></Link></li>)}</ul>
          </Card>))}
      </div>
    </div>
  )
}

// ───────────── lookups ─────────────

/** «البيانات الأساسية» of a module: one tab per kind, add / edit in a modal, Excel. */
export function LookupsPage({ module, title, back }: { module: string; title: string; back: string }) {
  const [sp, setSp] = useSearchParams()
  const q = useQuery({ queryKey: ['trade', 'lookups', module, 'all'], queryFn: () => api<LookupData>(`/api/trade/lookups?module=${module}&all=true`) })
  const kinds = q.data?.kinds.filter(k => k.modules.includes(module)) ?? []
  const kind = sp.get('kind') ?? kinds[0]?.key ?? ''
  const k = kinds.find(x => x.key === kind)
  const rows = (q.data?.rows ?? []).filter(r => r.kind === kind)
  const [edit, setEdit] = useState<LookupRow | 'new' | null>(null)
  const cols: Column<LookupRow>[] = [
    { key: 'name', header: 'الاسم', sm: 'lead', render: r => <CellText strong main={r.name} sub={[r.code, r.nameEn].filter(Boolean).join(' · ') || undefined} /> },
    ...(k?.groups ? [{ key: 'g', header: k.groupLabel ?? 'النوع', render: (r: LookupRow) => r.groupLabel ?? r.group ?? '—' }] : []),
    ...(k?.rateLabel ? [{ key: 'r', header: k.rateLabel, num: true, render: (r: LookupRow) => r.rate == null ? '—' : money(r.rate) }] : []),
    ...(k?.hasVat ? [{ key: 'v', header: 'خاضع للضريبة', render: (r: LookupRow) => r.vatable ? 'نعم' : 'لا' }] : []),
    ...(k?.hasContact ? [{ key: 'c', header: 'التواصل', render: (r: LookupRow) => <CellText main={r.phone ?? '—'} sub={r.email ?? undefined} mainNum /> }] : []),
    { key: 'a', header: 'الحالة', render: r => <Badge tone={r.isActive ? 'ok' : 'muted'} dot>{r.isActive ? 'نشط' : 'موقوف'}</Badge> },
  ]
  const X: XField[] = [{ path: 'name', label: 'الاسم' }, { path: 'code', label: 'الرمز' }, { path: 'nameEn', label: 'الاسم بالإنجليزية' }, { path: 'groupLabel', label: k?.groupLabel ?? 'النوع' },
    { path: 'rate', label: k?.rateLabel ?? 'القيمة', type: 'number' }, { path: 'vatable', label: 'خاضع للضريبة', type: 'bool' }, { path: 'phone', label: 'الهاتف' }, { path: 'email', label: 'البريد' }, { path: 'isActive', label: 'نشط', type: 'bool' }]
  return (
    <div className="ds-stack" data-page={`${module}-lookups`}>
      <PageHeader title={title} crumbs={[{ label: back, to: `/${module}` }]} subtitle="القوائم التي تُختار منها في المعاملات."
        actions={k?.canEdit && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>إضافة {k.single}</Button>} />
      {q.isLoading ? <Skeleton lines={5} h={18} /> : (
        <ListCard
          tabs={<StatusTabs label="القائمة" value={kind} onChange={v => setSp({ kind: v }, { replace: true })} items={kinds.map(x => ({ key: x.key, label: x.label, count: q.data!.rows.filter(r => r.kind === x.key).length }))} />}
          toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{rows.length}</span>
            <ExportButton title={k?.label ?? title} path={`/api/trade/lookups?kind=${kind}&all=true`} rows="rows" columns={X} /></div>}>
          <DataTable className="ds-table stack" columns={cols} rows={rows} rowKey={r => r.id} onRowClick={r => k?.canEdit && setEdit(r)} rowAttrs={r => ({ 'data-lookup': r.name })}
            empty={<EmptyState title="لا توجد بيانات بعد." />} />
        </ListCard>)}
      {k && edit && <LookupForm k={k} row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function LookupForm({ k, row, onClose }: { k: KindInfo; row: LookupRow | null; onClose: () => void }) {
  const { busy, err, act } = useAct([['trade', 'lookups']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n, b } = formOf(e)
    const body = { kind: k.key, name: s('name'), code: s('code'), nameEn: s('nameEn'), group: s('group'), rate: n('rate'), vatable: b('vatable'), seq: n('seq') ?? 0, phone: s('phone'), email: s('email'), note: s('note'), isActive: row ? b('isActive') : true }
    act(() => row ? api(`/api/trade/lookups/${row.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post('/api/trade/lookups', body), 'حُفظ.', onClose)
  }
  return (
    <Modal open onClose={onClose} title={row ? `تعديل ${k.single}` : `${k.single} جديد`} width={560}>
      <form className="ds-stack" onSubmit={submit} aria-label={k.label}>
        <div className="sg-form">
          <Field label="الاسم" required><input name="name" required maxLength={150} defaultValue={row?.name} /></Field>
          {k.hasCode && <Field label="الرمز"><input name="code" maxLength={30} defaultValue={row?.code ?? ''} /></Field>}
          <Field label="الاسم بالإنجليزية"><input name="nameEn" maxLength={150} defaultValue={row?.nameEn ?? ''} dir="ltr" /></Field>
          {k.groups && <Field label={k.groupLabel ?? 'النوع'} required><select name="group" required defaultValue={row?.group ?? k.groups[0]}>{k.groups.map(g => <option key={g} value={g}>{k.groupLabels?.[g] ?? g}</option>)}</select></Field>}
          {k.rateLabel && <Field label={k.rateLabel}><input name="rate" type="number" min={0} step="any" defaultValue={row?.rate ?? ''} /></Field>}
          {k.hasContact && <><Field label="الهاتف"><input name="phone" maxLength={30} defaultValue={row?.phone ?? ''} /></Field><Field label="البريد"><input name="email" type="email" maxLength={120} defaultValue={row?.email ?? ''} /></Field></>}
          <Field label="الترتيب"><input name="seq" type="number" min={0} max={1000} defaultValue={row?.seq ?? 0} /></Field>
        </div>
        {k.hasVat && <label className="row"><input type="checkbox" name="vatable" defaultChecked={row?.vatable ?? true} /> خاضع لضريبة القيمة المضافة</label>}
        {row && <label className="row"><input type="checkbox" name="isActive" defaultChecked={row.isActive} /> نشط</label>}
        <Field label="ملاحظة"><input name="note" maxLength={500} defaultValue={row?.note ?? ''} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

// ───────────── opening balances ─────────────

export function OpeningsPage({ module, back }: { module: string; back: string }) {
  const q = useQuery({ queryKey: ['trade', 'openings', module], queryFn: () => api<{ id: string; partyTypeLabel: string; partyName: string; amount: number; asOf: string; note?: string }[]>(`/api/trade/openings?module=${module}`) })
  const custs = useTradeCustomers()
  const lk = useLookups(module)
  const [open, setOpen] = useState(false)
  const [type, setType] = useState('customer')
  const { busy, err, act } = useAct([['trade', 'openings'], ['trade', 'balances']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    act(() => post('/api/trade/openings', { module, partyType: type, partyId: s('partyId'), amount: n('amount'), asOf: s('asOf'), note: s('note') }), 'حُفظ الرصيد الافتتاحي.', () => setOpen(false))
  }
  return (
    <div className="ds-stack" data-page={`${module}-openings`}>
      <PageHeader title="الأرصدة الافتتاحية" crumbs={[{ label: back, to: `/${module}` }]} subtitle="رصيد العميل (مدين +) أو الوكيل قبل بدء التشغيل؛ يدخل في كشف الحساب والأرصدة."
        actions={<Button variant="primary" icon={Plus} onClick={() => setOpen(true)}>رصيد افتتاحي</Button>} />
      <ListCard toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.length ?? ''}</span>
        <ExportButton title="الأرصدة الافتتاحية" path={`/api/trade/openings?module=${module}`} columns={[{ path: 'partyTypeLabel', label: 'النوع' }, { path: 'partyName', label: 'الطرف' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'asOf', label: 'في تاريخ', type: 'date' }, { path: 'note', label: 'ملاحظة' }]} /></div>}>
        <DataTable className="ds-table stack" rows={q.data} loading={q.isLoading} error={q.error} rowKey={r => r.id} empty={<EmptyState title="لا أرصدة افتتاحية." />} columns={[
          { key: 'p', header: 'الطرف', sm: 'lead', render: r => <CellText strong main={r.partyName} sub={r.partyTypeLabel} /> },
          { key: 'a', header: 'المبلغ', num: true, render: r => money(r.amount) },
          { key: 'd', header: 'في تاريخ', render: r => day(r.asOf) },
          { key: 'n', header: 'ملاحظة', render: r => r.note ?? '' },
        ]} />
      </ListCard>
      <Modal open={open} onClose={() => setOpen(false)} title="رصيد افتتاحي">
        <form className="ds-stack" onSubmit={submit} aria-label="رصيد افتتاحي">
          <Field label="النوع"><select value={type} onChange={e => setType(e.target.value)}><option value="customer">عميل</option><option value="agent">وكيل</option></select></Field>
          <LookupSelect name="partyId" label="الطرف" required empty="اختر" rows={type === 'customer' ? custs.data ?? [] : lk.of('trade.agent')} />
          <Field label="المبلغ" hint="موجب = مستحق على الطرف" required><input name="amount" type="number" step="any" required /></Field>
          <Field label="في تاريخ" required><input name="asOf" type="date" required defaultValue={ksaToday()} /></Field>
          <Field label="ملاحظة"><input name="note" maxLength={300} /></Field>
          {err && <Alert tone="crit" role="alert">{err}</Alert>}
          <Button type="submit" variant="primary" loading={busy}>حفظ</Button>
        </form>
      </Modal>
    </div>
  )
}

// ───────────── invoices ─────────────

export interface InvLine { no: number; serviceType: string; description: string; qty: number; rate: number; net: number; vatRate: number; vat: number; passThrough: boolean; refNo?: string | null; from?: string | null; to?: string | null; days?: number | null }
export interface TradeInv {
  id: string; no: string; module: string; title: string; customerId: string; customerName: string; date?: string | null; dueDate?: string | null; status: string; statusLabel: string
  net: number; vat: number; passThrough: number; total: number; paid: number; remaining: number; overdueDays: number; sourceNos?: string | null; periodFrom?: string | null; periodTo?: string | null
  note?: string | null; createdAt: string; issuedAt?: string | null; cancelReason?: string | null; lines: InvLine[]
}
export const INV_X: XField[] = [
  { path: 'no', label: 'رقم الفاتورة' }, { path: 'title', label: 'النوع' }, { path: 'customerName', label: 'العميل' }, { path: 'sourceNos', label: 'المرجع' }, { path: 'date', label: 'التاريخ', type: 'date' },
  { path: 'dueDate', label: 'الاستحقاق', type: 'date' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'net', label: 'الصافي', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true },
  { path: 'passThrough', label: 'مصروفات مستردة', type: 'money', sum: true }, { path: 'total', label: 'الإجمالي', type: 'money', sum: true }, { path: 'paid', label: 'المحصّل', type: 'money', sum: true },
  { path: 'remaining', label: 'المتبقي', type: 'money', sum: true }, { path: 'overdueDays', label: 'أيام التأخير', type: 'int' },
]

export function InvoicesPage({ module, back }: { module: string; back: string }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? 'all'
  const qs = new URLSearchParams({ module, ...(tab === 'Draft' || tab === 'Issued' || tab === 'Cancelled' ? { status: tab } : {}), ...(tab === 'outstanding' ? { outstanding: 'true' } : {}) })
  const q = useQuery({ queryKey: ['trade', 'invoices', qs.toString()], queryFn: () => api<{ summary: { count: number; drafts: number; issued: number; collected: number; outstanding: number }; rows: TradeInv[] }>(`/api/trade/invoices?${qs}`) })
  const s = q.data?.summary
  return (
    <div className="ds-stack" data-page={`${module}-invoices`}>
      <PageHeader title="الفواتير" crumbs={[{ label: back, to: `/${module}` }]} subtitle="المسودات تُعتمد وتصدر من صاحب صلاحية الاعتماد؛ التحصيل الجزئي والكامل من صفحة الفاتورة." />
      <StatStrip label="ملخص" min={150}>
        <StatTile label="مسودات" value={s?.drafts ?? '—'} data-k="drafts" /><StatTile label="الصادرة" value={money(s?.issued)} data-k="issued" />
        <StatTile label="المحصّل" value={money(s?.collected)} tone="ok" data-k="collected" /><StatTile label="المتبقي" value={money(s?.outstanding)} tone={s?.outstanding ? 'warn' : ''} data-k="outstanding" />
      </StatStrip>
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => setSp({ tab: v }, { replace: true })} items={[{ key: 'all', label: 'الكل' }, { key: 'Draft', label: 'مسودة' }, { key: 'Issued', label: 'صادرة' }, { key: 'outstanding', label: 'غير محصلة' }, { key: 'Cancelled', label: 'ملغاة' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.rows.length ?? ''}</span><ExportButton title="الفواتير" path={`/api/trade/invoices?${qs}`} rows="rows" columns={INV_X} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/trade/invoices/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no, 'data-status': r.status })}
          empty={<EmptyState title="لا توجد فواتير." />} columns={invCols} />
      </ListCard>
    </div>
  )
}
export const invCols: Column<TradeInv>[] = [
  { key: 'no', header: 'الفاتورة', sm: 'lead', render: r => <CellText strong mainNum main={<Link to={`/trade/invoices/${r.id}`} onClick={e => e.stopPropagation()}>{r.no}</Link>} sub={r.title} /> },
  { key: 'c', header: 'العميل', render: r => <CellText main={r.customerName} sub={r.sourceNos ?? undefined} /> },
  { key: 'd', header: 'التاريخ', render: r => <CellText mainNum main={day(r.date ?? r.createdAt)} sub={r.dueDate ? `استحقاق ${day(r.dueDate)}` : undefined} subNum /> },
  { key: 't', header: 'الإجمالي', num: true, render: r => money(r.total) },
  { key: 'r', header: 'المتبقي', num: true, render: r => r.remaining ? <b>{money(r.remaining)}</b> : '—' },
  { key: 's', header: 'الحالة', render: r => <><Badge tone={TONE[r.status] ?? 'neutral'} dot>{r.statusLabel}</Badge>{r.overdueDays > 0 && <Badge tone="crit">متأخرة {r.overdueDays} يوم</Badge>}</> },
]

interface InvDetail {
  invoice: TradeInv; createdBy?: string; issuedBy?: string
  receipts: { id: string; amount: number; date: string; method?: string; ref?: string; by?: string }[]
  events: { id: string; key: string; kind: string; date: string; net: number; vat: number; total: number; lines: number; glStatus?: string; entryNo?: string; glProblem?: string }[]
  can: { issue: boolean; cancel: boolean; collect: boolean }
}
const MOD_BACK: Record<string, [string, string]> = { customs: ['التخليص الجمركي', '/customs/invoices'], shipping: ['الشحن الدولي', '/shipping/invoices'], yards: ['ساحات التخزين', '/yards/invoices'] }
const INV_FIELDS: XField[] = INV_X.map(c => ({ ...c, path: `invoice.${c.path}`, sum: undefined }))

/** One trade invoice: lines, totals (VAT and pass-through apart), receipts, accounting events; issue, cancel, partial / full collection; Excel, print and official PDF. */
export function TradeInvoiceView() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['trade', 'invoice', id], queryFn: () => api<InvDetail>(`/api/trade/invoices/${id}`) })
  const { busy, err, act } = useAct([['trade'], ['einvoicing']])
  const [mode, setMode] = useState<'' | 'collect' | 'cancel'>('')
  const d = q.data, i = d?.invoice
  if (q.isError) return <Alert tone="crit">{(q.error as Error).message}</Alert>
  if (!d || !i) return <Skeleton lines={8} h={18} />
  const [mod, list] = MOD_BACK[i.module] ?? ['الفواتير', '/']
  function collect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    act(() => post(`/api/trade/invoices/${id}/receipts`, { amount: n('amount'), date: s('date'), method: s('method'), ref: s('ref'), clientId: crypto.randomUUID() }), 'سُجّل التحصيل.', () => setMode(''))
  }
  function cancel(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s } = formOf(e)
    act(() => post(`/api/trade/invoices/${id}/cancel`, { reason: s('reason') }), 'أُلغيت الفاتورة.', () => setMode(''))
  }
  return (
    <div className="ds-stack" data-page="trade-invoice" data-no={i.no} data-status={i.status}>
      <PageHeader title={<>{i.title} <span className="num">{i.no}</span></>} crumbs={[{ label: mod, to: `/${i.module}` }, { label: 'الفواتير', to: list }]}
        chips={<Badge tone={TONE[i.status] ?? 'neutral'} dot>{i.statusLabel}</Badge>}
        actions={<>
          {d.can.issue && <Button variant="primary" icon={Send} loading={busy} onClick={() => act(() => post(`/api/trade/invoices/${id}/issue`), 'صدرت الفاتورة.')}>اعتماد وإصدار</Button>}
          {d.can.collect && <Button icon={CircleDollarSign} onClick={() => setMode(mode === 'collect' ? '' : 'collect')}>تسجيل تحصيل</Button>}
          {d.can.cancel && <Button variant="quiet" icon={Ban} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>إلغاء</Button>}
          <DocExport compact title={i.title} no={i.no} path={`/api/trade/invoices/${id}`} data={d as never} fields={INV_FIELDS} date={i.date ?? i.createdAt} pdf={`/api/trade/invoices/${id}/pdf`}
            sheets={[{ name: 'البنود', rows: 'invoice.lines', columns: [{ path: 'no', label: '#', type: 'int' }, { path: 'description', label: 'البيان' }, { path: 'qty', label: 'الكمية', type: 'number' }, { path: 'rate', label: 'السعر', type: 'money' }, { path: 'net', label: 'الصافي', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }, { path: 'passThrough', label: 'مستردة', type: 'bool' }] },
              { name: 'التحصيل', rows: 'receipts', columns: [{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'method', label: 'الطريقة' }, { path: 'ref', label: 'المرجع' }] }]} />
        </>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'collect' && <Card title="تسجيل تحصيل"><form className="sg-form" onSubmit={collect} aria-label="تحصيل">
        <Field label="المبلغ" hint={`المتبقي ${money(i.remaining)}`} required><input name="amount" type="number" min={0.01} max={i.remaining} step="0.01" defaultValue={i.remaining} required /></Field>
        <Field label="التاريخ"><input name="date" type="date" defaultValue={ksaToday()} max={ksaToday()} /></Field>
        <Field label="الطريقة"><select name="method" defaultValue="تحويل بنكي"><option>تحويل بنكي</option><option>نقدًا</option><option>شيك</option><option>سداد</option></select></Field>
        <Field label="المرجع"><input name="ref" maxLength={80} /></Field>
        <Button type="submit" variant="primary" loading={busy}>حفظ التحصيل</Button></form></Card>}
      {mode === 'cancel' && <Card title="إلغاء الفاتورة"><form className="sg-form" onSubmit={cancel} aria-label="إلغاء الفاتورة">
        <Field label="السبب" required><input name="reason" minLength={3} maxLength={300} required /></Field>
        <Button type="submit" variant="danger" loading={busy}>تأكيد الإلغاء</Button></form></Card>}
      <StatStrip label="المبالغ" min={140}>
        <StatTile label="الصافي" value={money(i.net)} data-k="net" /><StatTile label="الضريبة" value={money(i.vat)} data-k="vat" />
        <StatTile label="مصروفات مستردة" value={money(i.passThrough)} hint="تُسترد بالتكلفة بلا ضريبة" data-k="pass" /><StatTile label="الإجمالي" value={money(i.total)} data-k="total" />
        <StatTile label="المحصّل" value={money(i.paid)} tone="ok" data-k="paid" /><StatTile label="المتبقي" value={money(i.remaining)} tone={i.remaining ? 'warn' : ''} data-k="remaining" />
      </StatStrip>
      <Card title="البيانات"><FactList items={[
        { k: 'العميل', v: i.customerName }, { k: 'المرجع', v: i.sourceNos ?? '—' }, { k: 'التاريخ', v: <span className="num">{day(i.date)}</span> }, { k: 'الاستحقاق', v: <span className="num">{day(i.dueDate)}</span> },
        i.periodFrom ? { k: 'الفترة', v: <span className="num">{day(i.periodFrom)} — {day(i.periodTo)}</span> } : null,
        { k: 'أنشأها', v: d.createdBy ?? '—' }, d.issuedBy ? { k: 'اعتمدها', v: d.issuedBy } : null, i.cancelReason ? { k: 'سبب الإلغاء', v: i.cancelReason } : null, i.note ? { k: 'ملاحظة', v: i.note } : null,
      ]} /></Card>
      {i.status !== 'Draft' && <EInvoiceCard path={`/api/trade/invoices/${id}/einvoice`} />}
      <Card title="البنود" flush><div className="ds-list"><DataTable className="ds-table stack" rows={i.lines} rowKey={l => String(l.no)} rowAttrs={l => ({ 'data-line': l.serviceType })} columns={[
        { key: 'd', header: 'البيان', sm: 'lead', render: l => <CellText main={l.description} sub={l.passThrough ? 'مصروف مسترد' : l.serviceType} /> },
        { key: 'q', header: 'الكمية', num: true, render: l => l.qty },
        { key: 'r', header: 'السعر', num: true, render: l => money(l.rate) },
        { key: 'n', header: 'الصافي', num: true, render: l => money(l.net) },
        { key: 'v', header: 'الضريبة', num: true, render: l => money(l.vat) },
      ]} /></div></Card>
      <Card title="التحصيل" flush>{d.receipts.length === 0 ? <EmptyState title="لا تحصيل بعد." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.receipts} rowKey={r => r.id} columns={[
        { key: 'd', header: 'التاريخ', sm: 'lead', render: r => <span className="num">{day(r.date)}</span> }, { key: 'a', header: 'المبلغ', num: true, render: r => money(r.amount) },
        { key: 'm', header: 'الطريقة', render: r => r.method ?? '—' }, { key: 'r', header: 'المرجع', render: r => r.ref ?? '—' }, { key: 'b', header: 'بواسطة', render: r => r.by ?? '' },
      ]} /></div>}</Card>
      <Card title="الأحداث المحاسبية" sub="ما رُفع لوحدة المحاسبة (حدث واحد لكل عملية)" flush>{d.events.length === 0 ? <EmptyState title="لا أحداث بعد (المسودة لا ترحّل)." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.events} rowKey={e => e.id} rowAttrs={e => ({ 'data-event': e.kind })} columns={[
        { key: 'k', header: 'الحدث', sm: 'lead', render: e => <CellText main={EVENT_LABEL[e.kind] ?? e.kind} sub={e.key} /> }, { key: 'd', header: 'التاريخ', render: e => <span className="num">{day(e.date)}</span> },
        { key: 'n', header: 'الصافي', num: true, render: e => money(e.net) }, { key: 'v', header: 'الضريبة', num: true, render: e => money(e.vat) }, { key: 't', header: 'الإجمالي', num: true, render: e => money(e.total) },
        { key: 'g', header: 'الدفاتر', render: e => <span data-gl={e.glStatus}>{e.entryNo ? <span className="num">{e.entryNo}</span> : <span className="sub" title={e.glProblem ?? undefined}>{GL_LABEL[e.glStatus ?? ''] ?? '—'}</span>}</span> },
      ]} /></div>}</Card>
    </div>
  )
}
const GL_LABEL: Record<string, string> = { posted: 'مرحّل', 'pending-gl': 'بانتظار الدفاتر', history: 'قبل بداية الترحيل' }
export const EVENT_LABEL: Record<string, string> = { Revenue: 'إيراد', Disbursement: 'مصروف على حساب العميل', Cost: 'تكلفة', Receipt: 'تحصيل', Reversal: 'عكس قيد' }

// ───────────── statement, balances, events ─────────────

export function StatementPage({ module, back }: { module: string; back: string }) {
  const [sp, setSp] = useSearchParams()
  const cust = sp.get('customer') ?? ''
  const custs = useTradeCustomers()
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  const qs = new URLSearchParams({ customerId: cust, module, ...(from ? { from } : {}), ...(to ? { to } : {}) })
  const q = useQuery({ queryKey: ['trade', 'statement', qs.toString()], queryFn: () => api<{ customer: { name: string }; opening: number; debit: number; credit: number; closing: number; rows: { date: string; kind: string; reference: string; text: string; debit: number; credit: number; balance: number; invoiceId: string }[] }>(`/api/trade/statement?${qs}`), enabled: !!cust })
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const d = q.data
  return (
    <div className="ds-stack" data-page={`${module}-statement`}>
      <PageHeader title="كشف حساب عميل" crumbs={[{ label: back, to: `/${module}` }]} subtitle="الرصيد الافتتاحي ثم الفواتير الصادرة (مدين) والتحصيل (دائن) بالرصيد المتراكم." />
      <ListCard toolbar={<div className="ds-toolbar sg-toolbar">
        <select aria-label="العميل" value={cust} onChange={e => set('customer', e.target.value)}><option value="">اختر العميل</option>{custs.data?.map(c => <option key={c.id} value={c.id}>{c.name}{c.site ? ` — ${c.site}` : ''}</option>)}</select>
        <input type="date" aria-label="من" value={from} onChange={e => set('from', e.target.value)} /><input type="date" aria-label="إلى" value={to} onChange={e => set('to', e.target.value)} />
        {cust && <ExportButton title={`كشف حساب ${d?.customer.name ?? ''}`} path={`/api/trade/statement?${qs}`} rows="rows" filters={filterText([['العميل', d?.customer.name], ['من', from], ['إلى', to]])}
          columns={[{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'reference', label: 'المرجع' }, { path: 'text', label: 'البيان' }, { path: 'debit', label: 'مدين', type: 'money', sum: true }, { path: 'credit', label: 'دائن', type: 'money', sum: true }, { path: 'balance', label: 'الرصيد', type: 'money' }]} />}
      </div>}>
        {!cust ? <EmptyState title="اختر العميل لعرض كشف حسابه." /> : !d ? <Skeleton lines={5} h={16} /> : <>
          <StatStrip label="الكشف" min={130}><StatTile label="افتتاحي" value={money(d.opening)} data-k="opening" /><StatTile label="مدين" value={money(d.debit)} data-k="debit" /><StatTile label="دائن" value={money(d.credit)} data-k="credit" /><StatTile label="الرصيد" value={money(d.closing)} tone={d.closing > 0 ? 'warn' : 'ok'} data-k="closing" /></StatStrip>
          <DataTable className="ds-table stack" rows={d.rows} rowKey={(r, i) => `${r.reference}-${i}`} empty={<EmptyState title="لا حركات في الفترة." />} columns={[
            { key: 'd', header: 'التاريخ', render: r => <span className="num">{day(r.date)}</span> },
            { key: 't', header: 'البيان', sm: 'lead', render: r => <Link to={`/trade/invoices/${r.invoiceId}`}>{r.text}</Link> },
            { key: 'db', header: 'مدين', num: true, render: r => r.debit ? money(r.debit) : '' },
            { key: 'cr', header: 'دائن', num: true, render: r => r.credit ? money(r.credit) : '' },
            { key: 'b', header: 'الرصيد', num: true, render: r => <b>{money(r.balance)}</b> },
          ]} /></>}
      </ListCard>
    </div>
  )
}

interface Bal { customerId: string; customer: string; opening: number; invoiced: number; collected: number; balance: number; notDue: number; d1_30: number; d31_60: number; d61_90: number; d90Plus: number; openInvoices: number }
export function BalancesPage({ module, back }: { module: string; back: string }) {
  const q = useQuery({ queryKey: ['trade', 'balances', module], queryFn: () => api<{ rows: Bal[]; total: { balance: number; overdue: number } }>(`/api/trade/balances?module=${module}`) })
  const nav = useNavigate()
  return (
    <div className="ds-stack" data-page={`${module}-balances`}>
      <PageHeader title="أرصدة العملاء وأعمار الديون" crumbs={[{ label: back, to: `/${module}` }]} subtitle="الافتتاحي + الصادر − المحصّل لكل عميل، موزعًا على فترات التأخير حسب تاريخ الاستحقاق." />
      <StatStrip label="ملخص" min={150}><StatTile label="إجمالي الأرصدة" value={money(q.data?.total.balance)} data-k="balance" /><StatTile label="المتأخر" value={money(q.data?.total.overdue)} tone={q.data?.total.overdue ? 'crit' : ''} data-k="overdue" /></StatStrip>
      <ListCard toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.rows.length ?? ''}</span>
        <ExportButton title="أرصدة العملاء" path={`/api/trade/balances?module=${module}`} rows="rows" columns={[{ path: 'customer', label: 'العميل' }, { path: 'opening', label: 'افتتاحي', type: 'money', sum: true }, { path: 'invoiced', label: 'الصادر', type: 'money', sum: true }, { path: 'collected', label: 'المحصّل', type: 'money', sum: true }, { path: 'balance', label: 'الرصيد', type: 'money', sum: true }, { path: 'notDue', label: 'غير مستحق', type: 'money', sum: true }, { path: 'd1_30', label: '1–30', type: 'money', sum: true }, { path: 'd31_60', label: '31–60', type: 'money', sum: true }, { path: 'd61_90', label: '61–90', type: 'money', sum: true }, { path: 'd90Plus', label: '+90', type: 'money', sum: true }]} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.customerId} onRowClick={r => nav(`/${module}/statement?customer=${r.customerId}`)} empty={<EmptyState title="لا أرصدة." />} columns={[
          { key: 'c', header: 'العميل', sm: 'lead', render: r => <CellText strong main={r.customer} sub={`${r.openInvoices} فاتورة مفتوحة`} /> },
          { key: 'b', header: 'الرصيد', num: true, render: r => <b>{money(r.balance)}</b> },
          { key: 'n', header: 'غير مستحق', num: true, render: r => money(r.notDue) },
          { key: '1', header: '1–30', num: true, render: r => money(r.d1_30) }, { key: '2', header: '31–60', num: true, render: r => money(r.d31_60) },
          { key: '3', header: '61–90', num: true, render: r => money(r.d61_90) }, { key: '4', header: '+90', num: true, render: r => money(r.d90Plus) },
        ]} />
      </ListCard>
    </div>
  )
}

export function EventsPage({ module, back }: { module: string; back: string }) {
  const q = useQuery({ queryKey: ['trade', 'events', module], queryFn: () => api<{ id: string; key: string; kind: string; sourceType: string; sourceNo?: string; date: string; party?: string; net: number; vat: number; total: number }[]>(`/api/trade/events?module=${module}`) })
  return (
    <div className="ds-stack" data-page={`${module}-events`}>
      <PageHeader title="الأحداث المحاسبية" crumbs={[{ label: back, to: `/${module}` }]} subtitle="ما رفعته الوحدة لوحدة المحاسبة: الإيراد حسب نوع الخدمة والضريبة، المصروفات المستردة، تكاليف الوكلاء والموردين، التحصيل والعكس. لا يتكرر الحدث عند إعادة الإرسال." />
      <ListCard toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.length ?? ''}</span>
        <ExportButton title="الأحداث المحاسبية" path={`/api/trade/events?module=${module}`} columns={[{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'kind', label: 'الحدث', map: EVENT_LABEL }, { path: 'sourceNo', label: 'المستند' }, { path: 'party', label: 'الطرف' }, { path: 'net', label: 'الصافي', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }, { path: 'total', label: 'الإجمالي', type: 'money', sum: true }, { path: 'key', label: 'المفتاح' }]} /></div>}>
        <DataTable className="ds-table stack" rows={q.data} loading={q.isLoading} error={q.error} rowKey={r => r.id} rowAttrs={r => ({ 'data-event': r.kind })} empty={<EmptyState title="لا أحداث بعد." />} columns={[
          { key: 'k', header: 'الحدث', sm: 'lead', render: r => <CellText strong main={EVENT_LABEL[r.kind] ?? r.kind} sub={r.sourceNo ?? r.key} /> },
          { key: 'd', header: 'التاريخ', render: r => <span className="num">{day(r.date)}</span> }, { key: 'p', header: 'الطرف', render: r => r.party ?? '—' },
          { key: 'n', header: 'الصافي', num: true, render: r => money(r.net) }, { key: 'v', header: 'الضريبة', num: true, render: r => money(r.vat) }, { key: 't', header: 'الإجمالي', num: true, render: r => money(r.total) },
        ]} />
      </ListCard>
    </div>
  )
}

// ───────────── charges and files of a record ─────────────

export interface Charge { id: string; side: 'Revenue' | 'Disbursement' | 'Cost'; sideLabel: string; name: string; qty: number; rate: number; currency?: string | null; fxRate?: number | null; amount: number; vatable: boolean; vendorName?: string | null; ref?: string | null; status: string; statusLabel: string; voidReason?: string | null; invoiceId?: string | null; invoiceNo?: string | null; paymentRequestId?: string | null }
export interface Profit { revenue: number; cost: number; disbursements: number; recovered: number; unrecovered: number; profit: number; marginPct: number | null; invoiced: number; uninvoiced: number }

export function ProfitTiles({ p }: { p?: Profit | null }) {
  if (!p) return null
  return <StatStrip label="الربحية" min={130}>
    <StatTile label="الإيراد" value={money(p.revenue)} data-k="revenue" /><StatTile label="التكلفة" value={money(p.cost)} data-k="cost" />
    <StatTile label="الربح" value={money(p.profit)} tone={p.profit < 0 ? 'crit' : 'ok'} sub={p.marginPct == null ? 'لا إيراد بعد' : `الهامش ${p.marginPct}%`} data-k="profit" />
    <StatTile label="مصروفات على حساب العميل" value={money(p.disbursements)} sub={p.unrecovered ? `غير مستردة ${money(p.unrecovered)}` : 'مستردة'} data-k="disb" />
    <StatTile label="غير مفوتر" value={money(p.uninvoiced)} tone={p.uninvoiced ? 'warn' : ''} data-k="uninvoiced" />
  </StatStrip>
}

/** The charges of a clearance transaction or a shipment: selling (VAT), disbursements (at cost) and costs (agent / supplier), with add and void. */
export function ChargesCard({ base, charges, module, canEdit, invalidate, extra }: { base: string; charges: Charge[]; module: 'customs' | 'shipping'; canEdit: boolean; invalidate: string[][]; extra?: ReactNode }) {
  const lk = useLookups(module)
  const kind = module === 'customs' ? 'customs.charge' : 'shipping.charge'
  const vendors = [...lk.of('trade.agent'), ...(module === 'shipping' ? lk.of('shipping.line') : [])]
  const [adding, setAdding] = useState(false)
  const [side, setSide] = useState<'Revenue' | 'Disbursement' | 'Cost'>('Revenue')
  const { busy, err, act } = useAct(invalidate)
  const items = lk.of(kind)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n, b } = formOf(e)
    act(() => post(`${base}/charges`, { side, chargeTypeId: s('chargeTypeId'), name: s('name'), qty: n('qty') ?? 1, rate: n('rate') ?? 0, currency: s('currency'), fxRate: n('fxRate'), vatable: side === 'Revenue' ? b('vatable') : false, vendorId: s('vendorId'), ref: s('ref') }), 'أُضيف البند.', () => setAdding(false))
  }
  function voidIt(c: Charge) {
    const reason = prompt(`سبب إلغاء «${c.name}»`)
    if (reason && reason.trim().length >= 3) act(() => post(`${base}/charges/${c.id}/void`, { reason: reason.trim() }), 'أُلغي البند.')
  }
  return (
    <Card title="البنود المالية" sub="الإيراد (بضريبة) · المصروفات على حساب العميل (تُسترد بالتكلفة) · التكاليف (وكيل/مورد)" flush
      actions={<>{extra}{canEdit && <Button size="sm" icon={Plus} onClick={() => setAdding(!adding)}>بند</Button>}</>}>
      {adding && <form className="sg-form trade-pad" onSubmit={submit} aria-label="بند مالي">
        <Field label="النوع"><select value={side} onChange={e => setSide(e.target.value as typeof side)}><option value="Revenue">إيراد</option><option value="Disbursement">مصروف على حساب العميل</option><option value="Cost">تكلفة</option></select></Field>
        <Field label="البند"><select name="chargeTypeId" defaultValue=""><option value="">اسم حر</option>{items.map(r => <option key={r.id} value={r.id}>{r.name}{r.groupLabel ? ` (${r.groupLabel})` : ''}</option>)}</select></Field>
        <Field label="الاسم" hint="عند اختيار «اسم حر»"><input name="name" maxLength={150} /></Field>
        <Field label="الكمية"><input name="qty" type="number" min={0.001} step="any" defaultValue={1} /></Field>
        <Field label="السعر" required><input name="rate" type="number" min={0} step="any" required /></Field>
        <Field label="العملة"><input name="currency" maxLength={3} placeholder="SAR" dir="ltr" /></Field>
        <Field label="سعر الصرف"><input name="fxRate" type="number" min={0} step="any" /></Field>
        {side === 'Cost' && <LookupSelect name="vendorId" label="الوكيل / المورد" required empty="اختر" rows={vendors} />}
        <Field label="المرجع"><input name="ref" maxLength={80} /></Field>
        {side === 'Revenue' && <label className="row"><input type="checkbox" name="vatable" defaultChecked /> خاضع للضريبة</label>}
        <Button type="submit" variant="primary" loading={busy}>إضافة</Button>
      </form>}
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {charges.length === 0 ? <EmptyState title="لا بنود بعد." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={charges} rowKey={c => c.id} rowAttrs={c => ({ 'data-charge': c.side, 'data-status': c.status })} rowClass={c => c.status === 'Void' ? 'muted' : undefined} columns={[
        { key: 'n', header: 'البند', sm: 'lead', render: c => <CellText strong main={c.name} sub={[c.sideLabel, c.vendorName, c.ref].filter(Boolean).join(' · ')} /> },
        { key: 'q', header: 'الكمية × السعر', num: true, render: c => <span className="num">{c.qty} × {money(c.rate)}{c.currency && c.currency !== 'SAR' ? ` ${c.currency}` : ''}</span> },
        { key: 'a', header: 'المبلغ', num: true, render: c => <b>{money(c.amount)}</b> },
        { key: 's', header: 'الحالة', render: c => <>{c.invoiceId ? <Link to={`/trade/invoices/${c.invoiceId}`}><Badge tone="ok">{c.invoiceNo ?? c.statusLabel}</Badge></Link> : <Badge tone={TONE[c.status] ?? 'neutral'}>{c.statusLabel}</Badge>}{c.voidReason && <small> {c.voidReason}</small>}</> },
        { key: 'x', header: '', render: c => canEdit && c.status === 'Open' && !c.paymentRequestId ? <Button size="sm" variant="quiet" icon={Ban} onClick={() => voidIt(c)}>إلغاء</Button> : null },
      ]} /></div>}
    </Card>
  )
}

export interface FileRow { id: string; kind?: string | null; fileName: string; contentType: string; size: number; uploadedAt: string; url: string }
/** Files of a record (documents, gate photos): upload, open. */
export function FilesCard({ ownerType, ownerId, files, canEdit, invalidate, title = 'المرفقات', kinds }: { ownerType: string; ownerId: string; files: FileRow[]; canEdit: boolean; invalidate: string[][]; title?: string; kinds?: string[] }) {
  const { busy, err, act } = useAct(invalidate)
  const [kind, setKind] = useState(kinds?.[0] ?? '')
  async function onFile(f: File | undefined) {
    if (!f) return
    const fd = new FormData(); fd.append('ownerType', ownerType); fd.append('ownerId', ownerId); if (kind) fd.append('kind', kind); fd.append('file', f)
    await act(() => upload('/api/trade/files', fd), 'رُفع الملف.')
  }
  async function open(f: FileRow) {
    const { blobUrl } = await import('../../api')
    const u = await blobUrl(f.url); window.open(u, '_blank', 'noopener')
  }
  return (
    <Card title={title} icon={Paperclip} actions={canEdit && <label className="ds-btn sm trade-upload">{kinds && <select aria-label="نوع الملف" value={kind} onChange={e => setKind(e.target.value)} onClick={e => e.stopPropagation()}>{kinds.map(k => <option key={k}>{k}</option>)}</select>}
      <FileUp size={15} aria-hidden /> {busy ? 'جارٍ الرفع…' : 'رفع ملف'}<input type="file" hidden accept="image/*,application/pdf" onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} /></label>}>
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {files.length === 0 ? <EmptyState icon={Paperclip} title="لا ملفات." /> : <ul className="trade-files">{files.map(f => <li key={f.id} data-file={f.fileName}>
        <button type="button" className="sg-link" onClick={() => open(f)}>{f.fileName}</button><small>{f.kind ?? ''} · <DateCell iso={f.uploadedAt} /></small></li>)}</ul>}
    </Card>
  )
}

// ───────────── generic report view ─────────────

const LABELS: Record<string, string> = {
  no: 'الرقم', customer: 'العميل', customerName: 'العميل', customers: 'العملاء', stage: 'المرحلة', label: 'البند', count: 'العدد', value: 'القيمة', weighted: 'القيمة المرجحة', owner: 'المسؤول',
  revenue: 'الإيراد', cost: 'التكلفة', profit: 'الربح', marginPct: 'الهامش %', disbursements: 'مصروفات العميل', recovered: 'المسترد', unrecovered: 'غير المسترد', invoiced: 'المفوتر', uninvoiced: 'غير المفوتر',
  statusLabel: 'الحالة', stageLabel: 'المرحلة', modeLabel: 'النوع', lane: 'المسار', origin: 'من', destination: 'إلى', mode: 'النوع', shipments: 'الشحنات', teu: 'TEU', etd: 'الإقلاع', eta: 'الوصول',
  docNo: 'البوليصة', arrivalDate: 'الوصول', txns: 'المعاملات', total: 'الإجمالي', net: 'الصافي', vat: 'الضريبة', paid: 'المحصّل', remaining: 'المتبقي', date: 'التاريخ', dueDate: 'الاستحقاق',
  overdueDays: 'أيام التأخير', user: 'المستخدم', done: 'المنجز', open: 'المفتوح', overdue: 'المتأخر', reason: 'السبب', lost: 'الخسارة', segment: 'الشريحة', leads: 'العملاء المحتملون',
  converted: 'المحوّلون', rate: 'النسبة %', won: 'الربح', wonValue: 'قيمة الفوز', winRate: 'نسبة الفوز %', capacity: 'السعة', used: 'المشغول', free: 'المتاح', occupancyPct: 'الإشغال %',
  code: 'الرمز', name: 'الاسم', kind: 'النوع', days: 'الأيام', avgDays: 'متوسط الأيام', maxDays: 'أقصى مدة', items: 'الأصناف', month: 'الشهر', storage: 'التخزين', handling: 'المناولة',
  service: 'الخدمة', ref: 'المرجع', unitLabel: 'الوحدة', status: 'الحالة', gateInAt: 'الدخول', gateOutAt: 'الخروج', yard: 'الساحة', zone: 'المنطقة', containers20: 'حاويات 20', containers40: 'حاويات 40',
  pallets: 'طبليات', tons: 'أطنان', units: 'طرود', damaged: 'تالف', breached: 'تجاوز SLA', resolved: 'المحلولة', avgHours: 'متوسط الساعات', priority: 'الأولوية', category: 'التصنيف', grade: 'الدرجة',
  sector: 'القطاع', region: 'المنطقة', source: 'المصدر', group: 'المجموعة', pipeline: 'خط المبيعات', activities: 'الأنشطة', calls: 'اتصالات', visits: 'زيارات', meetings: 'اجتماعات', opportunities: 'الفرص',
  daysStored: 'أيام التخزين', unbilledStorage: 'تخزين غير مفوتر', containers: 'الحاويات', packages: 'الطرود', goods: 'البضاعة', port: 'الميناء', agent: 'الوكيل', blNo: 'البوليصة', mblNo: 'البوليصة الرئيسية',
}
const SKIP = new Set(['id', 'customerId', 'invoiceId', 'ownerId', 'userId', 'stageIndex', 'containersList', 'txnId', 'shipmentId'])
const isNum = (v: unknown) => typeof v === 'number'
type Row = Record<string, unknown>
function colsOf(rows: Row[]): { key: string; num: boolean }[] {
  const first = rows.find(r => r) ?? {}
  return Object.keys(first).filter(k => !SKIP.has(k) && !k.endsWith('Id') && (first[k] == null || typeof first[k] !== 'object')).map(k => ({ key: k, num: rows.some(r => isNum(r[k])) }))
}
const show = (v: unknown, num: boolean) => v == null ? '—' : typeof v === 'boolean' ? (v ? 'نعم' : 'لا') : num ? (Number.isInteger(v) ? n0(v as number) : money(v as number)) : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? v.slice(0, 16).replace('T', ' ') : String(v)

export interface ReportDef { name: string; title: string; text: string; period?: boolean; extra?: Record<string, string> }
/** A module report: every list in the answer as a table (headers in Arabic), totals as tiles, Excel of each list with the same numbers. */
export function ReportPage({ module, api: base, reports, back, rowLink }: { module: string; api: string; reports: ReportDef[]; back: string; rowLink?: (r: Row) => string | undefined }) {
  const { name = reports[0].name } = useParams()
  const def = reports.find(r => r.name === name) ?? reports[0]
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  const qs = new URLSearchParams({ name: def.name, ...(def.extra ?? {}), ...(def.period && from ? { from } : {}), ...(def.period && to ? { to } : {}) })
  const q = useQuery({ queryKey: [module, 'report', qs.toString()], queryFn: () => api<Row | Row[]>(`${base}?${qs}`) })
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const data = q.data
  const sections = useMemo(() => {
    if (!data) return []
    if (Array.isArray(data)) return [['rows', data as Row[]] as [string, Row[]]]
    return Object.entries(data).filter(([, v]) => Array.isArray(v) && (v as unknown[]).every(x => x && typeof x === 'object')) as [string, Row[]][]
  }, [data])
  const totals = data && !Array.isArray(data) ? Object.entries(data).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)) as [string, Row][] : []
  const scalars = data && !Array.isArray(data) ? Object.entries(data).filter(([, v]) => isNum(v)) : []
  const SEC: Record<string, string> = { rows: 'التفاصيل', byStage: 'حسب المرحلة', byOwner: 'حسب المسؤول', byStatus: 'حسب الحالة', byMode: 'حسب النوع', byCustomer: 'حسب العميل', byUser: 'حسب المستخدم', byMonth: 'حسب الشهر', byService: 'حسب الخدمة', bySource: 'حسب المصدر', buckets: 'فترات المدة', invoices: 'الفواتير', byReason: 'حسب السبب', byPriority: 'حسب الأولوية', funnel: 'المسار' }
  return (
    <div className="ds-stack" data-page={`${module}-report`} data-report={def.name}>
      <PageHeader title={def.title} crumbs={[{ label: back, to: `/${module}` }]} subtitle={def.text} />
      <div className="trade-report-nav" role="navigation" aria-label="التقارير">{reports.map(r => <Link key={r.name} to={`/${module}/reports/${r.name}`} className={r.name === def.name ? 'on' : ''}>{r.title}</Link>)}</div>
      {def.period && <div className="ds-toolbar sg-toolbar"><label>من <input type="date" value={from} onChange={e => set('from', e.target.value)} /></label><label>إلى <input type="date" value={to} onChange={e => set('to', e.target.value)} /></label></div>}
      {q.isLoading && <Skeleton lines={6} h={16} />}
      {q.isError && <Alert tone="crit">{(q.error as Error).message}</Alert>}
      {(totals.length > 0 || scalars.length > 0) && <StatStrip label="الإجماليات" min={140}>
        {scalars.map(([k, v]) => <StatTile key={k} label={LABELS[k] ?? k} value={show(v, true)} data-k={k} />)}
        {totals.flatMap(([g, o]) => Object.entries(o).filter(([, v]) => isNum(v)).map(([k, v]) => <StatTile key={`${g}.${k}`} label={LABELS[k] ?? k} value={show(v, true)} data-k={`${g}.${k}`} />))}
      </StatStrip>}
      {sections.map(([key, rows]) => {
        const cols = colsOf(rows)
        return (
          <Card key={key} title={SEC[key] ?? LABELS[key] ?? key} flush data-section={key} actions={<ExportButton title={`${def.title} — ${SEC[key] ?? key}`} path={`${base}?${qs}`} rows={Array.isArray(data) ? undefined : key}
            columns={cols.map(c => ({ path: c.key, label: LABELS[c.key] ?? c.key, type: c.num ? 'number' : undefined, sum: c.num && !/pct|rate|days|avg|index|probability/i.test(c.key) ? true : undefined }))} filters={filterText([['من', from], ['إلى', to]])} />}>
            {rows.length === 0 ? <EmptyState title="لا بيانات." /> : <div className="ds-list trade-wide"><DataTable className="ds-table stack" rows={rows} rowKey={(r, i) => String(r.id ?? i)}
              onRowClick={rowLink ? r => { const l = rowLink(r); if (l) nav(l) } : undefined}
              columns={cols.map((c, i) => ({ key: c.key, header: LABELS[c.key] ?? c.key, num: c.num, sm: i === 0 ? 'lead' as const : undefined, render: (r: Row) => show(r[c.key], c.num) }))} /></div>}
          </Card>)
      })}
    </div>
  )
}

/** Small read-only key / value card. */
export function Facts({ title, items, actions }: { title: string; items: Parameters<typeof FactList>[0]['items']; actions?: ReactNode }) {
  return <Card title={title} actions={actions}><FactList items={items} /></Card>
}
export const EditBtn = ({ onClick }: { onClick: () => void }) => <Button size="sm" variant="quiet" icon={Pencil} onClick={onClick}>تعديل</Button>
export type { Me }
