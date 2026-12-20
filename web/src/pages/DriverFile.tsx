// «ملف السائق» (/drivers/:id): one page per driver — profile, documents with expiry, trucks assigned (now and before), recent trips,
// allowance statement (approved, paid, remaining), custody held and leaves. One read (GET /api/master/drivers/{id}); each block the account
// may not read where it lives comes back null and is left out here. Excel / print through DocExport like every record page.
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CalendarOff, IdCard, Package, Route, Truck, UserRound, Wallet } from 'lucide-react'
import { api, fmt } from '../api'
import { TripLink, driverTypes } from '../ui'
import {
  ActionMenu, AsidePanel, Avatar, Badge, Card, CellText, DataTable, DetailLayout, DocExport, EmptyState, FactList, PageHeader, Skeleton, StatusChip,
  shortDate, fullDate, type Column, type XField, type XSheet,
} from '../ds'
import { sr } from '../sales'

interface Doc { id: string; typeName: string; mandatory: boolean; number?: string; issueDate?: string; expiry?: string; daysLeft?: number; status: string; statusLabel: string }
interface Asg { vehicleId: string; plate?: string; internalNo?: string; from: string; to?: string; current: boolean; note?: string }
interface TripRow { id: string; no: string; status: string; createdAt: string; loadedAt?: string; product: string; qtyRequested: number; loadedQty?: number; customer?: string; site?: string; station?: string; plate?: string }
interface Allow { id: string; tripId: string; tripNo: string; amount: number; source: string; status: 'Pending' | 'Approved' | 'Rejected'; statusLabel: string; paid: number; remaining: number; note?: string; createdAt: string }
interface Part { id: string; internalNo: string; name: string; code: string; serial?: string; brand?: string; model?: string; holderSince?: string; condition?: string }
interface Qty { catalogId: string; code: string; name: string; unit?: string; qty: number; since: string }
interface Pay { id: string; docId: string; tripNo: string; amount: number; date: string; method?: string; ref?: string }
interface Leave { id: string; from: string; to: string; kind: string; note?: string; current: boolean }
export interface DriverFileData {
  driver: { id: string; name: string; empNo?: string; phone?: string; type: 'Aramco' | 'SmallTruck'; nationalId?: string; carrierId?: string; carrier?: string; account?: { username: string; isActive: boolean } }
  vehicles: Asg[]; currentPlate?: string
  documents: Doc[] | null
  trips: TripRow[] | null; tripStats: { total: number; last30: number; open: number; underReview: number } | null
  allowances: { rows: Allow[]; payments: Pay[]; totals: { pending: number; approved: number; paid: number; remaining: number } } | null
  custody: { parts: Part[]; quantities: Qty[] } | null
  leaves: Leave[] | null
}

const day = (d?: string | null) => d ? shortDate(d, false) : '—'
const ATONE = { Pending: 'warn', Approved: 'ok', Rejected: 'muted' } as const

