// Fixed assets (trucks, tankers, equipment, meters: cost, in-service date, monthly depreciation, maintenance, disposal), budgets per account and
// cost centre with alerts, overhead distribution to projects, and currencies with the month-end revaluation (docs/ACCOUNTING.md).
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Calculator, Coins, PieChart, Plus, Target, Truck } from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Button, Card, DataTable, Drawer, Field, Modal, PageHeader, StatStrip, StatTile, Tabs } from '../ds'
import { useVehicles } from '../ui'
import { AccountSelect, Amt, BankSelect, EntryLink, FileButton, NotSetUp, Period, StateBadge, money, monthStart, postJson, today, useAccounts, useAcct, useProjects, useRun, type R } from '../acct'

const num = (s: string) => Number(s || 0)
const lastMonth = () => { const d = new Date(monthStart()); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7) + '-01' }

/* ---------------- fixed assets ---------------- */

const CATS: [string, string][] = [['Truck', 'شاحنة'], ['Tanker', 'صهريج'], ['Equipment', 'معدات'], ['Meter', 'عداد'], ['Other', 'أخرى']]

export default function AcctAssets() {
  const st = useAcct()
  const run = useRun()
  const [params, setParams] = useSearchParams()
  const open = params.get('open')
  const [form, setForm] = useState(false)
  const [dep, setDep] = useState(false)
  const list = useQuery({ queryKey: ['acct', 'assets'], enabled: !!st.data?.initialized, queryFn: () => api<R>('/api/accounting/assets') })
  if (st.data && !st.data.initialized) return <><PageHeader title="الأصول الثابتة" icon={Truck} /><NotSetUp /></>
  const t = list.data?.totals ?? {}
  return <>
    <PageHeader title="الأصول الثابتة" icon={Truck} subtitle="الشاحنات والصهاريج والمعدات والعدادات: التكلفة وتاريخ التشغيل والإهلاك الشهري والصيانة والاستبعاد، كلها بقيود."
      actions={<>{st.can.edit && <Button variant="primary" icon={Plus} onClick={() => setForm(true)}>أصل</Button>}
        {st.can.post && <Button icon={Calculator} onClick={() => setDep(true)}>ترحيل الإهلاك</Button>}</>} />
    {run.banner}
    <StatStrip label="الإجمالي" min={150}>
      <StatTile label="التكلفة" value={<Amt v={t.cost} zero="0.00" />} /><StatTile label="مجمع الإهلاك" value={<Amt v={t.depreciated} zero="0.00" />} />
      <StatTile label="صافي القيمة الدفترية" value={<Amt v={t.netBook} zero="0.00" />} /><StatTile label="الإهلاك الشهري" value={<Amt v={t.monthly} zero="0.00" />} />
    </StatStrip>
    <Card flush>
      <DataTable rows={list.data?.rows as R[] | undefined} rowKey={x => x.id} loading={list.isLoading} empty="لا أصول مسجلة." onRowClick={x => setParams({ open: x.id })} rowAttrs={x => ({ 'data-asset': x.code })} columns={[
        { key: 'c', header: 'الأصل', sm: 'lead', render: x => <span className="sl-lane"><b>{x.code} · {x.name}</b><span>{x.categoryLabel}{x.plate ? ` · ${x.plate}` : ''}</span></span> },
        { key: 's', header: 'التشغيل', render: x => <span className="num">{x.inService}</span> },
        { key: 'k', header: 'التكلفة', num: true, render: x => <Amt v={x.cost} /> }, { key: 'd', header: 'مجمع الإهلاك', num: true, sm: 'hide', render: x => <Amt v={x.depreciated} /> },
        { key: 'n', header: 'صافي القيمة', num: true, render: x => <Amt v={x.netBook} strong /> }, { key: 'm', header: 'شهريًا', num: true, sm: 'hide', render: x => <Amt v={x.monthly} /> },
        { key: 'st', header: 'الحالة', render: x => <StateBadge status={x.status} label={x.statusLabel} /> },
      ]} />
    </Card>
    {form && <AssetForm onClose={() => setForm(false)} run={run} />}
    {dep && <DepreciationModal onClose={() => setDep(false)} run={run} />}
    {open && <AssetDrawer id={open} onClose={() => setParams({})} />}
  </>
}

