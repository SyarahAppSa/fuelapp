// «مطابقة الشحنة»: for every trip of an order the quantity at each stage — requested → loaded (loading document) → delivered (meter) →
// confirmed by the customer's receipt → added to the site tank → invoiced — with the difference from the previous stage, the evidence that
// opens from here (photos and documents), who did and who approved it. The stage where a difference first appears is highlighted.
// Below: the actual cost (fuel, transport, approved charges, cost per unit), the trip charges and the invoices of the order.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ApiError, api, blobUrl, download, post } from '../api'
import { Field, Panel, useAction } from '../ui'
import { DEFAULT_SETTINGS, formatters, type CompanySettings } from '../company'
import { CHAIN_DEF } from '../glossary'

type StageKey = 'requested' | 'loaded' | 'delivered' | 'receipt' | 'tank' | 'invoiced'
interface Evidence { kind: 'photo' | 'document' | 'movement' | 'invoice'; label: string; attachmentId?: string; url?: string; at?: string; by?: string; canOpen: boolean; ref?: string }
interface Stage {
  key: StageKey; label: string; qty?: number | null; diffFromPrevious?: number | null; withinTolerance: boolean; isFirstDiff: boolean; at?: string; by?: string; docNo?: string
  approvedBy?: string; note?: string; status?: string; evidence: Evidence[]; detail?: Record<string, unknown> | null
}
interface Charge { id: string; kind: string; kindLabel: string; amount?: number | null; note: string; status: 'Pending' | 'Approved' | 'Rejected'; createdAt: string; createdBy?: string; decidedBy?: string; decisionNote?: string; invoiced: boolean }
interface TripRow {
  id: string; no: string; status: string; statusLabel: string; driver?: string; plate?: string; eta?: string; tankId?: string; tolerance: number
  firstDiffStage?: StageKey | null; firstDiffLabel?: string | null; fillReport: { id: string; no: string; status: string } | null; stages: Stage[]; charges: Charge[]
}
interface InvoiceLine { id: string; lineNo: number; kind: 'Trip' | 'Charge'; tripId: string; description: string; qty: number; unitPrice: number; amount: number }
interface Invoice { id: string; no: string; status: 'Draft' | 'Issued'; statusLabel: string; currency: string; vatRate: number; subtotal: number; vat: number; total: number; createdAt: string; createdBy?: string; issuedAt?: string; issuedBy?: string; lines: InvoiceLine[] }
interface Recon {
  order: { id: string; no: string; customerId: string; customerName: string; site: string; typeLabel: string; product: string; qtyRequested: number; tankId?: string; statusLabel: string }
  settings: CompanySettings
  stages: { key: StageKey; label: string }[]
  totals: { key: StageKey; label: string; qty?: number | null }[]
  trips: TripRow[]
  cost: { basis: string; receiptQty: number; transportRatePerLiter?: number; fuelPricePerLiter?: number; fuel: number; transport: number; charges: number; pendingCharges: number; total: number; costPerLiter?: number; currency: string } | null
  tanks: { id: string; name: string; product: string; capacity: number; balance: number; safetyLevel: number; isActive: boolean }[]
  invoices: Invoice[] | null
  can: { invoice: boolean; addCharge: boolean; decideCharge: boolean; setTank: boolean; money: boolean }
}

const chargeKinds: [string, string][] = [['Waiting', 'رسوم انتظار'], ['Toll', 'رسوم طريق'], ['Return', 'رسوم إرجاع'], ['Other', 'رسوم أخرى']]
const chargeChip = { Pending: 'st-AwaitingApproval', Approved: 'st-Approved', Rejected: 'st-Cancelled' } as const
const chargeStatus = { Pending: 'بانتظار الاعتماد', Approved: 'معتمدة', Rejected: 'مرفوضة' } as const

