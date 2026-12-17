// «طلبات العملاء»: list with filters and the order form. The order is the hub: opening one shows its trucks, quantities and documents.
import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, can, fmt, post } from '../api'
import { useMe } from '../App'
import { Field, formData, useAction, useCustomers } from '../ui'
import { dateOnly, fromLocalInput, orderStatuses, priorityLabels, sar, toLocalInput, typeLabels, type OrderRow, type OrderType } from '../orders'
import { ClipboardList, ListFilter, Plus, Search, X } from 'lucide-react'
import { Button, Card, DataTable, PageHeader, Progress, SearchInput, StatusChip, type Column } from '../ds'

export default function Orders() {
  const { data: me } = useMe()
  const nav = useNavigate()
  // ?q=… (from the unified search: a customer's orders) starts the list filtered
  const [params] = useSearchParams()
  const [filters, setFilters] = useState<Record<string, string>>(() => { const q = params.get('q'); const init: Record<string, string> = {}; if (q) init.q = q; return init })
  const [page, setPage] = useState(1)
  // «طلب شحنة إضافية» from «تشغيل الموقع» opens the form prefilled: ?new=1&customerId=…&qty=…&priority=…&requestedTo=…&notes=… (same params as above)
  const prefill: Prefill | undefined = params.get('new') === '1' ? {
    customerId: params.get('customerId') ?? undefined, qtyRequested: Number(params.get('qty')) || undefined, priority: params.get('priority') ?? undefined,
    requestedTo: params.get('requestedTo') ?? undefined, notes: params.get('notes') ?? undefined,
  } : undefined
  const [creating, setCreating] = useState(!!prefill)
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page: String(page) }).toString()
  const list = useQuery({ queryKey: ['orders', qs], queryFn: () => api<{ total: number; size: number; items: OrderRow[] }>(`/api/orders?${qs}`) })
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.size)) : 1
  const money = can(me, 'Costs')

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setFilters({ q: String(f.get('q') ?? ''), status: String(f.get('status') ?? ''), type: String(f.get('type') ?? ''), priority: String(f.get('priority') ?? ''), from: String(f.get('from') ?? ''), to: String(f.get('to') ?? ''), late: f.get('late') ? 'true' : '' })
    setPage(1)
  }

  const cols: Column<OrderRow>[] = [
    { key: 'no', header: 'رقم الطلب', sm: 'lead', render: o => <span className="num"><b>{o.no}</b>{o.customerRef && <div className="sub">{o.customerRef}</div>}</span> },
    { key: 'cust', header: 'العميل / الموقع', render: o => <>{o.customerName}<div className="sub">{o.site}</div></> },
    { key: 'type', header: 'النوع والأولوية', render: o => <div className="ord-type"><span>{o.typeLabel}</span>{o.priority === 'Urgent' ? <span className="chip tone-crit">{o.priorityLabel}</span> : <span className="sub">{o.priorityLabel}</span>}</div> },
    { key: 'qty', header: 'الكمية (لتر)', smLabel: 'المسلّم / المطلوب', render: o => (
      <div className="ord-qty">
        <div className="num"><b>{fmt(o.totals.delivered)}</b> <span className="sub">/ {fmt(o.qtyRequested)}</span></div>
        <Progress total={Math.max(o.qtyRequested, o.totals.loaded, o.totals.delivered)} label={`المسلّم ${fmt(o.totals.delivered)} من ${fmt(o.qtyRequested)}`}
          parts={[{ value: o.totals.delivered, color: 'var(--ok)', label: 'المسلّم' }, { value: Math.max(0, o.totals.loaded - o.totals.delivered), color: 'var(--info)', label: 'محمّل في الطريق' }]} />
        <div className="sub">المتبقي <span className="num">{fmt(o.totals.remaining)}</span></div>
      </div>) },
    { key: 'trips', header: 'الرحلات', num: true, render: o => o.totals.trips },
    { key: 'due', header: 'موعد التسليم', render: o => <span className="num">{dateOnly(o.requestedTo)}{o.totals.late && <div><span className="chip tone-crit">متأخر</span></div>}</span> },
    ...(money ? [{ key: 'money', header: 'الأجرة / السعر', num: true, sm: 'hide' as const, render: (o: OrderRow) => <>{sar(o.money?.transportRatePerLiter)}{o.money?.fuelPricePerLiter != null && <div className="sub">وقود {sar(o.money.fuelPricePerLiter)}</div>}</> }] : []),
    { key: 'st', header: 'الحالة', render: o => <StatusChip kind="order" value={o.status} label={o.statusLabel} /> },
  ]
  const activeFilters = Object.entries(filters).filter(([, v]) => v).length

  return (
    <>
      <PageHeader title="طلبات العملاء" icon={ClipboardList} subtitle="كل طلب هو مركز عملياته: الشاحنات والكميات والمستندات والمطابقة."
        actions={can(me, 'Ops', 'Edit') && <Button variant={creating ? 'secondary' : 'primary'} icon={creating ? X : Plus} onClick={() => setCreating(!creating)}>{creating ? 'إغلاق النموذج' : 'طلب عميل جديد'}</Button>} />
      {creating && <Card title="طلب عميل جديد" icon={Plus} className="ord-new"><OrderForm prefill={prefill} onDone={(id) => { setCreating(false); nav(`/orders/${id}`) }} /></Card>}
      <form className="ord-filter" onSubmit={search} role="search">
        <label className="ord-q"><span className="sr">بحث: رقم الطلب، العميل، رقم أمر الشراء</span><SearchInput name="q" maxLength={60} defaultValue={params.get('q') ?? ''} placeholder="ابحث برقم الطلب أو العميل أو أمر الشراء" /></label>
        <Field label="الحالة"><select name="status"><option value="">الكل</option>{orderStatuses.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="النوع"><select name="type"><option value="">الكل</option>{Object.entries(typeLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="الأولوية"><select name="priority"><option value="">الكل</option>{Object.entries(priorityLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="من تاريخ"><input name="from" type="date" /></Field>
        <Field label="إلى تاريخ"><input name="to" type="date" /></Field>
        <div className="ord-go"><label className="fl inline ord-late"><input type="checkbox" name="late" /> المتأخرة فقط</label>
          <Button type="submit" variant="primary" icon={Search}>بحث</Button></div>
      </form>
      <Card flush title="الطلبات" icon={ListFilter} actions={<span className="sub">{activeFilters > 0 ? `مصفّاة (${activeFilters}) · ` : ''}<b className="num">{list.data?.total ?? 0}</b> طلب</span>}>
        <DataTable columns={cols} rows={list.data?.items} rowKey={o => o.id} loading={list.isLoading} error={list.error}
          onRowClick={o => nav(`/orders/${o.id}`)} rowClass={o => o.totals.late ? 'flag' : undefined} empty="لا توجد طلبات مطابقة." />
        {pages > 1 && <div className="pager">{Array.from({ length: pages }, (_, i) => i + 1).map(p => <button key={p} className={p === page ? 'on' : ''} onClick={() => setPage(p)}>{p}</button>)}</div>}
      </Card>
    </>
  )
}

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
