// «ردود السائقين»: what each company driver earns per trip, from the allowance tariff of the trip's lane («احتساب الردود» for a period) or by hand,
// then approved (Approve: Edit) and paid in one or several payments (Costs: Edit). Trips without a matching tariff are listed so it can be added.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, Ban, Banknote, Calculator, CircleCheck, Coins, Filter, Hourglass, Plus, Tags, Wallet } from 'lucide-react'
import { api, can, post } from '../api'
import { useMe } from '../App'
import { DriverLink, TripLink, useAction } from '../ui'
import { Badge, Button, Card, CellText, compact, DataTable, Drawer, FactList, Skeleton, fullDate, DateRange, Field, InsightBand, InsightCard, ListCard, Modal, PageHeader, RankBars, SearchInput, StatusTabs, Tabs, Toolbar, type Column,
  DocExport, ExportButton, xcols, filterText, type XWhere } from '../ds'
import { ReasonModal, matches } from './adminKit'
import { PayModal, PaidBar, monthStart, sr, today } from '../sales'

interface Allowance { id: string; tripId: string; tripNo: string; driverId: string; driverName: string; amount: number; source: string; status: 'Pending' | 'Approved' | 'Rejected'; statusLabel: string; paid: number; remaining: number; note?: string; createdAt: string; decidedAt?: string }
interface DriverTotal { driverId: string; driverName: string; trips: number; pending: number; approved: number; paid: number; remaining: number }
interface Data { rows: Allowance[]; drivers: DriverTotal[]; totals: { pending: number; approved: number; paid: number; remaining: number } }
interface GenResult { created: number; amount: number; rows: Allowance[]; missing: { id: string; no: string; customer?: string; station?: string }[] }
const TONE = { Pending: 'warn', Approved: 'ok', Rejected: 'muted' } as const
const SOURCE = { manual: 'يدوي', tariff: 'من التعرفة' }
/** «كشف ردود السائق»: one driver's allowances (the list filtered by the driver), with totals and every trip. */
const STATEMENT_FIELDS = [
  { path: 'drivers.0.driverName', label: 'السائق' }, { path: 'drivers.0.trips', label: 'الرحلات', type: 'int' as const },
  { path: 'drivers.0.pending', label: 'بانتظار الاعتماد (ر.س)', type: 'money' as const }, { path: 'drivers.0.approved', label: 'المستحق المعتمد (ر.س)', type: 'money' as const },
  { path: 'drivers.0.paid', label: 'المسدد (ر.س)', type: 'money' as const }, { path: 'drivers.0.remaining', label: 'المتبقي (ر.س)', type: 'money' as const },
]
const STATEMENT_SHEETS = [{ name: 'الردود', rows: 'rows', columns: [{ path: 'tripNo', label: 'الرحلة' }, { path: 'createdAt', label: 'التاريخ', type: 'date' as const },
  { path: 'source', label: 'المصدر', map: SOURCE }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money' as const, sum: true }, { path: 'paid', label: 'المسدد (ر.س)', type: 'money' as const, sum: true },
  { path: 'remaining', label: 'المتبقي (ر.س)', type: 'money' as const, sum: true }, { path: 'statusLabel', label: 'الحالة' }, { path: 'note', label: 'ملاحظة' }] }]

