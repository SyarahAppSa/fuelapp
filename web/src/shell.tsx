// App shell: the grouped side menu (dark navy, icons, badges, icon rail on desktop, drawer ≤900px) and the sticky top bar
// (page context with its favourite star, unified search, notification centre, theme, user menu). Which link shows comes from the screen
// registry (screens.ts) in App.tsx; «المفضلة» lists the user's starred screens.
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell as BellIcon, CheckCheck, ChevronDown, Star, ShoppingCart, Warehouse, Wrench, CarFront, ChartColumn, LogOut, Menu, Moon, PanelRightClose, PanelRightOpen, Search, ShieldCheck, Sun, Monitor, Truck, FileCheck, Package, Settings, HardHat, Handshake, Landmark, UsersRound, Calculator, Ship, type LucideIcon } from 'lucide-react'
import { api, ksa, logout, post, type Me } from './api'
import { NAV_GROUPS } from './screens'
import { StarButton, useNotices, type NoticeItem } from './modhome'
import { Avatar, useTheme, type ThemeChoice } from './ds'

export interface NavItem { id?: string; to: string; label: string; icon: LucideIcon; group: string; show: boolean; badge?: 'disruptions' | 'inbox'; fav?: boolean }
export { NAV_GROUPS }
const FAV = 'المفضلة'
/** A group with one visible link shows that link at the top level; larger groups fold under a header (one open at a time, the
 *  current page's group opens by itself) — the menu stays a short list of sections, like the CRM. */
