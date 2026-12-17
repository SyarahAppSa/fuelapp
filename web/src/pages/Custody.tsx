// «العُهد وقطع الغيار»: where every part is, on which truck, who holds it, and what happened to it.
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, ArrowRightLeft, Boxes, CalendarClock, ClipboardList, CircleCheck, Hammer, Hourglass, Package, PackageOpen, PackagePlus, Printer, QrCode, Search, ShieldAlert,
  ShieldCheck, Truck, UserRound, Warehouse as WarehouseIcon, Wrench, X,
} from 'lucide-react'
import { api, ksa, post } from '../api'
import { useAction } from '../ui'
import {
  day, fateOf, holderLabel, money, num, parseHolder, str, useCatalog, useCMeters, useCVehicles, useEmployees, useHolders, useMeta, useParts, useTransfers,
  useWarehouses, useWorkOrders, type CatalogItem, type CVehicle, type Movement, type Part, type PartStatus, type Transfer,
} from '../custody'
import { CatalogSelect, FateFields, HolderSelect, PartPicker, VehicleSelect, WarehouseSelect, WoOrReason } from './CustodyForms'
import CustodyReports from './CustodyReports'
import Attachments from './CustodyAttachments'
import { Badge, Button, Card, DataTable, Field, KeyValue, PageHeader, SearchInput, StatStrip, StatTile, Tabs, type Column } from '../ds'
import { Count, PartChip, ReasonModal } from './adminKit'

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
  return (
    <>
      <PageHeader className="noprint" title="العُهد وقطع غيار الشاحنات" icon={Package}
        subtitle="أين كل قطعة، وعلى أي شاحنة، ومن يحملها، وما حدث لها — بالباركود وQR، مع قبول المستلم لكل تسليم." />
      <div className="noprint"><Tabs label="أقسام العهد" value={tab} onChange={k => setSp({ tab: k })} items={tabs.map(([k, l]) => ({ key: k, label: l }))} /></div>
      <div className="adm-body">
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

/** Part status chip (kept under its old name for the pages that import it). */
export function StatusChip({ s, label }: { s: PartStatus; label: string }) {
  return <PartChip s={s} label={label} />
}

// ── home: search (keyboard / barcode scanner), KPIs, pending hand-overs, trucks ───────────────────────────────────
interface SearchResult { exactPartId?: string; parts: Part[]; vehicles: { id: string; plate: string; internalNo?: string; make?: string; model?: string }[]; holders: { kind: string; id: string; name: string; role: string }[]; catalog: { id: string; code: string; name: string; category: string }[] }

function Home() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [res, setRes] = useState<SearchResult | null>(null)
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
  const truckCols: Column<CVehicle>[] = [
    { key: 'p', header: 'اللوحة', sm: 'lead', render: v => <span className="row" style={{ gap: 8 }}><span className="adm-dev"><Truck size={16} aria-hidden /></span><b className="num">{v.plate}</b></span> },
    { key: 'i', header: 'الرقم الداخلي', render: v => v.internalNo ?? '—' },
    { key: 'm', header: 'المركبة', render: v => [v.make, v.model].filter(Boolean).join(' ') || '—' },
    { key: 'd', header: 'السائق الحالي', render: v => v.driver ?? <span className="sub">—</span> },
    { key: 'n', header: 'قطع مركّبة', num: true, render: v => v.installed },
    { key: 'w', header: 'أوامر مفتوحة', num: true, render: v => v.openWorkOrders ? <Badge tone="warn">{v.openWorkOrders}</Badge> : <span className="sub">0</span> },
  ]
  return (
    <>
      <form className="cus-search" onSubmit={search} role="search">
        <span className="cus-search-ic"><QrCode size={22} aria-hidden /></span>
        <label className="cus-search-in"><span className="sr">بحث: لوحة الشاحنة، اسم الموظف أو السائق، الرقم التسلسلي، أو امسح الباركود / QR</span>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} autoFocus maxLength={80} placeholder="لوحة الشاحنة، اسم الموظف أو السائق، الرقم التسلسلي، أو امسح الباركود / QR — مثال: P-000123" /></label>
        <Button type="submit" variant="primary" icon={Search}>بحث</Button>
        {err && <div className="err cus-search-err">{err}</div>}
      </form>
      {res && (
        <Card flush title="نتائج البحث" icon={Search} actions={<Button size="sm" variant="quiet" icon={X} onClick={() => setRes(null)}>إغلاق</Button>}>
          {res.vehicles.length + res.holders.length + res.catalog.length > 0 && <div className="cus-hits">
            {res.vehicles.map(v => <Link key={v.id} className="chip tone-info" to={`/custody/truck/${v.id}`}><Truck size={13} aria-hidden /> <span className="num">{v.plate}</span></Link>)}
            {res.holders.map(h => <Link key={h.id} className="chip tone-neutral" to={`/custody?tab=reports&r=custody&holder=${h.kind}:${h.id}`}><UserRound size={13} aria-hidden /> {h.name} · {h.role}</Link>)}
            {res.catalog.map(c => <Link key={c.id} className="chip tone-neutral" to={`/custody?tab=parts&catalogId=${c.id}`}><Boxes size={13} aria-hidden /> {c.code} · {c.name}</Link>)}
          </div>}
          <PartsTable parts={res.parts} empty={res.parts.length + res.vehicles.length + res.holders.length + res.catalog.length === 0 ? 'لا نتائج.' : 'لا توجد قطع مطابقة.'} />
        </Card>
      )}
      <StatStrip min={180} label="ملخص العهد وقطع الغيار">
        <StatTile compact icon={Wrench} tone="ok" label="مركّبة على الشاحنات" value={count('Installed')} to="/custody?tab=parts&status=Installed" />
        <StatTile compact icon={WarehouseIcon} label="بالمستودع" value={count('Stock')} to="/custody?tab=parts&status=Stock" />
        <StatTile compact icon={UserRound} tone="info" label="عهد لدى الموظفين" value={count('Issued')} to="/custody?tab=parts&status=Issued" />
        <StatTile compact icon={Hammer} tone={count('Repair') ? 'warn' : ''} label="تحت الإصلاح" value={count('Repair')} to="/custody?tab=parts&status=Repair" />
        <StatTile compact icon={ShieldAlert} tone={bad ? 'crit' : ''} label="تالفة / مفقودة" value={bad} to="/custody?tab=reports&r=damaged" />
        <StatTile compact icon={PackageOpen} tone={below ? 'crit' : ''} label="أصناف عند الحد الأدنى" value={below} to="/custody?tab=reports&r=shortages" />
        <StatTile compact icon={ShieldCheck} tone={expiring ? 'warn' : ''} label="ضمان ينتهي خلال 30 يومًا" value={expiring} to="/custody?tab=reports&r=warranty" />
        <StatTile compact icon={CalendarClock} tone={inspect ? 'warn' : ''} label="فحص / صلاحية خلال 30 يومًا" value={inspect} to="/custody?tab=parts&due=1" />
        <StatTile compact icon={Hourglass} tone={pending.data?.length ? 'warn' : ''} label="تسليمات بانتظار القبول" value={pending.data?.length ?? 0} to="/custody?tab=moves" />
        <StatTile compact icon={ClipboardList} label="أوامر صيانة مفتوحة" value={wos.data?.length ?? 0} to="/custody?tab=wo" />
      </StatStrip>
      {(pending.data?.length ?? 0) > 0 && <Card flush title="تسليمات بانتظار قبول المستلم" icon={Hourglass} actions={<Count n={pending.data?.length} unit="تسليم" />}><TransfersTable rows={pending.data ?? []} canDecide={!!meta.data?.canEdit} /></Card>}
      <Card flush title="الشاحنات — افتح ملف الشاحنة" icon={Truck} actions={<Count n={vehicles.data?.length} unit="شاحنة" />}>
        <DataTable columns={truckCols} rows={vehicles.data} rowKey={v => v.id} loading={vehicles.isLoading} error={vehicles.error} onRowClick={v => nav(`/custody/truck/${v.id}`)} empty="لا توجد شاحنات." />
      </Card>
    </>
  )
}