function AssetForm({ onClose, run }: { onClose: () => void; run: ReturnType<typeof useRun> }) {
  const vehicles = useVehicles()
  const [v, setV] = useState({ code: '', name: '', category: 'Truck', vehicleId: '', cost: '', salvage: '0', lifeMonths: '60', inService: today(), depreciated: '0', depreciatedTo: '', notes: '', funding: 'none', bankAccountId: '', supplier: '' })
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value })
  return <Drawer open onClose={onClose} title="أصل ثابت" footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-asset" loading={run.busy}>حفظ</Button></>}>
    <form id="acct-asset" className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      run.run(async () => {
        await postJson('/api/accounting/assets', { code: v.code, name: v.name, category: v.category, vehicleId: v.vehicleId || null, cost: num(v.cost), salvage: num(v.salvage), lifeMonths: num(v.lifeMonths), inService: v.inService,
          depreciated: num(v.depreciated), depreciatedTo: v.depreciatedTo || null, notes: v.notes || null, funding: v.funding, bankAccountId: v.bankAccountId || null, supplier: v.supplier || null })
        onClose()
      }, 'سُجّل الأصل.')
    }}>
      {run.banner}
      <div className="acct-form-row">
        <Field label="الرمز" required><input value={v.code} onChange={set('code')} required maxLength={30} /></Field>
        <Field label="الفئة"><select aria-label="الفئة" value={v.category} onChange={set('category')}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      </div>
      <Field label="الاسم" required><input value={v.name} onChange={set('name')} required minLength={2} /></Field>
      {(v.category === 'Truck' || v.category === 'Tanker') && <Field label="الشاحنة"><select aria-label="الشاحنة" value={v.vehicleId} onChange={set('vehicleId')}><option value="">—</option>{(vehicles.data ?? []).map(x => <option key={x.id} value={x.id}>{x.plate}</option>)}</select></Field>}
      <div className="acct-form-row">
        <Field label="التكلفة" required><input type="number" step="0.01" min="0.01" value={v.cost} onChange={set('cost')} required /></Field>
        <Field label="قيمة الخردة"><input type="number" step="0.01" min="0" value={v.salvage} onChange={set('salvage')} /></Field>
        <Field label="العمر (شهر)"><input type="number" min="1" max="600" value={v.lifeMonths} onChange={set('lifeMonths')} /></Field>
      </div>
      <div className="acct-form-row">
        <Field label="تاريخ التشغيل" required><input type="date" value={v.inService} onChange={set('inService')} required /></Field>
        <Field label="إهلاك سابق" hint="لأصل قائم قبل بدء النظام."><input type="number" step="0.01" min="0" value={v.depreciated} onChange={set('depreciated')} /></Field>
        <Field label="حتى"><input type="date" value={v.depreciatedTo} onChange={set('depreciatedTo')} /></Field>
      </div>
      <Field label="قيد الشراء"><select aria-label="قيد الشراء" value={v.funding} onChange={set('funding')}>
        <option value="none">بدون — ضمن الأرصدة الافتتاحية</option><option value="bank">مدفوع من بنك / صندوق</option><option value="supplier">آجل على مورد</option></select></Field>
      {v.funding === 'bank' && <Field label="البنك" required><BankSelect value={v.bankAccountId} onChange={x => setV({ ...v, bankAccountId: x })} /></Field>}
      {v.funding === 'supplier' && <Field label="المورد" required><input value={v.supplier} onChange={set('supplier')} required /></Field>}
      <Field label="ملاحظات"><textarea rows={2} value={v.notes} onChange={set('notes')} /></Field>
    </form>
  </Drawer>
}

