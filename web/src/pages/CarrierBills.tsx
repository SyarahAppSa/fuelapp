// «فواتير الناقلين والموردين»: a carrier's bill built from its trips not billed yet (each line starts from the agreed / tariff estimate and is
// corrected to the carrier's invoice), or a direct supplier bill with free lines. A supplier invoice number is entered once per party.
// Approved (Approve: Edit) then paid in one or several payments (Costs: Edit).
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlarmClock, BadgeCheck, Banknote, CircleCheck, FileStack, Hourglass, Plus, Receipt, Trash2, Truck } from 'lucide-react'
import { api, can, post } from '../api'
import { useMe } from '../App'
import { useAction, useVehicles } from '../ui'
import { useCompanySettings } from '../company'
import { Badge, Button, CellText, compact, DataTable, Drawer, Field, InsightBand, InsightCard, ListCard, PageHeader, RankBars, SearchInput, StatusTabs, Toolbar, type Column,
  DocExport, ExportButton, xcols, selectColumn, useSelection, filterText, type XWhere } from '../ds'
import { matches } from './adminKit'
import { PayModal, PaidBar, addDays, sr, today, useCarriers } from '../sales'

interface Line { id: string; lineNo: number; tripId?: string; tripNo?: string; vehicleId?: string; description: string; amount: number }
interface Bill {
  id: string; no: string; carrierId?: string; partyName: string; supplierInvoiceNo: string; date: string; dueDate?: string; status: 'Draft' | 'Approved'; statusLabel: string
  vatRate: number; subtotal: number; vat: number; total: number; paid: number; remaining: number; note?: string; createdAt: string; approvedAt?: string; lines: Line[]
}
interface Payment { id: string; amount: number; date: string; method?: string; ref?: string; note?: string; createdAt: string }
interface Unbilled { id: string; no: string; stageId?: string | null; stageSeq?: number | null; from?: string | null; to?: string | null; status: string; plate?: string; customer?: string; qty: number; estimate?: number; source?: string; vehicleId?: string }
/** a whole trip, or one stage of a trip carried by several carriers (billed per stage) */
const ukey = (t: Unbilled) => t.stageId ?? t.id

const overdue = (b: Bill) => b.status === 'Approved' && b.remaining > 0 && !!b.dueDate && b.dueDate < today()

