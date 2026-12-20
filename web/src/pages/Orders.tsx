// «طلبات العملاء»: list with filters and the order form. The order is the hub: opening one shows its trucks, quantities and documents.
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, can, fmt, moduleOn, post } from '../api'
import { useMe } from '../App'
import { Field, formData, useAction, useCustomers } from '../ui'
import { dateOnly, fromLocalInput, orderStatuses, priorityLabels, sar, toLocalInput, typeLabels, type OrderRow, type OrderType } from '../orders'
import { CircleCheck, ClipboardList, Droplets, FileSpreadsheet, Hourglass, Plus, Siren, TimerOff, X } from 'lucide-react'
import { Button, Card, CellText, compact, DayChart, Donut, InsightBand, InsightCard, RankBars, daysText, type Slice, DataTable, DateFilter, FilterPopover, ListCard, PageHeader, Pager, Progress, SearchInput, StatusChip, StatusTabs, Toolbar, useDebounced, type Column,
  ExportButton, xcols, selectColumn, useSelection, filterText, statusMap } from '../ds'

export default function Orders() {
  const { data: me } = useMe()
  const nav = useNavigate()
  // ?q=… (from the unified search: a customer's orders) starts the list filtered
  const [params] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [status, setStatus] = useState('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [extra, setExtra] = useState({ type: '', priority: '', late: '' })
  const [page, setPage] = useState(1)
  // «طلب شحنة إضافية» from «تشغيل الموقع» opens the form prefilled: ?new=1&customerId=…&qty=…&priority=…&requestedTo=…&notes=… (same params as above)
  const prefill: Prefill | undefined = params.get('new') === '1' ? {
    customerId: params.get('customerId') ?? undefined, qtyRequested: Number(params.get('qty')) || undefined, priority: params.get('priority') ?? undefined,
    requestedTo: params.get('requestedTo') ?? undefined, notes: params.get('notes') ?? undefined,
  } : undefined
  const [creating, setCreating] = useState(!!prefill)
  const dq = useDebounced(q.trim(), 300)
  const filters: Record<string, string> = { q: dq, status, from: range.from, to: range.to, ...extra }
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page: String(page) }).toString()
  const list = useQuery({ queryKey: ['orders', qs], queryFn: () => api<{ total: number; size: number; items: OrderRow[] }>(`/api/orders?${qs}`), placeholderData: p => p })
  // the summary band: the same filters without the status (and without paging), so its numbers are the records each tab / filter opens
  const bandQs = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && k !== 'status')), insights: 'true', size: '1' }).toString()
  const band = useQuery({ queryKey: ['orders', 'insights', bandQs], queryFn: () => api<{ insights: OrderInsights }>(`/api/orders?${bandQs}`), placeholderData: p => p })
  const money = can(me, 'Costs')
  const nExtra = Object.values(extra).filter(Boolean).length
  const setX = (k: keyof typeof extra, v: string) => { setExtra({ ...extra, [k]: v }); setPage(1) }

  const sel = useSelection()
  useEffect(() => { sel.clear() }, [qs.replace(/&?page=\d+/, '')])   // eslint-disable-line react-hooks/exhaustive-deps
  const cols: Column<OrderRow>[] = [
    selectColumn(sel, list.data?.items, o => o.id, 'تحديد الطلب'),
    { key: 'no', header: 'رقم الطلب', sm: 'lead', render: o => <CellText main={o.no} sub={o.customerRef} mainNum subNum strong />,
      x: [{ path: 'no' }, { path: 'customerRef', label: 'أمر الشراء لدى العميل' }, { path: 'createdAt', label: 'تاريخ الطلب', type: 'datetime' }] },
    { key: 'cust', header: 'العميل / الموقع', render: o => <CellText main={o.customerName} sub={o.site} />, x: [{ path: 'customerName', label: 'العميل' }, { path: 'site', label: 'الموقع' }] },
    { key: 'type', header: 'النوع', render: o => <span className="ord-type"><span>{o.typeLabel}</span>{o.priority === 'Urgent' && <span className="chip tone-crit">{o.priorityLabel}</span>}</span>,
      x: [{ path: 'typeLabel' }, { path: 'priorityLabel', label: 'الأولوية' }, { path: 'product', label: 'المنتج' }] },
    { key: 'qty', header: 'المسلّم / المطلوب (لتر)', smLabel: 'المسلّم / المطلوب', render: o => (
      <div className="ord-qty" title={`المتبقي ${fmt(o.totals.remaining)} لتر`}>
        <div className="num"><b>{fmt(o.totals.delivered)}</b> <span className="sub">/ {fmt(o.qtyRequested)}</span></div>
        <Progress total={Math.max(o.qtyRequested, o.totals.loaded, o.totals.delivered)} label={`المسلّم ${fmt(o.totals.delivered)} من ${fmt(o.qtyRequested)}، المتبقي ${fmt(o.totals.remaining)}`}
          parts={[{ value: o.totals.delivered, color: 'var(--ok)', label: 'المسلّم' }, { value: Math.max(0, o.totals.loaded - o.totals.delivered), color: 'var(--info)', label: 'محمّل في الطريق' }]} />
      </div>), x: [{ path: 'qtyRequested', label: 'المطلوب (لتر)', type: 'number', sum: true }, { path: 'totals.loaded', label: 'المحمّل (لتر)', type: 'number', sum: true },
        { path: 'totals.delivered', label: 'المسلّم (لتر)', type: 'number', sum: true }, { path: 'totals.remaining', label: 'المتبقي (لتر)', type: 'number', sum: true }] },
    { key: 'trips', header: 'الرحلات', num: true, render: o => o.totals.trips, x: { path: 'totals.trips', type: 'int', sum: true } },
    { key: 'due', header: 'موعد التسليم', render: o => <span className="ord-due"><span className="num">{dateOnly(o.requestedTo)}</span>{o.totals.late && <span className="chip tone-crit">متأخر</span>}</span>,
      x: [{ path: 'requestedFrom', label: 'التسليم من', type: 'datetime' }, { path: 'requestedTo', label: 'التسليم حتى', type: 'datetime' }, { path: 'totals.late', label: 'متأخر', type: 'bool' }] },
    ...(money ? [{ key: 'money', header: 'الأجرة / السعر', num: true, sm: 'hide' as const, render: (o: OrderRow) => <CellText main={sar(o.money?.transportRatePerLiter)} sub={o.money?.fuelPricePerLiter != null ? <>وقود {sar(o.money.fuelPricePerLiter)}</> : undefined} mainNum />,
      x: [{ path: 'money.transportRatePerLiter', label: 'أجرة النقل (ر.س/لتر)', type: 'number' as const }, { path: 'money.fuelPricePerLiter', label: 'سعر الوقود (ر.س/لتر)', type: 'number' as const }] }] : []),
    { key: 'st', header: 'الحالة', sm: 'full', render: o => <StatusChip kind="order" value={o.status} label={o.statusLabel} />, x: [{ path: 'statusLabel' }, { path: 'statusReason', label: 'سبب الحالة' }] },
  ]
  const total = list.data?.total ?? 0
  const ins = band.data?.insights
  const pickStatus = (k: string) => { setStatus(status === k ? '' : k); setPage(1) }
  const slices: Slice[] = orderStatuses.map(([k, l]) => ({ key: k, label: l, value: ins?.byStatus[k] ?? 0, color: ORDER_COLOR[k] }))
  const pct = ins && ins.requested > 0 ? Math.round(ins.delivered / ins.requested * 100) : null
  const period = range.from || range.to ? `${range.from || '…'} — ${range.to || '…'}` : 'كل الفترات'

  return (
    <>
      <PageHeader title="طلبات العملاء" icon={ClipboardList} subtitle="كل طلب هو مركز عملياته: الشاحنات والكميات والمستندات والمطابقة."
        actions={can(me, 'Ops', 'Edit') && <>{moduleOn(me, 'orderImport') && <Button variant="quiet" icon={FileSpreadsheet} to="/orders/import">استيراد من Excel</Button>}<Button variant={creating ? 'secondary' : 'primary'} icon={creating ? X : Plus} onClick={() => setCreating(!creating)}>{creating ? 'إغلاق النموذج' : 'طلب عميل جديد'}</Button></>} />
      {creating && <Card title="طلب عميل جديد" icon={Plus} className="ord-new"><OrderForm prefill={prefill} onDone={(id) => { setCreating(false); nav(`/orders/${id}`) }} /></Card>}
      <InsightBand id="orders" loading={band.isLoading} error={band.error} scope={`${period}${dq || nExtra ? ' · بالتصفية الحالية' : ''}`} kpis={[
        { key: 'open', label: 'مفتوحة', icon: Hourglass, value: ins?.open, sub: ins && <>جديد <b className="num">{ins.byStatus.New}</b> · مخطط <b className="num">{ins.byStatus.Planned}</b> · قيد التنفيذ <b className="num">{ins.byStatus.InProgress}</b></> },
        { key: 'late', label: 'متأخرة', icon: TimerOff, value: ins?.late, tone: 'crit', sub: 'انتهى موعد التسليم ولم تُغلق', active: extra.late === 'true',
          onClick: () => setX('late', extra.late === 'true' ? '' : 'true') },
        { key: 'urgent', label: 'عاجلة', icon: Siren, value: ins?.urgent, tone: 'warn', sub: ins && <>منها <b className="num">{ins.urgentOpen}</b> مفتوحة</>, active: extra.priority === 'Urgent',
          onClick: () => setX('priority', extra.priority === 'Urgent' ? '' : 'Urgent') },
        { key: 'req', label: 'اللترات المطلوبة', icon: Droplets, value: ins ? compact(ins.requested) : undefined, unit: 'لتر', sub: 'بلا الطلبات الملغاة' },
        { key: 'del', label: 'اللترات المسلّمة', icon: CircleCheck, value: ins ? compact(ins.delivered) : undefined, unit: 'لتر', tone: 'ok', sub: pct != null ? <><b className="num">{pct}%</b> من المطلوب</> : '—' },
      ]} cards={ins && <>
        <InsightCard title="الطلبات حسب الحالة" meta="اضغط للتصفية"><Donut data={slices} unit="طلب" sel={status} onPick={pickStatus} empty="لا طلبات في هذه التصفية." /></InsightCard>
        <InsightCard title="أكثر العملاء طلبًا" meta="باللتر"><RankBars points={ins.topCustomers.map(c => ({ key: c.id, label: c.label, value: c.value }))} unit="لتر"
          sel={ins.topCustomers.find(c => c.label === dq)?.id} onPick={id => { const c = ins.topCustomers.find(x => x.id === id); if (c) { setQ(q === c.label ? '' : c.label); setPage(1) } }} empty="لا طلبات في هذه التصفية." /></InsightCard>
        <InsightCard title="الطلبات يوميًا" meta={daysText(ins.days)}><DayChart points={ins.days.points} unit="طلب" names={['طلبات جديدة']}
          sel={range.from && range.from === range.to ? range.from : undefined} onPick={d => { setRange(range.from === d && range.to === d ? { from: '', to: '' } : { from: d, to: d }); setPage(1) }} /></InsightCard>
      </>} />
      <ListCard className="ord-list"
        tabs={<StatusTabs label="حالة الطلب" value={status} onChange={k => { setStatus(k); setPage(1) }}
          items={[{ key: '', label: 'الكل' }, ...orderStatuses.map(([k, l]) => ({ key: k, label: l }))].map(t => ({ ...t,
            count: t.key === status && list.data ? fmt(total) : ins ? fmt(t.key ? ins.byStatus[t.key] : ins.total) : undefined }))} />}
        toolbar={<Toolbar onSubmit={() => setPage(1)} end={<><ExportButton title="طلبات العملاء" path={`/api/orders?${qs}`} columns={xcols(cols, [{ path: 'notes', label: 'ملاحظات' }])}
            selected={sel.ids} onClearSelection={sel.clear} filters={filterText([['الحالة', statusMap('order')[status]], ['بحث', dq], ['من', range.from], ['إلى', range.to],
              ['النوع', typeLabels[extra.type as OrderType]], ['الأولوية', priorityLabels[extra.priority as keyof typeof priorityLabels]], ['المتأخرة فقط', extra.late ? 'نعم' : '']])} />
          <span className="sub"><b className="num">{fmt(total)}</b> طلب</span></>}>
          <SearchInput name="q" value={q} onChange={e => { setQ(e.target.value); setPage(1) }} maxLength={60} placeholder="ابحث برقم الطلب أو العميل أو أمر الشراء" aria-label="بحث: رقم الطلب، العميل، رقم أمر الشراء" />
          <DateFilter from={range.from} to={range.to} onChange={r => { setRange(r); setPage(1) }} />
          <FilterPopover count={nExtra} onClear={() => { setExtra({ type: '', priority: '', late: '' }); setPage(1) }}>
            <Field label="النوع"><select name="type" value={extra.type} onChange={e => setX('type', e.target.value)}><option value="">الكل</option>{Object.entries(typeLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="الأولوية"><select name="priority" value={extra.priority} onChange={e => setX('priority', e.target.value)}><option value="">الكل</option>{Object.entries(priorityLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <label className="fl inline ord-late"><input type="checkbox" name="late" checked={extra.late === 'true'} onChange={e => setX('late', e.target.checked ? 'true' : '')} /> المتأخرة فقط</label>
          </FilterPopover>
        </Toolbar>}
        footer={total > 0 && list.data && <Pager page={page} size={list.data.size} total={total} onPage={setPage} unit="طلب" />}>
        <DataTable columns={cols} rows={list.data?.items} rowKey={o => o.id} loading={list.isLoading} error={list.error}
          onRowClick={o => nav(`/orders/${o.id}`)} rowClass={o => o.totals.late ? 'flag' : undefined} rowAttrs={o => ({ 'data-id': o.id })} empty="لا توجد طلبات مطابقة." />
      </ListCard>
    </>
  )
}

interface OrderInsights {
  total: number; byStatus: Record<string, number>; open: number; late: number; urgent: number; urgentOpen: number; requested: number; delivered: number; loaded: number
  topCustomers: { id: string; label: string; value: number }[]; days: { from: string; to: string; points: { key: string; value: number }[] }
}
const ORDER_COLOR: Record<string, Slice['color']> = { New: 'b3', Planned: 'b2', InProgress: 'b1', Delivered: 'ok', Closed: 'b4', Cancelled: 'muted' }

interface Prefill { customerId?: string; qtyRequested?: number; priority?: string; requestedTo?: string; notes?: string }

/** Create, or edit with a reason (when `order` is given). Rate fields follow the order type. */
export function OrderForm({ order, prefill, onDone }: { order?: OrderRow; prefill?: Prefill; onDone: (id: string) => void }) {
  const act = useAction()
  const customers = useCustomers()
  const [type, setType] = useState<OrderType>(order?.type ?? 'Transport')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const b = formData(e.currentTarget, ['qtyRequested', 'transportRatePerLiter', 'fuelPricePerLiter'])
    const body = { ...b, requestedFrom: fromLocalInput(b.requestedFrom), requestedTo: fromLocalInput(b.requestedTo) }
    act.run(async () => {
      const r = order ? await api<{ order: OrderRow }>(`/api/orders/${order.id}`, { method: 'PUT', body: JSON.stringify(body) }) : await post<{ order: OrderRow }>('/api/orders', body)
      onDone(r.order.id)
    }, order ? 'حُفظ التعديل.' : 'أُنشئ الطلب.')
  }
  return (
    <form className={order ? 'filter' : 'ord-form'} onSubmit={submit}>
      {act.banner}
      <div className="fg">
        <Field label="العميل (موقع التسليم) *"><select name="customerId" required defaultValue={order?.customerId ?? prefill?.customerId ?? ''} key={customers.data ? 'loaded' : 'loading'}><option value="">اختر</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
        <Field label="نوع الطلب *"><select name="type" value={type} onChange={e => setType(e.target.value as OrderType)}><option value="Transport">نقل فقط</option><option value="TransportAndSupply">نقل وتوريد</option></select></Field>
        <Field label="المنتج *"><input name="product" required defaultValue={order?.product ?? 'ديزل'} maxLength={40} /></Field>
        <Field label="الكمية المطلوبة (لتر) *"><input name="qtyRequested" type="number" min={1} max={10000000} required defaultValue={order?.qtyRequested ?? prefill?.qtyRequested} /></Field>
        <Field label="الأولوية *"><select name="priority" defaultValue={order?.priority ?? prefill?.priority ?? 'Scheduled'}><option value="Scheduled">مجدول</option><option value="Urgent">عاجل</option></select></Field>
        <Field label="التسليم من"><input name="requestedFrom" type="datetime-local" defaultValue={toLocalInput(order?.requestedFrom)} /></Field>
        <Field label="التسليم حتى"><input name="requestedTo" type="datetime-local" defaultValue={toLocalInput(order?.requestedTo ?? prefill?.requestedTo)} /></Field>
        <Field label="رقم أمر الشراء لدى العميل"><input name="customerRef" maxLength={60} defaultValue={order?.customerRef} /></Field>
        <Field label="أجرة النقل (ريال/لتر)"><input name="transportRatePerLiter" type="number" step="0.001" min={0} max={100} defaultValue={order?.money?.transportRatePerLiter} /></Field>
        {type === 'TransportAndSupply' && <Field label="سعر بيع الوقود (ريال/لتر)"><input name="fuelPricePerLiter" type="number" step="0.001" min={0} max={100} defaultValue={order?.money?.fuelPricePerLiter} /></Field>}
        <Field label="ملاحظات"><input name="notes" maxLength={1000} defaultValue={order?.notes ?? prefill?.notes} /></Field>
        {order && <Field label="سبب التعديل *"><input name="reason" required minLength={3} maxLength={500} /></Field>}
      </div>
      <div className="actions"><button className="btn pri" disabled={act.busy}>{order ? 'حفظ التعديل' : 'إنشاء الطلب'}</button></div>
    </form>
  )
}
