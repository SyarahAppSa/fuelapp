// «لوحة عملي»: the landing page of office users. Brand hero (greeting, Gregorian + Hijri dates, how many actions wait, search,
// shortcuts of my role), a compact strip of counts, «يحتاج إجراء» as a list tabbed by kind, and «جاهزية الإسناد».
// Everything comes from the server and is filtered by my permissions there; the analytics dashboard stays one click away.
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  CalendarDays, ChartColumn, CircleCheck, ClipboardList, Clock, Eye, FileCheck, IdCard, Inbox as InboxIcon, Package, PackageCheck, Plus, Search, Siren,
  Building, Truck, UserRound, UserRoundCheck, Workflow, type LucideIcon,
} from 'lucide-react'
import { api, ApiError, can, type Me } from '../api'
import { useMe } from '../App'
import { WorkItemCard, type FleetRow, type Inbox, type Readiness } from '../work'
import { Card, EmptyState, Progress, Skeleton, StatStrip, StatTile, Tabs } from '../ds'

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

  return (
    <div className="wb">
      <section className="ds-hero wb-hero" aria-label="ملخص اليوم">
        <div>
          <h1>{greeting(now)}، {me?.displayName}</h1>
          <div className="wb-dates"><CalendarDays size={15} aria-hidden /><span>{fmtDate(now, 'gregory')}</span><span aria-hidden="true">·</span><span>{fmtDate(now, 'islamic-umalqura')}</span></div>
          {b ? (
            <div className="wb-head" data-headline>
              {b.act === 0 ? <b>لا شيء ينتظرك الآن ✓</b> : <b>لديك <span className="num">{b.act}</span> {actions(b.act)}{b.overdue > 0 ? <>، منها <span className="num">{b.overdue}</span> متأخرة</> : ''}</b>}
              {b.overdue > 0 && <button type="button" className="chip" style={{ border: 0, cursor: 'pointer' }} onClick={() => set({ late: late ? null : '1', view: 'all' })}>متأخر <span className="num">{b.overdue}</span></button>}
              {b.follow > 0 && <span className="chip wb-follow">تتابع <span className="num">{b.follow}</span></span>}
            </div>) : <div className="wb-head"><Skeleton w={260} h={22} /></div>}
        </div>
        <button type="button" className="wb-search" onClick={() => dispatchEvent(new CustomEvent('fuelup:palette'))}>
          <Search size={18} aria-hidden /><span>ابحث عن طلب، رحلة، شاحنة، سائق، قطعة…</span><kbd>Ctrl K</kbd>
        </button>
        <div className="wb-quick" role="group" aria-label="اختصارات">
          {quick(me).map(q => <Link key={q.to} className="ds-hero-chip" to={q.to}><q.icon size={15} aria-hidden />{q.label}</Link>)}
        </div>
      </section>

      {b && (
        <StatStrip label="ملخص الإجراءات" min={170}>
          <StatTile compact icon={InboxIcon} label="بانتظار إجرائي" value={b.act} sub="عناصر عليك أنت" onClick={() => set({ view: 'act', late: null })} active={view === 'act' && !late} data-sum="act" />
          <StatTile compact icon={Clock} tone={b.overdue ? 'crit' : ''} label="متأخرة" value={b.overdue} sub={b.overdue ? 'تجاوزت موعدها' : 'لا تأخير'} onClick={() => set({ late: late ? null : '1', view: 'all' })} active={late} data-sum="overdue" />
          <StatTile compact icon={Eye} tone="info" label="أتابعها" value={b.follow} sub="بانتظار غيري" onClick={() => set({ view: 'follow', late: null })} active={view === 'follow' && !late} data-sum="follow" />
          {r && <StatTile compact icon={Truck} tone={r.summary.trucksBlocked ? 'warn' : 'ok'} label="شاحنات جاهزة للإسناد" value={`${r.summary.trucksReady}/${r.summary.trucks}`} sub={r.summary.trucksBlocked ? `غير جاهزة ${r.summary.trucksBlocked}` : 'كلها جاهزة'} onClick={() => setFleetTab('trucks')} data-sum="trucks" />}
          {r && <StatTile compact icon={UserRound} tone={r.summary.driversBlocked ? 'warn' : 'ok'} label="سائقون جاهزون" value={`${r.summary.driversReady}/${r.summary.drivers}`} sub={r.summary.driversBlocked ? `غير جاهزين ${r.summary.driversBlocked}` : 'كلهم جاهزون'} onClick={() => setFleetTab('drivers')} data-sum="drivers" />}
        </StatStrip>)}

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
              <div className="wb-meter">
                <div><span className="sub">الشاحنات الجاهزة</span><div><b className="num">{r.summary.trucksReady}</b> <span className="sub num">/ {r.summary.trucks}</span></div>
                  <Progress total={r.summary.trucks} label={`الشاحنات الجاهزة ${r.summary.trucksReady} من ${r.summary.trucks}`} parts={[{ value: r.summary.trucksReady, color: 'var(--ok)', label: 'جاهزة' }, { value: r.summary.trucksBlocked, color: 'var(--crit)', label: 'غير جاهزة' }]} /></div>
                <div><span className="sub">السائقون الجاهزون</span><div><b className="num">{r.summary.driversReady}</b> <span className="sub num">/ {r.summary.drivers}</span></div>
                  <Progress total={r.summary.drivers} label={`السائقون الجاهزون ${r.summary.driversReady} من ${r.summary.drivers}`} parts={[{ value: r.summary.driversReady, color: 'var(--ok)', label: 'جاهزون' }, { value: r.summary.driversBlocked, color: 'var(--crit)', label: 'غير جاهزين' }]} /></div>
              </div>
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
