// «الناقلون»: external transport companies — approval, services, payment terms — and their fleet (trucks and drivers linked to the carrier,
// whose trips become carrier trips). Only approved, active carriers are offered on quotes. Sales: Edit to change; fleet linking needs Master: Edit.
import { useState, type FormEvent } from 'react'
import { BadgeCheck, Building2, Gauge, Handshake, Plus, Route, Save, Truck, UserRound, Users } from 'lucide-react'
import { api, can, fmt, post } from '../api'
import { useMe } from '../App'
import { useAction, useDrivers, useVehicles } from '../ui'
import { Badge, Button, CellText, compact, DataTable, Drawer, Field, InsightBand, InsightCard, ListCard, PageHeader, RankBars, SearchInput, StatusTabs, Toolbar, type Column, ExportButton, xcols, filterText } from '../ds'
import { matches } from './adminKit'
import { SERVICES, useCarriers, type Carrier } from '../sales'

type Filter = '' | 'approved' | 'pending' | 'inactive'

export default function Carriers() {
  const { data: me } = useMe()
  const list = useCarriers()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('')
  const [open, setOpen] = useState<Carrier | 'new' | null>(null)
  // The panel keeps its key when a new carrier is saved, so its confirmation and the fleet section stay in place.
  const [pk, setPk] = useState('')
  const show = (c: Carrier | 'new' | null) => { setOpen(c); setPk(c === 'new' ? 'new' : c?.id ?? '') }
  const edit = can(me, 'Sales', 'Edit')
  const rows = list.data ?? []
  const by = (f: Filter) => rows.filter(c => f === '' ? true : f === 'approved' ? c.approved && c.isActive : f === 'pending' ? !c.approved && c.isActive : !c.isActive)
  const shown = by(filter).filter(c => matches(q, c.name, c.contactName, c.phone, c.crNo, ...c.services))
  const approved = by('approved')

  const cols: Column<Carrier>[] = [
    { key: 'n', header: 'الناقل', sm: 'lead', render: c => <span className="sl-carrier"><span className={`sl-carrier-ic${c.approved ? ' ok' : ''}`}>{c.approved ? <BadgeCheck size={17} aria-hidden /> : <Building2 size={17} aria-hidden />}</span>
      <CellText main={c.name} sub={[c.contactName, c.phone].filter(Boolean).join(' · ') || (c.crNo ? `س.ت ${c.crNo}` : undefined)} strong /></span>,
      x: [{ path: 'name' }, { path: 'crNo', label: 'السجل التجاري' }, { path: 'contactName', label: 'المسؤول' }, { path: 'phone', label: 'الجوال' }] },
    { key: 's', header: 'الخدمات', wrap: true, render: c => c.services.length ? <span className="sl-chips">{c.services.map(s => <span key={s} className="sl-tag">{s}</span>)}</span> : <span className="sub">—</span>, x: { path: 'services' } },
    { key: 't', header: 'الشاحنات', num: true, render: c => <CellText main={fmt(c.trucks)} sub={c.capacity ? `${compact(c.capacity)} لتر` : undefined} mainNum subNum />,
      x: [{ path: 'trucks', type: 'int', sum: true }, { path: 'capacity', label: 'السعة (لتر)', type: 'number', sum: true }] },
    { key: 'd', header: 'السائقون', num: true, render: c => fmt(c.drivers), x: { path: 'drivers', type: 'int', sum: true } },
    { key: 'o', header: 'رحلات مفتوحة', num: true, render: c => c.openTrips ? <b className="num">{c.openTrips}</b> : <span className="sub num">0</span>, x: { path: 'openTrips', type: 'int', sum: true } },
    { key: 'p', header: 'السداد', num: true, render: c => <span className="num">{c.paymentDays} يوم</span>, x: { path: 'paymentDays', label: 'مهلة السداد (يوم)', type: 'int' } },
    { key: 'st', header: 'الحالة', sm: 'full', render: c => !c.isActive ? <Badge tone="muted" dot>موقوف</Badge> : c.approved ? <Badge tone="ok" dot>معتمد</Badge> : <Badge tone="warn" dot>غير معتمد</Badge>,
      x: [{ path: 'approved', label: 'معتمد', type: 'bool' }, { path: 'isActive', label: 'نشط', type: 'bool' }] },
  ]

  return (
    <>
      <PageHeader title="الناقلون" icon={Handshake} subtitle="شركات النقل الخارجية: الاعتماد والخدمات وشروط السداد وأسطول كل ناقل. يظهر في عروض الأسعار الناقل المعتمد فقط."
        actions={edit && <Button variant="primary" icon={Plus} onClick={() => show('new')}>ناقل جديد</Button>} />
      <InsightBand id="carriers" loading={list.isLoading} error={list.error} scope="الآن" kpis={[
        { key: 'ap', label: 'ناقلون معتمدون', icon: BadgeCheck, value: approved.length, sub: <>من <b className="num">{rows.length}</b> مسجّل</>, active: filter === 'approved', onClick: () => setFilter(filter === 'approved' ? '' : 'approved') },
        { key: 'pe', label: 'بانتظار الاعتماد', icon: Building2, value: by('pending').length, tone: 'warn', sub: 'لا يظهرون في العروض', active: filter === 'pending', onClick: () => setFilter(filter === 'pending' ? '' : 'pending') },
        { key: 'tr', label: 'شاحنات الناقلين', icon: Truck, value: rows.reduce((s, c) => s + c.trucks, 0), sub: <><b className="num">{fmt(rows.reduce((s, c) => s + c.drivers, 0))}</b> سائق</> },
        { key: 'cap', label: 'السعة', icon: Gauge, value: compact(rows.reduce((s, c) => s + c.capacity, 0)), unit: 'لتر', sub: 'مجموع سعات الشاحنات' },
        { key: 'op', label: 'رحلات مفتوحة', icon: Route, value: rows.reduce((s, c) => s + c.openTrips, 0), sub: 'لدى الناقلين الآن' },
      ]} cards={rows.length > 0 && <>
        <InsightCard title="السعة حسب الناقل" meta="لتر"><RankBars points={rows.filter(c => c.capacity > 0).map(c => ({ key: c.id, label: c.name, value: c.capacity }))} unit="لتر"
          onPick={id => show(rows.find(c => c.id === id) ?? null)} empty="لم تُربط شاحنات بالناقلين بعد." /></InsightCard>
        <InsightCard title="الرحلات المفتوحة" meta="الآن"><RankBars points={rows.filter(c => c.openTrips > 0).map(c => ({ key: c.id, label: c.name, value: c.openTrips }))} unit="رحلة"
          onPick={id => show(rows.find(c => c.id === id) ?? null)} empty="لا رحلات مفتوحة لدى الناقلين." /></InsightCard>
      </>} />
      <ListCard className="sl-carriers"
        tabs={<StatusTabs label="حالة الناقل" value={filter} onChange={k => setFilter(k as Filter)} items={[
          { key: '', label: 'الكل', count: rows.length }, { key: 'approved', label: 'معتمد', count: approved.length },
          { key: 'pending', label: 'غير معتمد', count: by('pending').length, tone: 'warn' }, { key: 'inactive', label: 'موقوف', count: by('inactive').length }]} />}
        toolbar={<Toolbar end={<><ExportButton title="الناقلون" path="/api/carriers" columns={xcols(cols)} filters={filterText([['الحالة', { approved: 'معتمد', pending: 'غير معتمد', inactive: 'موقوف' }[filter as string]], ['بحث', q]])}
            where={{ eq: filter === 'approved' ? { approved: ['true'], isActive: ['true'] } : filter === 'pending' ? { approved: ['false'], isActive: ['true'] } : filter === 'inactive' ? { isActive: ['false'] } : undefined,
              q: q || undefined, qPaths: ['name', 'contactName', 'phone', 'crNo', 'services'] }} />
          <span className="sub"><b className="num">{shown.length}</b> ناقل</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث بالاسم أو الخدمة أو الجوال" aria-label="بحث في الناقلين" maxLength={60} />
        </Toolbar>}>
        <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={c => c.id} loading={list.isLoading} error={list.error} onRowClick={c => show(c)}
          rowAttrs={c => ({ 'data-id': c.id })} rowClass={c => !c.isActive ? 'sl-old' : undefined}
          empty={rows.length ? 'لا ناقلين مطابقين.' : 'لم يُسجَّل ناقل بعد. أضف أول ناقل ثم اعتمده واربط شاحناته.'} />
      </ListCard>
      <Drawer open={!!open} onClose={() => setOpen(null)} width={760} title={open === 'new' ? 'ناقل جديد' : open?.name ?? ''}>
        {open && <CarrierPanel key={pk} carrier={open === 'new' ? null : open} edit={edit} fleet={can(me, 'Master', 'Edit')} onSaved={c => setOpen(c)} />}
      </Drawer>
    </>
  )
}

function CarrierPanel({ carrier, edit, fleet, onSaved }: { carrier: Carrier | null; edit: boolean; fleet: boolean; onSaved: (c: Carrier) => void }) {
  const act = useAction()
  const [services, setServices] = useState<string[]>(carrier?.services ?? [])
  const [custom, setCustom] = useState('')
  const [approved, setApproved] = useState(carrier?.approved ?? false)
  const [active, setActive] = useState(carrier?.isActive ?? true)
  const toggle = (s: string) => setServices(services.includes(s) ? services.filter(x => x !== s) : [...services, s])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const g = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const body = { name: g('name'), crNo: g('crNo'), vatNo: g('vatNo'), contactName: g('contactName'), phone: g('phone'), email: g('email'), services, approved,
      paymentDays: Number(f.get('paymentDays') || 30), notes: g('notes'), isActive: active }
    act.run(async () => {
      const c = carrier ? await api<Carrier>(`/api/carriers/${carrier.id}`, { method: 'PUT', body: JSON.stringify(body) }) : await post<Carrier>('/api/carriers', body)
      onSaved({ ...(carrier ?? { trucks: 0, capacity: 0, drivers: 0, openTrips: 0 }), ...c } as Carrier)
    }, carrier ? 'حُفظت بيانات الناقل.' : 'أُضيف الناقل. اربط شاحناته وسائقيه من القسم التالي.')
  }
  const all = [...SERVICES, ...services.filter(s => !SERVICES.includes(s))]
  return (
    <div className="adm-form">
      {act.banner}
      <form className="adm-form" onSubmit={submit} data-carrier-form>
        <fieldset disabled={!edit} className="adm-form" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="adm-grid two">
            <Field label="اسم الناقل" required><input name="name" required maxLength={150} defaultValue={carrier?.name} /></Field>
            <Field label="مهلة السداد (يوم)" hint="تُقترح منها تواريخ استحقاق فواتيره."><input name="paymentDays" type="number" min={0} max={365} defaultValue={carrier?.paymentDays ?? 30} /></Field>
            <Field label="السجل التجاري"><input name="crNo" maxLength={30} defaultValue={carrier?.crNo} dir="ltr" /></Field>
            <Field label="الرقم الضريبي"><input name="vatNo" maxLength={20} defaultValue={carrier?.vatNo} dir="ltr" /></Field>
            <Field label="مسؤول التواصل"><input name="contactName" maxLength={100} defaultValue={carrier?.contactName} /></Field>
            <Field label="الجوال"><input name="phone" maxLength={20} inputMode="tel" dir="ltr" defaultValue={carrier?.phone} /></Field>
            <Field label="البريد الإلكتروني"><input name="email" type="email" maxLength={120} dir="ltr" defaultValue={carrier?.email} /></Field>
          </div>
          <div className="fl"><span>الخدمات المعتمد لها</span>
            <div className="sl-chips" role="group" aria-label="الخدمات">{all.map(s => <button type="button" key={s} className="sl-chip" aria-pressed={services.includes(s)} onClick={() => toggle(s)}>{s}</button>)}</div>
            <div className="sl-inline-add"><input value={custom} onChange={e => setCustom(e.target.value)} maxLength={40} placeholder="خدمة أخرى" aria-label="خدمة أخرى" />
              <Button size="sm" icon={Plus} disabled={!custom.trim()} onClick={() => { const v = custom.trim(); if (v && !services.includes(v)) setServices([...services, v]); setCustom('') }}>إضافة</Button></div>
          </div>
          <label className="sl-switch"><span><b>ناقل معتمد</b><small>المعتمد فقط يظهر في مقارنة الناقلين على عروض الأسعار ويُسنَد إليه.</small></span>
            <input type="checkbox" role="switch" name="approved" checked={approved} onChange={e => setApproved(e.target.checked)} /></label>
          {carrier && <label className="sl-switch"><span><b>نشط</b><small>إيقاف الناقل يخفيه من العروض دون حذف سجله.</small></span>
            <input type="checkbox" role="switch" name="active" checked={active} onChange={e => setActive(e.target.checked)} /></label>}
          <Field label="ملاحظات"><textarea name="notes" rows={2} maxLength={1000} defaultValue={carrier?.notes} /></Field>
          {edit && <div><Button type="submit" variant="primary" icon={Save} loading={act.busy}>{carrier ? 'حفظ التعديلات' : 'إضافة الناقل'}</Button></div>}
        </fieldset>
      </form>
      {carrier && <FleetPicker carrier={carrier} edit={fleet} />}
    </div>
  )
}

