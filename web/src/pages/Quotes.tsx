// «عروض الأسعار»: a quote is priced from the customer's tariff (or by hand, with a reason), executed by our fleet or a chosen approved carrier,
// shows its expected profit before approval, is approved / rejected by an approver and converted once into a customer order.
// Routes: /quotes (list), /quotes/new (form), /quotes/:id (detail). Sales: View / Edit; approval needs Approve: Edit + Sales: Edit; convert needs Ops: Edit.
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MapPin, Trash2, ArrowLeftRight, BadgeCheck, Ban, CircleCheck, ClipboardList, FileText, Hourglass, Pencil, Plus, Receipt, Save, Scale, Sparkles, Tags, TrendingUp, Truck, TriangleAlert } from 'lucide-react'
import { api, can, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { useAction, useCustomers, useStations } from '../ui'
import { dateOnly, fromLocalInput, toLocalInput } from '../orders'
import {
  AsidePanel, Badge, Button, Card, CellText, Confirm, DataTable, DetailLayout, Field, FactList, InsightBand, InsightCard, ListCard, PageHeader, RankBars, SearchInput, Skeleton,
  StatusTabs, Toolbar, Donut, compact, useDebounced, type Column, type Slice, ExportButton, DocExport, xcols, selectColumn, useSelection, filterText,
} from '../ds'
import { ReasonModal, matches } from './adminKit'
import { BASIS, QUOTE_STATUS, QUOTE_TONE, addDays, pct, priceOf, priceText, rateText, sr, today, type Basis, type CarrierOption, type Lookup, type Quote, type QuoteStatus } from '../sales'

const QUOTE_COLOR: Record<QuoteStatus, Slice['color']> = { Draft: 'warn', Approved: 'ok', Converted: 'b1', Rejected: 'crit', Expired: 'muted' }

export default function Quotes() {
  const { data: me } = useMe()
  const nav = useNavigate()
  const [st, setSt] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 250)
  const list = useQuery({ queryKey: ['quotes'], queryFn: () => api<Quote[]>('/api/quotes') })
  const rows = list.data ?? []
  const shown = rows.filter(x => (!st || x.status === st) && matches(dq, x.no, x.customerName, x.site, x.carrierName, x.orderNo))
  const count = (s: string) => rows.filter(x => x.status === s).length
  const open = rows.filter(x => x.status === 'Draft' || x.status === 'Approved')
  const won = rows.filter(x => x.status === 'Converted')
  const decided = rows.filter(x => ['Converted', 'Rejected', 'Approved'].includes(x.status)).length
  const byCustomer = Object.values(rows.reduce<Record<string, { key: string; label: string; value: number }>>((m, x) => {
    m[x.customerId] ??= { key: x.customerId, label: x.customerName, value: 0 }; m[x.customerId].value += x.amount; return m }, {}))

  const sel = useSelection()
  useEffect(() => { sel.clear() }, [st, dq])   // eslint-disable-line react-hooks/exhaustive-deps
  const cols: Column<Quote>[] = [
    selectColumn(sel, list.data ? shown : undefined, x => x.id, 'تحديد العرض'),
    { key: 'no', header: 'العرض', sm: 'lead', render: x => <CellText main={x.no} sub={dateOnly(x.createdAt)} mainNum subNum strong />,
      x: [{ path: 'no' }, { path: 'createdAt', label: 'تاريخ العرض', type: 'date' }] },
    { key: 'c', header: 'العميل / الموقع', render: x => <CellText main={x.customerName} sub={x.site} />, x: [{ path: 'customerName', label: 'العميل' }, { path: 'site', label: 'الموقع' }] },
    { key: 'qty', header: 'الكمية', num: true, render: x => <CellText main={fmt(x.qty)} sub={`${x.estTrips} رحلة`} mainNum subNum />,
      x: [{ path: 'qty', label: 'الكمية (لتر)', type: 'number', sum: true }, { path: 'estTrips', label: 'الرحلات', type: 'int', sum: true }] },
    { key: 'price', header: 'السعر', num: true, render: x => <CellText main={sr(x.amount)} sub={<>{priceText(x.rate, x.basis)}{x.rateSource === 'manual' && <span className="sl-tag warn" style={{ marginInlineStart: 4 }}>يدوي</span>}</>} mainNum />,
      x: [{ path: 'amount', label: 'قيمة العرض (ر.س)', type: 'money', sum: true }, { path: 'rate', label: 'السعر', type: 'number' }, { path: 'basisLabel', label: 'وحدة السعر' },
        { path: 'rateSource', label: 'مصدر السعر', map: { tariff: 'من التعرفة', manual: 'يدوي' } }] },
    { key: 'ex', header: 'المنفّذ', render: x => x.carrierName ? <CellText main={x.carrierName} sub="ناقل خارجي" /> : <CellText main="أسطول الشركة" />,
      x: { path: 'carrierName', fallback: 'أسطول الشركة' } },
    { key: 'm', header: 'الهامش المتوقع', num: true, render: x => <MarginCell q={x} />,
      x: [{ path: 'estimate.margin', label: 'الهامش المتوقع (ر.س)', type: 'money', sum: true }, { path: 'estimate.marginPct', label: 'نسبة الهامش %', type: 'pct' }] },
    { key: 'st', header: 'الحالة', sm: 'full', render: x => <span className="ds-stcell"><Badge tone={QUOTE_TONE[x.status]} dot data-status={x.status}>{x.statusLabel}</Badge>
      <span className="ds-reason t-muted">{x.orderNo ? `الطلب ${x.orderNo}` : x.status === 'Draft' || x.status === 'Approved' ? `صالح حتى ${x.validUntil}` : x.decidedBy ?? ''}</span></span>,
      x: [{ path: 'statusLabel' }, { path: 'validUntil', label: 'صالح حتى', type: 'date' }, { path: 'orderNo', label: 'رقم الطلب' }] },
  ]
  const xextra = [{ path: 'product', label: 'المنتج' }, { path: 'typeLabel', label: 'نوع العرض' }, { path: 'stationName', label: 'موقع التحميل' }, { path: 'contractNo', label: 'العقد' },
    { path: 'createdBy', label: 'أنشأه' }, { path: 'decidedBy', label: 'صاحب القرار' }]
  return (
    <>
      <PageHeader title="عروض الأسعار" icon={FileText} subtitle="سعر من تعرفة العقد أو يدوي بسبب، ومقارنة المنفّذ والربحية قبل الاعتماد، ثم التحويل إلى طلب عميل."
        actions={can(me, 'Sales', 'Edit') && <Button variant="primary" icon={Plus} to="/quotes/new">عرض سعر جديد</Button>} />
      <InsightBand id="quotes" loading={list.isLoading} error={list.error} scope="آخر 300 عرض" kpis={[
        { key: 'draft', label: 'بانتظار الاعتماد', icon: Hourglass, value: count('Draft'), tone: 'warn', sub: 'مسودات صالحة', active: st === 'Draft', onClick: () => setSt(st === 'Draft' ? '' : 'Draft') },
        { key: 'appr', label: 'معتمدة لم تُحوَّل', icon: BadgeCheck, value: count('Approved'), sub: 'جاهزة للتحويل إلى طلب', active: st === 'Approved', onClick: () => setSt(st === 'Approved' ? '' : 'Approved') },
        { key: 'open', label: 'قيمة العروض المفتوحة', icon: Receipt, value: compact(open.reduce((s, x) => s + x.amount, 0)), unit: 'ر.س', sub: <><b className="num">{open.length}</b> عرض</> },
        { key: 'won', label: 'حُوِّلت إلى طلبات', icon: CircleCheck, value: won.length, tone: 'ok', sub: decided ? <>نسبة الفوز <b className="num">{Math.round(won.length / decided * 100)}%</b></> : '—',
          active: st === 'Converted', onClick: () => setSt(st === 'Converted' ? '' : 'Converted') },
      ]} cards={rows.length > 0 && <>
        <InsightCard title="العروض حسب الحالة" meta="اضغط للتصفية"><Donut unit="عرض" sel={st} onPick={k => setSt(st === k ? '' : k)}
          data={QUOTE_STATUS.map(([k, l]) => ({ key: k, label: l, value: count(k), color: QUOTE_COLOR[k] }))} /></InsightCard>
        <InsightCard title="قيمة العروض حسب العميل" meta="ر.س"><RankBars points={byCustomer} unit="ر.س" sel={byCustomer.find(c => c.label === dq)?.key}
          onPick={k => { const c = byCustomer.find(x => x.key === k); if (c) setQ(q === c.label ? '' : c.label) }} empty="—" /></InsightCard>
      </>} />
      <ListCard tabs={<StatusTabs label="حالة العرض" value={st} onChange={setSt} items={[{ key: '', label: 'الكل', count: rows.length },
        ...QUOTE_STATUS.map(([k, l]) => ({ key: k, label: l, count: count(k), tone: k === 'Draft' ? 'warn' as const : undefined }))]} />}
        toolbar={<Toolbar end={<><ExportButton title="عروض الأسعار" path="/api/quotes" columns={xcols(cols, xextra)} selected={sel.ids} onClearSelection={sel.clear}
            where={{ eq: st ? { status: [st] } : undefined, q: dq || undefined, qPaths: ['no', 'customerName', 'site', 'carrierName', 'orderNo'] }}
            filters={filterText([['الحالة', QUOTE_STATUS.find(([k]) => k === st)?.[1]], ['بحث', dq]])} />
          <span className="sub"><b className="num">{shown.length}</b> عرض</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم العرض أو العميل أو الناقل" aria-label="بحث في العروض" maxLength={60} />
        </Toolbar>}>
        <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={x => x.id} loading={list.isLoading} error={list.error} onRowClick={x => nav(`/quotes/${x.id}`)}
          rowAttrs={x => ({ 'data-id': x.id })} rowClass={x => x.status === 'Draft' ? 'warnrow' : undefined} empty={rows.length ? 'لا عروض مطابقة.' : 'لا توجد عروض أسعار بعد.'} />
      </ListCard>
    </>
  )
}

function MarginCell({ q }: { q: Quote }) {
  const e = q.estimate
  if (!e) return <span className="sub">—</span>
  const tone = e.margin < 0 ? 'sl-neg' : 'sl-pos'
  return <span className="ds-cell" title={e.complete ? 'هامش النقل المتوقع' : 'ناقص: لا بيانات لبعض التكاليف'}>
    <span className={`ds-cell-m num b ${tone}`}>{sr(e.margin)}</span>
    <span className="ds-cell-s num">{e.marginPct != null ? `${e.marginPct}%` : '—'}{!e.complete && <span className="sl-tag warn" style={{ marginInlineStart: 4 }}>ناقص</span>}</span></span>
}

/* ── the form ───────────────────────────────────────────────────────────── */

const enc = (v?: string | null) => encodeURIComponent(v ?? '')

export function QuoteNew() {
  const { id } = useParams()
  const existing = useQuery({ queryKey: ['quote', id], queryFn: () => api<{ quote: Quote }>(`/api/quotes/${id}`), enabled: !!id })
  if (id && !existing.data) return existing.isError ? <div className="err">{(existing.error as Error).message}</div> : <Skeleton lines={6} h={18} gap={14} />
  return <QuoteForm quote={existing.data?.quote} />
}

function QuoteForm({ quote }: { quote?: Quote }) {
  const nav = useNavigate()
  const act = useAction()
  const customers = useCustomers(), stations = useStations()
  const [customerId, setCustomerId] = useState(quote?.customerId ?? '')
  const [stationId, setStationId] = useState(quote?.stationId ?? '')
  const [type, setType] = useState<Quote['type']>(quote?.type ?? 'Transport')
  const [product, setProduct] = useState(quote?.product ?? 'ديزل')
  const [qty, setQty] = useState(quote ? String(quote.qty) : '')
  const [trips, setTrips] = useState(quote ? String(quote.estTrips) : '1')
  const [manual, setManual] = useState(quote?.rateSource === 'manual')
  const [basis, setBasis] = useState<Basis>(quote?.basis ?? 'PerLiter')
  const [rate, setRate] = useState(quote?.rateSource === 'manual' ? String(quote.rate) : '')
  const [reason, setReason] = useState(quote?.manualReason ?? '')
  const [fuel, setFuel] = useState(quote?.fuelPricePerLiter != null ? String(quote.fuelPricePerLiter) : '')
  const [carrierId, setCarrierId] = useState<string | null>(quote?.carrierId ?? null)
  const [split, setSplit] = useState<{ siteId: string; qty: string }[]>(quote?.sites?.map(x => ({ siteId: x.siteId, qty: String(x.qty) })) ?? [])
  const n = Number(qty) || 0, t = Math.max(1, Number(trips) || 1)
  const dProduct = useDebounced(product, 400), dQty = useDebounced(n, 400), dTrips = useDebounced(t, 400)

  const lookup = useQuery({ queryKey: ['tariff-lookup', 'Sell', customerId, stationId, dProduct], enabled: !!customerId, placeholderData: p => p,
    queryFn: () => api<Lookup>(`/api/tariffs/lookup?side=Sell&customerId=${customerId}&stationId=${enc(stationId)}&product=${enc(dProduct)}`) })
  const allowance = useQuery({ queryKey: ['tariff-lookup', 'Allowance', customerId, stationId, dProduct], enabled: !!customerId, placeholderData: p => p,
    queryFn: () => api<Lookup>(`/api/tariffs/lookup?side=Allowance&customerId=${customerId}&stationId=${enc(stationId)}&product=${enc(dProduct)}`) })
  const options = useQuery({ queryKey: ['carrier-options', customerId, stationId, dProduct, dQty, dTrips], enabled: !!customerId && dQty > 0, placeholderData: p => p,
    queryFn: () => api<CarrierOption[]>(`/api/quotes/carrier-options?customerId=${customerId}&stationId=${enc(stationId)}&product=${enc(dProduct)}&qty=${dQty}&trips=${dTrips}`) })
  const tariff = lookup.data?.found ? lookup.data.tariff : null
  // with no tariff the price can only be manual
  useEffect(() => { if (lookup.data && !lookup.data.found) setManual(true) }, [lookup.data])
  const useBasis: Basis = manual ? basis : tariff?.basis ?? basis
  const useRate = manual ? Number(rate) || 0 : tariff?.rate ?? 0
  const transport = useRate ? priceOf(useBasis, useRate, n, t, manual ? null : tariff?.minCharge) : 0
  const fuelAmount = type === 'TransportAndSupply' && fuel ? Math.round(Number(fuel) * n * 100) / 100 : 0
  const differs = manual && tariff && (Number(rate) !== tariff.rate || basis !== tariff.basis)
  const needReason = manual && (!tariff || differs)

  const picked = options.data?.find(o => (o.carrierId ?? null) === carrierId)
  const basisOk = (o: CarrierOption) => !o.basis || o.basis === BASIS[useBasis]
  // expected cost: the carrier's price, or for our fleet the driver allowance tariff of the lane (diesel follows once recorded)
  const allowTariff = allowance.data?.found ? allowance.data.tariff : null
  const ownAllowance = allowTariff ? priceOf(allowTariff.basis, allowTariff.rate, n / t, 1, allowTariff.minCharge) * t : null
  const cost = carrierId ? picked?.cost ?? null : ownAllowance
  const margin = cost != null && transport ? transport - cost : null

  const splitSum = split.reduce((a, x) => a + (Number(x.qty) || 0), 0)
  const splitOk = split.length === 0 || (Math.abs(splitSum - n) < 0.001 && split.every(x => x.siteId && Number(x.qty) > 0) && new Set(split.map(x => x.siteId)).size === split.length && t >= split.length)
  const customerName = customers.data?.find(c => c.id === customerId)?.name
  // sites of the same customer first (same name), then the others
  const siteOptions = [...(customers.data ?? [])].sort((a, b) => Number(b.name === customerName) - Number(a.name === customerName))
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const g = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const body = {
      sites: split.length ? split.map(x => ({ siteId: x.siteId, qty: Number(x.qty) })) : undefined,
      customerId, stationId: stationId || undefined, type, product, qty: n, estTrips: t, requestedFrom: fromLocalInput(g('requestedFrom')), requestedTo: fromLocalInput(g('requestedTo')),
      validUntil: g('validUntil'), basis: manual ? basis : undefined, rate: manual ? Number(rate) : undefined, manualReason: needReason ? reason : undefined,
      fuelPricePerLiter: type === 'TransportAndSupply' ? Number(fuel) : undefined, carrierId: carrierId ?? undefined, notes: g('notes'),
    }
    act.run(async () => {
      const r = quote ? await api<Quote>(`/api/quotes/${quote.id}`, { method: 'PUT', body: JSON.stringify(body) }) : await post<Quote>('/api/quotes', body)
      nav(`/quotes/${r.id}`)
    }, quote ? 'حُفظ العرض.' : 'أُنشئ عرض السعر.')
  }

  const optCols: Column<CarrierOption>[] = [
    { key: 'pick', header: <span className="sr">اختيار</span>, smLabel: 'اختيار', render: o => <input type="radio" name="executor" aria-label={`اختيار ${o.name}`} checked={(o.carrierId ?? null) === carrierId}
      disabled={!!o.carrierId && (o.cost == null || !basisOk(o))} onChange={() => setCarrierId(o.carrierId ?? null)} /> },
    { key: 'n', header: 'المنفّذ', sm: 'lead', render: o => <CellText main={o.name} sub={o.carrierId ? (o.services?.join('، ') || 'ناقل معتمد') : 'شاحنات الشركة وسائقوها'} strong /> },
    { key: 'p', header: 'سعر الشراء', num: true, render: o => o.carrierId ? (o.rate != null ? <span title={o.tariff ?? ''} className="sl-rate"><b>{rateText(o.rate)}</b><small>ر.س {o.basis}{!basisOk(o) && ' · أساس مختلف'}</small></span>
      : <span className="sub" title={o.tariff ?? ''}>لا تعرفة</span>) : <span className="sub">—</span> },
    { key: 'c', header: 'التكلفة المتوقعة', num: true, render: o => o.carrierId ? <b className="num">{sr(o.cost)}</b>
      : ownAllowance != null ? <span className="sl-fig est" title={`مستحق السائق من تعرفة الرد${allowTariff ? ' · ' + priceText(allowTariff.rate, allowTariff.basis) : ''}؛ الديزل يُضاف بعد التنفيذ`}><span className="num">{sr(ownAllowance)}</span><small>رد السائق</small></span>
      : <span className="sub" title="لا توجد تعرفة رد لهذا المسار">—</span> },
    { key: 'm', header: 'الهامش', num: true, render: o => { const c = o.carrierId ? o.cost : ownAllowance; return c != null && transport ? <b className={`num ${transport - c < 0 ? 'sl-neg' : 'sl-pos'}`}>{sr(transport - c)}</b> : <span className="sub">—</span> } },
    { key: 'cap', header: 'الشاحنات / السعة', num: true, render: o => <CellText main={<>{o.stats.free} متاحة من {o.stats.trucks}</>} sub={`${compact(o.stats.freeCapacity)} / ${compact(o.stats.capacity)} لتر`} mainNum subNum /> },
    { key: 'av', header: 'التوفر', render: o => <span className={`sl-avail ${o.stats.free > 0 ? 'ok' : o.stats.trucks > 0 ? 'warn' : ''}`}><i aria-hidden />{o.stats.availability}</span> },
  ]

  return (
    <>
      <PageHeader title={quote ? `تعديل العرض ${quote.no}` : 'عرض سعر جديد'} icon={FileText} crumbs={[{ label: 'عروض الأسعار', to: '/quotes' }]}
        subtitle="اختر العميل والمسار: يظهر السعر من التعرفة النافذة فورًا، ثم قارن المنفّذين وراجع الهامش قبل الحفظ." />
      <form onSubmit={submit} className="sl-qform" data-quote-form>
        <div className="sl-qform-m">
          {act.banner}
          <Card title="العميل والمسار" icon={ClipboardList}>
            <div className="adm-grid">
              <Field label="العميل (موقع التسليم)" required><select name="customerId" required value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">اختر</option>
                {customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
              <Field label="موقع التحميل"><select name="stationId" value={stationId} onChange={e => setStationId(e.target.value)}><option value="">أي موقع</option>
                {stations.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
              <Field label="نوع الطلب"><select name="type" value={type} onChange={e => setType(e.target.value as Quote['type'])}><option value="Transport">نقل فقط</option><option value="TransportAndSupply">نقل وتوريد</option></select></Field>
              <Field label="المنتج" required><input name="product" required maxLength={40} value={product} onChange={e => setProduct(e.target.value)} list="q-products" /></Field>
              <Field label="الكمية (لتر)" required><input name="qty" type="number" min={1} max={10000000} required value={qty} onChange={e => setQty(e.target.value)} inputMode="numeric" /></Field>
              <Field label="عدد الرحلات المتوقع" required><input name="estTrips" type="number" min={1} max={1000} required value={trips} onChange={e => setTrips(e.target.value)} /></Field>
              <Field label="التنفيذ من"><input name="requestedFrom" type="datetime-local" defaultValue={toLocalInput(quote?.requestedFrom)} /></Field>
              <Field label="التنفيذ حتى"><input name="requestedTo" type="datetime-local" defaultValue={toLocalInput(quote?.requestedTo)} /></Field>
              <Field label="العرض صالح حتى"><input name="validUntil" type="date" min={today()} defaultValue={quote?.validUntil ?? addDays(today(), 14)} /></Field>
            </div>
            <div className="adm-form" style={{ marginTop: 14 }} data-sites>
              <h3 className="sl-sec"><MapPin size={15} aria-hidden />توزيع على المواقع</h3>
              {split.length === 0 ? <p className="sl-note">الكمية كلها لموقع العميل المختار. وزّعها على أكثر من موقع ليُنشأ عند التحويل طلب مستقل لكل موقع بسعر العرض نفسه.</p>
                : <div className="sl-lines">{split.map((x, i) => <div key={i} className="sl-line free">
                  <select value={x.siteId} aria-label={`موقع ${i + 1}`} required onChange={e => setSplit(split.map((y, j) => j === i ? { ...y, siteId: e.target.value } : y))}><option value="">اختر الموقع</option>
                    {siteOptions.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select>
                  <input type="number" min={1} value={x.qty} placeholder="لتر" aria-label={`كمية الموقع ${i + 1}`} onChange={e => setSplit(split.map((y, j) => j === i ? { ...y, qty: e.target.value } : y))} />
                  <Button size="sm" variant="quiet" iconOnly icon={Trash2} aria-label="حذف الموقع" onClick={() => setSplit(split.filter((_, j) => j !== i))} /></div>)}</div>}
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <Button size="sm" icon={Plus} disabled={!customerId} onClick={() => setSplit(split.length ? [...split, { siteId: '', qty: '' }] : [{ siteId: customerId, qty: n ? String(n) : '' }, { siteId: '', qty: '' }])}>{split.length ? 'موقع آخر' : 'توزيع على أكثر من موقع'}</Button>
                {split.length > 0 && <span className={`sl-tag ${splitOk ? 'ok' : 'warn'}`} data-split-sum>المجموع <span className="num">{fmt(splitSum)}</span> من <span className="num">{fmt(n)}</span> لتر{t < split.length ? ' · الرحلات أقل من المواقع' : ''}</span>}
              </div>
            </div>
            <datalist id="q-products"><option value="ديزل" /><option value="بنزين 91" /><option value="بنزين 95" /></datalist>
          </Card>

          <Card title="السعر ومصدره" icon={Tags}>
            <div className="adm-form">
              <PriceSource loading={!!customerId && lookup.isFetching && !lookup.data} customer={!!customerId} lookup={lookup.data} manual={manual}
                onManual={() => { setManual(true); if (tariff) { setBasis(tariff.basis); setRate(String(tariff.rate)) } }} onTariff={() => setManual(false)} />
              {manual && <div className="adm-grid">
                <div className="fl"><span>أساس السعر</span><div className="seg" role="radiogroup" aria-label="أساس السعر">
                  {(['PerLiter', 'PerTrip'] as const).map(b => <button key={b} type="button" role="radio" aria-checked={basis === b} className={basis === b ? 'on' : ''} disabled={b === 'PerTrip' && type === 'TransportAndSupply'} onClick={() => setBasis(b)}>{BASIS[b]}</button>)}</div></div>
                <Field label={`السعر (ر.س ${BASIS[basis]})`} required><input name="rate" type="number" step="0.0001" min={0.0001} required value={rate} onChange={e => setRate(e.target.value)} inputMode="decimal" /></Field>
                {needReason && <Field label="سبب التسعير اليدوي" required hint={tariff ? 'السعر يخالف تعرفة العقد؛ يُحفظ السبب مع العرض والطلب.' : 'لا توجد تعرفة لهذا المسار.'}>
                  <input name="manualReason" required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></Field>}
              </div>}
              {type === 'TransportAndSupply' && <Field label="سعر بيع الوقود (ر.س/لتر)" required hint="يُضاف إلى قيمة العرض ولا يدخل في هامش النقل."><input name="fuelPricePerLiter" type="number" step="0.001" min={0} max={100} required value={fuel} onChange={e => setFuel(e.target.value)} /></Field>}
            </div>
          </Card>

          <Card title="اختر المنفّذ" icon={Truck} flush sub="أسطول الشركة والناقلون المعتمدون: سعر الشراء والتكلفة والسعة والشاحنات المتاحة الآن.">
            {!customerId || !n ? <div className="sl-empty-line">اختر العميل وأدخل الكمية لعرض المقارنة.</div>
              : <DataTable className="sl-pickrow" columns={optCols} rows={options.data} rowKey={o => o.carrierId ?? 'own'} loading={options.isLoading} error={options.error}
                onRowClick={o => { if (!o.carrierId || (o.cost != null && basisOk(o))) setCarrierId(o.carrierId ?? null) }}
                rowClass={o => (o.carrierId ?? null) === carrierId ? 'sl-picked' : o.carrierId && (o.cost == null || !basisOk(o)) ? 'sl-off' : undefined}
                rowAttrs={o => ({ 'data-carrier': o.carrierId ?? 'own' })} empty="لا خيارات." />}
          </Card>
          <Card title="ملاحظات" icon={Pencil}><textarea name="notes" rows={2} maxLength={1000} defaultValue={quote?.notes} aria-label="ملاحظات العرض" /></Card>
        </div>

        <aside className="sl-qform-s">
          <Card title="ملخص العرض" icon={Scale}>
            <dl className="sl-sum" data-quote-summary>
              <div><dt>السعر<small>{useRate ? priceText(useRate, useBasis) : '—'} · {manual ? 'يدوي' : tariff ? 'من التعرفة' : '—'}</small></dt><dd className="num">{rateText(useRate || null)}</dd></div>
              <div><dt>أجرة النقل<small>{useBasis === 'PerLiter' ? `${fmt(n)} لتر` : `${t} رحلة`}</small></dt><dd className="num">{sr(transport)}</dd></div>
              {type === 'TransportAndSupply' && <div><dt>قيمة الوقود</dt><dd className="num">{sr(fuelAmount)}</dd></div>}
              <div className="total"><dt>قيمة العرض</dt><dd className="num" data-amount>{sr(transport + fuelAmount)}</dd></div>
              <div><dt>{carrierId ? `تكلفة الناقل` : 'مستحق السائق (تقديري)'}<small>{carrierId ? picked?.name : allowTariff ? 'من تعرفة الرد؛ الديزل بعد التنفيذ' : 'لا توجد تعرفة رد'}</small></dt><dd className="num">{sr(cost)}</dd></div>
              <div className={`margin ${margin == null ? '' : margin < 0 ? 'neg' : 'pos'}`}><dt>الهامش المتوقع<small>{margin != null && transport ? `${pct(margin, transport)}% من أجرة النقل` : 'يظهر بعد اختيار المنفّذ والسعر'}</small></dt>
                <dd className="num" data-margin>{sr(margin)}</dd></div>
            </dl>
            {margin != null && transport > 0 && <div className="sl-marginbar" aria-hidden><i className="c" style={{ width: `${Math.min(100, Math.max(0, (cost ?? 0) / transport * 100))}%` }} /><i className={`m${margin < 0 ? ' neg' : ''}`} style={{ width: `${Math.min(100, Math.abs(margin) / transport * 100)}%` }} /></div>}
            {margin != null && margin < 0 && <p className="sl-note" style={{ color: 'var(--crit)' }}><TriangleAlert size={13} aria-hidden /> التكلفة أعلى من السعر: العرض بخسارة.</p>}
            <div style={{ marginTop: 12 }}><Button type="submit" variant="primary" icon={Save} loading={act.busy} disabled={!customerId || !n || !useRate || !splitOk} style={{ width: '100%' }}>{quote ? 'حفظ التعديل' : 'حفظ العرض (مسودة)'}</Button></div>
            <p className="sl-note" style={{ marginTop: 8 }}>يُحفظ كمسودة، ثم يعتمده صاحب صلاحية الاعتماد قبل تحويله إلى طلب.</p>
          </Card>
        </aside>
      </form>
    </>
  )
}

function PriceSource({ loading, customer, lookup, manual, onManual, onTariff }: { loading: boolean; customer: boolean; lookup?: Lookup; manual: boolean; onManual: () => void; onTariff: () => void }) {
  if (!customer) return <div className="sl-src wait"><Tags size={18} aria-hidden /><div className="sl-src-t"><b>اختر العميل</b><span>يُبحث عن تعرفة البيع النافذة لعقده ومساره.</span></div></div>
  if (loading || !lookup) return <div className="sl-src wait"><Hourglass size={18} aria-hidden /><div className="sl-src-t"><b>جارٍ البحث عن التعرفة…</b></div></div>
  const t = lookup.tariff
  if (lookup.found && t && !manual) return <div className="sl-src tariff" data-source="tariff"><CircleCheck size={18} aria-hidden /><div className="sl-src-t">
    <b>من التعرفة: {priceText(t.rate, t.basis)}{t.minCharge ? ` · حد أدنى ${rateText(t.minCharge)} للرحلة` : ''}</b>
    <span>{lookup.contract ? <>العقد <span className="num">{lookup.contract}</span> · </> : 'تعرفة عامة للعميل · '}{[t.station ?? 'أي موقع تحميل', t.product ?? 'أي منتج'].join(' · ')} · سارية من <span className="num">{t.from}</span>{t.to ? <> حتى <span className="num">{t.to}</span></> : ''}</span></div>
    <Button size="sm" variant="quiet" icon={Pencil} onClick={onManual}>سعر يدوي</Button></div>
  return <div className="sl-src manual" data-source="manual"><TriangleAlert size={18} aria-hidden /><div className="sl-src-t">
    <b>{lookup.found ? 'سعر يدوي بدل التعرفة' : 'لا توجد تعرفة بيع نافذة لهذا العميل والمسار'}</b>
    <span>{lookup.found && t ? <>التعرفة: {priceText(t.rate, t.basis)}{lookup.contract ? ` (العقد ${lookup.contract})` : ''}. </> : ''}أدخل السعر وسبب التسعير اليدوي؛ يُحفظان مع العرض والطلب.</span></div>
    {lookup.found && <Button size="sm" variant="quiet" icon={ArrowLeftRight} onClick={onTariff}>العودة للتعرفة</Button>}</div>
}

/* ── the detail ─────────────────────────────────────────────────────────── */

const QUOTE_FIELDS = [
  { path: 'quote.no', label: 'رقم العرض' }, { path: 'quote.statusLabel', label: 'الحالة' }, { path: 'quote.createdAt', label: 'تاريخ العرض', type: 'datetime' as const },
  { path: 'quote.customerName', label: 'العميل' }, { path: 'quote.site', label: 'الموقع' }, { path: 'quote.contractNo', label: 'العقد' },
  { path: 'quote.typeLabel', label: 'نوع العرض' }, { path: 'quote.product', label: 'المنتج' }, { path: 'quote.stationName', label: 'موقع التحميل', fallback: 'أي موقع' },
  { path: 'quote.qty', label: 'الكمية (لتر)', type: 'number' as const }, { path: 'quote.estTrips', label: 'عدد الرحلات', type: 'int' as const },
  { path: 'quote.rate', label: 'السعر', type: 'number' as const }, { path: 'quote.basisLabel', label: 'وحدة السعر' },
  { path: 'quote.rateSource', label: 'مصدر السعر', map: { tariff: 'من التعرفة', manual: 'يدوي' } }, { path: 'quote.manualReason', label: 'سبب التسعير اليدوي' },
  { path: 'quote.fuelPricePerLiter', label: 'سعر الوقود (ر.س/لتر)', type: 'number' as const }, { path: 'quote.amount', label: 'قيمة العرض (ر.س)', type: 'money' as const },
  { path: 'quote.carrierName', label: 'المنفّذ', fallback: 'أسطول الشركة' }, { path: 'quote.carrierCost', label: 'تكلفة الناقل (ر.س)', type: 'money' as const },
  { path: 'quote.estimate.margin', label: 'الهامش المتوقع (ر.س)', type: 'money' as const }, { path: 'quote.estimate.marginPct', label: 'نسبة الهامش %', type: 'pct' as const },
  { path: 'quote.requestedFrom', label: 'التنفيذ من', type: 'datetime' as const }, { path: 'quote.requestedTo', label: 'التنفيذ إلى', type: 'datetime' as const },
  { path: 'quote.validUntil', label: 'صالح حتى', type: 'date' as const }, { path: 'quote.createdBy', label: 'أنشأه' }, { path: 'quote.decidedBy', label: 'صاحب القرار' },
  { path: 'quote.decisionNote', label: 'ملاحظة القرار' }, { path: 'quote.orderNo', label: 'رقم الطلب' }, { path: 'quote.notes', label: 'ملاحظات' },
]
const QUOTE_SHEETS = [
  { name: 'ربحية العرض', rows: 'quote.estimate.lines', columns: [{ path: 'label', label: 'البند' }, { path: 'source', label: 'المصدر' }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money' as const, sum: true, fallback: 'ناقص: لا بيانات' }] },
  { name: 'توزيع على المواقع', rows: 'quote.sites', columns: [{ path: 'siteName', label: 'الموقع' }, { path: 'address', label: 'العنوان' }, { path: 'qty', label: 'الكمية (لتر)', type: 'number' as const, sum: true }, { path: 'orderNo', label: 'الطلب' }] },
  { name: 'سجل العرض', rows: 'history', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' as const }, { path: 'action', label: 'الإجراء' }, { path: 'by', label: 'بواسطة' }, { path: 'detail', label: 'التفاصيل' }] },
]

export function QuoteView() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const { data: me } = useMe()
  const act = useAction()
  const [asking, setAsking] = useState<'' | 'approve' | 'reject' | 'convert'>('')
  const q = useQuery({ queryKey: ['quote', id], queryFn: () => api<{ quote: Quote; history: { at: string; action: string; detail?: string; by?: string }[]; bundleWarning?: string | null }>(`/api/quotes/${id}`) })
  const est = q.data?.quote.estimate
  const hist = useMemo(() => q.data?.history ?? [], [q.data])
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  if (!q.data) return <div className="ds-stack"><Skeleton w={240} h={28} /><Skeleton lines={6} h={18} gap={14} /></div>
  const x = q.data.quote
  const canDecide = can(me, 'Approve', 'Edit') && can(me, 'Sales', 'Edit') && x.status === 'Draft'
  const canConvert = can(me, 'Ops', 'Edit') && x.status === 'Approved'
  const decide = (kind: 'approve' | 'reject', note?: string) => act.run(async () => { await post(`/api/quotes/${x.id}/${kind}`, { note }); setAsking('') }, kind === 'approve' ? 'اعتُمد العرض.' : 'رُفض العرض.')
  const convert = () => act.run(async () => {
    const r = await post<{ orderId: string; orderNo: string; orders?: { orderId: string; orderNo: string }[] }>(`/api/quotes/${x.id}/convert`); setAsking('')
    if ((r.orders?.length ?? 1) <= 1) nav(`/orders/${r.orderId}`)
  }, 'حُوِّل العرض إلى طلبات: طلب لكل موقع.')
  const fuelAmount = x.fuelPricePerLiter != null ? Math.round(x.fuelPricePerLiter * x.qty * 100) / 100 : 0

  const bundleWarning = q.data?.bundleWarning
  const main = <>
    {bundleWarning && x.status !== 'Converted' && <div className="sl-warnbox" role="status" data-bundle-warning><TriangleAlert size={16} aria-hidden />
      <span><b>تنبيه الباقة:</b> {bundleWarning} {x.contractId && <Link to={`/contracts/${x.contractId}`}>استهلاك العقد</Link>}</span></div>}
    <Card title="ربحية العرض قبل الاعتماد" icon={TrendingUp} data-estimate sub={est && !est.complete ? <span className="sl-tag warn"><TriangleAlert size={12} aria-hidden />ناقص: لا بيانات لبعض التكاليف</span> : 'تقدير من التعرفة وسجل التكاليف؛ يُراجَع مع الفعلي في «الربحية» بعد التنفيذ.'}>
      {est ? <>
        <div className="sl-qhead-amt">
          <div><span>أجرة النقل</span><b>{sr(est.transportRevenue)}</b></div>
          <div><span>التكاليف المتوقعة</span><b>{sr(est.costs)}</b></div>
          <div className={est.margin < 0 ? 'neg' : 'pos'}><span>الهامش المتوقع</span><b data-margin>{sr(est.margin)}</b></div>
          <div><span>نسبة الهامش</span><b>{est.marginPct != null ? `${est.marginPct}%` : '—'}</b></div>
        </div>
        {est.transportRevenue > 0 && <div className="sl-marginbar" aria-hidden style={{ marginTop: 12 }}><i className="c" style={{ width: `${Math.min(100, est.costs / est.transportRevenue * 100)}%` }} />
          <i className={`m${est.margin < 0 ? ' neg' : ''}`} style={{ width: `${Math.min(100, Math.abs(est.margin) / est.transportRevenue * 100)}%` }} /></div>}
        <DataTable rows={est.lines} rowKey={(l, i) => l.label + i} stack={false} columns={[
          { key: 'l', header: 'البند', render: l => <b>{l.label}</b> },
          { key: 's', header: 'المصدر', wrap: true, render: l => <span className={l.amount == null ? 'sl-muted' : 'sub'}>{l.source}</span> },
          { key: 'a', header: 'المبلغ', num: true, render: l => l.amount == null ? <span className="sl-tag warn">ناقص: لا بيانات</span> : <b className="num">{sr(l.amount)}</b> },
        ]} />
        {fuelAmount > 0 && <p className="sl-note">قيمة الوقود المورَّد ({sr(fuelAmount)}) تمر كما هي ولا تدخل في هامش النقل.</p>}
      </> : <p className="sl-note">لا تقدير لهذا العرض.</p>}
    </Card>
    <Card title="السعر والمسار" icon={Tags}>
      <dl className="sl-dl">
        <div><dt>مصدر السعر</dt><dd>{x.rateSource === 'tariff' ? <span className="sl-tag ok">من التعرفة</span> : <span className="sl-tag warn">يدوي</span>}</dd></div>
        <div><dt>السعر</dt><dd className="num">{priceText(x.rate, x.basis)}</dd></div>
        {x.contractNo && <div><dt>العقد</dt><dd className="num">{x.contractNo}</dd></div>}
        {x.manualReason && <div><dt>سبب التسعير اليدوي</dt><dd>{x.manualReason}</dd></div>}
        <div><dt>الكمية</dt><dd className="num">{fmt(x.qty)} لتر · {x.estTrips} رحلة</dd></div>
        <div><dt>موقع التحميل</dt><dd>{x.stationName ?? 'أي موقع'}</dd></div>
        <div><dt>المنتج / النوع</dt><dd>{x.product} · {x.typeLabel}</dd></div>
        {x.fuelPricePerLiter != null && <div><dt>سعر الوقود</dt><dd className="num">{rateText(x.fuelPricePerLiter)} ر.س/لتر</dd></div>}
        <div><dt>التنفيذ</dt><dd className="num">{dateOnly(x.requestedFrom)} ← {dateOnly(x.requestedTo)}</dd></div>
        <div><dt>المنفّذ</dt><dd>{x.carrierName ?? 'أسطول الشركة'}{x.carrierRate != null && <span className="sub num"> · شراء {priceText(x.carrierRate, x.basis)}</span>}</dd></div>
      </dl>
      {x.notes && <p className="sl-note" style={{ marginTop: 12 }}><b>ملاحظات:</b> {x.notes}</p>}
    </Card>
    {(x.sites?.length ?? 0) > 0 && <Card title="توزيع على المواقع" icon={MapPin} flush data-quote-sites sub={x.status === 'Converted' ? 'طلب مستقل لكل موقع بسعر العرض.' : 'يُنشأ عند التحويل طلب لكل موقع.'}>
      <DataTable rows={x.sites} rowKey={s => s.siteId} columns={[
        { key: 's', header: 'الموقع', sm: 'lead', render: s => <CellText main={s.siteName} sub={s.address} /> },
        { key: 'q', header: 'الكمية (لتر)', num: true, render: s => <b className="num">{fmt(s.qty)}</b> },
        { key: 'o', header: 'الطلب', render: s => s.orderId ? <Link to={`/orders/${s.orderId}`} className="num" data-order>{s.orderNo}</Link> : <span className="sub">بعد التحويل</span> },
      ]} />
    </Card>}
    <Card title="سجل العرض" icon={Sparkles} sub="كل خطوة ومن قام بها.">
      <ol className="sl-hist" data-history>{hist.map((h, i) => <li key={i} className={/رفض/.test(h.action) ? 'crit' : /اعتماد|تحويل/.test(h.action) ? 'ok' : undefined}><i aria-hidden />
        <div><b>{h.action}</b><span className="sub">{h.by ?? '—'} · <span className="num">{ksa(h.at)}</span></span>{h.detail && <p>{h.detail}</p>}</div></li>)}</ol>
    </Card>
  </>
  const aside = <>
    <AsidePanel title="القيمة">
      <FactList items={[
        { k: 'قيمة العرض', v: <b className="num">{sr(x.amount)} ر.س</b> },
        x.carrierCost != null && { k: 'تكلفة الناقل', v: <span className="num">{sr(x.carrierCost)}</span> },
        { k: 'صالح حتى', v: <span className="num">{x.validUntil}</span> },
      ]} />
    </AsidePanel>
    <AsidePanel title="الحالة">
      <FactList items={[
        { k: 'الحالة', v: <Badge tone={QUOTE_TONE[x.status]} dot>{x.statusLabel}</Badge> },
        { k: 'أنشأه', v: <>{x.createdBy ?? '—'}<span className="sub num">{ksa(x.createdAt)}</span></> },
        !!x.decidedBy && { k: x.status === 'Rejected' ? 'رفضه' : 'اعتمده', v: <>{x.decidedBy}<span className="sub num">{ksa(x.decidedAt)}</span></> },
        !!x.decisionNote && { k: 'ملاحظة القرار', v: x.decisionNote },
        !!x.orderId && { k: (x.sites?.length ?? 0) > 1 ? 'الطلبات' : 'الطلب', v: (x.sites?.length ?? 0) > 1
          ? <span className="sl-chips">{x.sites!.filter(s => s.orderId).map(s => <Link key={s.siteId} to={`/orders/${s.orderId}`} className="num">{s.orderNo}</Link>)}</span>
          : <Link to={`/orders/${x.orderId}`} className="num">{x.orderNo}</Link> },
      ]} />
    </AsidePanel>
  </>
  return (
    <>
      <PageHeader crumbs={[{ label: 'عروض الأسعار', to: '/quotes' }]} icon={FileText} title={<span className="num">{x.no}</span>}
        chips={<><Badge tone={QUOTE_TONE[x.status]} dot data-status={x.status}>{x.statusLabel}</Badge>{x.rateSource === 'manual' && <span className="sl-tag warn">سعر يدوي</span>}</>}
        subtitle={<>{x.customerName} — {x.site} · {fmt(x.qty)} لتر · {x.carrierName ?? 'أسطول الشركة'}</>}
        actions={<>
          {canDecide && <Button variant="primary" icon={BadgeCheck} onClick={() => setAsking('approve')}>اعتماد العرض</Button>}
          {canDecide && <Button variant="danger" icon={Ban} onClick={() => setAsking('reject')}>رفض</Button>}
          {x.status === 'Draft' && can(me, 'Sales', 'Edit') && <Button icon={Pencil} to={`/quotes/${x.id}/edit`}>تعديل</Button>}
          {canConvert && <Button variant="primary" icon={ClipboardList} onClick={() => setAsking('convert')}>تحويل إلى طلب</Button>}
          {x.orderId && (x.sites?.length ?? 0) <= 1 && <Button icon={ClipboardList} to={`/orders/${x.orderId}`}>فتح الطلب {x.orderNo}</Button>}
          <DocExport title="عرض سعر" no={x.no} path={`/api/quotes/${x.id}`} data={q.data} date={x.createdAt} fields={QUOTE_FIELDS} sheets={QUOTE_SHEETS} pdf={`/api/quotes/${x.id}/pdf`} />
        </>} />
      {act.banner}
      {x.status === 'Draft' && !canDecide && <div className="sl-note" style={{ marginBottom: 12 }}>بانتظار اعتماد صاحب صلاحية «الاعتماد» و«المبيعات: تعديل».</div>}
      <DetailLayout main={main} aside={aside} />
      <Confirm open={asking === 'approve'} title="اعتماد عرض السعر" confirmLabel="اعتماد" busy={act.busy} onCancel={() => setAsking('')} onConfirm={() => decide('approve')}
        text={<>اعتماد العرض {x.no} بقيمة <b className="num">{sr(x.amount)}</b> ر.س{est ? <> وهامش متوقع <b className="num">{sr(est.margin)}</b>{!est.complete && ' (ناقص)'}</> : ''}.</>} />
      <ReasonModal open={asking === 'reject'} title="رفض عرض السعر" label="سبب الرفض" confirm="رفض العرض" busy={act.busy} onClose={() => setAsking('')} onSubmit={r => decide('reject', r)} />
      <Confirm open={asking === 'convert'} title="تحويل العرض إلى طلب عميل" confirmLabel="تحويل" busy={act.busy} onCancel={() => setAsking('')} onConfirm={convert}
        text={(x.sites?.length ?? 0) > 1 ? `يُنشأ ${x.sites!.length} طلبات (طلب لكل موقع) تحمل السعر والعقد والتعرفة والمنفّذ المختار، ولا يمكن تحويل العرض مرة ثانية.` : 'يُنشأ طلب عميل واحد يحمل السعر والعقد والتعرفة والمنفّذ المختار، ولا يمكن تحويل العرض مرة ثانية.'} />
    </>
  )
}
