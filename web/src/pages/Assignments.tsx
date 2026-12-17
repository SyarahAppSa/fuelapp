import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building, Settings2, Truck, UserRoundCheck, UserRoundX, Wrench } from 'lucide-react'
import { api, can, ksa, post } from '../api'
import { useMe } from '../App'
import { useAction, useCustomers, useDrivers, useVehicles, type Customer, type Vehicle } from '../ui'
import { LeavesPanel, VehicleStatusForm } from './Readiness'
import { Badge, Button, Card, DataTable, Modal, PageHeader, StatStrip, StatTile, type Column } from '../ds'

interface VA { id: string; vehicleId: string; driverId: string; from: string; to?: string }
interface CA { id: string; customerId: string; driverId: string; from: string; to?: string }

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
  const va = useQuery({ queryKey: ['assign', 'vehicles'], queryFn: () => api<VA[]>('/api/assignments/vehicles') })
  const ca = useQuery({ queryKey: ['assign', 'customers'], queryFn: () => api<CA[]>('/api/assignments/customers') })
  const name = (id?: string) => drivers.data?.find(d => d.id === id)?.name ?? '—'
  const openV = (vid: string) => va.data?.find(a => a.vehicleId === vid && !a.to)
  const openC = (cid: string) => ca.data?.find(a => a.customerId === cid && !a.to)
  const vs = vehicles.data ?? []
  const withDriver = vs.filter(v => openV(v.id)).length
  const out = vs.filter(v => v.status && v.status !== 'Active').length
  const custNoDriver = (customers.data ?? []).filter(c => !openC(c.id)).length

  const vCols: Column<Vehicle>[] = [
    { key: 'plate', header: 'المركبة', sm: 'lead', render: v => <span className="num"><b>{v.plate}</b>{v.internalNo && <div className="sub">{v.internalNo}</div>}</span> },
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
    { key: 'name', header: 'العميل', sm: 'lead', render: c => c.name },
    { key: 'site', header: 'الموقع', wrap: true, render: c => c.site },
    { key: 'drv', header: 'السائق الافتراضي', render: c => name(openC(c.id)?.driverId) },
    ...(edit ? [{ key: 'chg', header: 'تغيير', render: (c: Customer) => <select className="as-sel" aria-label={`السائق الافتراضي لـ ${c.name}`} value={openC(c.id)?.driverId ?? ''} disabled={act.busy}
      onChange={e => { const driverId = e.target.value || null; act.run(() => post(`/api/assignments/customers/${c.id}`, { driverId }), `تم تحديث السائق الافتراضي لـ ${c.name}.`) }}>
      <option value="">— بدون —</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select> }] : []),
  ]

  return (
    <>
      <PageHeader title="الإسناد" icon={UserRoundCheck} subtitle="من يقود كل مركبة، وحالة تشغيلها، وإجازات السائقين، والسائق الافتراضي لكل عميل (تذهب طلباته إليه تلقائيًا)." />
      {act.banner}
      <StatStrip min={200} label="ملخص الإسناد">
        <StatTile compact icon={Truck} label="المركبات" value={vs.length} sub={`بسائق ${withDriver}`} />
        <StatTile compact icon={UserRoundX} tone={vs.length - withDriver ? 'warn' : 'ok'} label="مركبات بلا سائق" value={vs.length - withDriver} />
        <StatTile compact icon={Wrench} tone={out ? 'crit' : 'ok'} label="موقوفة أو خارج الخدمة" value={out} />
        <StatTile compact icon={Building} tone={custNoDriver ? 'warn' : 'ok'} label="عملاء بلا سائق افتراضي" value={custNoDriver} sub={`من ${customers.data?.length ?? 0}`} />
      </StatStrip>
      <div className="ds-stack as-stack">
        <Card flush title="المركبات والسائقون" icon={Truck}>
          <DataTable columns={vCols} rows={vehicles.data} loading={vehicles.isLoading} rowKey={v => v.id} rowClass={v => v.status && v.status !== 'Active' ? 'flag' : undefined} empty="لا توجد مركبات." />
        </Card>
        <LeavesPanel />
        <Card flush title="السائق الافتراضي لكل عميل" icon={Building}>
          <DataTable columns={cCols} rows={customers.data} loading={customers.isLoading} rowKey={c => c.id} empty="لا يوجد عملاء." />
        </Card>
      </div>
      <Modal open={!!statusOf} onClose={() => setStatusOf(null)} title={statusOf ? `حالة تشغيل ${statusOf.plate}` : ''} width={520}>
        {statusOf && <VehicleStatusForm vehicleId={statusOf.id} current={statusOf.status ?? 'Active'} onDone={() => setStatusOf(null)} />}
      </Modal>
    </>
  )
}