function DepreciationModal({ onClose, run }: { onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [month, setMonth] = useState(lastMonth().slice(0, 7))
  const q = useQuery({ queryKey: ['acct', 'dep', month], queryFn: () => api<R>(`/api/accounting/assets/depreciation?month=${month}-01`) })
  return <Modal open onClose={onClose} width={620} title="ترحيل إهلاك الشهر" actions={<><Button onClick={onClose}>إلغاء</Button>
    <Button variant="primary" disabled={!q.data?.total} onClick={() => { run.run(() => postJson('/api/accounting/assets/depreciation', { month: `${month}-01` }), 'رُحّل الإهلاك.'); onClose() }}>ترحيل {money(q.data?.total)}</Button></>}>
    <Field label="الشهر"><input type="month" value={month} onChange={e => setMonth(e.target.value)} /></Field>
    <DataTable rows={q.data?.rows as R[] | undefined} rowKey={r => r.id} loading={q.isLoading} empty="لا إهلاك مستحق." columns={[
      { key: 'c', header: 'الأصل', sm: 'lead', render: r => `${r.code} · ${r.name}` }, { key: 'm', header: 'أشهر', num: true, render: r => r.months },
      { key: 'a', header: 'الإهلاك', num: true, render: r => <Amt v={r.charge} /> }, { key: 'n', header: 'الصافي بعده', num: true, render: r => <Amt v={r.netBookAfter} /> }]} />
  </Modal>
}

function AssetDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const st = useAcct()
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'asset', id], queryFn: () => api<R>(`/api/accounting/assets/${id}`) })
  const [mode, setMode] = useState<'' | 'maintenance' | 'dispose'>('')
  const [f, setF] = useState({ date: today(), amount: '', note: '', bank: '', supplier: '' })
  const x = q.data?.asset
  return <Drawer open onClose={onClose} title={x ? `${x.code} · ${x.name}` : 'الأصل'} width={720}>
    {run.banner}
    {x && <dl className="acct-facts">
      <div><dt>الفئة</dt><dd>{x.categoryLabel}{x.plate ? ` · ${x.plate}` : ''}</dd></div><div><dt>التشغيل</dt><dd className="num">{x.inService} ({x.ageMonths} شهر)</dd></div>
      <div><dt>التكلفة</dt><dd><Amt v={x.cost} /></dd></div><div><dt>الخردة</dt><dd><Amt v={x.salvage} /></dd></div><div><dt>العمر</dt><dd>{x.lifeMonths} شهر</dd></div>
      <div><dt>مجمع الإهلاك</dt><dd><Amt v={x.depreciated} /></dd></div><div><dt>صافي القيمة</dt><dd><Amt v={x.netBook} strong /></dd></div><div><dt>الحالة</dt><dd><StateBadge status={x.status} label={x.statusLabel} /></dd></div>
    </dl>}
    {x?.status === 'Active' && <div className="row" style={{ gap: 6, margin: '8px 0' }}>
      {st.can.edit && <Button size="sm" onClick={() => setMode('maintenance')}>تسجيل صيانة</Button>}
      {st.can.post && <Button size="sm" variant="danger" onClick={() => setMode('dispose')}>استبعاد / بيع</Button>}
    </div>}
    {mode && <form className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      const body = mode === 'maintenance' ? { date: f.date, amount: num(f.amount), note: f.note, bankAccountId: f.bank || null, supplier: f.supplier || null } : { date: f.date, proceeds: num(f.amount), bankAccountId: f.bank || null, note: f.note || null }
      run.run(async () => { await postJson(`/api/accounting/assets/${id}/${mode}`, body); setMode('') }, mode === 'maintenance' ? 'سُجلت الصيانة.' : 'استُبعد الأصل.')
    }}>
      <div className="acct-form-row">
        <Field label="التاريخ"><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
        <Field label={mode === 'maintenance' ? 'التكلفة' : 'قيمة البيع'}><input type="number" step="0.01" min={mode === 'maintenance' ? '0.01' : '0'} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} required /></Field>
      </div>
      <Field label="البنك / الصندوق"><BankSelect value={f.bank} onChange={b => setF({ ...f, bank: b })} /></Field>
      {mode === 'maintenance' && !f.bank && <Field label="المورد (آجل)"><input value={f.supplier} onChange={e => setF({ ...f, supplier: e.target.value })} /></Field>}
      <Field label="البيان" required={mode === 'maintenance'}><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} minLength={mode === 'maintenance' ? 3 : 0} required={mode === 'maintenance'} /></Field>
      <div className="row" style={{ gap: 6 }}><Button type="submit" variant="primary" loading={run.busy}>ترحيل</Button><Button onClick={() => setMode('')}>إلغاء</Button></div>
    </form>}
    <h3>السجل</h3>
    <DataTable rows={q.data?.events as R[] | undefined} rowKey={e => e.id} empty="لا أحداث." columns={[
      { key: 'd', header: 'التاريخ', render: e => <span className="num">{e.date}</span> }, { key: 'k', header: 'الحدث', sm: 'lead', render: e => e.kindLabel },
      { key: 'a', header: 'المبلغ', num: true, render: e => <Amt v={e.amount} /> }, { key: 'n', header: 'البيان', render: e => e.note ?? '—' },
      { key: 'e', header: 'القيد', render: e => <EntryLink id={e.entryId} no={e.entryNo} /> }]} />
  </Drawer>
}

