// «الشحن الدولي» (docs/TRADE.md): shipments sea FCL / LCL, air and land — booking, route, containers, cargo, documents, milestones, buy and sell
// charges and profitability, links to the clearance transaction and the inland trips, the shipping invoice, reports by status / customer / lane.
import { useState, type FormEvent } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Anchor, BadgeDollarSign, BookOpen, ChartPie, Flag, Link2, Plane, Plus, ReceiptText, Scale, Ship, Tags } from 'lucide-react'
import { api, can, post, type Me } from '../../api'
import { Alert, Badge, Button, Card, CellText, DataTable, DateCell, DocExport, EmptyState, ExportButton, Field, ListCard, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusTabs, filterText, type XField } from '../../ds'
import {
  BalancesPage, ChargesCard, EditBtn, EventsPage, Facts, FilesCard, InvoicesPage, LookupSelect, LookupsPage, ModuleHome, OpeningsPage, ProfitTiles, ReportPage, StatementPage,
  day, formOf, money, useAct, useLookups, useTradeCustomers, type Charge, type FileRow, type Profit, type ReportDef, type ScreenGroups,
} from './kit'
import { ContainersEditor, type Box } from './Customs'

const API = '/api/shipping'
const STATUS: Record<string, string> = { Draft: 'مسودة', Booked: 'محجوزة', InTransit: 'في الطريق', Arrived: 'وصلت', Delivered: 'سُلّمت', Closed: 'مغلقة', Cancelled: 'ملغاة' }
const MODE: Record<string, string> = { SeaFcl: 'بحري FCL', SeaLcl: 'بحري LCL', Air: 'جوي', Land: 'بري' }
const MS: Record<string, string> = { BookingConfirmed: 'تأكيد الحجز', CargoReceived: 'استلام البضاعة', Loaded: 'التحميل', Departed: 'المغادرة', Transshipment: 'المسافنة', Arrived: 'الوصول', Discharged: 'التفريغ', CustomsCleared: 'التخليص', OutForDelivery: 'خرجت للتسليم', Delivered: 'التسليم' }
const DOCS: Record<string, string> = { BillOfLading: 'بوليصة الشحن', AirWaybill: 'بوليصة جوية', CommercialInvoice: 'الفاتورة التجارية', PackingList: 'قائمة التعبئة', CertificateOfOrigin: 'شهادة المنشأ', Insurance: 'التأمين', Other: 'أخرى' }
const tone = (s: string) => s === 'Delivered' || s === 'Closed' ? 'ok' : s === 'Cancelled' ? 'muted' : s === 'InTransit' ? 'warn' : 'info'

interface Shp {
  id: string; no: string; mode: string; modeLabel: string; direction: string; directionLabel: string; customerId: string; customerName: string; shipper?: string; consignee?: string
  originPortId?: string; origin?: string; destPortId?: string; destination?: string; lane: string; lineId?: string; line?: string; agentId?: string; agent?: string; bookingNo?: string; bookingDate?: string
  mblNo?: string; hblNo?: string; vessel?: string; voyage?: string; incoterm?: string; etd?: string; eta?: string; atd?: string; ata?: string; late: boolean; status: string; statusLabel: string; lastMilestone?: string
  containers: Box[]; containerCount: number; teu: number; cargo: { description: string; packages: number; packageType?: string; weightKg?: number; cbm?: number; hsCode?: string }[]; packages: number; weightKg: number; cbm: number
  documents: { type: string; no: string; date?: string; note?: string }[]; clearanceTxnId?: string; clearanceNo?: string; clearanceStage?: string; tripIds: string[]; note?: string; createdAt: string; profit?: Profit | null
}

