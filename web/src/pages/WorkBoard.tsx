// «لوحة عملي»: the landing page of office users. A calm page head (greeting, Gregorian + Hijri dates, how many actions wait, the main
// action), the shortcuts of my role, the KPI tiles and three small charts of the day (same look as the list pages' «ملخص»),
// then «يحتاج إجراء» as a list tabbed by kind, and «جاهزية الإسناد».
// Everything comes from the server and is filtered by my permissions there; the analytics dashboard stays one click away.
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  CalendarDays, ChartColumn, CircleCheck, ClipboardList, Clock, Eye, FileCheck, IdCard, Inbox as InboxIcon, Package, PackageCheck, Plus, Siren,
  Building, History, Star, Truck, UserRound, UserRoundCheck, Workflow, type LucideIcon,
} from 'lucide-react'
import { api, ApiError, can, type Me } from '../api'
import { useMe } from '../App'
import { ScreenChips, useFavorites, useRecent } from '../modhome'
import { WorkItemCard, type FleetRow, type Inbox, type Readiness } from '../work'
import { Card, Donut, EmptyState, InsightCard, KpiRow, RankBars, Skeleton, Tabs, type KpiTile } from '../ds'

const fmtDate = (d: Date, cal: 'gregory' | 'islamic-umalqura') =>
  new Intl.DateTimeFormat(`ar-SA-u-ca-${cal}-nu-latn`, { timeZone: 'Asia/Riyadh', weekday: cal === 'gregory' ? 'long' : undefined, day: 'numeric', month: 'long', year: 'numeric' }).format(d)

function greeting(d: Date) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: 'numeric', hourCycle: 'h23' }).format(d))
  return h < 12 ? 'صباح الخير' : 'مساء الخير'
}

/** «إجراء» with the Arabic number agreement (1, 2–10, 11+). */
const actions = (n: number) => n === 1 ? 'إجراء' : n <= 10 ? 'إجراءات' : 'إجراءً'

/** The shortcuts of my role (each one only when my permissions open that page). */
function quick(me?: Me): { to: string; label: string; icon: LucideIcon; show: boolean }[] {
  return [
    { to: '/orders?new=1', label: 'طلب عميل جديد', icon: Plus, show: can(me, 'Ops', 'Edit') },
    { to: '/dispatch', label: 'لوحة التوزيع', icon: Workflow, show: can(me, 'Ops') },
    { to: '/trips?scope=open', label: 'الرحلات المفتوحة', icon: Truck, show: can(me, 'Ops') },
    { to: '/disruptions', label: 'مركز معالجة التعثر', icon: Siren, show: can(me, 'Ops') || can(me, 'Assign') },
    { to: '/sites', label: 'تشغيل المواقع', icon: Building, show: can(me, 'Sites') },
    { to: '/fill-reports', label: 'مراجعة تقارير التعبئة', icon: FileCheck, show: can(me, 'FillReports') },
    { to: '/custody?tab=moves', label: 'حركات العهد', icon: Package, show: can(me, 'Custody', 'Edit') },
    { to: '/custody', label: 'العُهد وقطع الغيار', icon: Package, show: can(me, 'Custody') && !can(me, 'Custody', 'Edit') },
    { to: '/documents', label: 'الوثائق', icon: IdCard, show: can(me, 'Documents') || can(me, 'Ops') },
    { to: '/assign', label: 'الإسناد', icon: UserRoundCheck, show: can(me, 'Assign') },
    { to: '/my-custody', label: 'عهدتي', icon: PackageCheck, show: !!me?.driverId },
    { to: '/dashboard', label: 'لوحة التحكم', icon: ChartColumn, show: can(me, 'Ops') },
  ].filter(x => x.show)
}

