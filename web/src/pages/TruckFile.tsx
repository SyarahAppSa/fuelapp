// Truck file: a sticky summary (plate, readiness, driver, truck facts, maintenance cost) beside the record — the parts installed now,
// the driver's custody, maintenance orders and the history; documents and readiness/trips in their own tabs.
// Installed parts belong to the truck; the driver's custody is listed separately (a driver change does not move parts).
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CircleCheck, History, Package, Printer, Route, TriangleExclamationPoint, Truck, UserRound, Wrench } from 'lucide-react'
import { api, fmt } from '../api'
import { MOVE_X, PART_X, day, money, useMeta, type Movement, type Part } from '../custody'
import { useReadinessCheck } from '../readinessData'
import {
  ActionMenu, AsidePanel, Avatar, Badge, Button, Card, CellText, Collapsible, DataTable, DateRange, DetailLayout, DocExport, EmptyState, type XField, type XSheet, FactList, PageHeader, Skeleton, StatusCell, shortDate, fullDate, type Column, type Tone,
} from '../ds'
import { MovesTable, PartsTable } from './Custody'
import { DocsPanel } from './Documents'
import { TruckReadiness } from './Readiness'
import { BtnTabs, PartChip } from './adminKit'

interface File {
  vehicle: { id: string; plate: string; internalNo?: string; make?: string; model?: string; year?: number; vin?: string; trailerPlate?: string }
  driver?: { id: string; name: string; empNo?: string; phone?: string }; lastKm?: number; meter?: { serial: string; kind?: string; lastCalibration?: string; nextCalibration?: string }
  installed: { part: Part; kmSinceInstall?: number; daysInstalled?: number }[]; replacements: Movement[]; movements: Movement[]
  workOrders: { id: string; no: string; type: string; description: string; closed: boolean; openedAt: string; closedAt?: string; laborCost?: number; partsCost?: number }[]
  costs?: { parts: number; labor: number; total: number }; driverCustody?: { parts: Part[]; quantities: { catalogId: string; code: string; name: string; qty: number; since: string }[] }
}
interface VState { vehicle: { status: 'Active' | 'Suspended' | 'OutOfService'; statusLabel: string; statusReason?: string } }
type Inst = File['installed'][number]
type WO = File['workOrders'][number]

const TRUCK_FIELDS: XField[] = [
  { path: 'vehicle.plate', label: 'اللوحة' }, { path: 'vehicle.internalNo', label: 'الرقم الداخلي' }, { path: 'vehicle.make', label: 'الشركة المصنعة' }, { path: 'vehicle.model', label: 'الطراز' },
  { path: 'vehicle.year', label: 'سنة الصنع', type: 'int' }, { path: 'vehicle.vin', label: 'رقم الهيكل' }, { path: 'vehicle.trailerPlate', label: 'لوحة المقطورة' }, { path: 'lastKm', label: 'آخر كيلومترات', type: 'number' },
  { path: 'driver.name', label: 'السائق' }, { path: 'driver.empNo', label: 'الرقم الوظيفي' }, { path: 'meter.serial', label: 'العداد' }, { path: 'meter.nextCalibration', label: 'المعايرة القادمة', type: 'date' },
  { path: 'costs.parts', label: 'تكلفة القطع', type: 'money' }, { path: 'costs.labor', label: 'تكلفة العمالة', type: 'money' }, { path: 'costs.total', label: 'إجمالي الصيانة', type: 'money' },
]
const TRUCK_SHEETS: XSheet[] = [
  { name: 'القطع المركّبة', rows: 'installed', columns: [...PART_X.map(c => ({ ...c, path: `part.${c.path}` })), { path: 'kmSinceInstall', label: 'كم منذ التركيب', type: 'number' }, { path: 'daysInstalled', label: 'أيام التركيب', type: 'int' }] },
  { name: 'عهدة السائق', rows: 'driverCustody.parts', columns: PART_X },
  { name: 'مواد بالكمية مع السائق', rows: 'driverCustody.quantities', columns: [{ path: 'code', label: 'الصنف' }, { path: 'name', label: 'الاسم' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'since', label: 'منذ', type: 'date' }] },
  { name: 'أوامر الصيانة', rows: 'workOrders', columns: [{ path: 'no', label: 'الأمر' }, { path: 'type', label: 'النوع' }, { path: 'description', label: 'الوصف' }, { path: 'closed', label: 'مغلق', type: 'bool' },
    { path: 'openedAt', label: 'فُتح', type: 'date' }, { path: 'closedAt', label: 'أُغلق', type: 'date' }, { path: 'partsCost', label: 'القطع', type: 'money', sum: true }, { path: 'laborCost', label: 'العمالة', type: 'money', sum: true }] },
  { name: 'الاستبدالات', rows: 'replacements', columns: MOVE_X },
  { name: 'السجل', rows: 'movements', columns: MOVE_X },
]