export default function Allowances() {
  const { data: me } = useMe()
  const act = useAction()
  const [view, setView] = useState<'rows' | 'drivers'>('rows')
  const [st, setSt] = useState('')
  const [driver, setDriver] = useState('')
  const [q, setQ] = useState('')
  const [gen, setGen] = useState(false)
  const [paying, setPaying] = useState<Allowance | null>(null)
  const [rejecting, setRejecting] = useState<Allowance | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)   // «رد السائق» drawer
  const list = useQuery({ queryKey: ['allowances'], queryFn: () => api<Data>('/api/allowances') })
  const d = list.data
  const rows = d?.rows ?? []
  const approve = can(me, 'Approve', 'Edit'), pay = can(me, 'Costs', 'Edit')
  const match = (a: Allowance, s = st) => (!s || (s === 'unpaid' ? a.status === 'Approved' && a.remaining > 0 : a.status === s)) && (!driver || a.driverId === driver)
  const shown = rows.filter(a => match(a) && matches(q, a.tripNo, a.driverName, a.note))
  const cnt = (s: string) => rows.filter(a => match(a, s)).length
  const driverName = d?.drivers.find(x => x.driverId === driver)?.driverName

  const cols: Column<Allowance>[] = [
    { key: 't', header: 'الرحلة', sm: 'lead', render: a => <CellText main={<Link to={`/trips/${a.tripId}`} className="num" onClick={e => e.stopPropagation()}>{a.tripNo}</Link>} sub={a.source === 'manual' ? 'يدوي' : 'من التعرفة'} />,
      x: [{ path: 'tripNo' }, { path: 'source', label: 'المصدر', map: SOURCE }, { path: 'createdAt', label: 'تاريخ الاحتساب', type: 'date' }] },
    { key: 'd', header: 'السائق', render: a => <span className="row" style={{ gap: 4 }}><DriverLink id={a.driverId} name={a.driverName} />
      <Button size="sm" variant="quiet" iconOnly icon={Filter} aria-label={`تصفية بالسائق ${a.driverName}`} title="تصفية بهذا السائق" onClick={e => { e.stopPropagation(); setDriver(driver === a.driverId ? '' : a.driverId) }} /></span>, x: { path: 'driverName' } },
    { key: 'a', header: 'المبلغ', num: true, render: a => <b className="num">{sr(a.amount)}</b>, x: { path: 'amount', label: 'المبلغ (ر.س)', type: 'money', sum: true } },
    { key: 'p', header: 'المسدد / المبلغ', num: true, sm: 'hide', render: a => a.status === 'Approved' ? <PaidBar total={a.amount} paid={a.paid} /> : <span className="sub">—</span>,
      x: [{ path: 'paid', label: 'المسدد (ر.س)', type: 'money', sum: true }, { path: 'remaining', label: 'المتبقي (ر.س)', type: 'money', sum: true }] },
    { key: 's', header: 'الحالة', render: a => <span className="ds-stcell"><Badge tone={TONE[a.status]} dot data-status={a.status}>{a.status === 'Approved' && a.remaining === 0 ? 'مسدد' : a.statusLabel}</Badge>{a.note && <span className="ds-reason t-muted" title={a.note}>{a.note}</span>}</span>,
      x: [{ path: 'statusLabel' }, { path: 'note', label: 'ملاحظة' }, { path: 'decidedAt', label: 'وقت القرار', type: 'datetime' }] },
    { key: 'x', header: <span className="sr">إجراءات</span>, smLabel: 'إجراءات', sm: 'full', render: a => <span className="sl-actions" onClick={e => e.stopPropagation()}>
      {a.status === 'Pending' && approve && <><Button size="sm" variant="primary" icon={BadgeCheck} loading={act.busy} onClick={() => act.run(() => post(`/api/allowances/${a.id}/approve`, {}), `اعتُمد رد ${a.tripNo}.`)}>اعتماد</Button>
        <Button size="sm" variant="quiet" icon={Ban} onClick={() => setRejecting(a)}>رفض</Button></>}
      {a.status === 'Approved' && a.remaining > 0 && pay && <Button size="sm" icon={Banknote} onClick={() => setPaying(a)}>سداد</Button>}
    </span> },
  ]
  const dcols: Column<DriverTotal>[] = [
    { key: 'n', header: 'السائق', sm: 'lead', render: x => <b><DriverLink id={x.driverId} name={x.driverName} /></b>, x: { path: 'driverName' } },
    { key: 't', header: 'الرحلات', num: true, render: x => x.trips, x: { path: 'trips', type: 'int', sum: true } },
    { key: 'pe', header: 'بانتظار الاعتماد', num: true, render: x => <span className="num">{sr(x.pending)}</span>, x: { path: 'pending', type: 'money', sum: true } },
    { key: 'ap', header: 'المستحق (معتمد)', num: true, render: x => <span className="num">{sr(x.approved)}</span>, x: { path: 'approved', type: 'money', sum: true } },
    { key: 'pa', header: 'المسدد', num: true, render: x => <span className="num">{sr(x.paid)}</span>, x: { path: 'paid', type: 'money', sum: true } },
    { key: 'r', header: 'المتبقي', num: true, render: x => <b className={`num${x.remaining > 0 ? ' sl-neg' : ''}`}>{sr(x.remaining)}</b>, x: { path: 'remaining', type: 'money', sum: true } },
  ]
  const TAB: Record<string, string> = { Pending: 'بانتظار الاعتماد', Approved: 'معتمد', unpaid: 'غير مسدد', Rejected: 'مرفوض' }
  const where: XWhere = {
    eq: { ...(st ? { status: [st === 'unpaid' ? 'Approved' : st] } : {}), ...(driver ? { driverId: [driver] } : {}) },
    cmp: st === 'unpaid' ? [{ path: 'remaining', op: 'gt', value: '0' }] : undefined, q: q || undefined, qPaths: ['tripNo', 'driverName', 'note'],
  }
  return (
    <>
      <PageHeader title="ردود السائقين" icon={Wallet} subtitle="مستحق كل سائق عن رحلاته: يُحتسب من تعرفة «رد السائق» لمسار الرحلة، يُعتمد، ثم يُسدد دفعة واحدة أو على دفعات."
        actions={<>{pay && <Button variant="primary" icon={Calculator} onClick={() => setGen(true)}>احتساب الردود لفترة</Button>}
          <Button variant="quiet" icon={Tags} to="/contracts?tab=tariffs">تعرفة الردود</Button></>} />
      {act.banner}
      <InsightBand id="allowances" loading={list.isLoading} error={list.error} scope="كل الردود المسجلة" kpis={[
        { key: 'pe', label: 'بانتظار الاعتماد', icon: Hourglass, value: d ? compact(d.totals.pending) : undefined, unit: 'ر.س', tone: 'warn', sub: <><b className="num">{cnt('Pending')}</b> رد</>, active: st === 'Pending', onClick: () => setSt(st === 'Pending' ? '' : 'Pending') },
        { key: 'ap', label: 'المستحق المعتمد', icon: CircleCheck, value: d ? compact(d.totals.approved) : undefined, unit: 'ر.س', sub: <><b className="num">{cnt('Approved')}</b> رد</> },
        { key: 'pa', label: 'المسدد', icon: Coins, value: d ? compact(d.totals.paid) : undefined, unit: 'ر.س', tone: 'ok', sub: 'دفعات مسجلة' },
        { key: 're', label: 'المتبقي للسائقين', icon: Banknote, value: d ? compact(d.totals.remaining) : undefined, unit: 'ر.س', tone: 'crit', sub: <><b className="num">{cnt('unpaid')}</b> رد غير مسدد</>, active: st === 'unpaid', onClick: () => setSt(st === 'unpaid' ? '' : 'unpaid') },
      ]} cards={d && d.drivers.length > 0 && <>
        <InsightCard title="المتبقي حسب السائق" meta="ر.س · اضغط للتصفية"><RankBars points={d.drivers.filter(x => x.remaining > 0).map(x => ({ key: x.driverId, label: x.driverName, value: x.remaining }))} unit="ر.س"
          sel={driver} onPick={k => setDriver(driver === k ? '' : k)} empty="لا مبالغ متبقية." /></InsightCard>
        <InsightCard title="الرحلات حسب السائق" meta="رد"><RankBars points={d.drivers.map(x => ({ key: x.driverId, label: x.driverName, value: x.trips }))} unit="رحلة" sel={driver} onPick={k => setDriver(driver === k ? '' : k)} empty="—" /></InsightCard>
      </>} />
      <div className="adm-pagetabs"><Tabs label="عرض الردود" value={view} onChange={k => setView(k as 'rows' | 'drivers')} items={[{ key: 'rows', label: 'الردود', count: rows.length }, { key: 'drivers', label: 'حسب السائق', count: d?.drivers.length }]} /></div>
      {view === 'drivers'
        ? <ListCard toolbar={<Toolbar end={<ExportButton title="ردود السائقين حسب السائق" path="/api/allowances" rows="drivers" columns={xcols(dcols)} />}>{null}</Toolbar>}><DataTable columns={dcols} rows={d?.drivers} rowKey={x => x.driverId} loading={list.isLoading} error={list.error} onRowClick={x => { setDriver(x.driverId); setView('rows') }}
            footer={d && d.drivers.length > 0 ? <tr><td>الإجمالي</td><td className="num">{d.drivers.reduce((s, x) => s + x.trips, 0)}</td><td className="num">{sr(d.totals.pending)}</td><td className="num">{sr(d.totals.approved)}</td><td className="num">{sr(d.totals.paid)}</td><td className="num">{sr(d.totals.remaining)}</td></tr> : undefined}
            empty="لا ردود بعد. اضغط «احتساب الردود لفترة»." /></ListCard>
        : <ListCard tabs={<StatusTabs label="حالة الرد" value={st} onChange={setSt} items={[{ key: '', label: 'الكل', count: rows.filter(a => match(a, '')).length },
            { key: 'Pending', label: 'بانتظار الاعتماد', count: cnt('Pending'), tone: 'warn' }, { key: 'Approved', label: 'معتمد', count: cnt('Approved') },
            { key: 'unpaid', label: 'غير مسدد', count: cnt('unpaid'), tone: 'crit' }, { key: 'Rejected', label: 'مرفوض', count: cnt('Rejected') }]} />}
          toolbar={<Toolbar end={<>{driver && <DocExport compact title="كشف ردود السائق" no={driverName} path={`/api/allowances?driverId=${driver}`} data={{ ...d, drivers: d?.drivers.filter(x => x.driverId === driver), rows: rows.filter(a => a.driverId === driver) }}
              fields={STATEMENT_FIELDS} sheets={STATEMENT_SHEETS} date={today()} />}
            <ExportButton title="ردود السائقين" path="/api/allowances" rows="rows" columns={xcols(cols)} where={where} filters={filterText([['الحالة', TAB[st]], ['السائق', driverName], ['بحث', q]])} />
            <span className="sub"><b className="num">{shown.length}</b> رد · <b className="num">{sr(shown.reduce((s, a) => s + a.amount, 0))}</b> ر.س</span></>}>
            <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم الرحلة أو السائق" aria-label="بحث في الردود" maxLength={60} />
            {driver && <span className="sl-drill">{driverName}<button type="button" aria-label="إلغاء تصفية السائق" onClick={() => setDriver('')}>×</button></span>}
          </Toolbar>}>
          <DataTable columns={cols} rows={d ? shown : undefined} rowKey={a => a.id} loading={list.isLoading} error={list.error} rowAttrs={a => ({ 'data-id': a.id })} onRowClick={a => setOpenId(a.id)}
            rowClass={a => a.status === 'Pending' ? 'warnrow' : undefined} empty={rows.length ? 'لا ردود مطابقة.' : 'لا ردود بعد. اضغط «احتساب الردود لفترة».'} />
        </ListCard>}
      {gen && <GenerateModal onClose={() => setGen(false)} />}
      <AllowanceDrawer id={openId} onClose={() => setOpenId(null)} />
      <PayModal open={!!paying} title={paying ? `سداد رد ${paying.driverName} — ${paying.tripNo}` : ''} remaining={paying?.remaining ?? 0} busy={act.busy} onClose={() => setPaying(null)}
        onPay={b => { const a = paying!; act.run(async () => { await post(`/api/allowances/${a.id}/pay`, b); setPaying(null) }, `سُجّل السداد لرد ${a.tripNo}.`) }} />
      <ReasonModal open={!!rejecting} title="رفض رد السائق" label="سبب الرفض" confirm="رفض" busy={act.busy} onClose={() => setRejecting(null)}
        onSubmit={r => { const a = rejecting!; act.run(async () => { await post(`/api/allowances/${a.id}/reject`, { note: r }); setRejecting(null) }, `رُفض رد ${a.tripNo}.`) }} />
    </>
  )
}

