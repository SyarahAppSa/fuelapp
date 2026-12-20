// «تشغيل الموقع»: one customer site on one page — its tanks (book balance vs the sensor, usage, days of cover, the projected time it falls under
// its safety level against the next confirmed arrival), the incoming shipments with who acts next, the recipients, the open approvals, the tank
// ledger (issue / transfer / count, counts linked to the last receipt) and the cost per unit. Every alert states its reason and the action available.
// «المواقع»: the list of sites with their tanks.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, Banknote, Building,  ChevronLeft, CircleCheck, ClipboardCheck, ClipboardList, Clock, Coins, Fuel, History, Info, Minus, Radio, Scale, Siren, TriangleExclamationPoint, Truck, UsersRound, Wallet } from 'lucide-react'
import { api, moduleOn, post } from '../api'
import { useMe } from '../App'
import { SiteReturnables } from './Returnables'
import { useAction } from '../ui'
import { DEFAULT_SETTINGS, formatters, type CompanySettings } from '../company'
import { DayChart, DocExport, Donut, ExportButton, InsightBand, InsightCard, RankBars, filterText, type XField, type XSheet } from '../ds'
import SiteConsumption from './SiteConsumption'
import { AsidePanel, Badge, Button, Card, CellText, Collapsible, DataTable, DetailLayout, EmptyState, FactList, Field, LevelBar, ListCard, Modal, PageHeader, SearchInput, Skeleton, StatusChip, StatusTabs, Tabs, TankGauge, TimeAxis, Toolbar, clockText, type Column } from '../ds'

interface TankRow {
  id: string; name: string; product: string; capacity: number; safetyLevel: number; balance: number; isActive: boolean; pct: number
  sensor: { id: string; reading?: number | null; at?: string | null; atText: string; diff?: number | null; stale: boolean } | null
  plannedDaily: number; actualDaily?: number | null; actualDays: number; rate: number; rateBasis: string; daysOfCover?: number | null
  belowSafetyAt?: string | null; belowSafetyText: string; emptyAt?: string | null; emptyText: string
  nextArrival: { tripId: string; tripNo: string; at?: string; atText: string; basis: string; qty: number; late: boolean } | null; incomingQty: number
}
type Action =
  | { kind: 'disruption'; label: string; tripId: string; allowed: boolean }
  | { kind: 'order'; label: string; allowed: boolean; prefill: { customerId: string; tankId: string; priority: string; qty: number; requestedTo?: string | null; notes: string } }
  | { kind: 'count'; label: string; tankId: string; allowed: boolean }
interface Alert { level: 'critical' | 'warning' | 'info'; code: string; tankId?: string; tripId?: string; title: string; reason: string; actions: Action[] }
interface Shipment {
  tripId: string; tripNo: string; status: string; statusLabel: string; orderId?: string; orderNo?: string; qty: number; plannedEtaText: string; expected?: string | null; expectedText: string
  basis: string; disrupted: boolean; disruption?: string | null; driver?: string; plate?: string; tank?: string | null; nextActor: string
}
interface OpenOrder { id: string; no: string; qtyRequested: number; planned: number; unplanned: number; statusLabel: string; requestedToText: string; priority: string; nextActor: string }
interface Approval { kind: string; id: string; no?: string; title: string; reason: string; actor: string; link: string; allowed: boolean }
interface Movement {
  id: string; seq: number; kind: string; kindLabel: string; qty: number; balanceAfter: number; bookBefore?: number; actual?: number; atText: string; ref?: string; note?: string
  tripId?: string; tripNo?: string; equipment?: string; equipmentMeter?: number; receivedBy?: string; countLink?: { text: string; receipt?: { tripId?: string; tripNo?: string; ref?: string } | null } | null
}
interface Overview {
  site: { id: string; name: string; project?: string; site: string }
  nowText: string; settings: CompanySettings
  recipients: { name?: string; phone?: string; masked: boolean }[]
  tanks: TankRow[]; alerts: Alert[]; shipments: Shipment[] | null; orders: OpenOrder[] | null; approvals: Approval[]
  ledgers: { tankId: string; tankName: string; movements: Movement[] }[]
  cost: { trips: number; qty: number; transport: number; fuel: number; charges: number; total: number; perUnit?: number | null; transportPerUnit?: number | null; fuelPerUnit?: number | null; chargesPerUnit?: number | null; tripsWithoutRate: number; basis: string } | null
  disruptions: number
  can: { editTanks: boolean; createOrder: boolean; costs: boolean; disruptions: boolean }
}
interface SiteListRow { id: string; name: string; project?: string; site: string; incoming?: number; tanks: { id: string; name: string; balance: number; capacity: number; safetyLevel: number; daysOfCover?: number | null; belowSafety: boolean; isActive: boolean }[] }

