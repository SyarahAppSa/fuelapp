// «الموظفون» list, «ملف الموظف» record, «الهيكل التنظيمي», «وثائق الموظفين», «التدريب والتقييم» (docs/HR.md).
// Salary amounts appear only for accounts with Payroll: View (the server leaves them out otherwise).
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Award, BadgeCheck, Building2, CalendarDays, FileBadge, FileText, IdCard, Paperclip, Pencil, Plus, Printer, Star, Truck, UserPlus, Users, Wallet } from 'lucide-react'
import { api, download, post, upload, type Me } from '../api'
import { useAction } from '../ui'
import { Button, Card, CellText, DataTable, DetailLayout, AsidePanel, FactList, Field, Input, ListCard, Modal, PageHeader, SearchInput, Select, StatusTabs, Tabs, Textarea, Toolbar,
  ExportButton, xcols, filterText, type Column, StatStrip, StatTile, EmptyState, Alert } from '../ds'
import { DAY_TONE, DOC_TONE, EMP_STATUS, LEAVE_STATUS, Money, Num, StateBadge, formData, hm, hrCan, ksaToday, num, sar, useHrMeta, type Tone } from './common'

interface EmpRow {
  id: string; empNo: string; name: string; isSaudi: boolean; nationality?: string; idNumber?: string; idExpiry?: string; phone?: string; jobTitle?: string; branch?: string
  hireDate: string; status: string; statusLabel: string; departmentId?: string; department?: string; position?: string; driverId?: string; userId?: string; isDriver: boolean
  serviceYears: number; docsExpired: number; docsSoon: number; salary?: { basic: number; housing: number; transport: number; total: number } | null
}

export function Employees({ me }: { me?: Me }) {
  const c = hrCan(me)
  const nav = useNavigate()
  const act = useAction()
  const [st, setSt] = useState('Active')
  const [dep, setDep] = useState('')
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const list = useQuery({ queryKey: ['hr-employees'], queryFn: () => api<{ rows: EmpRow[] }>('/api/hr/employees') })
  const meta = useHrMeta()
  const rows = list.data?.rows ?? []
  const match = (e: EmpRow, s = st) => (!s || (s === 'drivers' ? e.isDriver && e.status !== 'Terminated' : s === 'docs' ? e.docsExpired + e.docsSoon > 0 : e.status === s)) && (!dep || e.departmentId === dep)
  const ql = q.trim().toLowerCase()
  const shown = rows.filter(e => match(e) && (!ql || [e.name, e.empNo, e.idNumber, e.jobTitle, e.phone].some(v => v?.toLowerCase().includes(ql))))
  const cnt = (s: string) => rows.filter(e => match(e, s)).length
  const cols: Column<EmpRow>[] = [
    { key: 'n', header: 'الموظف', sm: 'lead', render: e => <CellText main={<Link to={`/hr/employees/${e.id}`} onClick={ev => ev.stopPropagation()}>{e.name}</Link>} sub={<span className="num">{e.empNo}{e.isDriver ? ' · سائق' : ''}</span>} />,
      x: [{ path: 'empNo', label: 'الرقم الوظيفي' }, { path: 'name', label: 'الاسم' }] },
    { key: 'j', header: 'الوظيفة / الإدارة', render: e => <CellText main={e.jobTitle ?? e.position ?? '—'} sub={e.department} />, x: [{ path: 'jobTitle', label: 'الوظيفة' }, { path: 'department', label: 'الإدارة' }, { path: 'branch', label: 'الفرع' }] },
    { key: 'na', header: 'الجنسية / الهوية', sm: 'hide', render: e => <CellText main={e.isSaudi ? 'سعودي' : e.nationality || '—'} sub={<span className="num">{e.idNumber}</span>} />,
      x: [{ path: 'nationality', label: 'الجنسية' }, { path: 'idNumber', label: 'رقم الهوية / الإقامة' }, { path: 'idExpiry', label: 'انتهاء الهوية', type: 'date' }] },
    { key: 'h', header: 'المباشرة', sm: 'hide', render: e => <CellText main={<span className="num">{e.hireDate}</span>} sub={`${num(e.serviceYears)} سنة`} />, x: [{ path: 'hireDate', label: 'تاريخ المباشرة', type: 'date' }, { path: 'serviceYears', label: 'سنوات الخدمة', type: 'number' }] },
    ...(c.pay ? [{ key: 's', header: 'الراتب الشهري', num: true, render: (e: EmpRow) => e.salary ? <Money v={e.salary.total} /> : <span className="sub">لا هيكل</span>,
      x: [{ path: 'salary.basic', label: 'الأساسي', type: 'money' as const, sum: true }, { path: 'salary.total', label: 'الراتب الشهري', type: 'money' as const, sum: true }] }] : []),
    { key: 'd', header: 'الوثائق', render: e => e.docsExpired ? <StateBadge tone="crit">{e.docsExpired} منتهية</StateBadge> : e.docsSoon ? <StateBadge tone="warn">{e.docsSoon} قريبة</StateBadge> : <span className="sub">سليمة</span>,
      x: [{ path: 'docsExpired', label: 'وثائق منتهية', type: 'int' }, { path: 'docsSoon', label: 'وثائق قريبة الانتهاء', type: 'int' }] },
    { key: 'st', header: 'الحالة', render: e => <StateBadge tone={EMP_STATUS[e.status]?.[1] ?? 'neutral'} status={e.status}>{e.statusLabel}</StateBadge>, x: { path: 'statusLabel', label: 'الحالة' } },
  ]
  const fromDrivers = () => act.run(async () => { const r = await post<{ created: number }>('/api/hr/employees/from-drivers', {}); if (!r.created) throw new Error('كل السائقين لهم ملفات موظفين.') }, 'أُنشئت ملفات الموظفين للسائقين.')
  return <>
    <PageHeader title="الموظفون" icon={Users} subtitle="ملفات الموظفين والسائقين: البيانات الشخصية والوظيفية والوثائق والإجازات والحضور والرواتب."
      actions={<>{c.edit && <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)} data-act="add-employee">موظف جديد</Button>}
        {c.edit && <Button variant="quiet" icon={Truck} loading={act.busy} onClick={fromDrivers}>ملفات للسائقين</Button>}
        <Button variant="quiet" icon={Building2} to="/hr/org">الهيكل التنظيمي</Button></>} />
    {act.banner}
    <StatStrip label="ملخص الموظفين">
      <StatTile label="على رأس العمل" value={cnt('Active')} icon={Users} active={st === 'Active'} onClick={() => setSt('Active')} />
      <StatTile label="السائقون" value={cnt('drivers')} icon={Truck} active={st === 'drivers'} onClick={() => setSt('drivers')} />
      <StatTile label="وثائق تحتاج متابعة" value={cnt('docs')} icon={IdCard} tone={cnt('docs') ? 'warn' : ''} active={st === 'docs'} onClick={() => setSt('docs')} />
      {c.pay && <StatTile label="إجمالي الرواتب الشهرية" value={sar(rows.filter(e => e.status === 'Active').reduce((s, e) => s + (e.salary?.total ?? 0), 0))} unit="ر.س" icon={Wallet} />}
    </StatStrip>
    <ListCard tabs={<StatusTabs label="حالة الموظف" value={st} onChange={setSt} items={[{ key: 'Active', label: 'على رأس العمل', count: cnt('Active') }, { key: 'drivers', label: 'السائقون', count: cnt('drivers') },
      { key: 'docs', label: 'وثائق تحتاج متابعة', count: cnt('docs'), tone: 'warn' }, { key: 'Suspended', label: 'موقوف', count: cnt('Suspended') }, { key: 'Terminated', label: 'انتهت خدمتهم', count: cnt('Terminated') }, { key: '', label: 'الكل', count: rows.length }]} />}
      toolbar={<Toolbar end={<><ExportButton title="الموظفون" path="/api/hr/employees" rows="rows" columns={xcols(cols)} only={shown.map(e => e.id)} filters={filterText([['الإدارة', meta.data?.departments.find(d => d.id === dep)?.name], ['بحث', q]])} />
        <span className="sub"><b className="num">{shown.length}</b> موظف</span></>}>
        <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الاسم أو الرقم أو الهوية" aria-label="بحث في الموظفين" maxLength={60} />
        <Select value={dep} onChange={e => setDep(e.target.value)} aria-label="الإدارة"><option value="">كل الإدارات</option>{meta.data?.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
      </Toolbar>}>
      <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={e => e.id} loading={list.isLoading} error={list.error} rowAttrs={e => ({ 'data-id': e.id, 'data-emp': e.empNo })}
        onRowClick={e => nav(`/hr/employees/${e.id}`)} rowClass={e => e.docsExpired ? 'flag' : e.docsSoon ? 'warnrow' : undefined} empty={rows.length ? 'لا موظفين مطابقين.' : 'لا موظفين بعد. أضف موظفًا أو أنشئ ملفات للسائقين.'} />
    </ListCard>
    {adding && <EmployeeForm onClose={() => setAdding(false)} onSaved={id => nav(`/hr/employees/${id}`)} />}
  </>
}

