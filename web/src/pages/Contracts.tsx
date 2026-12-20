// «العقود والتعرفة»: customer contracts (validity, payment terms, support terms) and the tariff lines that price the work —
// sell (customer), buy (carrier) and driver allowance («رد السائق»). A price change is a new line with its own validity: the old one is closed,
// never edited, so every order keeps the line it was priced with. Sales: View to read, Sales: Edit to change.
// A row opens «تفاصيل العقد» (/contracts/:id, ContractView.tsx): one page for sales and project contracts — terms, tariffs, items, versions, invoices.
import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarX2, FileSignature, History, Plus, Save, Trash2 } from 'lucide-react'
import { api, can, post } from '../api'
import { useMe } from '../App'
import { useAction, useCustomers, useStations } from '../ui'
import { Badge, Button, CellText, DataTable, Field, ListCard, Modal, PageHeader, SearchInput, SideCard, SplitLayout, StatusTabs, Tabs, Toolbar, type Column,
  ExportButton, xcols, filterText, type XWhere } from '../ds'
import { matches } from './adminKit'
import { BASIS, CONTRACT_STATUS, CONTRACT_TONE, SIDES, VERSION_TONE, Validity, addDays, rateText, today, useCarriers, useContracts, type Contract, type Side, type Tariff } from '../sales'

export default function Contracts() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'tariffs' ? 'tariffs' : 'contracts'
  const setTab = (t: string) => { const p = new URLSearchParams(params); if (t === 'tariffs') p.set('tab', t); else p.delete('tab'); setParams(p, { replace: true }) }
  const contracts = useContracts()
  return (
    <>
      <PageHeader title="العقود والتعرفة" icon={FileSignature} subtitle="عقود العملاء وأسعار المسارات: بيع للعميل، شراء من الناقل، ورد السائق — لكل سطر فترة سريان، والسعر القديم يبقى في السجل." />
      <div className="adm-pagetabs"><Tabs label="العقود والتعرفة" value={tab} onChange={setTab} items={[
        { key: 'contracts', label: 'العقود', count: contracts.data?.length }, { key: 'tariffs', label: 'التعرفة' }]} /></div>
      {tab === 'contracts' ? <ContractsTab edit={can(me, 'Sales', 'Edit')} /> : <TariffsTab edit={can(me, 'Sales', 'Edit')} />}
    </>
  )
}

