// Shared types, hooks and small pieces of the logistics pages: «المبيعات والعقود» (carriers, contracts, tariffs, quotes) and
// «المالية» (driver allowances, carrier bills, operating costs, profitability). Page styles live in ds/pages-sales.css.
import './ds/pages-sales.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote } from 'lucide-react'
import { api } from './api'
import { Badge, Button, Field, Modal } from './ds'

export type Basis = 'PerLiter' | 'PerTrip'
export type Side = 'Sell' | 'Buy' | 'Allowance'

export interface Carrier {
  id: string; name: string; crNo?: string; vatNo?: string; contactName?: string; phone?: string; email?: string; services: string[]; approved: boolean; paymentDays: number
  notes?: string; isActive: boolean; trucks: number; capacity: number; drivers: number; openTrips: number
}
export interface Contract {
  id: string; no: string; customerId: string; customerName: string; title: string; from: string; to?: string; paymentDays: number; status: 'Draft' | 'Active' | 'Suspended' | 'Ended'
  statusLabel: string; supportTerms?: string; notes?: string; createdAt: string; tariffs: number; inForce: boolean
  /** project contract: has items (bill of quantities) */
  items?: number; version?: number | null; openVersion?: { no: number; status: VersionStatus; statusLabel: string } | null
  /** «أنماط التعاقد»: a bundle of N trips / litres for a period at a price, and a weekly capacity reservation split between the customer's sites */
  bundleUnit?: 'Trips' | 'Liters' | null; bundleQty?: number | null; bundleFrom?: string | null; bundleTo?: string | null; bundlePrice?: number | null
  weeklyTrips?: number | null; allocations?: { siteId: string; siteName: string; tripsPerWeek: number }[]
  /** «تعرفة الانتظار»: free minutes at each gate, then a rate per hour (customer) and optionally the carrier's */
  waitFreeMinutes?: number | null; waitRatePerHour?: number | null; waitCarrierRatePerHour?: number | null
}
export type VersionStatus = 'Draft' | 'Submitted' | 'Approved' | 'Sent' | 'Signed' | 'Superseded'
export const VERSION_TONE: Record<VersionStatus, 'neutral' | 'ok' | 'warn' | 'muted' | 'info' | 'brand'> = { Draft: 'neutral', Submitted: 'warn', Approved: 'info', Sent: 'brand', Signed: 'ok', Superseded: 'muted' }
/** A key generated once per payment dialog: the server records a re-sent payment (double click, retry) once. */
export const newClientId = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16))
export interface Tariff {
  id: string; side: Side; sideLabel: string; contractId?: string; contractNo?: string; customerId?: string; customer?: string; carrierId?: string; carrier?: string
  stationId?: string; station?: string; product?: string; vehicleKind?: string; basis: Basis; basisLabel: string; rate: number; minCharge?: number; from: string; to?: string
  isActive: boolean; valid: boolean; note?: string; createdAt: string
}
export interface Quote {
  id: string; no: string; customerId: string; customerName: string; site: string; contractId?: string; contractNo?: string; stationId?: string; stationName?: string
  type: 'Transport' | 'TransportAndSupply'; typeLabel: string; product: string; qty: number; basis: Basis; basisLabel: string; rate: number; fuelPricePerLiter?: number; estTrips: number
  amount: number; tariffId?: string; rateSource: 'tariff' | 'manual'; manualReason?: string; requestedFrom?: string; requestedTo?: string; validUntil: string
  carrierId?: string; carrierName?: string; carrierRate?: number; carrierCost?: number; margin?: number; status: QuoteStatus; statusLabel: string; notes?: string
  createdAt: string; createdBy?: string; decidedAt?: string; decidedBy?: string; decisionNote?: string; orderId?: string; orderNo?: string; convertedAt?: string
  /** «توزيع على المواقع»: the quantity split between delivery sites; each becomes its own order on conversion */
  sites?: { siteId: string; siteName: string; address?: string; qty: number; orderId?: string; orderNo?: string }[]
  /** «ربحية العرض قبل الاعتماد»: expected costs line by line (amount null = no data), transport revenue, margin; complete=false when a line has no data */
  estimate?: { lines: { label: string; amount: number | null; source: string }[]; costs: number; transportRevenue: number; margin: number; marginPct: number | null; complete: boolean }
}
export type QuoteStatus = 'Draft' | 'Approved' | 'Rejected' | 'Converted' | 'Expired'
export interface CarrierOption {
  carrierId: string | null; name: string; approved: boolean; rate: number | null; basis: string | null; cost: number | null; tariff: string | null; services?: string[]
  stats: { trucks: number; free: number; capacity: number; freeCapacity: number; availability: string }
}
export interface Lookup { found: boolean; contract: string | null; tariff: Tariff | null }

