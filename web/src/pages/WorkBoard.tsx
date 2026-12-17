// «لوحة عملي»: the landing page of office users. What needs me today (يحتاج إجراء), who is ready to be assigned (جاهزية الإسناد),
// and the shortcuts of my role. Everything comes from the server and is filtered by my permissions there; the analytics dashboard
// stays one click away («لوحة التحكم»).
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError, can, type Me } from '../api'
import { useMe } from '../App'
import { WorkItemCard, type FleetRow, type Inbox, type Readiness } from '../work'

const fmtDate = (d: Date, cal: 'gregory' | 'islamic-umalqura') =>
  new Intl.DateTimeFormat(`ar-SA-u-ca-${cal}-nu-latn`, { timeZone: 'Asia/Riyadh', weekday: cal === 'gregory' ? 'long' : undefined, day: 'numeric', month: 'long', year: 'numeric' }).format(d)

function greeting(d: Date) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: 'numeric', hourCycle: 'h23' }).format(d))
  return h < 12 ? 'صباح الخير' : 'مساء الخير'
}

/** The shortcuts of my role (each one only when my permissions open that page). */
function quick(me?: Me) {
  return [
    { to: '/orders', label: '+ طلب عميل', show: can(me, 'Ops', 'Edit') },
    { to: '/dispatch', label: 'لوحة التوزيع', show: can(me, 'Ops') },
    { to: '/trips?scope=open', label: 'الرحلات المفتوحة', show: can(me, 'Ops') },
    { to: '/disruptions', label: 'مركز معالجة التعثر', show: can(me, 'Ops') || can(me, 'Assign') },
    { to: '/sites', label: 'تشغيل المواقع', show: can(me, 'Sites') },
    { to: '/fill-reports', label: 'مراجعة تقارير التعبئة', show: can(me, 'FillReports') },
    { to: '/custody?tab=moves', label: 'حركات العهد', show: can(me, 'Custody', 'Edit') },
    { to: '/custody', label: 'العُهد وقطع الغيار', show: can(me, 'Custody') },
    { to: '/documents', label: 'الوثائق', show: can(me, 'Documents') || can(me, 'Ops') },
    { to: '/assign', label: 'الإسناد', show: can(me, 'Assign') },
    { to: '/my-custody', label: 'عهدتي', show: !!me?.driverId },
    { to: '/dashboard', label: 'لوحة التحكم (التحليلات)', show: can(me, 'Ops') },
  ].filter(x => x.show)
}