export function PartsTable({ parts, cost, loading, empty }: { parts: Part[] | undefined; cost?: boolean; loading?: boolean; empty?: string }) {
  const nav = useNavigate()
  const cols: Column<Part>[] = [
    { key: 'no', header: 'رقم القطعة', sm: 'lead', render: p => <span><b className="num">{p.internalNo}</b>{p.pendingTransfer && <span className="sub cus-sub">تسليم معلّق {p.pendingTransfer}</span>}</span> },
    { key: 'n', header: 'الصنف', render: p => <span>{p.name}<span className="sub cus-sub">{p.code} · {p.category}</span></span> },
    { key: 's', header: 'الرقم التسلسلي', render: p => <span className="num">{p.serial ?? '—'}</span> },
    { key: 'b', header: 'الماركة', sm: 'hide', render: p => [p.brand, p.model].filter(Boolean).join(' ') || '—' },
    { key: 'st', header: 'الحالة', render: p => <PartChip s={p.status} label={p.statusLabel} /> },
    { key: 'l', header: 'الموقع / الحامل', wrap: true, render: p => p.location || '—' },
    { key: 'w', header: 'الضمان', render: p => <span className={p.warranty === 'ينتهي قريبًا' ? 'diff' : undefined}>{p.warranty}{p.warrantyEnd && <span className="sub num cus-sub">{p.warrantyEnd}</span>}</span> },
    ...(cost ? [{ key: 'c', header: 'التكلفة', num: true, render: (p: Part) => money(p.cost) }] : []),
  ]
  return <DataTable columns={cols} rows={parts} rowKey={p => p.id} loading={loading} onRowClick={p => nav(`/custody/part/${p.id}`)} empty={empty ?? 'لا توجد قطع مطابقة.'} />
}

