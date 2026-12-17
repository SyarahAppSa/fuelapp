// «تشغيل الموقع»: one customer site on one page — its tanks (book balance vs the sensor, usage, days of cover, the projected time it falls under
// its safety level against the next confirmed arrival), the incoming shipments with who acts next, the recipients, the open approvals, the tank
// ledger (issue / transfer / count, counts linked to the last receipt) and the cost per unit. Every alert states its reason and the action available.
// «المواقع»: the list of sites with their tanks.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, Banknote, Building, ChevronLeft, CircleCheck, ClipboardCheck, ClipboardList, Coins, Fuel, History, Minus, Radio, Scale, Siren, Truck, UsersRound, Wallet } from 'lucide-react'
import { api, post } from '../api'
import { useAction } from '../ui'
import { DEFAULT_SETTINGS, formatters, type CompanySettings } from '../company'
import { Badge, Button, Card, DataTable, EmptyState, Field, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusChip, Tabs, type Column } from '../ds'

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
  tripId?: string; tripNo?: string; countLink?: { text: string; receipt?: { tripId?: string; tripNo?: string; ref?: string } | null } | null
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
interface SiteListRow { id: string; name: string; project?: string; site: string; tanks: { id: string; name: string; balance: number; capacity: number; safetyLevel: number; daysOfCover?: number | null; belowSafety: boolean; isActive: boolean }[] }

const levelLabel = { critical: 'عاجل', warning: 'تنبيه', info: 'معلومة' } as const
const levelTone = { critical: 'solid-crit', warning: 'warn', info: 'info' } as const
const n0 = (v: number) => Math.round(v).toLocaleString('en-US')
const pctOf = (v: number | null | undefined, cap: number) => cap > 0 && v != null ? Math.max(0, Math.min(100, (v / cap) * 100)) : 0

/** A horizontal tank level: book balance as the fill, the safety level as a red line, the sensor reading as a marker. */
function Gauge({ balance, capacity, safety, sensor, low, label }: { balance: number; capacity: number; safety: number; sensor?: number | null; low: boolean; label: string }) {
  const p = pctOf(balance, capacity), s = pctOf(safety, capacity), r = sensor != null ? pctOf(sensor, capacity) : null
  return (
    <div className={`tg ${low ? 'low' : ''}`} role="img" aria-label={label}>
      <div className="tg-bar">
        <div className="tg-fill" style={{ width: `${p}%` }}><span className="num">{Math.round(p)}%</span></div>
        <div className="tg-safety" style={{ insetInlineStart: `${s}%` }} title="حد الأمان" />
        {r != null && <div className="tg-sensor" style={{ insetInlineStart: `${r}%` }} title="قراءة الحساس" />}
      </div>
      <div className="tg-scale"><span className="num">0</span><span className="tg-safety-l" style={{ insetInlineStart: `${s}%` }}>حد الأمان</span><span className="num">{n0(capacity)}</span></div>
    </div>
  )
}

/** now → below safety → (next arrival) → empty, on one time axis; red when the arrival comes after the tank falls under its safety level. */
function Projection({ t }: { t: TankRow }) {
  const now = Date.now()
  const ms = (iso?: string | null) => (iso ? Date.parse(iso) : NaN)
  const below = ms(t.belowSafetyAt), empty = ms(t.emptyAt), arr = ms(t.nextArrival?.at)
  const pts = [below, empty, arr].filter(x => !isNaN(x))
  if (pts.length === 0) return <div className="tp-none sub">لا يوجد توقع (لا استهلاك مسجّل).</div>
  const end = Math.max(...pts, now + 3600e3)
  const span = Math.max(1, (end - now) * 1.06)
  const pos = (x: number) => `${Math.max(0, Math.min(100, ((x - now) / span) * 100))}%`
  const late = !isNaN(arr) && !isNaN(below) && arr > below
  const noArrival = isNaN(arr)
  return (
    <div className={`tp ${late ? 'bad' : noArrival && !isNaN(below) ? 'warn' : 'ok'}`}>
      <div className="tp-axis">
        {!isNaN(below) && <div className="tp-zone" style={{ insetInlineStart: pos(below), width: `calc(${pos(isNaN(arr) ? end : Math.max(arr, below))} - ${pos(below)})` }} />}
        <span className="tp-pt now" style={{ insetInlineStart: '0%' }}><i /><b>الآن</b></span>
        {!isNaN(below) && <span className="tp-pt below" style={{ insetInlineStart: pos(below) }}><i /><b>تحت حد الأمان</b><small className="num">{t.belowSafetyText}</small></span>}
        {!isNaN(arr) && <span className="tp-pt arrive" style={{ insetInlineStart: pos(arr) }}><i><Truck size={11} aria-hidden /></i><b>أقرب وصول</b><small className="num">{t.nextArrival?.atText}</small></span>}
        {!isNaN(empty) && <span className="tp-pt empty" style={{ insetInlineStart: pos(empty) }}><i /><b>ينفد</b><small className="num">{t.emptyText}</small></span>}
      </div>
      <div className="tp-verdict">{late ? 'الوصول بعد انخفاض الخزان تحت حد الأمان' : noArrival ? (isNaN(below) ? 'لا انخفاض متوقع' : 'لا يوجد وصول مؤكد قبل حد الأمان') : 'الوصول قبل حد الأمان'}</div>
    </div>
  )
}

