// Truck file: all parts installed now, replacement history, maintenance cost, and the custody held by its current driver.
// Installed parts belong to the truck; the driver's custody is listed separately (a driver change does not move parts).
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CircleCheck, ClipboardList, Gauge, History, Package, Printer, Route, TriangleExclamationPoint, Truck, UserRound, Wallet, Wrench } from 'lucide-react'
import { api, fmt, ksa } from '../api'
import { day, money, useMeta, type Movement, type Part } from '../custody'
import { useReadinessCheck } from '../readinessData'
import { Badge, Button, Card, DataTable, DateRange, EmptyState, PageHeader, Skeleton, StatStrip, StatTile, type Column } from '../ds'
import { MovesTable, PartsTable } from './Custody'
import { DocsPanel } from './Documents'
import { TruckReadiness } from './Readiness'
import { BtnTabs, Count, PartChip } from './adminKit'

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

export default function TruckFile() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const meta = useMeta()
  const [range, setRange] = useState({ from: '', to: '' })
  // ?tab=ready / ?tab=docs (from the work board: «جاهزية الإسناد») opens that tab
  const [sp] = useSearchParams()
  const [tab, setTab] = useState<'file' | 'docs' | 'ready'>(() => (['docs', 'ready'].includes(sp.get('tab') ?? '') ? sp.get('tab') as 'docs' | 'ready' : 'file'))
  const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v)).toString()
  const q = useQuery({ queryKey: ['custody', 'truck', id, qs], queryFn: () => api<File>(`/api/custody/vehicles/${id}?${qs}`) })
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

  const instCols: Column<Inst>[] = [
    { key: 'pos', header: 'الموضع', render: ({ part: p }) => p.position ?? '—' },
    { key: 'no', header: 'رقم القطعة', sm: 'lead', render: ({ part: p }) => <b className="num">{p.internalNo}</b> },
    { key: 'n', header: 'الصنف', render: ({ part: p }) => <span>{p.name}<span className="sub cus-sub">{[p.brand, p.model].filter(Boolean).join(' ')}</span></span> },
    { key: 's', header: 'الرقم التسلسلي', sm: 'hide', render: ({ part: p }) => <span className="num">{p.serial ?? '—'}</span> },
    { key: 'at', header: 'تاريخ التركيب', render: ({ part: p }) => <span className="num">{ksa(p.installedAt)}</span> },
    { key: 'ik', header: 'عداد التركيب', num: true, sm: 'hide', render: ({ part: p }) => fmt(p.installKm) },
    { key: 'km', header: 'كم منذ التركيب', num: true, render: x => fmt(x.kmSinceInstall) },
    { key: 'd', header: 'أيام', num: true, render: x => x.daysInstalled ?? '' },
    { key: 'w', header: 'الضمان', render: ({ part: p }) => <span className={p.warranty === 'ينتهي قريبًا' ? 'diff' : undefined}>{p.warranty}</span> },
    { key: 'ni', header: 'الفحص القادم', render: ({ part: p }) => <span className="num">{day(p.nextInspection)}</span> },
  ]
  const woCols: Column<WO>[] = [
    { key: 'no', header: 'الرقم', sm: 'lead', render: w => <b className="num">{w.no}</b> },
    { key: 't', header: 'النوع', render: w => w.type },
    { key: 'd', header: 'الوصف', wrap: true, render: w => w.description },
    { key: 'o', header: 'فُتح', render: w => <span className="num">{ksa(w.openedAt)}</span> },
    { key: 's', header: 'الحالة', render: w => <Badge tone={w.closed ? 'ok' : 'warn'} dot>{w.closed ? 'مغلق' : 'مفتوح'}</Badge> },
    ...(costCols ? [{ key: 'pc', header: 'القطع', num: true, render: (w: WO) => money(w.partsCost) }, { key: 'lc', header: 'الأجور', num: true, render: (w: WO) => money(w.laborCost) }] : []),
  ]
  const qtyCols: Column<NonNullable<File['driverCustody']>['quantities'][number]>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: x => `${x.code} · ${x.name}` }, { key: 'q', header: 'الكمية', num: true, render: x => x.qty }, { key: 's', header: 'منذ', render: x => <span className="num">{ksa(x.since)}</span> },
  ]

  return (
    <>
      <PageHeader className="noprint tf-head" icon={Truck} crumbs={[{ label: 'العُهد وقطع الغيار', to: '/custody' }, { label: 'ملف الشاحنة' }]}
        title={<span className="num">{v.plate}</span>}
        chips={<>
          {st && <Badge tone={st.status === 'Active' ? 'ok' : 'crit'} dot>{st.statusLabel}</Badge>}
          {check.data && (check.data.blocked ? <Badge tone="crit" icon={TriangleExclamationPoint}>غير جاهزة للإسناد</Badge> : <Badge tone="ok" icon={CircleCheck}>جاهزة للإسناد</Badge>)}
          {openWo > 0 && <Badge tone="warn" icon={Wrench}>في الصيانة ({openWo})</Badge>}
        </>}
        subtitle={<>{[v.make, v.model, v.year].filter(Boolean).join(' ') || 'مركبة'}{v.internalNo ? ` · ${v.internalNo}` : ''}{v.trailerPlate ? <> · مقطورة <span className="num">{v.trailerPlate}</span></> : ''}
          {' · '}{f.meter ? <>العداد <span className="num">{f.meter.serial}</span> · المعايرة القادمة <span className="num">{day(f.meter.nextCalibration)}</span></> : 'بدون عداد مسجل'}</>}
        actions={<><Button variant="quiet" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button><Button icon={Printer} onClick={() => window.print()}>طباعة / PDF</Button></>} />
      {check.data?.blocked && <ul className="blocks tf-blocks noprint">{check.data.blocks.map((b, i) => <li key={i} className={b.overridable ? 'ov' : ''}>{b.text}</li>)}</ul>}

      <StatStrip min={190} label="ملخص الشاحنة">
        <StatTile icon={UserRound} label="السائق الحالي" value={<span className="tf-tv">{f.driver?.name ?? '—'}</span>} sub={f.driver && <span className="num">{[f.driver.empNo, f.driver.phone].filter(Boolean).join(' · ')}</span>} />
        <StatTile icon={Gauge} label="آخر قراءة عداد معروفة" value={fmt(f.lastKm)} unit="كم" sub={`${f.installed.length} قطعة مركّبة`} />
        {f.costs && <StatTile icon={Wallet} label={`تكلفة الصيانة ${range.from || range.to ? 'للفترة' : '(الكل)'}`} value={money(f.costs.total)} sub={<span className="num">قطع {money(f.costs.parts)} · أجور {money(f.costs.labor)}</span>} />}
        <StatTile icon={ClipboardList} tone={openWo ? 'warn' : ''} label="أوامر الصيانة" value={f.workOrders.length} sub={`مفتوحة ${openWo}`} />
      </StatStrip>

      <BtnTabs className="noprint tf-tabs" label="أقسام ملف الشاحنة" value={tab} onChange={setTab}
        items={[['file', 'القطع والصيانة'], ['docs', 'الوثائق'], ['ready', 'الجاهزية والرحلات']]} />
      <div className="adm-body">
        {tab === 'docs' ? <DocsPanel ownerKind="vehicle" ownerId={v.id} /> : tab === 'ready' ? <TruckReadiness vehicleId={v.id} /> : <>
          <Card flush title="القطع المركّبة حاليًا" icon={Package} actions={<Count n={f.installed.length} unit="قطعة" />}>
            {f.installed.length === 0 ? <EmptyState icon={Package} title="لا توجد قطع مركّبة مسجلة." /> : [...byCat.entries()].map(([cat, rows]) => (
              <div key={cat} className="tf-cat"><div className="tf-cat-h">{cat} <span className="ds-count num">{rows.length}</span></div>
                <DataTable columns={instCols} rows={rows} rowKey={x => x.part.id} onRowClick={x => nav(`/custody/part/${x.part.id}`)} /></div>))}
          </Card>
          <Card flush title={`عهدة السائق الحالي${f.driver ? ` — ${f.driver.name}` : ''}`} sub="منفصلة عن الشاحنة: تغيير السائق لا ينقل القطع المركّبة." icon={UserRound}>
            {f.driverCustody ? <>
              {f.driverCustody.parts.length > 0 && <PartsTable parts={f.driverCustody.parts} />}
              {f.driverCustody.quantities.length > 0 && <DataTable columns={qtyCols} rows={f.driverCustody.quantities} rowKey={x => x.catalogId} />}
              {f.driverCustody.parts.length + f.driverCustody.quantities.length === 0 && <EmptyState icon={UserRound} title="لا عهد على السائق." />}
            </> : <EmptyState icon={UserRound} title="لا يوجد سائق مسند للشاحنة." />}
          </Card>
          <Card flush title="سجل التركيب والاستبدال" icon={History}><MovesTable rows={f.replacements} /></Card>
          <Card flush title="أوامر الصيانة والتكلفة" icon={Wrench}
            actions={costCols && <div className="row noprint" style={{ gap: 6 }}><DateRange type="date" from={range.from} to={range.to} ids={['tf-from', 'tf-to']} onChange={setRange} />{(range.from || range.to) && <Button size="sm" variant="quiet" onClick={() => setRange({ from: '', to: '' })}>الكل</Button>}</div>}>
            <DataTable columns={woCols} rows={f.workOrders} rowKey={w => w.id} empty="لا توجد أوامر صيانة." />
          </Card>
          <Card flush title="كل حركات الشاحنة" icon={Route}><MovesTable rows={f.movements} /></Card>
        </>}
      </div>
      <div className="tf-legend sub">الحالات: {meta.data?.statuses.map(s => <PartChip key={s.value} s={s.value} label={s.label} />)}</div>
    </>
  )
}
