// «تكاليف التشغيل»: diesel of our trucks, road tolls, waiting, maintenance and other costs — on a truck, optionally on one of its trips.
// They feed «الربحية» as recorded figures. A fuel cost needs its liters; an external reference (fuel card transaction) is recorded once.
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CircleDollarSign, Clock, Fuel, MoreHorizontal, Plus, Route, Wrench } from 'lucide-react'
import { api, can, fmt, post, type Paged, type TripView } from '../api'
import { useMe } from '../App'
import { useAction, useVehicles } from '../ui'
import { CellText, DataTable, DateCell, DateFilter, Field, InsightBand, InsightCard, ListCard, PageHeader, RankBars, SearchInput, SideCard, SplitLayout, StatusTabs, Toolbar, compact, type Column, type KpiTile,
  ExportButton, xcols, filterText } from '../ds'
import { Button } from '../ds'
import { matches } from './adminKit'
import { monthStart, sr, today } from '../sales'

type Kind = 'Fuel' | 'Toll' | 'Waiting' | 'Maintenance' | 'Other'
interface Cost { id: string; kind: Kind; kindLabel: string; vehicleId: string; plate: string; tripId?: string; tripNo?: string; at: string; liters?: number; amount: number; pricePerLiter?: number; vendor?: string; source: string; externalRef?: string; note?: string }
interface Data { rows: Cost[]; totals: { kind: Kind; label: string; amount: number; liters: number; count: number }[] }
const KINDS: [Kind, string, typeof Fuel][] = [['Fuel', 'ديزل', Fuel], ['Toll', 'رسوم طريق', Route], ['Waiting', 'انتظار', Clock], ['Maintenance', 'صيانة', Wrench], ['Other', 'أخرى', MoreHorizontal]]