const GROUP_ICON: Partial<Record<string, LucideIcon>> = { 'المبيعات والعقود': Handshake, 'المشاريع': HardHat, 'المالية': Landmark, 'المحاسبة': Calculator, 'التشغيل': Truck, 'التوثيق والمطابقة': FileCheck, 'الأسطول والعهد': Package, 'الموارد البشرية': UsersRound, 'الإدارة': Settings, 'التجارة واللوجستيات': Ship,
  [FAV]: Star, 'المشتريات': ShoppingCart, 'المستودعات': Warehouse, 'الصيانة': Wrench, 'مركز الخدمة': CarFront, 'التقارير': ChartColumn }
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
  const activeGroup = groups.find(x => x.g !== FAV && x.items.some(isActive))?.g ?? null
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
            <NavLink key={l.to} to={l.to} data-fav-link={l.fav ? l.id : undefined} end={!PREFIX.includes(l.to)} title={rail ? l.label : undefined} className={() => isActive(l) ? 'active' : ''} aria-current={isActive(l) ? 'page' : undefined}>
              <l.icon size={17} aria-hidden /><span className="nav-l">{l.label}</span>
              {l.badge === 'disruptions' && <DisruptionBadge />}{l.badge === 'inbox' && <InboxBadge />}
            </NavLink>)
          if (items.length === 1 && g !== FAV) return <div className="nav-g solo" key={g}>{link(items[0])}</div>
          const Icon = GROUP_ICON[g] ?? items[0].icon
          const isOpen = openGroup === g
          return (
            <div className={`nav-g fold${isOpen ? ' open' : ''}${g !== FAV && items.some(isActive) ? ' has-active' : ''}`} key={g} data-nav-group={g === FAV ? 'favorites' : undefined} role="group" aria-labelledby={id}>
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

/**
 * «مركز الإشعارات»: what waits for my action, computed on the server from the records my permissions and the company's modules open
 * (journals to review / approve / post, vouchers, payroll runs, leave requests, purchase requests and orders, stock adjustments, stocktakes,
 * reorder alerts, due maintenance, rejected e-invoices, complaints, customs payment requests), plus my own alerts (document expiry, hand-offs…).
 * Read state is kept per user on the server; an item that changes (a new approval, a new status) comes back unread.
 */
export function Bell() {
  const { open, setOpen, ref } = usePopover()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [only, setOnly] = useState<'all' | 'unread'>('all')
  const { data, isError } = useNotices()
  const unread = data?.unread ?? 0
  const items = (data?.items ?? []).filter(n => only === 'all' || !n.read)
  const refresh = () => qc.invalidateQueries({ queryKey: ['notices'] })
  async function readAll() { await post('/api/notices/read-all'); refresh() }
  function openItem(n: NoticeItem) {
    if (!n.read) post('/api/notices/read', { keys: [n.key] }).then(refresh, () => {})
    if (n.link) { setOpen(false); nav(n.link) }
  }
  return (
    <div className="bell-wrap" ref={ref}>
      <button type="button" className="btn top-ic bell" aria-label={`الإشعارات (${unread} غير مقروء)`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        <BellIcon size={19} aria-hidden />{unread > 0 && <span className="badge num">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="pop bell-list nc" role="dialog" aria-label="مركز الإشعارات">
          <div className="pop-h"><b>الإشعارات</b>{unread > 0 && <button type="button" className="btn sm quiet nc-all" onClick={readAll}><CheckCheck size={15} aria-hidden /> تعليم الكل كمقروء</button>}</div>
          <div className="nc-tabs" role="group" aria-label="عرض">
            <button type="button" aria-pressed={only === 'all'} onClick={() => setOnly('all')}>الكل <span className="num">{data?.items.length ?? 0}</span></button>
            <button type="button" aria-pressed={only === 'unread'} onClick={() => setOnly('unread')}>غير المقروء <span className="num">{unread}</span></button>
          </div>
          <div className="nc-body">
            {(data?.groups.length ?? 0) > 0 && (
              <div className="nc-groups" aria-label="بانتظار إجرائك">
                {data!.groups.map(g => <Link key={g.kind} to={g.link} data-kind={g.kind} onClick={() => setOpen(false)}>{g.label} <b>{g.count}</b></Link>)}
              </div>)}
            {isError && <div className="err" style={{ padding: 14 }}>تعذّر تحميل الإشعارات.</div>}
            {data && items.length === 0 && <div className="ds-empty" style={{ padding: 24 }}><span className="ds-empty-ic"><BellIcon size={20} aria-hidden /></span>{only === 'unread' ? 'لا إشعارات غير مقروءة.' : 'لا توجد إشعارات.'}</div>}
            {items.map(n => (
              <button key={n.key} type="button" className={`bell-item ${n.read ? '' : 'unread'}`} data-kind={n.kind} data-key={n.key} onClick={() => openItem(n)}>
                <span className="nc-t">{n.title}</span>
                {n.text && <span className="nc-x">{n.text}</span>}
                <span className="nc-k"><i className={`nc-dot ${n.severity}`} aria-hidden />{n.kindLabel} · <span className="num">{ksa(n.at)}</span></span>
              </button>))}
          </div>
          <div className="nc-foot"><Link to="/" className="btn sm quiet" onClick={() => setOpen(false)}>لوحة عملي</Link></div>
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

export function Topbar({ context, menu, onMenu, me }: { context: { group?: string; label?: string; screen?: string }; menu: boolean; onMenu: () => void; me?: Me }) {
  return (
    <header className="topbar">
      <button type="button" className="btn top-ic menu-btn" aria-controls="side-menu" aria-expanded={menu} aria-label="القائمة" onClick={onMenu}><Menu size={20} aria-hidden /></button>
      <div className="top-ctx"><div>{context.group && <small>{context.group}</small>}<b>{context.label ?? 'فيول آب'}</b></div>
        {context.screen && context.label && <StarButton id={context.screen} title={context.label} me={me} className="top-star" />}</div>
      <div className="end">
        <button type="button" className="btn search-btn" onClick={() => dispatchEvent(new CustomEvent('fuelup:palette'))} aria-label="بحث موحّد (Ctrl+K)">
          <Search size={17} aria-hidden /> <span className="search-l">ابحث عن شاشة، طلب، رحلة، شاحنة، سائق…</span> <kbd>Ctrl K</kbd>
        </button>
        <Bell />
        <ThemeToggle />
        <UserMenu me={me} />
      </div>
    </header>
  )
}
