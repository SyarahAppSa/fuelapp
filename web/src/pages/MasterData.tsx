// «البيانات الأساسية»: filling sites, vehicles, drivers, customers / destinations, meters, and the company settings.
// Each tab is the list (with a quick filter) beside its «add» form; the server validates every entry.
import { useState, type FormEvent } from 'react'
import { Database, Fuel, Gauge, IdCard, MapPin, Plus, Truck, UserRound } from 'lucide-react'
import { can, fmt, post } from '../api'
import { useMe } from '../App'
import { DocsPanel } from './Documents'
import CompanySettingsForm from './CompanySettings'
import { driverTypes, formData, stationTypes, useAction, useCustomers, useDrivers, useMeters, useStations, useVehicles, type Customer, type Driver, type Meter, type Station, type Vehicle } from '../ui'
import { Badge, Button, Card, DataTable, Drawer, Field, PageHeader, SearchInput, Tabs, type Column } from '../ds'
import { Count, matches } from './adminKit'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

type Tab = 'stations' | 'vehicles' | 'drivers' | 'customers' | 'meters' | 'company'

/** The list of one tab and its «add» form side by side (the form comes first on phones). */
function Split({ title, icon, count, unit, q, setQ, table, form }: { title: string; icon: LucideIcon; count?: number; unit: string; q: string; setQ: (v: string) => void; table: ReactNode; form?: ReactNode }) {
  return (
    <div className={`adm-split${form ? '' : ' solo'}`}>
      <Card flush title={title} icon={icon} actions={<><SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="تصفية القائمة" aria-label={`تصفية ${title}`} maxLength={60} /><Count n={count} unit={unit} /></>}>{table}</Card>
      {form}
    </div>
  )
}