function FleetList({ rows, empty }: { rows: FleetRow[]; empty: string }) {
  if (rows.length === 0) return <EmptyState icon={CircleCheck} title={empty} />
  return (
    <ul className="fleet">
      {rows.map(r => (
        <li key={r.id} className={r.ready ? 'ready' : 'blocked'} data-fleet={r.name}>
          <div className="fleet-h">
            {r.kind === 'vehicle' ? <Truck size={16} className="sub" aria-hidden /> : <UserRound size={16} className="sub" aria-hidden />}
            <Link to={r.link} className="fleet-name num">{r.name}</Link>
            {r.sub && <span className="sub num">{r.sub}</span>}
            <span className={`chip ${r.ready ? 'tone-ok' : r.blocks.some(b => b.blocking) ? 'tone-crit' : 'tone-warn'}`}><i className="dot" aria-hidden />{r.state}</span>
          </div>
          {r.pair && <div className="sub">{r.kind === 'vehicle' ? 'السائق' : 'الشاحنة'}: {r.pair}</div>}
          {r.blocks.length > 0 && (
            <ul className="blocks">
              {r.blocks.map((b, i) => (
                <li key={i} className={b.blocking ? '' : 'ov'}>
                  <span>{b.text}</span>
                  <span className="chip">يصلحه: {b.fixer}</span>
                  {b.fixLink && (b.canFix ? <Link className="btn sm fix" to={b.fixLink}>{b.fixLabel ?? 'معالجة'}</Link> : <Link className="sub" to={b.fixLink}>فتح السجل</Link>)}
                </li>))}
            </ul>)}
          {r.info.length > 0 && <div className="sub" style={{ marginTop: 4 }}>{r.info.join(' · ')}</div>}
        </li>))}
    </ul>
  )
}

