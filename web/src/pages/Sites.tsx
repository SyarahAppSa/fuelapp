// «تشغيل الموقع»: one customer site on one page — its tanks (book balance vs the sensor, usage, days of cover, the projected time it falls under
// its safety level against the next confirmed arrival), the incoming shipments with who acts next, the recipients, the open approvals, the tank
// ledger (issue / transfer / count, counts linked to the last receipt) and the cost per unit. Every alert states its reason and the action available.
// «المواقع»: the list of sites with their tanks.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, post } from '../api'
import { Field, Panel, useAction } from '../ui'
import { DEFAULT_SETTINGS, formatters, type CompanySettings } from '../company'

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

/** «المواقع»: every site with its tanks; a site opens its operations page. */
export function SitesList() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['sites'], queryFn: () => api<SiteListRow[]>('/api/sites') })
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const rows = q.data ?? []
  return (
    <>
      <h1>تشغيل المواقع</h1>
      <div className="sub">كل موقع تسليم وخزاناته. افتح الموقع لترى الشحنات القادمة وتوقع الرصيد والموافقات المفتوحة وسجل الخزان.</div>
      <Panel title={`المواقع (${rows.length})`}>
        <div className="tblw"><table>
          <thead><tr><th>العميل / الموقع</th><th>الخزانات</th><th>الرصيد</th><th>أيام التغطية</th></tr></thead>
          <tbody>{rows.map(s => (
            <tr key={s.id} className={`click ${s.tanks.some(t => t.belowSafety) ? 'flag' : ''}`} onClick={() => nav(`/sites/${s.id}`)}>
              <td><Link to={`/sites/${s.id}`} onClick={e => e.stopPropagation()}><b>{s.name}</b></Link><div className="sub">{s.site}{s.project && ` · ${s.project}`}</div></td>
              <td>{s.tanks.length === 0 ? <span className="sub">لا خزانات</span> : s.tanks.map(t => <div key={t.id}>{t.name}{t.belowSafety && <span className="chip st-UnderReview" style={{ marginInlineStart: 6 }}>تحت حد الأمان</span>}</div>)}</td>
              <td className="num">{s.tanks.map(t => <div key={t.id}>{Math.round(t.balance).toLocaleString('en-US')} / {Math.round(t.capacity).toLocaleString('en-US')}</div>)}</td>
              <td className="num">{s.tanks.map(t => <div key={t.id}>{t.daysOfCover ?? '—'}</div>)}</td>
            </tr>))}</tbody>
        </table></div>
        {rows.length === 0 && <div className="sub" style={{ padding: 16 }}>لا توجد مواقع.</div>}
      </Panel>
    </>
  )
}

