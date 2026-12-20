// App shell: the grouped side menu (dark navy, icons, badges, icon rail on desktop, drawer ≤900px) and the sticky top bar
// (page context, unified search, notifications, theme, user menu). Who sees which link is decided in App.tsx (`navLinks`).
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell as BellIcon, ChevronDown, LogOut, Menu, Moon, PanelRightClose, PanelRightOpen, Search, ShieldCheck, Sun, Monitor, Truck, FileCheck, Package, Settings, HardHat, Handshake, Landmark, UsersRound, Calculator, Ship, type LucideIcon } from 'lucide-react'
import { api, ksa, logout, post, type Me } from './api'
import { Avatar, useTheme, type ThemeChoice } from './ds'

export interface NavItem { to: string; label: string; icon: LucideIcon; group: string; show: boolean; badge?: 'disruptions' | 'inbox' }
export const NAV_GROUPS = ['يومي', 'التقارير', 'التشغيل', 'المبيعات والعقود', 'المشاريع', 'التجارة واللوجستيات', 'التوثيق والمطابقة', 'الأسطول والعهد', 'المشتريات', 'المستودعات', 'الصيانة', 'مركز الخدمة', 'المالية', 'المحاسبة', 'الموارد البشرية', 'الموارد', 'الإدارة'] as const
/** A group with one visible link shows that link at the top level; larger groups fold under a header (one open at a time, the
 *  current page's group opens by itself) — the menu stays a short list of sections, like the CRM. */
const GROUP_ICON: Partial<Record<string, LucideIcon>> = { 'المبيعات والعقود': Handshake, 'المشاريع': HardHat, 'المالية': Landmark, 'المحاسبة': Calculator, 'التشغيل': Truck, 'التوثيق والمطابقة': FileCheck, 'الأسطول والعهد': Package, 'الموارد البشرية': UsersRound, 'الإدارة': Settings, 'التجارة واللوجستيات': Ship }
/** links whose sub-pages keep them active (/orders/123 keeps «طلبات العملاء» lit) */
const PREFIX = ['/projects/certificates', '/projects/change-orders', '/projects/contracts', '/projects/cost-centers', '/custody', '/orders', '/documents', '/fill-reports', '/loading-docs', '/sites', '/quotes', '/contracts', '/invoices', '/accounting/journal', '/accounting/vouchers', '/accounting/notes']

const ROLE_LABEL: Record<string, string> = { Admin: 'مدير النظام', OpsSupervisor: 'مشرف تشغيل', Driver: 'سائق', Storekeeper: 'أمين مستودع', Viewer: 'اطلاع', Carrier: 'ناقل (بوابة)', Contractor: 'مقاول (بوابة)', Consultant: 'استشاري (بوابة)' }
export const roleLabel = (r?: string) => (r ? ROLE_LABEL[r] ?? r : '')


/** Open disruptions not accepted yet, refreshed every two minutes. */
function DisruptionBadge() {
  const { data } = useQuery({ queryKey: ['disruptions', 'count'], queryFn: () => api<{ open: number; critical: number }>('/api/disruptions/count'), refetchInterval: 120_000 })
  if (!data?.open) return null
  return <span className="nav-badge" aria-label={`${data.open} متعثرة، ${data.critical} حرجة`}>{data.open}</span>
}
/** Items waiting for my action on «لوحة عملي» (same query as the board). */
function InboxBadge() {
  const { data } = useQuery({ queryKey: ['work', 'inbox'], queryFn: () => api<{ act: number; overdue: number }>('/api/work/inbox'), refetchInterval: 60_000, retry: false })
  if (!data?.act) return null
  return <span className={`nav-badge${data.overdue ? '' : ' soft'}`} aria-label={`${data.act} بانتظار إجرائك`}>{data.act}</span>
}

