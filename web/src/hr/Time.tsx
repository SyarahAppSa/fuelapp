// «الإجازات» (requests and decisions, balances, monthly calendar, leave types) and «الحضور والدوام» (daily entries, CSV import,
// building days from trips and app check-ins, absences, overtime approval, shifts). docs/HR.md.
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, Ban, CalendarDays, CalendarPlus, Clock, FileUp, Plus, RefreshCw, Truck, UserX, XCircle } from 'lucide-react'
import { api, post, type Me } from '../api'
import { useAction } from '../ui'
import { Button, Card, CellText, DataTable, Field, Input, ListCard, Modal, PageHeader, SearchInput, Select, StatStrip, StatTile, StatusTabs, Tabs, Textarea, Toolbar,
  ExportButton, xcols, filterText, type Column, Alert } from '../ds'
import { DAY_TONE, EmployeeSelect, LEAVE_STATUS, NoteModal, StateBadge, WEEKDAYS, addDays, formData, hm, hrCan, ksaToday, num, useHrMeta } from './common'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- API views read loosely
type R = Record<string, any>

// ───────────── leaves ─────────────

export function Leaves({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const [sp] = useSearchParams()
  const [tab, setTab] = useState('requests')
  const [st, setSt] = useState(sp.get('employee') ? '' : 'Pending')
  const [emp, setEmp] = useState(sp.get('employee') ?? '')
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [rejecting, setRejecting] = useState<R | null>(null)
  const [cancelling, setCancelling] = useState<R | null>(null)
  const list = useQuery({ queryKey: ['hr-leaves'], queryFn: () => api<{ rows: R[]; counts: R; unlinkedDriverLeaves: number }>('/api/hr/leaves') })
  const rows = list.data?.rows ?? []
  const match = (r: R, s = st) => (!s || r.status === s) && (!emp || r.employeeId === emp)
  const ql = q.trim().toLowerCase()
  const shown = rows.filter(r => match(r) && (!ql || [r.employee, r.empNo, r.no, r.type].some((v: string) => v?.toLowerCase().includes(ql))))
  const cnt = (s: string) => rows.filter(r => match(r, s)).length
  const cols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: r => <CellText main={<Link to={`/hr/employees/${r.employeeId}`} onClick={e => e.stopPropagation()}>{r.employee}</Link>} sub={<span className="num">{r.no}{r.isDriver ? ' · سائق' : ''}</span>} />,
      x: [{ path: 'no', label: 'رقم الطلب' }, { path: 'empNo', label: 'الرقم الوظيفي' }, { path: 'employee', label: 'الموظف' }, { path: 'department', label: 'الإدارة' }] },
    { key: 't', header: 'النوع', render: r => <CellText main={r.type} sub={r.reason} />, x: [{ path: 'type', label: 'النوع' }, { path: 'reason', label: 'السبب' }] },
    { key: 'p', header: 'الفترة', render: r => <CellText main={<span className="num">{r.from} → {r.to}</span>} sub={`${num(r.days)} يوم`} />, x: [{ path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' }, { path: 'days', label: 'الأيام', type: 'number', sum: true }] },
    { key: 's', header: 'الحالة', render: r => <span className="ds-stcell"><StateBadge tone={LEAVE_STATUS[r.status] ?? 'neutral'} status={r.status}>{r.statusLabel}</StateBadge>{r.decisionNote && <span className="ds-reason t-muted">{r.decisionNote}</span>}</span>,
      x: [{ path: 'statusLabel', label: 'الحالة' }, { path: 'decidedBy', label: 'القرار من' }, { path: 'decisionNote', label: 'ملاحظة القرار' }] },
    { key: 'a', header: <span className="sr">إجراءات</span>, smLabel: 'إجراءات', sm: 'full', render: r => <span className="sl-actions" onClick={e => e.stopPropagation()}>
      {c.edit && r.status === 'Pending' && <><Button size="sm" variant="primary" icon={BadgeCheck} loading={act.busy} data-act="approve-leave" onClick={() => act.run(() => post(`/api/hr/leaves/${r.id}/approve`, {}), `اعتُمدت الإجازة ${r.no}.`)}>اعتماد</Button>
        <Button size="sm" variant="quiet" icon={Ban} onClick={() => setRejecting(r)}>رفض</Button></>}
      {c.edit && (r.status === 'Pending' || r.status === 'Approved') && <Button size="sm" variant="quiet" icon={XCircle} onClick={() => setCancelling(r)}>إلغاء</Button>}
    </span> },
  ]
  const meta = useHrMeta()
  const empName = meta.data?.employees.find(e => e.id === emp)?.name
  return <>
    <PageHeader title="الإجازات" icon={CalendarDays} subtitle="طلبات الإجازة وقرارها من الموارد البشرية أو المدير المباشر، والأرصدة المستحقة يومًا بيوم، والتقويم الشهري. إجازات السائقين تنعكس على الإسناد."
      actions={<>{c.edit && <Button variant="primary" icon={CalendarPlus} onClick={() => setAdding(true)} data-act="add-leave">طلب إجازة</Button>}
        {c.edit && (list.data?.unlinkedDriverLeaves ?? 0) > 0 && <Button variant="quiet" icon={Truck} loading={act.busy} onClick={() => act.run(() => post('/api/hr/leaves/import-driver-leaves', {}), 'رُبطت إجازات السائقين.')}>
          ربط إجازات السائقين ({list.data?.unlinkedDriverLeaves})</Button>}</>} />
    {act.banner}
    <div className="adm-pagetabs"><Tabs label="الإجازات" value={tab} onChange={setTab} items={[{ key: 'requests', label: 'الطلبات', count: list.data?.counts?.pending, crit: (list.data?.counts?.pending ?? 0) > 0 }, { key: 'balances', label: 'الأرصدة' }, { key: 'calendar', label: 'التقويم' }, { key: 'types', label: 'أنواع الإجازات' }]} /></div>
    {tab === 'requests' && <ListCard tabs={<StatusTabs label="حالة الطلب" value={st} onChange={setSt} items={[{ key: 'Pending', label: 'بانتظار القرار', count: cnt('Pending'), tone: 'warn' }, { key: 'Approved', label: 'معتمدة', count: cnt('Approved') },
      { key: 'Rejected', label: 'مرفوضة', count: cnt('Rejected') }, { key: 'Cancelled', label: 'ملغاة', count: cnt('Cancelled') }, { key: '', label: 'الكل', count: rows.filter(r => match(r, '')).length }]} />}
      toolbar={<Toolbar end={<><ExportButton title="الإجازات" path="/api/hr/leaves" rows="rows" columns={xcols(cols)} only={shown.map(r => r.id)} filters={filterText([['الموظف', empName], ['بحث', q]])} /><span className="sub"><b className="num">{shown.length}</b> طلب</span></>}>
        <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الموظف أو رقم الطلب" aria-label="بحث في الإجازات" maxLength={60} />
        <Select value={emp} onChange={e => setEmp(e.target.value)} aria-label="الموظف"><option value="">كل الموظفين</option>{meta.data?.employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
      </Toolbar>}>
      <DataTable columns={cols} rows={list.data ? shown : undefined} rowKey={r => r.id} loading={list.isLoading} error={list.error} rowAttrs={r => ({ 'data-id': r.id, 'data-no': r.no })}
        rowClass={r => r.status === 'Pending' ? 'warnrow' : undefined} empty="لا طلبات مطابقة." />
    </ListCard>}
    {tab === 'balances' && <Balances />}
    {tab === 'calendar' && <LeaveCalendar />}
    {tab === 'types' && <LeaveTypes edit={c.edit} />}
    {adding && <LeaveForm onClose={() => setAdding(false)} />}
    <NoteModal open={!!rejecting} title={`رفض الإجازة ${rejecting?.no ?? ''}`} label="سبب الرفض" confirm="رفض" required danger busy={act.busy} onClose={() => setRejecting(null)}
      onSubmit={n => act.run(async () => { await post(`/api/hr/leaves/${rejecting!.id}/reject`, { note: n }); setRejecting(null) }, 'رُفضت الإجازة.')} />
    <NoteModal open={!!cancelling} title={`إلغاء الإجازة ${cancelling?.no ?? ''}`} label="سبب الإلغاء" confirm="إلغاء الإجازة" required danger busy={act.busy} onClose={() => setCancelling(null)}
      onSubmit={n => act.run(async () => { await post(`/api/hr/leaves/${cancelling!.id}/cancel`, { note: n }); setCancelling(null) }, 'أُلغيت الإجازة.')} />
  </>
}

function LeaveForm({ onClose }: { onClose: () => void }) {
  const act = useAction()
  const meta = useHrMeta()
  const [from, setFrom] = useState(ksaToday())
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const b = formData(ev.currentTarget)
    act.run(async () => { await post('/api/hr/leaves', b); onClose() }, 'سُجّل طلب الإجازة.')
  }
  return <Modal open onClose={onClose} title="طلب إجازة" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-leave" loading={act.busy} data-act="save-leave">حفظ</Button></>}>
    {act.banner}
    <form id="hr-leave" className="hr-form one" onSubmit={submit}>
      <EmployeeSelect required />
      <Field label="نوع الإجازة" required><select name="typeId" required>{meta.data?.leaveTypes.map(t => <option key={t.id} value={t.id}>{t.name}{t.days ? ` (${t.days} يوم${t.perOccurrence ? ' لكل مناسبة' : ''})` : ''}</option>)}</select></Field>
      <Field label="من" required><Input type="date" name="from" required value={from} onChange={e => setFrom(e.target.value)} /></Field>
      <Field label="إلى" required><Input type="date" name="to" required min={from} defaultValue={from} /></Field>
      <Field label="السبب"><Textarea name="reason" rows={2} maxLength={500} /></Field>
      <Field label="اعتماد مباشر"><label className="hr-check"><input type="checkbox" name="approve" /> اعتمدها الآن (إجازة متفق عليها)</label></Field>
    </form>
  </Modal>
}

function Balances() {
  const [q, setQ] = useState('')
  const b = useQuery({ queryKey: ['hr-balances'], queryFn: () => api<{ asOf: string; rows: R[] }>('/api/hr/leaves/balances') })
  const ql = q.trim().toLowerCase()
  const rows = (b.data?.rows ?? []).filter(r => !ql || [r.name, r.empNo, r.department].some((v: string) => v?.toLowerCase().includes(ql)))
  const cols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: r => <CellText main={<Link to={`/hr/employees/${r.employeeId}`}>{r.name}</Link>} sub={<span className="num">{r.empNo}</span>} />, x: [{ path: 'empNo', label: 'الرقم' }, { path: 'name', label: 'الموظف' }, { path: 'department', label: 'الإدارة' }] },
    { key: 'y', header: 'الخدمة', num: true, sm: 'hide', render: r => `${num(r.serviceYears)} سنة`, x: { path: 'serviceYears', label: 'سنوات الخدمة', type: 'number' } },
    { key: 'en', header: 'الاستحقاق السنوي', num: true, sm: 'hide', render: r => r.entitlement, x: { path: 'entitlement', label: 'الاستحقاق السنوي', type: 'int' } },
    { key: 'ac', header: 'المكتسب', num: true, render: r => <span className="num">{num(r.accrued + r.opening + r.adjusted)}</span>, x: [{ path: 'opening', label: 'افتتاحي', type: 'number' }, { path: 'accrued', label: 'المكتسب', type: 'number' }, { path: 'adjusted', label: 'تسويات', type: 'number' }] },
    { key: 't', header: 'المأخوذ', num: true, render: r => <span className="num">{num(r.taken)}</span>, x: { path: 'taken', label: 'المأخوذ', type: 'number' } },
    { key: 'p', header: 'معلّق', num: true, render: r => <span className="num">{num(r.pending)}</span>, x: { path: 'pending', label: 'معلّق', type: 'number' } },
    { key: 'b', header: 'الرصيد', num: true, render: r => <b className="num">{num(r.balance)}</b>, x: { path: 'balance', label: 'الرصيد', type: 'number', sum: true } },
    { key: 's', header: 'مرضية (12 شهرًا)', num: true, sm: 'hide', render: r => <span className="num">{num(r.sickUsed)}</span>, x: { path: 'sickUsed', label: 'مرضية آخر 12 شهرًا', type: 'number' } },
  ]
  return <ListCard toolbar={<Toolbar end={<><ExportButton title="أرصدة الإجازات" path="/api/hr/leaves/balances" rows="rows" columns={xcols(cols)} /><span className="sub">حتى <span className="num">{b.data?.asOf}</span></span></>}>
    <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="الموظف أو الإدارة" aria-label="بحث في الأرصدة" maxLength={60} /></Toolbar>}>
    <DataTable columns={cols} rows={b.data ? rows : undefined} rowKey={r => r.employeeId} loading={b.isLoading} error={b.error} empty="لا موظفين." />
  </ListCard>
}