export default function Costs() {
  const { data: me } = useMe()
  const vehicles = useVehicles()
  const [kind, setKind] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [range, setRange] = useState({ from: monthStart(), to: today() })
  const [q, setQ] = useState('')
  const qs = new URLSearchParams(Object.entries({ vehicleId, from: range.from, to: range.to }).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['costs', qs], queryFn: () => api<Data>(`/api/costs?${qs}`), placeholderData: p => p })
  const d = list.data
  const tot = (k: Kind) => d?.totals.find(t => t.kind === k)
  const all = d?.rows ?? []
  const shown = all.filter(c => (!kind || c.kind === kind) && matches(q, c.plate, c.tripNo, c.vendor, c.note, c.externalRef))
  const total = all.reduce((s, c) => s + c.amount, 0)
  const byTruck = Object.values(all.reduce<Record<string, { key: string; label: string; value: number }>>((m, c) => { m[c.vehicleId] ??= { key: c.vehicleId, label: c.plate, value: 0 }; m[c.vehicleId].value += c.amount; return m }, {}))
  const fuel = tot('Fuel')

  const kpis: KpiTile[] = [
    { key: 'all', label: 'إجمالي التكاليف', icon: CircleDollarSign, value: compact(total), unit: 'ر.س', sub: <><b className="num">{all.length}</b> سجل</>, active: !kind, onClick: () => setKind('') },
    { key: 'Fuel', label: 'الديزل', icon: Fuel, value: compact(fuel?.amount ?? 0), unit: 'ر.س', sub: fuel?.liters ? <><b className="num">{fmt(fuel.liters)}</b> لتر · <b className="num">{(fuel.amount / fuel.liters).toFixed(3)}</b> للتر</> : 'لا تعبئة', active: kind === 'Fuel', onClick: () => setKind(kind === 'Fuel' ? '' : 'Fuel') },
    ...KINDS.slice(1).map(([k, l, I]) => ({ key: k, label: l, icon: I, value: compact(tot(k)?.amount ?? 0), unit: 'ر.س', sub: <><b className="num">{tot(k)?.count ?? 0}</b> سجل</>, active: kind === k, onClick: () => setKind(kind === k ? '' : k) })),
  ]
  const cols: Column<Cost>[] = [
    { key: 'at', header: 'التاريخ', render: c => <DateCell iso={c.at} />, x: { path: 'at', type: 'datetime' } },
    { key: 'k', header: 'النوع', sm: 'lead', render: c => <CellText main={c.kindLabel} sub={c.vendor} strong />, x: [{ path: 'kindLabel' }, { path: 'vendor', label: 'المورّد' }] },
    { key: 'v', header: 'الشاحنة / الرحلة', render: c => <CellText main={c.plate} sub={c.tripId ? <Link to={`/trips/${c.tripId}`} className="num">{c.tripNo}</Link> : 'بلا رحلة'} mainNum />,
      x: [{ path: 'plate', label: 'الشاحنة' }, { path: 'tripNo', label: 'الرحلة' }] },
    { key: 'l', header: 'اللترات', num: true, render: c => c.liters ? <CellText main={fmt(c.liters)} sub={c.pricePerLiter != null ? `${c.pricePerLiter} للتر` : undefined} mainNum subNum /> : <span className="sub">—</span>,
      x: [{ path: 'liters', type: 'number', sum: true }, { path: 'pricePerLiter', label: 'سعر اللتر', type: 'number' }] },
    { key: 'a', header: 'المبلغ', num: true, render: c => <b className="num">{sr(c.amount)}</b>, x: { path: 'amount', label: 'المبلغ (ر.س)', type: 'money', sum: true } },
    { key: 'r', header: 'المرجع', sm: 'hide', render: c => <CellText main={c.externalRef ?? '—'} sub={c.source === 'manual' ? 'إدخال يدوي' : c.source} mainNum />,
      x: [{ path: 'externalRef' }, { path: 'source', label: 'المصدر', map: { manual: 'إدخال يدوي' } }] },
    { key: 'n', header: 'ملاحظة', wrap: true, sm: 'full', render: c => <span className="sub">{c.note ?? ''}</span>, x: { path: 'note' } },
  ]
  return (
    <>
      <PageHeader title="تكاليف التشغيل" icon={CircleDollarSign} subtitle="ديزل الشاحنات ورسوم الطريق والانتظار والصيانة — على الشاحنة أو على رحلتها؛ تدخل في الربحية كأرقام مسجّلة." />
      <InsightBand id="costs" loading={list.isLoading} error={list.error} scope={`${range.from || '…'} — ${range.to || '…'}${vehicleId ? ' · شاحنة واحدة' : ''}`} kpis={kpis}
        cards={byTruck.length > 0 && <InsightCard title="التكاليف حسب الشاحنة" meta="ر.س · اضغط للتصفية"><RankBars points={byTruck} unit="ر.س" sel={vehicleId} onPick={k => setVehicleId(vehicleId === k ? '' : k)} empty="—" /></InsightCard>} />
      <SplitLayout side={can(me, 'Costs', 'Edit') && <SideCard title="تسجيل تكلفة" icon={Plus} id="cost-add" sub="الديزل يحتاج اللترات؛ الرحلة اختيارية."><CostForm /></SideCard>} main={
        <ListCard tabs={<StatusTabs label="نوع التكلفة" value={kind} onChange={setKind} items={[{ key: '', label: 'الكل', count: all.length }, ...KINDS.map(([k, l]) => ({ key: k, label: l, count: tot(k)?.count ?? 0 }))]} />}
          toolbar={<Toolbar end={<><ExportButton title="تكاليف التشغيل" path={`/api/costs?${qs}${kind ? '&kind=' + kind : ''}`} rows="rows" columns={xcols(cols)}
              where={{ q: q || undefined, qPaths: ['plate', 'tripNo', 'vendor', 'note', 'externalRef'] }}
              filters={filterText([['النوع', KINDS.find(([k]) => k === kind)?.[1]], ['من', range.from], ['إلى', range.to], ['الشاحنة', vehicles.data?.find(v => v.id === vehicleId)?.plate], ['بحث', q]])} />
            <span className="sub"><b className="num">{shown.length}</b> سجل · <b className="num">{sr(shown.reduce((s, c) => s + c.amount, 0))}</b> ر.س</span></>}>
            <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="اللوحة أو الرحلة أو المورد أو المرجع" aria-label="بحث في التكاليف" maxLength={60} />
            <DateFilter from={range.from} to={range.to} onChange={setRange} />
            <select value={vehicleId} onChange={e => setVehicleId(e.target.value)} aria-label="الشاحنة" className="sl-sel" data-empty={vehicleId ? undefined : ""}><option value="">كل الشاحنات</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select>
          </Toolbar>}>
          <DataTable columns={cols} rows={d ? shown : undefined} rowKey={c => c.id} loading={list.isLoading} error={list.error} rowAttrs={c => ({ 'data-id': c.id })} empty="لا تكاليف في هذه التصفية." />
        </ListCard>} />
    </>
  )
}

