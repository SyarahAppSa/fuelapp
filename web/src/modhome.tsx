// The shared shell pieces built on the screen registry (screens.ts, docs/UX.md): favourites (kept per user on the server), «آخر الشاشات»
// (per user, in this browser), the star button, and «الشاشة الرئيسية للوحدة» — a module's screens in the four groups with an in-module search
// and a few KPI tiles. The trade modules (/crm, /customs, /shipping, /yards) use the same home with their own tiles.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, Star, type LucideIcon } from 'lucide-react'
import { api, type Me } from './api'
import { Card, EmptyState, PageHeader, StatStrip, StatTile } from './ds'
import { Gate } from './sitegaps'
import { GROUPS, allowed, homeVisible, modDef, moduleScreens, screenById, scoreScreen, type ScreenDef } from './screens'
import './ds/pages-trade.css'
import './ds/pages-shell.css'

// ── favourites ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface FavRow { screenId: string; seq: number }
/** The user's starred screens (server), with toggle; unknown ids (a screen removed from the registry) are skipped. */
export function useFavorites(me?: Me) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['favorites', me?.id], queryFn: () => api<FavRow[]>('/api/me/favorites'), enabled: !!me, staleTime: 60_000 })
  const ids = useMemo(() => (q.data ?? []).map(f => f.screenId), [q.data])
  const screens = useMemo(() => ids.map(screenById).filter((s): s is ScreenDef => !!s && allowed(s, me)), [ids, me])
  async function toggle(id: string) {
    const on = ids.includes(id)
    qc.setQueryData<FavRow[]>(['favorites', me?.id], old => on ? (old ?? []).filter(f => f.screenId !== id) : [...(old ?? []), { screenId: id, seq: 999 }])
    try {
      const next = await api<FavRow[]>(`/api/me/favorites/${encodeURIComponent(id)}`, { method: on ? 'DELETE' : 'PUT' })
      qc.setQueryData(['favorites', me?.id], next)
    } catch (e) { qc.invalidateQueries({ queryKey: ['favorites', me?.id] }); throw e }
  }
  return { ids, screens, toggle, loading: q.isLoading }
}