/* ---------------- budgets ---------------- */

export function AcctBudgets() {
  const run = useRun()
  const st = useAcct()
  const [params, setParams] = useSearchParams()
  const open = params.get('open')
  const [form, setForm] = useState(false)
  const list = useQuery({ queryKey: ['acct', 'budgets'], enabled: !!st.data?.initialized, queryFn: () => api<R[]>('/api/accounting/budgets') })
  if (st.data && !st.data.initialized) return <><PageHeader title="الموازنات" icon={Target} /><NotSetUp /></>
  return <>
    <PageHeader title="الموازنات" icon={Target} subtitle="موازنة سنوية لكل حساب إيراد أو مصروف، لكل مشروع أو شاحنة، مع الفعلي من الأستاذ وتنبيه عند بلوغ نسبة الحد."
      actions={st.can.edit && <Button variant="primary" icon={Plus} onClick={() => setForm(true)}>موازنة</Button>} />
    {run.banner}
    {!open && <Card flush>
      <DataTable rows={list.data} rowKey={b => b.id} loading={list.isLoading} empty="لا موازنات." onRowClick={b => setParams({ open: b.id })} columns={[
        { key: 'n', header: 'الموازنة', sm: 'lead', render: b => <b>{b.name}</b> }, { key: 'y', header: 'السنة', render: b => b.year },
        { key: 'l', header: 'البنود', num: true, render: b => b.lines }, { key: 't', header: 'الإجمالي', num: true, render: b => <Amt v={b.total} /> },
        { key: 'a', header: 'التنبيه عند', render: b => `${Math.round(b.alertPct * 100)}%` }]} />
    </Card>}
    {open && <BudgetReport id={open} onBack={() => setParams({})} />}
    {form && <BudgetForm onClose={() => setForm(false)} run={run} />}
  </>
}

function BudgetReport({ id, onBack }: { id: string; onBack: () => void }) {
  const [to, setTo] = useState(today())
  const url = `/api/accounting/budgets/${id}/report?to=${to}`
  const q = useQuery({ queryKey: ['acct', 'budget', url], queryFn: () => api<R>(url) })
  const d = q.data
  return <>
    <div className="row" style={{ gap: 8, margin: '8px 0', flexWrap: 'wrap' }}>
      <Button size="sm" variant="quiet" onClick={onBack}>كل الموازنات</Button>
      <label className="sub">حتى <input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      <FileButton href={`${url}&format=xlsx`} file="الموازنة مقابل الفعلي.xlsx" />
    </div>
    {d && d.alerts > 0 && <Alert tone="warn">{(d.rows as R[]).filter(r => r.alert).map((a, i) => <div key={i} data-budget-alert={a.alert}>{a.code} · {a.account} {a.project ?? a.plate ?? ''}: {a.alert === 'over' ? 'تجاوز الموازنة' : 'بلغ حد التنبيه'} ({a.use}%)</div>)}</Alert>}
    {d && <StatStrip min={150}><StatTile label="الموازنة حتى التاريخ" value={<Amt v={d.totals?.budget} zero="0.00" />} /><StatTile label="الفعلي" value={<Amt v={d.totals?.actual} zero="0.00" />} />
      <StatTile label="الانحراف" value={<Amt v={(d.totals?.budget ?? 0) - (d.totals?.actual ?? 0)} zero="0.00" />} /></StatStrip>}
    <Card flush title={d?.budget?.name ?? 'الموازنة'} sub={d ? `${d.monthsIn} شهر` : undefined}>
      <DataTable rows={d?.rows as R[] | undefined} rowKey={r => `${r.code}${r.project ?? ''}${r.plate ?? ''}`} loading={q.isLoading} rowClass={r => r.alert ? 'flag' : undefined} columns={[
        { key: 'a', header: 'الحساب', sm: 'lead', render: r => <span className="sl-lane"><b>{r.code} · {r.account}</b><span>{[r.project, r.plate].filter(Boolean).join(' · ') || 'الشركة'}</span></span> },
        { key: 'y', header: 'السنوية', num: true, sm: 'hide', render: r => <Amt v={r.annual} /> }, { key: 'b', header: 'حتى التاريخ', num: true, render: r => <Amt v={r.budget} /> },
        { key: 'f', header: 'الفعلي', num: true, render: r => <Amt v={r.actual} /> }, { key: 'v', header: 'الانحراف', num: true, render: r => <Amt v={r.variance} /> },
        { key: 'u', header: 'الاستهلاك', render: r => r.use == null ? '—' : <Badge tone={r.alert === 'over' ? 'crit' : r.alert ? 'warn' : 'neutral'}>{r.use}%</Badge> }]} />
    </Card>
  </>
}