// ── parts ───────────────────────────────────────────────────────────────────────────────────────────────────────
function PartsTab({ canEdit }: { canEdit: boolean }) {
  const [sp, setSp] = useSearchParams()
  const meta = useMeta()
  const wh = useWarehouses()
  const nav = useNavigate()
  const keys = ['q', 'status', 'category', 'warehouseId', 'catalogId']
  const qs = new URLSearchParams(keys.filter(k => sp.get(k)).map(k => [k, sp.get(k)!])).toString()
  const parts = useParts(qs + '&take=2000')
  const [adding, setAdding] = useState(false)
  const due = sp.get('due') === '1'
  const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)
  const rows = parts.data?.filter(p => !due || ((p.nextInspection && p.nextInspection <= soon) || (p.expiryDate && p.expiryDate <= soon)) && !['Scrapped', 'Lost'].includes(p.status))

  function filter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const next = new URLSearchParams({ tab: 'parts' })
    keys.forEach(k => { const v = str(f.get(k)); if (v) next.set(k, v) })
    setSp(next)
  }
  const n = rows?.length ?? 0
  return (
    <>
      <form className="adm-filter" onSubmit={filter} key={qs} role="search">
        <label className="adm-q"><span className="sr">بحث (رقم، تسلسلي، صنف، لوحة، حامل)</span><SearchInput name="q" defaultValue={sp.get('q') ?? ''} maxLength={60} placeholder="رقم القطعة، التسلسلي، الصنف، اللوحة، الحامل" /></label>
        <Field label="الحالة"><select name="status" defaultValue={sp.get('status') ?? ''}><option value="">الكل</option>{meta.data?.statuses.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="الفئة"><select name="category" defaultValue={sp.get('category') ?? ''}><option value="">الكل</option>{meta.data?.categories.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="المستودع"><select name="warehouseId" defaultValue={sp.get('warehouseId') ?? ''}><option value="">الكل</option>{wh.data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Button type="submit" variant="primary" icon={Search}>تصفية</Button>
      </form>
      <div className="adm-toolbar">
        <span className="sub">{due ? 'فحص أو صلاحية خلال 30 يومًا' : 'كل القطع المطابقة للتصفية'}</span>
        <div className="row">
          <Button icon={Printer} disabled={!n} onClick={() => nav(`/custody/labels?ids=${(rows ?? []).slice(0, 80).map(p => p.id).join(',')}`)}>طباعة ملصقات QR ({Math.min(n, 80)})</Button>
          {canEdit && <Button variant={adding ? 'secondary' : 'primary'} icon={adding ? X : undefined} onClick={() => setAdding(!adding)}>{adding ? 'إخفاء النموذج' : '+ استلام قطعة جديدة'}</Button>}
        </div>
      </div>
      {adding && canEdit && <NewPartForm />}
      <Card flush title={`القطع${due ? ' — فحص أو صلاحية خلال 30 يومًا' : ''}`} icon={Package} actions={<Count n={n} unit="قطعة" />}>
        <PartsTable parts={rows} cost={meta.data?.canSeeCost} loading={parts.isLoading} />
      </Card>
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
    <Card title="استلام قطعة فردية" icon={PackagePlus} sub="يصدر النظام رقمًا داخليًا ورمز QR للقطعة.">
      <form className="adm-form" onSubmit={save}>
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
    </Card>
  )
}

/** A row of action choices (pill buttons) above a form. */
function ActionPicker({ items, value, onChange, label }: { items: [string, string][]; value: string; onChange: (k: string) => void; label: string }) {
  return <div className="cus-acts" role="group" aria-label={label}>{items.map(([k, l]) => <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(value === k ? '' : k)}>{l}</button>)}</div>
}

// ── quantity stock ──────────────────────────────────────────────────────────────────────────────────────────────
interface StockView { balances: { catalogId: string; code: string; name: string; unit?: string; category: string; warehouseId: string; warehouse: string; qty: number; bin?: string; min?: number; total: number; belowMin: boolean; value?: number }[]; custody: { holderKind: string; holderId: string; holder: string; catalogId: string; code: string; name: string; unit?: string; qty: number; since: string }[] }

function StockTab({ canEdit, canSeeCost }: { canEdit: boolean; canSeeCost: boolean }) {
  const [whId, setWhId] = useState('')
  const stock = useQuery({ queryKey: ['custody', 'stock', whId], queryFn: () => api<StockView>(`/api/custody/stock${whId ? `?warehouseId=${whId}` : ''}`) })
  const wh = useWarehouses()
  const [form, setForm] = useState('')
  const forms: [string, string][] = [['receive', 'استلام كمية'], ['issue', 'صرف كمية'], ['return', 'إرجاع من عهدة'], ['consume', 'استهلاك من عهدة على شاحنة'], ['transfer', 'نقل عهدة كمية'], ['move', 'نقل بين المستودعات'], ['adjust', 'تسوية'], ['count', 'جرد مستودع']]
  type B = StockView['balances'][number]; type C = StockView['custody'][number]
  const balCols: Column<B>[] = [
    { key: 'c', header: 'رمز الصنف', render: b => <span className="num">{b.code}</span> },
    { key: 'n', header: 'الصنف', sm: 'lead', render: b => <span><b>{b.name}</b><span className="sub cus-sub">{b.category}</span></span> },
    { key: 'w', header: 'المستودع', render: b => b.warehouse },
    { key: 'bin', header: 'موقع التخزين', render: b => b.bin ?? '—' },
    { key: 'q', header: 'الرصيد', num: true, render: b => <><b>{money(b.qty)}</b> <span className="sub">{b.unit}</span>{b.belowMin && <Badge tone="crit" className="adm-ms">تحت الحد</Badge>}</> },
    { key: 't', header: 'الإجمالي', num: true, render: b => money(b.total) },
    { key: 'm', header: 'الحد الأدنى', num: true, render: b => money(b.min) },
    ...(canSeeCost ? [{ key: 'v', header: 'القيمة', num: true, render: (b: B) => money(b.value) }] : []),
  ]
  const cusCols: Column<C>[] = [
    { key: 'h', header: 'الحامل', sm: 'lead', render: c => <b>{c.holder}</b> },
    { key: 'k', header: 'النوع', render: c => holderLabel(c.holderKind) },
    { key: 'i', header: 'الصنف', render: c => `${c.code} · ${c.name}` },
    { key: 'q', header: 'الكمية', num: true, render: c => <>{money(c.qty)} <span className="sub">{c.unit}</span></> },
    { key: 's', header: 'منذ', render: c => <span className="num">{ksa(c.since)}</span> },
  ]
  return (
    <>
      <div className="adm-toolbar">
        <Field label="المستودع"><select value={whId} onChange={e => setWhId(e.target.value)}><option value="">كل المستودعات</option>{wh.data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        {canEdit && <ActionPicker label="حركة مخزون" items={forms} value={form} onChange={setForm} />}
      </div>
      {canEdit && form && <Card title={forms.find(x => x[0] === form)?.[1]} icon={Boxes}><StockForm kind={form} /></Card>}
      <Card flush title="أرصدة الأصناف بالكمية" icon={Boxes} actions={<Count n={stock.data?.balances.length} unit="رصيد" />}>
        <DataTable columns={balCols} rows={stock.data?.balances} rowKey={b => b.catalogId + b.warehouseId} rowClass={b => b.belowMin ? 'flag' : undefined} loading={stock.isLoading} error={stock.error} empty="لا توجد أرصدة." />
      </Card>
      <Card flush title="مواد بالكمية في عهدة الأشخاص" icon={UserRound} actions={<Count n={stock.data?.custody.length} unit="عهدة" />}>
        <DataTable columns={cusCols} rows={stock.data?.custody} rowKey={c => c.holderId + c.catalogId} loading={stock.isLoading} empty="لا توجد مواد في عهدة الأشخاص." />
      </Card>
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
  const transfers = useTransfers(status || undefined)
  const forms: [string, string][] = [['issue', 'صرف عهدة'], ['install', 'تركيب على شاحنة'], ['replace', 'استبدال'], ['transfer', 'نقل عهدة / بين الشاحنات'], ['remove', 'فك من شاحنة'], ['return', 'إرجاع للمستودع'], ['clearance', 'إخلاء عهدة']]
  return (
    <>
      {canEdit && <div className="adm-toolbar"><span className="sub">حركة جديدة:</span><ActionPicker label="حركة قطعة" items={forms} value={form} onChange={setForm} /></div>}
      {canEdit && form && <Card title={forms.find(x => x[0] === form)?.[1]} icon={ArrowRightLeft}><MoveForm key={form} kind={form} /></Card>}
      <Card flush title="التسليمات (تسليم ← قبول المستلم)" icon={ArrowRightLeft}
        actions={<Tabs variant="seg" label="حالة التسليم" value={status || 'all'} onChange={k => setStatus(k === 'all' ? '' : k)} items={[{ key: 'Pending', label: 'بانتظار القبول' }, { key: 'Accepted', label: 'مقبولة' }, { key: 'Rejected', label: 'مرفوضة' }, { key: 'all', label: 'الكل' }]} />}>
        <TransfersTable rows={transfers.data} canDecide={canEdit} loading={transfers.isLoading} />
      </Card>
    </>
  )
}

const TRANSFER_TONE = { Pending: 'warn', Accepted: 'ok', Rejected: 'crit' } as const
export function TransfersTable({ rows, canDecide, loading }: { rows: Transfer[] | undefined; canDecide: boolean; loading?: boolean }) {
  const act = useAction()
  const [rejecting, setRejecting] = useState<Transfer | null>(null)
  const cols: Column<Transfer>[] = [
    { key: 'no', header: 'الرقم', sm: 'lead', render: t => <b className="num">{t.no}</b> },
    { key: 'st', header: 'الحالة', wrap: true, render: t => <div className="cus-tr-st"><Badge tone={TRANSFER_TONE[t.status]} dot>{t.statusLabel}</Badge>
      {t.decidedBy && <span className="sub cus-sub">{t.decidedBy} · <span className="num">{ksa(t.decidedAt)}</span></span>}{t.decisionNote && <span className="sub cus-sub">{t.decisionNote}</span>}
      {canDecide && t.status === 'Pending' && <div className="row noprint cus-decide">
        <Button size="sm" className="ok" icon={CircleCheck} disabled={act.busy} onClick={() => act.run(() => post(`/api/custody/transfers/${t.id}/accept`, { note: 'قبول نيابة عن المستلم بعد توقيعه' }), `قُبل التسليم ${t.no}.`)}>قبول</Button>
        <Button size="sm" variant="quiet" icon={X} disabled={act.busy} onClick={() => setRejecting(t)}>رفض</Button></div>}</div> },
    { key: 'k', header: 'النوع', render: t => t.kindLabel },
    { key: 'i', header: 'الصنف', render: t => <span>{t.item}<span className="sub num cus-sub">{t.partNo ?? `× ${t.qty}`}</span></span> },
    { key: 'f', header: 'من', wrap: true, render: t => <span><span className="sub">{t.fromType}:</span> {t.fromName}</span> },
    { key: 'to', header: 'إلى', wrap: true, render: t => <span><span className="sub">{t.toType}:</span> {t.toName}</span> },
    { key: 'b', header: 'سلّمها', render: t => t.handoverBy ?? t.requestedBy },
    { key: 'd', header: 'التاريخ', render: t => <span className="num">{ksa(t.requestedAt)}</span> },
  ]
  return (
    <>
      {act.banner && <div className="cus-banner">{act.banner}</div>}
      <DataTable columns={cols} rows={rows} rowKey={t => t.id} loading={loading} empty="لا توجد تسليمات." />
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
  const wos = useWorkOrders(open === '' ? undefined : open === 'true')
  const meta = useMeta()
  const act = useSubmit()
  const [id, setId] = useState<string | null>(null)
  if (id) return <WorkOrderView id={id} canEdit={canEdit} onBack={() => setId(null)} />
  type W = NonNullable<typeof wos.data>[number]
  const cols: Column<W>[] = [
    { key: 'no', header: 'الرقم', sm: 'lead', render: w => <b className="num">{w.no}</b> },
    { key: 'p', header: 'الشاحنة', render: w => <span className="num">{w.plate}</span> },
    { key: 't', header: 'النوع', render: w => w.type },
    { key: 'd', header: 'الوصف', wrap: true, render: w => w.description },
    { key: 'dr', header: 'السائق', render: w => w.driver ?? '—' },
    { key: 'o', header: 'فُتح', render: w => <span className="num">{ksa(w.openedAt)}</span> },
    { key: 'n', header: 'عمليات', num: true, render: w => w.operations },
    ...(canSeeCost ? [
      { key: 'pc', header: 'القطع', num: true, render: (w: W) => money(w.partsCost) },
      { key: 'lc', header: 'الأجور', num: true, render: (w: W) => money(w.laborCost) },
      { key: 'tc', header: 'الإجمالي', num: true, render: (w: W) => <b>{money(w.total)}</b> }] : []),
    { key: 's', header: 'الحالة', render: w => <Badge tone={w.closed ? 'ok' : 'warn'} dot>{w.closed ? 'مغلق' : 'مفتوح'}</Badge> },
  ]
  return (
    <>
      {canEdit && <Card title="فتح أمر صيانة" icon={Wrench} headingLevel={3}>
        <form className="adm-form" onSubmit={act.submit(f => post('/api/custody/workorders', { vehicleId: str(f.get('vehicleId')), type: str(f.get('type')), description: str(f.get('description')), workshop: str(f.get('workshop')), km: num(f.get('km')), laborCost: num(f.get('laborCost')) }), 'فُتح أمر الصيانة.')}>
          {act.banner}
          <div className="adm-grid"><VehicleSelect /><Field label="النوع *"><select name="type" required>{meta.data?.workOrderTypes.map(t => <option key={t}>{t}</option>)}</select></Field>
            <Field label="الوصف *"><input name="description" required minLength={3} maxLength={1000} /></Field><Field label="الورشة"><input name="workshop" maxLength={100} /></Field>
            <Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="الأجور"><input name="laborCost" type="number" min={0} step="0.01" /></Field></div>
          <div className="adm-actions"><Button type="submit" variant="primary" icon={Wrench} loading={act.busy}>فتح الأمر</Button></div>
        </form>
      </Card>}
      <Card flush title="أوامر الصيانة" icon={ClipboardList}
        actions={<Tabs variant="seg" label="حالة الأوامر" value={open || 'all'} onChange={k => setOpen(k === 'all' ? '' : k)} items={[{ key: 'true', label: 'المفتوحة' }, { key: 'false', label: 'المغلقة' }, { key: 'all', label: 'الكل' }]} />}>
        <DataTable columns={cols} rows={wos.data} rowKey={w => w.id} loading={wos.isLoading} error={wos.error} onRowClick={w => setId(w.id)} empty="لا توجد أوامر صيانة." />
      </Card>
    </>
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
      <div className="hub-tools noprint"><Button variant="quiet" size="sm" icon={ArrowRight} onClick={onBack}>أوامر الصيانة</Button><Button variant="quiet" size="sm" icon={Printer} onClick={() => window.print()}>طباعة</Button></div>
      <section className="ds-card cus-wo-head">
        <div className="cus-wo-t">
          <span className="ds-ph-ic"><Wrench size={22} aria-hidden /></span>
          <div><span className="sub">أمر صيانة</span><h2 className="num">{w.no}</h2></div>
          <Badge tone={w.closed ? 'ok' : 'warn'} dot>{w.closed ? 'مغلق' : 'مفتوح'}</Badge>
        </div>
        <KeyValue items={[
          { k: 'الشاحنة', v: <Link to={`/custody/truck/${w.vehicleId}`} className="num">{w.plate}</Link> }, { k: 'النوع', v: w.type }, { k: 'الوصف', v: w.description },
          { k: 'الورشة', v: w.workshop ?? '—' }, { k: 'العداد', v: w.km != null ? <span className="num">{w.km.toLocaleString('en-US')} كم</span> : '—' },
          { k: 'فُتح', v: <span className="num">{ksa(w.openedAt)} · {w.openedBy}</span> },
          ...(w.closed ? [{ k: 'أُغلق', v: <span className="num">{ksa(w.closedAt)} · {w.closedBy}{w.closeNote ? ` · ${w.closeNote}` : ''}</span> }] : []),
          { k: 'التكلفة (قطع + أجور)', v: <><b className="num">{money(w.total)}</b> <span className="sub num">قطع {money(w.partsCost)} · أجور {money(w.laborCost)}</span></> },
        ]} />
      </section>
      <Card flush title="القطع والمواد المصروفة على الأمر" icon={Package}><MovesTable rows={w.movements} /></Card>
      {canEdit && !w.closed && (
        <Card title="إغلاق الأمر" icon={CircleCheck} className="noprint">
          <form className="adm-form" onSubmit={act.submit(f => post(`/api/custody/workorders/${id}/close`, { laborCost: num(f.get('laborCost')), note: str(f.get('note')) }), 'أُغلق أمر الصيانة.')}>
            {act.banner}
            <div className="adm-grid"><Field label="الأجور النهائية"><input name="laborCost" type="number" min={0} step="0.01" defaultValue={w.laborCost} /></Field><Field label="ملاحظة الإغلاق"><input name="note" maxLength={500} /></Field></div>
            <div className="adm-actions"><Button type="submit" className="ok" icon={CircleCheck} loading={act.busy}>إغلاق الأمر</Button></div>
          </form>
        </Card>)}
      <Attachments ownerType="workorder" ownerId={id} files={w.attachments} canEdit={canEdit} />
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
  function saveCat(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = { code: str(f.get('code')), name: str(f.get('name')), tracking: str(f.get('tracking')), category: str(f.get('category')), brand: str(f.get('brand')), model: str(f.get('model')), mfrPartNo: str(f.get('mfrPartNo')),
      unit: str(f.get('unit')), minQty: num(f.get('minQty')), reorderQty: num(f.get('reorderQty')), inspectEveryDays: num(f.get('inspectEveryDays')), unitCost: num(f.get('unitCost')), specs: str(f.get('specs')), isActive: f.get('isActive') !== 'off' }
    act.run(() => edit ? api(`/api/custody/catalog/${edit.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post('/api/custody/catalog', body), edit ? 'حُفظ الصنف.' : 'أُضيف الصنف.')
  }
  const catCols: Column<CatalogItem>[] = [
    { key: 'c', header: 'الرمز', render: c => <span className="num">{c.code}</span> },
    { key: 'n', header: 'الاسم', sm: 'lead', render: c => <b>{c.name}</b> },
    { key: 'g', header: 'الفئة', render: c => c.category },
    { key: 't', header: 'التتبع', render: c => <Badge tone={c.tracking === 'Individual' ? 'brand' : 'neutral'}>{c.tracking === 'Individual' ? 'فردي' : 'كمية'}</Badge> },
    { key: 'b', header: 'الماركة', sm: 'hide', render: c => [c.brand, c.model].filter(Boolean).join(' ') || '—' },
    { key: 's', header: 'المتوفر', num: true, render: c => <>{money(c.inStock)} <span className="sub">{c.unit}</span>{c.belowMin && <Badge tone="crit" className="adm-ms">تحت الحد</Badge>}</> },
    { key: 'm', header: 'الحد الأدنى', num: true, render: c => money(c.minQty) },
    { key: 'r', header: 'إعادة الطلب', num: true, sm: 'hide', render: c => money(c.reorderQty) },
    { key: 'i', header: 'فحص كل', num: true, sm: 'hide', render: c => c.inspectEveryDays ? `${c.inspectEveryDays} يوم` : '' },
    ...(canSeeCost ? [{ key: 'u', header: 'سعر الوحدة', num: true, render: (c: CatalogItem) => money(c.unitCost) }] : []),
  ]
  return (
    <>
      {act.banner}
      <div className={`adm-split${canEdit ? '' : ' solo'}`}>
        <Card flush title="الأصناف (دليل قطع الغيار والمواد)" icon={Boxes} actions={<Count n={cat.data?.length} unit="صنف" />} footer={canEdit && <span className="sub">انقر صنفًا لتعديله.</span>}>
          <DataTable columns={catCols} rows={cat.data} rowKey={c => c.id} loading={cat.isLoading} rowClass={c => [c.belowMin ? 'flag' : '', edit?.id === c.id ? 'picked' : ''].join(' ').trim() || undefined} onRowClick={canEdit ? c => setEdit(c) : undefined} />
        </Card>
        {canEdit && <Card title={edit ? `تعديل الصنف ${edit.code}` : 'إضافة صنف'} icon={edit ? Wrench : PackagePlus} className="adm-side">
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
        </Card>}
      </div>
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
