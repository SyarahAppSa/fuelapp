// Shared bits of the carrier / contractor / consultant portal: number formats, the period filter (KSA days, kept in the URL), the Excel button.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FileSpreadsheet } from 'lucide-react'
import { download } from '../api'
import { Button, DateFilter, useToast } from '../ds'

export const PORTAL_ROLES = ['Carrier', 'Contractor', 'Consultant'] as const
export const isPortalRole = (role?: string) => role === 'Carrier' || role === 'Contractor' || role === 'Consultant'

export const money = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const liters = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 0 })
export const qty3 = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 3 })
/** Today in Saudi Arabia (yyyy-mm-dd). */
export const ksaToday = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
export const ksaMonthStart = () => ksaToday().slice(0, 8) + '01'
/** yyyy-mm-dd → dd/mm/yyyy */
export const dmy = (d?: string | null) => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—'

/** The page's period (from / to, KSA days) kept in the URL so a refresh or a shared link shows the same numbers. Default: this month. */
export function usePeriod(defaultFrom: string = ksaMonthStart()) {
  const [sp, setSp] = useSearchParams()
  const from = sp.get('from') ?? defaultFrom
  const to = sp.get('to') ?? ksaToday()
  const set = (r: { from: string; to: string }) => { const n = new URLSearchParams(sp); n.set('from', r.from); n.set('to', r.to); setSp(n, { replace: true }) }
  const qs = `from=${from}&to=${to}`
  const label = `${dmy(from)} ← ${dmy(to)}`
  return { from, to, set, qs, label, filter: <DateFilter from={from} to={to} onChange={set} /> }
}

/** «Excel» button: downloads the server's file for the same filter as the screen. */
export function ExcelButton({ path, file }: { path: string; file: string }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  return <Button icon={FileSpreadsheet} loading={busy} data-act="excel" onClick={async () => {
    setBusy(true)
    try { await download(path, file) } catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }}>Excel</Button>
}
