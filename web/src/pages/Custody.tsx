// «العُهد وقطع الغيار»: where every part is, on which truck, who holds it, and what happened to it.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, ArrowRightLeft, Boxes, ChevronLeft, CalendarClock, ClipboardList, CircleCheck, Hammer, Hourglass, Package, PackageOpen, PackagePlus, Printer, QrCode, Search, ShieldAlert,
  ShieldCheck, Truck, UserRound, Warehouse as WarehouseIcon, Wrench, X,
} from 'lucide-react'
import { api, ksa, post } from '../api'
import { useAction } from '../ui'
import {
  day, fateOf, holderLabel, money, num, parseHolder, str, useCatalog, useCMeters, useCVehicles, useEmployees, useHolders, useMeta, useParts, useTransfers,
  MOVE_X, PART_X, TRANSFER_X, useWarehouses, useWorkOrders, type CatalogItem, type CVehicle, type Movement, type Part, type PartStatus, type Transfer,
} from '../custody'
import { CatalogSelect, FateFields, HolderSelect, PartPicker, VehicleSelect, WarehouseSelect, WoOrReason } from './CustodyForms'
import CustodyReports from './CustodyReports'
import Attachments from './CustodyAttachments'
import {
  ActionMenu, AsidePanel, Badge, Button, Card, CellText, DataTable, DateCell, DetailLayout, Drawer, FactList, Field, FilterPopover, ListCard, PageHeader, Pager, PersonCell, SearchInput, SideCard, SplitLayout,
  StatusCell, StatusTabs, Tabs, Toolbar, useDebounced, DocExport, ExportButton, filterText, type XField, type XSheet, type Column, type InsightTone, Donut, InsightBand, InsightCard, RankBars, type Slice,
} from '../ds'
import { Count, PartChip, ReasonModal, matches, usePaged } from './adminKit'

const tabs: [string, string][] = [['home', 'لوحة وبحث'], ['parts', 'القطع'], ['stock', 'المخزون'], ['moves', 'الحركات'], ['wo', 'أوامر الصيانة'], ['reports', 'التقارير'], ['setup', 'الإعداد']]

/** Submits a form through useAction and clears it on success. */
function useSubmit() {
  const act = useAction()
  const submit = (run: (f: FormData) => Promise<unknown>, ok: string) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    act.run(async () => { const r = await run(f); form.reset(); return r }, ok)
  }
  return { ...act, submit }
}

export default function Custody() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'home'
  const meta = useMeta()
  const pending = useTransfers('Pending')
  const wos = useWorkOrders(true)
  const counts: Record<string, number | undefined> = { moves: pending.data?.length || undefined, wo: wos.data?.length || undefined }
  return (
    <>
      <PageHeader className="noprint" title="العُهد وقطع غيار الشاحنات" icon={Package}
        subtitle="أين كل قطعة، وعلى أي شاحنة، ومن يحملها، وما حدث لها — بالباركود وQR، مع قبول المستلم لكل تسليم." />
      <div className="noprint adm-pagetabs"><Tabs label="أقسام العهد" value={tab} onChange={k => setSp({ tab: k })} items={tabs.map(([k, l]) => ({ key: k, label: l, count: counts[k], crit: k === 'moves' && !!counts[k] }))} /></div>
      <div className="cus-body">
        {tab === 'home' && <Home />}
        {tab === 'parts' && <PartsTab canEdit={!!meta.data?.canEdit} />}
        {tab === 'stock' && <StockTab canEdit={!!meta.data?.canEdit} canSeeCost={!!meta.data?.canSeeCost} />}
        {tab === 'moves' && <MovesTab canEdit={!!meta.data?.canEdit} />}
        {tab === 'wo' && <WorkOrdersTab canEdit={!!(meta.data?.canEditWorkOrders ?? meta.data?.canEdit)} canSeeCost={!!meta.data?.canSeeCost} />}
        {tab === 'reports' && <CustodyReports />}
        {tab === 'setup' && <SetupTab canEdit={!!meta.data?.canEdit} canSeeCost={!!meta.data?.canSeeCost} />}
      </div>
    </>
  )
}

const STATE_SUB: Partial<Record<PartStatus, string>> = { Installed: 'على الشاحنات الآن', Stock: 'جاهزة للصرف', Issued: 'في عهدة الأشخاص', Repair: 'عند الورشة أو المورد' }
/** Parts by state for the donut: the four working states, damaged / lost together (a problem), the rest as «أخرى». */
function partSlices(count: (s: PartStatus) => number, bad: number): Slice[] {
  return [
    { key: 'Installed', label: 'مركّبة', value: count('Installed'), color: 'b1' }, { key: 'Stock', label: 'بالمستودع', value: count('Stock'), color: 'b3' },
    { key: 'Issued', label: 'عهد لدى الموظفين', value: count('Issued'), color: 'b4' }, { key: 'Repair', label: 'تحت الإصلاح', value: count('Repair'), color: 'warn' },
    { key: 'bad', label: 'تالفة أو مفقودة', value: bad, color: 'crit' },
    { key: '', label: 'أخرى', value: count('ReturnedToSupplier') + count('Scrapped'), color: 'muted' },
  ]
}

/** Part status chip (kept under its old name for the pages that import it). */
const TRUCK_X: XField[] = [{ path: 'plate', label: 'اللوحة' }, { path: 'internalNo', label: 'الرقم الداخلي' }, { path: 'make', label: 'الشركة المصنعة' }, { path: 'model', label: 'الطراز' },
  { path: 'year', label: 'سنة الصنع', type: 'int' }, { path: 'driver', label: 'السائق الحالي', fallback: 'بدون سائق' }, { path: 'installed', label: 'قطع مركّبة', type: 'int', sum: true },
  { path: 'openWorkOrders', label: 'أوامر صيانة مفتوحة', type: 'int', sum: true }]
const WO_X: XField[] = [{ path: 'no', label: 'الأمر' }, { path: 'type', label: 'النوع' }, { path: 'plate', label: 'الشاحنة' }, { path: 'driver', label: 'السائق' }, { path: 'description', label: 'الوصف' },
  { path: 'workshop', label: 'الورشة' }, { path: 'km', label: 'العداد (كم)', type: 'number' }, { path: 'openedAt', label: 'فُتح', type: 'datetime' }, { path: 'openedBy', label: 'فتحه' },
  { path: 'closed', label: 'مغلق', type: 'bool' }, { path: 'closedAt', label: 'أُغلق', type: 'datetime' }, { path: 'closedBy', label: 'أغلقه' }, { path: 'operations', label: 'العمليات', type: 'int', sum: true },
  { path: 'partsCost', label: 'القطع', type: 'money', sum: true }, { path: 'laborCost', label: 'الأجور', type: 'money', sum: true }, { path: 'total', label: 'الإجمالي', type: 'money', sum: true }, { path: 'closeNote', label: 'ملاحظة الإغلاق' }]
const CAT_X: XField[] = [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }, { path: 'category', label: 'الفئة' }, { path: 'tracking', label: 'التتبع', map: { Individual: 'فردي', Quantity: 'بالكمية' } },
  { path: 'brand', label: 'العلامة' }, { path: 'model', label: 'الطراز' }, { path: 'mfrPartNo', label: 'رقم المصنع' }, { path: 'unit', label: 'الوحدة' }, { path: 'minQty', label: 'الحد الأدنى', type: 'number' },
  { path: 'reorderQty', label: 'كمية إعادة الطلب', type: 'number' }, { path: 'inStock', label: 'بالمخزون', type: 'number', sum: true }, { path: 'belowMin', label: 'تحت الحد', type: 'bool' },
  { path: 'unitCost', label: 'تكلفة الوحدة', type: 'money' }, { path: 'isActive', label: 'نشط', type: 'bool' }]

export function StatusChip({ s, label }: { s: PartStatus; label: string }) {
  return <PartChip s={s} label={label} />
}

// ── home: search (keyboard / barcode scanner), parts by state, what needs attention, pending hand-overs, trucks ─────
interface SearchResult { exactPartId?: string; parts: Part[]; vehicles: { id: string; plate: string; internalNo?: string; make?: string; model?: string }[]; holders: { kind: string; id: string; name: string; role: string }[]; catalog: { id: string; code: string; name: string; category: string }[] }

