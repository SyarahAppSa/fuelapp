// «إعدادات الشركة»: time zone, currency, locale and volume unit of the company, used by the operations-cycle screens.
// Formatting uses Intl with the company's locale (Latin digits, like the rest of the dashboard) and time zone.
import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export interface CompanySettings { timeZone: string; currency: string; locale: string; volumeUnit: string; vatRate: number; unitLabel: string }
/** The seller block of «PDF رسمي»: VAT registration number, address and logo (a PNG/JPEG data URL). */
export interface CompanyProfile { vatNumber?: string | null; address?: string | null; logo?: string | null }
export interface CompanySettingsView { name: string; settings: CompanySettings; profile?: CompanyProfile; canEdit: boolean; units: string[] }

export const DEFAULT_SETTINGS: CompanySettings = { timeZone: 'Asia/Riyadh', currency: 'SAR', locale: 'ar-SA', volumeUnit: 'L', vatRate: 0.15, unitLabel: 'لتر' }

export const useCompanySettings = (enabled = true) =>
  useQuery({ queryKey: ['settings', 'company'], queryFn: () => api<CompanySettingsView>('/api/settings/company'), enabled, staleTime: 5 * 60_000 })

function safe<T>(make: () => T, fallback: () => T): T { try { return make() } catch { return fallback() } }

/** Formatters bound to the company settings. */
export function formatters(s: CompanySettings = DEFAULT_SETTINGS) {
  const num = (min: number, max: number) => safe(() => new Intl.NumberFormat(s.locale, { minimumFractionDigits: min, maximumFractionDigits: max, numberingSystem: 'latn' }),
    () => new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max }))
  const qtyF = num(0, 2), moneyF = num(2, 2), rateF = num(2, 4)
  const dt = safe(() => new Intl.DateTimeFormat(s.locale, { timeZone: s.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', numberingSystem: 'latn', calendar: 'gregory', hourCycle: 'h23' }),
    () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))
  return {
    /** 9,990 لتر */
    qty: (n?: number | null, unit = true) => (n == null ? '—' : `${qtyF.format(n)}${unit ? ' ' + s.unitLabel : ''}`),
    /** +10 / −10 (signed difference) */
    signedQty: (n?: number | null) => (n == null ? '—' : n === 0 ? '0' : (n > 0 ? '+' : '−') + qtyF.format(Math.abs(n))),
    money: (n?: number | null) => (n == null ? '—' : `${moneyF.format(n)} ${s.currency}`),
    rate: (n?: number | null) => (n == null ? '—' : `${rateF.format(n)} ${s.currency}/${s.unitLabel}`),
    /** yyyy-MM-dd HH:mm in the company's time zone (one fixed order, readable inside right-to-left text) */
    time: (iso?: string | null) => {
      if (!iso) return '—'
      const p = Object.fromEntries(dt.formatToParts(new Date(iso)).map(x => [x.type, x.value]))
      return p.year && p.month && p.day ? `${p.year}-${p.month.padStart(2, '0')}-${p.day.padStart(2, '0')} ${p.hour ?? ''}:${p.minute ?? ''}` : dt.format(new Date(iso))
    },
    settings: s,
  }
}