export const BASIS: Record<Basis, string> = { PerLiter: 'للتر', PerTrip: 'للرحلة' }
export const SIDES: [Side, string, string][] = [
  ['Sell', 'بيع للعميل', 'ما يدفعه العميل؛ يسعّر عروض الأسعار والطلبات.'],
  ['Buy', 'شراء من ناقل', 'ما ندفعه للناقل الخارجي؛ يظهر في مقارنة الناقلين وتكلفة الرحلة.'],
  ['Allowance', 'رد السائق', 'مستحق سائق الشركة عن الرحلة؛ تُحتسب منه «ردود السائقين».'],
]
export const SERVICES = ['نقل ديزل', 'نقل مياه', 'نقل وقود طائرات', 'حاويات', 'معدات ثقيلة', 'مواد بناء']
export const CONTRACT_STATUS: [Contract['status'], string][] = [['Draft', 'مسودة'], ['Active', 'ساري'], ['Suspended', 'موقوف'], ['Ended', 'منتهٍ']]
export const QUOTE_STATUS: [QuoteStatus, string][] = [['Draft', 'مسودة'], ['Approved', 'معتمد'], ['Converted', 'حُوِّل إلى طلب'], ['Rejected', 'مرفوض'], ['Expired', 'منتهي']]
export const QUOTE_TONE: Record<QuoteStatus, 'neutral' | 'ok' | 'brand' | 'crit' | 'muted' | 'warn'> = { Draft: 'warn', Approved: 'ok', Converted: 'brand', Rejected: 'crit', Expired: 'muted' }
export const CONTRACT_TONE: Record<Contract['status'], 'neutral' | 'ok' | 'warn' | 'muted'> = { Draft: 'neutral', Active: 'ok', Suspended: 'warn', Ended: 'muted' }

export const useCarriers = (enabled = true) => useQuery({ queryKey: ['carriers'], queryFn: () => api<Carrier[]>('/api/carriers'), enabled, retry: false })
export const useContracts = (enabled = true) => useQuery({ queryKey: ['contracts'], queryFn: () => api<Contract[]>('/api/contracts'), enabled })

const money2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const rate4 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
/** 12,345.50 (amounts are in the company currency, ريال) */
export const sr = (n?: number | null) => (n == null ? '—' : money2.format(n))
/** 0.085 */
export const rateText = (n?: number | null) => (n == null ? '—' : rate4.format(n))
/** «0.12 ر.س للتر» */
export const priceText = (rate?: number | null, basis?: Basis | string | null) => rate == null ? '—' : `${rateText(rate)} ر.س ${basis === 'PerTrip' || basis === 'للرحلة' ? 'للرحلة' : 'للتر'}`
/** Same rule as the server (TariffMatch.Price): per liter × liters, or per trip × trips; never below the minimum per trip. */
export function priceOf(basis: Basis, rate: number, qty: number, trips: number, minCharge?: number | null) {
  const t = Math.max(1, trips || 1)
  let v = basis === 'PerLiter' ? qty * rate : t * rate
  if (minCharge != null && v < minCharge * t) v = minCharge * t
  return Math.round(v * 100) / 100
}
export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null)
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date())
export const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
export const monthStart = () => today().slice(0, 8) + '01'

/** Validity of a tariff line or a contract: «سارية» / «تبدأ لاحقًا» / «منتهية» (+ dates). */
export function Validity({ from, to, active = true }: { from: string; to?: string | null; active?: boolean }) {
  const d = today()
  const state = !active ? 'off' : from > d ? 'soon' : to && to < d ? 'ended' : 'on'
  const label = { on: 'سارية', soon: 'تبدأ لاحقًا', ended: 'منتهية', off: 'موقوفة' }[state]
  const tone = { on: 'ok', soon: 'info', ended: 'muted', off: 'muted' }[state] as 'ok' | 'info' | 'muted'
  return <span className="sl-valid" data-valid={state}><Badge tone={tone} dot>{label}</Badge><span className="num sub">{from} ← {to ?? 'مفتوحة'}</span></span>
}

