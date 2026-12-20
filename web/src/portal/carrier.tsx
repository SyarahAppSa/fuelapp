// Carrier portal: «طلباتي» (accept / decline with a reason), «رحلاتي» (period, totals, Excel), «فواتيري ومدفوعاتي» (per bill total / paid / remaining
// and its payments). The server shows the carrier its own price only, never the selling price, other carriers or our own trucks' trips.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, CircleX, ClipboardList, Handshake, Truck, Wallet } from 'lucide-react'
import { api, post } from '../api'
import {
  Badge, Button, Card, CellText, DataTable, EmptyState, Field, KeyValue, ListCard, Modal, PageHeader, Progress, StatStrip, StatTile, StatusTabs, Toolbar, useToast,
  shortDate, type Column, type Tone, ExportButton, OfficialPdfButton, type XField } from '../ds'
import { ExcelButton, dmy, liters, money, usePeriod, ksaToday } from './common'

// ── «طلباتي» ─────────────────────────────────────────────────────────────────────────────────────────────────
const CO_ORDERS_X: XField[] = [{ path: 'no', label: 'الطلب' }, { path: 'site', label: 'الموقع' }, { path: 'address', label: 'العنوان' }, { path: 'product', label: 'المنتج' },
  { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'requestedFrom', label: 'من', type: 'date' }, { path: 'requestedTo', label: 'إلى', type: 'date' }, { path: 'statusLabel', label: 'الحالة' },
  { path: 'basisLabel', label: 'أساس السعر' }, { path: 'rate', label: 'السعر', type: 'money' }, { path: 'expected', label: 'المبلغ المتوقع', type: 'money', sum: true }, { path: 'trips', label: 'الرحلات', type: 'int', sum: true },
  { path: 'accepted', label: 'ردّي', map: { true: 'قبلت', false: 'اعتذرت' }, fallback: 'بانتظار ردّي' }, { path: 'carrierRespondedAt', label: 'وقت الرد', type: 'datetime' }, { path: 'carrierResponseNote', label: 'ملاحظة الرد' }]
const BILLS_X: XField[] = [{ path: 'no', label: 'الفاتورة' }, { path: 'supplierInvoiceNo', label: 'رقم فاتورتي' }, { path: 'date', label: 'التاريخ', type: 'date' }, { path: 'dueDate', label: 'الاستحقاق', type: 'date' },
  { path: 'statusLabel', label: 'الحالة' }, { path: 'subtotal', label: 'قبل الضريبة', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true },
  { path: 'total', label: 'الإجمالي', type: 'money', sum: true }, { path: 'paid', label: 'المدفوع', type: 'money', sum: true }, { path: 'remaining', label: 'المتبقي', type: 'money', sum: true }]
const HANDOVER_X: XField[] = [{ path: 'tripNo', label: 'الرحلة' }, { path: 'product', label: 'المنتج' }, { path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'direction', label: 'الاتجاه', map: { in: 'استلام', out: 'تسليم' } },
  { path: 'from', label: 'من' }, { path: 'to', label: 'إلى' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'receivedQty', label: 'المستلم', type: 'number', sum: true },
  { path: 'ack', label: 'التأكيد', map: { Pending: 'بانتظار التأكيد', Confirmed: 'مؤكد', Disputed: 'اعتراض' } }, { path: 'ackAt', label: 'وقت التأكيد', type: 'datetime' }, { path: 'ackNote', label: 'ملاحظة' }, { path: 'photos', label: 'الصور', type: 'int' }]

interface CarrierOrder {
  id: string; no: string; site: string; address: string; product: string; qty: number; requestedFrom?: string; requestedTo?: string
  status: string; statusLabel: string; basis: string; basisLabel: string; rate?: number; expected?: number; trips: number
  accepted: boolean | null; carrierRespondedAt?: string; carrierResponseNote?: string
}
type Answer = 'pending' | 'accepted' | 'declined'
const answerOf = (o: CarrierOrder): Answer => o.accepted == null ? 'pending' : o.accepted ? 'accepted' : 'declined'
const ANSWER: Record<Answer, { label: string; tone: Tone }> = { pending: { label: 'انتظار', tone: 'warn' }, accepted: { label: 'مقبول', tone: 'ok' }, declined: { label: 'معتذر', tone: 'muted' } }
const closed = (o: CarrierOrder) => ['Closed', 'Cancelled', 'Delivered'].includes(o.status)