export default function Reconciliation() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const act = useAction()
  const [zoom, setZoom] = useState<{ url: string; label: string; id: string } | null>(null)
  const [openErr, setOpenErr] = useState('')
  const [chargeFor, setChargeFor] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['order', id, 'reconciliation'], queryFn: () => api<Recon>(`/api/orders/${id}/reconciliation`) })
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const r = q.data
  if (!r) return <div className="sub">جارٍ التحميل…</div>
  const f = formatters(r.settings ?? DEFAULT_SETTINGS)

  async function open(e: Evidence) {
    setOpenErr('')
    if (e.kind === 'invoice') { document.getElementById(`inv-${e.ref}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
    if (!e.attachmentId) return
    try {
      // evidence photos open in the viewer; a document that is not an image (PDF) is downloaded instead (see onError below)
      setZoom({ url: await blobUrl(`/api/attachments/${e.attachmentId}`), label: e.label, id: e.attachmentId })
    } catch (x) { setOpenErr(x instanceof ApiError && x.status === 403 ? `لا تملك صلاحية فتح «${e.label}».` : (x as Error).message) }
  }
  function addCharge(ev: FormEvent<HTMLFormElement>, tripId: string) {
    ev.preventDefault()
    const fd = new FormData(ev.currentTarget)
    act.run(async () => { await post('/api/charges', { tripId, kind: fd.get('kind'), amount: Number(fd.get('amount')), note: String(fd.get('note') ?? '') }); setChargeFor(null) }, 'أُضيفت الرسوم بانتظار الاعتماد.')
  }
  function decide(c: Charge, approve: boolean) {
    const note = approve ? '' : window.prompt('سبب رفض الرسوم') ?? ''
    if (!approve && !note.trim()) return
    act.run(() => post(`/api/charges/${c.id}/${approve ? 'approve' : 'reject'}`, { note }), approve ? 'اعتُمدت الرسوم.' : 'رُفضت الرسوم.')
  }
  const setTank = (tripId: string, tankId: string) => act.run(() => api(`/api/trips/${tripId}/tank`, { method: 'PUT', body: JSON.stringify({ tankId: tankId || null }) }), 'حُدّد خزان الرحلة.')

  return (
    <div className="recon">
      <div className="spread noprint">
        <div className="row">
          <button className="btn" onClick={() => nav(-1)}>← رجوع</button>
          <Link className="btn" to={`/orders/${r.order.id}`}>مركز الطلب</Link>
          <h1>مطابقة الشحنة <span className="num">{r.order.no}</span></h1>
          <span className="chip st-EnRoute">{r.order.statusLabel}</span>
        </div>
        <button className="btn" onClick={() => window.print()}>طباعة</button>
      </div>
      <div className="sub" style={{ marginTop: 4 }}>{r.order.customerName} · {r.order.site} · {r.order.typeLabel} {r.order.product} · المطلوب <span className="num">{f.qty(r.order.qtyRequested)}</span></div>
      {act.banner}
      {openErr && <div className="err" role="alert" style={{ margin: '8px 0' }}>{openErr}</div>}

      <section className="recon-totals" aria-label="إجمالي المراحل">
        {r.totals.map((t, i) => {
          const prev = i > 0 ? r.totals.slice(0, i).reverse().find(x => x.qty != null)?.qty : null
          const d = t.qty != null && prev != null ? t.qty - prev : null
          return (
            <div key={t.key} className="recon-total">
              <div className="sub">{t.label}</div>
              <div className="v num">{f.qty(t.qty, false)}</div>
              {i > 1 && <div className={`num ${d ? 'recon-d' : 'sub'}`}>{d == null ? '—' : f.signedQty(d)}</div>}
              {i === 1 && <div className="sub">من المطلوب</div>}
            </div>)
        })}
      </section>

      {r.trips.length === 0 && <div className="card" style={{ padding: 16, marginTop: 14 }}>لا توجد رحلات على هذا الطلب بعد.</div>}
      {r.trips.map(t => {
        const received = t.stages.find(s => s.key === 'tank')?.qty != null
        return (
          <section key={t.id} className="panel recon-trip" style={{ marginTop: 14 }} aria-label={`الرحلة ${t.no}`}>
            <div className="hd spread">
              <div className="row">
                <h3 className="num"><Link to={`/trips?open=${t.id}`}>{t.no}</Link></h3>
                <span className={`chip st-${t.status}`}>{t.statusLabel}</span>
                <span className="sub">{t.driver ?? '—'} · <span className="num">{t.plate ?? '—'}</span>{t.eta && <> · الوصول المتوقع <span className="num">{f.time(t.eta)}</span></>}</span>
                {t.fillReport && <Link className="sub" to={`/fill-reports/${t.fillReport.id}`}>تقرير التعبئة <span className="num">{t.fillReport.no}</span></Link>}
              </div>
              <div className="row">
                {t.firstDiffStage ? <span className="chip st-UnderReview" data-first-diff={t.firstDiffStage}>أول فرق: {t.firstDiffLabel}</span> : <span className="chip st-Approved">الكميات متطابقة</span>}
                <span className="sub">المسموح ±<span className="num">{f.qty(t.tolerance, false)}</span></span>
              </div>
            </div>
            <ol className="recon-chain">
              {t.stages.map(s => {
                const cls = s.isFirstDiff ? (s.withinTolerance ? 'first warn' : 'first bad') : s.diffFromPrevious && !s.withinTolerance ? 'bad' : ''
                return (
                  <li key={s.key} className={`recon-stage ${cls}`} data-stage={s.key}>
                    <div className="recon-label">{s.label}{s.isFirstDiff && <span className="recon-flag">ظهر الفرق هنا</span>}</div>
                    <div className="recon-qty num">{s.qty == null ? '—' : f.qty(s.qty)}</div>
                    {s.diffFromPrevious != null && (
                      <div className={`recon-diff num ${s.diffFromPrevious === 0 ? 'zero' : s.withinTolerance ? 'warn' : 'bad'}`}>
                        {s.diffFromPrevious === 0 ? 'بلا فرق' : `${f.signedQty(s.diffFromPrevious)} عن السابقة${s.withinTolerance ? ' (ضمن المسموح)' : ' (خارج المسموح)'}`}
                      </div>)}
                    {s.status && <div className="recon-status">{s.status}</div>}
                    {s.docNo && <div className="sub">المرجع <span className="num">{s.docNo}</span></div>}
                    {(s.at || s.by) && <div className="sub"><span className="num">{f.time(s.at)}</span>{s.by && ` · ${s.by}`}</div>}
                    {s.key === 'tank' && s.detail && 'balanceAfter' in s.detail && (
                      <div className="sub">{String(s.detail.tankName ?? '')} · الرصيد بعدها <span className="num">{f.qty(s.detail.balanceAfter as number)}</span></div>)}
                    {s.key === 'invoiced' && s.detail?.lineAmount != null && <div className="sub">قيمة السطر <span className="num">{f.money(s.detail.lineAmount as number)}</span></div>}
                    {s.key === 'delivered' && s.detail?.meterBefore != null && (
                      <div className="sub">العداد <span className="num">{f.qty(s.detail.meterBefore as number, false)} ← {f.qty(s.detail.meterAfter as number, false)}</span></div>)}
                    {s.approvedBy && <div className="recon-ok">اعتمد: {s.approvedBy}</div>}
                    {s.note && <div className="sub recon-note">{s.note}</div>}
                    {s.key === 'tank' && !received && r.can.setTank && t.status !== 'Cancelled' && r.tanks.length > 0 && (
                      <label className="sub">خزان الرحلة
                        <select value={t.tankId ?? ''} onChange={e => setTank(t.id, e.target.value)} disabled={act.busy} aria-label={`خزان الرحلة ${t.no}`}>
                          <option value="">— خزان الطلب أو الوحيد —</option>
                          {r.tanks.filter(x => x.isActive).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>
                      </label>)}
                    {s.evidence.length > 0 && (
                      <ul className="recon-ev">
                        {s.evidence.map((e, i) => (
                          <li key={i}>
                            {e.attachmentId || e.kind === 'invoice'
                              ? <button className="btn ev" disabled={!e.canOpen} title={e.canOpen ? `فتح ${e.label}` : 'لا تملك صلاحية فتحه'} onClick={() => open(e)}>{e.kind === 'invoice' ? '🧾' : '🖼'} {e.label}</button>
                              : <span className="ev-doc">📄 {e.label}</span>}
                            {e.at && <span className="sub num"> {f.time(e.at)}</span>}
                          </li>))}
                      </ul>)}
                  </li>)
              })}
            </ol>
            <div className="recon-charges">
              <div className="spread"><b>رسوم الرحلة</b>{r.can.addCharge && t.status !== 'Cancelled' && <button className="btn" onClick={() => setChargeFor(chargeFor === t.id ? null : t.id)}>إضافة رسوم</button>}</div>
              {chargeFor === t.id && (
                <form className="fg" onSubmit={e => addCharge(e, t.id)} style={{ marginTop: 8 }}>
                  <Field label="النوع"><select name="kind">{chargeKinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                  <Field label={`المبلغ (${r.settings.currency}) *`}><input name="amount" type="number" min={0.01} step={0.01} required /></Field>
                  <Field label="السبب *"><input name="note" required minLength={3} maxLength={500} /></Field>
                  <div className="actions"><button className="btn pri" disabled={act.busy}>حفظ</button></div>
                </form>)}
              {t.charges.length === 0 ? <div className="sub">لا توجد رسوم.</div> : (
                <ul className="recon-charge-list">{t.charges.map(c => (
                  <li key={c.id}>
                    <span className={`chip ${chargeChip[c.status]}`}>{chargeStatus[c.status]}</span> {c.kindLabel} {c.amount != null && <b className="num">{f.money(c.amount)}</b>} — {c.note}
                    <span className="sub"> · {c.createdBy}{c.decidedBy && ` · قرار: ${c.decidedBy}`}{c.decisionNote && ` (${c.decisionNote})`}{c.invoiced && ' · مفوترة'}</span>
                    {c.status === 'Pending' && r.can.decideCharge && <span className="row" style={{ display: 'inline-flex', marginInlineStart: 8 }}>
                      <button className="btn" disabled={act.busy} onClick={() => decide(c, true)}>اعتماد</button><button className="btn" disabled={act.busy} onClick={() => decide(c, false)}>رفض</button></span>}
                  </li>))}</ul>)}
            </div>
          </section>)
      })}

      {r.cost && (
        <Panel title="التكلفة الفعلية">
          <div className="recon-cost">
            <div><div className="sub">الوقود {r.cost.fuelPricePerLiter != null && <span className="num">({f.rate(r.cost.fuelPricePerLiter)})</span>}</div><b className="num">{f.money(r.cost.fuel)}</b></div>
            <div><div className="sub">النقل <span className="num">({f.rate(r.cost.transportRatePerLiter)})</span></div><b className="num">{f.money(r.cost.transport)}</b></div>
            <div><div className="sub">الرسوم المعتمدة</div><b className="num">{f.money(r.cost.charges)}</b>{r.cost.pendingCharges > 0 && <div className="sub">بانتظار الاعتماد <span className="num">{f.money(r.cost.pendingCharges)}</span></div>}</div>
            <div><div className="sub">الإجمالي</div><b className="num">{f.money(r.cost.total)}</b></div>
            <div className="hl"><div className="sub">تكلفة {r.settings.unitLabel} الفعلية</div><b className="num">{r.cost.costPerLiter == null ? '—' : f.rate(r.cost.costPerLiter)}</b><div className="sub">على <span className="num">{f.qty(r.cost.receiptQty)}</span> بسند الاستلام</div></div>
          </div>
          <div className="sub" style={{ padding: '0 16px 12px' }}>الأساس: {r.cost.basis}. الأسعار من الطلب، والعملة من إعدادات الشركة.</div>
        </Panel>)}

      {r.invoices && (
        <Panel title={`الفواتير (${r.invoices.length})`} actions={r.can.invoice ? <button className="btn pri" disabled={act.busy}
          onClick={() => act.run(() => post(`/api/orders/${r.order.id}/invoice`), 'أُنشئت مسودة الفاتورة من الرحلات المعتمدة غير المفوترة.')}>إنشاء مسودة فاتورة</button> : undefined}>
          {r.invoices.length === 0 && <div className="sub" style={{ padding: 16 }}>لا توجد فواتير بعد. المسودة تُنشأ من الرحلات المعتمدة غير المفوترة ورسومها المعتمدة.</div>}
          {r.invoices.map(inv => (
            <div key={inv.id} id={`inv-${inv.id}`} className="recon-invoice">
              <div className="spread">
                <div className="row"><b className="num">{inv.no}</b><span className={`chip ${inv.status === 'Issued' ? 'st-Approved' : 'st-AwaitingApproval'}`}>{inv.statusLabel}</span>
                  <span className="sub">أنشأها {inv.createdBy} · <span className="num">{f.time(inv.createdAt)}</span>{inv.issuedAt && <> · أصدرها {inv.issuedBy} · <span className="num">{f.time(inv.issuedAt)}</span></>}</span></div>
                {inv.status === 'Draft' && r.can.invoice && <button className="btn pri" disabled={act.busy}
                  onClick={() => { if (window.confirm(`إصدار الفاتورة ${inv.no}؟ لا تُعدَّل بعد الإصدار.`)) act.run(() => post(`/api/invoices/${inv.id}/issue`), `صدرت الفاتورة ${inv.no}.`) }}>إصدار الفاتورة</button>}
              </div>
              <div className="tblw"><table>
                <thead><tr><th>#</th><th>البيان</th><th className="hide-sm">الكمية</th><th className="hide-sm">سعر الوحدة</th><th>المبلغ</th></tr></thead>
                <tbody>{inv.lines.map(l => <tr key={l.id}><td className="num">{l.lineNo}</td><td style={{ whiteSpace: 'normal' }}>{l.description}</td>
                  <td className="num hide-sm">{l.kind === 'Trip' ? f.qty(l.qty) : '1'}</td><td className="num hide-sm">{l.kind === 'Trip' ? f.rate(l.unitPrice) : f.money(l.unitPrice)}</td><td className="num">{f.money(l.amount)}</td></tr>)}</tbody>
                <tfoot>
                  <tr><td colSpan={4}>المجموع قبل الضريبة</td><td className="num">{f.money(inv.subtotal)}</td></tr>
                  <tr><td colSpan={4}>ضريبة القيمة المضافة <span className="num">{Math.round(inv.vatRate * 10000) / 100}%</span></td><td className="num">{f.money(inv.vat)}</td></tr>
                  <tr><td colSpan={4}><b>الإجمالي</b></td><td className="num"><b>{f.money(inv.total)}</b></td></tr>
                </tfoot>
              </table></div>
            </div>))}
        </Panel>)}

      <details className="legend-box" data-glossary style={{ marginTop: 14 }}>
        <summary>ما معنى كل مرحلة؟</summary>
        <dl>{CHAIN_DEF.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
          <div><dt>التوقيت والعملة</dt><dd>الأوقات بالمنطقة الزمنية للشركة ({r.settings.timeZone})، والمبالغ بعملتها ({r.settings.currency}).</dd></div></dl>
      </details>
      {zoom && <div className="lightbox" role="dialog" aria-label={zoom.label} onClick={() => { URL.revokeObjectURL(zoom.url); setZoom(null) }}><img src={zoom.url} alt={zoom.label} onError={() => { const z = zoom; setZoom(null); download(`/api/attachments/${z.id}`, z.label).catch(x => setOpenErr((x as Error).message)) }} /><div className="lightbox-cap">{zoom.label} — اضغط للإغلاق</div></div>}
    </div>
  )
}