function Home() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [res, setRes] = useState<SearchResult | null>(null)
  const [tq, setTq] = useState('')
  const parts = useParts('take=2000')
  const cat = useCatalog()
  const pending = useTransfers('Pending')
  const wos = useWorkOrders(true)
  const vehicles = useCVehicles()
  const meta = useMeta()

  async function search(e: FormEvent) {
    e.preventDefault(); setErr('')
    try {
      const r = await api<SearchResult>(`/api/custody/search?q=${encodeURIComponent(q.trim())}`)
      if (r.exactPartId) { nav(`/custody/part/${r.exactPartId}`); return }
      setRes(r)
    } catch (x) { setErr((x as Error).message); setRes(null) }
  }
  const count = (s: PartStatus) => parts.data?.filter(p => p.status === s).length ?? 0
  const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)
  const today = new Date().toISOString().slice(0, 10)
  const expiring = parts.data?.filter(p => p.warrantyEnd && p.warrantyEnd >= today && p.warrantyEnd <= soon && p.status !== 'Scrapped').length ?? 0
  const inspect = parts.data?.filter(p => (p.nextInspection && p.nextInspection <= soon) || (p.expiryDate && p.expiryDate <= soon)).filter(p => !['Scrapped', 'Lost'].includes(p.status)).length ?? 0
  const below = cat.data?.filter(c => c.belowMin).length ?? 0
  const bad = count('Damaged') + count('Lost')
  const trucks = vehicles.data?.filter(v => matches(tq, v.plate, v.internalNo, v.driver, v.make, v.model))
  const tpg = usePaged(trucks, 15, tq)
  const truckCols: Column<CVehicle>[] = [
    { key: 'p', header: 'الشاحنة', sm: 'lead', render: v => <span className="adm-who"><span className="adm-dev"><Truck size={16} aria-hidden /></span><CellText main={v.plate} sub={[v.internalNo, [v.make, v.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')} mainNum strong /></span> },
    { key: 'd', header: 'السائق الحالي', render: v => v.driver ? <PersonCell name={v.driver} /> : <span className="sub">بدون سائق</span> },
    { key: 'n', header: 'قطع مركّبة', num: true, render: v => <b className="num">{v.installed}</b> },
    { key: 'w', header: 'الصيانة', sm: 'full', render: v => v.openWorkOrders ? <Badge tone="warn" icon={Wrench}>{v.openWorkOrders === 1 ? 'أمر صيانة مفتوح' : `${v.openWorkOrders} أوامر مفتوحة`}</Badge> : <span className="sub">لا أوامر مفتوحة</span> },
  ]
  const states: [PartStatus, string, typeof Wrench, string][] = [['Installed', 'مركّبة على الشاحنات', Wrench, 'ok'], ['Stock', 'بالمستودع', WarehouseIcon, ''], ['Issued', 'عهد لدى الموظفين', UserRound, 'info'], ['Repair', 'تحت الإصلاح', Hammer, 'warn']]
  const attention: [string, number, string, typeof Wrench, 'crit' | 'warn' | ''][] = ([
    ['تسليمات بانتظار قبول المستلم', pending.data?.length ?? 0, '/custody?tab=moves', Hourglass, 'warn'],
    ['قطع تالفة أو مفقودة بانتظار المراجعة', bad, '/custody?tab=reports&r=damaged', ShieldAlert, 'crit'],
    ['أصناف عند الحد الأدنى أو تحته', below, '/custody?tab=reports&r=shortages', PackageOpen, 'crit'],
    ['ضمان ينتهي خلال 30 يومًا', expiring, '/custody?tab=reports&r=warranty', ShieldCheck, 'warn'],
    ['فحص دوري أو صلاحية خلال 30 يومًا', inspect, '/custody?tab=parts&due=1', CalendarClock, 'warn'],
    ['أوامر صيانة مفتوحة', wos.data?.length ?? 0, '/custody?tab=wo', ClipboardList, ''],
  ] as [string, number, string, typeof Wrench, 'crit' | 'warn' | ''][])
  const todo = attention.filter(a => a[1] > 0)
  return (
    <>
      <form className="cus-search" onSubmit={search} role="search">
        <span className="cus-search-ic"><QrCode size={22} aria-hidden /></span>
        <label className="cus-search-in"><span className="sr">بحث: لوحة الشاحنة، اسم الموظف أو السائق، الرقم التسلسلي، أو امسح الباركود / QR</span>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} autoFocus maxLength={80} placeholder="لوحة الشاحنة، الموظف أو السائق، الرقم التسلسلي، أو امسح الباركود / QR — مثال: P-000123" /></label>
        <Button type="submit" variant="primary" icon={Search}>بحث</Button>
        {err && <div className="err cus-search-err">{err}</div>}
      </form>
      {res && (
        <Card flush title="نتائج البحث" icon={Search} className="ds-list" actions={<Button size="sm" variant="quiet" icon={X} onClick={() => setRes(null)}>إغلاق</Button>}>
          {res.vehicles.length + res.holders.length + res.catalog.length > 0 && <div className="cus-hits">
            {res.vehicles.map(v => <Link key={v.id} className="chip tone-info" to={`/custody/truck/${v.id}`}><Truck size={13} aria-hidden /> <span className="num">{v.plate}</span></Link>)}
            {res.holders.map(h => <Link key={h.id} className="chip tone-neutral" to={`/custody?tab=reports&r=custody&holder=${h.kind}:${h.id}`}><UserRound size={13} aria-hidden /> {h.name} · {h.role}</Link>)}
            {res.catalog.map(c => <Link key={c.id} className="chip tone-neutral" to={`/custody?tab=parts&catalogId=${c.id}`}><Boxes size={13} aria-hidden /> {c.code} · {c.name}</Link>)}
          </div>}
          <PartsTable parts={res.parts} empty={res.parts.length + res.vehicles.length + res.holders.length + res.catalog.length === 0 ? 'لا نتائج.' : 'لا توجد قطع مطابقة.'} />
        </Card>
      )}
      <InsightBand id="custody" label="ملخص العهد" scope="الآن" loading={parts.isLoading} error={parts.error} kpis={[
        ...states.map(([st, l, I, t]) => ({ key: st, label: l, icon: I, value: parts.data ? count(st) : undefined, tone: (t === 'warn' ? 'warn' : '') as InsightTone,
          sub: STATE_SUB[st], onClick: () => nav(`/custody?tab=parts&status=${st}`) })),
        { key: 'pending', label: 'تسليمات معلّقة', icon: Hourglass, value: pending.data?.length, tone: 'warn', sub: 'بانتظار قبول المستلم', onClick: () => nav('/custody?tab=moves') },
        { key: 'bad', label: 'تالفة أو مفقودة', icon: ShieldAlert, value: parts.data ? bad : undefined, tone: 'crit', sub: 'بانتظار المراجعة', onClick: () => nav('/custody?tab=parts&status=bad') },
      ]} cards={parts.data && <>
        <InsightCard title="القطع حسب الحالة" meta="اضغط لفتح القطع"><Donut unit="قطعة" onPick={k => nav(`/custody?tab=parts${k ? '&status=' + k : ''}`)} empty="لا قطع مسجّلة بعد." data={partSlices(count, bad)} /></InsightCard>
        <InsightCard title="أصناف تحت الحد الأدنى" meta="النقص عن الحد"><RankBars tone="crit" fmtValue={v => v.toLocaleString('en-US')} unit="وحدة"
          points={(cat.data ?? []).filter(c => c.belowMin && c.isActive).map(c => ({ key: c.id, label: c.name, value: Math.max(0, (c.minQty ?? 0) - c.inStock), title: `${c.name}: الرصيد ${c.inStock} من حد ${c.minQty ?? 0}` })).sort((a, b) => b.value - a.value)}
          onPick={() => nav('/custody?tab=stock')} empty="كل الأصناف فوق الحد الأدنى." /></InsightCard>
        <InsightCard title="تحتاج انتباهك" className="cus-todo" meta={todo.length > 0 && <span className="ds-count num">{todo.length}</span>}>
          {todo.length === 0 ? <div className="cus-todo-ok"><CircleCheck size={18} aria-hidden />لا شيء متأخر: كل التسليمات مقبولة والمخزون فوق الحد الأدنى.</div>
            : <ul>{todo.map(([l, n, to, I, t]) => <li key={l}><Link to={to} className={t ? 't-' + t : undefined}><I size={16} aria-hidden /><span>{l}</span><b className="num">{n}</b><ChevronLeft size={15} aria-hidden className="cus-todo-c" /></Link></li>)}</ul>}
        </InsightCard>
      </>} />
      {(pending.data?.length ?? 0) > 0 && <Card flush className="ds-list" title="تسليمات بانتظار قبول المستلم" icon={Hourglass} actions={<span className="ds-count num">{pending.data?.length}</span>}><TransfersTable rows={pending.data ?? []} canDecide={!!meta.data?.canEdit} /></Card>}
      <ListCard className="cus-trucks"
        toolbar={<Toolbar end={<><span className="sub"><b className="num">{trucks?.length ?? 0}</b> شاحنة</span>
          <ExportButton title="الشاحنات" path="/api/custody/vehicles" columns={TRUCK_X} where={tq.trim() ? { q: tq, qPaths: ['plate', 'internalNo', 'driver', 'make', 'model'] } : undefined} filters={filterText([['بحث', tq.trim()]])} /></>}>
          <span className="ds-list-t"><Truck size={17} aria-hidden />الشاحنات — افتح ملف الشاحنة</span>
          <SearchInput value={tq} onChange={e => setTq(e.target.value)} placeholder="اللوحة أو السائق" aria-label="تصفية الشاحنات" maxLength={40} />
        </Toolbar>}
        footer={tpg.total > tpg.size && <Pager page={tpg.page} size={tpg.size} total={tpg.total} onPage={tpg.setPage} unit="شاحنة" />}>
        <DataTable columns={truckCols} rows={tpg.rows} rowKey={v => v.id} loading={vehicles.isLoading} error={vehicles.error} onRowClick={v => nav(`/custody/truck/${v.id}`)}
          rowClass={v => v.openWorkOrders ? 'warnrow' : undefined} empty="لا توجد شاحنات." />
      </ListCard>
    </>
  )
}

const WARRANTY_TONE = (w?: string): 'warn' | 'ok' | 'neutral' => w === 'ينتهي قريبًا' ? 'warn' : w === 'ساري' ? 'ok' : 'neutral'
export function PartsTable({ parts, cost, loading, empty }: { parts: Part[] | undefined; cost?: boolean; loading?: boolean; empty?: string }) {
  const nav = useNavigate()
  const cols: Column<Part>[] = [
    { key: 'no', header: 'القطعة', sm: 'lead', render: p => <CellText main={p.internalNo} sub={p.serial ?? undefined} mainNum subNum strong /> },
    { key: 'n', header: 'الصنف', render: p => <CellText main={p.name} sub={[p.code, p.category, [p.brand, p.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')} /> },
    { key: 'st', header: 'الحالة والموقع', sm: 'full', render: p => <StatusCell chip={<PartChip s={p.status} label={p.statusLabel} />} reasons={[p.pendingTransfer ? `تسليم معلّق ${p.pendingTransfer}` : p.location]} tone={p.pendingTransfer ? 'warn' : 'muted'} /> },
    { key: 'w', header: 'الضمان', render: p => <CellText main={<span className={`cus-w t-${WARRANTY_TONE(p.warranty)}`}>{p.warranty}</span>} sub={p.warrantyEnd ? `حتى ${p.warrantyEnd}` : undefined} subNum /> },
    ...(cost ? [{ key: 'c', header: 'التكلفة', num: true, render: (p: Part) => <span className="num">{money(p.cost)}</span> }] : []),
  ]
  return <DataTable className="cus-parts" columns={cols} rows={parts} rowKey={p => p.id} loading={loading} onRowClick={p => nav(`/custody/part/${p.id}`)}
    rowClass={p => ['Damaged', 'Lost'].includes(p.status) ? 'flag' : p.pendingTransfer || p.warranty === 'ينتهي قريبًا' ? 'warnrow' : undefined} rowAttrs={p => ({ 'data-part': p.internalNo })}
    empty={empty ?? 'لا توجد قطع مطابقة.'} />
}

// ── parts ───────────────────────────────────────────────────────────────────────────────────────────────────────
function PartsTab({ canEdit }: { canEdit: boolean }) {
  const [sp, setSp] = useSearchParams()
  const meta = useMeta()
  const wh = useWarehouses()
  const nav = useNavigate()
  const keys = ['q', 'category', 'warehouseId', 'catalogId']
  const [q, setQ] = useState(sp.get('q') ?? '')
  const dq = useDebounced(q.trim(), 350)
  useEffect(() => { if ((sp.get('q') ?? '') !== dq) set('q', dq) }, [dq])   // eslint-disable-line react-hooks/exhaustive-deps
  const qs = new URLSearchParams(keys.filter(k => sp.get(k)).map(k => [k, sp.get(k)!])).toString()
  const parts = useParts(qs + '&take=2000')
  const [adding, setAdding] = useState(false)
  const due = sp.get('due') === '1'
  const status = due ? 'due' : sp.get('status') ?? ''
  const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)
  const isDue = (p: Part) => ((p.nextInspection && p.nextInspection <= soon) || (p.expiryDate && p.expiryDate <= soon)) && !['Scrapped', 'Lost'].includes(p.status)
  const all = parts.data
  const rows = all?.filter(p => status === '' || (status === 'due' ? isDue(p) : status === 'bad' ? ['Damaged', 'Lost'].includes(p.status) : p.status === status))
  const pg = usePaged(rows, 25, qs + status)
  function set(k: string, v: string) {
    const next = new URLSearchParams(sp); next.set('tab', 'parts')
    if (v) next.set(k, v); else next.delete(k)
    setSp(next, { replace: true })
  }
  function setStatus(k: string) {
    const next = new URLSearchParams(sp); next.set('tab', 'parts'); next.delete('due'); next.delete('status')
    if (k === 'due') next.set('due', '1'); else if (k) next.set('status', k)
    setSp(next, { replace: true })
  }
  const n = (f: (p: Part) => boolean) => all?.filter(f).length ?? 0
  const extra = ['category', 'warehouseId', 'catalogId'].filter(k => sp.get(k)).length
  const labels = (rows ?? []).slice(0, 80)
  return (
    <>
      <ListCard className="cus-plist"
        tabs={<StatusTabs label="حالة القطعة" value={status} onChange={setStatus} items={[
          { key: '', label: 'الكل', count: all?.length ?? '—' },
          { key: 'Installed', label: 'مركّبة', count: n(p => p.status === 'Installed') },
          { key: 'Stock', label: 'بالمستودع', count: n(p => p.status === 'Stock') },
          { key: 'Issued', label: 'عهدة', count: n(p => p.status === 'Issued') },
          { key: 'Repair', label: 'تحت الإصلاح', count: n(p => p.status === 'Repair'), tone: n(p => p.status === 'Repair') ? 'warn' : undefined },
          { key: 'bad', label: 'تالفة / مفقودة', count: n(p => ['Damaged', 'Lost'].includes(p.status)), tone: n(p => ['Damaged', 'Lost'].includes(p.status)) ? 'crit' : undefined },
          { key: 'due', label: 'فحص خلال 30 يومًا', count: n(p => !!isDue(p)), tone: n(p => !!isDue(p)) ? 'warn' : undefined, title: 'فحص دوري أو تاريخ صلاحية خلال 30 يومًا' },
        ]} />}
        toolbar={<Toolbar end={<>
            <Button variant="quiet" icon={Printer} disabled={!labels.length} onClick={() => nav(`/custody/labels?ids=${labels.map(p => p.id).join(',')}`)}>ملصقات QR ({labels.length})</Button>
            <ExportButton title="قطع الغيار" path={`/api/custody/parts?${qs}`} columns={PART_X} only={status === 'due' ? rows?.map(p => p.id) ?? [] : undefined}
              where={status && status !== 'due' ? { eq: { status: status === 'bad' ? ['Damaged', 'Lost'] : [status] } } : undefined}
              filters={filterText([['الحالة', status === 'due' ? 'فحص خلال 30 يومًا' : status === 'bad' ? 'تالفة / مفقودة' : status], ['بحث', sp.get('q')], ['الفئة', sp.get('category')], ['المستودع', wh.data?.find(w => w.id === sp.get('warehouseId'))?.name]])} />
            {canEdit && <Button variant="primary" onClick={() => setAdding(true)}>+ استلام قطعة جديدة</Button>}</>}>
          <SearchInput name="q" value={q} onChange={e => setQ(e.target.value)} maxLength={60} placeholder="رقم القطعة، التسلسلي، الصنف، اللوحة، الحامل" aria-label="بحث (رقم، تسلسلي، صنف، لوحة، حامل)" />
          <FilterPopover count={extra} onClear={() => { const next = new URLSearchParams(sp); ['category', 'warehouseId', 'catalogId'].forEach(k => next.delete(k)); setSp(next, { replace: true }) }}>
            <Field label="الفئة"><select value={sp.get('category') ?? ''} onChange={e => set('category', e.target.value)}><option value="">كل الفئات</option>{meta.data?.categories.map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="المستودع"><select value={sp.get('warehouseId') ?? ''} onChange={e => set('warehouseId', e.target.value)}><option value="">كل المستودعات</option>{wh.data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
            {sp.get('catalogId') && <span className="sub">مصفّاة على صنف واحد من البحث.</span>}
          </FilterPopover>
          <span className="sub"><b className="num">{rows?.length ?? 0}</b> قطعة</span>
        </Toolbar>}
        footer={pg.total > 0 && <Pager page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} unit="قطعة" />}>
        <PartsTable parts={pg.rows} cost={meta.data?.canSeeCost} loading={parts.isLoading} />
      </ListCard>
      {canEdit && <Drawer open={adding} onClose={() => setAdding(false)} width={720} title="استلام قطعة فردية"><NewPartForm /></Drawer>}
    </>
  )
}

function NewPartForm() {
  const nav = useNavigate()
  const meters = useCMeters()
  const cat = useCatalog()
  const [catId, setCatId] = useState('')
  const c = cat.data?.find(x => x.id === catId)
  const act = useAction()
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = {
      catalogId: str(f.get('catalogId')), warehouseId: str(f.get('warehouseId')), serial: str(f.get('serial')), brand: str(f.get('brand')), model: str(f.get('model')), supplier: str(f.get('supplier')),
      invoiceNo: str(f.get('invoiceNo')), purchaseDate: str(f.get('purchaseDate')), cost: num(f.get('cost')), warrantyStart: str(f.get('warrantyStart')), warrantyEnd: str(f.get('warrantyEnd')),
      warrantyTerms: str(f.get('warrantyTerms')), batchNo: str(f.get('batchNo')), specs: str(f.get('specs')), expiryDate: str(f.get('expiryDate')), nextInspection: str(f.get('nextInspection')),
      condition: str(f.get('condition')), notes: str(f.get('notes')), meterId: str(f.get('meterId')), bin: str(f.get('bin')),
    }
    act.run(async () => { const p = await post<Part>('/api/custody/parts', body); nav(`/custody/part/${p.id}`) }, 'استُلمت القطعة.')
  }
  return (
      <form className="adm-form" onSubmit={save}>
        <p className="sub cus-np-sub">يصدر النظام رقمًا داخليًا ورمز QR للقطعة بعد الاستلام.</p>
        {act.banner}
        <h4 className="adm-fs">الصنف والتخزين</h4>
        <div className="adm-grid">
          <CatalogSelect tracking="Individual" label="الصنف *" onChange={setCatId} />
          <WarehouseSelect label="المستودع *" />
          <Field label="موقع التخزين (رف/درج)"><input name="bin" maxLength={40} /></Field>
          <Field label="الرقم التسلسلي للمصنع (إن وجد)"><input name="serial" maxLength={60} dir="ltr" /></Field>
          <Field label="الماركة"><input name="brand" maxLength={60} placeholder={c?.brand} /></Field>
          <Field label="الموديل"><input name="model" maxLength={60} placeholder={c?.model} /></Field>
          <Field label="الحالة"><select name="condition" defaultValue="جديد"><option>جديد</option><option>مستعمل</option><option>مُجدّد</option></select></Field>
          {c?.category === 'عداد وقود' && <Field label="ربط بعداد الوقود المسجل"><select name="meterId" defaultValue=""><option value="">—</option>{meters.data?.map(m => <option key={m.id} value={m.id}>{m.serial}{m.plate ? ` · ${m.plate}` : ''}</option>)}</select></Field>}
        </div>
        <h4 className="adm-fs">الشراء والضمان</h4>
        <div className="adm-grid">
          <Field label="المورد"><input name="supplier" maxLength={100} /></Field>
          <Field label="رقم الفاتورة"><input name="invoiceNo" maxLength={60} /></Field>
          <Field label="تاريخ الشراء"><input name="purchaseDate" type="date" /></Field>
          <Field label="التكلفة"><input name="cost" type="number" min={0} step="0.01" placeholder={c?.unitCost?.toString()} /></Field>
          <Field label="بداية الضمان"><input name="warrantyStart" type="date" /></Field>
          <Field label="نهاية الضمان"><input name="warrantyEnd" type="date" /></Field>
          <Field label="شروط الضمان"><input name="warrantyTerms" maxLength={300} /></Field>
          <Field label="رقم الدفعة"><input name="batchNo" maxLength={60} /></Field>
        </div>
        <h4 className="adm-fs">الفحص والملاحظات</h4>
        <div className="adm-grid">
          <Field label="المواصفات"><input name="specs" maxLength={300} placeholder={c?.specs} /></Field>
          <Field label="تاريخ الانتهاء (خراطيم/سلامة)"><input name="expiryDate" type="date" /></Field>
          <Field label="الفحص الدوري القادم"><input name="nextInspection" type="date" /></Field>
          <Field label="ملاحظات"><input name="notes" maxLength={500} /></Field>
        </div>
        <div className="adm-actions"><Button type="submit" variant="primary" icon={QrCode} loading={act.busy}>استلام وإصدار الرقم</Button></div>
      </form>
  )
}

// ── quantity stock ──────────────────────────────────────────────────────────────────────────────────────────────
interface StockView { balances: { catalogId: string; code: string; name: string; unit?: string; category: string; warehouseId: string; warehouse: string; qty: number; bin?: string; min?: number; total: number; belowMin: boolean; value?: number }[]; custody: { holderKind: string; holderId: string; holder: string; catalogId: string; code: string; name: string; unit?: string; qty: number; since: string }[] }

function StockTab({ canEdit, canSeeCost }: { canEdit: boolean; canSeeCost: boolean }) {
  const [whId, setWhId] = useState('')
  const stock = useQuery({ queryKey: ['custody', 'stock', whId], queryFn: () => api<StockView>(`/api/custody/stock${whId ? `?warehouseId=${whId}` : ''}`) })
  const wh = useWarehouses()
  const [form, setForm] = useState('')
  const [st, setSt] = useState('')
  const [q, setQ] = useState('')
  const forms: [string, string][] = [['receive', 'استلام كمية'], ['issue', 'صرف كمية'], ['return', 'إرجاع من عهدة'], ['consume', 'استهلاك من عهدة على شاحنة'], ['transfer', 'نقل عهدة كمية'], ['move', 'نقل بين المستودعات'], ['adjust', 'تسوية'], ['count', 'جرد مستودع']]
  type B = StockView['balances'][number]; type C = StockView['custody'][number]
  const bbase = stock.data?.balances.filter(b => matches(q, b.code, b.name, b.category, b.warehouse))
  const brows = bbase?.filter(b => st === '' || b.belowMin)
  const bpg = usePaged(brows, 20, q + st + whId)
  const balCols: Column<B>[] = [
    { key: 'n', header: 'الصنف', sm: 'lead', render: b => <CellText main={b.name} sub={`${b.code} · ${b.category}`} strong /> },
    { key: 'w', header: 'المستودع', render: b => <CellText main={b.warehouse} sub={b.bin ? `الموقع ${b.bin}` : undefined} /> },
    { key: 'q', header: 'الرصيد', num: true, render: b => <CellText main={<><b>{money(b.qty)}</b> <small className="sub">{b.unit}</small></>} sub={b.total !== b.qty ? `الإجمالي ${money(b.total)}` : undefined} mainNum subNum /> },
    { key: 'm', header: 'الحد الأدنى', num: true, sm: 'full', render: b => b.belowMin ? <StatusCell chip={<Badge tone="crit" dot>تحت الحد</Badge>} reasons={[`الحد ${money(b.min)}`]} tone="crit" /> : <span className="num sub">{money(b.min)}</span> },
    ...(canSeeCost ? [{ key: 'v', header: 'القيمة', num: true, render: (b: B) => <span className="num">{money(b.value)}</span> }] : []),
  ]
  const cusCols: Column<C>[] = [
    { key: 'h', header: 'الحامل', sm: 'lead', render: c => <CellText main={c.holder} sub={holderLabel(c.holderKind)} strong /> },
    { key: 'i', header: 'الصنف', render: c => <CellText main={c.name} sub={c.code} /> },
    { key: 'q', header: 'الكمية', num: true, render: c => <><b className="num">{money(c.qty)}</b> <small className="sub">{c.unit}</small></> },
    { key: 's', header: 'منذ', render: c => <DateCell iso={c.since} time={false} /> },
  ]
  const nBelow = bbase?.filter(b => b.belowMin).length ?? 0
  return (
    <>
      <ListCard className="cus-stock"
        tabs={<StatusTabs label="الأرصدة" value={st} onChange={setSt} items={[{ key: '', label: 'كل الأرصدة', count: bbase?.length ?? '—' }, { key: 'below', label: 'تحت الحد الأدنى', count: nBelow, tone: nBelow ? 'crit' : undefined }]} />}
        toolbar={<Toolbar end={<>
          <ExportButton title="أرصدة المخزون" path={`/api/custody/stock${whId ? `?warehouseId=${whId}` : ''}`} filters={filterText([['الأرصدة', st && 'تحت الحد الأدنى'], ['بحث', q.trim()], ['المستودع', wh.data?.find(w => w.id === whId)?.name]])}
            sheets={[{ name: 'الأرصدة', rows: 'balances', where: { ...(q.trim() ? { q, qPaths: ['code', 'name', 'category', 'warehouse'] } : {}), ...(st ? { eq: { belowMin: ['true'] } } : {}) },
              columns: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }, { path: 'category', label: 'الفئة' }, { path: 'warehouse', label: 'المستودع' }, { path: 'bin', label: 'الرف' },
                { path: 'qty', label: 'الرصيد', type: 'number', sum: true }, { path: 'unit', label: 'الوحدة' }, { path: 'total', label: 'الإجمالي', type: 'number', sum: true }, { path: 'min', label: 'الحد الأدنى', type: 'number' },
                { path: 'belowMin', label: 'تحت الحد', type: 'bool' }, { path: 'value', label: 'القيمة', type: 'money', sum: true }] },
              { name: 'في عهدة الأشخاص', rows: 'custody', columns: [{ path: 'holder', label: 'الحامل' }, { path: 'holderKind', label: 'النوع', map: { driver: 'سائق', employee: 'موظف' } }, { path: 'code', label: 'الرمز' },
                { path: 'name', label: 'الصنف' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'unit', label: 'الوحدة' }, { path: 'since', label: 'منذ', type: 'date' }] }]} />
          {canEdit && <ActionMenu text="حركة مخزون" label="حركة مخزون" items={forms.map(([k, l]) => ({ label: l, onClick: () => setForm(k) }))} />}</>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الصنف أو الرمز" aria-label="بحث في الأرصدة" maxLength={60} />
          <select aria-label="المستودع" value={whId} data-empty={whId ? undefined : ''} onChange={e => setWhId(e.target.value)}><option value="">كل المستودعات</option>{wh.data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        </Toolbar>}
        footer={bpg.total > 0 && <Pager page={bpg.page} size={bpg.size} total={bpg.total} onPage={bpg.setPage} unit="رصيد" />}>
        <DataTable columns={balCols} rows={bpg.rows} rowKey={b => b.catalogId + b.warehouseId} rowClass={b => b.belowMin ? 'flag' : undefined} loading={stock.isLoading} error={stock.error} empty="لا توجد أرصدة." />
      </ListCard>
      <Card flush className="ds-list" title="مواد بالكمية في عهدة الأشخاص" icon={UserRound} actions={<span className="ds-count num">{stock.data?.custody.length ?? 0}</span>}>
        <DataTable columns={cusCols} rows={stock.data?.custody} rowKey={c => c.holderId + c.catalogId} loading={stock.isLoading} empty="لا توجد مواد في عهدة الأشخاص." />
      </Card>
      {canEdit && <Drawer open={!!form} onClose={() => setForm('')} width={form === 'count' ? 820 : 640} title={forms.find(x => x[0] === form)?.[1] ?? ''}>{form && <StockForm key={form} kind={form} />}</Drawer>}
    </>
  )
}

function StockForm({ kind }: { kind: string }) {
  const act = useSubmit()
  const [vehicleId, setVehicleId] = useState('')
  const [to, setTo] = useState('holder')
  const body = (f: FormData) => ({ catalogId: str(f.get('catalogId')), warehouseId: str(f.get('warehouseId')), qty: num(f.get('qty')), note: str(f.get('note')) })
  let content: ReactNode = null
  let onSubmit = act.submit(async () => undefined, '')
  const qtyF = <Field label="الكمية *"><input name="qty" type="number" min={0.01} step="0.01" required /></Field>
  const note = <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
  if (kind === 'receive') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><WarehouseSelect label="المستودع *" />{qtyF}<Field label="سعر الوحدة"><input name="unitCost" type="number" min={0} step="0.01" /></Field>
      <Field label="المورد"><input name="supplier" maxLength={100} /></Field><Field label="رقم الفاتورة"><input name="invoiceNo" maxLength={60} /></Field><Field label="رقم الدفعة"><input name="batchNo" maxLength={60} /></Field>
      <Field label="موقع التخزين"><input name="bin" maxLength={40} /></Field>{note}</>
    onSubmit = act.submit(f => post('/api/custody/stock/receive', { ...body(f), unitCost: num(f.get('unitCost')), supplier: str(f.get('supplier')), invoiceNo: str(f.get('invoiceNo')), batchNo: str(f.get('batchNo')), bin: str(f.get('bin')) }), 'استُلمت الكمية.')
  } else if (kind === 'issue') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><WarehouseSelect label="من المستودع *" />{qtyF}
      <Field label="الصرف إلى"><select value={to} onChange={e => setTo(e.target.value)}><option value="holder">شخص (عهدة، بانتظار قبوله)</option><option value="vehicle">شاحنة (استهلاك مباشر)</option></select></Field>
      {to === 'vehicle' ? <><VehicleSelect onChange={setVehicleId} /><Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field></> : <><HolderSelect /><Field label="سلّمها"><input name="handoverBy" maxLength={100} /></Field>
        <Field inline label="وقّع المستلم عند الاستلام (يُعتمد فورًا)"><input type="checkbox" name="receiverSigned" /></Field></>}
      <WoOrReason vehicleId={to === 'vehicle' ? vehicleId : undefined} />{note}</>
    onSubmit = act.submit(f => post('/api/custody/stock/issue', { ...body(f), ...(to === 'holder' ? parseHolder(f.get('holder')) : {}), vehicleId: to === 'vehicle' ? str(f.get('vehicleId')) : undefined,
      workOrderId: str(f.get('workOrderId')), reason: str(f.get('reason')), km: num(f.get('km')), handoverBy: str(f.get('handoverBy')), receiverSigned: f.get('receiverSigned') === 'on' }), 'سُجّل الصرف.')
  } else if (kind === 'return') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><HolderSelect label="من (حامل العهدة) *" /><WarehouseSelect label="إلى المستودع *" />{qtyF}{note}</>
    onSubmit = act.submit(f => post('/api/custody/stock/return', { ...body(f), ...parseHolder(f.get('holder')) }), 'أُرجعت الكمية للمستودع.')
  } else if (kind === 'consume') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><HolderSelect label="من عهدة *" /><VehicleSelect onChange={setVehicleId} />{qtyF}<Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><WoOrReason vehicleId={vehicleId} /></>
    onSubmit = act.submit(f => post('/api/custody/stock/consume', { catalogId: str(f.get('catalogId')), qty: num(f.get('qty')), ...parseHolder(f.get('holder')), vehicleId: str(f.get('vehicleId')), workOrderId: str(f.get('workOrderId')), reason: str(f.get('reason')), km: num(f.get('km')) }), 'سُجّل الاستهلاك.')
  } else if (kind === 'transfer') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><HolderSelect name="from" label="من (حامل العهدة) *" /><HolderSelect name="to" label="إلى *" />{qtyF}<Field label="سلّمها"><input name="handoverBy" maxLength={100} /></Field>{note}</>
    onSubmit = act.submit(f => { const a = parseHolder(f.get('from')), b = parseHolder(f.get('to')); return post('/api/custody/holders/transfer', { catalogId: str(f.get('catalogId')), qty: num(f.get('qty')), fromKind: a.holderKind, fromId: a.holderId, toKind: b.holderKind, toId: b.holderId, handoverBy: str(f.get('handoverBy')), note: str(f.get('note')) }) }, 'سُجّل التسليم بانتظار قبول المستلم.')
  } else if (kind === 'move') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><WarehouseSelect name="fromWarehouseId" label="من المستودع *" /><WarehouseSelect name="toWarehouseId" label="إلى المستودع *" />{qtyF}{note}</>
    onSubmit = act.submit(f => post('/api/custody/stock/move', { catalogId: str(f.get('catalogId')), fromWarehouseId: str(f.get('fromWarehouseId')), toWarehouseId: str(f.get('toWarehouseId')), qty: num(f.get('qty')), note: str(f.get('note')) }), 'نُقلت الكمية.')
  } else if (kind === 'adjust') {
    content = <><CatalogSelect tracking="Quantity" label="الصنف *" /><WarehouseSelect label="المستودع *" /><Field label="الرصيد الصحيح *"><input name="newQty" type="number" min={0} step="0.01" required /></Field><Field label="سبب التسوية *"><input name="reason" required minLength={3} maxLength={300} /></Field></>
    onSubmit = act.submit(f => post('/api/custody/stock/adjust', { catalogId: str(f.get('catalogId')), warehouseId: str(f.get('warehouseId')), newQty: num(f.get('newQty')), reason: str(f.get('reason')) }), 'سُجّلت التسوية.')
  } else if (kind === 'count') return <CountForm />
  return (
    <form className="adm-form" onSubmit={onSubmit}>
      {act.banner}
      <div className="adm-grid">{content}</div>
      <div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy}>حفظ</Button></div>
    </form>
  )
}