function FleetList({ rows, empty }: { rows: FleetRow[]; empty: string }) {
  if (rows.length === 0) return <div className="sub" style={{ padding: 14 }}>{empty}</div>
  return (
    <ul className="fleet">
      {rows.map(r => (
        <li key={r.id} className={r.ready ? 'ready' : 'blocked'} data-fleet={r.name}>
          <div className="fleet-h">
            <Link to={r.link} className="fleet-name num">{r.name}</Link>
            {r.sub && <span className="sub num">{r.sub}</span>}
            <span className={`chip ${r.ready ? 'st-Approved' : r.blocks.some(b => b.blocking) ? 'st-UnderReview' : 'st-AwaitingApproval'}`}>{r.state}</span>
            {r.pair && <span className="sub">{r.kind === 'vehicle' ? 'السائق' : 'الشاحنة'}: {r.pair}</span>}
          </div>
          {r.blocks.length > 0 && (
            <ul className="blocks">
              {r.blocks.map((b, i) => (
                <li key={i} className={b.blocking ? '' : 'ov'}>
                  <span>{b.text}</span>
                  <span className="chip">يصلحه: {b.fixer}</span>
                  {b.fixLink && (b.canFix ? <Link className="btn fix" to={b.fixLink}>{b.fixLabel ?? 'معالجة'}</Link> : <Link className="sub" to={b.fixLink}>فتح السجل</Link>)}
                </li>))}
            </ul>)}
          {r.info.length > 0 && <div className="sub">{r.info.join(' · ')}</div>}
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
  const now = new Date()
  const b = inbox.data
  // with nothing to act on, open on «الكل» so the follow-ups show
  const view = (params.get('view') ?? (b && b.act === 0 ? 'all' : 'act')) as 'act' | 'follow' | 'all'
  const items = (b?.items ?? []).filter(i => (!kind || i.kind === kind) && (view === 'all' || i.relation === view))
  const r = ready.data
  const fleet = r ? (fleetTab === 'trucks' ? r.trucks : r.drivers).filter(x => !onlyBlocked || !x.ready) : []

  return (
    <div className="wb">
      <section className="wb-hero">
        <div>
          <h1>{greeting(now)}، {me?.displayName}</h1>
          <div className="wb-dates"><span>{fmtDate(now, 'gregory')}</span><span aria-hidden="true">·</span><span>{fmtDate(now, 'islamic-umalqura')}</span></div>
        </div>
        {b && (
          <div className="wb-head" data-headline>
            {b.act === 0 ? <b>لا شيء ينتظرك الآن ✓</b> : <b>لديك <span className="num">{b.act}</span> {b.act === 1 ? 'عنصر يحتاج إجراءك' : 'عناصر تحتاج إجراءك'}</b>}
            {b.overdue > 0 && <span className="chip st-UnderReview">منها متأخر <span className="num">{b.overdue}</span></span>}
            {b.follow > 0 && <span className="chip wb-follow">تتابع <span className="num">{b.follow}</span></span>}
          </div>)}
      </section>

      <nav className="wb-quick" aria-label="اختصارات">
        {quick(me).map(q => <Link key={q.to} className="qchip" to={q.to}>{q.label}</Link>)}
        <button type="button" className="qchip" onClick={() => dispatchEvent(new CustomEvent('fuelup:palette'))}>بحث <kbd>Ctrl K</kbd></button>
      </nav>

      {b && Object.keys(b.counts).length > 0 && (
        <div className="wb-tiles" role="group" aria-label="العدّ حسب النوع">
          {Object.entries(b.counts).map(([k, c]) => (
            <button key={k} type="button" className={`wb-tile${kind === k ? ' on' : ''}${c.overdue ? ' crit' : ''}`} data-tile={k} aria-pressed={kind === k}
              onClick={() => set(kind === k ? { kind: null } : { kind: k, view: c.act === 0 ? 'all' : 'act' })}>
              <span className="wb-tile-v num">{c.total}</span>
              <span className="wb-tile-l">{c.label}</span>
              <span className="sub">{c.act > 0 ? `عليك ${c.act}` : 'متابعة'}{c.overdue ? ` · متأخر ${c.overdue}` : ''}</span>
            </button>))}
        </div>)}

      <div className="wb-grid">
        <section className="panel wb-inbox" aria-labelledby="wb-inbox-h">
          <div className="hd spread">
            <h2 id="wb-inbox-h">يحتاج إجراء</h2>
            <div className="seg" role="tablist" aria-label="عرض">
              {([['act', `عليّ (${b?.act ?? 0})`], ['follow', `أتابعه (${b?.follow ?? 0})`], ['all', 'الكل']] as const).map(([k, l]) =>
                <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => set({ view: k })}>{l}</button>)}
            </div>
          </div>
          {kind && <div className="filter-chips" style={{ padding: '0 16px' }}><span className="chip st-Loaded">{b?.counts[kind]?.label ?? kind}</span><button type="button" className="btn" style={{ padding: '2px 10px' }} onClick={() => set({ kind: null })}>إزالة التصفية</button></div>}
          {inbox.isLoading && <div className="sub" style={{ padding: 16 }}>جارٍ التحميل…</div>}
          {inbox.isError && <div className="err" style={{ padding: 16 }}>{(inbox.error as Error).message}</div>}
          {b && items.length === 0 && <div className="wb-empty">{view === 'act' ? 'لا توجد عناصر تنتظر إجراءك.' : 'لا توجد عناصر هنا.'}</div>}
          <div className="wi-list">{items.map(i => <WorkItemCard key={i.id} item={i} />)}</div>
        </section>

        {(r || ready.isLoading) && (
          <section className="panel wb-ready" aria-labelledby="wb-ready-h">
            <div className="hd spread">
              <h2 id="wb-ready-h">جاهزية الإسناد</h2>
              {r && <span className="sub num">شاحنات {r.summary.trucksReady}/{r.summary.trucks} · سائقون {r.summary.driversReady}/{r.summary.drivers}</span>}
            </div>
            {r && <>
              <div className="row" style={{ padding: '10px 16px 0' }}>
                <div className="seg" role="tablist" aria-label="الأسطول">
                  <button type="button" role="tab" aria-selected={fleetTab === 'trucks'} className={fleetTab === 'trucks' ? 'on' : ''} onClick={() => setFleetTab('trucks')}>الشاحنات (غير جاهزة {r.summary.trucksBlocked})</button>
                  <button type="button" role="tab" aria-selected={fleetTab === 'drivers'} className={fleetTab === 'drivers' ? 'on' : ''} onClick={() => setFleetTab('drivers')}>السائقون (غير جاهزين {r.summary.driversBlocked})</button>
                </div>
                <label className="row sub" style={{ gap: 6 }}><input type="checkbox" checked={onlyBlocked} onChange={e => setOnlyBlocked(e.target.checked)} style={{ width: 'auto' }} /> غير الجاهز فقط</label>
              </div>
              <FleetList rows={fleet} empty={onlyBlocked ? 'الكل جاهز للإسناد ✓' : 'لا توجد سجلات.'} />
            </>}
          </section>)}
      </div>
    </div>
  )
}