const levelLabel = { critical: 'عاجل', warning: 'تنبيه', info: 'معلومة' } as const
const levelTone = { critical: 'solid-crit', warning: 'warn', info: 'info' } as const
const SITE_X: XField[] = [
  { path: 'name', label: 'الموقع' }, { path: 'site', label: 'العنوان' }, { path: 'project', label: 'المشروع' },
  { path: 'tanks.length', label: 'عدد الخزانات', type: 'count', sum: true }, { path: 'tanks[].name', label: 'الخزانات' },
  { path: 'tanks[].balance', label: 'الرصيد', type: 'number', sum: true }, { path: 'tanks[].capacity', label: 'السعة', type: 'number', sum: true },
  { path: 'incoming', label: 'شحنات قادمة', type: 'int', sum: true },
]
const SITE_FIELDS: XField[] = [
  { path: 'site.name', label: 'الموقع' }, { path: 'site.site', label: 'العنوان' }, { path: 'site.project', label: 'المشروع' }, { path: 'nowText', label: 'وقت الاستخراج' },
  { path: 'tanks.length', label: 'عدد الخزانات', type: 'count' }, { path: 'cost.trips', label: 'رحلات (تكلفة)', type: 'int' }, { path: 'cost.qty', label: 'الكمية المسلّمة', type: 'number' },
  { path: 'cost.total', label: 'إجمالي التكلفة', type: 'money' }, { path: 'cost.perUnit', label: 'تكلفة الوحدة', type: 'money' },
]
const MOVE_X: XField[] = [
  { path: 'seq', label: '#', type: 'int' }, { path: 'atText', label: 'الوقت' }, { path: 'kindLabel', label: 'الحركة' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true },
  { path: 'balanceAfter', label: 'الرصيد بعدها', type: 'number' }, { path: 'bookBefore', label: 'الدفتر قبل الجرد', type: 'number' }, { path: 'actual', label: 'المقاس', type: 'number' },
  { path: 'tripNo', label: 'الرحلة' }, { path: 'ref', label: 'المرجع' }, { path: 'equipment', label: 'المعدة' }, { path: 'equipmentMeter', label: 'عداد المعدة', type: 'number' },
  { path: 'receivedBy', label: 'المستلم' }, { path: 'countLink.text', label: 'ربط الجرد' }, { path: 'note', label: 'ملاحظة' },
]
const siteSheets = (o: { ledgers: { tankName: string }[] }): XSheet[] => [
  { name: 'الخزانات', rows: 'tanks', columns: [{ path: 'name', label: 'الخزان' }, { path: 'product', label: 'المنتج' }, { path: 'capacity', label: 'السعة', type: 'number', sum: true },
    { path: 'safetyLevel', label: 'حد الأمان', type: 'number' }, { path: 'balance', label: 'الرصيد', type: 'number', sum: true }, { path: 'pct', label: 'نسبة الامتلاء %', type: 'number' },
    { path: 'sensor.reading', label: 'قراءة الحساس', type: 'number' }, { path: 'rate', label: 'الاستهلاك اليومي', type: 'number' }, { path: 'daysOfCover', label: 'أيام التغطية', type: 'number' },
    { path: 'belowSafetyText', label: 'تحت حد الأمان في' }, { path: 'emptyText', label: 'النفاد في' }, { path: 'nextArrival.tripNo', label: 'الوصول التالي' },
    { path: 'nextArrival.atText', label: 'وقت الوصول' }, { path: 'incomingQty', label: 'كمية قادمة', type: 'number', sum: true }, { path: 'isActive', label: 'نشط', type: 'bool' }] },
  { name: 'الشحنات', rows: 'shipments', columns: [{ path: 'tripNo', label: 'الرحلة' }, { path: 'orderNo', label: 'الطلب' }, { path: 'statusLabel', label: 'الحالة' },
    { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'tank', label: 'الخزان' }, { path: 'plannedEtaText', label: 'المجدول' }, { path: 'expectedText', label: 'الوصول المتوقع' },
    { path: 'driver', label: 'السائق' }, { path: 'plate', label: 'اللوحة' }, { path: 'disruption', label: 'التعثر' }, { path: 'nextActor', label: 'الإجراء التالي' }] },
  { name: 'الطلبات المفتوحة', rows: 'orders', columns: [{ path: 'no', label: 'الطلب' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'priority', label: 'الأولوية' },
    { path: 'qtyRequested', label: 'المطلوب', type: 'number', sum: true }, { path: 'planned', label: 'على رحلات', type: 'number', sum: true }, { path: 'unplanned', label: 'غير موزّع', type: 'number', sum: true },
    { path: 'requestedToText', label: 'التسليم حتى' }, { path: 'nextActor', label: 'الإجراء التالي' }] },
  ...o.ledgers.slice(0, 8).map((l, i) => ({ name: `سجل ${l.tankName}`, rows: `ledgers.${i}.movements`, columns: MOVE_X })),
]
const n0 = (v: number) => Math.round(v).toLocaleString('en-US')

/** now → under safety → (next arrival) → empty, on one time axis; red when the arrival comes after the tank falls under its safety level. */
function Projection({ t }: { t: TankRow }) {
  const ms = (iso?: string | null) => (iso ? Date.parse(iso) : NaN)
  const below = ms(t.belowSafetyAt), empty = ms(t.emptyAt), arr = ms(t.nextArrival?.at)
  if ([below, empty, arr].every(isNaN)) return <div className="sub so-noproj">لا يوجد توقع (لا استهلاك مسجّل).</div>
  const late = !isNaN(arr) && !isNaN(below) && arr > below
  const noArrival = isNaN(arr)
  return <TimeAxis tone={late ? 'bad' : noArrival && !isNaN(below) ? 'warn' : 'ok'}
    zone={!isNaN(below) ? [below, isNaN(arr) ? (isNaN(empty) ? below : empty) : Math.max(arr, below)] : null}
    points={[
      { key: 'now', at: Date.now(), label: 'الآن', tone: 'brand' },
      { key: 'below', at: below, label: 'تحت حد الأمان', sub: clockText(t.belowSafetyAt), tone: 'crit' },
      { key: 'arr', at: arr, label: 'أقرب وصول', sub: clockText(t.nextArrival?.at), tone: late ? 'crit' : 'ok', solid: true, icon: Truck },
      { key: 'empty', at: empty, label: 'ينفد', sub: clockText(t.emptyAt), tone: 'crit', solid: true },
    ]}
    verdict={late ? 'الوصول بعد انخفاض الخزان تحت حد الأمان' : noArrival ? (isNaN(below) ? 'لا انخفاض متوقع' : 'لا يوجد وصول مؤكد قبل حد الأمان') : 'الوصول قبل حد الأمان'} />
}

