import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { CalendarRange, ChartColumn, Minimize2, MonitorPlay, RefreshCw } from 'lucide-react'
import { api, fmt, signed } from '../api'
import { ksaToday } from '../glossary'
import { Legend } from '../ui'
import { DateRange, Skeleton } from '../ds'
import { BoardCard, Kpi, Matrix, MiniLink, MonthBars, RankBars, StatusDonut, Trend, compact, monthName, type MatrixRow, type Point, type StatusSlice } from '../dash/board'

interface Summary {
  from: string; to: string; stationId?: string | null
  loaded: number; delivered: number; netDifference: number; netOutOfTolerance: boolean; flagged: number; loadedNotDelivered: number; operations: number; trucks: number; drivers: number
  open: number; awaitingApproval: number; underReview: number
  byStation: Point[]; byCustomer: Point[]; byDriver: Point[]; monthly: { month: string; liters: number }[]
  counts: { customers: number; stations: number; vehicles: number; drivers: number }
  byStatus: StatusSlice[]
  series: { by: 'day' | 'month'; points: { key: string; loaded: number; delivered: number; operations: number }[] }
  driverStatus: { id: string; running: number; awaitingApproval: number; underReview: number; approved: number; total: number }[]
}

const lastDay = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}` }
const addMonths = (m: string, n: number) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const isMonth = (v: string | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
/** A real calendar day yyyy-mm-dd (2026-02-30 is refused). */
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v
const isId = (v: string | null): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v)
const clock = (t: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit' }).format(new Date(t))

export default function Dashboard() {
  const now = ksaToday().slice(0, 7)
  // the period lives in the address so a link or a refresh keeps it: whole months (?from=2026-11&to=2026-11)
  // or KSA days (?from=2026-11-01&to=2026-11-15), as the report links carry them; ?station= the loading source, ?tv=1 presentation mode
  const [params, setParams] = useSearchParams()
  const pf = params.get('from'), pt = params.get('to')
  const badParam = (pf !== null && !isMonth(pf) && !isDay(pf)) || (pt !== null && !isMonth(pt) && !isDay(pt))
  const from = isDay(pf) ? pf : isMonth(pf) ? `${pf}-01` : `${now}-01`
  const to = isDay(pt) ? pt : isMonth(pt) ? lastDay(pt) : lastDay(now)
  const range = { from: from.slice(0, 7), to: to.slice(0, 7) }
  const station = isId(params.get('station')) ? params.get('station') : null
  const tv = params.get('tv') === '1'
  const put = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) { if (v == null) next.delete(k); else next.set(k, v) }
    setParams(next, { replace: true })
  }
  const setRange = (r: { from: string; to: string }) => put({ from: r.from, to: r.to })
  const wholeMonths = from.endsWith('-01') && to === lastDay(range.to)
  const qs = `from=${from}&to=${to}`
  const st = station ? `&stationId=${station}` : ''
  const { data: s, isLoading, error, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['dashboard', qs, station], queryFn: () => api<Summary>(`/api/dashboard/summary?${qs}${st}`), refetchInterval: 60_000, placeholderData: p => p,
  })
  const report = (extra = '') => `/fill-report?${qs}${st}${extra}`
  const periodText = !wholeMonths ? `${from} — ${to}` : range.from === range.to ? monthName(range.from) : `${monthName(range.from)} — ${monthName(range.to)}`

  // presentation mode: full-bleed dark board over the app (sidebar and top bar hidden), Esc leaves it
  const setTv = (on: boolean) => {
    put({ tv: on ? '1' : null })
    try { if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {}); else if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {}) } catch { /* not allowed: stays in the window */ }
  }
  useEffect(() => {
    if (!tv) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) setTv(false) }
    addEventListener('keydown', key); document.documentElement.classList.add('dv-tv-on')
    return () => { removeEventListener('keydown', key); document.documentElement.classList.remove('dv-tv-on') }
  })
  const [tick, setTick] = useState(Date.now())
  useEffect(() => { if (!tv) return; const t = setInterval(() => setTick(Date.now()), 15_000); return () => clearInterval(t) }, [tv])

  const presets = [
    { label: 'هذا الشهر', from: now, to: now },
    { label: 'الشهر السابق', from: addMonths(now, -1), to: addMonths(now, -1) },
    { label: '3 أشهر', from: addMonths(now, -2), to: now },
  ]
  const preset = wholeMonths ? presets.find(p => p.from === range.from && p.to === range.to) : undefined
  const stations = (s?.byStation ?? []).slice(0, 4)
  const stationName = s?.byStation.find(x => x.id === station)?.label

  const rows: MatrixRow[] = (s?.byDriver ?? []).map(d => {
    const m = s?.driverStatus.find(x => x.id === d.id)
    return { id: d.id!, label: d.label, loaded: d.value, running: m?.running ?? 0, awaitingApproval: m?.awaitingApproval ?? 0, underReview: m?.underReview ?? 0, approved: m?.approved ?? 0, total: m?.total ?? 0 }
  })
  const sum = (k: 'running' | 'awaitingApproval' | 'underReview' | 'approved' | 'total') => (s?.driverStatus ?? []).reduce((a, r) => a + r[k], 0)
  const delivPct = s && s.loaded ? Math.round((s.delivered / s.loaded) * 100) : null
  const allSites = <span className="dv-tag" title="لا يتأثر باختيار موقع التحميل">كل المواقع</span>

  return (
    <div className={`dv ${tv ? 'tv' : ''}`} data-board>
      <header className="dash-head dv-head">
        <div className="dv-title">
          <span className="dv-title-ic"><ChartColumn size={20} aria-hidden /></span>
          <div><h1>لوحة التحكم</h1><div className="dv-sub"><span>{periodText}</span>{stationName && <span>· {stationName}</span>}<span className="dv-sub-x">· حسب تاريخ التحميل · بتوقيت السعودية</span></div></div>
        </div>
        <div className="dv-filters">
          <div className="dv-seg" role="radiogroup" aria-label="موقع التحميل">
            <button type="button" role="radio" aria-checked={!station} className={!station ? 'on' : ''} onClick={() => put({ station: null })}>كل المواقع</button>
            {stations.map(x => <button key={x.id} type="button" role="radio" aria-checked={station === x.id} className={station === x.id ? 'on' : ''} title={x.label} onClick={() => put({ station: x.id! })}>{x.label}</button>)}
          </div>
          <div className="dv-seg" role="radiogroup" aria-label="الفترة">
            {presets.map(p => <button key={p.label} type="button" role="radio" aria-checked={preset === p} className={preset === p ? 'on' : ''} onClick={() => setRange(p)}>{p.label}</button>)}
            <details className="dv-pick">
              <summary className={preset ? '' : 'on'} aria-label="فترة أخرى"><CalendarRange size={15} aria-hidden />{!preset && <span className="num">{range.from === range.to ? range.from : `${range.from} — ${range.to}`}</span>}</summary>
              <div className="dv-pop"><DateRange type="month" from={range.from} to={range.to} max={now} onChange={setRange} /></div>
            </details>
          </div>
          <button type="button" className="dv-btn" onClick={() => setTv(!tv)} aria-pressed={tv} title={tv ? 'الخروج من وضع العرض (Esc)' : 'وضع العرض: شاشة كاملة داكنة تتحدّث كل دقيقة'}>
            {tv ? <Minimize2 size={16} aria-hidden /> : <MonitorPlay size={16} aria-hidden />}<span>{tv ? 'خروج' : 'وضع العرض'}</span>
          </button>
        </div>
      </header>
      {badParam && <div className="err" role="alert">الفترة في الرابط غير صالحة ({pf ?? '…'} إلى {pt ?? '…'})؛ اكتبها بالشكل 2026-11 أو 2026-11-01. المعروض: {from} إلى {to}.</div>}
      {error && <div className="err">{(error as Error).message}</div>}
      {isLoading && <div className="dv-kpis">{Array.from({ length: 6 }, (_, i) => <div key={i} className="dv-kpi"><Skeleton lines={2} h={18} /></div>)}</div>}

      {s && <>
        <div className="dv-kpis" role="group" aria-label="المؤشرات">
          <Kpi id="open" scope="now" live label="رحلات مفتوحة" value={fmt(s.open)} to="/trips?scope=open"
            foot={<span className="dv-fact">لم تُعتمد ولم تُلغَ</span>} />
          <Kpi id="loaded" scope="period" label="المحمّل" value={fmt(s.loaded)} unit="لتر" to={report()}
            foot={<MiniLink id="operations" scope="period" to={report()} value={fmt(s.operations)}>عملية تعبئة</MiniLink>} />
          <Kpi id="delivered" scope="period" label="المسلّم" value={fmt(s.delivered)} unit="لتر" to={report()}
            foot={<>{delivPct != null && <span className="dv-fact num">{delivPct}%</span>}<MiniLink id="loadedNotDelivered" scope="period" to={report()} value={compact(s.loadedNotDelivered)} tone={s.loadedNotDelivered ? 'warn' : ''}>لم يُفرَّغ</MiniLink></>} />
          <Kpi id="netDifference" scope="period" label="صافي الفرق" value={signed(s.netDifference)} unit="لتر" to={report()} tone={s.netOutOfTolerance ? 'crit' : ''}
            foot={s.flagged ? <span className="dv-fact is-warn"><b className="num">{s.flagged}</b> عملية خارج السماحية</span> : <span className="dv-fact is-ok">ضمن السماحية</span>} />
          <Kpi id="awaitingApproval" scope="now" live label="بانتظار الاعتماد" value={fmt(s.awaitingApproval)} to="/trips?status=AwaitingApproval" tone={s.awaitingApproval ? 'warn' : ''}
            foot={<span className="dv-fact">رحلات أنهت التفريغ</span>} />
          <Kpi id="underReview" scope="now" live label="تحت المراجعة" value={fmt(s.underReview)} to="/trips?status=UnderReview" tone={s.underReview ? 'crit' : ''}
            foot={<span className="dv-fact">فروقات تحتاج قرارًا</span>} />
        </div>

        <div className="dv-grid">
          <BoardCard id="daily" scope="period" className="dv-c-trend" title={s.series.by === 'day' ? 'الكميات اليومية' : 'الكميات الشهرية'}
            meta={<span className="dv-key"><i className="a" />المحمّل<i className="b" />المسلّم</span>}>
            <Trend points={s.series.points} by={s.series.by} link={k => s.series.by === 'day' ? `/fill-report?from=${k}&to=${k}${st}` : `/fill-report?from=${k}-01&to=${lastDay(k)}${st}`} />
          </BoardCard>

          <BoardCard id="byStatus" scope="period" title="حالات الرحلات" meta={<>{station && allSites}<span className="dv-note">حسب تاريخ الإنشاء</span></>}>
            <StatusDonut data={s.byStatus} link={x => `/trips?${qs}&dateBy=created&status=${x}`} />
          </BoardCard>

          <BoardCard id="byStation" scope="period" title="المحمّل حسب موقع التحميل" meta={station ? allSites : <span className="dv-note num">{compact(s.loaded)} لتر</span>}>
            <RankBars points={s.byStation} listClass="chart-links" sel={station} link={p => `/fill-report?${qs}&stationId=${p.id}`} empty="لا تحميل في الفترة." />
          </BoardCard>

          <BoardCard id="byDriver" scope="period" className="dv-c-mx" title="السائقون × حالة الرحلة"
            meta={<><MiniLink id="activeDrivers" scope="period" to={report()} value={fmt(s.drivers)}>سائق</MiniLink><MiniLink id="trucks" scope="period" to={report()} value={fmt(s.trucks)}>شاحنة عملت</MiniLink></>}>
            <Matrix rows={rows} link={r => report(`&driverId=${r.id}`)}
              totals={{ drivers: s.driverStatus.length, loaded: s.loaded, running: sum('running'), awaitingApproval: sum('awaitingApproval'), underReview: sum('underReview'), approved: sum('approved'), total: sum('total') }} />
          </BoardCard>

          <BoardCard id="byCustomer" scope="period" title="أعلى العملاء استلامًا" meta={<span className="dv-note">المسلّم · لتر</span>}>
            <RankBars points={s.byCustomer} rowClass="tl-row" link={p => report(`&customerId=${p.id}`)} empty="لا تسليم مسجّل في الفترة." />
          </BoardCard>

          <BoardCard id="monthly" scope="months" showScope title="المحمّل شهريًا">
            <MonthBars months={s.monthly} inPeriod={m => m >= range.from && m <= range.to} link={m => `/fill-report?from=${m}-01&to=${lastDay(m)}${st}`} />
          </BoardCard>
        </div>

        <footer className="dv-foot">
          <span className="dv-foot-g"><span className="dv-foot-l">البيانات الأساسية</span>
            <MiniLink id="vehicles" scope="now" to="/assign" value={fmt(s.counts.vehicles)}>شاحنة</MiniLink>
            <MiniLink id="drivers" scope="now" to="/assign" value={fmt(s.counts.drivers)}>سائق</MiniLink>
            <MiniLink id="customers" scope="now" to="/master" value={fmt(s.counts.customers)}>عميل وموقع</MiniLink>
            <MiniLink id="stations" scope="now" to="/master" value={fmt(s.counts.stations)}>موقع تحميل</MiniLink>
          </span>
          <Legend />
          <span className="dv-upd">
            <button type="button" className={`dv-ref ${isFetching ? 'spin' : ''}`} onClick={() => refetch()} aria-label="تحديث الآن"><RefreshCw size={13} aria-hidden /></button>
            <span>تحديث تلقائي كل دقيقة · آخر تحديث <span className="num">{clock(dataUpdatedAt || tick)}</span></span>
          </span>
        </footer>
      </>}
    </div>
  )
}