function CostForm() {
  const act = useAction()
  const vehicles = useVehicles()
  const [kind, setKind] = useState<Kind>('Fuel')
  const [vehicleId, setVehicleId] = useState('')
  const trips = useQuery({ queryKey: ['trips', 'of-vehicle', vehicleId], enabled: !!vehicleId, queryFn: () => api<Paged<TripView>>(`/api/trips?vehicleId=${vehicleId}&size=30`) })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, f = new FormData(form)
    const g = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const at = g('at')
    const body = { kind, vehicleId, tripId: g('tripId'), at: at ? `${at}:00+03:00` : undefined, liters: g('liters') ? Number(g('liters')) : undefined, amount: Number(g('amount')),
      vendor: g('vendor'), externalRef: g('externalRef'), note: g('note') }
    act.run(async () => { await post('/api/costs', body); form.reset(); setVehicleId('') }, 'سُجّلت التكلفة.')
  }
  return (
    <form className="adm-form" onSubmit={submit} data-cost-form>
      {act.banner}
      <div className="fl"><span>النوع</span><div className="sl-kinds" role="radiogroup" aria-label="نوع التكلفة">{KINDS.map(([k, l, I]) =>
        <button key={k} type="button" role="radio" aria-checked={kind === k} aria-pressed={kind === k} className="sl-chip" onClick={() => setKind(k)}><I size={13} aria-hidden />{l}</button>)}</div></div>
      <Field label="الشاحنة" required><select required value={vehicleId} onChange={e => setVehicleId(e.target.value)}><option value="">اختر</option>{vehicles.data?.filter(v => !v.carrierId).map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>
      <Field label="الرحلة" hint="اختياري: تربط التكلفة بربحية الرحلة."><select name="tripId" disabled={!vehicleId} defaultValue="" key={vehicleId}><option value="">بلا رحلة</option>
        {trips.data?.items.map(t => <option key={t.trip.id} value={t.trip.id}>{t.trip.no} · {t.trip.snapshot?.customerName ?? ''} · {t.statusLabel}</option>)}</select></Field>
      <div className="adm-grid two">
        {kind === 'Fuel' && <Field label="اللترات" required><input name="liters" type="number" step="0.01" min={0.01} max={100000} required inputMode="decimal" /></Field>}
        <Field label="المبلغ (ر.س)" required><input name="amount" type="number" step="0.01" min={0.01} max={10000000} required inputMode="decimal" /></Field>
        <Field label="التاريخ والوقت" hint="فارغ = الآن"><input name="at" type="datetime-local" /></Field>
        <Field label="المورد / المحطة"><input name="vendor" maxLength={100} /></Field>
      </div>
      <Field label="المرجع الخارجي" hint="رقم عملية بطاقة الوقود أو الإيصال؛ يُسجَّل مرة واحدة."><input name="externalRef" maxLength={80} dir="ltr" /></Field>
      <Field label="ملاحظة"><input name="note" maxLength={300} /></Field>
      <div><Button type="submit" variant="primary" icon={Plus} loading={act.busy}>تسجيل التكلفة</Button></div>
    </form>
  )
}