export default function MasterData() {
  const { data: me } = useMe()
  const [tab, setTab] = useState<Tab>('stations')
  const [docsOf, setDocsOf] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const edit = can(me, 'Master', 'Edit')
  const act = useAction()
  const stations = useStations(), vehicles = useVehicles(), drivers = useDrivers(), customers = useCustomers(), meters = useMeters()

  function add(e: FormEvent<HTMLFormElement>, path: string, numeric: string[] = []) {
    e.preventDefault()
    const form = e.currentTarget
    const body = formData(form, numeric)
    act.run(async () => { await post(`/api/master/${path}`, body); form.reset() }, 'تمت الإضافة.')
  }
  const addForm = (title: string, path: string, button: string, fields: ReactNode, numeric: string[] = []) => edit && (
    <Card title={title} icon={Plus} className="adm-side">
      <form className="adm-form" onSubmit={e => add(e, path, numeric)}>
        <div className="adm-grid one">{fields}</div>
        <div className="adm-actions"><Button type="submit" variant="primary" icon={Plus} loading={act.busy}>{button}</Button></div>
      </form>
    </Card>)

  const stationCols: Column<Station>[] = [
    { key: 'n', header: 'الاسم', sm: 'lead', render: s => <b>{s.name}</b> },
    { key: 't', header: 'النوع', render: s => <span className={`chip src-${s.type}`}>{stationTypes[s.type]}</span> },
    { key: 'c', header: 'المدينة', render: s => s.city ?? '—' },
  ]
  const vehicleCols: Column<Vehicle>[] = [
    { key: 'p', header: 'اللوحة', sm: 'lead', render: v => <b className="num">{v.plate}</b> },
    { key: 'i', header: 'الرقم الداخلي', render: v => v.internalNo ?? '—' },
    { key: 'm', header: 'المركبة', render: v => [v.make, v.model, v.year].filter(Boolean).join(' ') || '—' },
    { key: 'c', header: 'السعة (لتر)', num: true, render: v => fmt(v.capacity) },
    { key: 'mt', header: 'العداد', render: v => <span className="num">{meters.data?.find(m => m.id === v.meterId)?.serial ?? '—'}</span> },
  ]
  const driverCols: Column<Driver>[] = [
    { key: 'n', header: 'الاسم', sm: 'lead', render: d => <b>{d.name}</b> },
    { key: 'e', header: 'الرقم الوظيفي', render: d => <span className="num">{d.empNo ?? '—'}</span> },
    { key: 'p', header: 'الجوال', render: d => <span className="num">{d.phone ?? '—'}</span> },
    { key: 't', header: 'النوع', render: d => <Badge tone={d.type === 'Aramco' ? 'info' : 'neutral'}>{driverTypes[d.type]}</Badge> },
    { key: 'd', header: 'الوثائق', render: d => <Button size="sm" variant="ghost" icon={IdCard} onClick={() => setDocsOf(d.id)}>الوثائق</Button> },
  ]
  const customerCols: Column<Customer>[] = [
    { key: 'n', header: 'العميل', sm: 'lead', render: c => <b>{c.name}</b> },
    { key: 'p', header: 'المشروع', render: c => c.project ?? '—' },
    { key: 's', header: 'موقع التسليم', wrap: true, render: c => c.site },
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
      <Tabs label="أقسام البيانات الأساسية" value={tab} onChange={k => { setTab(k as Tab); setQ(''); act.clear() }} items={[
        { key: 'stations', label: 'مواقع التعبئة', count: stations.data?.length }, { key: 'vehicles', label: 'المركبات', count: vehicles.data?.length },
        { key: 'drivers', label: 'السائقون', count: drivers.data?.length }, { key: 'customers', label: 'العملاء والوجهات', count: customers.data?.length },
        { key: 'meters', label: 'العدادات', count: meters.data?.length }, { key: 'company', label: 'إعدادات الشركة' },
      ]} />
      <div className="adm-body">
        {act.banner}

        {tab === 'stations' && <Split title="مواقع التعبئة" icon={Fuel} unit="موقع" q={q} setQ={setQ} count={stations.data?.length}
          table={<DataTable columns={stationCols} rows={f(stations.data, s => [s.name, s.city, stationTypes[s.type]])} rowKey={s => s.id} loading={stations.isLoading} error={stations.error} empty="لا توجد مواقع." />}
          form={addForm('إضافة موقع تعبئة', 'stations', 'إضافة موقع', <>
            <Field label="الاسم *"><input name="name" required maxLength={100} /></Field>
            <Field label="النوع *"><select name="type" required>{Object.entries(stationTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="المدينة"><input name="city" maxLength={60} /></Field></>)} />}

        {tab === 'vehicles' && <Split title="المركبات" icon={Truck} unit="مركبة" q={q} setQ={setQ} count={vehicles.data?.length}
          table={<DataTable columns={vehicleCols} rows={f(vehicles.data, v => [v.plate, v.internalNo, v.make, v.model])} rowKey={v => v.id} loading={vehicles.isLoading} error={vehicles.error} empty="لا توجد مركبات." />}
          form={addForm('إضافة مركبة', 'vehicles', 'إضافة مركبة', <>
            <Field label="اللوحة *"><input name="plate" required maxLength={20} /></Field>
            <Field label="السعة (لتر) *"><input name="capacity" type="number" min={0} max={100000} required /></Field>
            <Field label="الرقم الداخلي"><input name="internalNo" maxLength={20} /></Field>
            <Field label="الشركة المصنعة"><input name="make" maxLength={40} /></Field>
            <Field label="الطراز"><input name="model" maxLength={40} /></Field>
            <Field label="سنة الصنع"><input name="year" type="number" min={1980} max={2100} /></Field>
            <Field label="لوحة المقطورة (إن وُجدت)"><input name="trailerPlate" maxLength={20} /></Field>
            <Field label="عداد التعبئة"><select name="meterId"><option value="">— بدون —</option>{meters.data?.map(m => <option key={m.id} value={m.id}>{m.serial}</option>)}</select></Field></>, ['capacity', 'year'])} />}

        {tab === 'drivers' && <Split title="السائقون" icon={UserRound} unit="سائق" q={q} setQ={setQ} count={drivers.data?.length}
          table={<DataTable columns={driverCols} rows={f(drivers.data, d => [d.name, d.empNo, d.phone])} rowKey={d => d.id} rowClass={d => docsOf === d.id ? 'picked' : undefined} loading={drivers.isLoading} error={drivers.error} empty="لا يوجد سائقون." />}
          form={addForm('إضافة سائق', 'drivers', 'إضافة سائق', <>
            <Field label="الاسم *"><input name="name" required maxLength={100} /></Field>
            <Field label="النوع *"><select name="type" required>{Object.entries(driverTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="الرقم الوظيفي"><input name="empNo" maxLength={30} /></Field>
            <Field label="الجوال"><input name="phone" inputMode="tel" pattern="\+?[0-9 ]{7,20}" maxLength={20} dir="ltr" /></Field>
            <Field label="رقم الهوية / الإقامة"><input name="nationalId" inputMode="numeric" pattern="[12][0-9]{9}" maxLength={10} dir="ltr" /></Field></>)} />}

        {tab === 'customers' && <Split title="العملاء والوجهات" icon={MapPin} unit="وجهة" q={q} setQ={setQ} count={customers.data?.length}
          table={<DataTable columns={customerCols} rows={f(customers.data, c => [c.name, c.project, c.site])} rowKey={c => c.id} loading={customers.isLoading} error={customers.error} empty="لا يوجد عملاء." />}
          form={addForm('إضافة عميل / وجهة', 'customers', 'إضافة عميل', <>
            <Field label="العميل *"><input name="name" required maxLength={150} /></Field>
            <Field label="موقع التسليم *"><input name="site" required maxLength={200} /></Field>
            <Field label="المشروع"><input name="project" maxLength={150} /></Field>
            <Field label="المستلم"><input name="recipient" maxLength={100} /></Field>
            <Field label="جوال المستلم"><input name="recipientPhone" inputMode="tel" pattern="\+?[0-9 ]{7,20}" maxLength={20} dir="ltr" /></Field></>)} />}

        {tab === 'meters' && <Split title="العدادات" icon={Gauge} unit="عداد" q={q} setQ={setQ} count={meters.data?.length}
          table={<DataTable columns={meterCols} rows={f(meters.data, m => [m.serial, m.kind])} rowKey={m => m.id} loading={meters.isLoading} error={meters.error} empty="لا توجد عدادات." />}
          form={addForm('إضافة عداد', 'meters', 'إضافة عداد', <>
            <Field label="الرقم التسلسلي *"><input name="serial" required maxLength={50} dir="ltr" /></Field>
            <Field label="النوع"><input name="kind" maxLength={80} /></Field></>)} />}

        {tab === 'company' && <div className="adm-narrow"><CompanySettingsForm /></div>}
      </div>

      <Drawer open={!!docsOf} onClose={() => setDocsOf(null)} width={860} title={`وثائق السائق: ${docsDriver?.name ?? ''}`}>
        {docsOf && <DocsPanel ownerKind="driver" ownerId={docsOf} />}
      </Drawer>
    </>
  )
}
