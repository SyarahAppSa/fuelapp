// Small shared pieces for the operations pages.
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, blobUrl, can, type Me } from './api'
import { DEF } from './glossary'

export interface Station { id: string; name: string; type: 'Station' | 'MaysanYard' | 'Aramco'; city?: string }
export interface Vehicle { id: string; plate: string; internalNo?: string; make?: string; model?: string; year?: number; capacity: number; meterId?: string; status?: 'Active' | 'Suspended' | 'OutOfService'; statusReason?: string; carrierId?: string | null; kind?: string | null; trailerPlate?: string | null }
export interface Driver { id: string; name: string; empNo?: string; phone?: string; type: 'Aramco' | 'SmallTruck'; carrierId?: string | null }
export interface Customer { id: string; code?: string | null; name: string; project?: string; site: string; recipient?: string }
export interface Meter { id: string; serial: string; kind?: string; vehicleId?: string }

export const stationTypes = { Station: 'محطة', MaysanYard: 'حوش ميسان', Aramco: 'أرامكو' } as const
export const driverTypes = { Aramco: 'سائق أرامكو', SmallTruck: 'سائق شاحنة صغيرة' } as const

export const useStations = () => useQuery({ queryKey: ['master', 'stations'], queryFn: () => api<Station[]>('/api/master/stations') })
export const useVehicles = () => useQuery({ queryKey: ['master', 'vehicles'], queryFn: () => api<Vehicle[]>('/api/master/vehicles') })
export const useDrivers = () => useQuery({ queryKey: ['master', 'drivers'], queryFn: () => api<Driver[]>('/api/master/drivers') })
export const useCustomers = () => useQuery({ queryKey: ['master', 'customers'], queryFn: () => api<Customer[]>('/api/master/customers') })
export const useMeters = () => useQuery({ queryKey: ['master', 'meters'], queryFn: () => api<Meter[]>('/api/master/meters') })

/** Runs a server call and shows its outcome (success text, or the server's Arabic error) in one place. */
export function useAction() {
  const qc = useQueryClient()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const m = useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; ok: string }) => run(),
    onSuccess: (_d, v) => { setMsg({ ok: true, text: v.ok }); qc.invalidateQueries() },
    onError: (e) => setMsg({ ok: false, text: (e as Error).message }),
  })
  const banner = msg && <div className={msg.ok ? 'okmsg' : 'err'} role="status" style={{ margin: '10px 0' }}>{msg.text}</div>
  return { run: (run: () => Promise<unknown>, ok: string) => m.mutate({ run, ok }), busy: m.isPending, banner, clear: () => setMsg(null) }
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="fl">{label}{children}</label>
}

export function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel" style={{ marginTop: 14 }}>
      <div className="hd spread"><h3>{title}</h3>{actions}</div>
      {children}
    </section>
  )
}

/** Reads a form into a plain object; empty strings become undefined, numeric fields become numbers. */
export function formData(form: HTMLFormElement, numeric: string[] = []) {
  const out: Record<string, unknown> = {}
  new FormData(form).forEach((v, k) => {
    const s = String(v).trim()
    if (s === '') return
    out[k] = numeric.includes(k) ? Number(s) : s
  })
  return out
}

/** A small «؟» with the definition as tooltip (and as accessible name, so screen readers and tests can read it). Lives in the design system. */
export { Hint } from './ds'

/** The two definitions as a short legend under a report or the dashboard. */
export function Legend() {
  return (
    <details className="legend-box" data-glossary>
      <summary>ما معنى الأرقام؟ «{DEF.loadedVsDeliveredTitle}» و«{DEF.meterVsReceiptTitle}»</summary>
      <dl>
        <dt>{DEF.loadedVsDeliveredTitle}</dt><dd>{DEF.loadedVsDelivered}</dd>
        <dt>{DEF.meterVsReceiptTitle}</dt><dd>{DEF.meterVsReceipt}</dd>
        <dt>التوقيت</dt><dd>جميع التواريخ بتوقيت السعودية، والفترة تشمل اليوم الأول والأخير كاملين.</dd>
      </dl>
    </details>
  )
}

/** A protected attachment (photo) loaded with the viewer's own session; the object URL is released on unmount. */
export function useBlob(id?: string | null) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!id) { setUrl(null); return }
    let u: string | null = null, live = true
    blobUrl(`/api/attachments/${id}`).then(x => { u = x; if (live) setUrl(x); else URL.revokeObjectURL(x) }).catch(() => setUrl(null))
    return () => { live = false; if (u) URL.revokeObjectURL(u) }
  }, [id])
  return url
}

/** Several protected photos at once: id → object URL (filled in as they arrive). */
export function useBlobs(ids: (string | null | undefined)[]) {
  const key = ids.filter(Boolean).join(',')
  const [urls, setUrls] = useState<Record<string, string>>({})
  useEffect(() => {
    const list = key ? key.split(',') : []
    const made: string[] = []; let live = true
    setUrls({})
    list.forEach(id => blobUrl(`/api/attachments/${id}`).then(u => { made.push(u); if (live) setUrls(m => ({ ...m, [id]: u })); else URL.revokeObjectURL(u) }).catch(() => {}))
    return () => { live = false; made.forEach(u => URL.revokeObjectURL(u)) }
  }, [key])
  return urls
}

/** A driver's name that opens «ملف السائق» (/drivers/:id) for accounts that may read it (the drivers tab: Master or Ops); plain text otherwise
 *  or when the id is unknown. Clicks do not reach the row behind it. */
export function DriverLink({ id, name, className = '' }: { id?: string | null; name?: string | null; className?: string }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me'), staleTime: 60_000, retry: false }).data
  if (!name) return <span className="sub">—</span>
  const may = can(me, 'Master') || can(me, 'Ops')
  return id && may ? <Link to={`/drivers/${id}`} className={className || undefined} data-driver-link onClick={e => e.stopPropagation()}>{name}</Link> : <span className={className || undefined}>{name}</span>
}

/** A trip number that opens «صفحة الرحلة» (/trips/:id); plain text when the id is unknown. Clicks do not reach the row behind it. */
export function TripLink({ id, no, className = '' }: { id?: string | null; no?: string | null; className?: string }) {
  if (!no) return <span className="sub">—</span>
  return id ? <Link to={`/trips/${id}`} className={`num ${className}`.trim()} data-trip-link onClick={e => e.stopPropagation()}>{no}</Link> : <span className={`num ${className}`.trim()}>{no}</span>
}