export function Sidebar({ links, open, onNavigate, rail, setRail }: { links: NavItem[]; open: boolean; onNavigate: () => void; rail: boolean; setRail: (v: boolean) => void }) {
  const groups = NAV_GROUPS.map(g => ({ g, items: links.filter(l => l.group === g) })).filter(x => x.items.length > 0)
  const navRef = useRef<HTMLElement>(null)
  const { pathname, search } = useLocation()
  // an entry with a query (e.g. /contracts?type=project) is active only with that query; its plain page then is not
  const withQuery = links.filter(l => l.to.includes('?'))
  const queryHit = (l: NavItem) => { const [p, qs] = l.to.split('?'); return pathname === p && new URLSearchParams(search).toString() === new URLSearchParams(qs).toString() }
  const isActive = (l: NavItem) => l.to.includes('?') ? queryHit(l)
    : withQuery.some(queryHit) && withQuery.some(w => w.to.split('?')[0] === l.to) ? false
    : (PREFIX.includes(l.to) ? pathname === l.to || pathname.startsWith(l.to + '/') : pathname === l.to)
  const activeGroup = groups.find(x => x.items.some(isActive))?.g ?? null
  const [openGroup, setOpenGroup] = useState<string | null>(activeGroup)
  useEffect(() => { if (activeGroup) setOpenGroup(activeGroup) }, [activeGroup])
  // the nav scrolls between the pinned brand and footer: mark hidden content above/below, keep the active entry in view
  useEffect(() => {
    const n = navRef.current; if (!n) return
    const edges = () => {
      n.classList.toggle('more-t', n.scrollTop > 2)
      n.classList.toggle('more-b', n.scrollTop + n.clientHeight < n.scrollHeight - 2)
    }
    edges(); n.addEventListener('scroll', edges, { passive: true }); window.addEventListener('resize', edges)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(edges) : null; ro?.observe(n)
    return () => { n.removeEventListener('scroll', edges); window.removeEventListener('resize', edges); ro?.disconnect() }
  }, [rail, links.length])
  useEffect(() => {
    const a = navRef.current?.querySelector<HTMLElement>('a.active')
    if (a) a.scrollIntoView({ block: 'nearest' })
  }, [pathname])
  return (
    <aside id="side-menu" className={`side${open ? ' open' : ''}`} aria-label="القائمة الرئيسية">
      <div className="side-in">
      <Link to="/" className="side-brand" onClick={onNavigate}><img src="/logo_mark.png" alt="" /><div><b>فيول آب</b><small>FULL APP</small></div></Link>
      <nav ref={navRef} onClick={e => { if ((e.target as HTMLElement).closest('a')) onNavigate() }}>
        {groups.map(({ g, items }) => {
          const id = `nav-g-${NAV_GROUPS.indexOf(g as typeof NAV_GROUPS[number])}`
          const link = (l: NavItem) => (
            <NavLink key={l.to} to={l.to} end={!PREFIX.includes(l.to)} title={rail ? l.label : undefined} className={() => isActive(l) ? 'active' : ''} aria-current={isActive(l) ? 'page' : undefined}>
              <l.icon size={17} aria-hidden /><span className="nav-l">{l.label}</span>
              {l.badge === 'disruptions' && <DisruptionBadge />}{l.badge === 'inbox' && <InboxBadge />}
            </NavLink>)
          if (items.length === 1) return <div className="nav-g solo" key={g}>{link(items[0])}</div>
          const Icon = GROUP_ICON[g] ?? items[0].icon
          const isOpen = openGroup === g
          return (
            <div className={`nav-g fold${isOpen ? ' open' : ''}${items.some(isActive) ? ' has-active' : ''}`} key={g} role="group" aria-labelledby={id}>
              <button type="button" className="nav-gh" id={id} aria-expanded={isOpen} aria-controls={`${id}-l`} title={rail ? g : undefined}
                onClick={() => setOpenGroup(isOpen ? null : g)}>
                <Icon size={17} aria-hidden /><span className="nav-l">{g}</span>
                {!isOpen && items.some(l => l.badge === 'disruptions') && <DisruptionBadge />}
                <ChevronDown size={15} className="nav-chev" aria-hidden />
              </button>
              <div className="nav-gl" id={`${id}-l`} hidden={!isOpen}>{items.map(link)}</div>
            </div>)
        })}
      </nav>
      <div className="side-foot">
        <button type="button" className="rail-t" onClick={() => setRail(!rail)} aria-label={rail ? 'توسيع القائمة' : 'طي القائمة إلى أيقونات'} title={rail ? 'توسيع القائمة' : 'طي القائمة'}>
          {rail ? <PanelRightOpen size={18} aria-hidden /> : <PanelRightClose size={18} aria-hidden />}<span className="nav-l">{rail ? 'توسيع القائمة' : 'طي القائمة'}</span>
        </button>
      </div>
      </div>
    </aside>
  )
}

interface Note { id: string; text: string; ref?: string; at: string; readAt?: string }
/** Closes a popover on outside click and Escape. */
function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const click = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('mousedown', click); addEventListener('keydown', key)
    return () => { removeEventListener('mousedown', click); removeEventListener('keydown', key) }
  }, [open])
  return { open, setOpen, ref }
}