function GenerateModal({ onClose }: { onClose: () => void }) {
  const act = useAction()
  const [range, setRange] = useState({ from: monthStart(), to: today() })
  const [res, setRes] = useState<GenResult | null>(null)
  const [manual, setManual] = useState<{ id: string; no: string } | null>(null)
  const [amount, setAmount] = useState(''), [note, setNote] = useState('')
  const [done, setDone] = useState<string[]>([])
  const run = () => act.run(async () => setRes(await post<GenResult>('/api/allowances/generate', range)), 'اكتمل الاحتساب.')
  return (
    <Modal open onClose={onClose} title="احتساب ردود السائقين" width={620}
      actions={<>{!res ? <Button variant="primary" icon={Calculator} loading={act.busy} onClick={run}>احتساب</Button> : <Button variant="primary" onClick={onClose}>تم</Button>}<Button onClick={onClose}>إغلاق</Button></>}>
      <div className="adm-form" data-generate>
        <p className="sl-note">يُنشأ رد واحد لكل رحلة مسلّمة أو معتمدة في الفترة لسائق من الشركة (لا لسائقي الناقلين) ولا رد لها بعد، بسعر تعرفة «رد السائق» لمسارها. الإعادة لا تكرر الرد.</p>
        <Field label="الفترة (تاريخ التحميل)"><DateRange type="date" from={range.from} to={range.to} max={today()} onChange={setRange} /></Field>
        {act.banner}
        {res && <>
          <div className="sl-gen-res"><div><span>ردود جديدة</span><b data-created>{res.created}</b></div><div><span>المبلغ</span><b>{sr(res.amount)}</b></div><div><span>رحلات بلا تعرفة</span><b>{res.missing.length}</b></div></div>
          {res.missing.length > 0 && <>
            <h3 className="sl-sec">رحلات بلا تعرفة رد لمسارها</h3>
            <p className="sl-note">أضف سطر «رد السائق» لمسارها من <Link to="/contracts?tab=tariffs">التعرفة</Link> ثم أعد الاحتساب، أو أدخل الرد يدويًا بسبب.</p>
            <ul className="sl-missing" data-missing>{res.missing.map(m => <li key={m.id}><Link to={`/trips/${m.id}`} className="num">{m.no}</Link><span className="sub">{[m.customer, m.station].filter(Boolean).join(' · ')}</span>
              {done.includes(m.id) ? <Badge tone="ok" dot>أُدخل</Badge> : <Button size="sm" variant="quiet" icon={Plus} onClick={() => setManual(m)}>رد يدوي</Button>}</li>)}</ul>
          </>}
        </>}
        {manual && <div className="ds-card" style={{ padding: 14 }}>
          <div className="adm-form">
            <b>رد يدوي للرحلة <span className="num">{manual.no}</span></b>
            <div className="adm-grid two">
              <Field label="المبلغ" required><input type="number" step="0.01" min={0.01} value={amount} onChange={e => setAmount(e.target.value)} /></Field>
              <Field label="السبب" required><input value={note} minLength={3} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
            </div>
            <div className="row" style={{ gap: 8 }}><Button variant="primary" disabled={!(Number(amount) > 0) || note.trim().length < 3} loading={act.busy}
              onClick={() => { const m = manual; act.run(async () => { await post('/api/allowances', { tripId: m.id, amount: Number(amount), note }); setDone([...done, m.id]); setManual(null); setAmount(''); setNote('') }, `أُضيف رد يدوي للرحلة ${m.no}.`) }}>حفظ الرد</Button>
              <Button variant="quiet" onClick={() => setManual(null)}>إلغاء</Button></div>
          </div></div>}
      </div>
    </Modal>
  )
}