function CountForm() {
  const act = useAction()
  const cat = useCatalog()
  const [whId, setWhId] = useState('')
  const stock = useQuery({ queryKey: ['custody', 'stock', whId], queryFn: () => api<StockView>(`/api/custody/stock?warehouseId=${whId}`), enabled: !!whId })
  const items = (cat.data ?? []).filter(c => c.tracking === 'Quantity' && c.isActive)
  const [result, setResult] = useState<{ no: string; lines: { name: string; recorded: number; actual: number }[]; missingParts: string[]; unexpectedParts: string[] } | null>(null)
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const lines = items.filter(c => str(f.get('c-' + c.id)) != null).map(c => ({ catalogId: c.id, actual: num(f.get('c-' + c.id)), bin: str(f.get('b-' + c.id)) }))
    const found = String(f.get('found') ?? '').split(/[\s,،]+/).map(s => s.trim()).filter(Boolean)
    act.run(async () => setResult(await post('/api/custody/counts', { warehouseId: whId, lines, foundParts: found, note: str(f.get('note')) })), 'سُجّل الجرد وطُبّقت التسويات.')
  }
  return (
    <form className="adm-form" onSubmit={save}>
      <p className="sub" style={{ margin: 0 }}>أدخل الكمية الفعلية لكل صنف، وامسح أرقام القطع الموجودة.</p>
      {act.banner}
      <div className="adm-grid"><Field label="المستودع *"><WhPlain value={whId} onChange={setWhId} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></div>
      {whId && <div className="tblw adm-boxed"><table className="ds-table">
        <thead><tr><th>الصنف</th><th className="n">المسجل</th><th>الفعلي (اتركه فارغًا إن لم يُعد)</th><th>موقع التخزين</th></tr></thead>
        <tbody>{items.map(c => { const b = stock.data?.balances.find(x => x.catalogId === c.id); return (
          <tr key={c.id}><td>{c.code} · {c.name}</td><td className="num">{money(b?.qty ?? 0)} {c.unit}</td><td><input name={'c-' + c.id} aria-label={`الفعلي: ${c.name}`} type="number" min={0} step="0.01" style={{ maxWidth: 140 }} /></td><td><input name={'b-' + c.id} aria-label={`موقع التخزين: ${c.name}`} defaultValue={b?.bin} maxLength={40} style={{ maxWidth: 160 }} /></td></tr>) })}</tbody>
      </table></div>}
      {whId && <Field label="أرقام القطع الفردية الموجودة فعليًا" hint="امسحها واحدة تلو الأخرى، كل رقم في سطر"><textarea name="found" rows={4} dir="ltr" /></Field>}
      <div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy} disabled={!whId}>تسجيل الجرد</Button></div>
      {result && <div className="cus-result"><b className="num">{result.no}</b>: {result.lines.filter(l => l.actual !== l.recorded).map(l => `${l.name}: ${l.recorded} → ${l.actual}`).join('، ') || 'لا فروقات في الكميات'}
        {result.missingParts.length > 0 && <div className="diff">قطع غير موجودة: {result.missingParts.join('، ')}</div>}
        {result.unexpectedParts.length > 0 && <div>أرقام غير متوقعة في هذا المستودع: {result.unexpectedParts.join('، ')}</div>}</div>}
    </form>
  )
}