export function CarrierOrders() {
  const toast = useToast()
  const q = useQuery({ queryKey: ['portal', 'carrier-orders'], queryFn: () => api<CarrierOrder[]>('/api/portal/carrier/orders') })
  const [tab, setTab] = useState<'' | Answer>('')
  const [busy, setBusy] = useState<string | null>(null)
  const [declining, setDeclining] = useState<CarrierOrder | null>(null)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const all = q.data ?? []
  const rows = all.filter(o => !tab || answerOf(o) === tab)
  const count = (a: Answer) => all.filter(o => answerOf(o) === a).length

  async function respond(o: CarrierOrder, accept: boolean, note?: string) {
    setBusy(o.id); setErr('')
    try {
      await post(`/api/portal/carrier/orders/${o.id}/respond`, { accept, note: note || null })
      toast({ tone: 'ok', text: accept ? `قبلت الطلب ${o.no}` : `أُرسل اعتذارك عن الطلب ${o.no}` })
      setDeclining(null); setReason('')
      await q.refetch()
    } catch (e) { const m = (e as Error).message; setErr(m); toast({ tone: 'crit', text: m }) } finally { setBusy(null) }
  }

  const cols: Column<CarrierOrder>[] = [
    { key: 'no', header: 'الطلب', sm: 'lead', render: o => <CellText main={<span className="num">{o.no}</span>} sub={o.statusLabel} strong /> },
    { key: 'site', header: 'الموقع', wrap: true, render: o => <CellText main={o.site} sub={o.address} /> },
    { key: 'qty', header: 'الكمية', num: true, render: o => <CellText main={<>{liters(o.qty)} <small className="sub">لتر</small></>} sub={o.product} /> },
    { key: 'when', header: 'الموعد المطلوب', sm: 'hide', render: o => <span className="num">{o.requestedFrom ? `${shortDate(o.requestedFrom)}${o.requestedTo ? ` ← ${shortDate(o.requestedTo)}` : ''}` : '—'}</span> },
    { key: 'price', header: 'سعري', num: true, render: o => <CellText main={o.expected != null ? <>{money(o.expected)} <small className="sub">ر.س</small></> : '—'} sub={o.rate != null ? `${o.basisLabel} × ${o.rate}` : undefined} /> },
    { key: 'trips', header: 'الرحلات', num: true, sm: 'hide', render: o => o.trips },
    { key: 'ans', header: 'ردّي', render: o => { const a = ANSWER[answerOf(o)]; return <CellText main={<Badge tone={a.tone} dot data-answer={answerOf(o)}>{a.label}</Badge>} sub={o.carrierResponseNote ?? undefined} /> } },
    { key: 'act', header: <span className="sr">الإجراء</span>, smLabel: 'الإجراء', sm: 'full', render: o => closed(o) ? null : (
      <div className="pt-acts">
        {o.accepted !== true && <Button size="sm" variant="primary" icon={CircleCheck} data-act="accept" loading={busy === o.id} onClick={() => respond(o, true)}>قبول</Button>}
        {o.accepted !== false && o.trips === 0 && <Button size="sm" icon={CircleX} data-act="decline" disabled={busy === o.id} onClick={() => { setDeclining(o); setReason(''); setErr('') }}>اعتذار</Button>}
      </div>) },
  ]
  return (
    <>
      <PageHeader title="طلباتي" icon={ClipboardList} subtitle="الطلبات المسندة إليك بسعرك المتفق عليه. اقبل الطلب أو اعتذر عنه مع ذكر السبب قبل إرسال شاحناتك." />
      <ListCard data-list="carrier-orders" toolbar={<Toolbar end={<ExportButton portal title="طلباتي" path="/api/portal/carrier/orders" columns={CO_ORDERS_X} only={tab ? rows.map(o => o.id) : undefined}
        filters={tab ? `ردّي: ${{ pending: 'بانتظار ردّي', accepted: 'قبلت', declined: 'اعتذرت' }[tab]}` : undefined} />}><span className="ds-count num">{rows.length} طلب</span></Toolbar>}
        tabs={<StatusTabs label="ردّي" value={tab} onChange={k => setTab(k as '' | Answer)} items={[
          { key: '', label: 'الكل', count: all.length },
          { key: 'pending', label: 'انتظار', count: count('pending'), tone: count('pending') ? 'warn' : undefined },
          { key: 'accepted', label: 'مقبول', count: count('accepted') },
          { key: 'declined', label: 'معتذر', count: count('declined') },
        ]} />}>
        <DataTable columns={cols} rows={q.data ? rows : undefined} rowKey={o => o.id} loading={q.isLoading} error={q.error}
          rowAttrs={o => ({ 'data-no': o.no, 'data-answer': answerOf(o) })} rowClass={o => answerOf(o) === 'pending' && !closed(o) ? 'warnrow' : undefined}
          empty={<EmptyState icon={ClipboardList} title="لا توجد طلبات" text="تظهر هنا الطلبات التي تسندها إليك الشركة." />} />
      </ListCard>
      <Modal open={!!declining} onClose={() => setDeclining(null)} title={`الاعتذار عن الطلب ${declining?.no ?? ''}`}
        actions={<><Button variant="danger" data-act="confirm-decline" loading={!!declining && busy === declining.id} onClick={() => {
          if (!reason.trim()) { setErr('اكتب سبب الاعتذار.'); return }
          if (declining) respond(declining, false, reason.trim())
        }}>إرسال الاعتذار</Button><Button onClick={() => setDeclining(null)}>إلغاء</Button></>}>
        <Field label="سبب الاعتذار" required hint="يصل إلى فريق التشغيل مع ردّك.">
          <textarea name="reason" rows={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} autoFocus />
        </Field>
        {err && <div className="err" role="alert">{err}</div>}
      </Modal>
    </>
  )
}