/** «المواقع»: every site with its tanks; a site opens its operations page. */
export function SitesList() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['sites'], queryFn: () => api<SiteListRow[]>('/api/sites') })
  const header = <PageHeader title="تشغيل المواقع" icon={Building} subtitle="كل موقع تسليم وخزاناته. افتح الموقع لترى الشحنات القادمة وتوقع الرصيد والموافقات المفتوحة وسجل الخزان." />
  if (q.isError) return <>{header}<div className="err" role="alert">{(q.error as Error).message}</div></>
  const rows = q.data ?? []
  const low = rows.filter(s => s.tanks.some(t => t.belowSafety)).length
  return (
    <>
      {header}
      {q.data && <StatStrip min={200} label="ملخص المواقع">
        <StatTile compact icon={Building} label="المواقع" value={rows.length} />
        <StatTile compact icon={Fuel} label="الخزانات" value={rows.reduce((a, s) => a + s.tanks.length, 0)} />
        <StatTile compact icon={Siren} tone={low ? 'crit' : 'ok'} label="مواقع تحت حد الأمان" value={low} sub={low ? 'تحتاج شحنة' : 'كل الخزانات فوق الحد'} />
      </StatStrip>}
      {q.isLoading && <div className="so-grid">{Array.from({ length: 3 }, (_, i) => <div key={i} className="ds-card" style={{ padding: 18 }}><Skeleton lines={4} h={16} gap={12} /></div>)}</div>}
      {q.data && rows.length === 0 && <Card><EmptyState icon={Building} title="لا توجد مواقع." /></Card>}
      <div className="so-grid">
        {rows.map(s => {
          const bad = s.tanks.some(t => t.belowSafety)
          return (
            <Link key={s.id} to={`/sites/${s.id}`} className={`ds-card so-site ${bad ? 'flag' : ''}`} onClick={e => { e.preventDefault(); nav(`/sites/${s.id}`) }}>
              <div className="so-site-h"><span className="so-site-ic"><Building size={18} aria-hidden /></span><div><b>{s.name}</b><div className="sub">{s.site}{s.project && ` · ${s.project}`}</div></div>
                {bad ? <Badge tone="crit" dot>تحت حد الأمان</Badge> : s.tanks.length > 0 && <Badge tone="ok" dot>آمن</Badge>}<ChevronLeft size={16} className="sub" aria-hidden /></div>
              {s.tanks.length === 0 ? <div className="sub">لا خزانات</div> : (
                <ul className="so-site-tanks">{s.tanks.map(t => (
                  <li key={t.id} className={t.belowSafety ? 'low' : ''}>
                    <div className="spread"><span>{t.name}{!t.isActive && <span className="sub"> · موقوف</span>}</span><span className="sub num">{n0(t.balance)} / {n0(t.capacity)}</span></div>
                    <div className="tg-mini"><i style={{ width: `${pctOf(t.balance, t.capacity)}%` }} /><b style={{ insetInlineStart: `${pctOf(t.safetyLevel, t.capacity)}%` }} /></div>
                    <div className="sub">أيام التغطية <span className="num">{t.daysOfCover ?? '—'}</span></div>
                  </li>))}</ul>)}
            </Link>)
        })}
      </div>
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
    const body = { kind: form.kind, qty: Number(fd.get('qty')), toTankId: fd.get('toTankId') || null, ref: fd.get('ref') || null, note: fd.get('note') || null }
    act.run(async () => { await post(`/api/sites/${o!.site.id}/tanks/${form.tankId}/movements`, body); setForm(null) },
      form.kind === 'Count' ? 'سُجّل الجرد.' : form.kind === 'Transfer' ? 'سُجّل التحويل.' : 'سُجّل الصرف.')
  }
  const ledger = o.ledgers.find(l => l.tankId === ledgerTab) ?? o.ledgers[0]
  const shipCols: Column<Shipment>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: s => <><Link className="num" to={`/trips?open=${s.tripId}`}><b>{s.tripNo}</b></Link>{s.orderNo && <div className="sub"><Link className="num" to={`/orders/${s.orderId}`}>{s.orderNo}</Link></div>}</> },
    { key: 'st', header: 'الحالة', wrap: true, render: s => <><StatusChip kind="trip" value={s.status} label={s.statusLabel} />{s.disrupted && <div><Link className="sub so-disr" to={`/disruptions?trip=${s.tripId}`}>متعثرة: {s.disruption}</Link></div>}</> },
    { key: 'tank', header: 'الخزان', render: s => s.tank ?? '—' },
    { key: 'qty', header: 'الكمية', num: true, render: s => f.qty(s.qty) },
    { key: 'plan', header: 'الموعد المجدول', render: s => <span className="num">{s.plannedEtaText}</span> },
    { key: 'exp', header: 'الوصول المتوقع', wrap: true, render: s => <><span className="num">{s.expectedText}</span><div className="sub">{s.basis}</div></> },
    { key: 'drv', header: 'السائق / الشاحنة', sm: 'hide', render: s => <>{s.driver}<div className="sub num">{s.plate}</div></> },
    { key: 'next', header: 'الإجراء التالي', wrap: true, render: s => s.nextActor },
  ]
  const orderCols: Column<OpenOrder>[] = [
    { key: 'no', header: 'طلب مفتوح', sm: 'lead', render: x => <><Link className="num" to={`/orders/${x.id}`}><b>{x.no}</b></Link> <span className="sub">{x.statusLabel} · {x.priority}</span></> },
    { key: 'q', header: 'المطلوب', num: true, render: x => f.qty(x.qtyRequested) },
    { key: 'p', header: 'على رحلات', num: true, render: x => f.qty(x.planned) },
    { key: 'u', header: 'غير موزّع', num: true, render: x => f.qty(x.unplanned) },
    { key: 'to', header: 'التسليم حتى', render: x => <span className="num">{x.requestedToText}</span> },
    { key: 'n', header: 'الإجراء التالي', wrap: true, render: x => x.nextActor },
  ]
  const moveCols: Column<Movement>[] = [
    { key: 'seq', header: '#', render: m => <span className="num">{m.seq}</span> },
    { key: 'at', header: 'الوقت', sm: 'lead', render: m => <span className="num">{m.atText}</span> },
    { key: 'k', header: 'الحركة', render: m => <Badge tone={m.kind === 'Receipt' ? 'ok' : m.kind === 'Count' ? (m.qty !== 0 ? 'warn' : 'neutral') : m.kind.startsWith('Transfer') ? 'info' : 'neutral'}>{m.kindLabel}</Badge> },
    { key: 'q', header: 'الكمية', num: true, render: m => <span className={m.qty > 0 ? 'so-in' : m.qty < 0 ? 'so-out' : ''}>{f.signedQty(m.qty)}</span> },
    { key: 'b', header: 'الرصيد بعدها', num: true, render: m => f.qty(m.balanceAfter, false) },
    { key: 'r', header: 'المرجع', render: m => <>{m.tripId ? <Link className="num" to={`/trips?open=${m.tripId}`}>{m.tripNo}</Link> : null} <span className="sub">{m.ref}</span></> },
    { key: 'n', header: 'ملاحظة / ربط الجرد', wrap: true, render: m => <>{m.kind === 'Count' && <div className="sub num">الدفتر {f.qty(m.bookBefore, false)} · المقاس {f.qty(m.actual, false)}</div>}
      {m.countLink && <div className="so-link">{m.countLink.receipt?.tripId ? <Link to={`/trips?open=${m.countLink.receipt.tripId}`}>{m.countLink.text}</Link> : m.countLink.text}</div>}
      <span className="sub">{m.note}</span></> },
  ]
  const crit = o.alerts.filter(a => a.level === 'critical').length

  return (
    <div className="siteops">
      <PageHeader crumbs={[{ label: 'تشغيل المواقع', to: '/sites' }]} icon={Building} title={o.site.name}
        chips={crit > 0 ? <Badge tone="crit" icon={Siren}>{crit} تنبيه عاجل</Badge> : <Badge tone="ok" icon={CircleCheck}>لا تنبيهات عاجلة</Badge>}
        subtitle={<>{o.site.site}{o.site.project && ` · ${o.site.project}`} · الآن <span className="num">{o.nowText}</span></>}
        actions={o.can.disruptions && o.disruptions > 0 && <Button variant="ghost" icon={Siren} to="/disruptions">مركز معالجة التعثر ({o.disruptions})</Button>} />
      {act.banner}

      <section className="so-alerts" aria-label="تنبيهات الموقع">
        {o.alerts.length === 0 && <div className="so-alert ok"><CircleCheck size={18} aria-hidden />لا تنبيهات: الخزانات فوق حد الأمان حتى أقرب وصول.</div>}
        {o.alerts.map((a, i) => (
          <div key={i} className={`so-alert ${a.level}`} data-code={a.code}>
            <div className="so-alert-h"><Badge tone={levelTone[a.level]}>{levelLabel[a.level]}</Badge><b>{a.title}</b></div>
            <div className="so-reason"><span className="sub">السبب: </span>{a.reason}</div>
            {a.actions.length > 0 && <div className="row so-actions">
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
              <Gauge balance={t.balance} capacity={t.capacity} safety={t.safetyLevel} sensor={t.sensor?.reading} low={low} label={`الرصيد ${Math.round(t.pct)}٪ من السعة`} />
              <div className="so-read">
                <div className="so-book"><span className="sub">الرصيد الدفتري</span><b className="num">{f.qty(t.balance)}</b><span className="sub num">{t.pct}% من {f.qty(t.capacity, false)}</span></div>
                <div className="so-sens"><span className="sub"><Radio size={12} aria-hidden /> قراءة الحساس</span>{t.sensor ? <>
                  <b className="num">{f.qty(t.sensor.reading)}</b>
                  <span className={`sub num ${t.sensor.stale ? 'warn' : ''}`}>{t.sensor.atText}{t.sensor.stale && ' (قديمة)'}</span>
                  {t.sensor.diff != null && <span className={`num so-sdiff ${t.sensor.diff ? 'd' : ''}`}>الفرق عن الدفتر {f.signedQty(t.sensor.diff)}</span>}</> : <span className="sub">لا يوجد حساس</span>}</div>
              </div>
              <div className="so-kv">
                <div><span className="sub">حد الأمان</span><b className="num">{f.qty(t.safetyLevel)}</b></div>
                <div><span className="sub">الاستهلاك اليومي</span><b className="num">{f.qty(t.rate, false)}</b>
                  <span className="sub">المخطط <span className="num">{f.qty(t.plannedDaily, false)}</span> · الفعلي <span className="num">{t.actualDaily == null ? '—' : f.qty(t.actualDaily, false)}</span>{t.actualDays > 0 && <> (<span className="num">{t.actualDays}</span> يومًا)</>}</span></div>
                <div><span className="sub">أيام التغطية فوق الحد</span><b className="num">{t.daysOfCover ?? '—'}</b></div>
              </div>
              <div className="so-proj"><div className="so-proj-h"><b>التوقع مقابل أقرب وصول</b><span className="sub">الحساب على: {t.rateBasis}</span></div>
                <Projection t={t} />
                <div className="so-arr">{t.nextArrival ? <><Truck size={14} aria-hidden /><span>أقرب وصول مؤكد <b className="num">{t.nextArrival.atText}</b> · <Link to={`/trips?open=${t.nextArrival.tripId}`} className="num">{t.nextArrival.tripNo}</Link> · <span className="num">{f.qty(t.nextArrival.qty)}</span></span>
                  {t.nextArrival.late && <Badge tone="crit">متأخرة</Badge>}<div className="sub">{t.nextArrival.basis}</div></> : <span className="sub">لا يوجد وصول مؤكد.</span>}</div>
              </div>
            </Card>)
        })}
        {o.tanks.length === 0 && <Card><EmptyState icon={Fuel} title="لا توجد خزانات مسجّلة لهذا الموقع." text="أضفها من «البيانات الأساسية»." /></Card>}
      </section>

      <Modal open={!!form} onClose={() => setForm(null)} title={form ? `${form.kind === 'Issue' ? 'صرف من' : form.kind === 'Transfer' ? 'تحويل من' : 'جرد'} «${tankName(form.tankId)}»` : ''} width={520}>
        {form && <form id="tank-form" onSubmit={submitMovement} aria-label="حركة خزان" className="ds-stack">
          <div className="ds-form-grid">
            <Field label={form.kind === 'Count' ? 'الكمية المقاسة' : 'الكمية'} required><input name="qty" type="number" min={0} step="any" required /></Field>
            {form.kind === 'Transfer' && <Field label="إلى خزان" required><select name="toTankId" required>{o.tanks.filter(x => x.id !== form.tankId && x.isActive).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
            <Field label="المرجع" hint="سند الصرف، رقم التحويل…"><input name="ref" maxLength={60} /></Field>
            <Field label={form.kind === 'Count' ? 'من قاس ومتى' : 'ملاحظة'} required={form.kind === 'Count'}><input name="note" maxLength={500} required={form.kind === 'Count'} /></Field>
          </div>
          <div className="row"><Button type="submit" variant="primary" disabled={act.busy}>حفظ</Button><Button onClick={() => setForm(null)}>إغلاق</Button></div>
        </form>}
      </Modal>

      {o.shipments && (
        <Card flush title="الشحنات القادمة" icon={Truck} actions={<span className="ds-count num">{o.shipments.length}</span>} className="so-card">
          <DataTable columns={shipCols} rows={o.shipments} rowKey={s => s.tripId} rowClass={s => s.disrupted ? 'flag' : undefined} empty="لا توجد شحنات مفتوحة لهذا الموقع." />
          {o.orders && o.orders.length > 0 && <div className="so-orders"><DataTable columns={orderCols} rows={o.orders} rowKey={x => x.id} /></div>}
        </Card>)}

      <div className="so-two">
        <Card title="المستلمون في الموقع" icon={UsersRound}>
          {o.recipients.length === 0 ? <div className="sub">لا يوجد مستلم مسجّل للموقع.</div> : (
            <ul className="so-list">{o.recipients.map((r, i) => <li key={i}><b>{r.name ?? '—'}</b> {r.phone && <span className="num" dir="ltr">{r.phone}</span>}{r.masked && <span className="sub"> (مخفي)</span>}</li>)}</ul>)}
        </Card>
        <Card title={`الموافقات والمراجعات المفتوحة (${o.approvals.length})`} icon={ClipboardList}>
          {o.approvals.length === 0 ? <div className="sub">لا توجد موافقات مفتوحة لهذا الموقع.</div> : (
            <ul className="so-list">{o.approvals.map(x => (
              <li key={x.kind + x.id}><Link to={x.link}><b>{x.title}</b></Link><div className="sub">{x.reason} · على الإجراء: {x.actor}{!x.allowed && ' (ليست لديك صلاحيته)'}</div></li>))}</ul>)}
        </Card>
      </div>

      {o.cost && (
        <Card title="تكلفة اللتر الفعلية للموقع" icon={Wallet} className="so-card" footer={<span className="sub">الأساس: {o.cost.basis}.{o.cost.tripsWithoutRate > 0 && ` ${o.cost.tripsWithoutRate} رحلة بلا أجرة نقل محسوبة بصفر.`}</span>}>
          <StatStrip min={180}>
            <StatTile compact icon={Banknote} label="الوقود" value={f.money(o.cost.fuel)} sub={<span className="num">{f.rate(o.cost.fuelPerUnit)}</span>} />
            <StatTile compact icon={Truck} label="النقل" value={f.money(o.cost.transport)} sub={<span className="num">{f.rate(o.cost.transportPerUnit)}</span>} />
            <StatTile compact icon={Coins} label="الرسوم المعتمدة" value={f.money(o.cost.charges)} sub={<span className="num">{f.rate(o.cost.chargesPerUnit)}</span>} />
            <StatTile compact icon={Wallet} label="الإجمالي" value={f.money(o.cost.total)} sub={<><span className="num">{o.cost.trips}</span> رحلة معتمدة</>} />
            <StatTile compact icon={Scale} tone="info" label={`تكلفة ${o.settings.unitLabel} الفعلية`} value={f.rate(o.cost.perUnit)} sub={<>على <span className="num">{f.qty(o.cost.qty)}</span> بسند الاستلام</>} />
          </StatStrip>
        </Card>)}

      {ledger && (
        <Card flush title={`سجل الخزان: ${ledger.tankName}`} icon={History} className="so-card so-ledger"
          actions={ledger.movements.length > 12 && <Button size="sm" variant="quiet" onClick={() => setAllRows(!allRows)}>{allRows ? 'آخر 12 حركة' : `عرض الكل (${ledger.movements.length})`}</Button>}>
          {o.ledgers.length > 1 && <div className="so-ltabs"><Tabs label="الخزان" value={ledger.tankId} onChange={k => { setLedgerTab(k); setAllRows(false) }} items={o.ledgers.map(l => ({ key: l.tankId, label: l.tankName, count: l.movements.length }))} /></div>}
          <DataTable columns={moveCols} rows={allRows ? ledger.movements : ledger.movements.slice(0, 12)} rowKey={m => m.id} rowClass={m => m.kind === 'Count' && m.qty !== 0 ? 'flag' : undefined} empty="لا توجد حركات." />
        </Card>)}
    </div>
  )
}