function WhPlain({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const wh = useWarehouses()
  return <select value={value} onChange={e => onChange(e.target.value)} required><option value="">اختر</option>{wh.data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
}

// ── movements: issue, install, replace, transfer, remove; hand-overs ────────────────────────────────────────────
function MovesTab({ canEdit }: { canEdit: boolean }) {
  const [form, setForm] = useState('')
  const [status, setStatus] = useState('Pending')
  const [q, setQ] = useState('')
  const transfers = useTransfers()
  const forms: [string, string][] = [['issue', 'صرف عهدة'], ['install', 'تركيب على شاحنة'], ['replace', 'استبدال'], ['transfer', 'نقل عهدة / بين الشاحنات'], ['remove', 'فك من شاحنة'], ['return', 'إرجاع للمستودع'], ['clearance', 'إخلاء عهدة']]
  const base = transfers.data?.filter(t => matches(q, t.no, t.item, t.partNo, t.fromName, t.toName))
  const rows = base?.filter(t => !status || t.status === status)
  const pg = usePaged(rows, 20, q + status)
  const n = (s: string) => base?.filter(t => t.status === s).length ?? 0
  return (
    <>
      <ListCard className="cus-transfers"
        tabs={<StatusTabs label="حالة التسليم" value={status} onChange={setStatus} items={[
          { key: 'Pending', label: 'بانتظار القبول', count: n('Pending'), tone: n('Pending') ? 'warn' : undefined },
          { key: 'Accepted', label: 'مقبولة', count: n('Accepted') }, { key: 'Rejected', label: 'مرفوضة', count: n('Rejected'), tone: n('Rejected') ? 'crit' : undefined },
          { key: '', label: 'الكل', count: base?.length ?? '—' }]} />}
        toolbar={<Toolbar end={<>
          <ExportButton title="تسليمات العهد" path="/api/custody/transfers" columns={TRANSFER_X} filters={filterText([['الحالة', status && { Pending: 'بانتظار القبول', Accepted: 'مقبولة', Rejected: 'مرفوضة' }[status]], ['بحث', q.trim()]])}
            where={{ ...(status ? { eq: { status: [status] } } : {}), ...(q.trim() ? { q, qPaths: ['no', 'item', 'partNo', 'fromName', 'toName'] } : {}) }} />
          {canEdit && <ActionMenu text="حركة جديدة" label="حركة قطعة جديدة" items={forms.map(([k, l]) => ({ label: l, onClick: () => setForm(k) }))} />}</>}>
          <span className="ds-list-t"><ArrowRightLeft size={17} aria-hidden />التسليمات</span>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الرقم، الصنف، المسلِّم أو المستلم" aria-label="بحث في التسليمات" maxLength={60} />
        </Toolbar>}
        footer={pg.total > 0 && <Pager page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} unit="تسليم" />}>
        <TransfersTable rows={pg.rows} canDecide={canEdit} loading={transfers.isLoading} />
      </ListCard>
      {canEdit && <Drawer open={!!form} onClose={() => setForm('')} width={680} title={forms.find(x => x[0] === form)?.[1] ?? ''}>{form && <MoveForm key={form} kind={form} />}</Drawer>}
    </>
  )
}

const TRANSFER_TONE = { Pending: 'warn', Accepted: 'ok', Rejected: 'crit' } as const
export function TransfersTable({ rows, canDecide, loading }: { rows: Transfer[] | undefined; canDecide: boolean; loading?: boolean }) {
  const act = useAction()
  const [rejecting, setRejecting] = useState<Transfer | null>(null)
  const cols: Column<Transfer>[] = [
    { key: 'no', header: 'التسليم', sm: 'lead', render: t => <CellText main={t.no} sub={t.kindLabel} mainNum strong /> },
    { key: 'i', header: 'الصنف', render: t => <CellText main={t.item} sub={t.partNo ?? `× ${t.qty}`} subNum /> },
    { key: 'ft', header: 'من ← إلى', render: t => <CellText main={<>{t.fromName} <span className="sub" aria-hidden>←</span> {t.toName}</>} sub={`${t.fromType} ← ${t.toType}${t.handoverBy ? ` · سلّمها ${t.handoverBy}` : ''}`} /> },
    { key: 'd', header: 'التاريخ', render: t => <DateCell iso={t.requestedAt} /> },
    { key: 'st', header: 'الحالة', sm: 'full', render: t => <div className="cus-tr-st"><StatusCell chip={<Badge tone={TRANSFER_TONE[t.status]} dot>{t.statusLabel}</Badge>}
      reasons={[t.decisionNote, t.decidedBy ? `${t.decidedBy} · ${ksa(t.decidedAt)}` : null]} tone={t.status === 'Rejected' ? 'crit' : 'muted'} />
      {canDecide && t.status === 'Pending' && <div className="row noprint cus-decide">
        <Button size="sm" className="ok" icon={CircleCheck} disabled={act.busy} onClick={() => act.run(() => post(`/api/custody/transfers/${t.id}/accept`, { note: 'قبول نيابة عن المستلم بعد توقيعه' }), `قُبل التسليم ${t.no}.`)}>قبول</Button>
        <Button size="sm" variant="quiet" icon={X} disabled={act.busy} onClick={() => setRejecting(t)}>رفض</Button></div>}</div> },
  ]
  return (
    <>
      {act.banner && <div className="cus-banner">{act.banner}</div>}
      <DataTable columns={cols} rows={rows} rowKey={t => t.id} loading={loading} rowClass={t => t.status === 'Pending' ? 'warnrow' : undefined} empty="لا توجد تسليمات." />
      <ReasonModal open={!!rejecting} title={`رفض التسليم ${rejecting?.no ?? ''}`} label="سبب الرفض" confirm="رفض التسليم" busy={act.busy} onClose={() => setRejecting(null)}
        onSubmit={r => { const t = rejecting!; setRejecting(null); act.run(() => post(`/api/custody/transfers/${t.id}/reject`, { reason: r }), `رُفض التسليم ${t.no}.`) }} />
    </>
  )
}

function MoveForm({ kind }: { kind: string }) {
  const act = useSubmit()
  const all = useParts('take=2000')
  const meta = useMeta()
  const [vehicleId, setVehicleId] = useState('')
  const [oldPart, setOldPart] = useState<Part | undefined>()
  const [picked, setPicked] = useState<Part | undefined>()
  const [toKind, setToKind] = useState('driver')
  const parts = all.data ?? []
  const free = parts.filter(p => (p.status === 'Stock' || p.status === 'Issued') && !p.pendingTransfer)
  const s = (f: FormData, k: string) => str(f.get(k))
  const signed = <Field inline label="وقّع المستلم عند الاستلام (يُعتمد فورًا)"><input type="checkbox" name="receiverSigned" /></Field>
  let content: ReactNode
  let onSubmit = act.submit(async () => undefined, '')
  if (kind === 'issue') {
    content = <><PartPicker parts={parts.filter(p => p.status === 'Stock' && !p.pendingTransfer)} name="partId" label="القطعة (من المستودع) *" /><HolderSelect />
      <WoOrReason /><Field label="حالة القطعة"><input name="condition" maxLength={40} placeholder="جديد" /></Field><Field label="سلّمها"><input name="handoverBy" maxLength={100} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
      {signed}</>
    onSubmit = act.submit(f => post(`/api/custody/parts/${s(f, 'partId')}/issue`, { ...parseHolder(f.get('holder')), workOrderId: s(f, 'workOrderId'), reason: s(f, 'reason'), condition: s(f, 'condition'), handoverBy: s(f, 'handoverBy'), note: s(f, 'note'), receiverSigned: f.get('receiverSigned') === 'on' }), 'سُجّل الصرف (بانتظار قبول المستلم ما لم يوقّع).')
  } else if (kind === 'install') {
    content = <><PartPicker parts={free} name="partId" label="القطعة *" onPick={setPicked} /><VehicleSelect onChange={setVehicleId} />
      <Field label={picked?.category === 'إطار' ? 'الموضع *' : 'الموضع'}><input name="position" list="tyre-pos" maxLength={60} required={picked?.category === 'إطار'} /><datalist id="tyre-pos">{meta.data?.tyrePositions.map(p => <option key={p} value={p} />)}</datalist></Field>
      <Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="ساعات التشغيل"><input name="hours" type="number" min={0} /></Field><WoOrReason vehicleId={vehicleId} /><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>
    onSubmit = act.submit(f => post(`/api/custody/parts/${s(f, 'partId')}/install`, { vehicleId: s(f, 'vehicleId'), position: s(f, 'position'), km: num(f.get('km')), hours: num(f.get('hours')), workOrderId: s(f, 'workOrderId'), reason: s(f, 'reason'), note: s(f, 'note') }), 'رُكّبت القطعة.')
  } else if (kind === 'replace') {
    const installed = parts.filter(p => p.status === 'Installed' && (!vehicleId || p.vehicleId === vehicleId))
    content = <><VehicleSelect onChange={v => { setVehicleId(v); setOldPart(undefined) }} />
      <Field label="القطعة القديمة (المركّبة) *"><select name="oldPartId" required defaultValue="" onChange={e => setOldPart(parts.find(p => p.id === e.target.value))}><option value="">اختر</option>{installed.map(p => <option key={p.id} value={p.id}>{p.position ? `${p.position} · ` : ''}{p.name} · {p.internalNo}{p.serial ? ` · ${p.serial}` : ''}</option>)}</select></Field>
      <PartPicker parts={free.filter(p => !oldPart || p.category === oldPart.category)} name="newPartId" label="القطعة الجديدة *" />
      <Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="ساعات التشغيل"><input name="hours" type="number" min={0} /></Field>
      <Field label="سبب الاستبدال *"><input name="reasonText" required minLength={3} maxLength={300} /></Field>
      <FateFields /><WoOrReason vehicleId={vehicleId} reasonName="issueReason" /><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>
    onSubmit = act.submit(f => post('/api/custody/replace', { oldPartId: s(f, 'oldPartId'), newPartId: s(f, 'newPartId'), km: num(f.get('km')), hours: num(f.get('hours')), reason: s(f, 'reasonText'), oldPartFate: fateOf(f), workOrderId: s(f, 'workOrderId'), issueReason: s(f, 'issueReason'), note: s(f, 'note') }), 'تم الاستبدال وسُجّل مصير القطعة القديمة.')
  } else if (kind === 'transfer') {
    content = <><PartPicker parts={parts.filter(p => ['Stock', 'Issued', 'Installed'].includes(p.status) && !p.pendingTransfer)} name="partId" label="القطعة *" />
      <Field label="إلى"><select value={toKind} onChange={e => setToKind(e.target.value)}><option value="driver">شخص (سائق/موظف)</option><option value="warehouse">مستودع</option><option value="vehicle">شاحنة أخرى (لقطعة مركّبة)</option></select></Field>
      {toKind === 'driver' && <HolderSelect label="المستلم *" />}{toKind === 'warehouse' && <WarehouseSelect name="toId" label="المستودع *" />}
      {toKind === 'vehicle' && <><VehicleSelect name="toId" label="الشاحنة المستلمة *" /><Field label="الموضع"><input name="position" maxLength={60} /></Field><Field label="عداد الشاحنة المسلِّمة (كم)"><input name="km" type="number" min={0} /></Field></>}
      <Field label="حالة القطعة"><input name="condition" maxLength={40} /></Field><Field label="المسلِّم"><input name="handoverBy" maxLength={100} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>
    onSubmit = act.submit(f => { const h = parseHolder(f.get('holder')); return post(`/api/custody/parts/${s(f, 'partId')}/transfer`, { toKind: toKind === 'driver' ? h.holderKind : toKind, toId: toKind === 'driver' ? h.holderId : s(f, 'toId'), position: s(f, 'position'), km: num(f.get('km')), condition: s(f, 'condition'), handoverBy: s(f, 'handoverBy'), note: s(f, 'note') }) }, 'سُجّل التسليم بانتظار قبول المستلم.')
  } else if (kind === 'remove') {
    content = <><PartPicker parts={parts.filter(p => p.status === 'Installed')} name="partId" label="القطعة المركّبة *" /><Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="ساعات التشغيل"><input name="hours" type="number" min={0} /></Field>
      <Field label="سبب الفك *"><input name="reasonText" required minLength={3} maxLength={300} /></Field><FateFields /><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>
    onSubmit = act.submit(f => post(`/api/custody/parts/${s(f, 'partId')}/remove`, { km: num(f.get('km')), hours: num(f.get('hours')), reason: s(f, 'reasonText'), fate: fateOf(f), note: s(f, 'note') }), 'فُكّت القطعة وسُجّل مصيرها.')
  } else if (kind === 'return') {
    content = <><PartPicker parts={parts.filter(p => p.status === 'Issued' && !p.pendingTransfer)} name="partId" label="القطعة (من عهدة شخص) *" /><WarehouseSelect label="إلى المستودع *" /><Field label="موقع التخزين"><input name="bin" maxLength={40} /></Field><Field label="حالتها عند الإرجاع"><input name="condition" maxLength={40} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>
    onSubmit = act.submit(f => post(`/api/custody/parts/${s(f, 'partId')}/return`, { warehouseId: s(f, 'warehouseId'), bin: s(f, 'bin'), condition: s(f, 'condition'), note: s(f, 'note') }), 'أُرجعت القطعة للمستودع.')
  } else {
    content = <><HolderSelect label="الموظف أو السائق *" /><WarehouseSelect label="إرجاع الكل إلى المستودع *" /><Field label="سبب الإخلاء"><input name="note" maxLength={500} placeholder="نقل / انتهاء خدمة" /></Field></>
    onSubmit = act.submit(f => post('/api/custody/clearance', { ...parseHolder(f.get('holder')), warehouseId: s(f, 'warehouseId'), note: s(f, 'note') }), 'تم إخلاء العهدة. راجع تقرير «إخلاء العهدة» لطباعة البيان.')
  }
  return (
    <form className="adm-form" onSubmit={onSubmit}>
      {act.banner}
      <div className="adm-grid">{content}</div>
      <div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy}>حفظ</Button></div>
    </form>
  )
}