// ── «رحلاتي» ─────────────────────────────────────────────────────────────────────────────────────────────────
interface TripRow { tripId: string; tripNo: string; date: string; status: string; plate: string; driver: string; site: string; orderNo?: string; product: string; loaded?: number; delivered?: number; amount?: number; billNo?: string; billStatus?: string
  /** a trip carried in stages: this carrier's own stage only */
  stage?: string | null; stageId?: string | null }
interface TripsResp { summary: { trips: number; loaded: number; delivered: number; amount: number; unbilled: number }; rows: TripRow[] }

export function CarrierTrips() {
  const p = usePeriod()
  const q = useQuery({ queryKey: ['portal', 'carrier-trips', p.qs], queryFn: () => api<TripsResp>(`/api/portal/carrier/trips?${p.qs}`) })
  const s = q.data?.summary
  const cols: Column<TripRow>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: r => <CellText main={<span className="num">{r.tripNo}</span>} sub={r.stage ? <span className="pt-stage" data-stage>{r.stage}</span> : r.date} subNum={!r.stage} strong /> },
    { key: 'st', header: 'الحالة', render: r => <Badge tone={r.status === 'معتمد' ? 'ok' : r.status === 'ملغى' ? 'muted' : 'info'} dot>{r.status}</Badge> },
    { key: 'truck', header: 'الشاحنة والسائق', render: r => <CellText main={r.plate || '—'} sub={r.driver} /> },
    { key: 'site', header: 'الموقع', wrap: true, render: r => <CellText main={r.site || '—'} sub={r.orderNo ? `الطلب ${r.orderNo}` : undefined} /> },
    { key: 'ld', header: 'المحمّل ← المسلّم', num: true, render: r => <span className="num">{liters(r.loaded)} ← {liters(r.delivered)}</span> },
    { key: 'amt', header: 'المستحق', num: true, render: r => <b className="num">{money(r.amount)}</b> },
    { key: 'bill', header: 'فاتورتي', render: r => r.billNo ? <CellText main={<span className="num">{r.billNo}</span>} sub={r.billStatus} /> : <Badge tone="warn">لم تُفوتر</Badge> },
  ]
  return (
    <>
      <PageHeader title="رحلاتي" icon={Truck} subtitle="رحلات شاحناتك بالكميات ومبلغك المستحق وحالة الفوترة. الرحلة المنقولة على مراحل تظهر بمرحلتك فقط."  />
      <StatStrip label="إجماليات الفترة" min={150}>
        <StatTile label="الرحلات" value={s ? s.trips : '—'} scopeLabel={p.label} data-total="trips" />
        <StatTile label="المحمّل" value={liters(s?.loaded)} unit="لتر" data-total="loaded" />
        <StatTile label="المسلّم" value={liters(s?.delivered)} unit="لتر" data-total="delivered" />
        <StatTile label="المستحق" value={money(s?.amount)} unit="ر.س" tone="info" data-total="amount" />
        <StatTile label="لم يُفوتر بعد" value={money(s?.unbilled)} unit="ر.س" tone={s?.unbilled ? 'warn' : ''} data-total="unbilled" />
      </StatStrip>
      <ListCard data-list="carrier-trips" toolbar={<Toolbar end={<><span className="ds-count num">{q.data?.rows.length ?? 0}</span>
        <ExcelButton path={`/api/portal/carrier/trips?${p.qs}&format=xlsx`} title={`رحلاتي ${p.from} ${p.to}`} /></>}>{p.filter}</Toolbar>}>
        <DataTable columns={cols} rows={q.data?.rows} rowKey={r => r.tripId + (r.stageId ?? '')} loading={q.isLoading} error={q.error} rowAttrs={r => ({ 'data-trip': r.tripNo, 'data-stage-id': r.stageId ?? undefined })}
          empty={<EmptyState icon={Truck} title="لا رحلات في هذه الفترة" />} />
      </ListCard>
    </>
  )
}

