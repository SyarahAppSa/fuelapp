// «ساحات التخزين» (docs/TRADE.md): yards and zones with capacity, storage contracts (rate per day per unit after free days, handling in / out),
// gate-in and gate-out with condition, truck, driver and photos, transfers between zones, inventory per customer, the periodic billing run.
import { useState, type FormEvent } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, BadgeDollarSign, BookOpen, Boxes, ChartPie, Container, FileSignature, LogIn, LogOut, Plus, ReceiptText, Scale, Settings2, Warehouse } from 'lucide-react'
import { api, can, post, type Me } from '../../api'
import { Alert, Badge, Button, Card, CellText, DataTable, DateCell, DocExport, EmptyState, ExportButton, Field, ListCard, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusTabs, filterText, type XField } from '../../ds'
import {
  BalancesPage, EditBtn, EventsPage, Facts, FilesCard, InvoicesPage, LookupSelect, LookupsPage, ModuleHome, OpeningsPage, ReportPage, StatementPage,
  day, formOf, ksaToday, money, useAct, useTradeCustomers, type FileRow, type ReportDef, type ScreenGroups,
} from './kit'

const API = '/api/yards'
const UNIT: Record<string, string> = { Container20: 'حاوية 20 قدم', Container40: 'حاوية 40 قدم', Pallet: 'طبلية', Ton: 'طن', Unit: 'طرد' }
const ZONE: Record<string, string> = { Container: 'حاويات', General: 'بضائع عامة', Reefer: 'مبردة', Hazmat: 'خطرة', Open: 'مكشوفة' }

interface Zone { id: string; yardId: string; code: string; name: string; kind: string; capacity: number; isActive: boolean; used: number; free: number; occupancyPct: number }
interface YardRow { id: string; code: string; name: string; city?: string; address?: string; note?: string; isActive: boolean; capacity: number; used: number; occupancyPct: number; zones: Zone[] }
interface Rate { unit: string; unitLabel?: string; perDay: number; freeDays: number; handlingIn: number; handlingOut: number }
interface Contract { id: string; no: string; customerId: string; customerName: string; yardId?: string; yard?: string; from: string; to?: string; paymentDays: number; status: string; statusLabel: string; rates: Rate[]; vatRate: number; note?: string; createdAt: string }
interface Item {
  id: string; no: string; ref: string; unit: string; unitLabel: string; qty: number; description?: string; customerId: string; customerName: string; contractId?: string; contractNo?: string; yardId: string; yard?: string
  zoneId?: string; zone?: string; slot?: string; status: string; statusLabel: string; gateInAt: string; gateOutAt?: string; inCondition: string; outCondition?: string; full: boolean; seal?: string
  shipmentId?: string; clearanceTxnId?: string; billedThrough?: string; note?: string; daysStored: number; freeDays?: number; freeUntil?: string; perDay?: number; unbilledStorage: number; noRate: boolean
}

export default function Yards({ me }: { me?: Me }) {
  return (
    <Routes>
      <Route index element={<Home me={me} />} />
      <Route path="setup" element={<Setup me={me} />} />
      <Route path="contracts" element={<Contracts me={me} />} />
      <Route path="contracts/:id" element={<ContractView />} />
      <Route path="items" element={<Items me={me} />} />
      <Route path="items/:id" element={<ItemView />} />
      <Route path="gate-in" element={<GateIn />} />
      <Route path="billing" element={<Billing me={me} />} />
      <Route path="invoices" element={<InvoicesPage module="yards" back="ساحات التخزين" />} />
      <Route path="statement" element={<StatementPage module="yards" back="ساحات التخزين" />} />
      <Route path="balances" element={<BalancesPage module="yards" back="ساحات التخزين" />} />
      <Route path="openings" element={<OpeningsPage module="yards" back="ساحات التخزين" />} />
      <Route path="events" element={<EventsPage module="yards" back="ساحات التخزين" />} />
      <Route path="lookups" element={<LookupsPage module="yards" title="خدمات الساحات" back="ساحات التخزين" />} />
      <Route path="reports/:name?" element={<ReportPage module="yards" api={`${API}/reports`} reports={REPORTS} back="ساحات التخزين" rowLink={r => r.id && String(r.no ?? '').startsWith('YD') ? `/yards/items/${r.id}` : undefined} />} />
    </Routes>
  )
}

const REPORTS: ReportDef[] = [
  { name: 'occupancy', title: 'إشغال الساحات', text: 'السعة والمشغول والمتاح لكل منطقة الآن.' },
  { name: 'dwell', title: 'مدة البقاء', text: 'أيام بقاء كل حاوية أو دفعة، والمتوسط لكل عميل وفترات المدة.', period: true },
  { name: 'revenue', title: 'إيراد التخزين', text: 'فواتير التخزين الصادرة حسب الشهر والعميل والخدمة.', period: true },
  { name: 'inventory', title: 'مخزون العملاء', text: 'ما في الساحة الآن لكل عميل حسب الوحدة، والتخزين غير المفوتر.' },
]