export default function Shipping({ me }: { me?: Me }) {
  return (
    <Routes>
      <Route index element={<Home me={me} />} />
      <Route path="shipments" element={<Shipments me={me} />} />
      <Route path="shipments/:id" element={<ShipmentView />} />
      <Route path="invoices" element={<InvoicesPage module="shipping" back="الشحن الدولي" />} />
      <Route path="statement" element={<StatementPage module="shipping" back="الشحن الدولي" />} />
      <Route path="balances" element={<BalancesPage module="shipping" back="الشحن الدولي" />} />
      <Route path="openings" element={<OpeningsPage module="shipping" back="الشحن الدولي" />} />
      <Route path="events" element={<EventsPage module="shipping" back="الشحن الدولي" />} />
      <Route path="lookups" element={<LookupsPage module="shipping" title="بيانات الشحن الأساسية" back="الشحن الدولي" />} />
      <Route path="reports/:name?" element={<ReportPage module="shipping" api={`${API}/reports`} reports={REPORTS} back="الشحن الدولي" rowLink={r => r.id && String(r.no ?? '').startsWith('SH') ? `/shipping/shipments/${r.id}` : undefined} />} />
    </Routes>
  )
}

const REPORTS: ReportDef[] = [
  { name: 'status', title: 'الشحنات حسب الحالة', text: 'العدد وTEU حسب الحالة ونوع الشحن.', period: true },
  { name: 'customer', title: 'الشحنات حسب العميل', text: 'الشحنات وTEU والإيراد والتكلفة والربح لكل عميل.', period: true },
  { name: 'lane', title: 'الشحنات حسب المسار', text: 'من ميناء إلى ميناء: العدد والربحية.', period: true },
  { name: 'profit', title: 'ربحية الشحنات', text: 'إيراد البيع وتكلفة الشراء والربح لكل شحنة، وغير المفوتر.', period: true },
]

function Home({ me }: { me?: Me }) {
  const q = useQuery({ queryKey: ['shipping', 'list', 'home'], queryFn: () => api<{ counts: Record<string, number>; rows: Shp[] }>(`${API}/shipments?open=true`) })
  const c = q.data?.counts ?? {}
  const groups: ScreenGroups = [
    ['البيانات الأساسية', [
      { to: '/shipping/lookups?kind=trade.port', label: 'الموانئ والمطارات والمنافذ', icon: Anchor },
      { to: '/shipping/lookups?kind=shipping.line', label: 'الخطوط الملاحية وشركات الطيران', icon: Ship },
      { to: '/shipping/lookups?kind=trade.agent', label: 'الوكلاء', icon: Flag },
      { to: '/shipping/lookups?kind=shipping.charge', label: 'بنود الشحن', icon: Tags, text: 'أجور الشحن، رسوم المنشأ والوصول' },
      { to: '/shipping/openings', label: 'الأرصدة الافتتاحية', icon: Scale },
    ]],
    ['الإدخالات اليومية', [
      { to: '/shipping/shipments', label: 'الشحنات والحجوزات', icon: Ship, text: 'بحري، جوي، بري' },
      { to: '/shipping/invoices', label: 'فواتير الشحن', icon: ReceiptText },
    ]],
    ['التقارير', [...REPORTS.map(r => ({ to: `/shipping/reports/${r.name}`, label: r.title, icon: ChartPie, text: r.text })),
      { to: '/shipping/statement', label: 'كشف حساب عميل', icon: BookOpen }, { to: '/shipping/balances', label: 'أرصدة العملاء', icon: Scale }]],
    ['الإعدادات', [{ to: '/shipping/events', label: 'الأحداث المحاسبية', icon: BadgeDollarSign }, { to: '/modules', label: 'تفعيل الوحدة', icon: Flag, show: can(me, 'Users') }]],
  ]
  return <ModuleHome module="shipping" title="الشحن الدولي" icon={Plane} subtitle="الحجز والمسار والحاويات والمراحل، والبيع والشراء والربحية لكل شحنة." groups={groups} tiles={
    <StatStrip label="ملخص" min={150}>
      <StatTile label="محجوزة" value={c.Booked ?? '—'} to="/shipping/shipments?tab=Booked" data-k="booked" />
      <StatTile label="في الطريق" value={c.InTransit ?? '—'} to="/shipping/shipments?tab=InTransit" data-k="transit" />
      <StatTile label="وصلت" value={c.Arrived ?? '—'} to="/shipping/shipments?tab=Arrived" data-k="arrived" />
      <StatTile label="متأخرة عن الوصول" value={q.data?.rows.filter(r => r.late).length ?? '—'} tone={q.data?.rows.some(r => r.late) ? 'crit' : ''} data-k="late" />
    </StatStrip>} />
}