// ── «فواتيري ومدفوعاتي» ──────────────────────────────────────────────────────────────────────────────────────
interface Bill {
  id: string; no: string; supplierInvoiceNo?: string; date: string; dueDate?: string; status: string; statusLabel: string
  subtotal: number; vat: number; total: number; paid: number; remaining: number
  lines: { tripNo?: string; description?: string; amount: number }[]; payments: { date: string; amount: number; method?: string; ref?: string }[]
}
interface BillsResp { summary: { total: number; paid: number; remaining: number }; bills: Bill[] }

export function CarrierBills() {
  const q = useQuery({ queryKey: ['portal', 'carrier-bills'], queryFn: () => api<BillsResp>('/api/portal/carrier/bills') })
  const s = q.data?.summary
  const today = ksaToday()
  return (
    <>
      <PageHeader title="فواتيري ومدفوعاتي" icon={Wallet} subtitle="فواتيرك كما سجّلتها الشركة: الإجمالي والمدفوع والمتبقي، وكل دفعة بتاريخها."
        actions={<ExportButton portal title="فواتيري ومدفوعاتي" path="/api/portal/carrier/bills" sheets={[{ name: 'الفواتير', rows: 'bills', columns: BILLS_X },
          { name: 'المدفوعات', rows: 'bills[].payments[]', columns: [{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'method', label: 'الطريقة' }, { path: 'ref', label: 'المرجع' }] },
          { name: 'بنود الفواتير', rows: 'bills[].lines[]', columns: [{ path: 'tripNo', label: 'الرحلة' }, { path: 'description', label: 'الوصف' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }] }]} />} />
      <StatStrip label="إجمالي الفواتير" min={170}>
        <StatTile label="إجمالي الفواتير" value={money(s?.total)} unit="ر.س" sub={q.data ? `${q.data.bills.length} فاتورة` : undefined} data-total="total" />
        <StatTile label="المدفوع" value={money(s?.paid)} unit="ر.س" tone="ok" icon={CircleCheck} data-total="paid" />
        <StatTile label="المتبقي" value={money(s?.remaining)} unit="ر.س" tone={s?.remaining ? 'warn' : ''} data-total="remaining" />
      </StatStrip>
      {q.error ? <div className="err" role="alert">{(q.error as Error).message}</div>
        : q.data && q.data.bills.length === 0 ? <Card><EmptyState icon={Wallet} title="لا توجد فواتير بعد" text="تظهر الفاتورة هنا بعد تسجيلها لدى الشركة." /></Card>
        : <div className="pt-bills">{q.data?.bills.map(b => {
          const overdue = b.remaining > 0 && !!b.dueDate && b.dueDate < today
          return (
            <Card key={b.id} as="article" data-bill={b.no} title={<span className="num">{b.no}</span>} icon={Wallet}
              actions={<><Badge tone={b.status === 'Approved' ? 'ok' : 'warn'} dot>{b.statusLabel}</Badge>{b.remaining <= 0 ? <Badge tone="ok">مدفوعة بالكامل</Badge> : overdue ? <Badge tone="crit">متأخرة السداد</Badge> : null}
                <OfficialPdfButton compact path={`/api/portal/carrier/bills/${b.id}/pdf`} name={`فاتورة ناقل ${b.no}`} /></>}
              sub={<>فاتورتك {b.supplierInvoiceNo ? <span className="num">{b.supplierInvoiceNo}</span> : '—'} · بتاريخ <span className="num">{dmy(b.date)}</span>{b.dueDate && <> · تستحق <span className="num">{dmy(b.dueDate)}</span></>}</>}>
              <div className="pt-bill-sum">
                <KeyValue min={120} items={[
                  { k: 'قبل الضريبة', v: <span className="num">{money(b.subtotal)}</span> },
                  { k: 'الضريبة', v: <span className="num">{money(b.vat)}</span> },
                  { k: 'الإجمالي', v: <b className="num" data-v="total">{money(b.total)}</b> },
                  { k: 'المدفوع', v: <b className="num" data-v="paid">{money(b.paid)}</b> },
                  { k: 'المتبقي', v: <b className="num" data-v="remaining">{money(b.remaining)}</b> },
                ]} />
                <Progress total={b.total} parts={[{ value: b.paid, color: 'var(--ok)', label: 'المدفوع' }, { value: b.remaining, color: 'var(--line-strong)', label: 'المتبقي' }]} label={`مدفوع ${money(b.paid)} من ${money(b.total)}`} />
              </div>
              <div className="pt-bill-cols">
                <section aria-label="بنود الفاتورة">
                  <h3 className="pt-h3">البنود</h3>
                  <DataTable stack={false} columns={[
                    { key: 't', header: 'الرحلة', render: (l: Bill['lines'][number]) => <CellText main={<span className="num">{l.tripNo ?? '—'}</span>} sub={l.description} /> },
                    { key: 'a', header: 'المبلغ', num: true, render: (l: Bill['lines'][number]) => money(l.amount) },
                  ]} rows={b.lines} rowKey={(_, i) => String(i)} empty="لا بنود." />
                </section>
                <section aria-label="الدفعات">
                  <h3 className="pt-h3">الدفعات</h3>
                  <DataTable stack={false} columns={[
                    { key: 'd', header: 'التاريخ', render: (p: Bill['payments'][number]) => <span className="num">{dmy(p.date)}</span> },
                    { key: 'm', header: 'الطريقة', render: (p: Bill['payments'][number]) => <CellText main={p.method ?? '—'} sub={p.ref} /> },
                    { key: 'a', header: 'المبلغ', num: true, render: (p: Bill['payments'][number]) => <b>{money(p.amount)}</b> },
                  ]} rows={b.payments} rowKey={(_, i) => String(i)} rowAttrs={() => ({ 'data-payment': '1' })} empty="لم تُسجَّل دفعات بعد." />
                </section>
              </div>
            </Card>)
        })}</div>}
    </>
  )
}