// ── work orders ─────────────────────────────────────────────────────────────────────────────────────────────────
function WorkOrdersTab({ canEdit, canSeeCost }: { canEdit: boolean; canSeeCost: boolean }) {
  const [open, setOpen] = useState<string>('true')
  const all = useWorkOrders()
  const wos = { data: all.data?.filter(w => open === '' || String(!w.closed) === open), isLoading: all.isLoading, error: all.error }
  const meta = useMeta()
  const act = useSubmit()
  const [q, setQ] = useState('')
  const [id, setId] = useState<string | null>(null)
  type W = NonNullable<typeof all.data>[number]
  const rows = wos.data?.filter(w => matches(q, w.no, w.plate, w.type, w.description, w.driver, w.workshop))
  const pg = usePaged(rows, 20, q + open)
  if (id) return <WorkOrderView id={id} canEdit={canEdit} onBack={() => setId(null)} />
  const cols: Column<W>[] = [
    { key: 'no', header: 'الأمر', sm: 'lead', render: w => <CellText main={w.no} sub={w.type} mainNum strong /> },
    { key: 'p', header: 'الشاحنة', render: w => <CellText main={w.plate} sub={w.driver ?? undefined} mainNum /> },
    { key: 'd', header: 'الوصف', wrap: true, sm: 'full', render: w => <span className="cus-wo-desc">{w.description}</span> },
    { key: 'o', header: 'فُتح', render: w => <DateCell iso={w.openedAt} time={false} /> },
    ...(canSeeCost ? [{ key: 'tc', header: 'التكلفة', num: true, render: (w: W) => <CellText main={<b>{money(w.total)}</b>} sub={`${w.operations} عملية`} mainNum /> }] : [{ key: 'n', header: 'عمليات', num: true, render: (w: W) => <span className="num">{w.operations}</span> }]),
    { key: 's', header: 'الحالة', render: w => <Badge tone={w.closed ? 'ok' : 'warn'} dot>{w.closed ? 'مغلق' : 'مفتوح'}</Badge> },
  ]
  const nOpen = all.data?.filter(w => !w.closed).length ?? 0
  return (
    <SplitLayout
      main={<ListCard className="cus-wos"
        tabs={<StatusTabs label="حالة الأوامر" value={open} onChange={setOpen} items={[{ key: 'true', label: 'المفتوحة', count: nOpen, tone: nOpen ? 'warn' : undefined }, { key: 'false', label: 'المغلقة', count: (all.data?.length ?? 0) - nOpen }, { key: '', label: 'الكل', count: all.data?.length ?? '—' }]} />}
        toolbar={<Toolbar end={<ExportButton title="أوامر الصيانة" path="/api/custody/workorders" columns={canSeeCost ? WO_X : WO_X.filter(c => !['partsCost', 'laborCost', 'total'].includes(c.path))}
          filters={filterText([['الحالة', open === 'true' ? 'المفتوحة' : open === 'false' ? 'المغلقة' : 'الكل'], ['بحث', q.trim()]])}
          where={{ ...(open ? { eq: { closed: [open === 'true' ? 'false' : 'true'] } } : {}), ...(q.trim() ? { q, qPaths: ['no', 'plate', 'type', 'description', 'driver', 'workshop'] } : {}) }} />}>
          <span className="ds-list-t"><ClipboardList size={17} aria-hidden />أوامر الصيانة</span>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الرقم، اللوحة، الوصف" aria-label="بحث في أوامر الصيانة" maxLength={60} /></Toolbar>}
        footer={pg.total > 0 && <Pager page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} unit="أمر" />}>
        <DataTable columns={cols} rows={pg.rows} rowKey={w => w.id} loading={wos.isLoading} error={wos.error} onRowClick={w => setId(w.id)} rowClass={w => w.closed ? undefined : 'warnrow'} empty="لا توجد أوامر صيانة." />
      </ListCard>}
      side={canEdit && <SideCard title="فتح أمر صيانة" icon={Wrench} headingLevel={3} sub="يُربط الأمر بالشاحنة، وتُضاف عليه القطع المصروفة لاحقًا.">
        <form className="adm-form" onSubmit={act.submit(f => post('/api/custody/workorders', { vehicleId: str(f.get('vehicleId')), type: str(f.get('type')), description: str(f.get('description')), workshop: str(f.get('workshop')), km: num(f.get('km')), laborCost: num(f.get('laborCost')) }), 'فُتح أمر الصيانة.')}>
          {act.banner}
          <VehicleSelect /><Field label="النوع *"><select name="type" required>{meta.data?.workOrderTypes.map(t => <option key={t}>{t}</option>)}</select></Field>
          <Field label="الوصف *"><textarea name="description" required minLength={3} maxLength={1000} rows={3} /></Field><Field label="الورشة"><input name="workshop" maxLength={100} /></Field>
          <div className="adm-grid two"><Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="الأجور"><input name="laborCost" type="number" min={0} step="0.01" /></Field></div>
          <Button type="submit" variant="primary" icon={Wrench} loading={act.busy}>فتح الأمر</Button>
        </form>
      </SideCard>} />
  )
}