/** One money figure with its basis: recorded (plain) or estimated (dotted, «تقديري»), the source in the tooltip. */
export interface Figure { amount: number; basis: 'recorded' | 'estimated' | 'none'; source?: string | null }
export function Fig({ f, strong }: { f: Figure; strong?: boolean }) {
  if (f.basis === 'none') return <span className="sl-fig none" title="لا يوجد سجل ولا تقدير" data-basis="none">—</span>
  const est = f.basis === 'estimated'
  const tip = `${est ? 'تقديري' : 'مسجّل'}${f.source ? ': ' + f.source : ''}`
  return <span className={`sl-fig ${est ? 'est' : 'rec'}${strong ? ' b' : ''}`} title={tip} aria-label={`${sr(f.amount)} — ${tip}`} data-basis={f.basis} tabIndex={0}>
    <span className="num">{sr(f.amount)}</span>{est && <small>تقديري</small>}</span>
}

/** «سداد» dialog: amount (≤ remaining, partial allowed), date, method, reference, note. */
export function PayModal({ open, title, remaining, busy, onClose, onPay }: {
  open: boolean; title: ReactNode; remaining: number; busy?: boolean; onClose: () => void
  onPay: (b: { amount: number; date?: string; method?: string; ref?: string; note?: string; clientId: string }) => void
}) {
  const [clientId, setClientId] = useState(newClientId)
  // one submit per dialog: a double click would otherwise send the payment twice (the server records it once either way)
  const sent = useRef(false)
  useEffect(() => { if (open) { setClientId(newClientId()); sent.current = false } }, [open])
  useEffect(() => { if (!busy) sent.current = false }, [busy])
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [method, setMethod] = useState('تحويل بنكي')
  const [ref, setRef] = useState('')
  const [note, setNote] = useState('')
  const n = Number(amount)
  const ok = n > 0 && n <= remaining + 0.001
  const close = () => { setAmount(''); setRef(''); setNote(''); onClose() }
  return (
    <Modal open={open} onClose={close} title={title} width={460}
      actions={<><Button variant="primary" icon={Banknote} disabled={!ok} loading={busy} onClick={() => { if (sent.current) return; sent.current = true; onPay({ amount: n, date, method: method || undefined, ref: ref || undefined, note: note || undefined, clientId }) }}>تسجيل السداد</Button>
        <Button onClick={close}>إلغاء</Button></>}>
      <div className="adm-form sl-pay">
        <div className="sl-pay-left"><span>المتبقي</span><b className="num">{sr(remaining)}</b><Button size="sm" variant="quiet" onClick={() => setAmount(String(remaining))}>سداد المتبقي كاملًا</Button></div>
        <div className="adm-grid two">
          <Field label="المبلغ" required hint="يمكن السداد على دفعات." error={amount && !ok ? 'المبلغ أكبر من المتبقي أو غير صحيح.' : undefined}>
            <input type="number" name="amount" step="0.01" min={0.01} max={remaining} value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" /></Field>
          <Field label="تاريخ السداد"><input type="date" name="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
          <Field label="طريقة السداد"><select name="method" value={method} onChange={e => setMethod(e.target.value)}>{['تحويل بنكي', 'نقدًا', 'شيك', 'بطاقة'].map(m => <option key={m}>{m}</option>)}</select></Field>
          <Field label="المرجع"><input name="ref" value={ref} onChange={e => setRef(e.target.value)} maxLength={60} placeholder="رقم الحوالة أو الشيك" /></Field>
        </div>
        <Field label="ملاحظة"><input name="note" value={note} onChange={e => setNote(e.target.value)} maxLength={300} /></Field>
      </div>
    </Modal>
  )
}

/** «مدفوع / المتبقي» bar for a document. */
export function PaidBar({ total, paid }: { total: number; paid: number }) {
  const p = total > 0 ? Math.min(100, (paid / total) * 100) : 0
  return <span className="sl-paid" title={`مدفوع ${sr(paid)} من ${sr(total)}`}><span className="sl-paid-b"><i style={{ width: `${p}%` }} /></span>
    <span className="num sub">{sr(paid)} / {sr(total)}</span></span>
}
