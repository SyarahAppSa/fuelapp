// Client for the FuelUp API.
// Security model:
//  • The access token (10 min) lives only in memory — never in localStorage/sessionStorage, so an injected script cannot lift a stored token.
//  • The refresh token is an HttpOnly, Secure, SameSite=Strict cookie set by the server; JavaScript cannot read it.
//  • Refresh calls carry the X-FuelUp-Client header, which a cross-site page cannot send (CSRF guard).
//  • Every permission is enforced by the server; `can()` below only hides buttons for convenience.

export type TripStatus = 'WaitingLoad' | 'Loaded' | 'EnRoute' | 'Arrived' | 'Unloading' | 'AwaitingApproval' | 'Approved' | 'UnderReview' | 'Cancelled'

export interface Snapshot { driverName: string; plate: string; customerName: string; project?: string; site: string; stationName: string; meterSerial?: string }
export interface Delivery { id: string; seq: number; site: string; arrivalLocation?: string; meterBefore?: number; meterAfter?: number; received?: number; receiptNo?: string; submittedAt?: string; sealsBroken: boolean }
export interface Trip {
  id: string; no: string; status: TripStatus; createdAt: string; driverId: string; vehicleId?: string; orderId?: string; product: string; qtyRequested: number; sourceRef: string
  reviewReason?: string; resolution?: string; approvedAt?: string; snapshot?: Snapshot
  loading?: { qty: number; docNo: string; at: string; meterStart?: number; meterEnd?: number; odometer?: number }
  deliveries: Delivery[]; handovers: { toDriverId: string; ack: string; note: string }[]
}
export interface Reconciliation { loaded?: number; loadMeterQty?: number; delivered?: number; receipt?: number; unsettled?: number; meterVsReceipt?: number; tolerance: number; difference?: number; differenceFlag: boolean }
export type TripPhase = 'running' | 'upcoming' | 'awaiting' | 'stale' | 'closed'
export interface TripView { trip: Trip; reconciliation: Reconciliation; statusLabel: string; orderNo?: string; customerRef?: string; phase?: TripPhase; phaseLabel?: string; staleReason?: string }
export interface Paged<T> { items: T[]; total: number; page: number; size: number; phases?: Partial<Record<TripPhase, number>> }
/** One cause of a readiness refusal (truck status, leave, time conflict, workshop, expired document), as returned by the server. */
export interface ReadinessBlock { code: string; text: string; overridable: boolean; ref?: string; refId?: string }
export interface Me { id: string; username: string; displayName: string; role: string; driverId?: string; permissions: Record<string, 'None' | 'View' | 'Edit'>; modules?: Record<string, boolean> }

/** «وحدات النظام»: is this optional module on for the user's company (on when the server did not say). */
export const moduleOn = (me: Me | undefined, key: string) => me?.modules?.[key] !== false

export class ApiError extends Error {
  constructor(public status: number, message: string, public blocks?: ReadinessBlock[], public overridable?: boolean) { super(message) }
}

let accessToken: string | null = null
let refreshing: Promise<boolean> | null = null
const CLIENT = { 'X-FuelUp-Client': 'web' }

/** One refresh at a time; if another tab rotated the cookie a moment ago, retry once with the new cookie. */
function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: CLIENT })
      if (r.ok) { accessToken = (await r.json()).accessToken; return true }
      await new Promise(res => setTimeout(res, 800))
    }
    accessToken = null
    return false
  })().finally(() => { refreshing = null })
  return refreshing
}

async function raw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  if (!accessToken && retry) await refresh()
  const res = await fetch(path, {
    ...init, credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}), ...init.headers },
  })
  if (res.status === 401 && retry && await refresh()) return raw(path, init, false)
  return res
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await raw(path, init)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(res.status, body.error || 'تعذر تنفيذ الطلب.', body.blocks, body.overridable)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

// Fewer requests against the per-account rate limit: identical GETs share one request while it is in flight, and its answer is reused
// for a moment (pages often mount several widgets that read the same list). Any write (or upload) starts a new generation: reads
// started before it are neither joined nor reused afterwards, so a change is never hidden by an older answer.
const inflight = new Map<string, { gen: number; p: Promise<unknown> }>()
const recent = new Map<string, { at: number; gen: number; value: unknown }>()
const REUSE_MS = 2000
let generation = 0
export function clearReadCache() { generation++; recent.clear(); inflight.clear() }

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  if (method !== 'GET' || init?.body) {
    clearReadCache()
    try { return await fetchJson<T>(path, init) } finally { clearReadCache() }
  }
  const gen = generation
  const hit = recent.get(path)
  if (hit && hit.gen === gen && Date.now() - hit.at < REUSE_MS) return hit.value as T
  const running = inflight.get(path)
  if (running && running.gen === gen) return running.p as Promise<T>
  const p = fetchJson<T>(path, init).then(v => {
    if (gen === generation) { recent.set(path, { at: Date.now(), gen, value: v }); if (recent.size > 200) recent.delete(recent.keys().next().value!) }
    return v
  }).finally(() => { if (inflight.get(path)?.p === p) inflight.delete(path) })
  inflight.set(path, { gen, p })
  return p
}

