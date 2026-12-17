// «مطابقة الشحنة»: for every trip of an order the quantity at each stage — requested → loaded (loading document) → delivered (meter) →
// confirmed by the customer's receipt → added to the site tank → invoiced — with the difference from the previous stage, the evidence that
// opens from here (photos and documents), who did and who approved it. The stage where a difference first appears is highlighted.
// Below: the actual cost (fuel, transport, approved charges, cost per unit), the trip charges and the invoices of the order.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Banknote, CircleCheck, ClipboardList, Coins, FileText, Image as ImageIcon, Plus, Printer, Receipt, Scale, TriangleExclamationPoint, Truck, Wallet } from 'lucide-react'
import { ApiError, api, blobUrl, download, post } from '../api'
import { useAction } from '../ui'
import { DEFAULT_SETTINGS, formatters, type CompanySettings } from '../company'
import { CHAIN_DEF } from '../glossary'
import { Badge, Button, Card, Confirm, DataTable, EmptyState, Field, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusChip, type Tone } from '../ds'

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
const chargeTone: Record<Charge['status'], Tone> = { Pending: 'warn', Approved: 'ok', Rejected: 'muted' }
const chargeStatus = { Pending: 'بانتظار الاعتماد', Approved: 'معتمدة', Rejected: 'مرفوضة' } as const
const evIcon = { photo: ImageIcon, document: FileText, movement: Scale, invoice: Receipt } as const