/** Trucks and drivers of the carrier: tick to link, untick to return to the company fleet. */
function FleetPicker({ carrier, edit }: { carrier: Carrier; edit: boolean }) {
  const vehicles = useVehicles(), drivers = useDrivers()
  const carriers = useCarriers()
  const act = useAction()
  const [vq, setVq] = useState(''), [dq, setDq] = useState('')
  const [vs, setVs] = useState<Set<string> | null>(null)
  const [ds, setDs] = useState<Set<string> | null>(null)
  const nameOf = (id?: string | null) => id ? carriers.data?.find(c => c.id === id)?.name : undefined
  const vSel = vs ?? new Set((vehicles.data ?? []).filter(v => v.carrierId === carrier.id).map(v => v.id))
  const dSel = ds ?? new Set((drivers.data ?? []).filter(d => d.carrierId === carrier.id).map(d => d.id))
  const flip = (set: Set<string>, id: string, put: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); put(n) }
  const dirty = vs !== null || ds !== null
  const save = () => act.run(async () => {
    await api(`/api/carriers/${carrier.id}/fleet`, { method: 'PUT', body: JSON.stringify({ vehicleIds: [...vSel], driverIds: [...dSel] }) })
    setVs(null); setDs(null)
  }, 'حُدّث أسطول الناقل.')
  const vRows = (vehicles.data ?? []).filter(v => matches(vq, v.plate, v.internalNo, v.kind)).sort((a, b) => Number(vSel.has(b.id)) - Number(vSel.has(a.id)))
  const dRows = (drivers.data ?? []).filter(d => matches(dq, d.name, d.empNo, d.phone)).sort((a, b) => Number(dSel.has(b.id)) - Number(dSel.has(a.id)))
  return (
    <section className="adm-form" data-fleet>
      <h3 className="sl-sec"><Truck size={16} aria-hidden />أسطول الناقل</h3>
      <p className="sl-note">رحلات هذه الشاحنات والسائقين تُعدّ رحلات ناقل: تُحسب تكلفتها من تعرفة الشراء أو فاتورة الناقل، ولا يُحتسب لسائقيها «رد سائق». إزالة العلامة تعيدها لأسطول الشركة.</p>
      {act.banner}
      <div className="sl-fleet">
        <div className="sl-pick"><div className="sl-pick-h"><Truck size={15} aria-hidden />الشاحنات<span className="ds-count num">{vSel.size}</span></div>
          <SearchInput value={vq} onChange={e => setVq(e.target.value)} placeholder="اللوحة أو الرقم الداخلي" aria-label="بحث في الشاحنات" />
          <ul>{vRows.map(v => { const other = v.carrierId && v.carrierId !== carrier.id ? nameOf(v.carrierId) ?? 'ناقل آخر' : null
            return <li key={v.id} className={other && !vSel.has(v.id) ? 'other' : undefined}><label><input type="checkbox" name="vehicle" value={v.id} disabled={!edit} checked={vSel.has(v.id)} onChange={() => flip(vSel, v.id, setVs)} />
              <span className="num">{v.plate}</span><span className="sub num">{other ? other : `${fmt(v.capacity)} لتر`}</span></label></li> })}
            {vehicles.data && vRows.length === 0 && <li className="sl-empty-line">لا شاحنات مطابقة.</li>}</ul></div>
        <div className="sl-pick"><div className="sl-pick-h"><UserRound size={15} aria-hidden />السائقون<span className="ds-count num">{dSel.size}</span></div>
          <SearchInput value={dq} onChange={e => setDq(e.target.value)} placeholder="الاسم أو الرقم الوظيفي" aria-label="بحث في السائقين" />
          <ul>{dRows.map(d => { const other = d.carrierId && d.carrierId !== carrier.id ? nameOf(d.carrierId) ?? 'ناقل آخر' : null
            return <li key={d.id} className={other && !dSel.has(d.id) ? 'other' : undefined}><label><input type="checkbox" name="driver" value={d.id} disabled={!edit} checked={dSel.has(d.id)} onChange={() => flip(dSel, d.id, setDs)} />
              <span>{d.name}</span><span className="sub num">{other ?? d.empNo ?? ''}</span></label></li> })}
            {drivers.data && dRows.length === 0 && <li className="sl-empty-line">لا سائقين مطابقين.</li>}</ul></div>
      </div>
      {edit ? <div className="row" style={{ gap: 8 }}><Button variant="primary" icon={Users} disabled={!dirty} loading={act.busy} onClick={save}>حفظ الأسطول</Button>
        {dirty && <Button variant="quiet" onClick={() => { setVs(null); setDs(null) }}>تراجع</Button>}</div>
        : <p className="sl-note">ربط الأسطول يحتاج صلاحية «البيانات الأساسية: تعديل».</p>}
    </section>
  )
}