function LeaveCalendar() {
  const [month, setMonth] = useState(ksaToday().slice(0, 7))
  const [y, m] = month.split('-').map(Number)
  const cal = useQuery({ queryKey: ['hr-cal', month], queryFn: () => api<{ from: string; to: string; rows: R[]; holidays: R[] }>(`/api/hr/leaves/calendar?year=${y}&month=${m}`) })
  const days: string[] = []
  if (cal.data) for (let d = cal.data.from; d <= cal.data.to; d = addDays(d, 1)) days.push(d)
  const people = [...new Map((cal.data?.rows ?? []).map(r => [r.employeeId, r])).values()]
  const today = ksaToday()
  return <Card title="تقويم الإجازات" icon={CalendarDays} actions={<Input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} aria-label="الشهر" />}>
    {cal.data && people.length === 0 && <p className="sub">لا إجازات معتمدة أو معلّقة في هذا الشهر.</p>}
    {people.length > 0 && <div className="hr-cal" role="table" aria-label="تقويم الإجازات">
      <div className="hr-cal-row hr-cal-head" role="row"><span role="columnheader" className="hr-cal-name">الموظف</span>{days.map(d => <span role="columnheader" key={d} className={`hr-cal-d${new Date(d).getUTCDay() === 5 || new Date(d).getUTCDay() === 6 ? ' we' : ''}${d === today ? ' today' : ''}`} title={`${WEEKDAYS[new Date(d).getUTCDay()]} ${d}`}>{Number(d.slice(8))}</span>)}</div>
      {people.map(p => <div key={p.employeeId} className="hr-cal-row" role="row"><span role="cell" className="hr-cal-name"><Link to={`/hr/employees/${p.employeeId}`}>{p.employee}</Link></span>
        {days.map(d => { const r = cal.data!.rows.find(x => x.employeeId === p.employeeId && x.from <= d && x.to >= d); const h = cal.data!.holidays.find(x => x.date === d)
          return <span role="cell" key={d} className={`hr-cal-d${r ? ` on ${r.status === 'Pending' ? 'pend' : r.typeCode}` : ''}${h ? ' hol' : ''}`} title={r ? `${r.type} · ${r.statusLabel} · ${r.no}` : h?.name ?? ''} /> })}</div>)}
    </div>}
    <p className="hr-legend"><span className="hr-cal-d on annual" /> سنوية <span className="hr-cal-d on sick" /> مرضية <span className="hr-cal-d on other" /> أخرى <span className="hr-cal-d on pend" /> بانتظار القرار</p>
  </Card>
}