interface WoDetail { id: string; no: string; plate: string; vehicleId: string; type: string; description: string; workshop?: string; km?: number; closed: boolean; openedAt: string; openedBy: string; closedAt?: string; closedBy?: string; closeNote?: string; laborCost?: number; partsCost?: number; total?: number; movements: Movement[]; attachments: { id: string; kind: string; fileName: string }[] }

function WorkOrderView({ id, canEdit, onBack }: { id: string; canEdit: boolean; onBack: () => void }) {
  const q = useQuery({ queryKey: ['custody', 'workorder', id], queryFn: () => api<WoDetail>(`/api/custody/workorders/${id}`) })
  const act = useSubmit()
  const w = q.data
  if (!w) return <div className="sub">جارٍ التحميل…</div>
  return (
    <>
      <div className="hub-tools noprint"><Button variant="quiet" size="sm" icon={ArrowRight} onClick={onBack}>أوامر الصيانة</Button><Button variant="quiet" size="sm" icon={Printer} onClick={() => window.print()}>طباعة</Button>
        <DocExport compact print={false} title="أمر صيانة" no={w.no} path={`/api/custody/workorders/${id}`} data={w} fields={WO_X.filter(c => c.path !== 'operations' && c.path !== 'total' && c.path !== 'driver').map(c => ({ ...c, sum: undefined }))}
          sheets={[{ name: 'القطع والمواد', rows: 'movements', columns: MOVE_X }] as XSheet[]} /></div>
      <DetailLayout
        main={<>
          <section className="ds-card cus-wo-head">
            <div className="cus-wo-t">
              <span className="ds-ph-ic"><Wrench size={22} aria-hidden /></span>
              <div><span className="sub">أمر صيانة · {w.type}</span><h2 className="num">{w.no}</h2></div>
              <Badge tone={w.closed ? 'ok' : 'warn'} dot>{w.closed ? 'مغلق' : 'مفتوح'}</Badge>
            </div>
            <p className="cus-wo-d">{w.description}</p>
          </section>
          <Card flush className="ds-list" title="القطع والمواد المصروفة على الأمر" icon={Package} actions={<span className="ds-count num">{w.movements.length}</span>}><MovesTable rows={w.movements} /></Card>
          {canEdit && !w.closed && (
            <Card title="إغلاق الأمر" icon={CircleCheck} className="noprint">
              <form className="adm-form" onSubmit={act.submit(f => post(`/api/custody/workorders/${id}/close`, { laborCost: num(f.get('laborCost')), note: str(f.get('note')) }), 'أُغلق أمر الصيانة.')}>
                {act.banner}
                <div className="adm-grid"><Field label="الأجور النهائية"><input name="laborCost" type="number" min={0} step="0.01" defaultValue={w.laborCost} /></Field><Field label="ملاحظة الإغلاق"><input name="note" maxLength={500} /></Field></div>
                <div className="adm-actions"><Button type="submit" className="ok" icon={CircleCheck} loading={act.busy}>إغلاق الأمر</Button></div>
              </form>
            </Card>)}
          <Attachments ownerType="workorder" ownerId={id} files={w.attachments} canEdit={canEdit} />
        </>}
        aside={<>
          <AsidePanel title="التكلفة">
            <div className="tf-cost"><b className="num">{money(w.total)}</b><span className="sub num">قطع {money(w.partsCost)} · أجور {money(w.laborCost)}</span></div>
          </AsidePanel>
          <AsidePanel title="بيانات الأمر">
            <FactList items={[
              { k: 'الشاحنة', v: <Link to={`/custody/truck/${w.vehicleId}`} className="num">{w.plate}</Link> },
              !!w.workshop && { k: 'الورشة', v: w.workshop }, w.km != null && { k: 'العداد', v: <span className="num">{w.km.toLocaleString('en-US')} كم</span> },
              { k: 'فُتح', v: <span><span className="num">{ksa(w.openedAt)}</span> · {w.openedBy}</span> },
              w.closed && { k: 'أُغلق', v: <span><span className="num">{ksa(w.closedAt)}</span> · {w.closedBy}{w.closeNote ? ` · ${w.closeNote}` : ''}</span> },
            ]} />
          </AsidePanel>
        </>} />
    </>
  )
}

