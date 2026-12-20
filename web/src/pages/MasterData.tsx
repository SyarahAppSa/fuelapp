// «البيانات الأساسية»: filling sites, vehicles, drivers, customers / destinations, meters, and the company settings.
// Each tab is the list (with a quick filter) beside its «add» form; the server validates every entry.
import { useState, type FormEvent } from 'react'
import { Database, Fuel, Gauge, IdCard, MapPin, Plus, Truck, UserRound } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { api, can, fmt, post } from '../api'
import { useMe } from '../App'
import { DocsPanel } from './Documents'
import CompanySettingsForm from './CompanySettings'
import { DriverLink, driverTypes, formData, stationTypes, useAction, useCustomers, useDrivers, useMeters, useStations, useVehicles, type Customer, type Driver, type Meter, type Station, type Vehicle } from '../ui'
import { Badge, Button, CellText, DataTable, Drawer, ExportButton, Field, ListCard, type XField, Modal, PageHeader, SearchInput, SideCard, SplitLayout, Tabs, Toolbar, type Column } from '../ds'
import { matches } from './adminKit'
import { useCarriers } from '../sales'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

const X_STATIONS: XField[] = [{ path: 'name', label: 'الاسم' }, { path: 'type', label: 'النوع', map: { Station: 'محطة', MaysanYard: 'حوش ميسان', Aramco: 'أرامكو' } }, { path: 'city', label: 'المدينة' }]
const X_VEHICLES: XField[] = [{ path: 'plate', label: 'اللوحة' }, { path: 'internalNo', label: 'الرقم الداخلي' }, { path: 'kind', label: 'نوع المركبة' }, { path: 'capacity', label: 'السعة (لتر)', type: 'number', sum: true },
  { path: 'make', label: 'الشركة المصنعة' }, { path: 'model', label: 'الطراز' }, { path: 'year', label: 'سنة الصنع', type: 'int' }, { path: 'trailerPlate', label: 'لوحة المقطورة' },
  { path: 'status', label: 'حالة التشغيل', map: { Active: 'في الخدمة', Suspended: 'موقوفة', OutOfService: 'خارج الخدمة' }, fallback: 'في الخدمة' }, { path: 'statusReason', label: 'سبب الحالة' }]
const X_DRIVERS: XField[] = [{ path: 'name', label: 'الاسم' }, { path: 'empNo', label: 'الرقم الوظيفي' }, { path: 'phone', label: 'الجوال' }, { path: 'type', label: 'النوع', map: { Aramco: 'سائق أرامكو', SmallTruck: 'سائق شاحنة صغيرة' } }]
const X_CUSTOMERS: XField[] = [{ path: 'name', label: 'العميل' }, { path: 'project', label: 'المشروع' }, { path: 'site', label: 'موقع التسليم' }, { path: 'code', label: 'رمز الموقع' }, { path: 'recipient', label: 'المستلم' }]
const X_METERS: XField[] = [{ path: 'serial', label: 'الرقم التسلسلي' }, { path: 'kind', label: 'النوع' }]

type Tab = 'stations' | 'vehicles' | 'drivers' | 'customers' | 'meters' | 'company'

/** The list of one tab (search + count + the table) beside its «add» form (a sticky side card; after the list on narrow screens). */
function Split({ title, icon: Icon, count, shown, unit, q, setQ, table, form, x }: { title: string; icon: LucideIcon; count?: number; shown?: number; unit: string; q: string; setQ: (v: string) => void; table: ReactNode; form?: ReactNode
  /** «تنزيل Excel»: the tab's endpoint, its columns and the ids on screen while searching */ x?: { path: string; columns: XField[]; ids?: string[] } }) {
  return <SplitLayout side={form} main={
    <ListCard className="md-list" toolbar={<Toolbar end={<><span className="sub"><b className="num">{q ? `${shown ?? 0} / ${count ?? 0}` : count ?? 0}</b> {unit}</span>
      {x && <ExportButton title={title} path={x.path} columns={x.columns} only={q ? x.ids ?? [] : undefined} where={q ? { q, qPaths: x.columns.map(c => c.path) } : undefined} filters={q ? `بحث: ${q}` : undefined} />}</>}>
      <span className="ds-list-t"><Icon size={17} aria-hidden />{title}</span>
      <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث في القائمة" aria-label={`تصفية ${title}`} maxLength={60} />
      {form && <a className="btn sm ghost md-jump" href="#md-add"><Plus size={15} aria-hidden />إضافة</a>}
    </Toolbar>}>{table}</ListCard>} />
}