function LeaveTypes({ edit }: { edit: boolean }) {
  const act = useAction()
  const t = useQuery({ queryKey: ['hr-leave-types'], queryFn: () => api<R[]>('/api/hr/leaves/types') })
  const [e, setE] = useState<R | null>(null)
  return <>
    {act.banner}
    <Card flush title="أنواع الإجازات" sub="القيم الافتراضية من نظام العمل السعودي — تُراجع مع الموارد البشرية والشؤون القانونية."><DataTable rows={t.data} rowKey={x => x.id} loading={t.isLoading} onRowClick={edit ? x => setE(x) : undefined} columns={[
      { key: 'n', header: 'النوع', sm: 'lead', render: x => <CellText main={x.name} sub={x.note} /> }, { key: 'd', header: 'الأيام', num: true, render: x => x.days ?? '—' },
      { key: 'p', header: 'مدفوعة', render: x => x.paid ? 'نعم' : 'لا' }, { key: 'o', header: 'القاعدة', render: x => x.oncePerService ? 'مرة طوال الخدمة' : x.perOccurrence ? 'لكل مناسبة' : x.code === 'annual' ? 'رصيد يُكتسب يوميًا' : 'في السنة' },
      { key: 'a', header: 'الحالة', render: x => x.isActive ? <StateBadge tone="ok">فعّال</StateBadge> : <StateBadge tone="muted">موقوف</StateBadge> }]} /></Card>
    {e && <Modal open onClose={() => setE(null)} title={`تعديل ${e.name}`} actions={<><Button variant="quiet" onClick={() => setE(null)}>إلغاء</Button><Button variant="primary" type="submit" form="hr-lt" loading={act.busy}>حفظ</Button></>}>
      <form id="hr-lt" className="hr-form one" onSubmit={ev => { ev.preventDefault(); const b = formData(ev.currentTarget); act.run(async () => { await api(`/api/hr/leaves/types/${e.id}`, { method: 'PUT', body: JSON.stringify(b) }); setE(null) }, 'حُفظ نوع الإجازة.') }}>
        <Field label="الاسم" required><Input name="name" defaultValue={e.name} required minLength={2} maxLength={60} /></Field>
        <Field label="الأيام"><Input type="number" name="days" defaultValue={e.days ?? ''} min={1} max={365} /></Field>
        <label className="hr-check"><input type="checkbox" name="paid" defaultChecked={e.paid} /> مدفوعة الأجر</label>
        <label className="hr-check"><input type="checkbox" name="perOccurrence" defaultChecked={e.perOccurrence} /> لكل مناسبة</label>
        <label className="hr-check"><input type="checkbox" name="oncePerService" defaultChecked={e.oncePerService} /> مرة واحدة طوال الخدمة</label>
        <label className="hr-check"><input type="checkbox" name="needsDocument" defaultChecked={e.needsDocument} /> تحتاج مستندًا</label>
        <label className="hr-check"><input type="checkbox" name="isActive" defaultChecked={e.isActive} /> فعّال</label>
        <Field label="ملاحظة"><Input name="note" defaultValue={e.note} maxLength={300} /></Field>
      </form>
    </Modal>}
  </>
}