export default function CarrierBills() {
  const { data: me } = useMe()
  const [st, setSt] = useState('')
  const [q, setQ] = useState('')
  const [params] = useSearchParams()
  const [open, setOpen] = useState<string | 'new' | null>(params.get('open'))
  const list = useQuery({ queryKey: ['carrier-bills'], queryFn: () => api<Bill[]>('/api/carrier-bills') })
  const rows = list.data ?? []
  const match = (b: Bill, s = st) => !s || (s === 'unpaid' ? b.status === 'Approved' && b.remaining > 0 : s === 'overdue' ? overdue(b) : b.status === s)
  const shown = rows.filter(b => match(b) && matches(q, b.no, b.partyName, b.supplierInvoiceNo))
  const cnt = (s: string) => rows.filter(b => match(b, s)).length
  const sum = (f: (b: Bill) => number, s = '') => rows.filter(b => match(b, s)).reduce((a, b) => a + f(b), 0)
  const byParty = Object.values(rows.filter(b => b.remaining > 0).reduce<Record<string, { key: string; label: string; value: number }>>((m, b) => {
    m[b.partyName] ??= { key: b.partyName, label: b.partyName, value: 0 }; m[b.partyName].value += b.remaining; return m }, {}))

  const sel = useSelection()
  useEffect(() => { sel.clear() }, [st, q])   // eslint-disable-line react-hooks/exhaustive-deps
  const cols: Column<Bill>[] = [
    selectColumn(sel, list.data ? shown : undefined, b => b.id, 'تحديد الفاتورة'),
    { key: 'no', header: 'الفاتورة', sm: 'lead', render: b => <CellText main={b.no} sub={`رقم المورد ${b.supplierInvoiceNo}`} mainNum subNum strong />,
      x: [{ path: 'no' }, { path: 'supplierInvoiceNo', label: 'رقم فاتورة المورد' }] },
    { key: 'p', header: 'الناقل / المورد', render: b => <CellText main={b.partyName} sub={b.carrierId ? `${b.lines.length} بند · ناقل` : `${b.lines.length} بند · مورد مباشر`} />,
      x: [{ path: 'partyName' }, { path: 'lines', label: 'عدد البنود', type: 'count' }] },
    { key: 'd', header: 'التاريخ / الاستحقاق', render: b => <CellText main={b.date} sub={b.dueDate ? <span className={overdue(b) ? 'sl-neg' : undefined}>يستحق {b.dueDate}</span> : undefined} mainNum subNum />,
      x: [{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'dueDate', label: 'الاستحقاق', type: 'date' }] },
    { key: 't', header: 'الإجمالي', num: true, render: b => <CellText main={sr(b.total)} sub={`ضريبة ${sr(b.vat)}`} mainNum subNum />,
      x: [{ path: 'subtotal', label: 'قبل الضريبة', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }, { path: 'total', label: 'الإجمالي', type: 'money', sum: true }] },
    { key: 'pa', header: 'المسدد', num: true, sm: 'hide', render: b => b.status === 'Approved' ? <PaidBar total={b.total} paid={b.paid} /> : <span className="sub">—</span>,
      x: [{ path: 'paid', label: 'المسدد', type: 'money', sum: true }, { path: 'remaining', label: 'المتبقي', type: 'money', sum: true }] },
    { key: 's', header: 'الحالة', sm: 'full', render: b => <span className="row" style={{ gap: 6 }}><Badge tone={b.status === 'Draft' ? 'warn' : b.remaining === 0 ? 'ok' : 'info'} dot data-status={b.status}>
      {b.status === 'Draft' ? 'مسودة' : b.remaining === 0 ? 'مسددة' : 'معتمدة'}</Badge>{overdue(b) && <span className="chip tone-crit">متأخرة</span>}</span>,
      x: { path: 'statusLabel' } },
  ]
  const TAB: Record<string, string> = { Draft: 'مسودة', Approved: 'معتمدة', unpaid: 'غير مسددة', overdue: 'متأخرة' }
  const where: XWhere = {
    eq: st ? { status: [st === 'unpaid' || st === 'overdue' ? 'Approved' : st] } : undefined,
    cmp: st === 'unpaid' ? [{ path: 'remaining', op: 'gt', value: '0' }] : st === 'overdue' ? [{ path: 'remaining', op: 'gt', value: '0' }, { path: 'dueDate', op: 'lt', value: today() }] : undefined,
    q: q || undefined, qPaths: ['no', 'partyName', 'supplierInvoiceNo'],
  }
  return (
    <>
      <PageHeader title="فواتير الناقلين والموردين" icon={Receipt} subtitle="فاتورة الناقل من رحلاته غير المفوترة، أو فاتورة مورد مباشرة؛ تُعتمد ثم تُسدد كاملة أو على دفعات."
        actions={can(me, 'Costs', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setOpen('new')}>فاتورة جديدة</Button>} />
      <InsightBand id="carrier-bills" loading={list.isLoading} error={list.error} scope="آخر 500 فاتورة" kpis={[
        { key: 'dr', label: 'بانتظار الاعتماد', icon: Hourglass, value: cnt('Draft'), tone: 'warn', sub: <><b className="num">{sr(sum(b => b.total, 'Draft'))}</b> ر.س</>, active: st === 'Draft', onClick: () => setSt(st === 'Draft' ? '' : 'Draft') },
        { key: 'un', label: 'المستحق للناقلين', icon: Banknote, value: compact(sum(b => b.remaining, 'unpaid')), unit: 'ر.س', sub: <><b className="num">{cnt('unpaid')}</b> فاتورة معتمدة</>, active: st === 'unpaid', onClick: () => setSt(st === 'unpaid' ? '' : 'unpaid') },
        { key: 'od', label: 'متأخرة السداد', icon: AlarmClock, value: cnt('overdue'), tone: 'crit', sub: <><b className="num">{sr(sum(b => b.remaining, 'overdue'))}</b> ر.س</>, active: st === 'overdue', onClick: () => setSt(st === 'overdue' ? '' : 'overdue') },
        { key: 'pa', label: 'المسدد', icon: CircleCheck, value: compact(sum(b => b.paid)), unit: 'ر.س', tone: 'ok', sub: 'كل الدفعات المسجلة' },
      ]} cards={byParty.length > 0 && <InsightCard title="المتبقي حسب الناقل / المورد" meta="ر.س"><RankBars points={byParty} unit="ر.س" sel={byParty.find(p => p.label === q)?.key}
        onPick={k => setQ(q === k ? '' : k)} empty="—" /></InsightCard>} />
      <ListCard tabs={<StatusTabs label="حالة الفاتورة" value={st} onChange={setSt} items={[{ key: '', label: 'الكل', count: rows.length }, { key: 'Draft', label: 'مسودة', count: cnt('Draft'), tone: 'warn' },
        { key: 'Approved', label: 'معتمدة', count: cnt('Approved') }, { key: 'unpaid', label: 'غير مسددة', count: cnt('unpaid') }, { key: 'overdue', label: 'متأخرة', count: cnt('overdue'), tone: 'crit' }]} />}
        toolbar={<Toolbar end={<><ExportButton title="فواتير الناقلين والموردين" path="/api/carrier-bills" columns={xcols(cols, [{ path: 'note', label: 'ملاحظة' }])} where={where}
            selected={sel.ids} onClearSelection={sel.clear} filters={filterText([['الحالة', TAB[st]], ['بحث', q]])} />
          <span className="sub"><b className="num">{shown.length}</b> فاتورة</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم الفاتورة أو الناقل أو رقم المورد" aria-label="بحث في الفواتير" maxLength={60} />
        </Toolbar>}>
        <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={b => b.id} loading={list.isLoading} error={list.error} onRowClick={b => setOpen(b.id)}
          rowAttrs={b => ({ 'data-id': b.id })} rowClass={b => overdue(b) ? 'flag' : b.status === 'Draft' ? 'warnrow' : undefined} empty={rows.length ? 'لا فواتير مطابقة.' : 'لا فواتير بعد.'} />
      </ListCard>
      <Drawer open={!!open} onClose={() => setOpen(null)} width={760} title={open === 'new' ? 'فاتورة ناقل / مورد جديدة' : rows.find(b => b.id === open)?.no ?? 'الفاتورة'}>
        {open === 'new' ? <NewBill onDone={id => setOpen(id)} /> : open && <BillView id={open} />}
      </Drawer>
    </>
  )
}

function NewBill({ onDone }: { onDone: (id: string) => void }) {
  const act = useAction()
  const carriers = useCarriers()
  const vehicles = useVehicles()
  const settings = useCompanySettings()
  const [kind, setKind] = useState<'carrier' | 'supplier'>('carrier')
  const [carrierId, setCarrierId] = useState('')
  const [date, setDate] = useState(today())
  const [vat, setVat] = useState('')
  const [picked, setPicked] = useState<Record<string, string>>({})   // trip id (or stage id) → amount
  const [free, setFree] = useState<{ description: string; amount: string; vehicleId: string }[]>([{ description: '', amount: '', vehicleId: '' }])
  const unbilled = useQuery({ queryKey: ['carrier-bills', 'unbilled', carrierId], enabled: kind === 'carrier' && !!carrierId,
    queryFn: () => api<Unbilled[]>(`/api/carrier-bills/unbilled?carrierId=${carrierId}`) })
  const carrier = carriers.data?.find(c => c.id === carrierId)
  const vatRate = vat !== '' ? Number(vat) / 100 : settings.data?.settings.vatRate ?? 0.15
  const lines = kind === 'carrier'
    ? Object.entries(picked).map(([k, amount]) => { const u = unbilled.data?.find(x => ukey(x) === k); return { tripId: u?.id ?? k, stageId: u?.stageId ?? undefined, amount: Number(amount) || 0 } })
    : free.filter(l => l.description.trim() || Number(l.amount)).map(l => ({ description: l.description.trim() || undefined, amount: Number(l.amount) || 0, vehicleId: l.vehicleId || undefined }))
  const subtotal = lines.reduce((s, l) => s + l.amount, 0)
  const totals = useMemo(() => ({ vat: Math.round(subtotal * vatRate * 100) / 100 }), [subtotal, vatRate])
  const ok = lines.length > 0 && lines.every(l => l.amount > 0)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const g = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const body = { carrierId: kind === 'carrier' ? carrierId : undefined, partyName: kind === 'supplier' ? g('partyName') : undefined, supplierInvoiceNo: g('supplierInvoiceNo'),
      date, dueDate: g('dueDate'), vatRate: vat !== '' ? Number(vat) / 100 : undefined, lines, note: g('note') }
    act.run(async () => { const b = await post<Bill>('/api/carrier-bills', body); onDone(b.id) }, 'سُجّلت الفاتورة كمسودة.')
  }
  return (
    <form className="adm-form" onSubmit={submit} data-bill-form>
      {act.banner}
      <div className="seg" role="radiogroup" aria-label="نوع الفاتورة" style={{ display: 'flex' }}>
        {([['carrier', 'فاتورة ناقل (من رحلاته)'], ['supplier', 'فاتورة مورد مباشرة']] as const).map(([k, l]) =>
          <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} style={{ flex: 1 }} onClick={() => setKind(k)}>{l}</button>)}
      </div>
      {kind === 'carrier'
        ? <Field label="الناقل" required><select required value={carrierId} onChange={e => { setCarrierId(e.target.value); setPicked({}) }}><option value="">اختر</option>
            {carriers.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        : <Field label="اسم المورد" required><input name="partyName" required maxLength={150} placeholder="مثال: محطة الوقود، ورشة…" /></Field>}
      <div className="adm-grid two">
        <Field label="رقم فاتورة المورد" required hint="لا تُسجَّل الفاتورة نفسها مرتين."><input name="supplierInvoiceNo" required maxLength={60} dir="ltr" /></Field>
        <Field label="تاريخ الفاتورة" required><input type="date" required value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="تاريخ الاستحقاق" hint={`فارغ = بعد ${carrier?.paymentDays ?? 30} يومًا (${addDays(date, carrier?.paymentDays ?? 30)})`}><input name="dueDate" type="date" min={date} /></Field>
        <Field label="نسبة الضريبة %" hint={`فارغ = نسبة الشركة (${Math.round((settings.data?.settings.vatRate ?? 0.15) * 100)}%)`}><input type="number" min={0} max={100} step="0.01" value={vat} onChange={e => setVat(e.target.value)} /></Field>
      </div>

      {kind === 'carrier' ? <>
        <h3 className="sl-sec"><Truck size={16} aria-hidden />رحلات الناقل غير المفوترة</h3>
        {!carrierId ? <div className="sl-empty-line">اختر الناقل لعرض رحلاته.</div>
          : unbilled.isLoading ? <div className="sl-empty-line">جارٍ التحميل…</div>
          : !unbilled.data?.length ? <div className="sl-empty-line">لا رحلات غير مفوترة لهذا الناقل.</div>
          : <>
            <div className="row" style={{ gap: 8 }}><Button size="sm" variant="quiet" onClick={() => setPicked(Object.fromEntries(unbilled.data!.map(t => [ukey(t), t.estimate != null ? String(t.estimate) : ''])))}>تحديد الكل</Button>
              <Button size="sm" variant="quiet" onClick={() => setPicked({})}>إلغاء التحديد</Button></div>
            <div className="sl-lines" data-unbilled>{unbilled.data.map(t => { const k = ukey(t), on = k in picked
              return <div key={k} className={`sl-line${on ? '' : ' off'}`} data-stage={t.stageSeq ?? undefined}>
                <input type="checkbox" checked={on} aria-label={`تضمين الرحلة ${t.no}${t.stageSeq ? ` المرحلة ${t.stageSeq}` : ''}`} onChange={() => { const n = { ...picked }; if (on) delete n[k]; else n[k] = t.estimate != null ? String(t.estimate) : ''; setPicked(n) }} />
                <span className="sl-lane"><b><span className="num">{t.no}</span>{t.stageSeq ? <> · المرحلة <span className="num">{t.stageSeq}</span></> : null} · {t.customer ?? ''}</b>
                  <span>{t.stageSeq ? <>{t.from} ← {t.to} · </> : null}<span className="num">{t.plate}</span> · {t.status} · تقدير {t.estimate != null ? sr(t.estimate) : '—'}{t.source ? ` (${t.source === 'quote' ? 'سعر العرض' : t.source === 'trip' ? 'سعر الرحلة' : t.source === 'manual' ? 'تكلفة المرحلة' : 'تعرفة الناقل'})` : ''}</span></span>
                <input type="number" step="0.01" min={0.01} disabled={!on} value={picked[k] ?? ''} aria-label={`مبلغ الرحلة ${t.no}`} placeholder="المبلغ" onChange={e => setPicked({ ...picked, [k]: e.target.value })} />
              </div> })}</div>
          </>}
      </> : <>
        <h3 className="sl-sec"><FileStack size={16} aria-hidden />بنود الفاتورة</h3>
        <div className="sl-lines">{free.map((l, i) => <div key={i} className="sl-line free">
          <div className="adm-form" style={{ gap: 6 }}>
            <input value={l.description} maxLength={300} placeholder="الوصف" aria-label={`وصف البند ${i + 1}`} onChange={e => setFree(free.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} />
            <select value={l.vehicleId} aria-label={`شاحنة البند ${i + 1}`} onChange={e => setFree(free.map((x, j) => j === i ? { ...x, vehicleId: e.target.value } : x))}><option value="">بلا شاحنة</option>
              {vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select>
          </div>
          <input type="number" step="0.01" min={0.01} value={l.amount} placeholder="المبلغ" aria-label={`مبلغ البند ${i + 1}`} onChange={e => setFree(free.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} />
          <Button size="sm" variant="quiet" iconOnly icon={Trash2} aria-label="حذف البند" disabled={free.length === 1} onClick={() => setFree(free.filter((_, j) => j !== i))} />
        </div>)}</div>
        <div><Button size="sm" icon={Plus} onClick={() => setFree([...free, { description: '', amount: '', vehicleId: '' }])}>بند آخر</Button></div>
      </>}

      <div className="sl-totals" data-bill-totals><div><span>المجموع قبل الضريبة</span><b className="num">{sr(subtotal)}</b></div>
        <div><span>الضريبة ({Math.round(vatRate * 10000) / 100}%)</span><b className="num">{sr(totals.vat)}</b></div><div className="t"><span>الإجمالي</span><b className="num">{sr(subtotal + totals.vat)}</b></div></div>
      <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
      <div><Button type="submit" variant="primary" icon={Receipt} loading={act.busy} disabled={!ok || (kind === 'carrier' && !carrierId)}>تسجيل الفاتورة</Button></div>
    </form>
  )
}

const BILL_FIELDS = [
  { path: 'bill.no', label: 'رقم الفاتورة' }, { path: 'bill.statusLabel', label: 'الحالة' }, { path: 'bill.partyName', label: 'الناقل / المورد' },
  { path: 'bill.supplierInvoiceNo', label: 'رقم فاتورة المورد' }, { path: 'bill.date', label: 'التاريخ', type: 'date' as const }, { path: 'bill.dueDate', label: 'الاستحقاق', type: 'date' as const },
  { path: 'bill.subtotal', label: 'قبل الضريبة', type: 'money' as const }, { path: 'bill.vat', label: 'الضريبة', type: 'money' as const }, { path: 'bill.total', label: 'الإجمالي', type: 'money' as const },
  { path: 'bill.paid', label: 'المسدد', type: 'money' as const }, { path: 'bill.remaining', label: 'المتبقي', type: 'money' as const }, { path: 'bill.note', label: 'ملاحظة' },
]
const BILL_SHEETS = [
  { name: 'البنود', rows: 'bill.lines', columns: [{ path: 'lineNo', label: '#', type: 'int' as const }, { path: 'description', label: 'الوصف' }, { path: 'tripNo', label: 'الرحلة' }, { path: 'amount', label: 'المبلغ', type: 'money' as const, sum: true }] },
  { name: 'الدفعات', rows: 'payments', columns: [{ path: 'date', label: 'التاريخ', type: 'date' as const }, { path: 'amount', label: 'المبلغ', type: 'money' as const, sum: true }, { path: 'method', label: 'الطريقة' }, { path: 'ref', label: 'المرجع' }, { path: 'note', label: 'ملاحظة' }] },
]

function BillView({ id }: { id: string }) {
  const { data: me } = useMe()
  const act = useAction()
  const [paying, setPaying] = useState(false)
  const q = useQuery({ queryKey: ['carrier-bills', id], queryFn: () => api<{ bill: Bill; payments: Payment[] }>(`/api/carrier-bills/${id}`) })
  const vehicles = useVehicles()
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  if (!q.data) return <div className="sl-empty-line">جارٍ التحميل…</div>
  const b = q.data.bill
  return (
    <div className="adm-form" data-bill={b.no}>
      {act.banner}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Badge tone={b.status === 'Draft' ? 'warn' : b.remaining === 0 ? 'ok' : 'info'} dot data-status={b.status}>{b.status === 'Draft' ? 'مسودة' : b.remaining === 0 ? 'مسددة' : 'معتمدة'}</Badge>
        {overdue(b) && <span className="chip tone-crit">متأخرة السداد</span>}
        <span style={{ flex: 1 }} />
        {b.status === 'Draft' && can(me, 'Approve', 'Edit') && <Button variant="primary" icon={BadgeCheck} loading={act.busy} onClick={() => act.run(() => post(`/api/carrier-bills/${b.id}/approve`), 'اعتُمدت الفاتورة.')}>اعتماد الفاتورة</Button>}
        {b.status === 'Approved' && b.remaining > 0 && can(me, 'Costs', 'Edit') && <Button variant="primary" icon={Banknote} onClick={() => setPaying(true)}>تسجيل سداد</Button>}
        <DocExport compact title="فاتورة ناقل" no={b.no} path={`/api/carrier-bills/${b.id}`} data={q.data} date={b.date} fields={BILL_FIELDS} sheets={BILL_SHEETS} pdf={`/api/carrier-bills/${b.id}/pdf`} />
      </div>
      <dl className="sl-dl">
        <div><dt>الناقل / المورد</dt><dd>{b.partyName}</dd></div><div><dt>رقم فاتورة المورد</dt><dd className="num">{b.supplierInvoiceNo}</dd></div>
        <div><dt>التاريخ</dt><dd className="num">{b.date}</dd></div><div><dt>الاستحقاق</dt><dd className="num">{b.dueDate ?? '—'}</dd></div>
        <div><dt>الإجمالي</dt><dd className="num">{sr(b.total)}</dd></div><div><dt>المسدد / المتبقي</dt><dd className="num">{sr(b.paid)} / {sr(b.remaining)}</dd></div>
      </dl>
      {b.note && <p className="sl-note">{b.note}</p>}
      <h3 className="sl-sec">البنود</h3>
      <DataTable rows={b.lines} rowKey={l => l.id} columns={[
        { key: 'n', header: '#', render: l => <span className="num">{l.lineNo}</span> },
        { key: 'd', header: 'الوصف', sm: 'lead', wrap: true, render: l => <span className="sl-lane"><b style={{ whiteSpace: 'normal' }}>{l.description}</b>
          {l.tripId ? <Link to={`/trips/${l.tripId}`} className="num">{l.tripNo}</Link> : l.vehicleId && <span className="num">{vehicles.data?.find(v => v.id === l.vehicleId)?.plate}</span>}</span> },
        { key: 'a', header: 'المبلغ', num: true, render: l => <b className="num">{sr(l.amount)}</b> },
      ]} footer={<><tr><td colSpan={2}>المجموع قبل الضريبة</td><td className="num">{sr(b.subtotal)}</td></tr><tr><td colSpan={2}>الضريبة ({Math.round(b.vatRate * 10000) / 100}%)</td><td className="num">{sr(b.vat)}</td></tr>
        <tr><td colSpan={2}><b>الإجمالي</b></td><td className="num"><b>{sr(b.total)}</b></td></tr></>} />
      <h3 className="sl-sec">الدفعات</h3>
      <DataTable rows={q.data.payments} rowKey={p => p.id} empty="لا دفعات بعد." columns={[
        { key: 'd', header: 'التاريخ', sm: 'lead', render: p => <span className="num">{p.date}</span> },
        { key: 'a', header: 'المبلغ', num: true, render: p => <b className="num">{sr(p.amount)}</b> },
        { key: 'm', header: 'الطريقة', render: p => p.method ?? '—' },
        { key: 'r', header: 'المرجع', render: p => <span className="num">{p.ref ?? '—'}</span> },
        { key: 'n', header: 'ملاحظة', wrap: true, render: p => p.note ?? '' },
      ]} />
      <PayModal open={paying} title={`سداد ${b.no} — ${b.partyName}`} remaining={b.remaining} busy={act.busy} onClose={() => setPaying(false)}
        onPay={body => act.run(async () => { await post(`/api/carrier-bills/${b.id}/pay`, body); setPaying(false) }, 'سُجّل السداد.')} />
    </div>
  )
}