/** Star toggle of one screen. */
export function StarButton({ id, title, me, className = '' }: { id: string; title: string; me?: Me; className?: string }) {
  const { ids, toggle } = useFavorites(me)
  const on = ids.includes(id)
  const [err, setErr] = useState('')
  return (
    <button type="button" className={`fav-star${on ? ' on' : ''} ${className}`.trim()} aria-pressed={on} data-fav={id}
      aria-label={on ? `إزالة «${title}» من المفضلة` : `إضافة «${title}» إلى المفضلة`} title={err || (on ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة')}
      onClick={e => { e.preventDefault(); e.stopPropagation(); setErr(''); toggle(id).catch(x => setErr((x as Error).message)) }}>
      <Star size={16} aria-hidden fill={on ? 'currentColor' : 'none'} />
    </button>
  )
}

// ── recent screens ──────────────────────────────────────────────────────────────────────────────────────────────────

const RECENT_MAX = 12
const recentKey = (me?: Me) => `fuelup:recent:${me?.id ?? ''}`
function readRecent(me?: Me): string[] {
  try { const v = JSON.parse(localStorage.getItem(recentKey(me)) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [] } catch { return [] }
}
/** Remembers the screen just opened (newest first, per user, this browser only). */
export function pushRecent(me: Me | undefined, id: string) {
  if (!me) return
  const next = [id, ...readRecent(me).filter(x => x !== id)].slice(0, RECENT_MAX)
  try { localStorage.setItem(recentKey(me), JSON.stringify(next)) } catch { /* private mode: nothing remembered */ }
  dispatchEvent(new CustomEvent('fuelup:recent'))
}
export function useRecent(me?: Me) {
  const [ids, setIds] = useState(() => readRecent(me))
  useEffect(() => {
    setIds(readRecent(me))
    const on = () => setIds(readRecent(me))
    addEventListener('fuelup:recent', on)
    return () => removeEventListener('fuelup:recent', on)
  }, [me])
  return useMemo(() => ids.map(screenById).filter((s): s is ScreenDef => !!s && allowed(s, me)), [ids, me])
}

/** Compact list of screens as links (favourites / recent), each with its star. */
export function ScreenChips({ screens, me, empty, label }: { screens: ScreenDef[]; me?: Me; empty?: ReactNode; label: string }) {
  if (!screens.length) return empty ? <div className="sub fav-empty">{empty}</div> : null
  return (
    <ul className="fav-chips" aria-label={label}>
      {screens.map(s => (
        <li key={s.id}><Link to={s.to} data-screen-id={s.id}><s.icon size={16} aria-hidden /><span>{s.title}</span></Link><StarButton id={s.id} title={s.title} me={me} /></li>
      ))}
    </ul>
  )
}

// ── module home ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * «الشاشة الرئيسية للوحدة»: the module's screens the user may open, in the four groups, with a search box (Arabic letter forms folded) and a star
 * on each screen. Groups without an open screen are left out; `tiles` sits above the search.
 */
export function ModuleHome({ module, me, tiles, title, icon, subtitle }: { module: string; me?: Me; tiles?: ReactNode; title?: string; icon?: LucideIcon; subtitle?: string }) {
  const m = modDef(module)
  const [q, setQ] = useState('')
  const screens = moduleScreens(module, me)
  const t = q.trim()
  const shown = GROUPS.map(g => ({ g, items: screens.filter(s => s.group === g.key && (!t || scoreScreen(s, t) > 0)) })).filter(x => x.items.length)
  return (
    <div className="ds-stack trade-home mod-home" data-page={`${module}-home`}>
      <PageHeader title={title ?? m?.title ?? module} icon={icon ?? m?.icon} subtitle={subtitle ?? m?.subtitle} />
      {tiles}
      <div className="trade-search"><Search size={16} aria-hidden /><input type="search" placeholder="ابحث عن شاشة…" aria-label="بحث في الشاشات" value={q} onChange={e => setQ(e.target.value)} /></div>
      {shown.length === 0 && <EmptyState icon={Search} title="لا توجد شاشة بهذا الاسم." />}
      <div className="trade-groups">
        {shown.map(({ g, items }) => (
          <Card key={g.key} title={g.label} className="trade-group" data-group={g.label}>
            <ul className="trade-screens">{items.map(s => (
              <li key={s.id} className="mh-row">
                <Link to={s.to} data-screen={s.to}><s.icon size={18} aria-hidden /><span><b>{s.title}</b>{s.text && <small>{s.text}</small>}</span></Link>
                <StarButton id={s.id} title={s.title} me={me} />
              </li>))}
            </ul>
          </Card>))}
      </div>
    </div>
  )
}

// ── tiles from the notification centre and the BI data ─────────────────────────────────────────────────────────────

export interface NoticeGroup { kind: string; label: string; module: string; count: number; link: string }
export interface NoticeItem { key: string; kind: string; kindLabel: string; module: string; title: string; text: string; link: string; severity: 'info' | 'warn' | 'crit'; at: string; read: boolean }
export interface Notices { unread: number; total: number; items: NoticeItem[]; groups: NoticeGroup[] }
export const useNotices = (enabled = true) => useQuery({ queryKey: ['notices'], queryFn: () => api<Notices>('/api/notices'), refetchInterval: 90_000, staleTime: 30_000, enabled, retry: false })

export interface Bi {
  months: string[]; asOf: string
  widgets: {
    revenueExpenses?: { source: string; sourceLabel: string; months: { key: string; a: number; b: number }[] }
    aging?: { total: number; buckets: { key: string; label: string; value: number }[] }
    topCustomers?: { key: string; label: string; value: number }[]
    tripsPerDay?: { key: string; value: number }[]
    stockValue?: { total: number; byWarehouse: { key: string; label: string; value: number }[] }
    payrollCost?: { key: string; a: number; b: number }[]
  }
}
export const useBi = (months = 6, enabled = true) => useQuery({ queryKey: ['bi', months], queryFn: () => api<Bi>(`/api/bi?months=${months}`), staleTime: 120_000, enabled, retry: false })
export const sar = (v?: number | null) => v == null ? '—' : Math.round(v).toLocaleString('en-US')

/** KPI tiles of a module home: what waits for me in this module (notification centre) and one figure from the BI data where there is one. */
export function HomeTiles({ module, me }: { module: string; me?: Me }) {
  const n = useNotices(!!me)
  const bi = useBi(6, !!me)
  const groups = (n.data?.groups ?? []).filter(g => g.module === module)
  const w = bi.data?.widgets
  const last = <T,>(a?: T[]) => a?.[a.length - 1]
  const extra: ReactNode[] = []
  if (module === 'finance' && w?.aging) extra.push(<StatTile key="aging" label="ذمم مدينة غير محصلة" value={sar(w.aging.total)} unit="ر.س" to="/aging" data-k="aging" />)
  if ((module === 'finance' || module === 'accounting') && w?.revenueExpenses) {
    const m = last(w.revenueExpenses.months)
    extra.push(<StatTile key="rev" label="إيراد الشهر" value={sar(m?.a)} unit="ر.س" sub={w.revenueExpenses.sourceLabel} to="/bi" data-k="revenue" />)
  }
  if (module === 'warehouses' && w?.stockValue) extra.push(<StatTile key="stock" label="قيمة المخزون" value={sar(w.stockValue.total)} unit="ر.س" to="/inventory/stock?tab=valuation" data-k="stock" />)
  if (module === 'payroll' && w?.payrollCost) {
    const p = [...w.payrollCost].reverse().find(x => x.a > 0)
    extra.push(<StatTile key="pay" label="آخر مسير معتمد" value={sar(p?.a)} unit="ر.س" sub={p ? `شهر ${p.key}` : 'لا مسير معتمد بعد'} to="/hr/payroll" data-k="payroll" />)
  }
  if (module === 'ops' && w?.tripsPerDay) {
    const d = last(w.tripsPerDay)
    extra.push(<StatTile key="trips" label="رحلات اليوم" value={d?.value ?? 0} sub={`${w.tripsPerDay.reduce((s, x) => s + x.value, 0)} في 30 يومًا`} to="/trips" data-k="trips" />)
  }
  if (!groups.length && !extra.length) {
    if (n.isLoading) return null
    return <StatStrip label="ملخص" min={170}><StatTile label="بانتظار إجرائك" value={0} sub="لا شيء ينتظرك في هذه الوحدة" data-k="none" /></StatStrip>
  }
  return (
    <StatStrip label="ملخص" min={170}>
      {groups.map(g => <StatTile key={g.kind} label={g.label} value={g.count} tone="warn" to={g.link} data-k={g.kind} />)}
      {extra}
    </StatStrip>
  )
}

/** /m/:module — the home page of a module; off for the company → «غير مفعّلة», nothing open to the user → back to the start. */
export function ModuleHomeRoute({ me }: { me?: Me }) {
  const { mod = '' } = useParams()
  const m = modDef(mod)
  if (!m || !m.home.startsWith('/m/')) return <Navigate to={m?.home ?? '/'} replace />
  const page = homeVisible(mod, me) ? <ModuleHome module={mod} me={me} tiles={<HomeTiles module={mod} me={me} />} /> : <Navigate to="/" replace />
  return m.on?.length ? <Gate me={me} module={m.on}>{page}</Gate> : page
}