// ── «التسليم بين المراحل» ────────────────────────────────────────────────────────────────────────────────────
interface HandoverRow {
  id: string; tripId: string; tripNo?: string; product?: string; at: string; direction: 'in' | 'out'; from: string; to: string; holder?: string; qty?: number; receivedQty?: number
  note: string; ack: 'Pending' | 'Confirmed' | 'Disputed'; ackAt?: string; ackNote?: string; photos: number; canAck: boolean
}
const ACK: Record<HandoverRow['ack'], { label: string; tone: Tone }> = { Pending: { label: 'بانتظار التأكيد', tone: 'warn' }, Confirmed: { label: 'مؤكد', tone: 'ok' }, Disputed: { label: 'اعتراض', tone: 'crit' } }

/** Hand-overs between stages of trips carried by several carriers: the load handed to this carrier (to confirm) and the load it handed on. */
export function CarrierHandovers() {
  const toast = useToast()
  const q = useQuery({ queryKey: ['portal', 'carrier-handovers'], queryFn: () => api<HandoverRow[]>('/api/portal/carrier/handovers') })
  const [ack, setAck] = useState<{ row: HandoverRow; confirmed: boolean } | null>(null)
  const [qty, setQty] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  async function send() {
    if (!ack) return
    setBusy(true)
    try {
      await post(`/api/portal/carrier/handovers/${ack.row.id}/ack`, { confirmed: ack.confirmed, receivedQty: qty ? Number(qty) : undefined, note: note.trim() || undefined })
      toast({ tone: 'ok', text: ack.confirmed ? 'أُكّد استلام الحمولة.' : 'سُجّل الاعتراض وأُبلغ التشغيل.' }); setAck(null); q.refetch()
    } catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  const rows = q.data ?? []
  const pending = rows.filter(r => r.canAck).length
  const cols: Column<HandoverRow>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: r => <CellText main={<span className="num">{r.tripNo}</span>} sub={shortDate(r.at)} subNum strong /> },
    { key: 'dir', header: 'الاتجاه', render: r => <Badge tone={r.direction === 'in' ? 'brand' : 'neutral'}>{r.direction === 'in' ? 'استلام لمرحلتي' : 'تسليم من مرحلتي'}</Badge> },
    { key: 'leg', header: 'من ← إلى', wrap: true, render: r => <CellText main={r.to} sub={`من ${r.from}`} /> },
    { key: 'q', header: 'الكمية', num: true, render: r => <CellText main={liters(r.qty)} sub={r.receivedQty != null ? `استُلم ${liters(r.receivedQty)}` : undefined} /> },
    { key: 'h', header: 'العهدة والوصف', wrap: true, sm: 'full', render: r => <CellText main={r.holder ?? '—'} sub={r.note + (r.photos ? ` · ${r.photos} صورة` : '')} /> },
    { key: 'a', header: 'الحالة', render: r => r.canAck
      ? <span className="row" style={{ gap: 6 }}><Button size="sm" variant="primary" icon={CircleCheck} onClick={() => { setAck({ row: r, confirmed: true }); setQty(r.qty != null ? String(r.qty) : ''); setNote('') }} data-ack>تأكيد الاستلام</Button>
        <Button size="sm" variant="quiet" icon={CircleX} onClick={() => { setAck({ row: r, confirmed: false }); setQty(''); setNote('') }}>اعتراض</Button></span>
      : <CellText main={<Badge tone={ACK[r.ack].tone} dot>{ACK[r.ack].label}</Badge>} sub={r.ackNote} /> },
  ]
  return (
    <>
      <PageHeader title="التسليم بين المراحل" icon={Handshake} subtitle="رحلات تنقلها أكثر من شركة: أكّد استلام الحمولة لمرحلتك بالكمية التي استلمتها، أو سجّل اعتراضك."
        actions={<ExportButton portal title="التسليم بين المراحل" path="/api/portal/carrier/handovers" columns={HANDOVER_X} />} />
      <StatStrip label="التسليمات" min={170}>
        <StatTile label="بانتظار تأكيدي" value={pending} tone={pending ? 'warn' : ''} data-total="pending" />
        <StatTile label="كل التسليمات" value={rows.length} data-total="all" />
      </StatStrip>
      <ListCard data-list="carrier-handovers">
        <DataTable columns={cols} rows={q.data} rowKey={r => r.id} loading={q.isLoading} error={q.error} rowAttrs={r => ({ 'data-handover': r.id, 'data-ack-state': r.ack })}
          empty={<EmptyState icon={Handshake} title="لا تسليمات بين المراحل" text="تظهر هنا الرحلات التي تبدأ أو تكمل مرحلتها شركة أخرى." />} />
      </ListCard>
      <Modal open={!!ack} onClose={() => setAck(null)} title={ack?.confirmed ? `تأكيد استلام الرحلة ${ack?.row.tripNo}` : `اعتراض على تسليم الرحلة ${ack?.row.tripNo}`}
        actions={<><Button variant={ack?.confirmed ? 'primary' : 'danger'} loading={busy} disabled={!ack?.confirmed && note.trim().length < 3} onClick={send} data-ack-send>{ack?.confirmed ? 'تأكيد' : 'تسجيل الاعتراض'}</Button><Button variant="quiet" onClick={() => setAck(null)}>تراجع</Button></>}>
        <Field label="الكمية المستلمة (لتر)"><input type="number" min={0} value={qty} onChange={e => setQty(e.target.value)} /></Field>
        <Field label={ack?.confirmed ? 'ملاحظة' : 'سبب الاعتراض'} required={!ack?.confirmed}><textarea rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></Field>
      </Modal>
    </>
  )
}