function ContractsTab({ edit }: { edit: boolean }) {
  const list = useContracts()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [q, setQ] = useState('')
  const [st, setSt] = useState(params.get('type') === 'project' ? 'project' : '')
  const rows = list.data ?? []
  const match = (c: Contract, k = st) => !k || (k === 'force' ? c.inForce : k === 'project' ? (c.items ?? 0) > 0 : k === 'flow' ? !!c.openVersion : c.status === k)
  const shown = rows.filter(c => match(c) && matches(q, c.no, c.customerName, c.title))
  const cols: Column<Contract>[] = [
    { key: 'no', header: 'العقد', sm: 'lead', render: c => <CellText main={c.no} sub={c.title} mainNum strong />, x: [{ path: 'no' }, { path: 'title', label: 'العنوان' }] },
    { key: 'cu', header: 'العميل', render: c => c.customerName, x: { path: 'customerName' } },
    { key: 'v', header: 'السريان', render: c => <Validity from={c.from} to={c.to} active={c.status !== 'Suspended' && c.status !== 'Ended'} />,
      x: [{ path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date', fallback: 'مفتوح' }] },
    { key: 'p', header: 'السداد', num: true, render: c => <span className="num">{c.paymentDays} يوم</span>, x: { path: 'paymentDays', label: 'مهلة السداد (يوم)', type: 'int' } },
    { key: 'm', header: 'النمط', sm: 'hide', render: c => <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
      {(c.items ?? 0) > 0 && <span className="sl-tag">مشروع · <span className="num">{c.items}</span> بند</span>}
      {c.bundleUnit && <span className="sl-tag">باقة <span className="num">{c.bundleQty}</span> {c.bundleUnit === 'Trips' ? 'رحلة' : 'لتر'}</span>}
      {c.weeklyTrips ? <span className="sl-tag">حجز <span className="num">{c.weeklyTrips}</span> رحلة/أسبوع</span> : null}
      {!(c.items ?? 0) && !c.bundleUnit && !c.weeklyTrips && <span className="sub">حسب الطلب · <span className="num">{c.tariffs}</span> سطر تعرفة</span>}</span>,
      x: [{ path: 'items', label: 'بنود المشروع', type: 'int' }, { path: 'bundleQty', label: 'الباقة', type: 'number' }, { path: 'bundleUnit', label: 'وحدة الباقة', map: { Trips: 'رحلة', Liters: 'لتر' } },
        { path: 'weeklyTrips', label: 'حجز رحلات/أسبوع', type: 'int' }, { path: 'tariffs', label: 'أسطر التعرفة', type: 'int' }] },
    { key: 'ver', header: 'الإصدار', render: c => <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{c.version ? <span className="num sub">ساري: إ{c.version}</span> : null}
      {c.openVersion && <Badge tone={VERSION_TONE[c.openVersion.status]} data-version={c.openVersion.status}>{`إ${c.openVersion.no} ${c.openVersion.statusLabel}`}</Badge>}</span>,
      x: [{ path: 'version', label: 'الإصدار الساري', type: 'int' }, { path: 'openVersion.statusLabel', label: 'إصدار قيد الاعتماد' }] },
    { key: 'w', header: 'الانتظار', sm: 'hide', render: c => c.waitRatePerHour != null ? <span className="num" title="دقائق مجانية ثم سعر الساعة">{c.waitFreeMinutes} د ثم {c.waitRatePerHour}/س</span> : <span className="sub">—</span>,
      x: [{ path: 'waitFreeMinutes', label: 'انتظار مجاني (دقيقة)', type: 'int' }, { path: 'waitRatePerHour', label: 'سعر ساعة الانتظار', type: 'number' }] },
    { key: 's', header: 'الحالة', sm: 'full', render: c => <span className="row" style={{ gap: 6 }}><Badge tone={CONTRACT_TONE[c.status]} dot>{c.statusLabel}</Badge>{c.inForce && <span className="sl-tag ok">نافذ اليوم</span>}</span>,
      x: [{ path: 'statusLabel' }, { path: 'inForce', label: 'نافذ اليوم', type: 'bool' }] },
  ]
  const where: XWhere = {
    eq: st === 'force' ? { inForce: ['true'] } : st && !['project', 'flow'].includes(st) ? { status: [st] } : undefined,
    cmp: st === 'project' ? [{ path: 'items', op: 'gt', value: '0' }] : st === 'flow' ? [{ path: 'openVersion.no', op: 'gt', value: '0' }] : undefined,
    q: q || undefined, qPaths: ['no', 'customerName', 'title'],
  }
  const tabLabel = st === 'force' ? 'نافذ اليوم' : st === 'flow' ? 'إصدار قيد الاعتماد' : st === 'project' ? 'عقود مشاريع' : CONTRACT_STATUS.find(([k]) => k === st)?.[1]
  return (
    <SplitLayout side={edit && <SideCard title="عقد جديد" icon={Plus} id="ct-add" sub="يُنشأ مسودة (الإصدار 1)، ثم يُرسل للاعتماد الداخلي فالعميل للتوقيع. أسعاره من تبويب «التعرفة» في صفحة العقد.">
      <ContractForm onDone={c => nav(`/contracts/${c.id}`)} /></SideCard>} main={
      <ListCard tabs={<StatusTabs label="حالة العقد" value={st} onChange={setSt} items={[
        { key: '', label: 'الكل', count: rows.length }, { key: 'force', label: 'نافذ اليوم', count: rows.filter(c => c.inForce).length },
        { key: 'flow', label: 'إصدار قيد الاعتماد', count: rows.filter(c => match(c, 'flow')).length, tone: 'warn' },
        { key: 'project', label: 'عقود مشاريع', count: rows.filter(c => match(c, 'project')).length },
        ...CONTRACT_STATUS.map(([k, l]) => ({ key: k, label: l, count: rows.filter(c => c.status === k).length }))]} />}
        toolbar={<Toolbar end={<><ExportButton title="العقود" path="/api/contracts" columns={xcols(cols, [{ path: 'notes', label: 'ملاحظات' }])} where={where} filters={filterText([['الحالة', tabLabel], ['بحث', q]])} />
          <span className="sub"><b className="num">{shown.length}</b> عقد</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم العقد أو العميل" aria-label="بحث في العقود" maxLength={60} />
        </Toolbar>}>
        <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={c => c.id} loading={list.isLoading} error={list.error} onRowClick={c => nav(`/contracts/${c.id}`)} rowAttrs={c => ({ 'data-id': c.id })}
          empty={rows.length ? 'لا عقود مطابقة.' : 'لا توجد عقود بعد.'} />
      </ListCard>} />
  )
}

interface Alloc { siteId: string; tripsPerWeek: string }

/**
 * Create or edit a contract. Created as a draft (version 1); «ساري» on create registers a contract already signed on paper (Approve: Edit).
 * Editing a signed contract opens a new draft version (the signed one stays in force until the new one is signed); Suspend / End apply at once.
 */
export function ContractForm({ contract, onDone }: { contract?: Contract; onDone?: (c: Contract & { message?: string }) => void }) {
  const act = useAction()
  const { data: me } = useMe()
  const customers = useCustomers()
  const signed = !!contract?.version
  const [mode, setMode] = useState<'' | 'Trips' | 'Liters'>(contract?.bundleUnit ?? '')
  const [weekly, setWeekly] = useState(!!contract?.weeklyTrips)
  const [custId, setCustId] = useState(contract?.customerId ?? '')
  const [alloc, setAlloc] = useState<Alloc[]>(contract?.allocations?.map(a => ({ siteId: a.siteId, tripsPerWeek: String(a.tripsPerWeek) })) ?? [])
  const cust = customers.data?.find(c => c.id === custId)
  // the customer's sites first (same name, or a name that starts with it), then every other site
  const own = (c: { name: string }) => !!cust && (c.name === cust.name || c.name.startsWith(cust.name) || cust.name.startsWith(c.name))
  const sites = [...(customers.data ?? [])].sort((a, b) => Number(own(b)) - Number(own(a)))
  const statuses: [string, string][] = !contract
    ? [['Draft', 'مسودة — تمر بالاعتماد والتوقيع'], ...(can(me, 'Approve', 'Edit') ? [['Active', 'ساري — عقد موقّع ورقيًا (تسجيل مباشر)'] as [string, string]] : [])]
    : signed ? CONTRACT_STATUS.filter(([k]) => k !== 'Draft') : [['Draft', 'مسودة'], ['Ended', 'إلغاء المسودة (منتهٍ)']]
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, f = new FormData(form)
    const g = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const n = (k: string) => g(k) ? Number(g(k)) : null
    const body = {
      customerId: custId || undefined, title: g('title'), from: g('from'), to: g('to') ?? null, paymentDays: Number(f.get('paymentDays') || 0), status: g('status'),
      supportTerms: g('supportTerms'), notes: g('notes'),
      bundleUnit: mode || null, bundleQty: mode ? n('bundleQty') : null, bundleFrom: mode ? g('bundleFrom') ?? null : null, bundleTo: mode ? g('bundleTo') ?? null : null,
      bundlePrice: mode ? n('bundlePrice') : null, weeklyTrips: weekly ? n('weeklyTrips') : null,
      waitFreeMinutes: n('waitFreeMinutes'), waitRatePerHour: n('waitRatePerHour'), waitCarrierRatePerHour: n('waitCarrierRatePerHour'),
      allocations: weekly ? alloc.filter(a => a.siteId && Number(a.tripsPerWeek) > 0).map(a => ({ siteId: a.siteId, tripsPerWeek: Number(a.tripsPerWeek) })) : [],
    }
    act.run(async () => {
      const c = contract ? await api<Contract & { message?: string }>(`/api/contracts/${contract.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await post<Contract & { message?: string }>('/api/contracts', body)
      if (!contract) { form.reset(); setMode(''); setWeekly(false); setAlloc([]); setCustId('') }
      onDone?.({ ...contract, ...c } as Contract & { message?: string })
    }, contract ? (signed ? 'حُفظ. تعديل الشروط يفتح إصدارًا جديدًا (مسودة)، والإصدار الموقّع يبقى ساريًا حتى توقيع الجديد.' : 'حُفظت المسودة.') : 'أُنشئ العقد.')
  }
  return (
    <form className="adm-form" onSubmit={submit} data-contract-form>
      {act.banner}
      <Field label="العميل" required hint={signed ? 'لا يتغير عميل عقد موقّع.' : undefined}>
        <select name="customerId" required value={custId} disabled={signed} onChange={e => setCustId(e.target.value)}><option value="">اختر</option>
          {customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
      <Field label="عنوان العقد" required><input name="title" required maxLength={150} defaultValue={contract?.title} placeholder="مثال: نقل ديزل لمشاريع 2027" /></Field>
      <div className="adm-grid two">
        <Field label="يبدأ" required><input name="from" type="date" required defaultValue={contract?.from ?? today()} /></Field>
        <Field label="ينتهي" hint="فارغ = مفتوح"><input name="to" type="date" defaultValue={contract?.to ?? ''} /></Field>
        <Field label="مهلة السداد (يوم)" hint="استحقاق الفاتورة = تاريخ إصدارها + المهلة؛ 0 = مستحقة عند الإصدار."><input name="paymentDays" type="number" min={0} max={365} defaultValue={contract?.paymentDays ?? 30} /></Field>
        <Field label="الحالة"><select name="status" defaultValue={contract?.status ?? 'Draft'}>{statuses.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      </div>
      <fieldset className="ct-modes" data-modes>
        <legend>نمط التعاقد</legend>
        <div className="seg" role="radiogroup" aria-label="الباقة">
          {([['', 'بلا باقة'], ['Trips', 'باقة رحلات'], ['Liters', 'باقة لترات']] as const).map(([k, l]) =>
            <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}
        </div>
        {mode && <div className="adm-grid two">
          <Field label={mode === 'Trips' ? 'عدد الرحلات' : 'عدد اللترات'} required><input name="bundleQty" type="number" min={1} step={mode === 'Trips' ? 1 : 'any'} required defaultValue={contract?.bundleQty ?? ''} inputMode="decimal" /></Field>
          <Field label="سعر الباقة (ر.س)" hint="اختياري"><input name="bundlePrice" type="number" min={0} step="0.01" defaultValue={contract?.bundlePrice ?? ''} inputMode="decimal" /></Field>
          <Field label="الباقة من" required><input name="bundleFrom" type="date" required defaultValue={contract?.bundleFrom ?? contract?.from ?? today()} /></Field>
          <Field label="الباقة حتى" required><input name="bundleTo" type="date" required defaultValue={contract?.bundleTo ?? addDays(today(), 90)} /></Field>
        </div>}
        <label className="fl inline"><input type="checkbox" name="weekly" checked={weekly} onChange={e => setWeekly(e.target.checked)} /><span>حجز سعة أسبوعي (رحلات في الأسبوع)</span></label>
        {weekly && <>
          <Field label="رحلات في الأسبوع" required hint="الأسبوع من الأحد إلى السبت."><input name="weeklyTrips" type="number" min={1} max={500} required defaultValue={contract?.weeklyTrips ?? ''} /></Field>
          <div className="ct-alloc" data-alloc>
            <span className="sub">التوزيع على مواقع العميل (اختياري؛ المجموع لا يتجاوز الحجز)</span>
            {alloc.map((a, i) => <div key={i} className="ct-alloc-row">
              <select value={a.siteId} aria-label={`موقع التوزيع ${i + 1}`} onChange={e => setAlloc(alloc.map((x, j) => j === i ? { ...x, siteId: e.target.value } : x))}><option value="">اختر الموقع</option>
                {sites.map(c => <option key={c.id} value={c.id}>{c.site} — {c.name}</option>)}</select>
              <input type="number" min={1} max={500} value={a.tripsPerWeek} aria-label={`رحلات الموقع ${i + 1}`} placeholder="رحلة/أسبوع" onChange={e => setAlloc(alloc.map((x, j) => j === i ? { ...x, tripsPerWeek: e.target.value } : x))} />
              <Button size="sm" variant="quiet" iconOnly icon={Trash2} aria-label="حذف التوزيع" onClick={() => setAlloc(alloc.filter((_, j) => j !== i))} />
            </div>)}
            <div><Button size="sm" icon={Plus} onClick={() => setAlloc([...alloc, { siteId: '', tripsPerWeek: '' }])}>توزيع على موقع</Button></div>
          </div>
        </>}
      </fieldset>
      <fieldset className="ct-wait" data-wait-tariff>
        <legend>تعرفة الانتظار عند البوابة</legend>
        <div className="sub">تُحتسب لكل بوابة (التحميل وكل محطة تفريغ) من الوصول حتى بدء التحميل أو التفريغ، وتُقترح رسوم الانتظار تلقائيًا بعد الدقائق المجانية.</div>
        <div className="adm-grid two">
          <Field label="الدقائق المجانية"><input name="waitFreeMinutes" type="number" min={0} max={1440} defaultValue={contract?.waitFreeMinutes ?? ''} placeholder="مثال: 60" /></Field>
          <Field label="سعر الساعة للعميل (ريال)"><input name="waitRatePerHour" type="number" min={0} step="0.01" defaultValue={contract?.waitRatePerHour ?? ''} /></Field>
          <Field label="سعر الساعة للناقل (ريال)" hint="اختياري: حصة الناقل، تُحسب تكلفةً عند الاعتماد"><input name="waitCarrierRatePerHour" type="number" min={0} step="0.01" defaultValue={contract?.waitCarrierRatePerHour ?? ''} /></Field>
        </div>
      </fieldset>
      <Field label="شروط الدعم" hint="ساعات التغطية وزمن الاستجابة المتفق عليها."><textarea name="supportTerms" rows={2} maxLength={1000} defaultValue={contract?.supportTerms} /></Field>
      <Field label="ملاحظات"><textarea name="notes" rows={2} maxLength={1000} defaultValue={contract?.notes} /></Field>
      <div><Button type="submit" variant="primary" icon={contract ? Save : Plus} loading={act.busy}>{contract ? 'حفظ العقد' : 'إنشاء العقد'}</Button></div>
    </form>
  )
}

/** The tariff lines of one contract (sell side): add a line, end a line, show the ended ones (history). */
export function ContractTariffs({ contract, edit }: { contract: Contract; edit: boolean }) {
  const [all, setAll] = useState(true)
  const lines = useQuery({ queryKey: ['tariffs', 'contract', contract.id, all], queryFn: () => api<Tariff[]>(`/api/tariffs?contractId=${contract.id}&all=${all}`) })
  const [adding, setAdding] = useState(false)
  return (
    <div className="adm-form" data-contract-tariffs>
      <p className="sl-note">{contract.inForce ? 'العقد نافذ اليوم: أسعاره تسعّر عروض العميل وطلباته.' : 'العقد غير نافذ اليوم: لا تسعّر أسعاره العروض حتى يُوقّع ويسري.'} تُحفظ صورة من الأسطر في الإصدار عند إرساله للاعتماد.</p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {edit && <Button size="sm" variant={adding ? 'secondary' : 'primary'} icon={Plus} onClick={() => setAdding(!adding)}>{adding ? 'إغلاق' : 'سطر سعر جديد'}</Button>}
        <label className="fl inline"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /><span>إظهار الأسطر المنتهية (السجل)</span></label>
      </div>
      {adding && <div className="ds-card" style={{ padding: 14 }}><TariffForm side="Sell" contract={contract} onDone={() => setAdding(false)} /></div>}
      <TariffTable rows={lines.data} loading={lines.isLoading} error={lines.error} side="Sell" edit={edit} empty="لا أسعار على هذا العقد بعد؛ العروض ستحتاج سعرًا يدويًا بسبب." />
    </div>
  )
}

function TariffsTab({ edit }: { edit: boolean }) {
  const [side, setSide] = useState<Side>('Sell')
  const [all, setAll] = useState(false)
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['tariffs', side, all], queryFn: () => api<Tariff[]>(`/api/tariffs?side=${side}&all=${all}`) })
  const shown = list.data?.filter(t => matches(q, t.customer, t.carrier, t.station, t.product, t.vehicleKind, t.contractNo, t.note))
  const meta = SIDES.find(s => s[0] === side)!
  return (
    <SplitLayout side={edit && <SideCard title={`سطر ${meta[1]}`} icon={Plus} id="tf-add" sub={meta[2]}><TariffForm key={side} side={side} /></SideCard>} main={
      <ListCard tabs={<StatusTabs label="نوع التعرفة" value={side} onChange={k => setSide(k as Side)} items={SIDES.map(([k, l]) => ({ key: k, label: l, count: k === side ? list.data?.length : undefined }))} />}
        toolbar={<Toolbar end={<><ExportButton title={`التعرفة - ${meta[1]}`} path={`/api/tariffs?side=${side}&all=${all}`} columns={TARIFF_X}
            where={{ q: q || undefined, qPaths: ['customer', 'carrier', 'station', 'product', 'vehicleKind', 'contractNo', 'note'] }} filters={filterText([['بحث', q], ['تشمل المنتهية', all ? 'نعم' : '']])} />
          <span className="sub"><b className="num">{shown?.length ?? 0}</b> سطر</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="العميل أو الناقل أو الموقع أو المنتج" aria-label="بحث في التعرفة" maxLength={60} />
          <label className="fl inline"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /><span>إظهار المنتهية</span></label>
        </Toolbar>}>
        <TariffTable rows={shown} loading={list.isLoading} error={list.error} side={side} edit={edit} empty={`لا أسطر «${meta[1]}» بعد.`} />
      </ListCard>} />
  )
}

/** «تنزيل Excel» of tariff lines (all sides; the empty columns of a side stay empty). */
export const TARIFF_X = [
  { path: 'sideLabel', label: 'النوع' }, { path: 'customer', label: 'العميل / الوجهة' }, { path: 'contractNo', label: 'العقد' }, { path: 'carrier', label: 'الناقل' },
  { path: 'station', label: 'موقع التحميل', fallback: 'أي موقع تحميل' }, { path: 'product', label: 'المنتج', fallback: 'أي منتج' }, { path: 'vehicleKind', label: 'نوع المركبة' },
  { path: 'rate', label: 'السعر (ر.س)', type: 'number' as const }, { path: 'basisLabel', label: 'وحدة السعر' }, { path: 'minCharge', label: 'حد أدنى للرحلة', type: 'number' as const },
  { path: 'from', label: 'من', type: 'date' as const }, { path: 'to', label: 'إلى', type: 'date' as const, fallback: 'مفتوح' }, { path: 'isActive', label: 'نشط', type: 'bool' as const }, { path: 'note', label: 'ملاحظة' },
]

export function TariffTable({ rows, loading, error, side, edit, empty }: { rows?: Tariff[]; loading?: boolean; error?: unknown; side: Side; edit: boolean; empty: string }) {
  const [ending, setEnding] = useState<Tariff | null>(null)
  const party: Column<Tariff> = side === 'Buy'
    ? { key: 'party', header: 'الناقل', sm: 'lead', render: t => <span className="sl-lane"><b>{t.carrier ?? '—'}</b>{t.customer && <span>للعميل: {t.customer}</span>}</span> }
    : side === 'Sell'
      ? { key: 'party', header: 'العميل / العقد', sm: 'lead', render: t => <span className="sl-lane"><b>{t.customer ?? '—'}</b>{t.contractNo && <span className="num">العقد {t.contractNo}</span>}</span> }
      : { key: 'party', header: 'الوجهة', sm: 'lead', render: t => <span className="sl-lane"><b>{t.customer ?? 'أي وجهة'}</b></span> }
  const cols: Column<Tariff>[] = [
    party,
    { key: 'lane', header: 'المسار', render: t => <span className="sl-lane"><b>{t.station ?? 'أي موقع تحميل'}</b><span>{[t.product ?? 'أي منتج', t.vehicleKind].filter(Boolean).join(' · ')}</span></span> },
    { key: 'rate', header: 'السعر', num: true, render: t => <span className="sl-rate"><b>{rateText(t.rate)}</b><small>ر.س {BASIS[t.basis]}{t.minCharge ? ` · حد أدنى ${rateText(t.minCharge)}` : ''}</small></span> },
    { key: 'v', header: 'السريان', render: t => <Validity from={t.from} to={t.to} active={t.isActive} /> },
    { key: 'n', header: 'ملاحظة', wrap: true, sm: 'hide', render: t => <span className="sub">{t.note ?? ''}</span> },
    ...(edit ? [{ key: 'x', header: <span className="sr">إجراء</span>, smLabel: 'إجراء', render: (t: Tariff) => (!t.to || t.to >= today()) && t.isActive
      ? <Button size="sm" variant="quiet" icon={CalendarX2} onClick={() => setEnding(t)}>إنهاء</Button> : <span className="sub"><History size={13} aria-hidden /> سجل</span> }] : []),
  ]
  return <>
    <DataTable columns={cols} rows={rows} rowKey={t => t.id} loading={loading} error={error} empty={empty} rowAttrs={t => ({ 'data-id': t.id })}
      rowClass={t => t.to && t.to < today() ? 'sl-old' : undefined} />
    {ending && <EndTariff t={ending} onClose={() => setEnding(null)} />}
  </>
}

function EndTariff({ t, onClose }: { t: Tariff; onClose: () => void }) {
  const act = useAction()
  const [to, setTo] = useState(today())
  return <Modal open onClose={onClose} title="إنهاء سريان سطر التعرفة" width={440}
    actions={<><Button variant="danger" icon={CalendarX2} loading={act.busy} onClick={() => act.run(async () => { await post(`/api/tariffs/${t.id}/end`, { to }); onClose() }, 'أُنهي سريان السطر.')}>إنهاء السريان</Button>
      <Button onClick={onClose}>إلغاء</Button></>}>
    <div className="adm-form">
      {act.banner}
      <p className="sl-note">{t.sideLabel} · {t.customer ?? t.carrier ?? 'عام'} · <span className="num">{rateText(t.rate)}</span> ر.س {BASIS[t.basis]} · من <span className="num">{t.from}</span>. يبقى السطر في السجل، والطلبات المسعّرة به تحتفظ بسعرها.</p>
      <Field label="آخر يوم سريان" required><input type="date" value={to} min={addDays(t.from, -1)} onChange={e => setTo(e.target.value)} /></Field>
    </div>
  </Modal>
}

/** New tariff line; the fields follow the side (sell: contract or customer, buy: carrier, allowance: optional destination). */
export function TariffForm({ side, contract, onDone }: { side: Side; contract?: Contract; onDone?: () => void }) {
  const act = useAction()
  const customers = useCustomers(), stations = useStations(), carriers = useCarriers(side === 'Buy'), contracts = useContracts(side === 'Sell' && !contract)
  const [basis, setBasis] = useState<'PerLiter' | 'PerTrip'>(side === 'Allowance' ? 'PerTrip' : 'PerLiter')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget, f = new FormData(form)
    const g = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const n = (k: string) => g(k) ? Number(g(k)) : undefined
    const body = { side, contractId: contract?.id ?? g('contractId'), customerId: g('customerId'), carrierId: g('carrierId'), stationId: g('stationId'), product: g('product'), vehicleKind: g('vehicleKind'),
      basis, rate: n('rate'), minCharge: n('minCharge'), from: g('from'), to: g('to'), note: g('note') }
    act.run(async () => { await post('/api/tariffs', body); form.reset(); onDone?.() }, 'أُضيف سطر التعرفة. إن وُجد سطر مفتوح لنفس المسار أُنهي سريانه قبل يوم من بداية الجديد.')
  }
  return (
    <form className="adm-form" onSubmit={submit} data-tariff-form={side}>
      {act.banner}
      {side === 'Sell' && !contract && <>
        <Field label="العقد" hint="أسعار العقد تسبق أسعار العميل العامة ما دام العقد نافذًا."><select name="contractId" defaultValue=""><option value="">— بدون عقد —</option>
          {contracts.data?.map(c => <option key={c.id} value={c.id}>{c.no} — {c.customerName}</option>)}</select></Field>
        <Field label="العميل" hint="مطلوب إن لم تختر عقدًا."><select name="customerId" defaultValue=""><option value="">— من العقد —</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
      </>}
      {side === 'Buy' && <>
        <Field label="الناقل" required><select name="carrierId" required defaultValue=""><option value="">اختر</option>{carriers.data?.map(c => <option key={c.id} value={c.id}>{c.name}{c.approved ? '' : ' (غير معتمد)'}</option>)}</select></Field>
        <Field label="العميل / الوجهة" hint="فارغ = لكل الوجهات."><select name="customerId" defaultValue=""><option value="">أي وجهة</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>
      </>}
      {side === 'Allowance' && <Field label="الوجهة" hint="فارغ = لكل الوجهات."><select name="customerId" defaultValue=""><option value="">أي وجهة</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></Field>}
      <Field label="موقع التحميل" hint="فارغ = أي موقع."><select name="stationId" defaultValue=""><option value="">أي موقع</option>{stations.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <div className="adm-grid two">
        <Field label="المنتج"><input name="product" maxLength={40} placeholder="أي منتج" list="sl-products" /></Field>
        <Field label="نوع المركبة"><input name="vehicleKind" maxLength={40} placeholder="أي مركبة" /></Field>
      </div>
      <datalist id="sl-products"><option value="ديزل" /><option value="بنزين 91" /><option value="بنزين 95" /><option value="مياه" /></datalist>
      <div className="fl"><span>أساس السعر</span><div className="seg" role="radiogroup" aria-label="أساس السعر">
        {(['PerLiter', 'PerTrip'] as const).map(b => <button key={b} type="button" role="radio" aria-checked={basis === b} className={basis === b ? 'on' : ''} onClick={() => setBasis(b)}>{BASIS[b]}</button>)}</div></div>
      <div className="adm-grid two">
        <Field label={`السعر (ر.س ${BASIS[basis]})`} required><input name="rate" type="number" step="0.0001" min={0.0001} max={1000000} required inputMode="decimal" /></Field>
        <Field label="حد أدنى للرحلة" hint="اختياري"><input name="minCharge" type="number" step="0.01" min={0} max={1000000} inputMode="decimal" /></Field>
        <Field label="يسري من" required><input name="from" type="date" required defaultValue={today()} /></Field>
        <Field label="حتى" hint="فارغ = مفتوح"><input name="to" type="date" /></Field>
      </div>
      <Field label="ملاحظة"><input name="note" maxLength={300} /></Field>
      <div><Button type="submit" variant="primary" icon={Plus} loading={act.busy}>إضافة السطر</Button></div>
    </form>
  )
}