interface BLine { accountId: string; contractId: string; vehicleId: string; annual: string }
function BudgetForm({ onClose, run }: { onClose: () => void; run: ReturnType<typeof useRun> }) {
  const projects = useProjects()
  const vehicles = useVehicles()
  const years = useQuery({ queryKey: ['acct', 'periods'], queryFn: () => api<R[]>('/api/accounting/periods') })
  const [name, setName] = useState('')
  const [yearId, setYearId] = useState('')
  const [alert, setAlert] = useState('90')
  const [lines, setLines] = useState<BLine[]>([{ accountId: '', contractId: '', vehicleId: '', annual: '' }])
  const upd = (i: number, k: keyof BLine, v: string) => setLines(lines.map((l, j) => j === i ? { ...l, [k]: v } : l))
  return <Drawer open onClose={onClose} title="موازنة جديدة" width={760} footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-budget" loading={run.busy}>حفظ</Button></>}>
    <form id="acct-budget" className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      run.run(async () => {
        await postJson('/api/accounting/budgets', { name, yearId: yearId || years.data?.[0]?.id, alertPct: num(alert) / 100, notes: null,
          lines: lines.filter(l => l.accountId && num(l.annual) > 0).map(l => ({ accountId: l.accountId, contractId: l.contractId || null, vehicleId: l.vehicleId || null, annual: num(l.annual) })) })
        onClose()
      }, 'حُفظت الموازنة.')
    }}>
      {run.banner}
      <div className="acct-form-row">
        <Field label="الاسم" required><input value={name} onChange={e => setName(e.target.value)} required minLength={2} /></Field>
        <Field label="السنة المالية"><select aria-label="السنة" value={yearId} onChange={e => setYearId(e.target.value)}>{(years.data ?? []).map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</select></Field>
        <Field label="تنبيه عند %"><input type="number" min="10" max="200" value={alert} onChange={e => setAlert(e.target.value)} /></Field>
      </div>
      <div className="acct-lines">
        {lines.map((l, i) => <div key={i} className="acct-line">
          <AccountSelect value={l.accountId} onChange={v => upd(i, 'accountId', v)} filter={a => a.type === 'Revenue' || a.type === 'Expense'} />
          <select aria-label="المشروع" value={l.contractId} onChange={e => upd(i, 'contractId', e.target.value)}><option value="">كل المشاريع</option>{(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.no} · {p.title}</option>)}</select>
          <select aria-label="الشاحنة" value={l.vehicleId} onChange={e => upd(i, 'vehicleId', e.target.value)}><option value="">كل الشاحنات</option>{(vehicles.data ?? []).map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select>
          <input aria-label="المبلغ السنوي" placeholder="المبلغ السنوي" type="number" step="0.01" min="0" value={l.annual} onChange={e => upd(i, 'annual', e.target.value)} />
        </div>)}
      </div>
      <Button size="sm" variant="quiet" icon={Plus} onClick={() => setLines([...lines, { accountId: '', contractId: '', vehicleId: '', annual: '' }])}>بند</Button>
      <p className="sub">يوزَّع المبلغ السنوي على 12 شهرًا بالتساوي.</p>
    </form>
  </Drawer>
}