type Health = 'crit' | 'warn' | 'ok' | 'none'
const siteHealth = (s: SiteListRow): Health => s.tanks.length === 0 ? 'none' : s.tanks.some(t => t.belowSafety) ? 'crit' : s.tanks.some(t => t.isActive && t.daysOfCover != null && t.daysOfCover < 1) ? 'warn' : 'ok'
const HEALTH = { crit: { tone: 'crit', label: 'تحت حد الأمان' }, warn: { tone: 'warn', label: 'تغطية أقل من يوم' }, ok: { tone: 'ok', label: 'آمن' }, none: { tone: 'neutral', label: 'بلا خزانات' } } as const
const cover = (d?: number | null) => d == null ? '—' : d < 1 ? `${Math.round(d * 24)} ساعة` : `${d.toFixed(1)} يوم`

/** «المواقع»: every site with the health of its tanks at a glance; a site opens its operations page. */
export function SitesList() {
  const nav = useNavigate()
  const [tab, setTab] = useState('')
  const [text, setText] = useState('')
  const q = useQuery({ queryKey: ['sites'], queryFn: () => api<SiteListRow[]>('/api/sites') })
  const header = <PageHeader title="تشغيل المواقع" icon={Building} subtitle="كل موقع تسليم وصحة خزاناته الآن. افتح الموقع لترى الشحنات القادمة وتوقع الرصيد والموافقات المفتوحة وسجل الخزان." />
  if (q.isError) return <>{header}<div className="err" role="alert">{(q.error as Error).message}</div></>
  const all = q.data ?? []
  const count = (h: Health) => all.filter(s => siteHealth(s) === h).length
  const words = text.trim().toLowerCase()
  const rows = all.filter(s => (!tab || siteHealth(s) === tab) && (!words || `${s.name} ${s.site} ${s.project ?? ''} ${s.tanks.map(t => t.name).join(' ')}`.toLowerCase().includes(words)))
    .sort((a, b) => ['crit', 'warn', 'ok', 'none'].indexOf(siteHealth(a)) - ['crit', 'warn', 'ok', 'none'].indexOf(siteHealth(b)))
  const tanks = all.reduce((a, s) => a + s.tanks.length, 0)
  // the summary band: every site and tank now (the same rules as the health tabs)
  const allTanks = all.flatMap(s => s.tanks.map(t => ({ ...t, site: s })))
  const below = allTanks.filter(t => t.belowSafety)
  const short = allTanks.filter(t => !t.belowSafety && t.isActive && t.daysOfCover != null && t.daysOfCover < 1)
  const sitesOf = (ts: typeof allTanks) => new Set(ts.map(t => t.site.id)).size
  const pickTab = (k: string) => setTab(tab === k ? '' : k)
  const fill = [['0–25%', 0, 25], ['25–50%', 25, 50], ['50–75%', 50, 75], ['75–100%', 75, 101]].map(([k, a, b]) => ({ key: k as string,
    value: allTanks.filter(t => t.isActive && t.capacity > 0 && t.balance / t.capacity * 100 >= (a as number) && t.balance / t.capacity * 100 < (b as number)).length }))
  const lowest = allTanks.filter(t => t.isActive && t.daysOfCover != null).sort((a, b) => a.daysOfCover! - b.daysOfCover!)
    .map(t => ({ key: t.id + '|' + t.site.id, label: `${t.name} — ${t.site.name}`, value: t.belowSafety ? 0.001 : Math.max(0.01, t.daysOfCover!) }))
  return (
    <>
      {header}
      <InsightBand id="sites" label="ملخص المواقع" scope="الآن" loading={q.isLoading} error={q.error} kpis={[
        { key: 'sites', label: 'مواقع', icon: Building, value: q.data ? all.length : undefined, sub: <><b className="num">{tanks}</b> خزان</> },
        { key: 'below', label: 'خزانات تحت حد الأمان', icon: Siren, value: q.data ? below.length : undefined, tone: 'crit', sub: <>في <b className="num">{sitesOf(below)}</b> موقع</>, active: tab === 'crit', onClick: () => pickTab('crit') },
        { key: 'short', label: 'تغطية أقل من يوم', icon: Clock, value: q.data ? short.length : undefined, tone: 'warn', sub: <>في <b className="num">{sitesOf(short)}</b> موقع</>, active: tab === 'warn', onClick: () => pickTab('warn') },
        { key: 'incoming', label: 'شحنات قادمة', icon: Truck, value: q.data ? all.reduce((a, s) => a + (s.incoming ?? 0), 0) : undefined, sub: 'رحلات مفتوحة إلى المواقع' },
      ]} cards={q.data && <>
        <InsightCard title="المواقع حسب صحة الخزانات" meta="اضغط للتصفية"><Donut unit="موقع" sel={tab || undefined} onPick={pickTab} empty="لا مواقع."
          data={[{ key: 'crit', label: 'تحت حد الأمان', value: count('crit'), color: 'crit' }, { key: 'warn', label: 'تغطية أقل من يوم', value: count('warn'), color: 'warn' },
            { key: 'ok', label: 'آمنة', value: count('ok'), color: 'ok' }, { key: 'none', label: 'بلا خزانات', value: count('none'), color: 'muted' }]} /></InsightCard>
        <InsightCard title="امتلاء الخزانات" meta="عدد الخزانات حسب نسبة الرصيد"><DayChart points={fill} unit="خزان" names={['خزانات']} xLabel={k => k} empty="لا خزانات نشطة." /></InsightCard>
        <InsightCard title="أقل الخزانات تغطية" meta="أيام فوق حد الأمان"><RankBars tone="crit" points={lowest} fmtValue={v => v <= 0.001 ? 'تحت الحد الآن' : cover(v)} unit="يوم" onPick={k => nav(`/sites/${k.split('|')[1]}`)} empty="لا استهلاك مسجّل للخزانات." /></InsightCard>
      </>} />
      <ListCard className="st-list"
        tabs={<StatusTabs label="صحة الخزانات" value={tab} onChange={setTab} items={[
          { key: '', label: 'الكل', count: all.length },
          { key: 'crit', label: 'تحت حد الأمان', count: count('crit'), tone: count('crit') ? 'crit' : undefined },
          { key: 'warn', label: 'تغطية أقل من يوم', count: count('warn'), tone: count('warn') ? 'warn' : undefined },
          { key: 'ok', label: 'آمنة', count: count('ok'), tone: 'ok' }]} />}
        toolbar={<Toolbar end={<><span className="ds-count num" title="عدد الخزانات">{tanks} خزان</span>
          <ExportButton title="تشغيل المواقع" path="/api/sites" columns={SITE_X} filters={filterText([['صحة الخزانات', tab && HEALTH[tab as Health].label], ['بحث', text.trim()]])}
            sheets={tab || words ? [{ name: 'تشغيل المواقع', columns: SITE_X, ids: rows.map(r => r.id), idPath: 'id' }] : undefined} /></>}>
          <SearchInput placeholder="ابحث باسم الموقع أو العميل أو الخزان…" value={text} onChange={e => setText(e.target.value)} aria-label="بحث في المواقع" />
        </Toolbar>}>
        {q.isLoading && <div style={{ padding: 16 }}><Skeleton lines={4} h={18} gap={14} /></div>}
        {q.data && rows.length === 0 && <EmptyState icon={Building} title={all.length ? 'لا مواقع تطابق التصفية.' : 'لا توجد مواقع.'} />}
        <ul className="st-rows">
          {rows.map(s => {
            const h = siteHealth(s)
            return (
              <li key={s.id} className={`st-row h-${h}`}>
                <Link to={`/sites/${s.id}`} className="st-a" onClick={e => { e.preventDefault(); nav(`/sites/${s.id}`) }}>
                  <span className="st-site"><span className="st-ic"><Building size={18} aria-hidden /></span>
                    <span className="ds-cell"><span className="ds-cell-m b">{s.name}</span><span className="ds-cell-s">{s.site}{s.project && ` · ${s.project}`}</span></span></span>
                  <span className="st-tanks">{s.tanks.length === 0 ? <span className="sub">لا خزانات مسجّلة</span> : s.tanks.map(t => (
                    <span key={t.id} className={`st-tank${t.belowSafety ? ' low' : ''}${t.isActive ? '' : ' off'}`} data-tank={t.name}>
                      <span className="st-tank-n">{t.name}{!t.isActive && <span className="sub"> · موقوف</span>}</span>
                      <LevelBar value={t.balance} capacity={t.capacity} safety={t.safetyLevel} label={`${t.name}: ${n0(t.balance)} من ${n0(t.capacity)}`} />
                      <span className="st-tank-q num">{n0(t.balance)} <span className="sub">/ {n0(t.capacity)}</span></span>
                      <span className={`st-tank-c${t.belowSafety ? ' crit' : t.daysOfCover != null && t.daysOfCover < 1 ? ' warn' : ''}`} title="أيام التغطية فوق حد الأمان"><Clock size={12} aria-hidden /> {t.belowSafety ? 'تحت الحد الآن' : <span className="num">{cover(t.daysOfCover)}</span>}</span>
                    </span>))}</span>
                  <span className="st-st"><Badge tone={HEALTH[h].tone} dot>{HEALTH[h].label}</Badge><ChevronLeft size={16} className="sub" aria-hidden /></span>
                </Link>
              </li>)
          })}
        </ul>
      </ListCard>
    </>
  )
}