function Home({ me }: { me?: Me }) {
  const y = useQuery({ queryKey: ['yards', 'yards'], queryFn: () => api<YardRow[]>(`${API}/yards`) })
  const it = useQuery({ queryKey: ['yards', 'items', 'home'], queryFn: () => api<{ counts: { inYard: number; outYard: number }; rows: Item[] }>(`${API}/items?status=InYard`) })
  const cap = y.data?.reduce((s, x) => s + x.capacity, 0) ?? 0, used = y.data?.reduce((s, x) => s + x.used, 0) ?? 0
  const groups: ScreenGroups = [
    ['البيانات الأساسية', [
      { to: '/yards/setup', label: 'الساحات والمناطق والسعة', icon: Warehouse },
      { to: '/yards/contracts', label: 'عقود التخزين والتعرفة', icon: FileSignature, text: 'سعر يومي لكل وحدة بعد أيام السماح' },
      { to: '/yards/lookups', label: 'خدمات الساحات', icon: Settings2 },
      { to: '/yards/openings', label: 'الأرصدة الافتتاحية', icon: Scale },
    ]],
    ['الإدخالات اليومية', [
      { to: '/yards/gate-in', label: 'دخول البوابة', icon: LogIn, text: 'الحالة والشاحنة والسائق والصور' },
      { to: '/yards/items', label: 'المخزون والخروج والنقل', icon: Boxes },
      { to: '/yards/billing', label: 'فوترة التخزين الدورية', icon: ReceiptText },
      { to: '/yards/invoices', label: 'فواتير التخزين', icon: ReceiptText },
    ]],
    ['التقارير', [...REPORTS.map(r => ({ to: `/yards/reports/${r.name}`, label: r.title, icon: ChartPie, text: r.text })),
      { to: '/yards/statement', label: 'كشف حساب عميل', icon: BookOpen }, { to: '/yards/balances', label: 'أرصدة العملاء', icon: Scale }]],
    ['الإعدادات', [{ to: '/yards/events', label: 'الأحداث المحاسبية', icon: BadgeDollarSign }, { to: '/modules', label: 'تفعيل الوحدة', icon: Settings2, show: can(me, 'Users') }]],
  ]
  return <ModuleHome module="yards" title="ساحات التخزين" icon={Warehouse} subtitle="الحاويات والبضائع في الساحات: الدخول والخروج والإشغال والفوترة." groups={groups} tiles={
    <StatStrip label="ملخص" min={150}>
      <StatTile label="في الساحات" value={it.data?.counts.inYard ?? '—'} to="/yards/items" data-k="inyard" />
      <StatTile label="الإشغال" value={cap ? `${Math.round(used * 100 / cap)}%` : '—'} sub={`${used} من ${cap}`} to="/yards/reports/occupancy" data-k="occ" />
      <StatTile label="تخزين غير مفوتر" value={money(it.data?.rows.reduce((s, r) => s + r.unbilledStorage, 0))} to="/yards/billing" data-k="unbilled" />
      <StatTile label="بلا سعر في العقد" value={it.data?.rows.filter(r => r.noRate).length ?? '—'} tone={it.data?.rows.some(r => r.noRate) ? 'warn' : ''} data-k="norate" />
    </StatStrip>} />
}

// ───────────── setup ─────────────