/* ---------------- overhead distribution ---------------- */

export function AcctOverhead() {
  const st = useAcct()
  const run = useRun()
  const projects = useProjects()
  const accounts = useAccounts()
  const [range, setRange] = useState({ from: lastMonth(), to: (() => { const d = new Date(monthStart()); d.setDate(0); return d.toISOString().slice(0, 10) })() })
  const [basis, setBasis] = useState('revenue')
  const [accs, setAccs] = useState<string[]>([])
  const [add, setAdd] = useState('')
  const [manual, setManual] = useState<Record<string, string>>({})
  const [prev, setPrev] = useState<R | null>(null)
  const [err, setErr] = useState('')
  if (st.data && !st.data.initialized) return <><PageHeader title="توزيع المصروفات العامة" icon={PieChart} /><NotSetUp /></>
  const body = () => ({ from: range.from, to: range.to, accountIds: accs.length ? accs : null, basis, contractIds: null,
    manual: basis === 'manual' ? Object.entries(manual).filter(([, v]) => num(v) > 0).map(([contractId, v]) => ({ contractId, pct: num(v) })) : null })
  return <>
    <PageHeader title="توزيع المصروفات العامة" icon={PieChart} subtitle="تحميل المصروفات الإدارية غير المباشرة على مراكز تكلفة المشاريع بنسبة الإيراد أو عدد الرحلات أو نسب يدوية، بقيد واحد." />
    {run.banner}
    {err && <Alert tone="crit">{err}</Alert>}
    <Card>
      <div className="acct-form-col">
        <Period from={range.from} to={range.to} onChange={r => { setRange(r); setPrev(null) }} />
        <Field label="أساس التوزيع"><Tabs variant="seg" label="الأساس" value={basis} onChange={b => { setBasis(b); setPrev(null) }} items={[{ key: 'revenue', label: 'الإيراد' }, { key: 'trips', label: 'عدد الرحلات' }, { key: 'manual', label: 'نسب يدوية' }]} /></Field>
        <Field label="حسابات المصروفات" hint="فارغ: كل حسابات المصروفات العمومية والإدارية.">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <AccountSelect value={add} onChange={setAdd} filter={a => a.type === 'Expense'} />
            <Button size="sm" disabled={!add} onClick={() => { if (!accs.includes(add)) setAccs([...accs, add]); setAdd('') }}>إضافة</Button>
            {accs.map(a => <Badge key={a} tone="info">{accounts.data?.find(x => x.id === a)?.name ?? a} <button className="linkbtn" onClick={() => setAccs(accs.filter(x => x !== a))}>×</button></Badge>)}
          </div>
        </Field>
        {basis === 'manual' && <div className="acct-lines">{(projects.data ?? []).map(p => <label key={p.id} className="acct-line">
          <span>{p.no} · {p.title}</span><input type="number" step="0.01" min="0" max="100" placeholder="%" aria-label={`نسبة ${p.no}`} value={manual[p.id] ?? ''} onChange={e => setManual({ ...manual, [p.id]: e.target.value })} /></label>)}</div>}
        <div className="row" style={{ gap: 6 }}>
          <Button onClick={async () => { setErr(''); try { setPrev(await postJson<R>('/api/accounting/overhead/preview', body())) } catch (x) { setErr((x as Error).message) } }}>معاينة</Button>
          {st.can.post && <Button variant="primary" disabled={!prev} loading={run.busy} onClick={() => run.run(async () => { await postJson('/api/accounting/overhead/post', body()); setPrev(null) }, 'رُحّل قيد التوزيع.')}>ترحيل</Button>}
        </div>
      </div>
    </Card>
    {prev && <Card flush title={`الوعاء ${money(prev.pool)}`} sub={`${prev.from} → ${prev.to}`}>
      <DataTable rows={prev.shares as R[]} rowKey={s => `${s.account}${s.contractId}`} empty="لا مشاريع لها أساس في الفترة." columns={[
        { key: 'p', header: 'المشروع', sm: 'lead', render: s => s.project }, { key: 'a', header: 'الحساب', render: s => s.account },
        { key: 'r', header: 'النسبة', num: true, render: s => `${s.pct}%` }, { key: 'm', header: 'المبلغ', num: true, render: s => <Amt v={s.amount} strong /> }]} />
    </Card>}
  </>
}