const warrantyTone = (w?: string): Tone => w === 'ينتهي قريبًا' ? 'warn' : w === 'منتهٍ' || w === 'منتهي' || w === 'انتهى' ? 'crit' : w === 'ساري' ? 'ok' : 'neutral'

export default function TruckFile() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const meta = useMeta()
  const [range, setRange] = useState({ from: '', to: '' })
  // ?tab=ready / ?tab=docs (from the work board: «جاهزية الإسناد») opens that tab
  const [sp] = useSearchParams()
  const [tab, setTab] = useState<'file' | 'docs' | 'ready'>(() => (['docs', 'ready'].includes(sp.get('tab') ?? '') ? sp.get('tab') as 'docs' | 'ready' : 'file'))
  const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v)).toString()
  const q = useQuery({ queryKey: ['custody', 'truck', id, qs], queryFn: () => api<File>(`/api/custody/vehicles/${id}?${qs}`), placeholderData: p => p })
  // operating status and the live readiness check for the header (hidden when the account may not read them)
  const state = useQuery({ queryKey: ['readiness', 'vehicle', id], queryFn: () => api<VState>(`/api/readiness/vehicles/${id}`), retry: false })
  const check = useReadinessCheck(id)
  const f = q.data
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  if (!f) return <div className="ds-stack"><Skeleton w={260} h={30} /><Skeleton lines={6} h={18} gap={14} /></div>
  const v = f.vehicle
  const byCat = new Map<string, Inst[]>()
  for (const x of f.installed) { const k = x.part.category ?? 'أخرى'; byCat.set(k, [...(byCat.get(k) ?? []), x]) }
  const st = state.data?.vehicle
  const openWo = f.workOrders.filter(w => !w.closed).length
  const costCols = !!meta.data?.canSeeCost
  const blocks = check.data?.blocks ?? []
  const model = [v.make, v.model, v.year].filter(Boolean).join(' ')

  const instCols: Column<Inst>[] = [
    { key: 'no', header: 'القطعة', sm: 'lead', render: ({ part: p }) => <CellText main={p.internalNo} sub={p.position ?? undefined} mainNum strong /> },
    { key: 'n', header: 'الصنف', render: ({ part: p }) => <CellText main={p.name} sub={[[p.brand, p.model].filter(Boolean).join(' '), p.serial].filter(Boolean).join(' · ')} /> },
    { key: 'at', header: 'التركيب', render: ({ part: p }) => <CellText main={<span title={fullDate(p.installedAt)}>{shortDate(p.installedAt, false)}</span>} sub={p.installKm != null ? `عند ${fmt(p.installKm)} كم` : undefined} mainNum subNum /> },
    { key: 'km', header: 'الاستخدام', num: true, render: x => <CellText main={x.kmSinceInstall != null ? `${fmt(x.kmSinceInstall)} كم` : '—'} sub={x.daysInstalled != null ? `${x.daysInstalled} يومًا` : undefined} mainNum subNum /> },
    { key: 'w', header: 'الضمان والفحص', sm: 'full', render: ({ part: p }) => <StatusCell chip={<Badge tone={warrantyTone(p.warranty)} dot>{p.warranty}</Badge>}
      reasons={[p.nextInspection ? `الفحص القادم ${day(p.nextInspection)}` : p.warrantyEnd ? `حتى ${day(p.warrantyEnd)}` : null]} tone={p.warranty === 'ينتهي قريبًا' ? 'warn' : 'muted'} /> },
  ]
  const woCols: Column<WO>[] = [
    { key: 'no', header: 'الأمر', sm: 'lead', render: w => <CellText main={w.no} sub={w.type} mainNum strong /> },
    { key: 'd', header: 'الوصف', render: w => <span className="tf-desc" title={w.description}>{w.description}</span> },
    { key: 'o', header: 'فُتح', render: w => <CellText main={<span title={fullDate(w.openedAt)}>{shortDate(w.openedAt, false)}</span>} sub={w.closedAt ? `أُغلق ${shortDate(w.closedAt, false)}` : undefined} mainNum subNum /> },
    { key: 's', header: 'الحالة', render: w => <Badge tone={w.closed ? 'ok' : 'warn'} dot>{w.closed ? 'مغلق' : 'مفتوح'}</Badge> },
    ...(costCols ? [{ key: 'tc', header: 'التكلفة', num: true, render: (w: WO) => <CellText main={money((w.partsCost ?? 0) + (w.laborCost ?? 0))} sub={`قطع ${money(w.partsCost)} · أجور ${money(w.laborCost)}`} mainNum subNum /> }] : []),
  ]
  const qtyCols: Column<NonNullable<File['driverCustody']>['quantities'][number]>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: x => <CellText main={x.name} sub={x.code} /> }, { key: 'q', header: 'الكمية', num: true, render: x => <b className="num">{x.qty}</b> },
    { key: 's', header: 'منذ', render: x => <span className="ds-date num" title={fullDate(x.since)}>{shortDate(x.since, false)}</span> },
  ]

  const readiness = check.data && <AsidePanel title="جاهزية الإسناد" className={`tf-ready${check.data.blocked ? ' bad' : ' good'}`}>
    <div className="tf-ready-h">
      {check.data.blocked ? <Badge tone="crit" icon={TriangleExclamationPoint}>غير جاهزة للإسناد</Badge> : <Badge tone="ok" icon={CircleCheck}>جاهزة للإسناد</Badge>}
      {st && st.status !== 'Active' && <Badge tone="crit" dot>{st.statusLabel}</Badge>}
    </div>
    {blocks.length > 0 && <ul className="blocks tf-blocks">{blocks.map((b, i) => <li key={i} className={b.overridable ? 'ov' : ''}>{b.text}</li>)}</ul>}
    {!check.data.blocked && <span className="sub">لا موانع: الوثائق الإلزامية سارية ولا أوامر صيانة تمنع الإسناد.</span>}
    <Button size="sm" variant="quiet" icon={Route} onClick={() => setTab('ready')}>الرحلات وحالة التشغيل</Button>
  </AsidePanel>

  const aside = <>
    {readiness}
    <AsidePanel title="السائق الحالي">
      {f.driver ? <div className="tf-driver"><Avatar name={f.driver.name} size={38} /><span className="tf-driver-t"><b>{f.driver.name}</b><span className="sub num">{[f.driver.empNo, f.driver.phone].filter(Boolean).join(' · ') || '—'}</span></span></div>
        : <span className="sub">لا يوجد سائق مسند للشاحنة.</span>}
    </AsidePanel>
    <AsidePanel title="الشاحنة">
      <FactList items={[
        !!model && { k: 'المركبة', v: model },
        !!v.internalNo && { k: 'الرقم الداخلي', v: <span className="num">{v.internalNo}</span> },
        !!v.trailerPlate && { k: 'المقطورة', v: <span className="num">{v.trailerPlate}</span> },
        { k: 'آخر قراءة عداد', v: f.lastKm != null ? <span className="num">{fmt(f.lastKm)} كم</span> : '—' },
        { k: 'عداد الوقود', v: f.meter ? <span className="num">{f.meter.serial}</span> : 'غير مسجّل' },
        f.meter && { k: 'المعايرة القادمة', v: <span className="num">{day(f.meter.nextCalibration)}</span> },
        { k: 'قطع مركّبة', v: <span className="num">{f.installed.length}</span> },
      ]} />
    </AsidePanel>
    {f.costs && <AsidePanel title={`تكلفة الصيانة ${range.from || range.to ? '(للفترة)' : '(الكل)'}`}>
      <div className="tf-cost"><b className="num">{money(f.costs.total)}</b><span className="sub num">قطع {money(f.costs.parts)} · أجور {money(f.costs.labor)}</span></div>
      <span className="sub"><span className="num">{f.workOrders.length}</span> أمر صيانة · مفتوحة <span className="num">{openWo}</span></span>
    </AsidePanel>}
  </>

  const main = <>
    <BtnTabs className="noprint tf-tabs" label="أقسام ملف الشاحنة" value={tab} onChange={setTab}
      items={[['file', 'القطع والصيانة', f.installed.length], ['docs', 'الوثائق'], ['ready', 'الجاهزية والرحلات']]} />
    {tab === 'docs' ? <DocsPanel ownerKind="vehicle" ownerId={v.id} /> : tab === 'ready' ? <TruckReadiness vehicleId={v.id} /> : <>
      <Card flush title="القطع المركّبة حاليًا" icon={Package} className="ds-list" actions={<span className="ds-count num">{f.installed.length}</span>}>
        {f.installed.length === 0 ? <EmptyState icon={Package} title="لا توجد قطع مركّبة مسجلة." /> : [...byCat.entries()].map(([cat, rows]) => (
          <div key={cat} className="tf-cat"><div className="tf-cat-h">{cat} <span className="ds-count num">{rows.length}</span></div>
            <DataTable columns={instCols} rows={rows} rowKey={x => x.part.id} onRowClick={x => nav(`/custody/part/${x.part.id}`)}
              rowClass={x => x.part.warranty === 'ينتهي قريبًا' ? 'warnrow' : undefined} /></div>))}
      </Card>
      <Card flush title="عهدة السائق الحالي" icon={UserRound} className="ds-list" sub={`${f.driver ? f.driver.name + ' — ' : ''}منفصلة عن الشاحنة: تغيير السائق لا ينقل القطع المركّبة.`}>
        {f.driverCustody ? <>
          {f.driverCustody.parts.length > 0 && <PartsTable parts={f.driverCustody.parts} />}
          {f.driverCustody.quantities.length > 0 && <DataTable columns={qtyCols} rows={f.driverCustody.quantities} rowKey={x => x.catalogId} />}
          {f.driverCustody.parts.length + f.driverCustody.quantities.length === 0 && <EmptyState icon={UserRound} title="لا عهد على السائق." />}
        </> : <EmptyState icon={UserRound} title="لا يوجد سائق مسند للشاحنة." />}
      </Card>
      <Card flush title="أوامر الصيانة" icon={Wrench} className="ds-list"
        actions={costCols && <div className="row noprint" style={{ gap: 6 }}><DateRange type="date" from={range.from} to={range.to} ids={['tf-from', 'tf-to']} onChange={setRange} />{(range.from || range.to) && <Button size="sm" variant="quiet" onClick={() => setRange({ from: '', to: '' })}>الكل</Button>}</div>}>
        <DataTable columns={woCols} rows={f.workOrders} rowKey={w => w.id} rowClass={w => w.closed ? undefined : 'warnrow'} empty={<EmptyState icon={Wrench} title="لا توجد أوامر صيانة." />} />
      </Card>
      <Collapsible title="سجل التركيب والاستبدال" icon={History} count={f.replacements.length} className="tf-coll"><MovesTable rows={f.replacements} /></Collapsible>
      <Collapsible title="كل حركات الشاحنة" icon={Route} count={f.movements.length} className="tf-coll"><MovesTable rows={f.movements} /></Collapsible>
      <div className="tf-legend sub">حالات القطع: {meta.data?.statuses.map(s => <PartChip key={s.value} s={s.value} label={s.label} />)}</div>
    </>}
  </>

  return (
    <>
      <PageHeader className="noprint tf-head" icon={Truck} crumbs={[{ label: 'العُهد وقطع الغيار', to: '/custody' }, { label: 'ملف الشاحنة' }]}
        title={<span className="num">{v.plate}</span>}
        chips={<>
          {st && <Badge tone={st.status === 'Active' ? 'ok' : 'crit'} dot>{st.statusLabel}</Badge>}
          {check.data && (check.data.blocked ? <Badge tone="crit" icon={TriangleExclamationPoint}>غير جاهزة للإسناد</Badge> : <Badge tone="ok" icon={CircleCheck}>جاهزة للإسناد</Badge>)}
          {openWo > 0 && <Badge tone="warn" icon={Wrench}>في الصيانة ({openWo})</Badge>}
        </>}
        subtitle={<>{model || 'مركبة'}{v.internalNo ? <> · <span className="num">{v.internalNo}</span></> : ''}{f.driver ? <> · السائق {f.driver.name}</> : ''}</>}
        actions={<><Button icon={Printer} onClick={() => window.print()}>طباعة / PDF</Button>
          <DocExport print={false} title="ملف الشاحنة" no={v.plate} path={`/api/custody/vehicles/${id}${qs ? `?${qs}` : ''}`} data={f} fields={TRUCK_FIELDS} sheets={TRUCK_SHEETS} />
          <ActionMenu items={[{ label: 'رجوع', icon: ArrowRight, onClick: () => nav(-1) }, { label: 'كل الشاحنات', icon: Truck, to: '/custody' }]} /></>} />
      <DetailLayout className="tf-detail" main={main} aside={aside} />
    </>
  )
}