export default function MasterData() {
  const { data: me } = useMe()
  const [sp] = useSearchParams()   // ?tab=drivers (from «ملف السائق»)
  const [tab, setTab] = useState<Tab>(() => (['stations', 'vehicles', 'drivers', 'customers', 'meters', 'company'] as const).find(t => t === sp.get('tab')) ?? 'stations')
  const [docsOf, setDocsOf] = useState<string | null>(null)
  const [codeOf, setCodeOf] = useState<Customer | null>(null)
  const [q, setQ] = useState('')
  const edit = can(me, 'Master', 'Edit')
  const act = useAction()
  const stations = useStations(), vehicles = useVehicles(), drivers = useDrivers(), customers = useCustomers(), meters = useMeters()
  const carriers = useCarriers(can(me, 'Sales') || can(me, 'Ops'))
  const carrierName = (id?: string | null) => id ? carriers.data?.find(c => c.id === id)?.name ?? 'ناقل' : null
  const carrierSelect = (carriers.data?.length ?? 0) > 0 && <Field label="الناقل" hint="فارغ = أسطول الشركة؛ رحلات الناقل تُحسب تكلفتها من تعرفته أو فاتورته.">
    <select name="carrierId" defaultValue=""><option value="">أسطول الشركة</option>{carriers.data?.filter(c => c.isActive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>

  function add(e: FormEvent<HTMLFormElement>, path: string, numeric: string[] = []) {
    e.preventDefault()
    const form = e.currentTarget
    const body = formData(form, numeric)
    act.run(async () => { await post(`/api/master/${path}`, body); form.reset() }, 'تمت الإضافة.')
  }
  const addForm = (title: string, path: string, button: string, fields: ReactNode, numeric: string[] = [], sub?: string) => edit && (
    <SideCard title={title} icon={Plus} id="md-add" sub={sub ?? 'الحقول المعلَّمة بـ * مطلوبة؛ يتحقق الخادم من كل إدخال.'}>
      <form className="adm-form" onSubmit={e => add(e, path, numeric)}>
        {act.banner}
        {fields}
        <Button type="submit" variant="primary" icon={Plus} loading={act.busy}>{button}</Button>
      </form>
    </SideCard>)

  const stationCols: Column<Station>[] = [
    { key: 'n', header: 'الاسم', sm: 'lead', render: s => <b>{s.name}</b> },
    { key: 't', header: 'النوع', render: s => <span className={`chip src-${s.type}`}>{stationTypes[s.type]}</span> },
    { key: 'c', header: 'المدينة', render: s => s.city ?? '—' },
  ]
  const vehicleCols: Column<Vehicle>[] = [
    { key: 'p', header: 'اللوحة', sm: 'lead', render: v => <CellText main={v.plate} sub={v.internalNo} mainNum subNum strong /> },
    { key: 'm', header: 'المركبة', render: v => <CellText main={[v.make, v.model].filter(Boolean).join(' ') || '—'} sub={v.year ? String(v.year) : undefined} subNum /> },
    { key: 'c', header: 'السعة (لتر)', num: true, render: v => <CellText main={fmt(v.capacity)} sub={v.kind ?? undefined} mainNum /> },
    { key: 'ow', header: 'التبعية', render: v => v.carrierId ? <Badge tone="info">{carrierName(v.carrierId)}</Badge> : <span className="sub">أسطول الشركة</span> },
    { key: 'mt', header: 'العداد', render: v => { const m = meters.data?.find(x => x.id === v.meterId); return m ? <span className="num">{m.serial}</span> : <span className="sub">بدون عداد</span> } },
    { key: 'f', header: <span className="sr">ملف الشاحنة</span>, smLabel: 'ملف الشاحنة', sm: 'hide', render: v => <Button size="sm" variant="quiet" icon={Truck} to={`/custody/truck/${v.id}`}>ملف الشاحنة</Button> },
  ]
  const driverCols: Column<Driver>[] = [
    { key: 'n', header: 'الاسم', sm: 'lead', render: d => <b><DriverLink id={d.id} name={d.name} /></b> },
    { key: 'e', header: 'الرقم الوظيفي', render: d => <span className="num">{d.empNo ?? '—'}</span> },
    { key: 'p', header: 'الجوال', render: d => <span className="num">{d.phone ?? '—'}</span> },
    { key: 't', header: 'النوع', render: d => <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}><Badge tone={d.type === 'Aramco' ? 'info' : 'neutral'}>{driverTypes[d.type]}</Badge>{d.carrierId && <Badge tone="info">{carrierName(d.carrierId)}</Badge>}</span> },
    { key: 'd', header: <span className="sr">الوثائق</span>, smLabel: 'الوثائق', render: d => <Button size="sm" variant="ghost" icon={IdCard} onClick={() => setDocsOf(d.id)}>الوثائق</Button> },
  ]
  const customerCols: Column<Customer>[] = [
    { key: 'n', header: 'العميل', sm: 'lead', render: c => <CellText main={c.name} sub={c.project} strong /> },
    { key: 's', header: 'موقع التسليم', render: c => <CellText main={c.site} sub={c.recipient ? `المستلم: ${c.recipient}` : undefined} /> },
    { key: 'code', header: 'رمز الموقع', render: c => <span className="row" style={{ gap: 6 }} data-site-code={c.code ?? ''}>{c.code ? <span className="chip tone-neutral num" dir="ltr">{c.code}</span> : <span className="sub">—</span>}
      {edit && <Button size="sm" variant="quiet" onClick={() => setCodeOf(c)} aria-label={`تعديل رمز ${c.name}`}>تعديل</Button>}</span> },
  ]
  const meterCols: Column<Meter>[] = [
    { key: 's', header: 'الرقم التسلسلي', sm: 'lead', render: m => <b className="num">{m.serial}</b> },
    { key: 'k', header: 'النوع', render: m => m.kind ?? '—' },
    { key: 'v', header: 'المركبة', render: m => <span className="num">{vehicles.data?.find(v => v.meterId === m.id)?.plate ?? '—'}</span> },
  ]
  const f = <T,>(rows: T[] | undefined, by: (x: T) => (string | number | undefined | null)[]) => rows?.filter(x => matches(q, ...by(x)))
  const docsDriver = drivers.data?.find(d => d.id === docsOf)

  return (
    <>
      <PageHeader title="البيانات الأساسية" icon={Database} subtitle="مواقع التعبئة والمركبات والسائقون والعملاء والعدادات وإعدادات الشركة — أساس كل طلب ورحلة." />
      <div className="adm-pagetabs"><Tabs label="أقسام البيانات الأساسية" value={tab} onChange={k => { setTab(k as Tab); setQ(''); act.clear() }} items={[
        { key: 'stations', label: 'مواقع التعبئة', count: stations.data?.length }, { key: 'vehicles', label: 'المركبات', count: vehicles.data?.length },
        { key: 'drivers', label: 'السائقون', count: drivers.data?.length }, { key: 'customers', label: 'العملاء والوجهات', count: customers.data?.length },
        { key: 'meters', label: 'العدادات', count: meters.data?.length }, { key: 'company', label: 'إعدادات الشركة' },
      ]} /></div>
      <div className="adm-body">
        {!edit && act.banner}

        {tab === 'stations' && <Split title="مواقع التعبئة" icon={Fuel} unit="موقع" x={{ path: '/api/master/stations', columns: X_STATIONS, ids: f(stations.data, s => [s.name, s.city, stationTypes[s.type]])?.map(r => r.id) }} q={q} setQ={setQ} count={stations.data?.length} shown={f(stations.data, s => [s.name, s.city, stationTypes[s.type]])?.length}
          table={<DataTable columns={stationCols} rows={f(stations.data, s => [s.name, s.city, stationTypes[s.type]])} rowKey={s => s.id} loading={stations.isLoading} error={stations.error} empty="لا توجد مواقع." />}
          form={addForm('إضافة موقع تعبئة', 'stations', 'إضافة موقع', <>
            <Field label="الاسم *"><input name="name" required maxLength={100} /></Field>
            <Field label="النوع *"><select name="type" required>{Object.entries(stationTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="المدينة"><input name="city" maxLength={60} /></Field></>)} />}

        {tab === 'vehicles' && <Split title="المركبات" icon={Truck} unit="مركبة" x={{ path: '/api/master/vehicles', columns: X_VEHICLES, ids: f(vehicles.data, v => [v.plate, v.internalNo, v.make, v.model])?.map(r => r.id) }} q={q} setQ={setQ} count={vehicles.data?.length} shown={f(vehicles.data, v => [v.plate, v.internalNo, v.make, v.model])?.length}
          table={<DataTable columns={vehicleCols} rows={f(vehicles.data, v => [v.plate, v.internalNo, v.make, v.model])} rowKey={v => v.id} loading={vehicles.isLoading} error={vehicles.error} empty="لا توجد مركبات." />}
          form={addForm('إضافة مركبة', 'vehicles', 'إضافة مركبة', <>
            <div className="adm-grid two">
              <Field label="اللوحة *"><input name="plate" required maxLength={20} /></Field>
              <Field label="السعة (لتر) *"><input name="capacity" type="number" min={0} max={100000} required /></Field>
            </div>
            <Field label="نوع المركبة" hint="يُطابَق مع التعرفة (مثال: صهريج 32 ألف)."><input name="kind" maxLength={40} list="md-kinds" /><datalist id="md-kinds"><option value="صهريج 20 ألف" /><option value="صهريج 32 ألف" /><option value="شاحنة صغيرة" /></datalist></Field>
            {carrierSelect}
            <Field label="عداد التعبئة" hint="العداد المركّب على الصهريج (من تبويب «العدادات»)."><select name="meterId"><option value="">— بدون —</option>{meters.data?.map(m => <option key={m.id} value={m.id}>{m.serial}</option>)}</select></Field>
            <h4 className="adm-fs">تفاصيل اختيارية</h4>
            <div className="adm-grid two">
              <Field label="الرقم الداخلي"><input name="internalNo" maxLength={20} /></Field>
              <Field label="لوحة المقطورة"><input name="trailerPlate" maxLength={20} /></Field>
              <Field label="الشركة المصنعة"><input name="make" maxLength={40} /></Field>
              <Field label="الطراز"><input name="model" maxLength={40} /></Field>
              <Field label="سنة الصنع"><input name="year" type="number" min={1980} max={2100} /></Field>
            </div></>, ['capacity', 'year'])} />}

        {tab === 'drivers' && <Split title="السائقون" icon={UserRound} unit="سائق" x={{ path: '/api/master/drivers', columns: X_DRIVERS, ids: f(drivers.data, d => [d.name, d.empNo, d.phone])?.map(r => r.id) }} q={q} setQ={setQ} count={drivers.data?.length} shown={f(drivers.data, d => [d.name, d.empNo, d.phone])?.length}
          table={<DataTable columns={driverCols} rows={f(drivers.data, d => [d.name, d.empNo, d.phone])} rowKey={d => d.id} rowClass={d => docsOf === d.id ? 'picked' : undefined} loading={drivers.isLoading} error={drivers.error} empty="لا يوجد سائقون." />}
          form={addForm('إضافة سائق', 'drivers', 'إضافة سائق', <>
            <Field label="الاسم *"><input name="name" required maxLength={100} /></Field>
            <Field label="النوع *" hint="سائقو أرامكو يحتاجون وثائق إضافية."><select name="type" required>{Object.entries(driverTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="الرقم الوظيفي"><input name="empNo" maxLength={30} /></Field>
            <Field label="الجوال"><input name="phone" inputMode="tel" pattern="\+?[0-9 ]{7,20}" maxLength={20} dir="ltr" /></Field>
            <Field label="رقم الهوية / الإقامة"><input name="nationalId" inputMode="numeric" pattern="[12][0-9]{9}" maxLength={10} dir="ltr" /></Field>
            {carrierSelect}</>)} />}

        {tab === 'customers' && <Split title="العملاء والوجهات" icon={MapPin} unit="وجهة" x={{ path: '/api/master/customers', columns: X_CUSTOMERS, ids: f(customers.data, c => [c.name, c.project, c.site])?.map(r => r.id) }} q={q} setQ={setQ} count={customers.data?.length} shown={f(customers.data, c => [c.name, c.project, c.site])?.length}
          table={<DataTable columns={customerCols} rows={f(customers.data, c => [c.name, c.project, c.site])} rowKey={c => c.id} loading={customers.isLoading} error={customers.error} empty="لا يوجد عملاء." />}
          form={addForm('إضافة عميل / وجهة', 'customers', 'إضافة عميل', <>
            <Field label="العميل *"><input name="name" required maxLength={150} /></Field>
            <Field label="موقع التسليم *"><input name="site" required maxLength={200} /></Field>
            <Field label="المشروع"><input name="project" maxLength={150} /></Field>
            <Field label="رمز الموقع" hint="رمز قصير يستخدمه العميل في ملفات الطلبات (يطابقه استيراد Excel)."><input name="code" maxLength={30} pattern={'[A-Za-z0-9._\\/\\-]{1,30}'} dir="ltr" /></Field>
            <Field label="المستلم"><input name="recipient" maxLength={100} /></Field>
            <Field label="جوال المستلم"><input name="recipientPhone" inputMode="tel" pattern="\+?[0-9 ]{7,20}" maxLength={20} dir="ltr" /></Field></>)} />}

        {tab === 'meters' && <Split title="العدادات" icon={Gauge} unit="عداد" x={{ path: '/api/master/meters', columns: X_METERS, ids: f(meters.data, m => [m.serial, m.kind])?.map(r => r.id) }} q={q} setQ={setQ} count={meters.data?.length} shown={f(meters.data, m => [m.serial, m.kind])?.length}
          table={<DataTable columns={meterCols} rows={f(meters.data, m => [m.serial, m.kind])} rowKey={m => m.id} loading={meters.isLoading} error={meters.error} empty="لا توجد عدادات." />}
          form={addForm('إضافة عداد', 'meters', 'إضافة عداد', <>
            <Field label="الرقم التسلسلي *"><input name="serial" required maxLength={50} dir="ltr" /></Field>
            <Field label="النوع"><input name="kind" maxLength={80} /></Field></>)} />}

        {tab === 'company' && <CompanySettingsForm />}
      </div>

      <Modal open={!!codeOf} onClose={() => setCodeOf(null)} title={`رمز الموقع: ${codeOf?.name ?? ''}`} width={420}>
        {codeOf && <form className="ds-stack" aria-label="رمز الموقع" onSubmit={e => {
          e.preventDefault()
          const code = String(new FormData(e.currentTarget).get('code') ?? '').trim()
          act.run(async () => { await api(`/api/master/customers/${codeOf.id}/code`, { method: 'PUT', body: JSON.stringify({ code: code || null }) }); setCodeOf(null) }, 'حُفظ رمز الموقع.')
        }}>
          <Field label="الرمز" hint="أحرف لاتينية وأرقام؛ فارغ يحذف الرمز."><input name="code" defaultValue={codeOf.code ?? ''} maxLength={30} pattern={'[A-Za-z0-9._\\/\\-]{0,30}'} dir="ltr" autoFocus /></Field>
          {act.banner}
          <div className="row"><Button type="submit" variant="primary" loading={act.busy}>حفظ</Button><Button onClick={() => setCodeOf(null)}>إلغاء</Button></div>
        </form>}
      </Modal>
      <Drawer open={!!docsOf} onClose={() => setDocsOf(null)} width={860} title={`وثائق السائق: ${docsDriver?.name ?? ''}`}>
        {docsOf && <DocsPanel ownerKind="driver" ownerId={docsOf} />}
      </Drawer>
    </>
  )
}