/* ---------------- currencies ---------------- */

export function AcctCurrencies() {
  const st = useAcct()
  const run = useRun()
  const list = useQuery({ queryKey: ['acct', 'currencies'], enabled: !!st.data?.initialized, queryFn: () => api<R>('/api/accounting/currencies') })
  const [f, setF] = useState({ code: 'USD', name: 'دولار أمريكي', rate: '3.75', from: today() })
  const [date, setDate] = useState(today())
  const reval = useQuery({ queryKey: ['acct', 'reval', date], enabled: !!st.data?.initialized, queryFn: () => api<R>(`/api/accounting/currencies/revaluation?date=${date}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="العملات" icon={Coins} /><NotSetUp /></>
  return <>
    <PageHeader title="العملات وإعادة التقييم" icon={Coins} subtitle="العملة الأساسية ريال سعودي. أسعار الصرف بتاريخ سريانها، وإعادة تقييم الأرصدة بالعملات الأجنبية في نهاية الفترة بقيد فروقات العملة." />
    {run.banner}
    <Card flush title="الأسعار الحالية" actions={st.can.close && <form className="row" style={{ gap: 4, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); run.run(() => postJson('/api/accounting/currencies', { ...f, rate: num(f.rate) }), 'حُفظ السعر.') }}>
      <input aria-label="الرمز" style={{ width: 60 }} value={f.code} maxLength={3} onChange={e => setF({ ...f, code: e.target.value.toUpperCase() })} />
      <input aria-label="الاسم" style={{ width: 120 }} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
      <input aria-label="السعر" style={{ width: 90 }} type="number" step="0.000001" value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} />
      <input aria-label="من تاريخ" type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} />
      <Button size="sm" type="submit" icon={Plus}>سعر</Button></form>}>
      <DataTable rows={list.data?.current as R[] | undefined} rowKey={r => r.code} loading={list.isLoading} empty="لا عملات أجنبية." columns={[
        { key: 'c', header: 'العملة', sm: 'lead', render: r => `${r.code} · ${r.name}` }, { key: 'r', header: 'السعر بالريال', num: true, render: r => r.rate }, { key: 'f', header: 'من', render: r => <span className="num">{r.from}</span> }]} />
    </Card>
    <Card flush title="إعادة التقييم" actions={<span className="row" style={{ gap: 6 }}><input type="date" aria-label="تاريخ التقييم" value={date} onChange={e => setDate(e.target.value)} />
      {st.can.post && <Button size="sm" variant="primary" disabled={!(reval.data?.rows as R[] | undefined)?.length} onClick={() => run.run(() => postJson('/api/accounting/currencies/revaluation', { date }), 'رُحّل قيد إعادة التقييم.')}>ترحيل</Button>}</span>}>
      <DataTable rows={reval.data?.rows as R[] | undefined} rowKey={r => `${r.account}${r.currency}`} loading={reval.isLoading} empty="لا أرصدة بعملات أجنبية." columns={[
        { key: 'a', header: 'الحساب', sm: 'lead', render: r => r.account }, { key: 'c', header: 'العملة', render: r => r.currency },
        { key: 'f', header: 'الرصيد بالعملة', num: true, render: r => r.fcBalance }, { key: 'r', header: 'السعر', num: true, render: r => r.rate },
        { key: 'b', header: 'بالدفاتر', num: true, render: r => <Amt v={r.bookSar} /> }, { key: 'v', header: 'بعد التقييم', num: true, render: r => <Amt v={r.revalued} /> },
        { key: 'd', header: 'الفرق', num: true, render: r => <Amt v={r.difference} strong /> }]} />
    </Card>
  </>
}
