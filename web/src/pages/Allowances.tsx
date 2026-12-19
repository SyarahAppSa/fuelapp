// «ردود السائقين»: what each company driver earns per trip, from the allowance tariff of the trip's lane («احتساب الردود» for a period) or by hand,
// then approved (Approve: Edit) and paid in one or several payments (Costs: Edit). Trips without a matching tariff are listed so it can be added.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, Ban, Banknote, Calculator, CircleCheck, Coins, Hourglass, Plus, Tags, Wallet } from 'lucide-react'
import { api, can, post } from '../api'
import { useMe } from '../App'
import { useAction } from '../ui'
import { Badge, Button, CellText, compact, DataTable, DateRange, Field, InsightBand, InsightCard, ListCard, Modal, PageHeader, RankBars, SearchInput, StatusTabs, Tabs, Toolbar, type Column } from '../ds'
import { ReasonModal, matches } from './adminKit'
import { PayModal, PaidBar, monthStart, sr, today } from '../sales'

interface Allowance { id: string; tripId: string; tripNo: string; driverId: string; driverName: string; amount: number; source: string; status: 'Pending' | 'Approved' | 'Rejected'; statusLabel: string; paid: number; remaining: number; note?: string; createdAt: string; decidedAt?: string }
interface DriverTotal { driverId: string; driverName: string; trips: number; pending: number; approved: number; paid: number; remaining: number }
interface Data { rows: Allowance[]; drivers: DriverTotal[]; totals: { pending: number; approved: number; paid: number; remaining: number } }
interface GenResult { created: number; amount: number; rows: Allowance[]; missing: { id: string; no: string; customer?: string; station?: string }[] }
const TONE = { Pending: 'warn', Approved: 'ok', Rejected: 'muted' } as const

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
  const list = useQuery({ queryKey: ['allowances'], queryFn: () => api<Data>('/api/allowances') })
  const d = list.data
  const rows = d?.rows ?? []
  const approve = can(me, 'Approve', 'Edit'), pay = can(me, 'Costs', 'Edit')
  const match = (a: Allowance, s = st) => (!s || (s === 'unpaid' ? a.status === 'Approved' && a.remaining > 0 : a.status === s)) && (!driver || a.driverId === driver)
  const shown = rows.filter(a => match(a) && matches(q, a.tripNo, a.driverName, a.note))
  const cnt = (s: string) => rows.filter(a => match(a, s)).length
  const driverName = d?.drivers.find(x => x.driverId === driver)?.driverName

  const cols: Column<Allowance>[] = [
    { key: 't', header: 'الرحلة', sm: 'lead', render: a => <CellText main={<Link to={`/trips?open=${a.tripId}`} className="num" onClick={e => e.stopPropagation()}>{a.tripNo}</Link>} sub={a.source === 'manual' ? 'يدوي' : 'من التعرفة'} /> },
    { key: 'd', header: 'السائق', render: a => <button type="button" className="linklike" onClick={() => setDriver(driver === a.driverId ? '' : a.driverId)} title="تصفية بهذا السائق">{a.driverName}</button> },
    { key: 'a', header: 'المبلغ', num: true, render: a => <b className="num">{sr(a.amount)}</b> },
    { key: 'p', header: 'المسدد / المبلغ', num: true, sm: 'hide', render: a => a.status === 'Approved' ? <PaidBar total={a.amount} paid={a.paid} /> : <span className="sub">—</span> },
    { key: 's', header: 'الحالة', render: a => <span className="ds-stcell"><Badge tone={TONE[a.status]} dot data-status={a.status}>{a.status === 'Approved' && a.remaining === 0 ? 'مسدد' : a.statusLabel}</Badge>{a.note && <span className="ds-reason t-muted" title={a.note}>{a.note}</span>}</span> },
    { key: 'x', header: <span className="sr">إجراءات</span>, smLabel: 'إجراءات', sm: 'full', render: a => <span className="sl-actions">
      {a.status === 'Pending' && approve && <><Button size="sm" variant="primary" icon={BadgeCheck} loading={act.busy} onClick={() => act.run(() => post(`/api/allowances/${a.id}/approve`, {}), `اعتُمد رد ${a.tripNo}.`)}>اعتماد</Button>
        <Button size="sm" variant="quiet" icon={Ban} onClick={() => setRejecting(a)}>رفض</Button></>}
      {a.status === 'Approved' && a.remaining > 0 && pay && <Button size="sm" icon={Banknote} onClick={() => setPaying(a)}>سداد</Button>}
    </span> },
  ]
  const dcols: Column<DriverTotal>[] = [
    { key: 'n', header: 'السائق', sm: 'lead', render: x => <b>{x.driverName}</b> },
    { key: 't', header: 'الرحلات', num: true, render: x => x.trips },
    { key: 'pe', header: 'بانتظار الاعتماد', num: true, render: x => <span className="num">{sr(x.pending)}</span> },
    { key: 'ap', header: 'المستحق (معتمد)', num: true, render: x => <span className="num">{sr(x.approved)}</span> },
    { key: 'pa', header: 'المسدد', num: true, render: x => <span className="num">{sr(x.paid)}</span> },
    { key: 'r', header: 'المتبقي', num: true, render: x => <b className={`num${x.remaining > 0 ? ' sl-neg' : ''}`}>{sr(x.remaining)}</b> },
  ]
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
        ? <ListCard><DataTable columns={dcols} rows={d?.drivers} rowKey={x => x.driverId} loading={list.isLoading} error={list.error} onRowClick={x => { setDriver(x.driverId); setView('rows') }}
            footer={d && d.drivers.length > 0 ? <tr><td>الإجمالي</td><td className="num">{d.drivers.reduce((s, x) => s + x.trips, 0)}</td><td className="num">{sr(d.totals.pending)}</td><td className="num">{sr(d.totals.approved)}</td><td className="num">{sr(d.totals.paid)}</td><td className="num">{sr(d.totals.remaining)}</td></tr> : undefined}
            empty="لا ردود بعد. اضغط «احتساب الردود لفترة»." /></ListCard>
        : <ListCard tabs={<StatusTabs label="حالة الرد" value={st} onChange={setSt} items={[{ key: '', label: 'الكل', count: rows.filter(a => match(a, '')).length },
            { key: 'Pending', label: 'بانتظار الاعتماد', count: cnt('Pending'), tone: 'warn' }, { key: 'Approved', label: 'معتمد', count: cnt('Approved') },
            { key: 'unpaid', label: 'غير مسدد', count: cnt('unpaid'), tone: 'crit' }, { key: 'Rejected', label: 'مرفوض', count: cnt('Rejected') }]} />}
          toolbar={<Toolbar end={<span className="sub"><b className="num">{shown.length}</b> رد · <b className="num">{sr(shown.reduce((s, a) => s + a.amount, 0))}</b> ر.س</span>}>
            <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم الرحلة أو السائق" aria-label="بحث في الردود" maxLength={60} />
            {driver && <span className="sl-drill">{driverName}<button type="button" aria-label="إلغاء تصفية السائق" onClick={() => setDriver('')}>×</button></span>}
          </Toolbar>}>
          <DataTable columns={cols} rows={d ? shown : undefined} rowKey={a => a.id} loading={list.isLoading} error={list.error} rowAttrs={a => ({ 'data-id': a.id })}
            rowClass={a => a.status === 'Pending' ? 'warnrow' : undefined} empty={rows.length ? 'لا ردود مطابقة.' : 'لا ردود بعد. اضغط «احتساب الردود لفترة».'} />
        </ListCard>}
      {gen && <GenerateModal onClose={() => setGen(false)} />}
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
            <ul className="sl-missing" data-missing>{res.missing.map(m => <li key={m.id}><Link to={`/trips?open=${m.id}`} className="num">{m.no}</Link><span className="sub">{[m.customer, m.station].filter(Boolean).join(' · ')}</span>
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