// ───────────── employee form ─────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- API views read loosely
type Emp = Record<string, any>   // the employee as GET /api/hr/employees/{id} returns it
function EmployeeForm({ emp, onClose, onSaved }: { emp?: Emp; onClose: () => void; onSaved?: (id: string) => void }) {
  const meta = useHrMeta()
  const act = useAction()
  const [saudi, setSaudi] = useState<boolean>(emp?.isSaudi ?? true)
  const [ct, setCt] = useState<string>(emp?.contractType ?? 'Indefinite')
  const m = meta.data
  const v = (k: string) => emp?.[k] ?? undefined
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const b: Emp = { ...(emp ?? {}), ...formData(ev.currentTarget), isSaudi: saudi, contractType: ct }
    if (saudi) b.nationality = b.nationality || 'سعودي'
    act.run(async () => {
      const r = emp ? await api<{ id: string }>(`/api/hr/employees/${emp.id}`, { method: 'PUT', body: JSON.stringify(b) }) : await post<{ id: string }>('/api/hr/employees', b)
      onSaved?.(r.id ?? emp?.id); onClose()
    }, emp ? 'حُفظ ملف الموظف.' : 'أُضيف الموظف.')
  }
  return <Modal open onClose={onClose} width={820} title={emp ? `تعديل بيانات ${emp.name}` : 'موظف جديد'} actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button>
    <Button variant="primary" type="submit" form="hr-emp-form" loading={act.busy} data-act="save-employee">حفظ</Button></>}>
    {act.banner}
    <form id="hr-emp-form" className="hr-form" onSubmit={submit}>
      <fieldset><legend>البيانات الشخصية</legend>
        <Field label="الاسم" required><Input name="name" defaultValue={v('name')} required minLength={2} maxLength={120} /></Field>
        <Field label="الاسم بالإنجليزية"><Input name="nameEn" defaultValue={v('nameEn')} maxLength={120} dir="ltr" /></Field>
        <Field label="الرقم الوظيفي" hint="يُعطى تلقائيًا إن تُرك فارغًا"><Input name="empNo" defaultValue={v('empNo')} maxLength={20} dir="ltr" /></Field>
        <Field label="سعودي"><label className="hr-check"><input type="checkbox" checked={saudi} onChange={e => setSaudi(e.target.checked)} /> مواطن سعودي</label></Field>
        {!saudi && <Field label="الجنسية"><Input name="nationality" defaultValue={v('nationality')} maxLength={60} /></Field>}
        <Field label="الجنس"><select name="gender" defaultValue={v('gender') ?? ''}><option value="">—</option><option value="M">ذكر</option><option value="F">أنثى</option></select></Field>
        <Field label="تاريخ الميلاد"><Input type="date" name="birthDate" defaultValue={v('birthDate')} /></Field>
        <Field label="الحالة الاجتماعية"><Input name="maritalStatus" defaultValue={v('maritalStatus')} maxLength={30} /></Field>
        <Field label={saudi ? 'رقم الهوية الوطنية' : 'رقم الإقامة'}><Input name="idNumber" defaultValue={v('idNumber')} maxLength={20} dir="ltr" inputMode="numeric" /></Field>
        <Field label="انتهاء الهوية / الإقامة"><Input type="date" name="idExpiry" defaultValue={v('idExpiry')} /></Field>
        <Field label="رقم الجواز"><Input name="passportNo" defaultValue={v('passportNo')} maxLength={20} dir="ltr" /></Field>
        <Field label="انتهاء الجواز"><Input type="date" name="passportExpiry" defaultValue={v('passportExpiry')} /></Field>
        <Field label="الجوال"><Input name="phone" defaultValue={v('phone')} maxLength={20} dir="ltr" inputMode="tel" /></Field>
        <Field label="البريد الإلكتروني"><Input type="email" name="email" defaultValue={v('email')} maxLength={120} dir="ltr" /></Field>
        <Field label="العنوان"><Input name="address" defaultValue={v('address')} maxLength={300} /></Field>
      </fieldset>
      <fieldset><legend>البيانات الوظيفية</legend>
        <Field label="الإدارة"><select name="departmentId" defaultValue={v('departmentId') ?? ''}><option value="">—</option>{m?.departments.filter(d => d.isActive).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="الوظيفة"><select name="positionId" defaultValue={v('positionId') ?? ''}><option value="">—</option>{m?.positions.filter(p => p.isActive).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
        <Field label="المسمى الوظيفي"><Input name="jobTitle" defaultValue={v('jobTitle')} maxLength={100} /></Field>
        <Field label="الفرع"><Input name="branch" defaultValue={v('branch')} maxLength={80} /></Field>
        <Field label="المدير المباشر"><select name="managerId" defaultValue={v('managerId') ?? ''}><option value="">—</option>{m?.employees.filter(e => e.id !== emp?.id && e.status !== 'Terminated').map(e => <option key={e.id} value={e.id}>{e.empNo} — {e.name}</option>)}</select></Field>
        <Field label="تاريخ المباشرة" required><Input type="date" name="hireDate" defaultValue={v('hireDate') ?? ksaToday()} required /></Field>
        <Field label="نوع العقد"><select value={ct} onChange={e => setCt(e.target.value)} aria-label="نوع العقد"><option value="Indefinite">غير محدد المدة</option><option value="Fixed">محدد المدة</option></select></Field>
        {ct === 'Fixed' && <Field label="نهاية العقد"><Input type="date" name="contractEnd" defaultValue={v('contractEnd')} /></Field>}
        <Field label="فترة التجربة (يوم)"><Input type="number" name="probationDays" defaultValue={v('probationDays') ?? 90} min={0} max={180} /></Field>
        <Field label="الدوام"><select name="shiftId" defaultValue={v('shiftId') ?? ''}><option value="">الدوام الافتراضي</option>{m?.shifts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="المشروع / العقد"><select name="projectId" defaultValue={v('projectId') ?? ''}><option value="">—</option>{m?.projects.map(p => <option key={p.id} value={p.id}>{p.no} — {p.title}</option>)}</select></Field>
        <Field label="الكفيل / المنشأة"><Input name="sponsor" defaultValue={v('sponsor')} maxLength={120} /></Field>
        {emp && <Field label="الحالة"><select name="status" defaultValue={v('status')}><option value="Active">على رأس العمل</option><option value="Suspended">موقوف</option></select></Field>}
      </fieldset>
      <fieldset><legend>الربط والبنك</legend>
        <Field label="سائق الأسطول" hint="الإجازات والرحلات وردود السائق تُربط به"><select name="driverId" defaultValue={v('driverId') ?? ''}><option value="">—</option>{m?.drivers.filter(d => !d.linked || d.id === emp?.driverId).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="حساب المستخدم" hint="لـ«خدماتي»"><select name="userId" defaultValue={v('userId') ?? ''}><option value="">—</option>{m?.users.filter(u => !u.linked || u.id === emp?.userId).map(u => <option key={u.id} value={u.id}>{u.displayName} ({u.username})</option>)}</select></Field>
        <Field label="موظف العهد"><select name="custodyEmployeeId" defaultValue={v('custodyEmployeeId') ?? ''}><option value="">—</option>{m?.custodyEmployees.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="البنك"><Input name="bankName" defaultValue={v('bankName')} maxLength={80} /></Field>
        <Field label="الآيبان"><Input name="iban" defaultValue={v('iban')} maxLength={34} dir="ltr" placeholder="SA…" /></Field>
        <Field label="رقم التأمينات"><Input name="gosiNo" defaultValue={v('gosiNo')} maxLength={20} dir="ltr" /></Field>
        <Field label="رصيد إجازات افتتاحي (يوم)"><Input type="number" name="leaveOpening" defaultValue={v('leaveOpening') ?? 0} step="0.5" min={-60} max={200} /></Field>
        <Field label="تاريخ الرصيد الافتتاحي"><Input type="date" name="leaveOpeningDate" defaultValue={v('leaveOpeningDate')} /></Field>
        <Field label="المؤهل"><Input name="qualification" defaultValue={v('qualification')} maxLength={200} /></Field>
        <Field label="سنوات الخبرة السابقة"><Input type="number" name="experienceYears" defaultValue={v('experienceYears')} min={0} max={60} step="0.5" /></Field>
        <Field label="ملاحظات"><Textarea name="note" defaultValue={v('note')} rows={2} maxLength={1000} /></Field>
      </fieldset>
    </form>
  </Modal>
}

// ───────────── employee file ─────────────

export function EmployeeFile({ me }: { me?: Me }) {
  const { id } = useParams()
  const c = hrCan(me)
  const act = useAction()
  const [tab, setTab] = useState('info')
  const [edit, setEdit] = useState(false)
  const [doc, setDoc] = useState<Emp | null | 'new'>(null)
  const [sal, setSal] = useState(false)
  const f = useQuery({ queryKey: ['hr-employee', id], queryFn: () => api<Emp>(`/api/hr/employees/${id}`) })
  const d = f.data, e = d?.employee
  if (f.error) return <Alert tone="crit" role="alert">{(f.error as Error).message}</Alert>
  if (!e) return <div className="hr-loading">جارٍ التحميل…</div>
  const letter = (kind: 'salary' | 'experience') => act.run(() => download(`/api/hr/employees/${e.id}/letters/${kind}`), kind === 'salary' ? 'نُزّلت شهادة الراتب.' : 'نُزّلت شهادة الخبرة.')
  const tabs = [
    { key: 'info', label: 'البيانات' }, { key: 'docs', label: 'الوثائق', count: d.documents?.length },
    { key: 'leaves', label: 'الإجازات', count: d.leaves?.length }, { key: 'att', label: 'الحضور', count: d.attendance?.length },
    ...(c.pay ? [{ key: 'pay', label: 'الراتب والقسائم' }] : []),
    { key: 'dev', label: 'التدريب والتقييم', count: (d.training?.length ?? 0) + (d.evaluations?.length ?? 0) },
  ]
  return <div className="hr-file">
    <PageHeader title={e.name} icon={IdCard} crumbs={[{ label: 'الموظفون', to: '/hr/employees' }, { label: e.empNo }]}
      chips={<><StateBadge tone={EMP_STATUS[e.status]?.[1] ?? 'neutral'} status={e.status}>{d.statusLabel}</StateBadge>{d.inProbation && <StateBadge tone="info">فترة تجربة حتى {d.probationEnds}</StateBadge>}{e.driverId && <StateBadge tone="info">سائق</StateBadge>}</>}
      subtitle={`${e.jobTitle ?? e.position ?? '—'} · ${e.department ?? 'بدون إدارة'} · منذ ${e.hireDate} (${num(d.serviceYears, 2)} سنة)`}
      actions={<>{c.edit && <Button variant="primary" icon={Pencil} onClick={() => setEdit(true)} data-act="edit-employee">تعديل</Button>}
        <Button variant="quiet" icon={FileBadge} onClick={() => letter('experience')} loading={act.busy}>شهادة خبرة</Button>
        {c.pay && e.status !== 'Terminated' && <Button variant="quiet" icon={FileText} onClick={() => letter('salary')}>شهادة راتب</Button>}
        {c.prepare && e.status !== 'Terminated' && <Button variant="quiet" icon={Award} to={`/hr/eos?employee=${e.id}`}>نهاية الخدمة</Button>}
        <Button variant="quiet" icon={Printer} onClick={() => print()}>طباعة</Button></>} />
    {act.banner}
    <div className="adm-pagetabs"><Tabs label="أقسام ملف الموظف" value={tab} onChange={setTab} items={tabs} /></div>
    {tab === 'info' && <DetailLayout main={<>
      <Card title="البيانات الشخصية"><FactList items={[
        { k: 'الرقم الوظيفي', v: <span className="num">{e.empNo}</span> }, { k: 'الاسم بالإنجليزية', v: e.nameEn || '—' }, { k: 'الجنسية', v: e.isSaudi ? 'سعودي' : e.nationality || '—' },
        { k: e.isSaudi ? 'الهوية الوطنية' : 'الإقامة', v: <span className="num">{e.idNumber ?? '—'}{e.idExpiry ? ` · تنتهي ${e.idExpiry}` : ''}</span> },
        { k: 'الجواز', v: <span className="num">{e.passportNo ?? '—'}{e.passportExpiry ? ` · ينتهي ${e.passportExpiry}` : ''}</span> },
        { k: 'الجنس', v: e.gender === 'F' ? 'أنثى' : e.gender === 'M' ? 'ذكر' : '—' }, { k: 'تاريخ الميلاد', v: e.birthDate ?? '—' }, { k: 'الحالة الاجتماعية', v: e.maritalStatus ?? '—' },
        { k: 'الجوال', v: <span className="num" dir="ltr">{e.phone ?? '—'}</span> }, { k: 'البريد', v: e.email ?? '—' }, { k: 'العنوان', v: e.address ?? '—' },
      ]} /></Card>
      <Card title="البيانات الوظيفية"><FactList items={[
        { k: 'الإدارة', v: e.department ?? '—' }, { k: 'الوظيفة', v: e.position ?? '—' }, { k: 'المسمى', v: e.jobTitle ?? '—' }, { k: 'الفرع', v: e.branch ?? '—' },
        { k: 'المدير المباشر', v: e.managerId ? <Link to={`/hr/employees/${e.managerId}`}>{e.manager}</Link> : '—' }, { k: 'الدوام', v: e.shift ?? 'الافتراضي' },
        { k: 'العقد', v: e.contractType === 'Fixed' ? `محدد المدة حتى ${e.contractEnd ?? '—'}` : 'غير محدد المدة' }, { k: 'المشروع', v: e.project ?? '—' },
        { k: 'الكفيل / المنشأة', v: e.sponsor ?? '—' }, { k: 'المؤهل', v: e.qualification ?? '—' }, e.lastDay && { k: 'آخر يوم عمل', v: e.lastDay },
      ]} /></Card>
      {e.note && <Card title="ملاحظات"><p className="hr-note">{e.note}</p></Card>}
    </>} aside={<>
      <AsidePanel title="الإجازة السنوية">{(() => { const a = d.balances?.find((b: Emp) => b.code === 'annual'); return a ? <FactList items={[
        { k: 'الرصيد', v: <b className="num">{num(a.balance)} يوم</b> }, { k: 'المكتسب', v: <span className="num">{num(a.accrued)}</span> }, { k: 'المأخوذ', v: <span className="num">{num(a.taken)}</span> },
        { k: 'بانتظار الموافقة', v: <span className="num">{num(a.pending)}</span> }, { k: 'الاستحقاق السنوي', v: `${a.entitlement} يومًا` }]} /> : '—' })()}</AsidePanel>
      <AsidePanel title="الربط">
        <FactList items={[{ k: 'سائق الأسطول', v: d.driver ? <Link to={`/drivers/${d.driver.id}`}>{d.driver.name}</Link> : '—' }, { k: 'حساب المستخدم', v: d.user ? `${d.user.displayName} (${d.user.username})` : '—' },
          { k: 'البنك', v: e.bankName ?? '—' }, { k: 'الآيبان', v: <span className="num" dir="ltr">{e.iban ?? '—'}</span> }, { k: 'رقم التأمينات', v: e.gosiNo ?? '—' }]} />
      </AsidePanel>
      {d.fleetDocuments?.length > 0 && <AsidePanel title="وثائق السائق في الأسطول"><FactList items={d.fleetDocuments.map((x: Emp) => ({ key: x.id, k: x.type, v: <StateBadge tone={DOC_TONE[x.status] ?? 'neutral'}>{x.expiry ?? '—'}</StateBadge> }))} /></AsidePanel>}
    </>} />}
    {tab === 'docs' && <Card flush title="وثائق الموظف" icon={IdCard} actions={c.edit && <Button size="sm" icon={Plus} onClick={() => setDoc('new')} data-act="add-doc">إضافة وثيقة</Button>}>
      <DataTable rows={d.documents} rowKey={(x: Emp) => x.id} empty="لا وثائق." columns={[
        { key: 'k', header: 'الوثيقة', sm: 'lead', render: (x: Emp) => <CellText main={x.kindLabel} sub={x.title} /> },
        { key: 'n', header: 'الرقم', render: (x: Emp) => <span className="num">{x.number ?? '—'}</span> },
        { key: 'e', header: 'الانتهاء', render: (x: Emp) => <span className="num">{x.expiry ?? '—'}</span> },
        { key: 's', header: 'الحالة', render: (x: Emp) => <StateBadge tone={DOC_TONE[x.status] ?? 'neutral'} status={x.status}>{x.statusLabel}</StateBadge> },
        { key: 'f', header: 'الملفات', render: (x: Emp) => <span className="hr-files">{x.files.map((fl: Emp) => <button key={fl.id} type="button" className="linkish" onClick={() => act.run(() => download(`/api/hr/documents/${x.id}/files/${fl.id}`, fl.fileName), 'نُزّل الملف.')}><Paperclip size={14} aria-hidden /> {fl.fileName}</button>)}</span> },
        { key: 'a', header: <span className="sr">إجراءات</span>, smLabel: 'إجراءات', render: (x: Emp) => c.edit && <span className="sl-actions">
          <Button size="sm" variant="quiet" icon={Pencil} onClick={() => setDoc(x)}>تعديل</Button>
          <label className="btn sm quiet"><Paperclip size={15} aria-hidden /> إرفاق<input type="file" hidden accept=".pdf,.jpg,.jpeg,.png" onChange={ev => { const file = ev.target.files?.[0]; if (!file) return; const fd = new FormData(); fd.append('file', file); act.run(() => upload(`/api/hr/documents/${x.id}/files`, fd), 'أُرفق الملف.') }} /></label>
        </span> },
      ]} />
    </Card>}
    {tab === 'leaves' && <>
      <Card flush title="الأرصدة" icon={CalendarDays}><DataTable rows={d.balances} rowKey={(b: Emp) => b.code} columns={[
        { key: 'n', header: 'النوع', sm: 'lead', render: (b: Emp) => <CellText main={b.name} sub={b.note} /> },
        { key: 'a', header: 'المكتسب / الاستحقاق', num: true, render: (b: Emp) => <span className="num">{b.code === 'annual' ? num(b.accrued + b.opening + b.adjusted) : b.entitlement ?? '—'}</span> },
        { key: 't', header: 'المأخوذ', num: true, render: (b: Emp) => <span className="num">{num(b.taken)}</span> },
        { key: 'p', header: 'معلّق', num: true, render: (b: Emp) => <span className="num">{num(b.pending)}</span> },
        { key: 'b', header: 'الرصيد', num: true, render: (b: Emp) => <b className="num">{b.balance == null ? '—' : num(b.balance)}</b> },
      ]} /></Card>
      <Card flush title="طلبات الإجازة" actions={<Button size="sm" variant="quiet" to={`/hr/leaves?employee=${e.id}`}>كل الإجازات</Button>}><DataTable rows={d.leaves} rowKey={(r: Emp) => r.id} empty="لا إجازات." columns={[
        { key: 'n', header: 'الطلب', sm: 'lead', render: (r: Emp) => <CellText main={r.type} sub={<span className="num">{r.no}</span>} /> },
        { key: 'f', header: 'الفترة', render: (r: Emp) => <span className="num">{r.from} → {r.to}</span> }, { key: 'd', header: 'الأيام', num: true, render: (r: Emp) => num(r.days) },
        { key: 's', header: 'الحالة', render: (r: Emp) => <StateBadge tone={LEAVE_STATUS[r.status] ?? 'neutral'} status={r.status}>{r.statusLabel}</StateBadge> },
      ]} /></Card>
    </>}
    {tab === 'att' && <Card flush title="الحضور (آخر 60 يومًا)"><DataTable rows={d.attendance} rowKey={(x: Emp) => x.id} empty="لا سجلات حضور." columns={[
      { key: 'd', header: 'اليوم', sm: 'lead', render: (x: Emp) => <span className="num">{x.day}</span> },
      { key: 's', header: 'الحالة', render: (x: Emp) => <StateBadge tone={DAY_TONE[String(x.status).toLowerCase()] ?? 'neutral'}>{({ Present: 'حاضر', Late: 'متأخر', Absent: 'غائب', Leave: 'إجازة', Off: 'راحة' } as Record<string, string>)[x.status] ?? x.status}</StateBadge> },
      { key: 'w', header: 'ساعات العمل', num: true, render: (x: Emp) => hm(x.workedMinutes) }, { key: 'l', header: 'التأخير', num: true, render: (x: Emp) => x.lateMinutes ? `${x.lateMinutes} د` : '—' },
      { key: 'o', header: 'الإضافي', num: true, render: (x: Emp) => x.overtimeMinutes ? <span>{hm(x.overtimeMinutes)}{x.overtimeApproved ? ' ✓' : ''}</span> : '—' }, { key: 'src', header: 'المصدر', sm: 'hide', render: (x: Emp) => SOURCE[x.source] ?? x.source },
    ]} /></Card>}
    {tab === 'pay' && c.pay && <>
      <Card title="هيكل الراتب الحالي" icon={Wallet} actions={c.prepare && <Button size="sm" icon={Plus} onClick={() => setSal(true)} data-act="add-salary">هيكل جديد</Button>}>
        {d.salary ? <FactList items={[{ k: 'ساري من', v: d.salary.effectiveFrom }, { k: 'الأساسي', v: <Money v={d.salary.basic} /> }, { k: 'السكن', v: <Money v={d.salary.housing} /> }, { k: 'النقل', v: <Money v={d.salary.transport} /> },
          ...d.salary.allowances.map((a: Emp, i: number) => ({ key: `a${i}`, k: a.name, v: <Money v={a.amount} /> })), ...d.salary.deductions.map((a: Emp, i: number) => ({ key: `d${i}`, k: `خصم ثابت: ${a.name}`, v: <Money v={-a.amount} /> })),
          { k: 'الإجمالي الشهري', v: <Money v={d.salary.total} strong /> }, { k: 'طريقة الدفع', v: d.salary.payMethod === 'cash' ? 'نقدًا' : 'تحويل بنكي' }]} />
          : <EmptyState title="لا يوجد هيكل راتب" text="أضف هيكل الراتب حتى يدخل الموظف في المسير." />}
      </Card>
      {d.salaryHistory?.length > 1 && <Card flush title="سجل الرواتب"><DataTable rows={d.salaryHistory} rowKey={(s: Emp) => s.id} columns={[
        { key: 'f', header: 'ساري من', render: (s: Emp) => <span className="num">{s.effectiveFrom}</span> }, { key: 'b', header: 'الأساسي', num: true, render: (s: Emp) => <Money v={s.basic} /> },
        { key: 't', header: 'الإجمالي', num: true, render: (s: Emp) => <Money v={s.total} /> }, { key: 'n', header: 'ملاحظة', render: (s: Emp) => s.note ?? '' }]} /></Card>}
      <Card flush title="قسائم الرواتب"><DataTable rows={d.payslips} rowKey={(p: Emp) => p.id} empty="لا قسائم بعد." columns={[
        { key: 'r', header: 'المسير', sm: 'lead', render: (p: Emp) => <Link to={`/hr/payroll/${p.runId}`} className="num">{p.no}</Link> },
        { key: 'g', header: 'الإجمالي', num: true, render: (p: Emp) => <Money v={p.gross} /> }, { key: 'd', header: 'الخصومات', num: true, render: (p: Emp) => <Money v={p.totalDeductions} /> },
        { key: 'n', header: 'الصافي', num: true, render: (p: Emp) => <Money v={p.net} strong /> },
        { key: 'x', header: <span className="sr">قسيمة</span>, smLabel: 'قسيمة', render: (p: Emp) => <Button size="sm" variant="quiet" icon={FileText} onClick={() => act.run(() => download(`/api/payroll/runs/${p.runId}/payslips/${e.id}/pdf`), 'نُزّلت القسيمة.')}>PDF</Button> },
      ]} /></Card>
      {d.loans?.length > 0 && <Card flush title="السلف والقروض"><DataTable rows={d.loans} rowKey={(l: Emp) => l.id} columns={[
        { key: 'n', header: 'الرقم', render: (l: Emp) => <span className="num">{l.no}</span> }, { key: 'a', header: 'المبلغ', num: true, render: (l: Emp) => <Money v={l.amount} /> },
        { key: 'r', header: 'المتبقي', num: true, render: (l: Emp) => <Money v={l.remaining} strong /> }, { key: 's', header: 'الحالة', render: (l: Emp) => l.status }]} /></Card>}
    </>}
    {tab === 'dev' && <>
      <Card flush title="الدورات التدريبية" icon={Award} actions={<Button size="sm" variant="quiet" to="/hr/training">كل التدريب</Button>}><DataTable rows={d.training} rowKey={(t: Emp) => t.id} empty="لا دورات." columns={[
        { key: 't', header: 'الدورة', sm: 'lead', render: (t: Emp) => <CellText main={t.title} sub={t.provider} /> }, { key: 'f', header: 'التاريخ', render: (t: Emp) => <span className="num">{t.from}</span> },
        { key: 'h', header: 'الساعات', num: true, render: (t: Emp) => t.hours ?? '—' }, { key: 'e', header: 'صلاحية الشهادة', render: (t: Emp) => <span className="num">{t.expiry ?? '—'}</span> }]} /></Card>
      <Card flush title="تقييمات الأداء" icon={Star}><DataTable rows={d.evaluations} rowKey={(x: Emp) => x.id} empty="لا تقييمات." columns={[
        { key: 'p', header: 'الفترة', sm: 'lead', render: (x: Emp) => x.period }, { key: 'o', header: 'النتيجة', num: true, render: (x: Emp) => <b className="num">{num(x.overall, 2)} / 5</b> },
        { key: 'r', header: 'المقيّم', render: (x: Emp) => x.reviewer ?? '—' }, { key: 'c', header: 'ملاحظات', render: (x: Emp) => x.comment ?? '' }]} /></Card>
    </>}
    {edit && <EmployeeForm emp={e} onClose={() => setEdit(false)} />}
    {doc && <DocForm employeeId={e.id} doc={doc === 'new' ? undefined : doc} onClose={() => setDoc(null)} />}
    {sal && <SalaryForm employeeId={e.id} current={d.salary} onClose={() => setSal(false)} />}
  </div>
}

const SOURCE: Record<string, string> = { manual: 'يدوي', device: 'جهاز البصمة', trip: 'من الرحلات', app: 'من التطبيق', absence: 'غياب محتسب' }
export const DOC_KINDS: [string, string][] = [['iqama', 'الإقامة'], ['nationalId', 'الهوية الوطنية'], ['passport', 'جواز السفر'], ['contract', 'عقد العمل'], ['workPermit', 'رخصة العمل'], ['medical', 'التأمين الطبي'], ['license', 'رخصة القيادة'], ['certificate', 'شهادة / مؤهل'], ['other', 'أخرى']]

function DocForm({ employeeId, doc, onClose }: { employeeId: string; doc?: Emp; onClose: () => void }) {
  const act = useAction()
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const b = { employeeId, ...formData(ev.currentTarget) }
    act.run(async () => { await (doc ? api(`/api/hr/documents/${doc.id}`, { method: 'PUT', body: JSON.stringify(b) }) : post('/api/hr/documents', b)); onClose() }, 'حُفظت الوثيقة.')
  }
  return <Modal open onClose={onClose} title={doc ? 'تعديل وثيقة' : 'إضافة وثيقة'} actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-doc" loading={act.busy}>حفظ</Button></>}>
    {act.banner}
    <form id="hr-doc" className="hr-form one" onSubmit={submit}>
      <Field label="النوع" required><select name="kind" defaultValue={doc?.kind ?? 'iqama'} required>{DOC_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="العنوان"><Input name="title" defaultValue={doc?.title} maxLength={100} /></Field>
      <Field label="الرقم"><Input name="number" defaultValue={doc?.number} maxLength={40} dir="ltr" /></Field>
      <Field label="تاريخ الإصدار"><Input type="date" name="issueDate" defaultValue={doc?.issueDate} /></Field>
      <Field label="تاريخ الانتهاء" hint="تصل التنبيهات قبل الانتهاء بالمدد المضبوطة في الوثائق"><Input type="date" name="expiry" defaultValue={doc?.expiry} /></Field>
      <Field label="ملاحظة"><Input name="note" defaultValue={doc?.note} maxLength={500} /></Field>
    </form>
  </Modal>
}

function SalaryForm({ employeeId, current, onClose }: { employeeId: string; current?: Emp; onClose: () => void }) {
  const act = useAction()
  const [items, setItems] = useState<{ name: string; amount: number }[]>(current?.allowances ?? [])
  const [deds, setDeds] = useState<{ name: string; amount: number }[]>(current?.deductions ?? [])
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const b = { ...formData(ev.currentTarget), allowances: items.filter(x => x.name && x.amount > 0), deductions: deds.filter(x => x.name && x.amount > 0) }
    act.run(async () => { await post(`/api/hr/employees/${employeeId}/salary`, b); onClose() }, 'حُفظ هيكل الراتب.')
  }
  const Rows = ({ list, set, label }: { list: { name: string; amount: number }[]; set: (l: { name: string; amount: number }[]) => void; label: string }) => <div className="hr-items">
    <div className="hr-items-h">{label} <Button size="sm" variant="quiet" icon={Plus} onClick={() => set([...list, { name: '', amount: 0 }])}>إضافة</Button></div>
    {list.map((x, i) => <div key={i} className="hr-item"><Input aria-label={`${label}: البند`} value={x.name} maxLength={60} onChange={e => set(list.map((y, j) => j === i ? { ...y, name: e.target.value } : y))} placeholder="البند" />
      <Num aria-label={`${label}: المبلغ`} value={x.amount} onChange={e => set(list.map((y, j) => j === i ? { ...y, amount: Number(e.target.value) } : y))} />
      <Button size="sm" variant="quiet" onClick={() => set(list.filter((_, j) => j !== i))} aria-label="حذف البند">×</Button></div>)}
  </div>
  return <Modal open onClose={onClose} width={620} title="هيكل راتب جديد" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-sal" loading={act.busy} data-act="save-salary">حفظ</Button></>}>
    {act.banner}
    <form id="hr-sal" className="hr-form" onSubmit={submit}>
      <Field label="ساري من" required><Input type="date" name="effectiveFrom" defaultValue={ksaToday().slice(0, 8) + '01'} required /></Field>
      <Field label="الأساسي" required><Num name="basic" defaultValue={current?.basic ?? ''} required /></Field>
      <Field label="بدل السكن"><Num name="housing" defaultValue={current?.housing ?? 0} /></Field>
      <Field label="بدل النقل"><Num name="transport" defaultValue={current?.transport ?? 0} /></Field>
      <Field label="طريقة الدفع"><select name="payMethod" defaultValue={current?.payMethod ?? 'bank'}><option value="bank">تحويل بنكي</option><option value="cash">نقدًا</option></select></Field>
      <Field label="ملاحظة (سبب التغيير)"><Input name="note" maxLength={300} /></Field>
      <Rows list={items} set={setItems} label="بدلات ثابتة أخرى" />
      <Rows list={deds} set={setDeds} label="خصومات ثابتة" />
    </form>
  </Modal>
}

// ───────────── organisation ─────────────

export function Org({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const q = useQuery({ queryKey: ['hr-org'], queryFn: () => api<{ departments: Emp[]; positions: Emp[] }>('/api/hr/departments') })
  const meta = useHrMeta()
  const [dep, setDep] = useState<Emp | null | 'new'>(null)
  const [pos, setPos] = useState<Emp | null | 'new'>(null)
  const deps = q.data?.departments ?? []
  const tree = (parent: string | null, level: number): Emp[] => deps.filter(d => (d.parentId ?? null) === parent).flatMap(d => [{ ...d, level }, ...tree(d.id, level + 1)])
  const ordered = [...tree(null, 0), ...deps.filter(d => d.parentId && !deps.some(p => p.id === d.parentId)).map(d => ({ ...d, level: 0 }))]
  function save(kind: 'departments' | 'positions', id: string | undefined, ev: FormEvent<HTMLFormElement>, close: () => void) {
    ev.preventDefault()
    const b = { isActive: true, ...formData(ev.currentTarget) }
    act.run(async () => { await (id ? api(`/api/hr/${kind}/${id}`, { method: 'PUT', body: JSON.stringify(b) }) : post(`/api/hr/${kind}`, b)); close() }, 'حُفظ.')
  }
  return <>
    <PageHeader title="الهيكل التنظيمي" icon={Building2} crumbs={[{ label: 'الموظفون', to: '/hr/employees' }]} subtitle="الإدارات والأقسام (شجرة) ومراكز التكلفة، والوظائف ودرجاتها."
      actions={c.edit && <><Button variant="primary" icon={Plus} onClick={() => setDep('new')}>إدارة جديدة</Button><Button variant="quiet" icon={Plus} onClick={() => setPos('new')}>وظيفة جديدة</Button></>} />
    {act.banner}
    <div className="hr-grid2">
      <Card flush title="الإدارات" icon={Building2}><DataTable rows={q.data ? ordered : undefined} loading={q.isLoading} rowKey={(d: Emp) => d.id} empty="لا إدارات." onRowClick={c.edit ? (d: Emp) => setDep(d) : undefined} columns={[
        { key: 'n', header: 'الإدارة', sm: 'lead', render: (d: Emp) => <span style={{ paddingInlineStart: d.level * 18 }} className={d.isActive ? '' : 't-muted'}>{d.level > 0 ? '└ ' : ''}{d.name}{d.code ? <span className="sub num"> · {d.code}</span> : null}</span> },
        { key: 'm', header: 'المدير', render: (d: Emp) => d.manager ?? '—' }, { key: 'c', header: 'مركز التكلفة', render: (d: Emp) => <span className="num">{d.costCenter ?? '—'}</span> },
        { key: 'e', header: 'الموظفون', num: true, render: (d: Emp) => d.employees }]} /></Card>
      <Card flush title="الوظائف" icon={BadgeCheck}><DataTable rows={q.data?.positions} loading={q.isLoading} rowKey={(p: Emp) => p.id} empty="لا وظائف." onRowClick={c.edit ? (p: Emp) => setPos(p) : undefined} columns={[
        { key: 't', header: 'الوظيفة', sm: 'lead', render: (p: Emp) => <span className={p.isActive ? '' : 't-muted'}>{p.title}</span> }, { key: 'd', header: 'الإدارة', render: (p: Emp) => p.department ?? '—' },
        { key: 'g', header: 'الدرجة', render: (p: Emp) => p.grade ?? '—' }, { key: 'e', header: 'الموظفون', num: true, render: (p: Emp) => p.employees ?? '—' }]} /></Card>
    </div>
    {dep && <Modal open onClose={() => setDep(null)} title={dep === 'new' ? 'إدارة جديدة' : `تعديل ${dep.name}`} actions={<><Button variant="quiet" onClick={() => setDep(null)}>إلغاء</Button><Button variant="primary" type="submit" form="hr-dep" loading={act.busy}>حفظ</Button></>}>
      <form id="hr-dep" className="hr-form one" onSubmit={ev => save('departments', dep === 'new' ? undefined : dep.id, ev, () => setDep(null))}>
        <Field label="الاسم" required><Input name="name" defaultValue={dep === 'new' ? '' : dep.name} required minLength={2} maxLength={100} /></Field>
        <Field label="الرمز"><Input name="code" defaultValue={dep === 'new' ? '' : dep.code} maxLength={20} dir="ltr" /></Field>
        <Field label="تتبع إدارة"><select name="parentId" defaultValue={dep === 'new' ? '' : dep.parentId ?? ''}><option value="">— (أعلى الهيكل)</option>{deps.filter(d => dep === 'new' || d.id !== dep.id).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="المدير"><select name="managerEmployeeId" defaultValue={dep === 'new' ? '' : dep.managerEmployeeId ?? ''}><option value="">—</option>{meta.data?.employees.filter(e => e.status !== 'Terminated').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="مركز التكلفة"><Input name="costCenter" defaultValue={dep === 'new' ? '' : dep.costCenter} maxLength={40} dir="ltr" /></Field>
        {dep !== 'new' && <Field label="فعّالة"><label className="hr-check"><input type="checkbox" name="isActive" defaultChecked={dep.isActive} /> فعّالة</label></Field>}
      </form>
    </Modal>}
    {pos && <Modal open onClose={() => setPos(null)} title={pos === 'new' ? 'وظيفة جديدة' : `تعديل ${pos.title}`} actions={<><Button variant="quiet" onClick={() => setPos(null)}>إلغاء</Button><Button variant="primary" type="submit" form="hr-pos" loading={act.busy}>حفظ</Button></>}>
      <form id="hr-pos" className="hr-form one" onSubmit={ev => save('positions', pos === 'new' ? undefined : pos.id, ev, () => setPos(null))}>
        <Field label="المسمى" required><Input name="title" defaultValue={pos === 'new' ? '' : pos.title} required minLength={2} maxLength={100} /></Field>
        <Field label="الإدارة"><select name="departmentId" defaultValue={pos === 'new' ? '' : pos.departmentId ?? ''}><option value="">—</option>{deps.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="الدرجة"><Input name="grade" defaultValue={pos === 'new' ? '' : pos.grade} maxLength={20} /></Field>
        {pos !== 'new' && <Field label="فعّالة"><label className="hr-check"><input type="checkbox" name="isActive" defaultChecked={pos.isActive} /> فعّالة</label></Field>}
      </form>
    </Modal>}
  </>
}

// ───────────── documents ─────────────

export function HrDocuments() {
  const [st, setSt] = useState('attention')
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['hr-docs'], queryFn: () => api<{ rows: Emp[] }>('/api/hr/documents') })
  const rows = list.data?.rows ?? []
  const match = (r: Emp, s = st) => !s || (s === 'attention' ? r.status === 'expired' || r.status === 'soon' : r.status === s)
  const ql = q.trim().toLowerCase()
  const shown = rows.filter(r => match(r) && (!ql || [r.employee, r.empNo, r.number, r.kindLabel].some((v: string) => v?.toLowerCase().includes(ql))))
  const cnt = (s: string) => rows.filter(r => match(r, s)).length
  const cols: Column<Emp>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: r => <CellText main={<Link to={`/hr/employees/${r.employeeId}`}>{r.employee}</Link>} sub={<span className="num">{r.empNo}</span>} />, x: [{ path: 'empNo', label: 'الرقم الوظيفي' }, { path: 'employee', label: 'الموظف' }] },
    { key: 'k', header: 'الوثيقة', render: r => <CellText main={r.kindLabel} sub={r.title} />, x: [{ path: 'kindLabel', label: 'الوثيقة' }, { path: 'title', label: 'العنوان' }] },
    { key: 'n', header: 'الرقم', sm: 'hide', render: r => <span className="num">{r.number ?? '—'}</span>, x: { path: 'number', label: 'الرقم' } },
    { key: 'x', header: 'الانتهاء', render: r => <CellText main={<span className="num">{r.expiry ?? '—'}</span>} sub={r.daysLeft == null ? '' : r.daysLeft < 0 ? `منذ ${-r.daysLeft} يوم` : `بعد ${r.daysLeft} يوم`} />,
      x: [{ path: 'expiry', label: 'الانتهاء', type: 'date' }, { path: 'daysLeft', label: 'الأيام المتبقية', type: 'int' }] },
    { key: 's', header: 'الحالة', render: r => <StateBadge tone={DOC_TONE[r.status] ?? 'neutral'} status={r.status}>{r.statusLabel}</StateBadge>, x: { path: 'statusLabel', label: 'الحالة' } },
  ]
  return <>
    <PageHeader title="وثائق الموظفين" icon={IdCard} subtitle="الإقامات والهويات والجوازات والعقود والتأمين الطبي ورخص العمل وتواريخ انتهائها. تصل التنبيهات لمسؤولي الموارد البشرية قبل الانتهاء." />
    <ListCard tabs={<StatusTabs label="حالة الوثيقة" value={st} onChange={setSt} items={[{ key: 'attention', label: 'تحتاج متابعة', count: cnt('attention'), tone: 'warn' }, { key: 'expired', label: 'منتهية', count: cnt('expired'), tone: 'crit' },
      { key: 'soon', label: 'قريبة الانتهاء', count: cnt('soon') }, { key: 'valid', label: 'سارية', count: cnt('valid') }, { key: '', label: 'الكل', count: rows.length }]} />}
      toolbar={<Toolbar end={<ExportButton title="وثائق الموظفين" path="/api/hr/documents" rows="rows" columns={xcols(cols)} where={st && st !== 'attention' ? { eq: { status: [st] } } : st === 'attention' ? { eq: { status: ['expired', 'soon'] } } : undefined} />}>
        <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الموظف أو رقم الوثيقة" aria-label="بحث في الوثائق" maxLength={60} /></Toolbar>}>
      <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={(r: Emp) => `${r.id ?? r.employeeId}-${r.kind}`} loading={list.isLoading} error={list.error}
        rowClass={r => r.status === 'expired' ? 'flag' : r.status === 'soon' ? 'warnrow' : undefined} empty="لا وثائق مطابقة." />
    </ListCard>
  </>
}

// ───────────── training and evaluations ─────────────

export function Training({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const [tab, setTab] = useState('training')
  const [adding, setAdding] = useState<'' | 'training' | 'eval'>('')
  const tr = useQuery({ queryKey: ['hr-training'], queryFn: () => api<Emp[]>('/api/hr/training') })
  const ev = useQuery({ queryKey: ['hr-evals'], queryFn: () => api<{ criteria: string[]; rows: Emp[] }>('/api/hr/evaluations') })
  const [scores, setScores] = useState<Record<string, number>>({})
  const tcols: Column<Emp>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: t => <Link to={`/hr/employees/${t.employeeId}`}>{t.employee}</Link>, x: { path: 'employee', label: 'الموظف' } },
    { key: 't', header: 'الدورة', render: t => <CellText main={t.title} sub={t.provider} />, x: [{ path: 'title', label: 'الدورة' }, { path: 'provider', label: 'الجهة' }] },
    { key: 'f', header: 'التاريخ', render: t => <span className="num">{t.from}{t.to && t.to !== t.from ? ` → ${t.to}` : ''}</span>, x: [{ path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' }] },
    { key: 'h', header: 'الساعات', num: true, render: t => t.hours ?? '—', x: { path: 'hours', label: 'الساعات', type: 'number', sum: true } },
    ...(c.pay ? [{ key: 'c', header: 'التكلفة', num: true, render: (t: Emp) => <Money v={t.cost} />, x: { path: 'cost', label: 'التكلفة', type: 'money' as const, sum: true } }] : []),
    { key: 'x', header: 'صلاحية الشهادة', render: t => t.expiry ? <StateBadge tone={t.expired ? 'crit' : 'ok'}>{t.expiry}</StateBadge> : '—', x: { path: 'expiry', label: 'صلاحية الشهادة', type: 'date' } },
  ]
  const ecols: Column<Emp>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: x => <Link to={`/hr/employees/${x.employeeId}`}>{x.employee}</Link>, x: { path: 'employee', label: 'الموظف' } },
    { key: 'p', header: 'الفترة', render: x => x.period, x: { path: 'period', label: 'الفترة' } },
    { key: 'o', header: 'النتيجة', num: true, render: x => <CellText main={<b className="num">{num(x.overall, 2)} / 5</b>} sub={x.rating} />, x: [{ path: 'overall', label: 'النتيجة', type: 'number' }, { path: 'rating', label: 'التقدير' }] },
    { key: 'r', header: 'المقيّم', sm: 'hide', render: x => x.reviewer ?? '—', x: { path: 'reviewer', label: 'المقيّم' } },
    { key: 'c', header: 'ملاحظات', sm: 'full', render: x => x.comment ?? '', x: { path: 'comment', label: 'ملاحظات' } },
  ]
  function submit(evt: FormEvent<HTMLFormElement>) {
    evt.preventDefault()
    const b = formData(evt.currentTarget)
    if (adding === 'eval') { const crit = ev.data?.criteria ?? []; (b as Emp).scores = crit.map(k => ({ criterion: k, score: scores[k] ?? 3 })) }
    act.run(async () => { await post(adding === 'eval' ? '/api/hr/evaluations' : '/api/hr/training', b); setAdding(''); setScores({}) }, adding === 'eval' ? 'سُجّل التقييم.' : 'سُجّلت الدورة.')
  }
  return <>
    <PageHeader title="التدريب والتقييم" icon={Award} subtitle="الدورات التدريبية وشهاداتها، وتقييمات الأداء الدورية."
      actions={c.edit && <><Button variant="primary" icon={Plus} onClick={() => setAdding('training')}>دورة تدريبية</Button><Button variant="quiet" icon={Star} onClick={() => setAdding('eval')}>تقييم أداء</Button></>} />
    {act.banner}
    <div className="adm-pagetabs"><Tabs label="التدريب والتقييم" value={tab} onChange={setTab} items={[{ key: 'training', label: 'الدورات', count: tr.data?.length }, { key: 'eval', label: 'تقييمات الأداء', count: ev.data?.rows.length }]} /></div>
    {tab === 'training'
      ? <ListCard toolbar={<Toolbar end={<ExportButton title="الدورات التدريبية" path="/api/hr/training" columns={xcols(tcols)} />}>{null}</Toolbar>}><DataTable columns={tcols} rows={tr.data} rowKey={t => t.id} loading={tr.isLoading} error={tr.error} empty="لا دورات مسجلة." /></ListCard>
      : <ListCard toolbar={<Toolbar end={<ExportButton title="تقييمات الأداء" path="/api/hr/evaluations" rows="rows" columns={xcols(ecols)} />}>{null}</Toolbar>}><DataTable columns={ecols} rows={ev.data?.rows} rowKey={x => x.id} loading={ev.isLoading} error={ev.error} empty="لا تقييمات." /></ListCard>}
    {adding && <Modal open onClose={() => setAdding('')} title={adding === 'eval' ? 'تقييم أداء' : 'دورة تدريبية'} actions={<><Button variant="quiet" onClick={() => setAdding('')}>إلغاء</Button><Button variant="primary" type="submit" form="hr-dev" loading={act.busy}>حفظ</Button></>}>
      <form id="hr-dev" className="hr-form one" onSubmit={submit}>
        <EmployeeFieldInline />
        {adding === 'training' ? <>
          <Field label="الدورة" required><Input name="title" required minLength={2} maxLength={150} /></Field>
          <Field label="الجهة المدربة"><Input name="provider" maxLength={120} /></Field>
          <Field label="من" required><Input type="date" name="from" required defaultValue={ksaToday()} /></Field>
          <Field label="إلى"><Input type="date" name="to" /></Field>
          <Field label="الساعات"><Num name="hours" /></Field>
          {c.pay && <Field label="التكلفة (ر.س)"><Num name="cost" /></Field>}
          <Field label="النتيجة"><Input name="result" maxLength={120} /></Field>
          <Field label="رقم الشهادة"><Input name="certificateNo" maxLength={60} /></Field>
          <Field label="صلاحية الشهادة"><Input type="date" name="expiry" /></Field>
        </> : <>
          <Field label="الفترة" required hint="مثل 2026 أو النصف الأول 2026"><Input name="period" required maxLength={40} /></Field>
          <Field label="تاريخ التقييم" required><Input type="date" name="date" required defaultValue={ksaToday()} /></Field>
          {(ev.data?.criteria ?? []).map(k => <Field key={k} label={k}><select value={scores[k] ?? 3} onChange={e => setScores({ ...scores, [k]: Number(e.target.value) })} aria-label={k}>
            {[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} — {['', 'ضعيف', 'مقبول', 'جيد', 'جيد جدًا', 'ممتاز'][n]}</option>)}</select></Field>)}
          <Field label="ملاحظات"><Textarea name="comment" rows={3} maxLength={1000} /></Field>
        </>}
      </form>
    </Modal>}
  </>
}

function EmployeeFieldInline() {
  const meta = useHrMeta()
  return <Field label="الموظف" required><select name="employeeId" required aria-label="الموظف"><option value="">اختر الموظف</option>
    {meta.data?.employees.filter(e => e.status !== 'Terminated').map(e => <option key={e.id} value={e.id}>{e.empNo} — {e.name}</option>)}</select></Field>
}

export type { Tone }