const FIELDS: XField[] = [
  { path: 'driver.name', label: 'السائق' }, { path: 'driver.empNo', label: 'الرقم الوظيفي' }, { path: 'driver.phone', label: 'الجوال' }, { path: 'driver.nationalId', label: 'رقم الهوية' },
  { path: 'driver.type', label: 'النوع', map: driverTypes }, { path: 'driver.carrier', label: 'الناقل', fallback: 'سائق الشركة' }, { path: 'currentPlate', label: 'الشاحنة الحالية' },
  { path: 'tripStats.total', label: 'إجمالي الرحلات', type: 'int' }, { path: 'tripStats.last30', label: 'رحلات آخر 30 يومًا', type: 'int' },
  { path: 'allowances.totals.approved', label: 'الردود المعتمدة (ر.س)', type: 'money' }, { path: 'allowances.totals.paid', label: 'المسدد (ر.س)', type: 'money' },
  { path: 'allowances.totals.remaining', label: 'المتبقي للسائق (ر.س)', type: 'money' },
]
const SHEETS: XSheet[] = [
  { name: 'الوثائق', rows: 'documents', columns: [{ path: 'typeName', label: 'الوثيقة' }, { path: 'number', label: 'الرقم' }, { path: 'issueDate', label: 'الإصدار', type: 'date' }, { path: 'expiry', label: 'الانتهاء', type: 'date' },
    { path: 'daysLeft', label: 'الأيام المتبقية', type: 'int' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'mandatory', label: 'إلزامية', type: 'bool' }] },
  { name: 'الشاحنات', rows: 'vehicles', columns: [{ path: 'plate', label: 'اللوحة' }, { path: 'internalNo', label: 'الرقم الداخلي' }, { path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' }, { path: 'current', label: 'حالية', type: 'bool' }] },
  { name: 'آخر الرحلات', rows: 'trips', columns: [{ path: 'no', label: 'الرحلة' }, { path: 'createdAt', label: 'التاريخ', type: 'date' }, { path: 'customer', label: 'العميل' }, { path: 'station', label: 'موقع التعبئة' },
    { path: 'plate', label: 'المركبة' }, { path: 'qtyRequested', label: 'المطلوب (لتر)', type: 'number', sum: true }, { path: 'loadedQty', label: 'المحمّل (لتر)', type: 'number', sum: true },
    { path: 'status', label: 'الحالة', map: { WaitingLoad: 'بانتظار التحميل', Loaded: 'تم التحميل', EnRoute: 'في الطريق', Arrived: 'وصل', Unloading: 'جارٍ التفريغ', AwaitingApproval: 'بانتظار الاعتماد', Approved: 'معتمد', UnderReview: 'تحت المراجعة', Cancelled: 'ملغى' } }] },
  { name: 'كشف الردود', rows: 'allowances.rows', columns: [{ path: 'tripNo', label: 'الرحلة' }, { path: 'createdAt', label: 'التاريخ', type: 'date' }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money', sum: true },
    { path: 'paid', label: 'المسدد (ر.س)', type: 'money', sum: true }, { path: 'remaining', label: 'المتبقي (ر.س)', type: 'money', sum: true }, { path: 'statusLabel', label: 'الحالة' }, { path: 'note', label: 'ملاحظة' }] },
  { name: 'دفعات الردود', rows: 'allowances.payments', columns: [{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'tripNo', label: 'الرحلة' }, { path: 'amount', label: 'المبلغ (ر.س)', type: 'money', sum: true },
    { path: 'method', label: 'الطريقة' }, { path: 'ref', label: 'المرجع' }] },
  { name: 'العهدة', rows: 'custody.parts', columns: [{ path: 'internalNo', label: 'القطعة' }, { path: 'name', label: 'الصنف' }, { path: 'serial', label: 'الرقم التسلسلي' }, { path: 'holderSince', label: 'منذ', type: 'date' }] },
  { name: 'مواد بالكمية', rows: 'custody.quantities', columns: [{ path: 'code', label: 'الصنف' }, { path: 'name', label: 'الاسم' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'unit', label: 'الوحدة' }, { path: 'since', label: 'منذ', type: 'date' }] },
  { name: 'الإجازات', rows: 'leaves', columns: [{ path: 'kind', label: 'النوع' }, { path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' }, { path: 'note', label: 'ملاحظة' }] },
]

export default function DriverFile() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['driver-file', id], queryFn: () => api<DriverFileData>(`/api/master/drivers/${id}`), retry: false })
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  const f = q.data
  if (!f) return <div className="ds-stack"><Skeleton w={260} h={30} /><Skeleton lines={6} h={18} gap={14} /></div>
  const d = f.driver
  const docsBad = f.documents?.filter(x => x.status === 'expired').length ?? 0, docsSoon = f.documents?.filter(x => x.status === 'soon').length ?? 0
  const onLeave = f.leaves?.find(l => l.current)
  // the Excel sheets of blocks this account does not see are left out (their rows path would be null)
  const sheets = SHEETS.filter(s => {
    const root = (s.rows ?? '').split('.')[0] as keyof DriverFileData
    return f[root] != null
  })

  const docCols: Column<Doc>[] = [
    { key: 't', header: 'الوثيقة', sm: 'lead', render: x => <CellText main={<Link to={`/documents/${x.id}`} onClick={e => e.stopPropagation()}>{x.typeName}</Link>} sub={x.mandatory ? 'إلزامية للتشغيل' : undefined} /> },
    { key: 'n', header: 'الرقم', render: x => <span className="num">{x.number ?? '—'}</span> },
    { key: 'e', header: 'الانتهاء', render: x => <CellText main={<span title={x.expiry ? fullDate(x.expiry) : undefined}>{day(x.expiry)}</span>} sub={x.daysLeft != null ? (x.daysLeft < 0 ? `منتهية منذ ${-x.daysLeft} يومًا` : `باقٍ ${x.daysLeft} يومًا`) : undefined} mainNum subNum /> },
    { key: 's', header: 'الحالة', render: x => <StatusChip kind="doc" value={x.status} label={x.statusLabel} /> },
  ]
  const vehCols: Column<Asg>[] = [
    { key: 'p', header: 'الشاحنة', sm: 'lead', render: x => <CellText main={<Link to={`/custody/truck/${x.vehicleId}`} className="num" onClick={e => e.stopPropagation()}>{x.plate ?? '—'}</Link>} sub={x.internalNo} subNum /> },
    { key: 'f', header: 'من', render: x => <span className="num" title={fullDate(x.from)}>{day(x.from)}</span> },
    { key: 't', header: 'إلى', render: x => x.current ? <Badge tone="ok" dot>حالية</Badge> : <span className="num" title={x.to ? fullDate(x.to) : undefined}>{day(x.to)}</span> },
  ]
  const tripCols: Column<TripRow>[] = [
    { key: 'n', header: 'الرحلة', sm: 'lead', render: t => <CellText main={<TripLink id={t.id} no={t.no} />} sub={day(t.loadedAt ?? t.createdAt)} subNum /> },
    { key: 'c', header: 'العميل', render: t => <CellText main={t.customer ?? '—'} sub={t.site} /> },
    { key: 's', header: 'موقع التعبئة / المركبة', sm: 'hide', render: t => <CellText main={t.station ?? '—'} sub={t.plate} subNum /> },
    { key: 'q', header: 'الكمية (لتر)', num: true, render: t => <CellText main={fmt(t.loadedQty ?? t.qtyRequested)} sub={t.loadedQty != null ? `مطلوب ${fmt(t.qtyRequested)}` : 'مطلوب'} mainNum subNum /> },
    { key: 'st', header: 'الحالة', render: t => <StatusChip kind="trip" value={t.status} /> },
  ]
  const allowCols: Column<Allow>[] = [
    { key: 't', header: 'الرحلة', sm: 'lead', render: a => <CellText main={<TripLink id={a.tripId} no={a.tripNo} />} sub={day(a.createdAt)} subNum /> },
    { key: 'a', header: 'المبلغ', num: true, render: a => <b className="num">{sr(a.amount)}</b> },
    { key: 'p', header: 'المسدد', num: true, render: a => <span className="num">{sr(a.paid)}</span> },
    { key: 'r', header: 'المتبقي', num: true, render: a => <span className="num">{sr(a.remaining)}</span> },
    { key: 's', header: 'الحالة', render: a => <Badge tone={ATONE[a.status]} dot>{a.status === 'Approved' && a.remaining === 0 ? 'مسدد' : a.statusLabel}</Badge> },
  ]
  const payCols: Column<Pay>[] = [
    { key: 'd', header: 'التاريخ', sm: 'lead', render: p => <span className="num">{day(p.date)}</span> },
    { key: 't', header: 'الرحلة', render: p => <span className="num">{p.tripNo}</span> },
    { key: 'a', header: 'المبلغ', num: true, render: p => <b className="num">{sr(p.amount)}</b> },
    { key: 'm', header: 'الطريقة / المرجع', render: p => <CellText main={p.method ?? '—'} sub={p.ref} subNum /> },
  ]
  const partCols: Column<Part>[] = [
    { key: 'n', header: 'القطعة', sm: 'lead', render: p => <CellText main={<Link to={`/custody/part/${p.id}`} className="num" onClick={e => e.stopPropagation()}>{p.internalNo}</Link>} sub={p.serial} subNum /> },
    { key: 'i', header: 'الصنف', render: p => <CellText main={p.name} sub={[p.brand, p.model].filter(Boolean).join(' ') || undefined} /> },
    { key: 's', header: 'منذ', render: p => <span className="num">{day(p.holderSince)}</span> },
  ]
  const qtyCols: Column<Qty>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: x => <CellText main={x.name} sub={x.code} /> },
    { key: 'q', header: 'الكمية', num: true, render: x => <b className="num">{fmt(x.qty)} {x.unit ?? ''}</b> },
    { key: 's', header: 'منذ', render: x => <span className="num">{day(x.since)}</span> },
  ]
  const leaveCols: Column<Leave>[] = [
    { key: 'k', header: 'النوع', sm: 'lead', render: l => <CellText main={l.kind} sub={l.note} /> },
    { key: 'p', header: 'الفترة', render: l => <span className="num">{day(l.from)} — {day(l.to)}</span> },
    { key: 's', header: 'الحالة', render: l => l.current ? <Badge tone="warn" dot>الآن</Badge> : <span className="sub">{new Date(l.to) < new Date() ? 'سابقة' : 'قادمة'}</span> },
  ]

  const aside = <>
    <AsidePanel title="السائق">
      <div className="tf-driver"><Avatar name={d.name} size={38} /><span className="tf-driver-t"><b>{d.name}</b><span className="sub num">{[d.empNo, d.phone].filter(Boolean).join(' · ') || '—'}</span></span></div>
      <FactList items={[
        { k: 'النوع', v: driverTypes[d.type] },
        { k: 'التبعية', v: d.carrier ? <Badge tone="info">{d.carrier}</Badge> : 'سائق الشركة' },
        !!d.nationalId && { k: 'رقم الهوية', v: <span className="num">{d.nationalId}</span> },
        { k: 'الشاحنة الحالية', v: f.currentPlate ? <span className="num">{f.currentPlate}</span> : 'غير مسند' },
        { k: 'حساب التطبيق', v: d.account ? <span className="num" dir="ltr">{d.account.username}{d.account.isActive ? '' : ' (موقوف)'}</span> : 'لا يوجد' },
      ]} />
    </AsidePanel>
    {f.tripStats && <AsidePanel title="الرحلات">
      <FactList items={[
        { k: 'الإجمالي', v: <span className="num">{fmt(f.tripStats.total)}</span> }, { k: 'آخر 30 يومًا', v: <span className="num">{fmt(f.tripStats.last30)}</span> },
        { k: 'مفتوحة الآن', v: <span className="num">{fmt(f.tripStats.open)}</span> },
        f.tripStats.underReview > 0 && { k: 'تحت المراجعة', v: <Badge tone="crit" dot>{f.tripStats.underReview}</Badge> },
      ]} />
      <Link to={`/trips?driver=${d.id}`} className="sub">كل رحلات السائق ←</Link>
    </AsidePanel>}
    {f.allowances && <AsidePanel title="كشف الردود">
      <div className="tf-cost"><b className="num">{sr(f.allowances.totals.remaining)}</b><span className="sub">ر.س متبقٍ للسائق</span></div>
      <FactList items={[
        { k: 'المعتمد', v: <span className="num">{sr(f.allowances.totals.approved)}</span> }, { k: 'المسدد', v: <span className="num">{sr(f.allowances.totals.paid)}</span> },
        f.allowances.totals.pending > 0 && { k: 'بانتظار الاعتماد', v: <span className="num">{sr(f.allowances.totals.pending)}</span> },
      ]} />
    </AsidePanel>}
  </>

  const main = <>
    {f.documents && <Card flush title="الوثائق" icon={IdCard} className="ds-list" actions={<span className="ds-count num">{f.documents.length}</span>}>
      <DataTable columns={docCols} rows={f.documents} rowKey={x => x.id} onRowClick={x => nav(`/documents/${x.id}`)}
        rowClass={x => x.status === 'expired' ? 'critrow' : x.status === 'soon' ? 'warnrow' : undefined} empty={<EmptyState icon={IdCard} title="لا توجد وثائق مسجّلة للسائق." />} />
    </Card>}
    <Card flush title="الشاحنات المسندة" icon={Truck} className="ds-list" actions={<span className="ds-count num">{f.vehicles.length}</span>}>
      <DataTable columns={vehCols} rows={f.vehicles} rowKey={x => x.vehicleId + x.from} empty={<EmptyState icon={Truck} title="لم تُسند للسائق شاحنة بعد." />} />
    </Card>
    {f.trips && <Card flush title="آخر الرحلات" icon={Route} className="ds-list" sub="آخر 20 رحلة" actions={<Link to={`/trips?driver=${d.id}`} className="sub">الكل</Link>}>
      <DataTable columns={tripCols} rows={f.trips} rowKey={t => t.id} onRowClick={t => nav(`/trips/${t.id}`)} empty={<EmptyState icon={Route} title="لا رحلات للسائق." />} />
    </Card>}
    {f.allowances && <Card flush title="كشف الردود" icon={Wallet} className="ds-list" actions={<Link to="/allowances" className="sub">ردود السائقين</Link>}>
      <DataTable columns={allowCols} rows={f.allowances.rows} rowKey={a => a.id} rowClass={a => a.status === 'Pending' ? 'warnrow' : undefined}
        footer={f.allowances.rows.length > 0 ? <tr><td>الإجمالي (عدا المرفوض)</td><td className="num">{sr(f.allowances.totals.approved + f.allowances.totals.pending)}</td><td className="num">{sr(f.allowances.totals.paid)}</td><td className="num">{sr(f.allowances.totals.remaining)}</td><td /></tr> : undefined}
        empty={<EmptyState icon={Wallet} title="لا ردود مسجلة للسائق." />} />
      {f.allowances.payments.length > 0 && <><div className="tf-cat-h">الدفعات <span className="ds-count num">{f.allowances.payments.length}</span></div>
        <DataTable columns={payCols} rows={f.allowances.payments} rowKey={p => p.id} /></>}
    </Card>}
    {f.custody && <Card flush title="العهدة لدى السائق" icon={Package} className="ds-list" actions={<span className="ds-count num">{f.custody.parts.length + f.custody.quantities.length}</span>}>
      {f.custody.parts.length > 0 && <DataTable columns={partCols} rows={f.custody.parts} rowKey={p => p.id} />}
      {f.custody.quantities.length > 0 && <DataTable columns={qtyCols} rows={f.custody.quantities} rowKey={x => x.catalogId} />}
      {f.custody.parts.length + f.custody.quantities.length === 0 && <EmptyState icon={Package} title="لا عهد على السائق." />}
    </Card>}
    {f.leaves && <Card flush title="الإجازات" icon={CalendarOff} className="ds-list" actions={<span className="ds-count num">{f.leaves.length}</span>}>
      <DataTable columns={leaveCols} rows={f.leaves} rowKey={l => l.id} empty={<EmptyState icon={CalendarOff} title="لا إجازات مسجلة." />} />
    </Card>}
  </>

  return (
    <>
      <PageHeader className="tf-head" icon={UserRound} crumbs={[{ label: 'البيانات الأساسية', to: '/master?tab=drivers' }, { label: 'ملف السائق' }]}
        title={d.name}
        chips={<>
          {d.carrier && <Badge tone="info">{d.carrier}</Badge>}
          {onLeave && <Badge tone="warn" icon={CalendarOff}>في إجازة حتى {day(onLeave.to)}</Badge>}
          {docsBad > 0 && <Badge tone="crit" icon={IdCard}>وثائق منتهية ({docsBad})</Badge>}
          {docsSoon > 0 && <Badge tone="warn" icon={IdCard}>قريبة الانتهاء ({docsSoon})</Badge>}
        </>}
        subtitle={<>{driverTypes[d.type]}{d.empNo ? <> · <span className="num">{d.empNo}</span></> : ''}{f.currentPlate ? <> · الشاحنة <span className="num">{f.currentPlate}</span></> : ''}</>}
        actions={<><DocExport title="ملف السائق" no={d.name} path={`/api/master/drivers/${id}`} data={f as never} fields={FIELDS} sheets={sheets} />
          <ActionMenu items={[{ label: 'رجوع', icon: ArrowRight, onClick: () => nav(-1) }, { label: 'كل السائقين', icon: UserRound, to: '/master?tab=drivers' }]} /></>} />
      <DetailLayout className="tf-detail" main={main} aside={aside} />
    </>
  )
}