export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export type LoginStep =
  | { kind: 'done' }
  | { kind: 'mfa'; mfaToken: string }
  | { kind: 'enroll'; mfaToken: string; secret: string; otpauthUri: string }

async function authPost(path: string, body: unknown) {
  const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, json.error || 'تعذر الدخول.')
  return json
}

export async function login(username: string, password: string): Promise<LoginStep> {
  clearReadCache()
  const b = await authPost('/api/auth/login', { username, password, client: 'web' })
  if (b.accessToken) { accessToken = b.accessToken; return { kind: 'done' } }
  if (b.mfaSetupRequired) return { kind: 'enroll', mfaToken: b.mfaToken, secret: b.secret, otpauthUri: b.otpauthUri }
  return { kind: 'mfa', mfaToken: b.mfaToken }
}

export async function verifyMfa(mfaToken: string, code: string) {
  accessToken = (await authPost('/api/auth/mfa', { mfaToken, code, client: 'web' })).accessToken
}

/** Returns the one-time recovery codes; they are shown once and never again. */
export async function enrollMfa(mfaToken: string, code: string): Promise<string[]> {
  const b = await authPost('/api/auth/mfa/enroll', { mfaToken, code, client: 'web' })
  accessToken = b.tokens.accessToken
  return b.recoveryCodes
}

export async function logout() {
  clearReadCache()
  await raw('/api/auth/logout', { method: 'POST' }, false).catch(() => undefined)
  accessToken = null
}

/** Loads a protected file (a photo) with the current token and returns a temporary object URL for <img>. */
export async function blobUrl(path: string): Promise<string> {
  const res = await raw(path)
  if (!res.ok) throw new ApiError(res.status, 'تعذر تحميل الصورة.')
  return URL.createObjectURL(await res.blob())
}

/** Sends a multipart form (a photo or PDF) with the current token; the browser sets the multipart content type. */
export async function upload<T>(path: string, body: FormData): Promise<T> {
  clearReadCache()
  if (!accessToken) await refresh()
  const send = () => fetch(path, { method: 'POST', credentials: 'same-origin', body, headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {} })
  let res = await send()
  if (res.status === 401 && await refresh()) res = await send()
  clearReadCache()
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error || 'تعذر رفع الملف.')
  return res.json()
}

/** The file name a server answer gives in Content-Disposition (RFC 5987 «filename*=UTF-8''…» first, then the plain «filename=»). */
export function dispositionName(cd: string | null): string | undefined {
  if (!cd) return undefined
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(cd)
  if (star) { try { return decodeURIComponent(star[2].trim().replace(/^"|"$/g, '')) } catch { /* malformed: fall through */ } }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(cd)
  return plain ? (plain[2] ?? plain[1]).trim() : undefined
}

/** Saves a blob under a name. The old helper clicked a detached link and revoked the object URL in the same tick: Firefox ignores a click
 *  on a link outside the document, and Safari / Firefox can cancel a download whose URL is revoked before it starts. The link is now attached
 *  to the page and the URL revoked a minute later. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename, rel: 'noopener' })
  a.style.display = 'none'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Downloads a server-generated file (Excel) with the current token. `filename` is the name the page knows (Arabic page + date);
 *  without it the server's Content-Disposition name is used. Returns the name the file was saved under. */
export async function download(path: string, filename?: string, headers?: Record<string, string>): Promise<string> {
  const res = await raw(path, headers ? { headers } : {})
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(res.status, body.error || (res.status === 403 ? 'ليست لديك صلاحية التنزيل.' : 'تعذر التنزيل.'))
  }
  const name = filename || dispositionName(res.headers.get('content-disposition')) || 'file'
  saveBlob(await res.blob(), name)
  return name
}

/** UI hint only. The server re-checks every permission on every request. */
export const can = (me: Me | undefined, section: string, level: 'View' | 'Edit' = 'View') => {
  const l = me?.permissions?.[section]
  return level === 'View' ? l === 'View' || l === 'Edit' : l === 'Edit'
}

export const fmt = (n?: number | null) => (n == null ? '—' : Math.round(n).toLocaleString('en-US'))
export const signed = (n?: number | null) => (n == null ? '—' : (n > 0 ? '+' : '') + Math.round(n).toLocaleString('en-US'))
export const ksa = (iso?: string) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : '—')