interface AllowanceRecord {
  allowance: Allowance; payments: { id: string; amount: number; date: string; method?: string; ref?: string; note?: string; createdAt: string }[]
  trip?: { id: string; no: string; status: string; product: string; qtyRequested: number; customer?: string; site?: string; plate?: string } | null
  createdBy?: string; decidedBy?: string
}
const RECORD_FIELDS = [
  { path: 'allowance.tripNo', label: 'الرحلة' }, { path: 'allowance.driverName', label: 'السائق' }, { path: 'trip.customer', label: 'العميل' }, { path: 'trip.plate', label: 'المركبة' },
  { path: 'allowance.source', label: 'المصدر', map: SOURCE }, { path: 'allowance.amount', label: 'المبلغ (ر.س)', type: 'money' as const }, { path: 'allowance.paid', label: 'المسدد (ر.س)', type: 'money' as const },
  { path: 'allowance.remaining', label: 'المتبقي (ر.س)', type: 'money' as const }, { path: 'allowance.statusLabel', label: 'الحالة' }, { path: 'allowance.note', label: 'ملاحظة' },
  { path: 'allowance.createdAt', label: 'تاريخ الاحتساب', type: 'datetime' as const }, { path: 'createdBy', label: 'احتسبه' }, { path: 'allowance.decidedAt', label: 'وقت القرار', type: 'datetime' as const }, { path: 'decidedBy', label: 'قرره' },
]
const RECORD_SHEETS = [{ name: 'الدفعات', rows: 'payments', columns: [{ path: 'date', label: 'التاريخ', type: 'date' as const }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money' as const, sum: true },
  { path: 'method', label: 'الطريقة' }, { path: 'ref', label: 'المرجع' }, { path: 'note', label: 'ملاحظة' }] }]