// ───────────── attendance ─────────────

export function HrAttendance({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const [tab, setTab] = useState('days')
  const [from, setFrom] = useState(addDays(ksaToday(), -6))
  const [to, setTo] = useState(ksaToday())
  const [emp, setEmp] = useState('')
  const [st, setSt] = useState('')
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const list = useQuery({ queryKey: ['hr-att', from, to, emp], queryFn: () => api<{ rows: R[]; summary: Record<string, number>; pendingOvertime: number }>(`/api/hr/attendance?from=${from}&to=${to}${emp ? `&employeeId=${emp}` : ''}`) })
  const rows = (list.data?.rows ?? []).filter(r => !st || (st === 'ot' ? r.overtimeMinutes > 0 && !r.overtimeApproved : r.status === st))
  const all = list.data?.rows ?? []
  const cnt = (s: string) => all.filter(r => s === 'ot' ? r.overtimeMinutes > 0 && !r.overtimeApproved : r.status === s).length
  const cols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: r => <CellText main={<Link to={`/hr/employees/${r.employeeId}`}>{r.employee}</Link>} sub={<span className="num">{r.empNo}{r.isDriver ? ' · سائق' : ''}</span>} />, x: [{ path: 'empNo', label: 'الرقم' }, { path: 'employee', label: 'الموظف' }] },
    { key: 'd', header: 'اليوم', render: r => <CellText main={<span className="num">{r.day}</span>} sub={WEEKDAYS[new Date(r.day).getUTCDay()]} />, x: { path: 'day', label: 'اليوم', type: 'date' } },
    { key: 't', header: 'الحضور / الانصراف', render: r => <span className="num">{r.inAt ?? '—'} → {r.outAt ?? '—'}</span>, x: [{ path: 'inAt', label: 'الحضور' }, { path: 'outAt', label: 'الانصراف' }] },
    { key: 's', header: 'الحالة', render: r => <StateBadge tone={DAY_TONE[r.status] ?? 'neutral'} status={r.status}>{r.statusLabel}</StateBadge>, x: { path: 'statusLabel', label: 'الحالة' } },
    { key: 'w', header: 'العمل', num: true, sm: 'hide', render: r => hm(r.workedMinutes), x: { path: 'workedMinutes', label: 'دقائق العمل', type: 'int', sum: true } },
    { key: 'l', header: 'التأخير', num: true, render: r => r.lateMinutes ? <span className="num">{r.lateMinutes} د</span> : '—', x: { path: 'lateMinutes', label: 'دقائق التأخير', type: 'int', sum: true } },
    { key: 'o', header: 'الإضافي', num: true, render: r => r.overtimeMinutes ? <span className="sl-actions"><span className="num">{hm(r.overtimeMinutes)}</span>
      {r.overtimeApproved ? <StateBadge tone="ok">معتمد</StateBadge> : c.edit ? <Button size="sm" variant="quiet" icon={BadgeCheck} data-act="approve-ot" onClick={() => act.run(() => api(`/api/hr/attendance/${r.id}/overtime`, { method: 'PUT', body: JSON.stringify({ approved: true }) }), 'اعتُمد العمل الإضافي.')}>اعتماد</Button> : <StateBadge tone="warn">غير معتمد</StateBadge>}</span> : '—',
      x: [{ path: 'overtimeMinutes', label: 'دقائق الإضافي', type: 'int', sum: true }, { path: 'overtimeApproved', label: 'الإضافي معتمد', type: 'bool' }] },
    { key: 'src', header: 'المصدر', sm: 'hide', render: r => <CellText main={({ manual: 'يدوي', device: 'جهاز البصمة', trip: 'من الرحلات', app: 'من التطبيق', absence: 'غياب محتسب' } as R)[r.source] ?? r.source} sub={r.note} />, x: [{ path: 'source', label: 'المصدر' }, { path: 'note', label: 'ملاحظة' }] },
  ]
  return <>
    <PageHeader title="الحضور والدوام" icon={Clock} subtitle="سجل يومي لكل موظف: يدويًا أو من ملف جهاز البصمة أو من نشاط رحلات السائق وتسجيل الحضور في التطبيق. التأخير يُحسب بعد فترة السماح والإضافي يدخل الراتب بعد اعتماده."
      actions={c.edit && <><Button variant="primary" icon={Plus} onClick={() => setAdding(true)} data-act="add-attendance">تسجيل يوم</Button>
        <Button variant="quiet" icon={FileUp} onClick={() => setImporting(true)}>استيراد ملف البصمة</Button>
        <Button variant="quiet" icon={RefreshCw} loading={act.busy} onClick={() => act.run(async () => { const r = await post<R>('/api/hr/attendance/sync', { from, to, employeeId: emp || undefined }); return r }, 'بُني الحضور من الرحلات وتسجيلات التطبيق للفترة.')}>من الرحلات والتطبيق</Button>
        <Button variant="quiet" icon={UserX} loading={act.busy} onClick={() => act.run(() => post('/api/hr/attendance/mark-absences', { from, to, employeeId: emp || undefined }), 'احتُسب الغياب لأيام العمل بلا حضور ولا إجازة.')}>احتساب الغياب</Button></>} />
    {act.banner}
    <div className="adm-pagetabs"><Tabs label="الحضور" value={tab} onChange={setTab} items={[{ key: 'days', label: 'السجل اليومي' }, { key: 'shifts', label: 'الدوامات' }]} /></div>
    {tab === 'days' ? <>
      <StatStrip label="ملخص الفترة">
        <StatTile label="حضور" value={cnt('present')} tone="ok" active={st === 'present'} onClick={() => setSt(st === 'present' ? '' : 'present')} />
        <StatTile label="تأخير" value={cnt('late')} tone="warn" active={st === 'late'} onClick={() => setSt(st === 'late' ? '' : 'late')} />
        <StatTile label="غياب" value={cnt('absent')} tone="crit" active={st === 'absent'} onClick={() => setSt(st === 'absent' ? '' : 'absent')} />
        <StatTile label="إضافي بانتظار الاعتماد" value={cnt('ot')} tone="info" active={st === 'ot'} onClick={() => setSt(st === 'ot' ? '' : 'ot')} />
      </StatStrip>
      <ListCard toolbar={<Toolbar end={<><ExportButton title="الحضور والدوام" path={`/api/hr/attendance?from=${from}&to=${to}${emp ? `&employeeId=${emp}` : ''}`} rows="rows" columns={xcols(cols)} only={st ? rows.map(r => r.id) : undefined} filters={filterText([['من', from], ['إلى', to]])} /><span className="sub"><b className="num">{rows.length}</b> يوم</span></>}>
        <Input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} aria-label="من" />
        <Input type="date" value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} aria-label="إلى" />
        <EmployeeInlineSelect value={emp} onChange={setEmp} />
      </Toolbar>}>
        <DataTable columns={cols} rows={list.data ? rows : undefined} rowKey={r => r.id} loading={list.isLoading} error={list.error} rowAttrs={r => ({ 'data-id': r.id })}
          rowClass={r => r.status === 'absent' ? 'flag' : r.status === 'late' ? 'warnrow' : undefined} empty="لا سجلات في الفترة." />
      </ListCard>
    </> : <Shifts edit={c.edit} />}
    {adding && <AttendanceForm onClose={() => setAdding(false)} />}
    {importing && <ImportModal onClose={() => setImporting(false)} />}
  </>
}

function EmployeeInlineSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const meta = useHrMeta()
  return <Select value={value} onChange={e => onChange(e.target.value)} aria-label="الموظف"><option value="">كل الموظفين</option>{meta.data?.employees.filter(e => e.status !== 'Terminated').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
}

function AttendanceForm({ onClose }: { onClose: () => void }) {
  const act = useAction()
  const [absent, setAbsent] = useState(false)
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const b = { ...formData(ev.currentTarget), absent }
    act.run(async () => { await post('/api/hr/attendance', b); onClose() }, 'سُجّل اليوم.')
  }
  return <Modal open onClose={onClose} title="تسجيل حضور يوم" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-att" loading={act.busy} data-act="save-attendance">حفظ</Button></>}>
    {act.banner}
    <form id="hr-att" className="hr-form one" onSubmit={submit}>
      <EmployeeSelect required />
      <Field label="اليوم" required><Input type="date" name="day" required max={ksaToday()} defaultValue={ksaToday()} /></Field>
      <label className="hr-check"><input type="checkbox" checked={absent} onChange={e => setAbsent(e.target.checked)} /> غائب</label>
      {!absent && <><Field label="الحضور" required><Input type="time" name="in" required defaultValue="08:00" /></Field><Field label="الانصراف"><Input type="time" name="out" defaultValue="17:00" /></Field></>}
      <Field label="ملاحظة"><Input name="note" maxLength={300} /></Field>
    </form>
  </Modal>
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const act = useAction()
  const [csv, setCsv] = useState('')
  const [res, setRes] = useState<R | null>(null)
  return <Modal open onClose={onClose} width={640} title="استيراد ملف جهاز البصمة" actions={<><Button variant="quiet" onClick={onClose}>إغلاق</Button>
    <Button variant="primary" loading={act.busy} disabled={!csv.trim()} data-act="import-attendance" onClick={() => act.run(async () => setRes(await post<R>('/api/hr/attendance/import', { csv })), 'اكتمل الاستيراد.')}>استيراد</Button></>}>
    {act.banner}
    <p className="sub">ملف CSV بسطر لكل موظف ويوم: <b>رقم الموظف، التاريخ (yyyy-MM-dd)، الحضور (HH:mm)، الانصراف</b>. السطر الأول عناوين اختيارية. الأيام المسجلة يدويًا لا تُستبدل.</p>
    <Field label="الملف"><input type="file" accept=".csv,.txt" onChange={async e => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()) }} /></Field>
    <Field label="أو الصق المحتوى"><Textarea rows={6} value={csv} onChange={e => setCsv(e.target.value)} dir="ltr" placeholder={'E-1001,2026-12-01,07:58,17:05'} /></Field>
    {res && <Alert tone={res.rejected ? 'warn' : 'ok'}>جديد {res.added} · محدّث {res.updated} · محفوظ يدويًا {res.kept} · مرفوض {res.rejected}
      {res.errors?.length > 0 && <ul className="hr-errs">{res.errors.map((x: R) => <li key={x.line}>سطر {x.line}: {x.error} <span className="sub" dir="ltr">{x.text}</span></li>)}</ul>}</Alert>}
  </Modal>
}