const SH_X: XField[] = [
  { path: 'no', label: 'الشحنة' }, { path: 'modeLabel', label: 'النوع' }, { path: 'directionLabel', label: 'الاتجاه' }, { path: 'customerName', label: 'العميل' }, { path: 'origin', label: 'من' }, { path: 'destination', label: 'إلى' },
  { path: 'line', label: 'الخط' }, { path: 'bookingNo', label: 'الحجز' }, { path: 'mblNo', label: 'البوليصة' }, { path: 'vessel', label: 'السفينة' }, { path: 'etd', label: 'الإقلاع', type: 'date' }, { path: 'eta', label: 'الوصول', type: 'date' },
  { path: 'containerCount', label: 'الحاويات', type: 'int', sum: true }, { path: 'teu', label: 'TEU', type: 'number', sum: true }, { path: 'weightKg', label: 'الوزن', type: 'number', sum: true }, { path: 'statusLabel', label: 'الحالة' },
  { path: 'profit.revenue', label: 'الإيراد', type: 'money', sum: true }, { path: 'profit.cost', label: 'التكلفة', type: 'money', sum: true }, { path: 'profit.profit', label: 'الربح', type: 'money', sum: true },
]

function Shipments({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? 'open'; const mode = sp.get('mode') ?? ''; const cust = sp.get('customer') ?? ''; const qtext = sp.get('q') ?? ''
  const qs = new URLSearchParams({ ...(tab === 'open' ? { open: 'true' } : tab !== 'all' ? { status: tab } : {}), ...(mode ? { mode } : {}), ...(cust ? { customerId: cust } : {}), ...(qtext ? { q: qtext } : {}) })
  const q = useQuery({ queryKey: ['shipping', 'list', qs.toString()], queryFn: () => api<{ counts: Record<string, number>; rows: Shp[] }>(`${API}/shipments?${qs}`) })
  const custs = useTradeCustomers()
  const [adding, setAdding] = useState(false)
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const c = q.data?.counts ?? {}
  return (
    <div className="ds-stack" data-page="shipping-list">
      <PageHeader title="الشحنات" crumbs={[{ label: 'الشحن الدولي', to: '/shipping' }]} subtitle="الحالة تتبع المراحل الفعلية: تأكيد الحجز ← المغادرة ← الوصول ← التسليم."
        actions={can(me, 'Shipping', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>شحنة</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => set('tab', v)} items={[{ key: 'open', label: 'الجارية' }, ...['Draft', 'Booked', 'InTransit', 'Arrived', 'Delivered', 'Closed', 'Cancelled'].map(s => ({ key: s, label: STATUS[s], count: c[s] })), { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar">
          <input type="search" aria-label="بحث" placeholder="الرقم أو الحجز أو البوليصة" defaultValue={qtext} onKeyDown={e => { if (e.key === 'Enter') set('q', (e.target as HTMLInputElement).value.trim()) }} />
          <select aria-label="النوع" value={mode} onChange={e => set('mode', e.target.value)}><option value="">كل الأنواع</option>{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select aria-label="العميل" value={cust} onChange={e => set('customer', e.target.value)}><option value="">كل العملاء</option>{custs.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <span className="ds-count num">{q.data?.rows.length ?? ''}</span>
          <ExportButton title="الشحنات" path={`${API}/shipments?${qs}`} rows="rows" columns={SH_X} filters={filterText([['الحالة', STATUS[tab] ?? tab], ['النوع', MODE[mode]], ['العميل', cust && custs.data?.find(x => x.id === cust)?.name]])} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/shipping/shipments/${r.id}`)} rowClass={r => r.late ? 'flag' : undefined} rowAttrs={r => ({ 'data-no': r.no, 'data-status': r.status })}
          empty={<EmptyState icon={Ship} title="لا شحنات." />} columns={[
            { key: 'n', header: 'الشحنة', sm: 'lead', render: r => <CellText strong mainNum main={r.no} sub={`${r.customerName} · ${r.modeLabel}`} /> },
            { key: 'l', header: 'المسار', render: r => <CellText main={r.lane} sub={[r.line, r.vessel].filter(Boolean).join(' · ')} /> },
            { key: 'b', header: 'الحجز / البوليصة', render: r => <CellText mainNum subNum main={r.bookingNo ?? '—'} sub={r.mblNo} /> },
            { key: 'd', header: 'الإقلاع / الوصول', render: r => <CellText mainNum subNum main={day(r.etd)} sub={<span className={r.late ? 'sg-bad' : ''}>{day(r.eta)}</span>} /> },
            { key: 'c', header: 'TEU', num: true, render: r => r.teu || r.packages },
            { key: 's', header: 'الحالة', render: r => <CellText main={<Badge tone={tone(r.status)} dot>{r.statusLabel}</Badge>} sub={r.lastMilestone} /> },
            { key: 'p', header: 'الربح', num: true, render: r => r.profit ? money(r.profit.profit) : '—' },
          ]} />
      </ListCard>
      {adding && <ShipmentForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function ShipmentForm({ s, onClose }: { s?: Shp; onClose: () => void }) {
  const custs = useTradeCustomers(); const lk = useLookups('shipping'); const nav = useNavigate()
  const [boxes, setBoxes] = useState<Box[]>(s?.containers.map(c => ({ ...c })) ?? [])
  const [cargo, setCargo] = useState(s?.cargo.map(c => ({ ...c })) ?? [{ description: '', packages: 0, packageType: '', weightKg: undefined as number | undefined, cbm: undefined as number | undefined, hsCode: '' }])
  const [docs, setDocs] = useState(s?.documents.map(d => ({ ...d })) ?? [])
  const { busy, err, act } = useAct([['shipping']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s: v } = formOf(e)
    const body = { mode: v('mode'), direction: v('direction'), customerId: v('customerId'), shipper: v('shipper'), consignee: v('consignee'), originPortId: v('originPortId'), destPortId: v('destPortId'), lineId: v('lineId'), agentId: v('agentId'),
      bookingNo: v('bookingNo'), bookingDate: v('bookingDate'), mblNo: v('mblNo'), hblNo: v('hblNo'), vessel: v('vessel'), voyage: v('voyage'), incoterm: v('incoterm'), etd: v('etd'), eta: v('eta'),
      containers: boxes.filter(b => b.no.trim()), cargo: cargo.filter(c => c.description.trim()).map(c => ({ ...c, packages: Number(c.packages) || 0 })), documents: docs.filter(d => d.no.trim()), note: v('note') }
    act(() => s ? api<{ shipment: Shp }>(`${API}/shipments/${s.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{ shipment: Shp }>(`${API}/shipments`, body), 'حُفظت الشحنة.', r => { onClose(); if (!s && r) nav(`/shipping/shipments/${r.shipment.id}`) })
  }
  const updC = (i: number, k: string, val: string) => setCargo(cargo.map((c, j) => j === i ? { ...c, [k]: k === 'packages' || k === 'weightKg' || k === 'cbm' ? (val ? Number(val) : undefined) : val } : c))
  return (
    <Modal open onClose={onClose} title={s ? `تعديل ${s.no}` : 'شحنة جديدة'} width={820}>
      <form className="ds-stack" onSubmit={submit} aria-label="شحنة">
        <div className="sg-form">
          <Field label="النوع"><select name="mode" defaultValue={s?.mode ?? 'SeaFcl'}>{Object.entries(MODE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="الاتجاه"><select name="direction" defaultValue={s?.direction ?? 'Import'}><option value="Import">استيراد</option><option value="Export">تصدير</option><option value="CrossTrade">عبور</option></select></Field>
          <LookupSelect name="customerId" label="العميل" required empty="اختر" rows={custs.data ?? []} value={s?.customerId} />
          <Field label="الشاحن"><input name="shipper" maxLength={150} defaultValue={s?.shipper} /></Field>
          <Field label="المرسل إليه"><input name="consignee" maxLength={150} defaultValue={s?.consignee} /></Field>
          <LookupSelect name="originPortId" label="ميناء الشحن" rows={lk.of('trade.port')} value={s?.originPortId} />
          <LookupSelect name="destPortId" label="ميناء الوصول" rows={lk.of('trade.port')} value={s?.destPortId} />
          <LookupSelect name="lineId" label="الخط / الناقل" rows={lk.of('shipping.line')} value={s?.lineId} />
          <LookupSelect name="agentId" label="الوكيل" rows={lk.of('trade.agent')} value={s?.agentId} />
          <Field label="رقم الحجز"><input name="bookingNo" maxLength={40} defaultValue={s?.bookingNo} dir="ltr" /></Field>
          <Field label="تاريخ الحجز"><input name="bookingDate" type="date" defaultValue={s?.bookingDate} /></Field>
          <Field label="البوليصة الرئيسية"><input name="mblNo" maxLength={40} defaultValue={s?.mblNo} dir="ltr" /></Field>
          <Field label="بوليصة الوكيل"><input name="hblNo" maxLength={40} defaultValue={s?.hblNo} dir="ltr" /></Field>
          <Field label="السفينة / الرحلة"><input name="vessel" maxLength={80} defaultValue={s?.vessel} dir="ltr" /></Field>
          <Field label="رقم الرحلة"><input name="voyage" maxLength={30} defaultValue={s?.voyage} dir="ltr" /></Field>
          <Field label="شرط التسليم"><select name="incoterm" defaultValue={s?.incoterm ?? ''}><option value="">—</option>{['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'].map(x => <option key={x}>{x}</option>)}</select></Field>
          <Field label="الإقلاع المتوقع"><input name="etd" type="date" defaultValue={s?.etd} /></Field>
          <Field label="الوصول المتوقع"><input name="eta" type="date" defaultValue={s?.eta} /></Field>
        </div>
        <ContainersEditor boxes={boxes} setBoxes={setBoxes} />
        <Card title="البضاعة" actions={<Button size="sm" icon={Plus} onClick={() => setCargo([...cargo, { description: '', packages: 0, packageType: '', weightKg: undefined, cbm: undefined, hsCode: '' }])}>صنف</Button>}>
          {cargo.map((c, i) => <div key={i} className="sg-form trade-line">
            <Field label="الوصف"><input value={c.description} onChange={e => updC(i, 'description', e.target.value)} maxLength={300} /></Field>
            <Field label="الطرود"><input type="number" min={0} value={c.packages ?? ''} onChange={e => updC(i, 'packages', e.target.value)} /></Field>
            <Field label="نوع العبوة"><input value={c.packageType ?? ''} onChange={e => updC(i, 'packageType', e.target.value)} maxLength={30} /></Field>
            <Field label="الوزن كجم"><input type="number" min={0} step="any" value={c.weightKg ?? ''} onChange={e => updC(i, 'weightKg', e.target.value)} /></Field>
            <Field label="م³"><input type="number" min={0} step="any" value={c.cbm ?? ''} onChange={e => updC(i, 'cbm', e.target.value)} /></Field>
            <Field label="HS"><input value={c.hsCode ?? ''} onChange={e => updC(i, 'hsCode', e.target.value)} maxLength={20} dir="ltr" /></Field>
          </div>)}
        </Card>
        <Card title="المستندات" actions={<Button size="sm" icon={Plus} onClick={() => setDocs([...docs, { type: 'BillOfLading', no: '' }])}>مستند</Button>}>
          {docs.length === 0 ? <small className="sub">لا مستندات.</small> : docs.map((d, i) => <div key={i} className="sg-form trade-line">
            <Field label="النوع"><select value={d.type} onChange={e => setDocs(docs.map((x, j) => j === i ? { ...x, type: e.target.value } : x))}>{Object.entries(DOCS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="الرقم"><input value={d.no} onChange={e => setDocs(docs.map((x, j) => j === i ? { ...x, no: e.target.value } : x))} maxLength={60} dir="ltr" /></Field>
            <Field label="التاريخ"><input type="date" value={d.date ?? ''} onChange={e => setDocs(docs.map((x, j) => j === i ? { ...x, date: e.target.value || undefined } : x))} /></Field>
            <Button size="sm" variant="quiet" onClick={() => setDocs(docs.filter((_, j) => j !== i))}>حذف</Button></div>)}
        </Card>
        <Field label="ملاحظة"><input name="note" maxLength={1000} defaultValue={s?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

interface Detail {
  shipment: Shp; trips: { id: string; no: string; status: string }[]; yardItems: { id: string; no: string; ref: string; status: string }[]
  milestones: { id: string; code: string; label: string; planned?: string; actual?: string; location?: string; note?: string; by?: string }[]
  charges: Charge[]; invoices: { id: string; no: string; status: string; statusLabel: string; total: number; paid: number }[]; files: FileRow[]
  can: { edit: boolean; invoice: boolean; approve: boolean }
}

function ShipmentView() {
  const { id } = useParams(); const nav = useNavigate()
  const key = ['shipping', 'shipment', id!]
  const q = useQuery({ queryKey: key, queryFn: () => api<Detail>(`${API}/shipments/${id}`) })
  const { busy, err, act } = useAct([['shipping'], ['trade']])
  const [mode, setMode] = useState<'' | 'edit' | 'ms' | 'link' | 'status'>('')
  const d = q.data, s = d?.shipment
  if (!d || !s) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={10} h={18} />
  const iso = (v: string | null) => v ? new Date(`${v}:00+03:00`).toISOString() : null
  return (
    <div className="ds-stack" data-page="shipping-shipment" data-status={s.status} data-no={s.no}>
      <PageHeader title={<>شحنة <span className="num">{s.no}</span></>} crumbs={[{ label: 'الشحن الدولي', to: '/shipping' }, { label: 'الشحنات', to: '/shipping/shipments' }]}
        subtitle={`${s.customerName} · ${s.modeLabel} · ${s.lane}`} chips={<Badge tone={tone(s.status)} dot>{s.statusLabel}</Badge>}
        actions={<>
          {d.can.edit && <Button variant="primary" icon={Flag} onClick={() => setMode('ms')}>مرحلة</Button>}
          {d.can.invoice && <Button icon={ReceiptText} loading={busy} onClick={() => act(() => post<{ id: string }>(`${API}/shipments/${id}/invoice`, { note: null }), 'أُنشئت فاتورة مسودة.', r => r && nav(`/trade/invoices/${r.id}`))}>فاتورة</Button>}
          {d.can.edit && <Button variant="quiet" icon={Link2} onClick={() => setMode('link')}>ربط</Button>}
          {d.can.edit && <Button variant="quiet" onClick={() => setMode('status')}>إغلاق / إلغاء</Button>}
          {d.can.edit && <EditBtn onClick={() => setMode('edit')} />}
          <DocExport compact title="شحنة" no={s.no} path={`${API}/shipments/${id}`} data={d as never} fields={SH_X.map(c => ({ ...c, path: `shipment.${c.path}`, sum: undefined }))} date={s.createdAt}
            sheets={[{ name: 'الحاويات', rows: 'shipment.containers', columns: [{ path: 'no', label: 'الحاوية' }, { path: 'size', label: 'الحجم' }, { path: 'type', label: 'النوع' }, { path: 'seal', label: 'الختم' }] },
              { name: 'المراحل', rows: 'milestones', columns: [{ path: 'label', label: 'المرحلة' }, { path: 'planned', label: 'المخطط', type: 'datetime' }, { path: 'actual', label: 'الفعلي', type: 'datetime' }, { path: 'location', label: 'الموقع' }] },
              { name: 'البنود', rows: 'charges', columns: [{ path: 'sideLabel', label: 'النوع' }, { path: 'name', label: 'البند' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'vendorName', label: 'المورد' }, { path: 'statusLabel', label: 'الحالة' }] }]} />
        </>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {s.late && <Alert tone="crit">تجاوزت الشحنة موعد الوصول المتوقع ولم يُسجّل وصولها.</Alert>}
      {mode === 'ms' && <Card title="مرحلة الشحنة"><form className="sg-form" aria-label="مرحلة الشحنة" onSubmit={e => { e.preventDefault(); const { s: v } = formOf(e)
        act(() => post(`${API}/shipments/${id}/milestones`, { code: v('code'), planned: iso(v('planned')), actual: iso(v('actual')), location: v('location'), note: v('note') }), 'سُجّلت المرحلة.', () => setMode('')) }}>
        <Field label="المرحلة"><select name="code">{Object.entries(MS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="المخطط"><input name="planned" type="datetime-local" /></Field><Field label="الفعلي"><input name="actual" type="datetime-local" /></Field>
        <Field label="الموقع"><input name="location" maxLength={120} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'status' && <Card title="إغلاق أو إلغاء"><form className="sg-form" aria-label="حالة الشحنة" onSubmit={e => { e.preventDefault(); const { s: v } = formOf(e); act(() => post(`${API}/shipments/${id}/status`, { status: v('status'), note: v('note') }), 'حُدّثت الحالة.', () => setMode('')) }}>
        <Field label="الحالة"><select name="status"><option value="Closed">إغلاق (بعد التسليم)</option><option value="Cancelled">إلغاء</option></select></Field>
        <Field label="ملاحظة / سبب الإلغاء"><input name="note" maxLength={500} /></Field><Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'link' && <ShipLinks id={s.id} customerId={s.customerId} clearanceTxnId={s.clearanceTxnId} tripIds={s.tripIds} onClose={() => setMode('')} />}
      {mode === 'edit' && <ShipmentForm s={s} onClose={() => setMode('')} />}
      <ProfitTiles p={s.profit} />
      <div className="trade-groups">
        <Facts title="الحجز والمسار" items={[
          { k: 'من / إلى', v: s.lane }, { k: 'الخط / السفينة', v: [s.line, s.vessel, s.voyage].filter(Boolean).join(' · ') || '—' }, { k: 'الوكيل', v: s.agent ?? '—' }, { k: 'الحجز', v: <span className="num">{s.bookingNo ?? '—'} · {day(s.bookingDate)}</span> },
          { k: 'البوليصة', v: <span className="num" dir="ltr">{[s.mblNo, s.hblNo].filter(Boolean).join(' / ') || '—'}</span> }, { k: 'شرط التسليم', v: s.incoterm ?? '—' },
          { k: 'الإقلاع', v: <span className="num">{day(s.etd)}{s.atd ? ` (فعلي ${day(s.atd)})` : ''}</span> }, { k: 'الوصول', v: <span className="num">{day(s.eta)}{s.ata ? ` (فعلي ${day(s.ata)})` : ''}</span> },
          { k: 'الشاحن / المرسل إليه', v: [s.shipper, s.consignee].filter(Boolean).join(' ← ') || '—' },
        ]} />
        <Facts title="الحمولة والارتباطات" items={[
          { k: 'الحاويات', v: s.containers.map(c => `${c.no} (${c.size})`).join('، ') || '—' }, { k: 'TEU', v: s.teu }, { k: 'الطرود / الوزن / م³', v: <span className="num">{s.packages} / {s.weightKg} / {s.cbm}</span> },
          { k: 'البضاعة', v: s.cargo.map(c => c.description).join('، ') || '—' }, { k: 'المستندات', v: s.documents.map(x => `${DOCS[x.type] ?? x.type} ${x.no}`).join('، ') || '—' },
          s.clearanceNo ? { k: 'التخليص', v: <Link to={`/customs/txns/${s.clearanceTxnId}`}>{s.clearanceNo} ({s.clearanceStage})</Link> } : null,
          d.trips.length ? { k: 'رحلات النقل', v: <>{d.trips.map(x => <Link key={x.id} to={`/trips/${x.id}`} className="num">{x.no} </Link>)}</> } : null,
          d.yardItems.length ? { k: 'في الساحة', v: <>{d.yardItems.map(x => <Link key={x.id} to={`/yards/items/${x.id}`} className="num">{x.ref} </Link>)}</> } : null,
          d.invoices.length ? { k: 'الفواتير', v: <>{d.invoices.map(x => <Link key={x.id} to={`/trade/invoices/${x.id}`} className="num">{x.no} ({x.statusLabel}) </Link>)}</> } : null,
        ]} />
      </div>
      <Card title="المراحل" flush>{d.milestones.length === 0 ? <EmptyState title="لم تُسجّل مراحل." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.milestones} rowKey={m => m.id} rowAttrs={m => ({ 'data-ms': m.code })} columns={[
        { key: 'l', header: 'المرحلة', sm: 'lead', render: m => <CellText strong main={m.label} sub={m.location} /> }, { key: 'p', header: 'المخطط', render: m => <DateCell iso={m.planned} /> },
        { key: 'a', header: 'الفعلي', render: m => m.actual ? <DateCell iso={m.actual} /> : <Badge tone="muted">لم يتم</Badge> }, { key: 'b', header: 'بواسطة', render: m => m.by ?? '' }]} /></div>}</Card>
      <ChargesCard base={`${API}/shipments/${id}`} charges={d.charges} module="shipping" canEdit={d.can.edit} invalidate={[key, ['shipping', 'list']]} />
      <FilesCard ownerType="shipment" ownerId={s.id} files={d.files} canEdit={d.can.edit} invalidate={[key]} kinds={['بوليصة', 'فاتورة تجارية', 'قائمة تعبئة', 'صورة', 'أخرى']} />
    </div>
  )
}

function ShipLinks({ id, customerId, clearanceTxnId, tripIds, onClose }: { id: string; customerId: string; clearanceTxnId?: string; tripIds: string[]; onClose: () => void }) {
  const txns = useQuery({ queryKey: ['customs', 'for', customerId], queryFn: () => api<{ rows: { id: string; no: string; docNo: string }[] }>(`/api/customs/txns?customerId=${customerId}`).catch(() => ({ rows: [] })) })
  const trips = useQuery({ queryKey: ['trips', 'for', customerId], queryFn: () => api<{ items: { trip: { id: string; no: string; customerId?: string } }[] }>(`/api/trips?size=100`).catch(() => ({ items: [] })) })
  const [sel, setSel] = useState<string[]>(tripIds)
  const { busy, err, act } = useAct([['shipping']])
  const mine = trips.data?.items.map(x => x.trip).filter(t => t.customerId === customerId || sel.includes(t.id)) ?? []
  return (
    <Card title="ربط بالتخليص ورحلات النقل"><form className="ds-stack" aria-label="ربط الشحنة" onSubmit={e => { e.preventDefault(); const { s } = formOf(e); act(() => post(`${API}/shipments/${id}/links`, { clearanceTxnId: s('clearanceTxnId'), tripIds: sel }), 'حُفظ الربط.', onClose) }}>
      <Field label="معاملة التخليص"><select name="clearanceTxnId" defaultValue={clearanceTxnId ?? ''}><option value="">بدون</option>{txns.data?.rows.map(x => <option key={x.id} value={x.id}>{x.no} — {x.docNo}</option>)}</select></Field>
      <Field label="رحلات النقل الداخلي">{mine.length === 0 ? <small className="sub">لا رحلات للعميل.</small> : <div className="trade-checks">{mine.map(t => <label key={t.id} className="row"><input type="checkbox" checked={sel.includes(t.id)} onChange={e => setSel(e.target.checked ? [...sel, t.id] : sel.filter(x => x !== t.id))} /> <span className="num">{t.no}</span></label>)}</div>}</Field>
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
    </form></Card>
  )
}