export function MovesTable({ rows, showPart = true }: { rows: Movement[] | undefined; showPart?: boolean }) {
  const cols: Column<Movement>[] = [
    { key: 'at', header: 'التاريخ', render: m => <span className="num">{ksa(m.at)}</span> },
    { key: 'l', header: 'الحركة', sm: 'lead', render: m => <span><b>{m.label}</b>{m.relatedNo && <span className="sub num cus-sub">↔ {m.relatedNo}</span>}</span> },
    ...(showPart ? [{ key: 'p', header: 'القطعة / الصنف', render: (m: Movement) => <span>{m.partId ? <Link to={`/custody/part/${m.partId}`} className="num">{m.partNo ?? 'القطعة'}</Link> : null} {m.item}{!m.partId && <span className="num"> × {m.qty}</span>}</span> }] : []),
    { key: 'f', header: 'من', render: m => m.from || '—' },
    { key: 't', header: 'إلى', render: m => m.to || '—' },
    { key: 'w', header: 'أمر الصيانة', sm: 'hide', render: m => <span className="num">{m.workOrder || '—'}</span> },
    { key: 'r', header: 'السبب / المصير', wrap: true, render: m => [m.reason, m.fate && `المصير: ${m.fate}`, m.docRef, m.note].filter(Boolean).join(' · ') || '—' },
    { key: 'km', header: 'كم', num: true, sm: 'hide', render: m => m.km ?? '' },
    { key: 'h', header: 'ساعات', num: true, sm: 'hide', render: m => m.hours ?? '' },
    { key: 'c', header: 'التكلفة', num: true, sm: 'hide', render: m => m.cost != null ? money(m.cost) : '' },
    { key: 'by', header: 'بواسطة', render: m => <span>{m.by}{m.approvedBy && m.approvedBy !== m.by && <span className="sub cus-sub">اعتماد: {m.approvedBy}</span>}</span> },
  ]
  return <DataTable columns={cols} rows={rows} rowKey={m => m.id} empty="لا توجد حركات." />
}