export default function SiteOps() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const act = useAction()
  const [form, setForm] = useState<{ tankId: string; kind: 'Issue' | 'Transfer' | 'Count' } | null>(null)
  const q = useQuery({ queryKey: ['site', id, 'overview'], queryFn: () => api<Overview>(`/api/sites/${id}/overview`), refetchInterval: 120_000 })
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const o = q.data
  if (!o) return <div className="sub">جارٍ التحميل…</div>
  const f = formatters(o.settings ?? DEFAULT_SETTINGS)
  const tankName = (tid?: string) => o.tanks.find(t => t.id === tid)?.name ?? ''

  function run(a: Action) {
    if (a.kind === 'disruption') nav(`/disruptions?trip=${a.tripId}`)
    else if (a.kind === 'count') { setForm({ tankId: a.tankId, kind: 'Count' }); setTimeout(() => document.getElementById('tank-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50) }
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

  return (
    <div className="siteops">
      <div className="spread">
        <div className="row">
          <button className="btn" onClick={() => nav(-1)}>← رجوع</button>
          <Link className="btn" to="/sites">المواقع</Link>
          <h1>تشغيل الموقع</h1>
        </div>
        {o.can.disruptions && o.disruptions > 0 && <Link className="btn ghost" to="/disruptions">مركز معالجة التعثر ({o.disruptions})</Link>}
      </div>
      <div className="sub" style={{ marginTop: 4 }}><b>{o.site.name}</b> · {o.site.site}{o.site.project && ` · ${o.site.project}`} · الآن <span className="num">{o.nowText}</span></div>
      {act.banner}

      <section className="so-alerts" aria-label="تنبيهات الموقع">
        {o.alerts.length === 0 && <div className="card so-alert ok">لا تنبيهات: الخزانات فوق حد الأمان حتى أقرب وصول.</div>}
        {o.alerts.map((a, i) => (
          <div key={i} className={`card so-alert ${a.level}`} data-code={a.code}>
            <div className="row"><span className={`chip so-lv-${a.level}`}>{levelLabel[a.level]}</span><b>{a.title}</b></div>
            <div className="so-reason"><span className="sub">السبب: </span>{a.reason}</div>
            <div className="row so-actions">
              {a.actions.map((x, j) => <button key={j} className={`btn ${j === 0 ? 'pri' : ''}`} disabled={!x.allowed || act.busy} title={x.allowed ? undefined : 'ليست لديك صلاحية لهذا الإجراء'} onClick={() => run(x)}>{x.label}</button>)}
            </div>
          </div>))}
      </section>

      <section className="so-tanks" aria-label="الخزانات">
        {o.tanks.map(t => {
          const safetyPct = t.capacity > 0 ? (t.safetyLevel / t.capacity) * 100 : 0
          const low = t.balance <= t.safetyLevel
          return (
            <div key={t.id} className={`card so-tank ${low ? 'low' : ''} ${t.isActive ? '' : 'off'}`} data-tank={t.name}>
              <div className="spread"><h3>{t.name}</h3><span className="sub">{t.product}{!t.isActive && ' · موقوف'}</span></div>
              <div className="so-gauge" role="img" aria-label={`الرصيد ${Math.round(t.pct)}٪ من السعة`}>
                <div className="so-fill" style={{ width: `${Math.min(100, t.pct)}%` }} />
                <div className="so-safety" style={{ insetInlineStart: `${safetyPct}%` }} title="حد الأمان" />
              </div>
              <div className="so-kv">
                <div><span className="sub">الرصيد الدفتري</span><b className="num">{f.qty(t.balance)}</b><span className="sub num">{t.pct}% من {f.qty(t.capacity, false)}</span></div>
                <div><span className="sub">قراءة الحساس</span>{t.sensor ? <>
                  <b className="num">{f.qty(t.sensor.reading)}</b>
                  <span className={`sub num ${t.sensor.stale ? 'warn' : ''}`}>{t.sensor.atText}{t.sensor.stale && ' (قديمة)'}</span>
                  {t.sensor.diff != null && <span className="sub num">الفرق عن الدفتر {f.signedQty(t.sensor.diff)}</span>}</> : <span className="sub">لا يوجد حساس</span>}</div>
                <div><span className="sub">حد الأمان</span><b className="num">{f.qty(t.safetyLevel)}</b></div>
                <div><span className="sub">الاستهلاك اليومي</span><b className="num">{f.qty(t.rate, false)}</b>
                  <span className="sub">المخطط <span className="num">{f.qty(t.plannedDaily, false)}</span> · الفعلي <span className="num">{t.actualDaily == null ? '—' : f.qty(t.actualDaily, false)}</span>{t.actualDays > 0 && <> (<span className="num">{t.actualDays}</span> يومًا)</>}</span>
                  <span className="sub">الحساب على: {t.rateBasis}</span></div>
                <div><span className="sub">أيام التغطية فوق حد الأمان</span><b className="num">{t.daysOfCover ?? '—'}</b></div>
                <div className={t.nextArrival && t.belowSafetyAt && t.nextArrival.at && t.belowSafetyAt < t.nextArrival.at ? 'so-bad' : ''}>
                  <span className="sub">تحت حد الأمان</span><b className="num">{t.belowSafetyText}</b><span className="sub">ينفد <span className="num">{t.emptyText}</span></span></div>
                <div><span className="sub">أقرب وصول مؤكد</span>{t.nextArrival ? <>
                  <b className="num">{t.nextArrival.atText}</b><span className="sub"><Link to={`/trips?open=${t.nextArrival.tripId}`} className="num">{t.nextArrival.tripNo}</Link> · <span className="num">{f.qty(t.nextArrival.qty)}</span>{t.nextArrival.late && <span className="chip st-UnderReview" style={{ marginInlineStart: 4 }}>متأخرة</span>}</span>
                  <span className="sub">{t.nextArrival.basis}</span></> : <b>لا يوجد</b>}</div>
              </div>
              {o.can.editTanks && t.isActive && (
                <div className="row so-actions">
                  <button className="btn" onClick={() => setForm({ tankId: t.id, kind: 'Issue' })}>صرف</button>
                  <button className="btn" onClick={() => setForm({ tankId: t.id, kind: 'Transfer' })} disabled={o.tanks.filter(x => x.isActive).length < 2}>تحويل</button>
                  <button className="btn" onClick={() => setForm({ tankId: t.id, kind: 'Count' })}>جرد</button>
                </div>)}
            </div>)
        })}
        {o.tanks.length === 0 && <div className="card" style={{ padding: 16 }}>لا توجد خزانات مسجّلة لهذا الموقع. أضفها من «البيانات الأساسية».</div>}
      </section>

      {form && (
        <form id="tank-form" className="filter" onSubmit={submitMovement} aria-label="حركة خزان">
          <div className="spread"><b>{form.kind === 'Issue' ? 'صرف من' : form.kind === 'Transfer' ? 'تحويل من' : 'جرد'} «{tankName(form.tankId)}»</b><button type="button" className="btn" onClick={() => setForm(null)}>إغلاق</button></div>
          <div className="fg">
            <Field label={form.kind === 'Count' ? 'الكمية المقاسة *' : 'الكمية *'}><input name="qty" type="number" min={0} step="any" required /></Field>
            {form.kind === 'Transfer' && <Field label="إلى خزان *"><select name="toTankId" required>{o.tanks.filter(x => x.id !== form.tankId && x.isActive).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
            <Field label="المرجع (سند الصرف، رقم التحويل…)"><input name="ref" maxLength={60} /></Field>
            <Field label={form.kind === 'Count' ? 'من قاس ومتى *' : 'ملاحظة'}><input name="note" maxLength={500} required={form.kind === 'Count'} /></Field>
          </div>
          <div className="actions"><button className="btn pri" disabled={act.busy}>حفظ</button></div>
        </form>)}

      {o.shipments && (
        <Panel title={`الشحنات القادمة (${o.shipments.length})`}>
          <div className="tblw"><table>
            <thead><tr><th>الرحلة</th><th>الحالة</th><th>الخزان</th><th>الكمية</th><th>الموعد المجدول</th><th>الوصول المتوقع</th><th className="hide-sm">السائق / الشاحنة</th><th>الإجراء التالي</th></tr></thead>
            <tbody>{o.shipments.map(s => (
              <tr key={s.tripId} className={s.disrupted ? 'flag' : ''}>
                <td><Link className="num" to={`/trips?open=${s.tripId}`}>{s.tripNo}</Link>{s.orderNo && <div className="sub"><Link className="num" to={`/orders/${s.orderId}`}>{s.orderNo}</Link></div>}</td>
                <td><span className={`chip st-${s.status}`}>{s.statusLabel}</span>{s.disrupted && <div><Link className="sub" to={`/disruptions?trip=${s.tripId}`}>متعثرة: {s.disruption}</Link></div>}</td>
                <td>{s.tank ?? '—'}</td><td className="num">{f.qty(s.qty)}</td><td className="num">{s.plannedEtaText}</td>
                <td><span className="num">{s.expectedText}</span><div className="sub">{s.basis}</div></td>
                <td className="hide-sm">{s.driver}<div className="sub num">{s.plate}</div></td><td>{s.nextActor}</td>
              </tr>))}</tbody>
          </table></div>
          {o.shipments.length === 0 && <div className="sub" style={{ padding: 16 }}>لا توجد شحنات مفتوحة لهذا الموقع.</div>}
          {o.orders && o.orders.length > 0 && (
            <div className="tblw" style={{ borderTop: '1px solid var(--line)' }}><table>
              <thead><tr><th>طلب مفتوح</th><th>المطلوب</th><th>على رحلات</th><th>غير موزّع</th><th>التسليم حتى</th><th>الإجراء التالي</th></tr></thead>
              <tbody>{o.orders.map(x => (
                <tr key={x.id}><td><Link className="num" to={`/orders/${x.id}`}>{x.no}</Link> <span className="sub">{x.statusLabel} · {x.priority}</span></td><td className="num">{f.qty(x.qtyRequested)}</td>
                  <td className="num">{f.qty(x.planned)}</td><td className="num">{f.qty(x.unplanned)}</td><td className="num">{x.requestedToText}</td><td>{x.nextActor}</td></tr>))}</tbody>
            </table></div>)}
        </Panel>)}

      <div className="so-two">
        <Panel title="المستلمون في الموقع">
          {o.recipients.length === 0 ? <div className="sub" style={{ padding: 16 }}>لا يوجد مستلم مسجّل للموقع.</div> : (
            <ul className="so-list">{o.recipients.map((r, i) => <li key={i}><b>{r.name ?? '—'}</b> {r.phone && <span className="num" dir="ltr">{r.phone}</span>}{r.masked && <span className="sub"> (مخفي)</span>}</li>)}</ul>)}
        </Panel>
        <Panel title={`الموافقات والمراجعات المفتوحة (${o.approvals.length})`}>
          {o.approvals.length === 0 ? <div className="sub" style={{ padding: 16 }}>لا توجد موافقات مفتوحة لهذا الموقع.</div> : (
            <ul className="so-list">{o.approvals.map(x => (
              <li key={x.kind + x.id}><Link to={x.link}><b>{x.title}</b></Link><div className="sub">{x.reason} · على الإجراء: {x.actor}{!x.allowed && ' (ليست لديك صلاحيته)'}</div></li>))}</ul>)}
        </Panel>
      </div>

      {o.cost && (
        <Panel title="تكلفة اللتر الفعلية للموقع">
          <div className="recon-cost">
            <div><div className="sub">الوقود</div><b className="num">{f.money(o.cost.fuel)}</b><div className="sub num">{f.rate(o.cost.fuelPerUnit)}</div></div>
            <div><div className="sub">النقل</div><b className="num">{f.money(o.cost.transport)}</b><div className="sub num">{f.rate(o.cost.transportPerUnit)}</div></div>
            <div><div className="sub">الرسوم المعتمدة</div><b className="num">{f.money(o.cost.charges)}</b><div className="sub num">{f.rate(o.cost.chargesPerUnit)}</div></div>
            <div><div className="sub">الإجمالي</div><b className="num">{f.money(o.cost.total)}</b><div className="sub"><span className="num">{o.cost.trips}</span> رحلة معتمدة</div></div>
            <div className="hl"><div className="sub">تكلفة {o.settings.unitLabel} الفعلية</div><b className="num">{f.rate(o.cost.perUnit)}</b><div className="sub">على <span className="num">{f.qty(o.cost.qty)}</span> بسند الاستلام</div></div>
          </div>
          <div className="sub" style={{ padding: '0 16px 12px' }}>الأساس: {o.cost.basis}.{o.cost.tripsWithoutRate > 0 && ` ${o.cost.tripsWithoutRate} رحلة بلا أجرة نقل محسوبة بصفر.`}</div>
        </Panel>)}

      {o.ledgers.map(l => (
        <Panel key={l.tankId} title={`سجل الخزان: ${l.tankName}`}>
          <div className="tblw"><table>
            <thead><tr><th>#</th><th>الوقت</th><th>الحركة</th><th>الكمية</th><th>الرصيد بعدها</th><th>المرجع</th><th>ملاحظة / ربط الجرد</th></tr></thead>
            <tbody>{l.movements.map(m => (
              <tr key={m.id} className={m.kind === 'Count' && m.qty !== 0 ? 'flag' : ''}>
                <td className="num">{m.seq}</td><td className="num">{m.atText}</td><td>{m.kindLabel}</td><td className="num">{f.signedQty(m.qty)}</td><td className="num">{f.qty(m.balanceAfter, false)}</td>
                <td>{m.tripId ? <Link className="num" to={`/trips?open=${m.tripId}`}>{m.tripNo}</Link> : null} <span className="sub">{m.ref}</span></td>
                <td style={{ whiteSpace: 'normal' }}>{m.kind === 'Count' && <div className="sub num">الدفتر {f.qty(m.bookBefore, false)} · المقاس {f.qty(m.actual, false)}</div>}
                  {m.countLink && <div className="so-link">{m.countLink.receipt?.tripId ? <Link to={`/trips?open=${m.countLink.receipt.tripId}`}>{m.countLink.text}</Link> : m.countLink.text}</div>}
                  <span className="sub">{m.note}</span></td>
              </tr>))}</tbody>
          </table></div>
        </Panel>))}
    </div>
  )
}