export default function Reconciliation() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const act = useAction()
  const [zoom, setZoom] = useState<{ url: string; label: string; id: string } | null>(null)
  const [openErr, setOpenErr] = useState('')
  const [chargeFor, setChargeFor] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<Charge | null>(null)
  const [issuing, setIssuing] = useState<Invoice | null>(null)
  const q = useQuery({ queryKey: ['order', id, 'reconciliation'], queryFn: () => api<Recon>(`/api/orders/${id}/reconciliation`) })
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const r = q.data
  if (!r) return <div className="ds-stack"><Skeleton w={280} h={28} /><Skeleton h={90} /><Skeleton lines={5} h={18} gap={14} /></div>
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
  function reject(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const c = rejecting; if (!c) return
    const note = String(new FormData(ev.currentTarget).get('note') ?? '').trim()
    if (!note) return
    act.run(async () => { await post(`/api/charges/${c.id}/reject`, { note }); setRejecting(null) }, 'رُفضت الرسوم.')
  }
  const approveCharge = (c: Charge) => act.run(() => post(`/api/charges/${c.id}/approve`, { note: '' }), 'اعتُمدت الرسوم.')
  const setTank = (tripId: string, tankId: string) => act.run(() => api(`/api/trips/${tripId}/tank`, { method: 'PUT', body: JSON.stringify({ tankId: tankId || null }) }), 'حُدّد خزان الرحلة.')
  const diffTrips = r.trips.filter(t => t.firstDiffStage).length

  return (
    <div className="recon">
      <PageHeader className="noprint-actions" crumbs={[{ label: 'طلبات العملاء', to: '/orders' }, { label: r.order.no, to: `/orders/${r.order.id}` }]} icon={Scale}
        title={<>مطابقة الشحنة <span className="num">{r.order.no}</span></>}
        chips={<><Badge tone="info" dot>{r.order.statusLabel}</Badge>{diffTrips > 0 ? <Badge tone="crit" icon={TriangleExclamationPoint}>فروق في {diffTrips} رحلة</Badge> : r.trips.length > 0 && <Badge tone="ok" icon={CircleCheck}>الكميات متطابقة</Badge>}</>}
        subtitle={<>{r.order.customerName} · {r.order.site} · {r.order.typeLabel} {r.order.product} · المطلوب <span className="num">{f.qty(r.order.qtyRequested)}</span></>}
        actions={<span className="row noprint"><Button variant="quiet" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button><Button icon={ClipboardList} to={`/orders/${r.order.id}`}>مركز الطلب</Button><Button variant="quiet" icon={Printer} onClick={() => window.print()}>طباعة</Button></span>} />
      {act.banner}
      {openErr && <div className="err" role="alert" style={{ margin: '8px 0' }}>{openErr}</div>}

      <section className="rc-flow" aria-label="إجمالي المراحل">
        {r.totals.map((t, i) => {
          const prev = i > 0 ? r.totals.slice(0, i).reverse().find(x => x.qty != null)?.qty : null
          const d = t.qty != null && prev != null ? t.qty - prev : null
          return (
            <div key={t.key} className={`rc-total ${i > 1 && d ? 'diff' : ''}`}>
              <span className="rc-total-n num">{i + 1}</span>
              <div><div className="sub">{t.label}</div>
                <b className="num">{f.qty(t.qty, false)}</b>
                {i > 1 && <div className={`num ${d ? 'recon-d' : 'sub'}`}>{d == null ? '—' : d === 0 ? 'بلا فرق' : f.signedQty(d)}</div>}
                {i === 1 && <div className="sub">من المطلوب</div>}</div>
            </div>)
        })}
      </section>

      {r.trips.length === 0 && <Card><EmptyState icon={Truck} title="لا توجد رحلات على هذا الطلب بعد." /></Card>}
      {r.trips.map(t => {
        const received = t.stages.find(s => s.key === 'tank')?.qty != null
        const firstIdx = t.stages.findIndex(s => s.isFirstDiff)
        return (
          <section key={t.id} className={`ds-card rc-trip ${t.firstDiffStage ? 'has-diff' : ''}`} aria-label={`الرحلة ${t.no}`}>
            <div className="ds-card-h">
              <div className="ds-card-t rc-trip-t">
                <Truck size={18} aria-hidden />
                <h3 className="num"><Link to={`/trips?open=${t.id}`}>{t.no}</Link></h3>
                <StatusChip kind="trip" value={t.status} label={t.statusLabel} />
                <span className="sub">{t.driver ?? '—'} · <span className="num">{t.plate ?? '—'}</span>{t.eta && <> · الوصول المتوقع <span className="num">{f.time(t.eta)}</span></>}</span>
                {t.fillReport && <Link className="sub" to={`/fill-reports/${t.fillReport.id}`}>تقرير التعبئة <span className="num">{t.fillReport.no}</span></Link>}
              </div>
              <div className="row">
                {t.firstDiffStage ? <Badge tone="crit" icon={TriangleExclamationPoint} data-first-diff={t.firstDiffStage}>أول فرق: {t.firstDiffLabel}</Badge> : <Badge tone="ok" icon={CircleCheck}>الكميات متطابقة</Badge>}
                <span className="sub">المسموح ±<span className="num">{f.qty(t.tolerance, false)}</span></span>
              </div>
            </div>
            <ol className="recon-chain rc-steps">
              {t.stages.map((s, i) => {
                const tone = s.isFirstDiff ? (s.withinTolerance ? 'first warn' : 'first bad') : s.diffFromPrevious && !s.withinTolerance ? 'bad' : ''
                const state = s.qty == null ? 'empty' : tone ? '' : 'ok'
                const after = firstIdx >= 0 && i > firstIdx
                return (
                  <li key={s.key} className={`recon-stage ${tone} ${state} ${after ? 'after' : ''}`} data-stage={s.key}>
                    <div className="rc-node" aria-hidden>{s.isFirstDiff ? <TriangleExclamationPoint size={16} /> : s.qty != null ? <CircleCheck size={16} /> : i + 1}</div>
                    <div className="rc-body">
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
                      {s.approvedBy && <div className="recon-ok"><CircleCheck size={13} aria-hidden /> اعتمد: {s.approvedBy}</div>}
                      {s.note && <div className="sub recon-note">{s.note}</div>}
                      {s.key === 'tank' && !received && r.can.setTank && t.status !== 'Cancelled' && r.tanks.length > 0 && (
                        <label className="sub rc-tank">خزان الرحلة
                          <select value={t.tankId ?? ''} onChange={e => setTank(t.id, e.target.value)} disabled={act.busy} aria-label={`خزان الرحلة ${t.no}`}>
                            <option value="">— خزان الطلب أو الوحيد —</option>
                            {r.tanks.filter(x => x.isActive).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </label>)}
                      {s.evidence.length > 0 && (
                        <ul className="recon-ev">
                          {s.evidence.map((e, j) => {
                            const I = evIcon[e.kind] ?? FileText
                            return (
                              <li key={j}>
                                {e.attachmentId || e.kind === 'invoice'
                                  ? <button className="ev-btn" disabled={!e.canOpen} title={e.canOpen ? `فتح ${e.label}` : 'لا تملك صلاحية فتحه'} onClick={() => open(e)}><I size={13} aria-hidden /><span>{e.label}</span></button>
                                  : <span className="ev-doc"><I size={13} aria-hidden /> {e.label}</span>}
                                {e.at && <span className="sub num"> {f.time(e.at)}</span>}
                              </li>)
                          })}
                        </ul>)}
                    </div>
                  </li>)
              })}
            </ol>
            <div className="recon-charges">
              <div className="spread"><b className="row" style={{ gap: 6 }}><Coins size={16} aria-hidden />رسوم الرحلة</b>
                {r.can.addCharge && t.status !== 'Cancelled' && <Button size="sm" variant={chargeFor === t.id ? 'quiet' : 'ghost'} icon={Plus} onClick={() => setChargeFor(chargeFor === t.id ? null : t.id)}>{chargeFor === t.id ? 'إغلاق' : 'إضافة رسوم'}</Button>}</div>
              {chargeFor === t.id && (
                <form className="ds-form-grid rc-charge-form" onSubmit={e => addCharge(e, t.id)}>
                  <Field label="النوع"><select name="kind">{chargeKinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                  <Field label={`المبلغ (${r.settings.currency})`} required><input name="amount" type="number" min={0.01} step={0.01} required /></Field>
                  <Field label="السبب" required><input name="note" required minLength={3} maxLength={500} /></Field>
                  <div className="rc-charge-go"><Button type="submit" variant="primary" disabled={act.busy}>حفظ</Button></div>
                </form>)}
              {t.charges.length === 0 ? <div className="sub">لا توجد رسوم.</div> : (
                <ul className="recon-charge-list">{t.charges.map(c => (
                  <li key={c.id}>
                    <Badge tone={chargeTone[c.status]} dot>{chargeStatus[c.status]}</Badge> <span>{c.kindLabel} {c.amount != null && <b className="num">{f.money(c.amount)}</b>} — {c.note}</span>
                    <span className="sub"> · {c.createdBy}{c.decidedBy && ` · قرار: ${c.decidedBy}`}{c.decisionNote && ` (${c.decisionNote})`}{c.invoiced && ' · مفوترة'}</span>
                    {c.status === 'Pending' && r.can.decideCharge && <span className="row rc-decide">
                      <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => approveCharge(c)}>اعتماد</Button><Button size="sm" variant="quiet" disabled={act.busy} onClick={() => setRejecting(c)}>رفض</Button></span>}
                  </li>))}</ul>)}
            </div>
          </section>)
      })}

      {r.cost && (
        <Card title="التكلفة الفعلية" icon={Wallet} className="rc-cost" footer={<span className="sub">الأساس: {r.cost.basis}. الأسعار من الطلب، والعملة من إعدادات الشركة.</span>}>
          <StatStrip min={180}>
            <StatTile compact icon={Banknote} label="الوقود" value={f.money(r.cost.fuel)} sub={r.cost.fuelPricePerLiter != null ? <span className="num">{f.rate(r.cost.fuelPricePerLiter)}</span> : undefined} />
            <StatTile compact icon={Truck} label="النقل" value={f.money(r.cost.transport)} sub={<span className="num">{f.rate(r.cost.transportRatePerLiter)}</span>} />
            <StatTile compact icon={Coins} label="الرسوم المعتمدة" value={f.money(r.cost.charges)} sub={r.cost.pendingCharges > 0 ? <>بانتظار الاعتماد <span className="num">{f.money(r.cost.pendingCharges)}</span></> : undefined} />
            <StatTile compact icon={Wallet} label="الإجمالي" value={f.money(r.cost.total)} />
            <StatTile compact icon={Scale} tone="info" className="rc-hl" label={`تكلفة ${r.settings.unitLabel} الفعلية`} value={r.cost.costPerLiter == null ? '—' : f.rate(r.cost.costPerLiter)} sub={<>على <span className="num">{f.qty(r.cost.receiptQty)}</span> بسند الاستلام</>} />
          </StatStrip>
        </Card>)}

      {r.invoices && (
        <Card title={`الفواتير (${r.invoices.length})`} icon={Receipt} flush className="rc-invoices" actions={r.can.invoice ? <Button variant="primary" size="sm" icon={Plus} disabled={act.busy}
          onClick={() => act.run(() => post(`/api/orders/${r.order.id}/invoice`), 'أُنشئت مسودة الفاتورة من الرحلات المعتمدة غير المفوترة.')}>إنشاء مسودة فاتورة</Button> : undefined}>
          {r.invoices.length === 0 && <EmptyState icon={Receipt} title="لا توجد فواتير بعد." text="المسودة تُنشأ من الرحلات المعتمدة غير المفوترة ورسومها المعتمدة." />}
          {r.invoices.map(inv => (
            <div key={inv.id} id={`inv-${inv.id}`} className="recon-invoice">
              <div className="spread">
                <div className="row"><b className="num">{inv.no}</b><Badge tone={inv.status === 'Issued' ? 'ok' : 'warn'} dot>{inv.statusLabel}</Badge>
                  <span className="sub">أنشأها {inv.createdBy} · <span className="num">{f.time(inv.createdAt)}</span>{inv.issuedAt && <> · أصدرها {inv.issuedBy} · <span className="num">{f.time(inv.issuedAt)}</span></>}</span></div>
                {inv.status === 'Draft' && r.can.invoice && <Button variant="primary" size="sm" disabled={act.busy} onClick={() => setIssuing(inv)}>إصدار الفاتورة</Button>}
              </div>
              <div className="rc-inv-t">
                <DataTable rows={inv.lines} rowKey={l => l.id} columns={[
                  { key: 'n', header: '#', render: l => <span className="num">{l.lineNo}</span> },
                  { key: 'd', header: 'البيان', sm: 'lead', wrap: true, render: l => l.description },
                  { key: 'q', header: 'الكمية', num: true, sm: 'hide', render: l => l.kind === 'Trip' ? f.qty(l.qty) : '1' },
                  { key: 'u', header: 'سعر الوحدة', num: true, sm: 'hide', render: l => l.kind === 'Trip' ? f.rate(l.unitPrice) : f.money(l.unitPrice) },
                  { key: 'a', header: 'المبلغ', num: true, render: l => f.money(l.amount) },
                ]} />
              </div>
              <dl className="rc-inv-sum">
                <div><dt>المجموع قبل الضريبة</dt><dd className="num">{f.money(inv.subtotal)}</dd></div>
                <div><dt>ضريبة القيمة المضافة <span className="num">{Math.round(inv.vatRate * 10000) / 100}%</span></dt><dd className="num">{f.money(inv.vat)}</dd></div>
                <div className="tot"><dt>الإجمالي</dt><dd className="num">{f.money(inv.total)}</dd></div>
              </dl>
            </div>))}
        </Card>)}

      <details className="legend-box" data-glossary>
        <summary>ما معنى كل مرحلة؟</summary>
        <dl>{CHAIN_DEF.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
          <div><dt>التوقيت والعملة</dt><dd>الأوقات بالمنطقة الزمنية للشركة ({r.settings.timeZone})، والمبالغ بعملتها ({r.settings.currency}).</dd></div></dl>
      </details>

      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title="رفض الرسوم" width={440}>
        {rejecting && <form onSubmit={reject} className="ds-stack">
          <div className="sub">{rejecting.kindLabel} {rejecting.amount != null && <b className="num">{f.money(rejecting.amount)}</b>} — {rejecting.note}</div>
          <Field label="سبب رفض الرسوم" required><input name="note" required minLength={1} maxLength={500} /></Field>
          <div className="row"><Button type="submit" variant="danger" disabled={act.busy}>رفض الرسوم</Button><Button onClick={() => setRejecting(null)}>إلغاء</Button></div>
        </form>}
      </Modal>
      <Confirm open={!!issuing} title={`إصدار الفاتورة ${issuing?.no ?? ''}؟`} text="لا تُعدَّل الفاتورة بعد الإصدار." confirmLabel="إصدار الفاتورة" busy={act.busy}
        onCancel={() => setIssuing(null)} onConfirm={() => { const inv = issuing!; setIssuing(null); act.run(() => post(`/api/invoices/${inv.id}/issue`), `صدرت الفاتورة ${inv.no}.`) }} />
      {zoom && <div className="lightbox" role="dialog" aria-label={zoom.label} onClick={() => { URL.revokeObjectURL(zoom.url); setZoom(null) }}><img src={zoom.url} alt={zoom.label} onError={() => { const z = zoom; setZoom(null); download(`/api/attachments/${z.id}`, z.label).catch(x => setOpenErr((x as Error).message)) }} /><div className="lightbox-cap">{zoom.label} — اضغط للإغلاق</div></div>}
    </div>
  )
}