export default function WorkBoard() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const kind = params.get('kind') ?? ''

  const set = (change: Record<string, string | null>) => {
    const n = new URLSearchParams(params)
    for (const [k, v] of Object.entries(change)) { if (v) n.set(k, v); else n.delete(k) }
    setParams(n, { replace: true })
  }
  const inbox = useQuery({ queryKey: ['work', 'inbox'], queryFn: () => api<Inbox>('/api/work/inbox'), refetchInterval: 60_000 })
  const ready = useQuery({ queryKey: ['work', 'readiness'], queryFn: () => api<Readiness>('/api/work/readiness'), refetchInterval: 120_000, retry: (n, e) => !(e instanceof ApiError && e.status === 403) && n < 2 })
  const [fleetTab, setFleetTab] = useState<'trucks' | 'drivers'>('trucks')
  const [onlyBlocked, setOnlyBlocked] = useState(true)
  // phones: the inbox opens on its first 8 items (CSS hides the rest until «عرض الكل»)
  const [clip, setClip] = useState(true)
  const now = new Date()
  const b = inbox.data
  // with nothing to act on, open on «الكل» so the follow-ups show
  const view = (params.get('view') ?? (b && b.act === 0 ? 'all' : 'act')) as 'act' | 'follow' | 'all'
  const late = params.get('late') === '1'
  const inView = (b?.items ?? []).filter(i => (view === 'all' || i.relation === view) && (!late || i.overdue))
  const items = inView.filter(i => !kind || i.kind === kind)
  const r = ready.data
  const fleet = r ? (fleetTab === 'trucks' ? r.trucks : r.drivers).filter(x => !onlyBlocked || !x.ready) : []
  const kinds = b ? Object.entries(b.counts) : []
  const inViewCount = (k: string) => inView.filter(i => i.kind === k).length
  const all = b?.items ?? []
  const lateN = all.filter(i => i.overdue).length
  const actOnTime = all.filter(i => i.relation === 'act' && !i.overdue).length
  const followOnTime = all.filter(i => i.relation === 'follow' && !i.overdue).length
  // the first shortcut (a new order, when I may create one) is the page's main button; the rest are the shortcut row
  const q = quick(me)
  const favs = useFavorites(me)
  const recent = useRecent(me).filter(x => x.to !== '/').slice(0, 6)
  const main = q[0]?.to === '/orders?new=1' ? q[0] : undefined
  const shortcuts = (main ? q.slice(1) : q).slice(0, 7)   // one row; every page stays in the menu
  const kpis: KpiTile[] = b ? [
    { key: 'act', icon: InboxIcon, label: 'بانتظار إجرائي', value: b.act, sub: 'عناصر عليك أنت', onClick: () => set({ view: 'act', late: null }), active: view === 'act' && !late },
    { key: 'overdue', icon: Clock, tone: 'crit', label: 'متأخرة', value: b.overdue, sub: b.overdue ? 'تجاوزت موعدها' : 'لا تأخير', onClick: () => set({ late: late ? null : '1', view: 'all' }), active: late },
    { key: 'follow', icon: Eye, label: 'أتابعها', value: b.follow, sub: 'بانتظار غيري', onClick: () => set({ view: 'follow', late: null }), active: view === 'follow' && !late },
    ...(r ? [
      { key: 'trucks', icon: Truck, tone: (r.summary.trucksBlocked ? 'warn' : 'ok') as KpiTile['tone'], label: 'شاحنات جاهزة', value: r.summary.trucksReady, unit: `/ ${r.summary.trucks}`, sub: r.summary.trucksBlocked ? `غير جاهزة ${r.summary.trucksBlocked}` : 'كلها جاهزة', onClick: () => setFleetTab('trucks') },
      { key: 'drivers', icon: UserRound, tone: (r.summary.driversBlocked ? 'warn' : 'ok') as KpiTile['tone'], label: 'سائقون جاهزون', value: r.summary.driversReady, unit: `/ ${r.summary.drivers}`, sub: r.summary.driversBlocked ? `غير جاهزين ${r.summary.driversBlocked}` : 'كلهم جاهزون', onClick: () => setFleetTab('drivers') },
    ] : []),
  ] : [{ key: 'a', label: 'بانتظار إجرائي', value: null }, { key: 'b', label: 'متأخرة', value: null }, { key: 'c', label: 'أتابعها', value: null }, { key: 'd', label: 'شاحنات جاهزة', value: null }, { key: 'e', label: 'سائقون جاهزون', value: null }]

  return (
    <div className="wb ins-vars">
      <header className="wb-top" aria-label="ملخص اليوم">
        <div className="wb-hi">
          <h1>{greeting(now)}، {me?.displayName}</h1>
          <div className="wb-dates"><CalendarDays size={15} aria-hidden /><span>{fmtDate(now, 'gregory')}</span><span aria-hidden="true">·</span><span>{fmtDate(now, 'islamic-umalqura')}</span></div>
          {b ? (
            <div className="wb-head" data-headline>
              {b.act === 0 ? <b>لا شيء ينتظرك الآن ✓</b> : <b>لديك <span className="num">{b.act}</span> {actions(b.act)}{b.overdue > 0 ? <>، منها <span className="num">{b.overdue}</span> متأخرة</> : ''}</b>}
              {b.overdue > 0 && <button type="button" className="chip tone-crit" onClick={() => set({ late: late ? null : '1', view: 'all' })}>متأخر <span className="num">{b.overdue}</span></button>}
              {b.follow > 0 && <span className="chip tone-info">تتابع <span className="num">{b.follow}</span></span>}
            </div>) : <div className="wb-head"><Skeleton w={260} h={20} /></div>}
        </div>
        {main && <Link className="btn pri wb-main" to={main.to}><main.icon size={16} aria-hidden />{main.label}</Link>}
      </header>

      {shortcuts.length > 0 && (
        <div className="wb-quick" role="group" aria-label="اختصارات">
          {shortcuts.map(q => <Link key={q.to} to={q.to}><span className="wb-q-i"><q.icon size={17} aria-hidden /></span><span>{q.label}</span></Link>)}
        </div>)}

      {(favs.screens.length > 0 || recent.length > 0) && (
        <div className="wb-favs">
          {favs.screens.length > 0 && <section aria-label="المفضلة" data-strip="favorites"><h2 className="wb-favs-h"><Star size={15} aria-hidden /> المفضلة</h2><ScreenChips screens={favs.screens} me={me} label="الشاشات المفضلة" /></section>}
          {recent.length > 0 && <section aria-label="آخر الشاشات" data-strip="recent"><h2 className="wb-favs-h"><History size={15} aria-hidden /> آخر الشاشات <Link to="/bi#recent" className="sub">لوحة المؤشرات</Link></h2><ScreenChips screens={recent} me={me} label="آخر الشاشات" /></section>}
        </div>)}

      <KpiRow loading={!b} items={kpis} />

      {b && (
        <div className="ins-cards wb-charts">
          <InsightCard title="الإجراءات حسب النوع" meta={<span className="num">{b.total}</span>}>
            <RankBars max={5} unit="إجراء" empty="لا إجراءات مفتوحة ✓" sel={kind || undefined}
              points={kinds.map(([k, c]) => ({ key: k, label: c.label, value: c.total })).sort((x, y) => y.value - x.value)}
              onPick={k => set(k === kind ? { kind: null } : { kind: k, view: 'all', late: null })} />
          </InsightCard>
          <InsightCard title="حالة الإجراءات" meta="المتأخر أولًا">
            <Donut unit="إجراء" empty="لا إجراءات مفتوحة ✓" data={[
              { key: 'late', label: 'متأخرة', value: lateN, color: 'crit' },
              { key: 'act', label: 'عليّ في موعدها', value: actOnTime, color: 'b1' },
              { key: 'follow', label: 'أتابعها في موعدها', value: followOnTime, color: 'b3' },
            ]} onPick={k => set(k === 'late' ? { late: '1', view: 'all', kind: null } : { view: k, late: null, kind: null })} />
          </InsightCard>
          {r && <InsightCard title="جاهزية الشاحنات" meta={<>السائقون الجاهزون <span className="num">{r.summary.driversReady}/{r.summary.drivers}</span></>}>
            <Donut unit="شاحنة" data={[
              { key: 'ready', label: 'جاهزة للإسناد', value: r.summary.trucksReady, color: 'ok' },
              { key: 'blocked', label: 'غير جاهزة', value: r.summary.trucksBlocked, color: 'crit' },
            ]} onPick={() => { setFleetTab('trucks'); setOnlyBlocked(true); document.querySelector('.wb-ready')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} />
          </InsightCard>}
        </div>)}

      <div className="wb-grid">
        <Card className="wb-inbox" title="يحتاج إجراء" icon={ClipboardList} flush
          actions={<Tabs variant="seg" label="عرض" value={view} onChange={k => set({ view: k, late: null })}
            items={[{ key: 'act', label: `عليّ (${b?.act ?? 0})` }, { key: 'follow', label: `أتابعه (${b?.follow ?? 0})` }, { key: 'all', label: 'الكل' }]} />}>
          {kinds.length > 0 && (
            <div className="wb-kinds">
              <Tabs label="حسب النوع" value={kind} onChange={k => set(k === kind || !k ? { kind: null } : { kind: k, view: b!.counts[k].act === 0 ? 'all' : 'act', late: null })}
                items={[{ key: '', label: 'الكل', count: inView.length },
                  ...kinds.filter(([k]) => k === kind || inViewCount(k) > 0).map(([k, c]) => ({ key: k, label: c.label, count: inViewCount(k), crit: c.overdue > 0, attrs: { 'data-tile': k } }))]} />
            </div>)}
          {late && <div className="filter-chips" style={{ padding: '8px 18px 0' }}><span className="chip tone-crit">المتأخرة فقط</span><button type="button" className="btn sm quiet" onClick={() => set({ late: null })}>إزالة التصفية</button></div>}
          {inbox.isLoading && <div style={{ padding: 18 }}><Skeleton lines={5} h={18} gap={14} /></div>}
          {inbox.isError && <div className="err" style={{ padding: 18 }} role="alert">{(inbox.error as Error).message}</div>}
          {b && items.length === 0 && <EmptyState icon={CircleCheck} title={view === 'act' ? 'لا توجد عناصر تنتظر إجراءك.' : 'لا توجد عناصر هنا.'} text={view === 'act' && b.follow > 0 ? 'العناصر التي تتابعها في تبويب «أتابعه».' : undefined} />}
          <div className={`wi-list${clip && items.length > 8 ? ' clip' : ''}`}>{items.map(i => <WorkItemCard key={i.id} item={i} />)}</div>
          {clip && items.length > 8 && <div className="wb-more"><button type="button" className="btn sm" onClick={() => setClip(false)}>عرض الكل (<span className="num">{items.length}</span>)</button></div>}
        </Card>

        {(r || ready.isLoading) && (
          <Card className="wb-ready" title="جاهزية الإسناد" icon={UserRoundCheck}>
            {!r && <div style={{ padding: 16 }}><Skeleton lines={4} h={16} gap={12} /></div>}
            {r && <>
              <div className="wb-ready-tools">
                <Tabs variant="seg" label="الأسطول" value={fleetTab} onChange={k => setFleetTab(k as 'trucks' | 'drivers')}
                  items={[{ key: 'trucks', label: `الشاحنات (غير جاهزة ${r.summary.trucksBlocked})` }, { key: 'drivers', label: `السائقون (غير جاهزين ${r.summary.driversBlocked})` }]} />
                <label className="row sub" style={{ gap: 6 }}><input type="checkbox" checked={onlyBlocked} onChange={e => setOnlyBlocked(e.target.checked)} /> غير الجاهز فقط</label>
              </div>
              <div className="wb-fleet"><FleetList rows={fleet} empty={onlyBlocked ? 'الكل جاهز للإسناد' : 'لا توجد سجلات.'} /></div>
            </>}
          </Card>)}
      </div>
    </div>
  )
}
