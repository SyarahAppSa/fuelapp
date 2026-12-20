import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building, Settings2, Truck, UserRoundCheck, UserRoundX, Wrench } from 'lucide-react'
import { api, can, ksa, post } from '../api'
import { useMe } from '../App'
import { useAction, useCustomers, useDrivers, useVehicles, type Customer, type Vehicle } from '../ui'
import { LeavesPanel, VehicleStatusForm } from './Readiness'
import { Badge, Button, CellText, DataTable, ExportButton, ListCard, type XField, Modal, PageHeader, SearchInput, StatusTabs, Toolbar, type Column } from '../ds'

interface VA { id: string; vehicleId: string; driverId: string; from: string; to?: string }
interface CA { id: string; customerId: string; driverId: string; from: string; to?: string }

// «تنزيل Excel»: the full assignment log (every period, the current one marked), joined server-side with plates and names
const VA_X: XField[] = [{ path: 'plate', label: 'اللوحة' }, { path: 'internalNo', label: 'الرقم الداخلي' }, { path: 'driver', label: 'السائق', fallback: 'بدون سائق' },
  { path: 'from', label: 'من', type: 'datetime' }, { path: 'to', label: 'إلى', type: 'datetime' }, { path: 'open', label: 'الإسناد الحالي', type: 'bool' },
  { path: 'vehicleStatus', label: 'حالة المركبة', map: { Active: 'في الخدمة', Suspended: 'موقوفة', OutOfService: 'خارج الخدمة' } }]
const CA_X: XField[] = [{ path: 'customer', label: 'العميل' }, { path: 'site', label: 'الموقع' }, { path: 'driver', label: 'السائق الافتراضي', fallback: 'بدون' },
  { path: 'from', label: 'من', type: 'datetime' }, { path: 'to', label: 'إلى', type: 'datetime' }, { path: 'open', label: 'الإسناد الحالي', type: 'bool' }]

const vStatus = (v: Vehicle) => v.status === 'Suspended' ? 'موقوفة' : v.status === 'OutOfService' ? 'خارج الخدمة' : 'في الخدمة'