function Shifts({ edit }: { edit: boolean }) {
  const act = useAction()
  const s = useQuery({ queryKey: ['hr-shifts'], queryFn: () => api<R[]>('/api/hr/shifts') })
  const [e, setE] = useState<R | null | 'new'>(null)
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4])
  const open = (x: R | 'new') => { setDays(x === 'new' ? [0, 1, 2, 3, 4] : x.workDays); setE(x) }
  return <>
    {act.banner}
    <Card flush title="الدوامات" icon={Clock} actions={edit && <Button size="sm" icon={Plus} onClick={() => open('new')}>دوام جديد</Button>}>
      <DataTable rows={s.data} rowKey={x => x.id} loading={s.isLoading} onRowClick={edit ? x => open(x) : undefined} columns={[
        { key: 'n', header: 'الدوام', sm: 'lead', render: x => <CellText main={<>{x.name}{x.isDefault && <StateBadge tone="info">افتراضي</StateBadge>}</>} sub={x.isActive ? '' : 'موقوف'} /> },
        { key: 't', header: 'الوقت', render: x => <span className="num">{x.start} → {x.end}</span> }, { key: 'b', header: 'الاستراحة / السماح', render: x => `${x.breakMinutes} د / ${x.graceMinutes} د` },
        { key: 'd', header: 'أيام العمل', render: x => x.workDays.map((d: number) => WEEKDAYS[d]).join('، ') }, { key: 'e', header: 'الموظفون', num: true, render: x => x.employees }]} />
    </Card>
    {e && <Modal open onClose={() => setE(null)} title={e === 'new' ? 'دوام جديد' : `تعديل ${e.name}`} actions={<><Button variant="quiet" onClick={() => setE(null)}>إلغاء</Button><Button variant="primary" type="submit" form="hr-shift" loading={act.busy}>حفظ</Button></>}>
      <form id="hr-shift" className="hr-form one" onSubmit={ev => { ev.preventDefault(); const b = { ...formData(ev.currentTarget), workDays: days, isActive: e === 'new' ? true : (ev.currentTarget.elements.namedItem('isActive') as HTMLInputElement)?.checked ?? true }
        act.run(async () => { await (e === 'new' ? post('/api/hr/shifts', b) : api(`/api/hr/shifts/${e.id}`, { method: 'PUT', body: JSON.stringify(b) })); setE(null) }, 'حُفظ الدوام.') }}>
        <Field label="الاسم" required><Input name="name" defaultValue={e === 'new' ? '' : e.name} required minLength={2} maxLength={60} /></Field>
        <Field label="البداية" required><Input type="time" name="start" defaultValue={e === 'new' ? '08:00' : e.start} required /></Field>
        <Field label="النهاية" required><Input type="time" name="end" defaultValue={e === 'new' ? '17:00' : e.end} required /></Field>
        <Field label="الاستراحة (دقيقة)"><Input type="number" name="breakMinutes" defaultValue={e === 'new' ? 60 : e.breakMinutes} min={0} max={240} /></Field>
        <Field label="فترة السماح للتأخير (دقيقة)"><Input type="number" name="graceMinutes" defaultValue={e === 'new' ? 15 : e.graceMinutes} min={0} max={120} /></Field>
        <Field label="أيام العمل"><div className="hr-days">{WEEKDAYS.map((w, i) => <label key={i} className="hr-check"><input type="checkbox" checked={days.includes(i)} onChange={ev => setDays(ev.target.checked ? [...days, i].sort() : days.filter(d => d !== i))} /> {w}</label>)}</div></Field>
        <label className="hr-check"><input type="checkbox" name="isDefault" defaultChecked={e !== 'new' && e.isDefault} /> الدوام الافتراضي</label>
        {e !== 'new' && <label className="hr-check"><input type="checkbox" name="isActive" defaultChecked={e.isActive} /> فعّال</label>}
      </form>
    </Modal>}
  </>
}