// ── setup: warehouses, employees, catalog ───────────────────────────────────────────────────────────────────────
function SetupTab({ canEdit, canSeeCost }: { canEdit: boolean; canSeeCost: boolean }) {
  const wh = useWarehouses()
  const emps = useEmployees()
  const cat = useCatalog()
  const holders = useHolders()
  const meta = useMeta()
  const act = useSubmit()
  const [edit, setEdit] = useState<CatalogItem | null>(null)
  const [cq, setCq] = useState('')
  const catRows = cat.data?.filter(c => matches(cq, c.code, c.name, c.category, c.brand, c.model))
  const cpg = usePaged(catRows, 20, cq)
  function saveCat(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = { code: str(f.get('code')), name: str(f.get('name')), tracking: str(f.get('tracking')), category: str(f.get('category')), brand: str(f.get('brand')), model: str(f.get('model')), mfrPartNo: str(f.get('mfrPartNo')),
      unit: str(f.get('unit')), minQty: num(f.get('minQty')), reorderQty: num(f.get('reorderQty')), inspectEveryDays: num(f.get('inspectEveryDays')), unitCost: num(f.get('unitCost')), specs: str(f.get('specs')), isActive: f.get('isActive') !== 'off' }
    act.run(() => edit ? api(`/api/custody/catalog/${edit.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post('/api/custody/catalog', body), edit ? 'حُفظ الصنف.' : 'أُضيف الصنف.')
  }
  const catCols: Column<CatalogItem>[] = [
    { key: 'n', header: 'الصنف', sm: 'lead', render: c => <CellText main={c.name} sub={`${c.code} · ${c.category}`} strong /> },
    { key: 't', header: 'التتبع', render: c => <Badge tone={c.tracking === 'Individual' ? 'brand' : 'neutral'}>{c.tracking === 'Individual' ? 'فردي' : 'كمية'}</Badge> },
        { key: 's', header: 'المتوفر', num: true, render: c => <>{money(c.inStock)} <span className="sub">{c.unit}</span>{c.belowMin && <Badge tone="crit" className="adm-ms">تحت الحد</Badge>}</> },
    { key: 'm', header: 'الحد الأدنى', num: true, render: c => money(c.minQty) },
        { key: 'i', header: 'فحص كل', num: true, sm: 'hide', render: c => c.inspectEveryDays ? `${c.inspectEveryDays} يوم` : '' },
    ...(canSeeCost ? [{ key: 'u', header: 'سعر الوحدة', num: true, render: (c: CatalogItem) => money(c.unitCost) }] : []),
  ]
  return (
    <>
      {act.banner}
      <SplitLayout main={
        <ListCard className="cus-cat"
          toolbar={<Toolbar end={<><span className="sub"><b className="num">{catRows?.length ?? 0}</b> / <span className="num">{cat.data?.length ?? 0}</span> صنف</span>
            <ExportButton title="دليل الأصناف" path="/api/custody/catalog" columns={CAT_X} where={cq.trim() ? { q: cq, qPaths: ['code', 'name', 'category', 'brand', 'model'] } : undefined} filters={filterText([['بحث', cq.trim()]])} /></>}>
            <span className="ds-list-t"><Boxes size={17} aria-hidden />دليل الأصناف</span>
            <SearchInput value={cq} onChange={e => setCq(e.target.value)} placeholder="الرمز، الاسم أو الفئة" aria-label="بحث في الأصناف" maxLength={60} />
          </Toolbar>}
          footer={<>{cpg.total > cpg.size && <Pager page={cpg.page} size={cpg.size} total={cpg.total} onPage={cpg.setPage} unit="صنف" />}{canEdit && <span className="sub ds-list-note">انقر صنفًا لتعديله.</span>}</>}>
          <DataTable columns={catCols} rows={cpg.rows} rowKey={c => c.id} loading={cat.isLoading} rowClass={c => [c.belowMin ? 'flag' : '', edit?.id === c.id ? 'picked' : ''].join(' ').trim() || undefined} onRowClick={canEdit ? c => setEdit(c) : undefined} />
        </ListCard>}
        side={canEdit && <SideCard title={edit ? `تعديل الصنف ${edit.code}` : 'إضافة صنف'} icon={edit ? Wrench : PackagePlus}>
          <form className="adm-form" onSubmit={saveCat} key={edit?.id ?? 'new'}>
            <div className="adm-grid two">
              <Field label="رمز الصنف *"><input name="code" required maxLength={40} defaultValue={edit?.code} dir="ltr" /></Field>
              <Field label="الاسم *"><input name="name" required minLength={2} maxLength={150} defaultValue={edit?.name} /></Field>
              <Field label="طريقة التتبع *"><select name="tracking" defaultValue={edit?.tracking ?? 'Individual'}><option value="Individual">فردي (لكل قطعة رقم)</option><option value="Quantity">بالكمية</option></select></Field>
              <Field label="الفئة *"><select name="category" defaultValue={edit?.category}>{meta.data?.categories.map(c => <option key={c}>{c}</option>)}</select></Field>
              <Field label="الماركة"><input name="brand" maxLength={60} defaultValue={edit?.brand} /></Field>
              <Field label="الموديل"><input name="model" maxLength={60} defaultValue={edit?.model} /></Field>
              <Field label="رقم القطعة لدى المصنع"><input name="mfrPartNo" maxLength={60} defaultValue={edit?.mfrPartNo} dir="ltr" /></Field>
              <Field label="الوحدة"><input name="unit" maxLength={20} defaultValue={edit?.unit} /></Field>
              <Field label="الحد الأدنى"><input name="minQty" type="number" min={0} defaultValue={edit?.minQty} /></Field>
              <Field label="كمية إعادة الطلب"><input name="reorderQty" type="number" min={0} defaultValue={edit?.reorderQty} /></Field>
              <Field label="الفحص الدوري كل (يوم)"><input name="inspectEveryDays" type="number" min={1} defaultValue={edit?.inspectEveryDays} /></Field>
              {canSeeCost && <Field label="سعر الوحدة"><input name="unitCost" type="number" min={0} step="0.01" defaultValue={edit?.unitCost} /></Field>}
              <Field label="المواصفات"><input name="specs" maxLength={300} defaultValue={edit?.specs} /></Field>
            </div>
            <div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy}>{edit ? 'حفظ الصنف' : 'إضافة صنف'}</Button>{edit && <Button onClick={() => setEdit(null)}>إلغاء التعديل</Button>}</div>
          </form>
        </SideCard>} />
      <div className="ds-grid-2">
        <Card flush title="المستودعات" icon={WarehouseIcon} actions={<Count n={wh.data?.length} unit="مستودع" />}>
          {canEdit && <form className="adm-form adm-inline" onSubmit={act.submit(f => post('/api/custody/warehouses', { name: str(f.get('name')), location: str(f.get('location')), keeper: str(f.get('keeper')) }), 'أُضيف المستودع.')}>
            <div className="adm-grid"><Field label="الاسم *"><input name="name" required minLength={2} maxLength={100} /></Field><Field label="الموقع"><input name="location" maxLength={150} /></Field><Field label="أمين المستودع"><input name="keeper" maxLength={100} /></Field></div>
            <div className="adm-actions"><Button type="submit" variant="ghost" icon={PackagePlus}>إضافة</Button></div></form>}
          <DataTable columns={[{ key: 'n', header: 'الاسم', sm: 'lead', render: w => <b>{w.name}</b> }, { key: 'l', header: 'الموقع', render: w => w.location ?? '—' }, { key: 'k', header: 'الأمين', render: w => w.keeper ?? '—' }]}
            rows={wh.data} rowKey={w => w.id} loading={wh.isLoading} empty="لا توجد مستودعات." />
        </Card>
        <Card flush title="الموظفون والفنيون (حاملو العهد غير السائقين)" icon={UserRound} actions={<Count n={emps.data?.length} unit="موظف" />}>
          {canEdit && <form className="adm-form adm-inline" onSubmit={act.submit(f => post('/api/custody/employees', { name: str(f.get('name')), role: str(f.get('role')), empNo: str(f.get('empNo')), phone: str(f.get('phone')) }), 'أُضيف الموظف.')}>
            <div className="adm-grid"><Field label="الاسم *"><input name="name" required minLength={2} maxLength={100} /></Field><Field label="الوظيفة"><input name="role" maxLength={60} placeholder="فني إطارات" /></Field><Field label="الرقم الوظيفي"><input name="empNo" maxLength={30} /></Field><Field label="الجوال"><input name="phone" maxLength={20} dir="ltr" /></Field></div>
            <div className="adm-actions"><Button type="submit" variant="ghost" icon={PackagePlus}>إضافة</Button></div></form>}
          <DataTable columns={[{ key: 'n', header: 'الاسم', sm: 'lead', render: e => <b>{e.name}</b> }, { key: 'r', header: 'الوظيفة', render: e => e.role ?? '—' }, { key: 'no', header: 'الرقم', render: e => <span className="num">{e.empNo ?? '—'}</span> },
            { key: 'p', header: 'قطع بعهدته', num: true, render: e => holders.data?.find(h => h.id === e.id)?.parts ?? 0 }]}
            rows={emps.data} rowKey={e => e.id} loading={emps.isLoading} empty="لا يوجد موظفون." />
        </Card>
      </div>
      <div className="sub">الأيام بتوقيت السعودية. آخر تحديث: {day(new Date().toISOString())}</div>
    </>
  )
}