// The selected value is read at the moment of the change: React resets a controlled <select> before the request runs.
// The driver's name is alone in its cell (2nd column for vehicles, 3rd for customers): the web tests read that cell's text.
/** Who drives which vehicle, and the default driver of each customer (orders go to him automatically). */
export default function Assignments() {
  const { data: me } = useMe()
  const edit = can(me, 'Assign', 'Edit')
  const act = useAction()
  const vehicles = useVehicles(), drivers = useDrivers(), customers = useCustomers()
  const [statusOf, setStatusOf] = useState<Vehicle | null>(null)
  const [vTab, setVTab] = useState('all'), [vText, setVText] = useState('')
  const [cTab, setCTab] = useState('all'), [cText, setCText] = useState('')
  const va = useQuery({ queryKey: ['assign', 'vehicles'], queryFn: () => api<VA[]>('/api/assignments/vehicles') })
  const ca = useQuery({ queryKey: ['assign', 'customers'], queryFn: () => api<CA[]>('/api/assignments/customers') })
  const name = (id?: string) => drivers.data?.find(d => d.id === id)?.name ?? '—'
  const openV = (vid: string) => va.data?.find(a => a.vehicleId === vid && !a.to)
  const openC = (cid: string) => ca.data?.find(a => a.customerId === cid && !a.to)
  const vs = vehicles.data ?? []
  const withDriver = vs.filter(v => openV(v.id)).length
  const out = vs.filter(v => v.status && v.status !== 'Active').length
  const custNoDriver = (customers.data ?? []).filter(c => !openC(c.id)).length
  const has = (q: string, ...xs: (string | undefined | null)[]) => !q.trim() || xs.some(x => x?.toLowerCase().includes(q.trim().toLowerCase()))
  const vRows = useMemo(() => vehicles.data?.filter(v => (vTab === 'all' || (vTab === 'nodrv' ? !openV(v.id) : v.status && v.status !== 'Active'))
    && has(vText, v.plate, v.internalNo, name(openV(v.id)?.driverId))), [vehicles.data, va.data, drivers.data, vTab, vText]) // eslint-disable-line react-hooks/exhaustive-deps
  const cRows = useMemo(() => customers.data?.filter(c => (cTab === 'all' || !openC(c.id)) && has(cText, c.name, c.site, name(openC(c.id)?.driverId))),
    [customers.data, ca.data, drivers.data, cTab, cText]) // eslint-disable-line react-hooks/exhaustive-deps

  const vCols: Column<Vehicle>[] = [
    { key: 'plate', header: 'المركبة', sm: 'lead', render: v => <CellText mainNum strong main={v.plate} sub={v.internalNo || undefined} subNum /> },
    { key: 'drv', header: 'السائق الحالي', render: v => name(openV(v.id)?.driverId) },
    { key: 'since', header: 'منذ', render: v => <span className="num">{ksa(openV(v.id)?.from)}</span> },
    ...(edit ? [{ key: 'chg', header: 'تغيير السائق', smLabel: 'تغيير', render: (v: Vehicle) => <select className="as-sel" aria-label={`سائق المركبة ${v.plate}`} value={openV(v.id)?.driverId ?? ''} disabled={act.busy}
      onChange={e => { const driverId = e.target.value || null; act.run(() => post(`/api/assignments/vehicles/${v.id}`, { driverId }), `تم تحديث إسناد ${v.plate}.`) }}>
      <option value="">— بدون سائق —</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select> }] : []),
    { key: 'st', header: 'حالة التشغيل', wrap: true, render: v => <div className="as-st">
      <Badge tone={!v.status || v.status === 'Active' ? 'ok' : 'crit'} dot>{vStatus(v)}</Badge>
      {v.statusReason && <span className="sub">{v.statusReason}</span>}
      {edit && <Button size="sm" variant="quiet" icon={Settings2} onClick={() => setStatusOf(v)}>تغيير الحالة</Button>}</div> },
  ]
  const cCols: Column<Customer>[] = [
    { key: 'name', header: 'العميل', sm: 'lead', render: c => <b>{c.name}</b> },
    { key: 'site', header: 'الموقع', wrap: true, render: c => <span className="sub as-site">{c.site}</span> },
    { key: 'drv', header: 'السائق الافتراضي', render: c => name(openC(c.id)?.driverId) },
    ...(edit ? [{ key: 'chg', header: 'تغيير', render: (c: Customer) => <select className="as-sel" aria-label={`السائق الافتراضي لـ ${c.name}`} value={openC(c.id)?.driverId ?? ''} disabled={act.busy}
      onChange={e => { const driverId = e.target.value || null; act.run(() => post(`/api/assignments/customers/${c.id}`, { driverId }), `تم تحديث السائق الافتراضي لـ ${c.name}.`) }}>
      <option value="">— بدون —</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select> }] : []),
  ]

  return (
    <>
      <PageHeader title="الإسناد" icon={UserRoundCheck} subtitle="من يقود كل مركبة، وحالة تشغيلها، وإجازات السائقين، والسائق الافتراضي لكل عميل (تذهب طلباته إليه تلقائيًا)."
        chips={vehicles.data && <>
          <Badge tone="neutral" icon={Truck}><span className="num">{withDriver}</span> من <span className="num">{vs.length}</span> مركبة بسائق</Badge>
          {vs.length - withDriver > 0 && <Badge tone="warn" icon={UserRoundX}><span className="num">{vs.length - withDriver}</span> بلا سائق</Badge>}
          {out > 0 && <Badge tone="crit" icon={Wrench}><span className="num">{out}</span> موقوفة أو خارج الخدمة</Badge>}
          {custNoDriver > 0 && <Badge tone="warn" icon={Building}><span className="num">{custNoDriver}</span> عميل بلا سائق افتراضي</Badge>}
        </>} />
      {act.banner}
      <div className="ds-stack as-stack">
        <ListCard className="as-list as-veh"
          tabs={<><h2 className="as-h"><Truck size={17} aria-hidden /> المركبات والسائقون</h2>
            <StatusTabs label="تصفية المركبات" value={vTab} onChange={setVTab} items={[
              { key: 'all', label: 'الكل', count: vs.length },
              { key: 'nodrv', label: 'بلا سائق', count: vs.length - withDriver, tone: 'warn' },
              { key: 'out', label: 'موقوفة أو خارج الخدمة', count: out, tone: 'crit' },
            ]} /></>}
          toolbar={<Toolbar end={<><span className="ds-count num">{vRows?.length ?? 0} مركبة</span>
            <ExportButton title="سجل إسناد المركبات" path="/api/assignments/vehicles" columns={VA_X} label="تنزيل السجل Excel" filters="كل فترات الإسناد (الحالي معلَّم)" /></>}>
            <SearchInput placeholder="ابحث باللوحة أو الرقم الداخلي أو السائق…" value={vText} onChange={e => setVText(e.target.value)} aria-label="بحث في المركبات" />
          </Toolbar>}>
          <DataTable columns={vCols} rows={vRows} loading={vehicles.isLoading} rowKey={v => v.id} rowClass={v => v.status && v.status !== 'Active' ? 'flag' : undefined}
            empty={vText || vTab !== 'all' ? 'لا مركبات تطابق التصفية.' : 'لا توجد مركبات.'} />
        </ListCard>
        <LeavesPanel />
        <ListCard className="as-list as-cust"
          tabs={<><h2 className="as-h"><Building size={17} aria-hidden /> السائق الافتراضي لكل عميل</h2>
            <StatusTabs label="تصفية العملاء" value={cTab} onChange={setCTab} items={[
              { key: 'all', label: 'الكل', count: customers.data?.length ?? 0 },
              { key: 'nodrv', label: 'بلا سائق افتراضي', count: custNoDriver, tone: 'warn' },
            ]} /></>}
          toolbar={<Toolbar end={<><span className="ds-count num">{cRows?.length ?? 0} عميل</span>
            <ExportButton title="سجل السائق الافتراضي" path="/api/assignments/customers" columns={CA_X} label="تنزيل السجل Excel" filters="كل فترات الإسناد (الحالي معلَّم)" /></>}>
            <SearchInput placeholder="ابحث باسم العميل أو الموقع أو السائق…" value={cText} onChange={e => setCText(e.target.value)} aria-label="بحث في العملاء" />
          </Toolbar>}>
          <DataTable columns={cCols} rows={cRows} loading={customers.isLoading} rowKey={c => c.id}
            empty={cText || cTab !== 'all' ? 'لا عملاء يطابقون التصفية.' : 'لا يوجد عملاء.'} />
        </ListCard>
      </div>
      <Modal open={!!statusOf} onClose={() => setStatusOf(null)} title={statusOf ? `حالة تشغيل ${statusOf.plate}` : ''} width={520}>
        {statusOf && <VehicleStatusForm vehicleId={statusOf.id} current={statusOf.status ?? 'Active'} onDone={() => setStatusOf(null)} />}
      </Modal>
    </>
  )
}