/** Notifications of the signed-in user (document expiry alerts, fill reports to review…). A ref starting with "/" opens that record. */
export function Bell() {
  const { open, setOpen, ref } = usePopover()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api<Note[]>('/api/notifications'), refetchInterval: 120_000 })
  const unread = data?.filter(n => !n.readAt).length ?? 0
  async function markRead() { await post('/api/notifications/read-all'); qc.invalidateQueries({ queryKey: ['notifications'] }) }
  return (
    <div className="bell-wrap" ref={ref}>
      <button type="button" className="btn top-ic bell" aria-label={`الإشعارات (${unread} غير مقروء)`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <BellIcon size={19} aria-hidden />{unread > 0 && <span className="badge num">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="pop bell-list" role="dialog" aria-label="الإشعارات">
          <div className="pop-h"><b>الإشعارات</b>{unread > 0 && <button type="button" className="btn sm quiet" onClick={markRead}>تعليم الكل كمقروء</button>}</div>
          {(data ?? []).length === 0 && <div className="ds-empty" style={{ padding: 24 }}><span className="ds-empty-ic"><BellIcon size={20} aria-hidden /></span>لا توجد إشعارات.</div>}
          {data?.slice(0, 30).map(n => {
            const link = n.ref?.startsWith('/') ? n.ref : null
            return (
              <button key={n.id} className={`bell-item ${n.readAt ? '' : 'unread'}`} disabled={!link} onClick={() => { if (link) { setOpen(false); nav(link) } }}>
                <span>{n.text}</span><span className="sub num">{ksa(n.at)}</span>
              </button>)
          })}
        </div>)}
    </div>
  )
}

const THEMES: { t: ThemeChoice; label: string; icon: LucideIcon }[] = [{ t: 'light', label: 'فاتح', icon: Sun }, { t: 'dark', label: 'داكن', icon: Moon }, { t: 'system', label: 'حسب الجهاز', icon: Monitor }]
export function ThemeToggle() {
  const [t, setT, shown] = useTheme()
  const next = shown === 'dark' ? 'light' : 'dark'
  const cur = THEMES.find(x => x.t === t)!
  return <button type="button" className="btn top-ic theme-t" onClick={() => setT(next)} aria-label={`المظهر: ${cur.label} — التبديل إلى ${next === 'dark' ? 'الداكن' : 'الفاتح'}`} title="تبديل المظهر">
    {shown === 'dark' ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
  </button>
}

export function UserMenu({ me }: { me?: Me }) {
  const { open, setOpen, ref } = usePopover()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [t, setT] = useTheme()
  return (
    <div className="um-wrap" ref={ref}>
      <button type="button" className="um-btn" aria-expanded={open} aria-haspopup="menu" aria-label={`حساب ${me?.displayName ?? ''}`} onClick={() => setOpen(!open)}>
        <Avatar name={me?.displayName} size={34} />
        <span className="um-n"><b>{me?.displayName ?? '…'}</b><small>{roleLabel(me?.role)}</small></span>
        <ChevronDown size={15} aria-hidden className="sub" />
      </button>
      {open && (
        <div className="pop um-list" role="menu">
          <div className="um-head"><Avatar name={me?.displayName} size={38} /><div><b>{me?.displayName}</b><div className="sub">{roleLabel(me?.role)} · <span className="num">{me?.username}</span></div></div></div>
          <Link role="menuitem" to="/security" onClick={() => setOpen(false)}><ShieldCheck size={17} aria-hidden /> الأمان وجلسات الدخول</Link>
          <div className="seg" role="radiogroup" aria-label="المظهر" style={{ margin: '6px 10px', display: 'flex' }}>
            {THEMES.map(x => <button key={x.t} type="button" role="radio" aria-checked={t === x.t} className={t === x.t ? 'on' : ''} onClick={() => setT(x.t)} style={{ flex: 1 }}>{x.label}</button>)}
          </div>
          <button type="button" role="menuitem" className="um-i um-out" onClick={async () => { await logout(); qc.clear(); nav('/login') }}><LogOut size={17} aria-hidden /> خروج</button>
        </div>)}
    </div>
  )
}

export function Topbar({ context, menu, onMenu, me }: { context: { group?: string; label?: string }; menu: boolean; onMenu: () => void; me?: Me }) {
  return (
    <header className="topbar">
      <button type="button" className="btn top-ic menu-btn" aria-controls="side-menu" aria-expanded={menu} aria-label="القائمة" onClick={onMenu}><Menu size={20} aria-hidden /></button>
      <div className="top-ctx">{context.group && <small>{context.group}</small>}<b>{context.label ?? 'فيول آب'}</b></div>
      <div className="end">
        <button type="button" className="btn search-btn" onClick={() => dispatchEvent(new CustomEvent('fuelup:palette'))} aria-label="بحث موحّد (Ctrl+K)">
          <Search size={17} aria-hidden /> <span className="search-l">ابحث عن طلب، رحلة، شاحنة، سائق…</span> <kbd>Ctrl K</kbd>
        </button>
        <Bell />
        <ThemeToggle />
        <UserMenu me={me} />
      </div>
    </header>
  )
}