/** «رد السائق»: one allowance — trip, amount, decision and every payment — with Excel / print like any record. */
function AllowanceDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['allowances', id], queryFn: () => api<AllowanceRecord>(`/api/allowances/${id}`), enabled: !!id })
  const r = q.data, a = r?.allowance
  return (
    <Drawer open={!!id} onClose={onClose} width={560} title={a ? <>رد السائق <span className="num">{a.tripNo}</span></> : 'رد السائق'}>
      {q.isError ? <div className="err">{(q.error as Error).message}</div> : !r || !a ? <Skeleton lines={5} h={18} gap={12} /> : <div className="ds-stack" data-allowance={a.id}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <Badge tone={TONE[a.status]} dot>{a.status === 'Approved' && a.remaining === 0 ? 'مسدد' : a.statusLabel}</Badge>
          <DocExport compact title="رد السائق" no={a.tripNo} path={`/api/allowances/${a.id}`} data={r} fields={RECORD_FIELDS} sheets={RECORD_SHEETS} date={a.createdAt} />
        </div>
        <FactList items={[
          { k: 'السائق', v: <DriverLink id={a.driverId} name={a.driverName} /> },
          { k: 'الرحلة', v: <><TripLink id={a.tripId} no={a.tripNo} />{r.trip?.customer && <span className="sub"> · {r.trip.customer}</span>}</> },
          !!r.trip?.plate && { k: 'المركبة', v: <span className="num">{r.trip.plate}</span> },
          { k: 'المصدر', v: (SOURCE as Record<string, string>)[a.source] ?? a.source },
          { k: 'المبلغ', v: <b className="num">{sr(a.amount)} ر.س</b> },
          a.status === 'Approved' && { k: 'المسدد / المتبقي', v: <PaidBar total={a.amount} paid={a.paid} /> },
          { k: 'احتُسب', v: <span className="num">{fullDate(a.createdAt)}{r.createdBy ? ` · ${r.createdBy}` : ''}</span> },
          !!a.decidedAt && { k: 'القرار', v: <span className="num">{fullDate(a.decidedAt)}{r.decidedBy ? ` · ${r.decidedBy}` : ''}</span> },
          !!a.note && { k: 'ملاحظة', v: a.note },
        ]} />
        <Card flush title="الدفعات" className="ds-list" actions={<span className="ds-count num">{r.payments.length}</span>}>
          <DataTable columns={[
            { key: 'd', header: 'التاريخ', sm: 'lead', render: p => <span className="num">{p.date}</span> },
            { key: 'a', header: 'المبلغ', num: true, render: p => <b className="num">{sr(p.amount)}</b> },
            { key: 'm', header: 'الطريقة / المرجع', render: p => <CellText main={p.method ?? '—'} sub={p.ref} subNum /> },
          ] as Column<AllowanceRecord['payments'][number]>[]} rows={r.payments} rowKey={p => p.id} empty="لا دفعات بعد." />
        </Card>
      </div>}
    </Drawer>
  )
}