export default function SiteOps() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const act = useAction()
  const [form, setForm] = useState<{ tankId: string; kind: 'Issue' | 'Transfer' | 'Count' } | null>(null)
  const [ledgerTab, setLedgerTab] = useState<string>('')
  const [allRows, setAllRows] = useState(false)
  const q = useQuery({ queryKey: ['site', id, 'overview'], queryFn: () => api<Overview>(`/api/sites/${id}/overview`), refetchInterval: 120_000 })
  const { data: me } = useMe()
  const eqOn = moduleOn(me, 'equipment')
  // «سجل المعدات»: the site's registered equipment fills the issue picker (the name stays the key; free text is still allowed)
  const reg = useQuery({ queryKey: ['equipment', 'list', id], queryFn: () => api<{ rows: { id: string; code: string; name: string; type: string; isActive: boolean; meterLabel: string }[] }>(`/api/equipment?siteId=${id}`),
    enabled: eqOn && !!id, retry: false })
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const o = q.data
  if (!o) return <div className="ds-stack"><Skeleton w={260} h={28} /><Skeleton h={80} /><div className="ds-grid-2"><Skeleton lines={6} h={16} gap={12} /><Skeleton lines={6} h={16} gap={12} /></div></div>
  const f = formatters(o.settings ?? DEFAULT_SETTINGS)
  const tankName = (tid?: string) => o.tanks.find(t => t.id === tid)?.name ?? ''

  function run(a: Action) {
    if (a.kind === 'disruption') nav(`/disruptions?trip=${a.tripId}`)
    else if (a.kind === 'count') setForm({ tankId: a.tankId, kind: 'Count' })
    else {
      const p = a.prefill
      const qs = new URLSearchParams({ new: '1', customerId: p.customerId, qty: String(p.qty), priority: p.priority, notes: p.notes, ...(p.requestedTo ? { requestedTo: p.requestedTo } : {}) })
      nav(`/orders?${qs}`)
    }
  }
  function submitMovement(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!form) return
    const fd = new FormData(e.currentTarget)
    const body = { kind: form.kind, qty: Number(fd.get('qty')), toTankId: fd.get('toTankId') || null, ref: fd.get('ref') || null, note: fd.get('note') || null,
      ...(form.kind === 'Issue' ? { equipment: fd.get('equipment') || null, equipmentMeter: fd.get('equipmentMeter') ? Number(fd.get('equipmentMeter')) : null, receivedBy: fd.get('receivedBy') || null } : {}) }
    act.run(async () => { await post(`/api/sites/${o!.site.id}/tanks/${form.tankId}/movements`, body); setForm(null) },
      form.kind === 'Count' ? 'سُجّل الجرد.' : form.kind === 'Transfer' ? 'سُجّل التحويل.' : 'سُجّل الصرف.')
  }
  const ledger = o.ledgers.find(l => l.tankId === ledgerTab) ?? o.ledgers[0]
  const shipCols: Column<Shipment>[] = [
    { key: 'no', header: 'الرحلة والسائق', sm: 'lead', render: s => <span className="ds-cell"><Link className="num ds-cell-m b" to={`/trips/${s.tripId}`}>{s.tripNo}</Link><span className="ds-cell-s">{s.orderNo && <Link className="num" to={`/orders/${s.orderId}`}>{s.orderNo}</Link>}{s.orderNo && ' · '}{s.driver} <span className="num">{s.plate}</span></span></span> },
    { key: 'st', header: 'الحالة', render: s => <span className="ds-stcell"><StatusChip kind="trip" value={s.status} label={s.statusLabel} />{s.disrupted && <Link className="ds-reason t-crit so-disr" to={`/disruptions?trip=${s.tripId}`} title={s.disruption ?? ''}><span className="ds-reason-t">متعثرة: {s.disruption}</span></Link>}</span> },
    { key: 'qty', header: 'الكمية', num: true, render: s => <CellText mainNum main={f.qty(s.qty)} sub={s.tank ?? undefined} /> },
    { key: 'exp', header: 'الوصول المتوقع', render: s => <span title={`المجدول ${s.plannedEtaText} — ${s.basis}`}><CellText mainNum main={s.expected ? clockText(s.expected) : s.expectedText} sub={`المجدول ${s.plannedEtaText.split(' ').slice(-1)[0]}`} /></span> },
    { key: 'next', header: 'الإجراء التالي', sm: 'full', render: s => <span className="so-next" title={s.nextActor}>{s.nextActor}</span> },
  ]
  const orderCols: Column<OpenOrder>[] = [
    { key: 'no', header: 'الطلب', sm: 'lead', render: x => <span className="ds-cell"><Link className="num ds-cell-m b" to={`/orders/${x.id}`}>{x.no}</Link><span className="ds-cell-s">{x.statusLabel} · {x.priority}</span></span> },
    { key: 'q', header: 'المطلوب', num: true, render: x => f.qty(x.qtyRequested) },
    { key: 'p', header: 'على رحلات', num: true, render: x => f.qty(x.planned) },
    { key: 'u', header: 'غير موزّع', num: true, render: x => f.qty(x.unplanned) },
    { key: 'to', header: 'التسليم حتى', render: x => <span className="num">{x.requestedToText}</span> },
    { key: 'n', header: 'الإجراء التالي', sm: 'full', render: x => <span className="so-next" title={x.nextActor}>{x.nextActor}</span> },
  ]
  const moveCols: Column<Movement>[] = [
    { key: 'seq', header: '#', render: m => <span className="num">{m.seq}</span> },
    { key: 'at', header: 'الوقت', sm: 'lead', render: m => <span className="num ds-date">{m.atText}</span> },
    { key: 'k', header: 'الحركة', render: m => <Badge tone={m.kind === 'Receipt' ? 'ok' : m.kind === 'Count' ? (m.qty !== 0 ? 'warn' : 'neutral') : m.kind.startsWith('Transfer') ? 'info' : 'neutral'}>{m.kindLabel}</Badge> },
    { key: 'q', header: 'الكمية', num: true, render: m => <span className={m.qty > 0 ? 'so-in' : m.qty < 0 ? 'so-out' : ''}>{f.signedQty(m.qty)}</span> },
    { key: 'b', header: 'الرصيد بعدها', num: true, render: m => f.qty(m.balanceAfter, false) },
    { key: 'r', header: 'المرجع', render: m => <>{m.tripId ? <Link className="num" to={`/trips/${m.tripId}`}>{m.tripNo}</Link> : null} <span className="sub">{m.ref}</span></> },
    { key: 'n', header: 'ملاحظة / ربط الجرد', wrap: true, sm: 'full', render: m => <>{m.kind === 'Count' && <div className="sub num">الدفتر {f.qty(m.bookBefore, false)} · المقاس {f.qty(m.actual, false)}</div>}
      {m.countLink && <div className="so-link">{m.countLink.receipt?.tripId ? <Link to={`/trips/${m.countLink.receipt.tripId}`}>{m.countLink.text}</Link> : m.countLink.text}</div>}
      {m.equipment && <div className="so-link" data-equipment>المعدة: {m.equipment}{m.equipmentMeter != null && <> · العداد <span className="num">{m.equipmentMeter}</span></>}{m.receivedBy && <> · المستلم {m.receivedBy}</>}</div>}
      <span className="sub">{m.note}</span></> },
  ]
  const crit = o.alerts.filter(a => a.level === 'critical').length
  const shipCount = o.shipments?.length ?? 0

  return (
    <div className="siteops">
      <PageHeader crumbs={[{ label: 'تشغيل المواقع', to: '/sites' }]} icon={Building} title={o.site.name}
        chips={crit > 0 ? <Badge tone="crit" icon={Siren}>{crit} تنبيه عاجل</Badge> : <Badge tone="ok" icon={CircleCheck}>لا تنبيهات عاجلة</Badge>}
        subtitle={<>{o.site.site}{o.site.project && ` · ${o.site.project}`} · الآن <span className="num">{o.nowText}</span></>}
        actions={<>{o.can.disruptions && o.disruptions > 0 && <Button variant="ghost" icon={Siren} to="/disruptions">مركز معالجة التعثر ({o.disruptions})</Button>}
          <DocExport title="سجل الموقع" no={o.site.name} path={`/api/sites/${o.site.id}/overview`} data={o} fields={SITE_FIELDS} sheets={siteSheets(o)} /></>} />
      {act.banner}

      <DetailLayout className="so-detail"
        main={<>
          <section className="so-alerts" aria-label="تنبيهات الموقع">
            {o.alerts.length === 0 && <div className="so-alert ok"><CircleCheck size={18} aria-hidden />لا تنبيهات: الخزانات فوق حد الأمان حتى أقرب وصول.</div>}
            {o.alerts.map((a, i) => (
              <div key={i} className={`so-alert ${a.level}`} data-code={a.code}>
                <span className="so-alert-ic" aria-hidden>{a.level === 'critical' ? <Siren size={18} /> : a.level === 'warning' ? <TriangleExclamationPoint size={18} /> : <Info size={18} />}</span>
                <div className="so-alert-c">
                  <div className="so-alert-h"><Badge tone={levelTone[a.level]}>{levelLabel[a.level]}</Badge><b>{a.title}</b></div>
                  <div className="so-reason"><span className="sub">السبب: </span>{a.reason}</div>
                </div>
                {a.actions.length > 0 && <div className="so-actions">
                  {a.actions.map((x, j) => <Button key={j} size="sm" variant={j === 0 ? 'primary' : 'secondary'} disabled={!x.allowed || act.busy} title={x.allowed ? undefined : 'ليست لديك صلاحية لهذا الإجراء'} onClick={() => run(x)}>{x.label}</Button>)}
                </div>}
              </div>))}
          </section>

          <section className="so-tanks" aria-label="الخزانات">
            {o.tanks.map(t => {
              const low = t.balance <= t.safetyLevel
              return (
                <Card key={t.id} className={`so-tank ${low ? 'low' : ''} ${t.isActive ? '' : 'off'}`} data-tank={t.name} title={t.name} icon={Fuel} headingLevel={3}
                  actions={<>{low ? <Badge tone="crit" dot>تحت حد الأمان</Badge> : <Badge tone="ok" dot>فوق حد الأمان</Badge>}<span className="sub">{t.product}{!t.isActive && ' · موقوف'}</span></>}
                  footer={o.can.editTanks && t.isActive ? <>
                    <Button size="sm" icon={Minus} onClick={() => setForm({ tankId: t.id, kind: 'Issue' })}>صرف</Button>
                    <Button size="sm" icon={ArrowLeftRight} onClick={() => setForm({ tankId: t.id, kind: 'Transfer' })} disabled={o.tanks.filter(x => x.isActive).length < 2}>تحويل</Button>
                    <Button size="sm" icon={ClipboardCheck} onClick={() => setForm({ tankId: t.id, kind: 'Count' })}>جرد</Button></> : undefined}>
                  <div className="so-tank-b">
                    <TankGauge balance={t.balance} capacity={t.capacity} safety={t.safetyLevel} sensor={t.sensor?.reading} label={`الرصيد ${Math.round(t.pct)}٪ من السعة`} />
                    <div className="so-tank-f">
                      <div className="so-book"><span className="sub">الرصيد الدفتري</span><b className="num">{f.qty(t.balance)}</b><span className="sub num">{t.pct}% من {f.qty(t.capacity, false)}</span></div>
                      <dl className="ds-facts">
                        <div><dt><Radio size={12} aria-hidden /> قراءة الحساس</dt><dd>{t.sensor ? <><span className="num">{f.qty(t.sensor.reading)}</span>
                          {t.sensor.diff != null && t.sensor.diff !== 0 && <span className="so-sdiff d num"> ({f.signedQty(t.sensor.diff)})</span>}
                          <span className={`sub num ${t.sensor.stale ? 'warn' : ''}`}>{t.sensor.atText}{t.sensor.stale && ' (قديمة)'}</span></> : <span className="sub">لا يوجد حساس</span>}</dd></div>
                        <div><dt>حد الأمان</dt><dd className="num">{f.qty(t.safetyLevel)}</dd></div>
                        <div title={`المخطط ${f.qty(t.plannedDaily, false)} · الفعلي ${t.actualDaily == null ? '—' : f.qty(t.actualDaily, false)}${t.actualDays > 0 ? ` (${t.actualDays} يومًا)` : ''}`}><dt>الاستهلاك اليومي</dt><dd><span className="num">{f.qty(t.rate, false)}</span>
                          <span className="sub">المخطط <span className="num">{f.qty(t.plannedDaily, false)}</span> · الفعلي <span className="num">{t.actualDaily == null ? '—' : f.qty(t.actualDaily, false)}</span>{t.actualDays > 0 && <> لآخر <span className="num">{t.actualDays}</span> يومًا</>}</span></dd></div>
                        <div><dt>أيام التغطية فوق الحد</dt><dd className={`num${t.daysOfCover != null && t.daysOfCover < 1 ? ' so-warn' : ''}`}>{t.daysOfCover ?? '—'}</dd></div>
                      </dl>
                    </div>
                  </div>
                  <div className="so-proj"><div className="so-proj-h"><b>التوقع مقابل أقرب وصول</b><span className="sub">الحساب على: {t.rateBasis}</span></div>
                    <Projection t={t} />
                    <div className="so-arr">{t.nextArrival ? <><Truck size={15} aria-hidden /><span className="so-arr-t">أقرب وصول مؤكد <b className="num">{t.nextArrival.atText}</b> · <Link to={`/trips/${t.nextArrival.tripId}`} className="num nowrap">{t.nextArrival.tripNo}</Link> · <span className="num">{f.qty(t.nextArrival.qty)}</span>
                      {t.nextArrival.late && <> <Badge tone="crit">متأخرة</Badge></>}<span className="sub">{t.nextArrival.basis}</span></span></> : <span className="sub">لا يوجد وصول مؤكد.</span>}</div>
                  </div>
                </Card>)
            })}
            {o.tanks.length === 0 && <Card><EmptyState icon={Fuel} title="لا توجد خزانات مسجّلة لهذا الموقع." text="أضفها من «البيانات الأساسية»." /></Card>}
          </section>

          {o.shipments && (
            <Card flush title="الشحنات القادمة" icon={Truck} actions={<span className="ds-count num">{shipCount}</span>} className="so-card ds-list">
              <DataTable className="ds-table stack" columns={shipCols} rows={o.shipments} rowKey={s => s.tripId} rowClass={s => s.disrupted ? 'flag' : undefined} empty="لا توجد شحنات مفتوحة لهذا الموقع." />
            </Card>)}
          {o.orders && o.orders.length > 0 && (
            <Card flush title="الطلبات المفتوحة" icon={ClipboardList} actions={<span className="ds-count num">{o.orders.length}</span>} className="so-card ds-list so-orders">
              <DataTable className="ds-table stack" columns={orderCols} rows={o.orders} rowKey={x => x.id} />
            </Card>)}

          {ledger && (
            <Collapsible title="سجل حركة الخزانات" icon={History} count={o.ledgers.reduce((a, l) => a + l.movements.length, 0)} className="so-ledger">
              <div className="so-ltabs">
                {o.ledgers.length > 1 ? <Tabs label="الخزان" value={ledger.tankId} onChange={k => { setLedgerTab(k); setAllRows(false) }} items={o.ledgers.map(l => ({ key: l.tankId, label: l.tankName, count: l.movements.length }))} /> : <b>{ledger.tankName}</b>}
                {ledger.movements.length > 12 && <Button size="sm" variant="quiet" onClick={() => setAllRows(!allRows)}>{allRows ? 'آخر 12 حركة' : `عرض الكل (${ledger.movements.length})`}</Button>}
              </div>
              <div className="ds-list"><DataTable className="ds-table stack" columns={moveCols} rows={allRows ? ledger.movements : ledger.movements.slice(0, 12)} rowKey={m => m.id} rowClass={m => m.kind === 'Count' && m.qty !== 0 ? 'flag' : undefined} empty="لا توجد حركات." /></div>
            </Collapsible>)}
          <SiteConsumption siteId={o.site.id} />
          {moduleOn(me, 'returnables') && <SiteReturnables siteId={o.site.id} />}
        </>}
        aside={<>
          <AsidePanel title="الموقع">
            <FactList items={[
              { k: 'العميل', v: o.site.name }, { k: 'موقع التسليم', v: o.site.site }, o.site.project ? { k: 'المشروع', v: o.site.project } : null,
              { k: 'الخزانات', v: <span className="num">{o.tanks.length}</span> },
              o.shipments && { k: 'شحنات قادمة', v: <span className="num">{shipCount}</span> },
              o.can.disruptions && { k: 'رحلات متعثرة', v: <span className={`num${o.disruptions ? ' so-bad' : ''}`}>{o.disruptions}</span> },
            ]} />
          </AsidePanel>
          <AsidePanel title={<><UsersRound size={14} aria-hidden /> المستلمون في الموقع</>}>
            {o.recipients.length === 0 ? <div className="sub">لا يوجد مستلم مسجّل للموقع.</div> : (
              <ul className="so-list">{o.recipients.map((r, i) => <li key={i}><b>{r.name ?? '—'}</b>{r.phone && <span className="num sub" dir="ltr">{r.phone}</span>}{r.masked && <span className="sub"> (مخفي)</span>}</li>)}</ul>)}
          </AsidePanel>
          <AsidePanel title={<><ClipboardList size={14} aria-hidden /> الموافقات المفتوحة ({o.approvals.length})</>}>
            {o.approvals.length === 0 ? <div className="sub">لا توجد موافقات مفتوحة لهذا الموقع.</div> : (
              <ul className="so-list">{o.approvals.map(x => (
                <li key={x.kind + x.id}><Link to={x.link}><b>{x.title}</b></Link><div className="sub">{x.reason} · على الإجراء: {x.actor}{!x.allowed && ' (ليست لديك صلاحيته)'}</div></li>))}</ul>)}
          </AsidePanel>
          {o.cost && (
            <AsidePanel title={<><Wallet size={14} aria-hidden /> تكلفة اللتر الفعلية</>} className="so-cost">
              <div className="so-cost-hl"><span className="sub">تكلفة {o.settings.unitLabel} الفعلية</span><b className="num">{f.rate(o.cost.perUnit)}</b>
                <span className="sub">على <span className="num">{f.qty(o.cost.qty)}</span> بسند الاستلام · <span className="num">{o.cost.trips}</span> رحلة معتمدة</span></div>
              <FactList items={[
                { k: <><Banknote size={13} aria-hidden /> الوقود</>, v: <>{f.money(o.cost.fuel)}<span className="sub num">{f.rate(o.cost.fuelPerUnit)}</span></> },
                { k: <><Truck size={13} aria-hidden /> النقل</>, v: <>{f.money(o.cost.transport)}<span className="sub num">{f.rate(o.cost.transportPerUnit)}</span></> },
                { k: <><Coins size={13} aria-hidden /> الرسوم المعتمدة</>, v: <>{f.money(o.cost.charges)}<span className="sub num">{f.rate(o.cost.chargesPerUnit)}</span></> },
                { k: <><Scale size={13} aria-hidden /> الإجمالي</>, v: f.money(o.cost.total) },
              ]} />
              <div className="sub so-cost-b">الأساس: {o.cost.basis}.{o.cost.tripsWithoutRate > 0 && ` ${o.cost.tripsWithoutRate} رحلة بلا أجرة نقل محسوبة بصفر.`}</div>
            </AsidePanel>)}
        </>} />

      <Modal open={!!form} onClose={() => setForm(null)} title={form ? `${form.kind === 'Issue' ? 'صرف من' : form.kind === 'Transfer' ? 'تحويل من' : 'جرد'} «${tankName(form.tankId)}»` : ''} width={520}>
        {form && <form id="tank-form" onSubmit={submitMovement} aria-label="حركة خزان" className="ds-stack">
          <div className="ds-form-grid">
            <Field label={form.kind === 'Count' ? 'الكمية المقاسة' : 'الكمية'} required><input name="qty" type="number" min={0} step="any" required /></Field>
            {form.kind === 'Transfer' && <Field label="إلى خزان" required><select name="toTankId" required>{o.tanks.filter(x => x.id !== form.tankId && x.isActive).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
            {form.kind === 'Issue' && <>
              <Field label="المعدة" hint={reg.data?.rows.length ? 'اختر من سجل المعدات أو اكتب اسمًا؛ المسجّلة تُحسب لها المعدلات والشذوذ' : 'مولد، حفار، رافعة… لتتبع الاستهلاك حسب المعدة'}><input name="equipment" maxLength={80} list="so-equipment" /></Field>
              <Field label="عداد المعدة" hint="ساعات التشغيل أو الكيلومترات"><input name="equipmentMeter" type="number" min={0} step="any" /></Field>
              <Field label="المستلم"><input name="receivedBy" maxLength={100} /></Field>
              <datalist id="so-equipment">
                {reg.data?.rows.filter(r => r.isActive).map(r => <option key={r.id} value={r.name}>{`${r.code} · ${r.type} (${r.meterLabel})`}</option>)}
                {[...new Set(o.ledgers.flatMap(l => l.movements.map(m => m.equipment).filter(Boolean)))].filter(e => !reg.data?.rows.some(r => r.name === e)).map(e => <option key={e} value={e} />)}
              </datalist>
            </>}
            <Field label="المرجع" hint="سند الصرف، رقم التحويل…"><input name="ref" maxLength={60} /></Field>
            <Field label={form.kind === 'Count' ? 'من قاس ومتى' : 'ملاحظة'} required={form.kind === 'Count'}><input name="note" maxLength={500} required={form.kind === 'Count'} /></Field>
          </div>
          <div className="row"><Button type="submit" variant="primary" disabled={act.busy}>حفظ</Button><Button onClick={() => setForm(null)}>إغلاق</Button></div>
        </form>}
      </Modal>
    </div>
  )
}