function Setup({ me }: { me?: Me }) {
  const q = useQuery({ queryKey: ['yards', 'yards'], queryFn: () => api<YardRow[]>(`${API}/yards`) })
  const [yard, setYard] = useState<YardRow | 'new' | null>(null)
  const [zone, setZone] = useState<{ yardId: string; z?: Zone } | null>(null)
  const { busy, err, act } = useAct([['yards']])
  const edit = can(me, 'Yards', 'Edit')
  const y = yard && yard !== 'new' ? yard : undefined
  return (
    <div className="ds-stack" data-page="yards-setup">
      <PageHeader title="الساحات والمناطق" crumbs={[{ label: 'ساحات التخزين', to: '/yards' }]} subtitle="السعة بوحدات التخزين: الحاوية 40 قدم تأخذ موقعين، والطبليات والأطنان بعددها."
        actions={edit && <Button variant="primary" icon={Plus} onClick={() => setYard('new')}>ساحة</Button>} />
      {q.isLoading && <Skeleton lines={5} h={18} />}
      {q.data?.length === 0 && <EmptyState icon={Warehouse} title="لا ساحات بعد." />}
      {q.data?.map(y => (
        <Card key={y.id} title={`${y.code} · ${y.name}`} sub={`${y.city ?? ''} · الإشغال ${y.used} من ${y.capacity} (${y.occupancyPct}%)`} data-yard={y.code} flush
          actions={edit && <><Button size="sm" icon={Plus} onClick={() => setZone({ yardId: y.id })}>منطقة</Button><EditBtn onClick={() => setYard(y)} /></>}>
          <div className="ds-list"><DataTable className="ds-table stack" rows={y.zones} rowKey={z => z.id} onRowClick={z => edit && setZone({ yardId: y.id, z })} rowAttrs={z => ({ 'data-zone': z.code })} empty={<EmptyState title="لا مناطق." />} columns={[
            { key: 'c', header: 'المنطقة', sm: 'lead', render: z => <CellText strong main={`${z.code} · ${z.name}`} sub={ZONE[z.kind]} /> },
            { key: 'cap', header: 'السعة', num: true, render: z => z.capacity }, { key: 'u', header: 'المشغول', num: true, render: z => z.used }, { key: 'f', header: 'المتاح', num: true, render: z => z.free },
            { key: 'p', header: 'الإشغال', render: z => <div className="trade-bar" title={`${z.occupancyPct}%`}><i style={{ width: `${Math.min(100, z.occupancyPct)}%` }} className={z.occupancyPct >= 90 ? 'crit' : z.occupancyPct >= 70 ? 'warn' : ''} /><span className="num">{z.occupancyPct}%</span></div> },
            { key: 'a', header: 'الحالة', render: z => z.isActive ? <Badge tone="ok">نشطة</Badge> : <Badge tone="muted">موقوفة</Badge> },
          ]} /></div>
        </Card>))}
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {yard && <Modal open onClose={() => setYard(null)} title={y ? `تعديل ${y.name}` : 'ساحة جديدة'}>
        <form className="ds-stack" aria-label="ساحة" onSubmit={e => { e.preventDefault(); const { s, b } = formOf(e); const body = { code: s('code'), name: s('name'), city: s('city'), address: s('address'), note: s('note'), isActive: y ? b('isActive') : true }
          act(() => y ? api(`${API}/yards/${y.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post(`${API}/yards`, body), 'حُفظت الساحة.', () => setYard(null)) }}>
          <div className="sg-form"><Field label="الرمز" required><input name="code" required maxLength={20} defaultValue={y?.code} dir="ltr" /></Field><Field label="الاسم" required><input name="name" required maxLength={120} defaultValue={y?.name} /></Field>
            <Field label="المدينة"><input name="city" maxLength={80} defaultValue={y?.city} /></Field><Field label="العنوان"><input name="address" maxLength={300} defaultValue={y?.address} /></Field></div>
          {y && <label className="row"><input type="checkbox" name="isActive" defaultChecked={y.isActive} /> نشطة</label>}
          <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Modal>}
      {zone && <Modal open onClose={() => setZone(null)} title={zone.z ? `تعديل ${zone.z.code}` : 'منطقة جديدة'}>
        <form className="ds-stack" aria-label="منطقة" onSubmit={e => { e.preventDefault(); const { s, n, b } = formOf(e); const body = { yardId: zone.yardId, code: s('code'), name: s('name'), kind: s('kind'), capacity: n('capacity') ?? 0, isActive: zone.z ? b('isActive') : true }
          act(() => zone.z ? api(`${API}/zones/${zone.z.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post(`${API}/zones`, body), 'حُفظت المنطقة.', () => setZone(null)) }}>
          <div className="sg-form"><Field label="الرمز" required><input name="code" required maxLength={20} defaultValue={zone.z?.code} dir="ltr" /></Field><Field label="الاسم" required><input name="name" required maxLength={120} defaultValue={zone.z?.name} /></Field>
            <Field label="النوع"><select name="kind" defaultValue={zone.z?.kind ?? 'Container'}>{Object.entries(ZONE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="السعة" required><input name="capacity" type="number" min={0} required defaultValue={zone.z?.capacity} /></Field></div>
          {zone.z && <label className="row"><input type="checkbox" name="isActive" defaultChecked={zone.z.isActive} /> نشطة</label>}
          <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Modal>}
    </div>
  )
}

// ───────────── contracts ─────────────

const SC_X: XField[] = [{ path: 'no', label: 'العقد' }, { path: 'customerName', label: 'العميل' }, { path: 'yard', label: 'الساحة' }, { path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' }, { path: 'paymentDays', label: 'أيام السداد', type: 'int' }, { path: 'statusLabel', label: 'الحالة' }]

function Contracts({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? ''
  const q = useQuery({ queryKey: ['yards', 'contracts', tab], queryFn: () => api<Contract[]>(`${API}/contracts${tab ? `?status=${tab}` : ''}`) })
  const [adding, setAdding] = useState(false)
  return (
    <div className="ds-stack" data-page="yards-contracts">
      <PageHeader title="عقود التخزين" crumbs={[{ label: 'ساحات التخزين', to: '/yards' }]} subtitle="يُعتمد العقد من صاحب صلاحية الاعتماد؛ الدخول يرتبط تلقائيًا بعقد العميل الساري للساحة."
        actions={can(me, 'Yards', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>عقد</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => setSp(v ? { tab: v } : {}, { replace: true })} items={[{ key: '', label: 'الكل' }, { key: 'Draft', label: 'مسودة' }, { key: 'Active', label: 'سارية' }, { key: 'Ended', label: 'منتهية' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.length ?? ''}</span><ExportButton title="عقود التخزين" path={`${API}/contracts${tab ? `?status=${tab}` : ''}`} columns={SC_X} /></div>}>
        <DataTable className="ds-table stack" rows={q.data} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/yards/contracts/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no, 'data-status': r.status })} empty={<EmptyState icon={FileSignature} title="لا عقود." />} columns={[
          { key: 'n', header: 'العقد', sm: 'lead', render: r => <CellText strong mainNum main={r.no} sub={r.customerName} /> },
          { key: 'y', header: 'الساحة', render: r => r.yard ?? 'كل الساحات' },
          { key: 'r', header: 'التعرفة', render: r => r.rates.map(x => `${x.unitLabel}: ${x.perDay}/يوم بعد ${x.freeDays}`).join(' · ') },
          { key: 'p', header: 'الفترة', render: r => <span className="num">{day(r.from)} — {day(r.to)}</span> },
          { key: 's', header: 'الحالة', render: r => <Badge tone={r.status === 'Active' ? 'ok' : r.status === 'Ended' ? 'muted' : 'info'} dot>{r.statusLabel}</Badge> },
        ]} />
      </ListCard>
      {adding && <ContractForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function ContractForm({ c, onClose }: { c?: Contract; onClose: () => void }) {
  const custs = useTradeCustomers(); const nav = useNavigate()
  const yards = useQuery({ queryKey: ['yards', 'yards'], queryFn: () => api<YardRow[]>(`${API}/yards`) })
  const [rates, setRates] = useState<Rate[]>(c?.rates.map(r => ({ ...r })) ?? [{ unit: 'Container40', perDay: 0, freeDays: 5, handlingIn: 0, handlingOut: 0 }])
  const { busy, err, act } = useAct([['yards']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    const body = { customerId: s('customerId'), yardId: s('yardId'), from: s('from'), to: s('to'), paymentDays: n('paymentDays') ?? 30, vatRate: null, note: s('note'),
      rates: rates.map(r => ({ unit: r.unit, perDay: Number(r.perDay), freeDays: Number(r.freeDays), handlingIn: Number(r.handlingIn), handlingOut: Number(r.handlingOut) })) }
    act(() => c ? api<{ id: string }>(`${API}/contracts/${c.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{ id: string }>(`${API}/contracts`, body), 'حُفظ العقد.', r => { onClose(); if (!c && r) nav(`/yards/contracts/${r.id}`) })
  }
  const upd = (i: number, k: keyof Rate, v: string) => setRates(rates.map((r, j) => j === i ? { ...r, [k]: k === 'unit' ? v : Number(v) } : r))
  return (
    <Modal open onClose={onClose} title={c ? `تعديل ${c.no}` : 'عقد تخزين جديد'} width={760}>
      <form className="ds-stack" onSubmit={submit} aria-label="عقد تخزين">
        <div className="sg-form">
          <LookupSelect name="customerId" label="العميل" required empty="اختر" rows={custs.data ?? []} value={c?.customerId} />
          <Field label="الساحة"><select name="yardId" defaultValue={c?.yardId ?? ''}><option value="">كل الساحات</option>{yards.data?.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</select></Field>
          <Field label="من" required><input name="from" type="date" required defaultValue={c?.from ?? ksaToday()} /></Field>
          <Field label="إلى"><input name="to" type="date" defaultValue={c?.to} /></Field>
          <Field label="أيام السداد"><input name="paymentDays" type="number" min={0} max={365} defaultValue={c?.paymentDays ?? 30} /></Field>
        </div>
        <Card title="التعرفة" actions={rates.length < 5 && <Button size="sm" icon={Plus} onClick={() => setRates([...rates, { unit: Object.keys(UNIT).find(u => !rates.some(r => r.unit === u)) ?? 'Unit', perDay: 0, freeDays: 0, handlingIn: 0, handlingOut: 0 }])}>وحدة</Button>}>
          {rates.map((r, i) => <div key={i} className="sg-form trade-line" data-rate={r.unit}>
            <Field label="الوحدة"><select value={r.unit} onChange={e => upd(i, 'unit', e.target.value)}>{Object.entries(UNIT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="السعر اليومي"><input type="number" min={0} step="any" value={r.perDay} onChange={e => upd(i, 'perDay', e.target.value)} /></Field>
            <Field label="أيام السماح"><input type="number" min={0} max={365} value={r.freeDays} onChange={e => upd(i, 'freeDays', e.target.value)} /></Field>
            <Field label="مناولة دخول"><input type="number" min={0} step="any" value={r.handlingIn} onChange={e => upd(i, 'handlingIn', e.target.value)} /></Field>
            <Field label="مناولة خروج"><input type="number" min={0} step="any" value={r.handlingOut} onChange={e => upd(i, 'handlingOut', e.target.value)} /></Field>
            {rates.length > 1 && <Button size="sm" variant="quiet" onClick={() => setRates(rates.filter((_, j) => j !== i))}>حذف</Button>}
          </div>)}
        </Card>
        <Field label="ملاحظة"><input name="note" maxLength={1000} defaultValue={c?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

function ContractView() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['yards', 'contract', id], queryFn: () => api<{ contract: Contract; items: { id: string; no: string; ref: string; unit: string; qty: number; status: string; gateInAt: string; gateOutAt?: string; billedThrough?: string }[]; can: { edit: boolean; approve: boolean; end: boolean } }>(`${API}/contracts/${id}`) })
  const { busy, err, act } = useAct([['yards']])
  const [editing, setEditing] = useState(false)
  const d = q.data, c = d?.contract
  if (!d || !c) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  return (
    <div className="ds-stack" data-page="yards-contract" data-status={c.status}>
      <PageHeader title={<>عقد تخزين <span className="num">{c.no}</span></>} crumbs={[{ label: 'ساحات التخزين', to: '/yards' }, { label: 'العقود', to: '/yards/contracts' }]} subtitle={c.customerName} chips={<Badge tone={c.status === 'Active' ? 'ok' : 'info'} dot>{c.statusLabel}</Badge>}
        actions={<>
          {d.can.approve && c.status === 'Draft' && <Button variant="primary" loading={busy} onClick={() => act(() => post(`${API}/contracts/${id}/status`, { status: 'Active', note: null }), 'اعتُمد العقد.')}>اعتماد العقد</Button>}
          {d.can.end && <Button variant="quiet" loading={busy} onClick={() => act(() => post(`${API}/contracts/${id}/status`, { status: 'Ended', note: null }), 'انتهى العقد.')}>إنهاء</Button>}
          {d.can.edit && <EditBtn onClick={() => setEditing(true)} />}
          <DocExport compact title="عقد تخزين" no={c.no} path={`${API}/contracts/${id}`} data={d as never} fields={SC_X.map(x => ({ ...x, path: `contract.${x.path}` }))} date={c.from}
            sheets={[{ name: 'التعرفة', rows: 'contract.rates', columns: [{ path: 'unitLabel', label: 'الوحدة' }, { path: 'perDay', label: 'السعر اليومي', type: 'money' }, { path: 'freeDays', label: 'أيام السماح', type: 'int' }, { path: 'handlingIn', label: 'مناولة دخول', type: 'money' }, { path: 'handlingOut', label: 'مناولة خروج', type: 'money' }] }]} />
        </>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {editing && <ContractForm c={c} onClose={() => setEditing(false)} />}
      <Facts title="البيانات" items={[{ k: 'العميل', v: c.customerName }, { k: 'الساحة', v: c.yard ?? 'كل الساحات' }, { k: 'الفترة', v: <span className="num">{day(c.from)} — {day(c.to)}</span> }, { k: 'أيام السداد', v: c.paymentDays }, { k: 'الضريبة', v: `${Math.round(c.vatRate * 100)}%` }, c.note ? { k: 'ملاحظة', v: c.note } : null]} />
      <Card title="التعرفة" flush><div className="ds-list"><DataTable className="ds-table stack" rows={c.rates} rowKey={r => r.unit} columns={[
        { key: 'u', header: 'الوحدة', sm: 'lead', render: r => r.unitLabel ?? UNIT[r.unit] }, { key: 'p', header: 'السعر اليومي', num: true, render: r => money(r.perDay) }, { key: 'f', header: 'أيام السماح', num: true, render: r => r.freeDays },
        { key: 'i', header: 'مناولة دخول', num: true, render: r => money(r.handlingIn) }, { key: 'o', header: 'مناولة خروج', num: true, render: r => money(r.handlingOut) }]} /></div></Card>
      <Card title="المخزون على العقد" flush>{d.items.length === 0 ? <EmptyState title="لا مخزون." /> : <ul className="trade-files">{d.items.map(i => <li key={i.id}><Link to={`/yards/items/${i.id}`} className="num">{i.ref}</Link> <small>{UNIT[i.unit]} × {i.qty} · {i.status === 'InYard' ? 'في الساحة' : 'خرج'} · مفوتر حتى {day(i.billedThrough)}</small></li>)}</ul>}</Card>
    </div>
  )
}

// ───────────── inventory ─────────────

const IT_X: XField[] = [
  { path: 'no', label: 'الرقم' }, { path: 'ref', label: 'الحاوية / الدفعة' }, { path: 'unitLabel', label: 'الوحدة' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'customerName', label: 'العميل' },
  { path: 'contractNo', label: 'العقد' }, { path: 'yard', label: 'الساحة' }, { path: 'zone', label: 'المنطقة' }, { path: 'slot', label: 'الموقع' }, { path: 'gateInAt', label: 'الدخول', type: 'datetime' }, { path: 'gateOutAt', label: 'الخروج', type: 'datetime' },
  { path: 'daysStored', label: 'أيام البقاء', type: 'int' }, { path: 'freeUntil', label: 'السماح حتى', type: 'date' }, { path: 'billedThrough', label: 'مفوتر حتى', type: 'date' }, { path: 'unbilledStorage', label: 'تخزين غير مفوتر', type: 'money', sum: true }, { path: 'statusLabel', label: 'الحالة' },
]

function Items({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? 'InYard'; const yard = sp.get('yard') ?? ''; const cust = sp.get('customer') ?? ''; const qtext = sp.get('q') ?? ''
  const qs = new URLSearchParams({ ...(tab !== 'all' ? { status: tab } : {}), ...(yard ? { yardId: yard } : {}), ...(cust ? { customerId: cust } : {}), ...(qtext ? { q: qtext } : {}) })
  const q = useQuery({ queryKey: ['yards', 'items', qs.toString()], queryFn: () => api<{ counts: { inYard: number; outYard: number }; rows: Item[] }>(`${API}/items?${qs}`) })
  const yards = useQuery({ queryKey: ['yards', 'yards'], queryFn: () => api<YardRow[]>(`${API}/yards`) })
  const custs = useTradeCustomers()
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  return (
    <div className="ds-stack" data-page="yards-items">
      <PageHeader title="المخزون" crumbs={[{ label: 'ساحات التخزين', to: '/yards' }]} subtitle="كل حاوية أو دفعة من دخولها إلى خروجها، بأيام السماح والتخزين غير المفوتر."
        actions={can(me, 'Yards', 'Edit') && <Button variant="primary" icon={LogIn} to="/yards/gate-in">دخول البوابة</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => set('tab', v)} items={[{ key: 'InYard', label: 'في الساحة', count: q.data?.counts.inYard }, { key: 'Out', label: 'خرج', count: q.data?.counts.outYard }, { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar">
          <input type="search" aria-label="بحث" placeholder="رقم الحاوية أو الدفعة" defaultValue={qtext} onKeyDown={e => { if (e.key === 'Enter') set('q', (e.target as HTMLInputElement).value.trim()) }} />
          <select aria-label="الساحة" value={yard} onChange={e => set('yard', e.target.value)}><option value="">كل الساحات</option>{yards.data?.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</select>
          <select aria-label="العميل" value={cust} onChange={e => set('customer', e.target.value)}><option value="">كل العملاء</option>{custs.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <span className="ds-count num">{q.data?.rows.length ?? ''}</span>
          <ExportButton title="مخزون الساحات" path={`${API}/items?${qs}`} rows="rows" columns={IT_X} filters={filterText([['الحالة', tab === 'InYard' ? 'في الساحة' : tab === 'Out' ? 'خرج' : 'الكل'], ['العميل', cust && custs.data?.find(x => x.id === cust)?.name]])} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/yards/items/${r.id}`)} rowClass={r => r.noRate ? 'flag' : undefined} rowAttrs={r => ({ 'data-ref': r.ref, 'data-status': r.status })}
          empty={<EmptyState icon={Container} title="لا مخزون." />} columns={[
            { key: 'r', header: 'الحاوية / الدفعة', sm: 'lead', render: r => <CellText strong mainNum main={r.ref} sub={`${r.unitLabel}${r.qty !== 1 ? ` × ${r.qty}` : ''} · ${r.customerName}`} /> },
            { key: 'z', header: 'المكان', render: r => <CellText main={r.yard ?? '—'} sub={[r.zone, r.slot].filter(Boolean).join(' · ')} /> },
            { key: 'i', header: 'الدخول', render: r => <CellText main={<DateCell iso={r.gateInAt} />} sub={r.inCondition === 'Damaged' ? 'تالف عند الدخول' : undefined} /> },
            { key: 'd', header: 'أيام البقاء', num: true, render: r => <CellText main={r.daysStored} sub={r.freeUntil ? `سماح حتى ${day(r.freeUntil)}` : r.noRate ? 'بلا سعر' : undefined} subNum /> },
            { key: 'u', header: 'غير مفوتر', num: true, render: r => money(r.unbilledStorage) },
            { key: 's', header: 'الحالة', render: r => <Badge tone={r.status === 'InYard' ? 'info' : 'muted'} dot>{r.statusLabel}</Badge> },
          ]} />
      </ListCard>
    </div>
  )
}

function GateIn() {
  const nav = useNavigate(); const custs = useTradeCustomers()
  const yards = useQuery({ queryKey: ['yards', 'yards'], queryFn: () => api<YardRow[]>(`${API}/yards`) })
  const [yard, setYard] = useState(''); const [unit, setUnit] = useState('Container40'); const [cust, setCust] = useState('')
  const contracts = useQuery({ queryKey: ['yards', 'contracts', 'for', cust], queryFn: () => api<Contract[]>(`${API}/contracts?customerId=${cust}&status=Active`), enabled: !!cust })
  const { busy, err, act } = useAct([['yards']])
  const zones = yards.data?.find(y => y.id === yard)?.zones.filter(z => z.isActive) ?? []
  const box = unit === 'Container20' || unit === 'Container40'
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n, b } = formOf(e)
    act(() => post<{ item: Item }>(`${API}/gate-in`, { ref: s('ref'), unit, qty: box ? 1 : n('qty'), description: s('description'), customerId: cust, contractId: s('contractId'), yardId: yard, zoneId: s('zoneId'), slot: s('slot'),
      at: s('at') ? new Date(`${s('at')}:00+03:00`).toISOString() : null, condition: s('condition'), full: b('full'), seal: s('seal'), vehicleId: null, plate: s('plate'), driverId: null, driverName: s('driverName'), tripId: null, shipmentId: null, clearanceTxnId: null, note: s('note') }),
      'سُجّل الدخول. أضف صور الحالة من صفحة الصنف.', r => r && nav(`/yards/items/${r.item.id}`))
  }
  return (
    <div className="ds-stack" data-page="yards-gate-in">
      <PageHeader title="دخول البوابة" icon={LogIn} crumbs={[{ label: 'ساحات التخزين', to: '/yards' }]} subtitle="سجّل الحاوية أو البضاعة وحالتها والشاحنة والسائق؛ يُختار عقد العميل الساري تلقائيًا إن لم تحدده." />
      <Card><form className="ds-stack" onSubmit={submit} aria-label="دخول البوابة">
        <div className="sg-form">
          <Field label="العميل" required><select required value={cust} onChange={e => setCust(e.target.value)}><option value="">اختر</option>{custs.data?.map(c => <option key={c.id} value={c.id}>{c.name}{c.site ? ` — ${c.site}` : ''}</option>)}</select></Field>
          <Field label="العقد"><select name="contractId" defaultValue=""><option value="">تلقائي (العقد الساري)</option>{contracts.data?.map(c => <option key={c.id} value={c.id}>{c.no}</option>)}</select></Field>
          <Field label="الساحة" required><select required value={yard} onChange={e => setYard(e.target.value)}><option value="">اختر</option>{yards.data?.filter(y => y.isActive).map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</select></Field>
          <Field label="المنطقة"><select name="zoneId" defaultValue=""><option value="">بدون</option>{zones.map(z => <option key={z.id} value={z.id}>{z.code} · {z.name} (متاح {z.free})</option>)}</select></Field>
          <Field label="الموقع"><input name="slot" maxLength={20} dir="ltr" /></Field>
          <Field label="الوحدة"><select value={unit} onChange={e => setUnit(e.target.value)}>{Object.entries(UNIT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label={box ? 'رقم الحاوية' : 'مرجع الدفعة'} required><input name="ref" required maxLength={40} dir="ltr" /></Field>
          {!box && <Field label="الكمية" required><input name="qty" type="number" min={0.001} step="any" required /></Field>}
          <Field label="الختم"><input name="seal" maxLength={30} dir="ltr" /></Field>
          <Field label="الحالة"><select name="condition" defaultValue="Sound"><option value="Sound">سليمة</option><option value="Damaged">تالفة</option></select></Field>
          <Field label="وقت الدخول"><input name="at" type="datetime-local" /></Field>
          <Field label="لوحة الشاحنة"><input name="plate" maxLength={20} /></Field>
          <Field label="السائق"><input name="driverName" maxLength={100} /></Field>
        </div>
        {box && <label className="row"><input type="checkbox" name="full" defaultChecked /> ممتلئة</label>}
        <Field label="الوصف"><input name="description" maxLength={300} /></Field>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" icon={LogIn} loading={busy}>تسجيل الدخول</Button></div>
      </form></Card>
    </div>
  )
}

interface ItemDetail {
  item: Item; moves: { id: string; type: string; typeLabel: string; at: string; from?: string; to?: string; slot?: string; condition?: string; plate?: string; driverName?: string; note?: string; by?: string }[]
  invoices: { id: string; no: string; status: string; statusLabel: string; date?: string; lines: { serviceType: string; description: string; from?: string; to?: string; days?: number; net: number }[] }[]
  files: FileRow[]; can: { edit: boolean }
}
function ItemView() {
  const { id } = useParams()
  const key = ['yards', 'item', id!]
  const q = useQuery({ queryKey: key, queryFn: () => api<ItemDetail>(`${API}/items/${id}`) })
  const yards = useQuery({ queryKey: ['yards', 'yards'], queryFn: () => api<YardRow[]>(`${API}/yards`) })
  const { busy, err, act } = useAct([['yards']])
  const [mode, setMode] = useState<'' | 'out' | 'move'>('')
  const d = q.data, it = d?.item
  if (!d || !it) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  const zones = yards.data?.find(y => y.id === it.yardId)?.zones.filter(z => z.isActive) ?? []
  return (
    <div className="ds-stack" data-page="yards-item" data-status={it.status} data-ref={it.ref}>
      <PageHeader title={<><span className="num">{it.ref}</span></>} crumbs={[{ label: 'ساحات التخزين', to: '/yards' }, { label: 'المخزون', to: '/yards/items' }]} subtitle={`${it.unitLabel}${it.qty !== 1 ? ` × ${it.qty}` : ''} · ${it.customerName}`}
        chips={<><Badge tone={it.status === 'InYard' ? 'info' : 'muted'} dot>{it.statusLabel}</Badge><span className="num">{it.no}</span></>}
        actions={<>{d.can.edit && <><Button variant="primary" icon={LogOut} onClick={() => setMode('out')}>خروج</Button><Button icon={ArrowLeftRight} onClick={() => setMode('move')}>نقل</Button></>}
          <DocExport compact title="صنف في الساحة" no={it.no} path={`${API}/items/${id}`} data={d as never} fields={IT_X.map(c => ({ ...c, path: `item.${c.path}`, sum: undefined }))} date={it.gateInAt}
            sheets={[{ name: 'الحركات', rows: 'moves', columns: [{ path: 'typeLabel', label: 'الحركة' }, { path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'from', label: 'من' }, { path: 'to', label: 'إلى' }, { path: 'condition', label: 'الحالة', map: { Sound: 'سليمة', Damaged: 'تالفة' } }, { path: 'plate', label: 'الشاحنة' }, { path: 'driverName', label: 'السائق' }] }]} /></>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {it.noRate && <Alert tone="warn">لا سعر لهذه الوحدة في عقد العميل؛ لن تدخل في الفوترة حتى يُضاف عقد بسعرها.</Alert>}
      {mode === 'out' && <Card title="خروج من الساحة"><form className="sg-form" aria-label="خروج" onSubmit={e => { e.preventDefault(); const { s } = formOf(e)
        act(() => post(`${API}/items/${id}/gate-out`, { at: s('at') ? new Date(`${s('at')}:00+03:00`).toISOString() : null, condition: s('condition'), vehicleId: null, plate: s('plate'), driverId: null, driverName: s('driverName'), tripId: null, note: s('note') }), 'سُجّل الخروج.', () => setMode('')) }}>
        <Field label="الوقت"><input name="at" type="datetime-local" /></Field><Field label="الحالة"><select name="condition"><option value="Sound">سليمة</option><option value="Damaged">تالفة</option></select></Field>
        <Field label="لوحة الشاحنة"><input name="plate" maxLength={20} /></Field><Field label="السائق"><input name="driverName" maxLength={100} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        <Button type="submit" variant="primary" loading={busy}>تسجيل الخروج</Button></form></Card>}
      {mode === 'move' && <Card title="نقل بين المناطق"><form className="sg-form" aria-label="نقل" onSubmit={e => { e.preventDefault(); const { s } = formOf(e); act(() => post(`${API}/items/${id}/move`, { zoneId: s('zoneId'), slot: s('slot'), note: s('note') }), 'نُقل.', () => setMode('')) }}>
        <Field label="المنطقة" required><select name="zoneId" required defaultValue="">{[<option key="" value="">اختر</option>, ...zones.map(z => <option key={z.id} value={z.id}>{z.code} · {z.name} (متاح {z.free})</option>)]}</select></Field>
        <Field label="الموقع"><input name="slot" maxLength={20} dir="ltr" /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        <Button type="submit" variant="primary" loading={busy}>نقل</Button></form></Card>}
      <StatStrip label="التخزين" min={140}>
        <StatTile label="أيام البقاء" value={it.daysStored} data-k="days" /><StatTile label="السماح حتى" value={day(it.freeUntil)} data-k="free" />
        <StatTile label="السعر اليومي" value={money(it.perDay)} data-k="rate" /><StatTile label="مفوتر حتى" value={day(it.billedThrough)} data-k="billed" />
        <StatTile label="تخزين غير مفوتر" value={money(it.unbilledStorage)} tone={it.unbilledStorage ? 'warn' : ''} data-k="unbilled" />
      </StatStrip>
      <Facts title="البيانات" items={[
        { k: 'الساحة / المنطقة', v: [it.yard, it.zone, it.slot].filter(Boolean).join(' · ') }, { k: 'العقد', v: it.contractId ? <Link to={`/yards/contracts/${it.contractId}`}>{it.contractNo}</Link> : '—' },
        { k: 'الدخول', v: <><DateCell iso={it.gateInAt} /> · {it.inCondition === 'Damaged' ? 'تالفة' : 'سليمة'}{it.full ? ' · ممتلئة' : ''}</> }, it.gateOutAt ? { k: 'الخروج', v: <><DateCell iso={it.gateOutAt} /> · {it.outCondition === 'Damaged' ? 'تالفة' : 'سليمة'}</> } : null,
        { k: 'الختم', v: it.seal ?? '—' }, { k: 'الوصف', v: it.description ?? '—' },
        it.shipmentId ? { k: 'الشحنة', v: <Link to={`/shipping/shipments/${it.shipmentId}`}>فتح الشحنة</Link> } : null, it.clearanceTxnId ? { k: 'التخليص', v: <Link to={`/customs/txns/${it.clearanceTxnId}`}>فتح المعاملة</Link> } : null,
      ]} />
      <Card title="الحركات" flush><div className="ds-list"><DataTable className="ds-table stack" rows={d.moves} rowKey={m => m.id} rowAttrs={m => ({ 'data-move': m.type })} columns={[
        { key: 't', header: 'الحركة', sm: 'lead', render: m => <CellText strong main={m.typeLabel} sub={m.note} /> }, { key: 'a', header: 'الوقت', render: m => <CellText main={<DateCell iso={m.at} />} sub={m.by} /> },
        { key: 'z', header: 'من / إلى', render: m => [m.from, m.to].filter(Boolean).join(' ← ') || '—' }, { key: 'c', header: 'الحالة', render: m => m.condition === 'Damaged' ? <Badge tone="crit">تالفة</Badge> : m.condition ? 'سليمة' : '' },
        { key: 'v', header: 'الشاحنة / السائق', render: m => [m.plate, m.driverName].filter(Boolean).join(' · ') }]} /></div></Card>
      <Card title="الفوترة" flush>{d.invoices.length === 0 ? <EmptyState title="لم يُفوتر بعد." /> : <ul className="trade-files">{d.invoices.map(i => <li key={i.id}><Link to={`/trade/invoices/${i.id}`} className="num">{i.no}</Link> <small>{i.statusLabel} · {i.lines.map(l => `${l.description} = ${money(l.net)}`).join(' · ')}</small></li>)}</ul>}</Card>
      <FilesCard ownerType="yarditem" ownerId={it.id} files={d.files} canEdit={d.can.edit || can(undefined, 'Yards', 'Edit')} invalidate={[key]} title="صور البوابة والحالة" kinds={['دخول', 'خروج', 'تلف', 'ختم']} />
    </div>
  )
}

// ───────────── billing ─────────────

interface Preview { to: string; customers: { customerId: string; customer: string; items: number; net: number; vat: number; total: number; lines: { serviceType: string; description: string; refNo: string; qty: number; rate: number; net: number; vat: number; from?: string; to?: string; days?: number }[] }[]; noRate: { id: string; no: string; ref: string; customerName: string; unitLabel: string }[] }
function Billing({ me }: { me?: Me }) {
  const [to, setTo] = useState(ksaToday()); const [cust, setCust] = useState(''); const nav = useNavigate()
  const custs = useTradeCustomers()
  const qs = new URLSearchParams({ to, ...(cust ? { customerId: cust } : {}) })
  const q = useQuery({ queryKey: ['yards', 'billing', qs.toString()], queryFn: () => api<Preview>(`${API}/billing/preview?${qs}`) })
  const { busy, err, act } = useAct([['yards'], ['trade']])
  const [made, setMade] = useState<{ id: string; no: string; customer: string; total: number }[] | null>(null)
  const total = q.data?.customers.reduce((s, c) => s + c.total, 0) ?? 0
  return (
    <div className="ds-stack" data-page="yards-billing">
      <PageHeader title="فوترة التخزين الدورية" crumbs={[{ label: 'ساحات التخزين', to: '/yards' }]} subtitle="لكل عميل فاتورة مسودة حتى اليوم المختار: مناولة الدخول مرة، التخزين بعد أيام السماح من اليوم التالي لآخر فوترة، ومناولة الخروج بعد الخروج. لا يُفوتر يوم مرتين."
        actions={can(me, 'Yards', 'Edit') && <Button variant="primary" icon={ReceiptText} disabled={!q.data?.customers.length} loading={busy} onClick={() => act(() => post<{ invoices: { id: string; no: string; customer: string; total: number }[] }>(`${API}/billing/run`, { to, customerId: cust || null, note: null }), 'أُنشئت الفواتير المسودة.', r => setMade(r?.invoices ?? []))}>إنشاء الفواتير</Button>} />
      <div className="ds-toolbar sg-toolbar"><label>حتى <input type="date" value={to} max={ksaToday()} onChange={e => setTo(e.target.value)} /></label>
        <select aria-label="العميل" value={cust} onChange={e => setCust(e.target.value)}><option value="">كل العملاء</option>{custs.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {made && <Alert tone="ok">أُنشئت {made.length} فاتورة: {made.map(m => <Link key={m.id} to={`/trade/invoices/${m.id}`} className="num">{m.no} </Link>)} — تُعتمد من صفحة كل فاتورة.</Alert>}
      <StatStrip label="المعاينة" min={150}><StatTile label="العملاء" value={q.data?.customers.length ?? '—'} data-k="customers" /><StatTile label="الإجمالي بالضريبة" value={money(total)} data-k="total" />
        <StatTile label="بلا سعر" value={q.data?.noRate.length ?? '—'} tone={q.data?.noRate.length ? 'warn' : ''} data-k="norate" /></StatStrip>
      {q.isLoading && <Skeleton lines={5} h={16} />}
      {q.data?.customers.length === 0 && <EmptyState icon={ReceiptText} title="لا شيء للفوترة حتى هذا اليوم." />}
      {q.data?.customers.map(c => (
        <Card key={c.customerId} title={c.customer} sub={`${c.items} صنف · الصافي ${money(c.net)} · الضريبة ${money(c.vat)} · الإجمالي ${money(c.total)}`} flush data-customer={c.customer}
          actions={<ExportButton title={`معاينة فوترة ${c.customer}`} path={`${API}/billing/preview?to=${to}&customerId=${c.customerId}`} rows="customers[].lines[]" columns={[{ path: 'refNo', label: 'الصنف' }, { path: 'description', label: 'البيان' }, { path: 'qty', label: 'الكمية', type: 'number' }, { path: 'rate', label: 'السعر', type: 'money' }, { path: 'net', label: 'الصافي', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }]} />}>
          <div className="ds-list"><DataTable className="ds-table stack" rows={c.lines} rowKey={(l, i) => `${l.refNo}-${l.serviceType}-${i}`} rowAttrs={l => ({ 'data-line': l.serviceType })} columns={[
            { key: 'd', header: 'البيان', sm: 'lead', render: l => <CellText main={l.description} sub={l.refNo} /> }, { key: 'q', header: 'الكمية', num: true, render: l => l.qty },
            { key: 'r', header: 'السعر', num: true, render: l => money(l.rate) }, { key: 'n', header: 'الصافي', num: true, render: l => money(l.net) }, { key: 'v', header: 'الضريبة', num: true, render: l => money(l.vat) }]} /></div>
        </Card>))}
      {q.data && q.data.noRate.length > 0 && <Card title="في الساحة بلا سعر في العقد"><ul className="trade-files">{q.data.noRate.map(i => <li key={i.id}><Link to={`/yards/items/${i.id}`} className="num">{i.ref}</Link> <small>{i.customerName} · {i.unitLabel}</small></li>)}</ul></Card>}
      {made === null && <Button variant="quiet" onClick={() => nav('/yards/invoices')}>فواتير التخزين ←</Button>}
    </div>
  )
}
