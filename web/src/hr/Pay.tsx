// «مسيرات الرواتب» (monthly runs: prepare → review → approve → lock → pay), «المكافآت والخصومات والسلف», «نهاية الخدمة»
// and «إعدادات الرواتب». Every step is a separate permission and the server enforces maker-checker (docs/HR.md).
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Award, BadgeCheck, Ban, Banknote, Calculator, CheckCheck, FileSpreadsheet, FileText, HandCoins, Landmark, Lock, Plus, RotateCcw, Settings2, Wallet } from 'lucide-react'
import { api, can as canDo, download, post, type Me } from '../api'
import { useAction } from '../ui'
import { Alert, Button, Card, CellText, DataTable, FactList, Field, Input, ListCard, Modal, PageHeader, StatStrip, StatTile, StatusTabs, Tabs, Textarea, Toolbar,
  ExportButton, xcols, type Column, EmptyState } from '../ds'
import { EmployeeSelect, Money, NoteModal, Num, RUN_TONE, StateBadge, formData, hrCan, ksaToday, num, sar, type Tone } from './common'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- API views read loosely
type R = Record<string, any>
const APPROVAL_TONE: Record<string, Tone> = { pending: 'warn', approved: 'ok', rejected: 'crit' }
const LOAN_TONE: Record<string, Tone> = { pending: 'warn', active: 'info', settled: 'ok', rejected: 'crit' }
const EOS_TONE: Record<string, Tone> = { draft: 'neutral', approved: 'warn', paid: 'ok' }

function NoAccess() { return <EmptyState title="لا تملك صلاحية الرواتب" text="اطلب من مدير النظام صلاحية «الرواتب: عرض»." /> }

// ───────────── runs ─────────────

export function PayrollRuns({ me }: { me?: Me }) {
  const c = hrCan(me)
  const nav = useNavigate()
  const act = useAction()
  const [tab, setTab] = useState('runs')
  const [adding, setAdding] = useState(false)
  const runs = useQuery({ queryKey: ['payroll-runs'], queryFn: () => api<R[]>('/api/payroll/runs'), enabled: c.pay })
  if (!c.pay) return <NoAccess />
  const cols: Column<R>[] = [
    { key: 'p', header: 'الشهر', sm: 'lead', render: r => <CellText main={<Link to={`/hr/payroll/${r.id}`}>{r.period}</Link>} sub={<span className="num">{r.no}</span>} />, x: [{ path: 'no', label: 'رقم المسير' }, { path: 'period', label: 'الشهر' }] },
    { key: 's', header: 'الحالة', render: r => <StateBadge tone={RUN_TONE[r.status] ?? 'neutral'} status={r.status}>{r.statusLabel}</StateBadge>, x: { path: 'statusLabel', label: 'الحالة' } },
    { key: 'e', header: 'الموظفون', num: true, render: r => r.employees, x: { path: 'employees', label: 'الموظفون', type: 'int' } },
    { key: 'g', header: 'الإجمالي', num: true, sm: 'hide', render: r => <Money v={r.gross} />, x: { path: 'gross', label: 'الإجمالي', type: 'money', sum: true } },
    { key: 'd', header: 'الخصومات', num: true, sm: 'hide', render: r => <Money v={r.deductions} />, x: { path: 'deductions', label: 'الخصومات', type: 'money', sum: true } },
    { key: 'n', header: 'الصافي', num: true, render: r => <Money v={r.net} strong />, x: { path: 'net', label: 'الصافي', type: 'money', sum: true } },
    { key: 'c', header: 'تكلفة المنشأة', num: true, sm: 'hide', render: r => <Money v={r.employerCost} />, x: { path: 'employerCost', label: 'تكلفة المنشأة', type: 'money', sum: true } },
    { key: 'pd', header: 'الصرف', sm: 'hide', render: r => r.paidDate ? <CellText main={<span className="num">{r.paidDate}</span>} sub={r.paymentRef} /> : '—', x: [{ path: 'paidDate', label: 'تاريخ الصرف', type: 'date' }, { path: 'paymentRef', label: 'مرجع الصرف' }] },
  ]
  const draft = runs.data?.find(r => r.status !== 'paid')
  return <>
    <PageHeader title="الرواتب" icon={Wallet} subtitle="مسير شهري يُحسب من هيكل الراتب والحضور والإجازات والإضافي وبدلات الرحلات والمكافآت والخصومات والسلف والتأمينات، ثم يُراجع ويُعتمد ويُقفل ويُصرف بصلاحيات منفصلة."
      actions={<>{c.prepare && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)} data-act="new-run">مسير جديد</Button>}
        <Button variant="quiet" icon={HandCoins} to="/hr/payroll/adjustments">المكافآت والخصومات والسلف</Button>
        <Button variant="quiet" icon={Settings2} to="/hr/payroll/settings">الإعدادات</Button></>} />
    {act.banner}
    {draft && <Alert tone="info">مسير {draft.period} <b>{draft.statusLabel}</b> — <Link to={`/hr/payroll/${draft.id}`}>افتحه</Link></Alert>}
    <div className="adm-pagetabs"><Tabs label="الرواتب" value={tab} onChange={setTab} items={[{ key: 'runs', label: 'المسيرات' }, { key: 'events', label: 'الأحداث المحاسبية' }]} /></div>
    {tab === 'runs' ? <ListCard toolbar={<Toolbar end={<><ExportButton title="مسيرات الرواتب" path="/api/payroll/runs" columns={xcols(cols)} /><span className="sub"><b className="num">{runs.data?.length ?? 0}</b> مسير</span></>}>{null}</Toolbar>}>
      <DataTable columns={cols} rows={runs.data} rowKey={r => r.id} loading={runs.isLoading} error={runs.error} onRowClick={r => nav(`/hr/payroll/${r.id}`)} rowAttrs={r => ({ 'data-id': r.id, 'data-no': r.no })} empty="لا مسيرات بعد." />
    </ListCard> : <Events />}
    {adding && <NewRun onClose={() => setAdding(false)} onMade={id => nav(`/hr/payroll/${id}`)} />}
  </>
}

function NewRun({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const act = useAction()
  const [month, setMonth] = useState(ksaToday().slice(0, 7))
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const [y, m] = month.split('-').map(Number)
    const note = (ev.currentTarget.elements.namedItem('note') as HTMLInputElement).value.trim() || undefined
    act.run(async () => { const r = await post<{ id: string }>('/api/payroll/runs', { year: y, month: m, note }); onMade(r.id) }, 'أُنشئ المسير وحُسب.')
  }
  return <Modal open onClose={onClose} title="مسير رواتب جديد" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-run" loading={act.busy} data-act="create-run">إنشاء وحساب</Button></>}>
    {act.banner}
    <form id="hr-run" className="hr-form one" onSubmit={submit}>
      <Field label="الشهر" required><Input type="month" value={month} onChange={e => setMonth(e.target.value)} required /></Field>
      <Field label="ملاحظة"><Input name="note" maxLength={300} /></Field>
      <p className="sub">يُحسب المسير فورًا لكل موظف على رأس العمل له هيكل راتب ساري، ويمكن إعادة حسابه ما دام مسودة.</p>
    </form>
  </Modal>
}

const ITEM_KIND: Record<string, string> = { earning: 'استحقاق', deduction: 'استقطاع', info: 'معلومة', employer: 'على المنشأة' }

export function PayrollRun({ me }: { me?: Me }) {
  const { id } = useParams()
  const c = hrCan(me)
  const act = useAction()
  const [tab, setTab] = useState('lines')
  const [line, setLine] = useState<R | null>(null)
  const [paying, setPaying] = useState(false)
  const [reopening, setReopening] = useState(false)
  const q = useQuery({ queryKey: ['payroll-run', id], queryFn: () => api<R>(`/api/payroll/runs/${id}`), enabled: c.pay })
  const costs = useQuery({ queryKey: ['payroll-costs', id], queryFn: () => api<Record<string, R[]>>(`/api/payroll/runs/${id}/costs`), enabled: c.pay && tab === 'costs' })
  if (!c.pay) return <NoAccess />
  if (q.error) return <Alert tone="crit" role="alert">{(q.error as Error).message}</Alert>
  const d = q.data
  if (!d) return <div className="hr-loading">جارٍ التحميل…</div>
  const r = d.run, can = d.can
  const step = (path: string, ok: string, body: unknown = {}) => act.run(() => post(`/api/payroll/runs/${r.id}/${path}`, body), ok)
  const lines: R[] = d.lines
  const active = lines.filter(l => !l.excluded)
  const cols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: l => <CellText main={<Link to={`/hr/employees/${l.employeeId}`} onClick={e => e.stopPropagation()}>{l.name}</Link>} sub={<span className="num">{l.empNo} · {l.department ?? '—'}</span>} /> },
    { key: 'd', header: 'الأيام', num: true, sm: 'hide', render: l => <CellText main={<span className="num">{num(l.paidDays)}</span>} sub={l.absentDays || l.unpaidLeaveDays ? `غياب ${num(l.absentDays)} · بدون راتب ${num(l.unpaidLeaveDays)}` : undefined} /> },
    { key: 'b', header: 'الثابت', num: true, sm: 'hide', render: l => <Money v={l.basic + l.housing + l.transport + l.otherAllowances} /> },
    { key: 'v', header: 'المتغير', num: true, sm: 'hide', render: l => <Money v={l.overtime + l.tripAllowances + l.bonuses} /> },
    { key: 'g', header: 'الإجمالي', num: true, render: l => <Money v={l.gross} /> },
    { key: 'x', header: 'الخصومات', num: true, render: l => <Money v={l.totalDeductions} /> },
    { key: 'n', header: 'الصافي', num: true, render: l => l.excluded ? <StateBadge tone="muted">مستبعد</StateBadge> : <Money v={l.net} strong /> },
    { key: 'm', header: 'الدفع', sm: 'hide', render: l => l.payMethod === 'cash' ? 'نقدًا' : <span className="num" dir="ltr">{l.iban ?? 'بنك — بدون آيبان'}</span> },
  ]
  const flow = ['draft', 'reviewed', 'approved', 'locked', 'paid']
  const at = flow.indexOf(r.status)
  return <div className="hr-file">
    <PageHeader title={`مسير ${r.period}`} icon={Wallet} crumbs={[{ label: 'الرواتب', to: '/hr/payroll' }, { label: r.no }]}
      chips={<StateBadge tone={RUN_TONE[r.status] ?? 'neutral'} status={r.status}>{r.statusLabel}</StateBadge>}
      subtitle={`${r.from} → ${r.to} · نسخة الحساب ${r.version}`}
      actions={<>
        {can.calculate && <Button variant={r.calculatedAt ? 'quiet' : 'primary'} icon={Calculator} loading={act.busy} data-act="calculate" onClick={() => step('calculate', 'أُعيد حساب المسير.')}>إعادة الحساب</Button>}
        {can.review && <Button variant="primary" icon={CheckCheck} loading={act.busy} data-act="review" onClick={() => step('review', 'رُوجع المسير.')}>مراجعة</Button>}
        {can.approve && <Button variant="primary" icon={BadgeCheck} loading={act.busy} data-act="approve" onClick={() => step('approve', 'اعتُمد المسير وسُجّل استحقاق الرواتب.')}>اعتماد</Button>}
        {can.lock && <Button variant="primary" icon={Lock} loading={act.busy} data-act="lock" onClick={() => step('lock', 'أُقفل المسير.')}>إقفال</Button>}
        {can.pay && <Button variant="primary" icon={Banknote} onClick={() => setPaying(true)} data-act="pay">تسجيل الصرف</Button>}
        {can.reopen && <Button variant="quiet" icon={RotateCcw} onClick={() => setReopening(true)} data-act="reopen">إعادة فتح</Button>}
        {can.bankFile && <Button variant="quiet" icon={Landmark} onClick={() => act.run(() => download(`/api/payroll/runs/${r.id}/bank-file`), 'نُزّل ملف تحويل الرواتب.')} data-act="bank-file">ملف البنك</Button>}
        {canDo(me, 'Export', 'Edit') && <Button variant="quiet" icon={FileSpreadsheet} onClick={() => act.run(() => download(`/api/payroll/runs/${r.id}/register`), 'نُزّل كشف الرواتب.')} data-act="register">كشف Excel</Button>}
      </>} />
    {act.banner}
    <ol className="hr-flow" aria-label="مراحل المسير">{['إعداد', 'مراجعة', 'اعتماد', 'إقفال', 'صرف'].map((s, i) => <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''}>{s}
      <span className="sub">{[d.people[r.preparedBy], d.people[r.reviewedBy], d.people[r.approvedBy], d.people[r.lockedBy], d.people[r.paidBy]][i] ?? ''}</span></li>)}</ol>
    {d.warnings?.length > 0 && <Alert tone="warn"><ul className="hr-errs">{d.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul></Alert>}
    <StatStrip label="ملخص المسير">
      <StatTile label="الموظفون" value={r.employees} />
      <StatTile label="الإجمالي" value={sar(r.gross)} />
      <StatTile label="الخصومات" value={sar(r.deductions)} tone="warn" />
      <StatTile label="الصافي" value={sar(r.net)} tone="ok" />
      <StatTile label="تكلفة المنشأة" value={sar(r.employerCost)} tone="info" />
    </StatStrip>
    <div className="adm-pagetabs"><Tabs label="المسير" value={tab} onChange={setTab} items={[{ key: 'lines', label: 'الموظفون', count: lines.length }, { key: 'costs', label: 'التكلفة' }, { key: 'events', label: 'الأحداث المحاسبية', count: d.events.length }]} /></div>
    {tab === 'lines' && <ListCard toolbar={<Toolbar end={<span className="sub"><b className="num">{active.length}</b> موظف في المسير</span>}>{null}</Toolbar>}>
      <DataTable columns={cols} rows={lines} rowKey={l => l.id} onRowClick={l => setLine(l)} rowAttrs={l => ({ 'data-emp': l.empNo })} rowClass={l => l.excluded ? 'muted' : undefined} empty="لا موظفين في المسير." />
    </ListCard>}
    {tab === 'costs' && <div className="hr-grid2">{([['department', 'حسب الإدارة'], ['branch', 'حسب الفرع'], ['project', 'حسب المشروع'], ['vehicle', 'حسب المركبة']] as const).map(([k, t]) =>
      <Card key={k} flush title={t}><DataTable rows={costs.data?.[k]} loading={costs.isLoading} rowKey={x => x.key} columns={[
        { key: 'k', header: t.replace('حسب ', ''), sm: 'lead', render: x => x.key }, { key: 'e', header: 'الموظفون', num: true, render: x => x.employees },
        { key: 'g', header: 'الإجمالي', num: true, render: x => <Money v={x.gross} /> }, { key: 'c', header: 'التكلفة مع التأمينات', num: true, render: x => <Money v={x.cost} strong /> }]} /></Card>)}</div>}
    {tab === 'events' && <Card flush title="الأحداث المحاسبية" sub="تُرسل إلى وحدة المحاسبة عبر واجهة الترحيل (IPayrollPosting) — مرة واحدة لكل حدث."><EventsTable rows={d.events} /></Card>}
    {line && <LineModal run={r} line={line} onClose={() => setLine(null)} />}
    {paying && <PayModal title={`صرف مسير ${r.period}`} busy={act.busy} onClose={() => setPaying(false)} onSubmit={b => act.run(async () => { await post(`/api/payroll/runs/${r.id}/pay`, b); setPaying(false) }, 'سُجّل صرف الرواتب.')} />}
    <NoteModal open={reopening} title={`إعادة فتح مسير ${r.period}`} label="السبب" confirm="إعادة فتح" required danger busy={act.busy} onClose={() => setReopening(false)}
      onSubmit={n => act.run(async () => { await post(`/api/payroll/runs/${r.id}/reopen`, { reason: n }); setReopening(false) }, 'أُعيد فتح المسير مسودة.')} />
  </div>
}

function LineModal({ run, line, onClose }: { run: R; line: R; onClose: () => void }) {
  const act = useAction()
  const items: R[] = line.items ?? []
  return <Modal open onClose={onClose} width={620} title={`${line.name} — ${run.period}`} actions={<><Button variant="quiet" onClick={onClose}>إغلاق</Button>
    {!line.excluded && <Button variant="primary" icon={FileText} loading={act.busy} data-act="payslip" onClick={() => act.run(() => download(`/api/payroll/runs/${run.id}/payslips/${line.employeeId}/pdf`), 'نُزّلت القسيمة.')}>قسيمة PDF</Button>}</>}>
    {act.banner}
    {line.note && <Alert tone="info">{line.note}</Alert>}
    <FactList items={[{ k: 'أيام مدفوعة', v: <span className="num">{num(line.paidDays)}</span> }, { k: 'تأخير', v: `${line.lateMinutes} د` }, { k: 'إضافي', v: `${line.overtimeMinutes} د` },
      { k: 'أجر الاشتراك', v: <Money v={line.gosiBase} /> }, { k: 'التأمينات على المنشأة', v: <Money v={line.gosiEmployer} /> }]} />
    <table className="hr-items-t">
      <thead><tr><th>البند</th><th>النوع</th><th className="num">المبلغ</th></tr></thead>
      <tbody>{items.map((x, i) => <tr key={i} className={x.kind}><td>{x.label}{x.ref && <span className="sub"> · {x.ref}</span>}{x.qty != null && <span className="sub num"> ({num(x.qty, 2)})</span>}</td><td>{ITEM_KIND[x.kind] ?? x.kind}</td><td className="num">{sar(x.amount)}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={2}>الإجمالي</th><th className="num">{sar(line.gross)}</th></tr><tr><th colSpan={2}>الخصومات</th><th className="num">{sar(line.totalDeductions)}</th></tr><tr><th colSpan={2}>الصافي</th><th className="num">{sar(line.net)}</th></tr></tfoot>
    </table>
  </Modal>
}

function PayModal({ title, busy, onClose, onSubmit }: { title: string; busy: boolean; onClose: () => void; onSubmit: (b: { date: string; reference?: string }) => void }) {
  return <Modal open onClose={onClose} title={title} actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-pay" loading={busy} data-act="confirm-pay">تسجيل الصرف</Button></>}>
    <form id="hr-pay" className="hr-form one" onSubmit={ev => { ev.preventDefault(); const b = formData(ev.currentTarget) as { date: string; reference?: string }; onSubmit(b) }}>
      <Field label="تاريخ الصرف" required><Input type="date" name="date" required defaultValue={ksaToday()} max={ksaToday()} /></Field>
      <Field label="مرجع التحويل"><Input name="reference" maxLength={80} /></Field>
    </form>
  </Modal>
}

const EVENT_LABEL: Record<string, string> = { 'payroll.approved': 'استحقاق الرواتب', 'payroll.paid': 'صرف الرواتب', 'loan.disbursed': 'صرف سلفة', 'eos.approved': 'استحقاق نهاية الخدمة', 'eos.paid': 'صرف نهاية الخدمة' }

const eventLabel = (x: R) => { const k = `${x.sourceType ?? String(x.key).split(':')[0]}.${x.event}`; return EVENT_LABEL[k] ?? k }

function EventsTable({ rows, loading }: { rows?: R[]; loading?: boolean }) {
  const [open, setOpen] = useState<R | null>(null)
  return <>
    <DataTable rows={rows} loading={loading} rowKey={x => x.key} onRowClick={x => x.lines ? setOpen(x) : undefined} empty="لا أحداث بعد." columns={[
      { key: 'e', header: 'الحدث', sm: 'lead', render: x => <CellText main={eventLabel(x)} sub={x.memo} /> },
      { key: 'd', header: 'التاريخ', render: x => <span className="num">{x.date}</span> }, { key: 't', header: 'المبلغ', num: true, render: x => <Money v={x.total} /> },
      { key: 's', header: 'الحالة', render: x => <StateBadge tone={x.status === 'posted' ? 'ok' : 'info'}>{x.status === 'posted' ? `مُرحّل ${x.externalRef ?? ''}` : 'بانتظار المحاسبة'}</StateBadge> },
      { key: 'k', header: 'مفتاح عدم التكرار', sm: 'hide', render: x => <span className="num sub" dir="ltr">{x.key}</span> }]} />
    {open && <Modal open onClose={() => setOpen(null)} width={680} title={eventLabel(open)} actions={<Button variant="quiet" onClick={() => setOpen(null)}>إغلاق</Button>}>
      <p className="sub">{open.memo}</p>
      <table className="hr-items-t"><thead><tr><th>دور الحساب</th><th>البعد</th><th className="num">مدين</th><th className="num">دائن</th></tr></thead>
        <tbody>{open.lines.map((l: R, i: number) => <tr key={i}><td dir="ltr">{l.role}</td><td>{[l.department, l.branch, l.project, l.vehicle, l.employee].filter(Boolean).join(' · ') || '—'}</td><td className="num">{l.debit ? sar(l.debit) : ''}</td><td className="num">{l.credit ? sar(l.credit) : ''}</td></tr>)}</tbody></table>
    </Modal>}
  </>
}

function Events() {
  const q = useQuery({ queryKey: ['payroll-events'], queryFn: () => api<R[]>('/api/payroll/events') })
  return <Card flush title="الأحداث المحاسبية للموارد البشرية" sub="كل حدث بمفتاح فريد يمنع تكراره، ويحمل أدوار الحسابات وأبعاد التحليل لتربطها المحاسبة بدليل حساباتها."><EventsTable rows={q.data} loading={q.isLoading} /></Card>
}

// ───────────── bonuses / deductions / loans ─────────────

export function PayrollAdjustments({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const [tab, setTab] = useState('adj')
  const [st, setSt] = useState('pending')
  const [adding, setAdding] = useState<'adj' | 'loan' | null>(null)
  const [rejecting, setRejecting] = useState<{ path: string; title: string } | null>(null)
  const [loan, setLoan] = useState<string | null>(null)
  const adj = useQuery({ queryKey: ['payroll-adj'], queryFn: () => api<R[]>('/api/payroll/adjustments'), enabled: c.pay })
  const loans = useQuery({ queryKey: ['payroll-loans'], queryFn: () => api<R[]>('/api/payroll/loans'), enabled: c.pay })
  if (!c.pay) return <NoAccess />
  const list = tab === 'adj' ? adj.data : loans.data
  const shown = (list ?? []).filter(x => !st || x.status === st)
  const cnt = (s: string) => (list ?? []).filter(x => x.status === s).length
  const decide = (x: R, base: string) => <span className="sl-actions" onClick={e => e.stopPropagation()}>
    {x.canDecide && <><Button size="sm" variant="primary" icon={BadgeCheck} loading={act.busy} data-act="approve" onClick={() => act.run(() => post(`${base}/${x.id}/approve`, {}), 'اعتُمد.')}>اعتماد</Button>
      <Button size="sm" variant="quiet" icon={Ban} onClick={() => setRejecting({ path: `${base}/${x.id}/reject`, title: `رفض ${x.kindLabel}` })}>رفض</Button></>}</span>
  const adjCols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: x => <CellText main={<Link to={`/hr/employees/${x.employeeId}`}>{x.employee}</Link>} sub={x.reason} />, x: [{ path: 'employee', label: 'الموظف' }, { path: 'reason', label: 'السبب' }] },
    { key: 'k', header: 'النوع', render: x => x.kindLabel, x: { path: 'kindLabel', label: 'النوع' } },
    { key: 'p', header: 'الشهر', render: x => <span className="num">{x.period}</span>, x: { path: 'period', label: 'الشهر' } },
    { key: 'a', header: 'المبلغ', num: true, render: x => <Money v={x.amount} strong />, x: { path: 'amount', label: 'المبلغ', type: 'money', sum: true } },
    { key: 's', header: 'الحالة', render: x => <span className="ds-stcell"><StateBadge tone={APPROVAL_TONE[x.status] ?? 'neutral'} status={x.status}>{x.statusLabel}</StateBadge>{x.run && <span className="sub num">{x.run}</span>}</span>, x: [{ path: 'statusLabel', label: 'الحالة' }, { path: 'run', label: 'المسير' }] },
    { key: 'x', header: <span className="sr">إجراءات</span>, smLabel: 'إجراءات', sm: 'full', render: x => decide(x, '/api/payroll/adjustments') },
  ]
  const loanCols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: x => <CellText main={<Link to={`/hr/employees/${x.employeeId}`} onClick={e => e.stopPropagation()}>{x.employee}</Link>} sub={<span className="num">{x.no} · {x.reason}</span>} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'employee', label: 'الموظف' }, { path: 'reason', label: 'السبب' }] },
    { key: 'k', header: 'النوع', render: x => x.kindLabel, x: { path: 'kindLabel', label: 'النوع' } },
    { key: 'a', header: 'المبلغ', num: true, render: x => <CellText main={<Money v={x.amount} strong />} sub={`${x.instalments} قسط من ${x.start}`} />, x: [{ path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'instalments', label: 'الأقساط', type: 'int' }, { path: 'start', label: 'أول قسط' }] },
    { key: 'b', header: 'المتبقي', num: true, render: x => <Money v={x.balance} />, x: [{ path: 'paid', label: 'المسدد', type: 'money', sum: true }, { path: 'balance', label: 'المتبقي', type: 'money', sum: true }] },
    { key: 's', header: 'الحالة', render: x => <StateBadge tone={LOAN_TONE[x.status] ?? 'neutral'} status={x.status}>{x.statusLabel}</StateBadge>, x: { path: 'statusLabel', label: 'الحالة' } },
    { key: 'x', header: <span className="sr">إجراءات</span>, smLabel: 'إجراءات', sm: 'full', render: x => decide(x, '/api/payroll/loans') },
  ]
  const tabsItems = tab === 'adj'
    ? [{ key: 'pending', label: 'بانتظار الاعتماد', count: cnt('pending'), tone: 'warn' as const }, { key: 'approved', label: 'معتمدة', count: cnt('approved') }, { key: 'rejected', label: 'مرفوضة', count: cnt('rejected') }, { key: '', label: 'الكل', count: list?.length ?? 0 }]
    : [{ key: 'pending', label: 'بانتظار الاعتماد', count: cnt('pending'), tone: 'warn' as const }, { key: 'active', label: 'سارية', count: cnt('active') }, { key: 'settled', label: 'مسددة', count: cnt('settled') }, { key: 'rejected', label: 'مرفوضة', count: cnt('rejected') }, { key: '', label: 'الكل', count: list?.length ?? 0 }]
  const cols = tab === 'adj' ? adjCols : loanCols
  return <>
    <PageHeader title="المكافآت والخصومات والسلف" icon={HandCoins} crumbs={[{ label: 'الرواتب', to: '/hr/payroll' }, { label: 'المكافآت والخصومات والسلف' }]}
      subtitle="كل مكافأة أو خصم أو جزاء أو سلفة يُسجّلها مُعدّ الرواتب ويعتمدها شخص آخر قبل أن تدخل المسير. الخصومات والأقساط لا تتجاوز نصف الأجر المستحق (المادة 92)."
      actions={c.prepare && <><Button variant="primary" icon={Plus} onClick={() => setAdding('adj')} data-act="add-adjustment">مكافأة / خصم / جزاء</Button><Button variant="quiet" icon={Wallet} onClick={() => setAdding('loan')} data-act="add-loan">سلفة / قرض</Button></>} />
    {act.banner}
    <div className="adm-pagetabs"><Tabs label="النوع" value={tab} onChange={t => { setTab(t); setSt('pending') }} items={[{ key: 'adj', label: 'المكافآت والخصومات', count: adj.data?.filter(x => x.status === 'pending').length }, { key: 'loan', label: 'السلف والقروض', count: loans.data?.filter(x => x.status === 'pending').length }]} /></div>
    <ListCard tabs={<StatusTabs label="الحالة" value={st} onChange={setSt} items={tabsItems} />}
      toolbar={<Toolbar end={<><ExportButton title={tab === 'adj' ? 'المكافآت والخصومات' : 'السلف والقروض'} path={tab === 'adj' ? '/api/payroll/adjustments' : '/api/payroll/loans'} columns={xcols(cols)} only={shown.map(x => x.id)} /><span className="sub"><b className="num">{shown.length}</b> سجل</span></>}>{null}</Toolbar>}>
      <DataTable columns={cols} rows={list ? shown : undefined} rowKey={x => x.id} loading={tab === 'adj' ? adj.isLoading : loans.isLoading} rowAttrs={x => ({ 'data-id': x.id })}
        onRowClick={tab === 'loan' ? x => setLoan(x.id) : undefined} empty="لا سجلات." />
    </ListCard>
    {adding === 'adj' && <AdjustmentForm onClose={() => setAdding(null)} />}
    {adding === 'loan' && <LoanForm onClose={() => setAdding(null)} />}
    {loan && <LoanModal id={loan} onClose={() => setLoan(null)} />}
    <NoteModal open={!!rejecting} title={rejecting?.title ?? ''} label="سبب الرفض" confirm="رفض" required danger busy={act.busy} onClose={() => setRejecting(null)}
      onSubmit={n => act.run(async () => { await post(rejecting!.path, { note: n }); setRejecting(null) }, 'رُفض.')} />
  </>
}

function AdjustmentForm({ onClose }: { onClose: () => void }) {
  const act = useAction()
  const [month, setMonth] = useState(ksaToday().slice(0, 7))
  return <Modal open onClose={onClose} title="مكافأة أو خصم أو جزاء" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-adj" loading={act.busy} data-act="save-adjustment">حفظ</Button></>}>
    {act.banner}
    <form id="hr-adj" className="hr-form one" onSubmit={ev => { ev.preventDefault(); const [y, m] = month.split('-').map(Number); const b = { ...formData(ev.currentTarget), year: y, month: m }
      act.run(async () => { await post('/api/payroll/adjustments', b); onClose() }, 'سُجّل وينتظر الاعتماد.') }}>
      <EmployeeSelect required />
      <Field label="النوع" required><select name="kind" required><option value="bonus">مكافأة</option><option value="incentive">حافز</option><option value="deduction">خصم</option><option value="fine">جزاء</option></select></Field>
      <Field label="شهر الراتب" required><Input type="month" value={month} onChange={e => setMonth(e.target.value)} required /></Field>
      <Field label="المبلغ" required><Num name="amount" required min={0.01} max={1000000} /></Field>
      <Field label="السبب" required><Textarea name="reason" required minLength={3} maxLength={300} rows={2} /></Field>
    </form>
  </Modal>
}

function LoanForm({ onClose }: { onClose: () => void }) {
  const act = useAction()
  const [start, setStart] = useState(ksaToday().slice(0, 7))
  return <Modal open onClose={onClose} title="سلفة أو قرض" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="hr-loan" loading={act.busy} data-act="save-loan">حفظ</Button></>}>
    {act.banner}
    <form id="hr-loan" className="hr-form one" onSubmit={ev => { ev.preventDefault(); const [y, m] = start.split('-').map(Number); const b = { ...formData(ev.currentTarget), startYear: y, startMonth: m }
      act.run(async () => { await post('/api/payroll/loans', b); onClose() }, 'سُجّلت وتنتظر الاعتماد.') }}>
      <EmployeeSelect required />
      <Field label="النوع" required><select name="kind" required><option value="advance">سلفة (حتى 12 قسطًا)</option><option value="loan">قرض</option></select></Field>
      <Field label="المبلغ" required><Num name="amount" required min={1} max={2000000} /></Field>
      <Field label="عدد الأقساط" required><Input type="number" name="instalments" required min={1} max={60} defaultValue={3} /></Field>
      <Field label="أول قسط" required><Input type="month" value={start} min={ksaToday().slice(0, 7)} onChange={e => setStart(e.target.value)} required /></Field>
      <Field label="السبب" required><Textarea name="reason" required minLength={3} maxLength={300} rows={2} /></Field>
    </form>
  </Modal>
}

function LoanModal({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['payroll-loan', id], queryFn: () => api<R>(`/api/payroll/loans/${id}`) })
  const d = q.data
  return <Modal open onClose={onClose} width={560} title={d ? `${d.loan.no} — ${d.employee?.name}` : 'السلفة'} actions={<Button variant="quiet" onClick={onClose}>إغلاق</Button>}>
    {d && <>
      <FactList items={[{ k: 'المبلغ', v: <Money v={d.loan.amount} strong /> }, { k: 'الحالة', v: <StateBadge tone={LOAN_TONE[d.loan.status] ?? 'neutral'}>{d.loan.statusLabel}</StateBadge> }, { k: 'السبب', v: d.loan.reason }, d.loan.decisionNote && { k: 'ملاحظة القرار', v: d.loan.decisionNote }]} />
      <table className="hr-items-t"><thead><tr><th>#</th><th>الشهر</th><th className="num">القسط</th><th className="num">المخصوم</th><th>المسير</th></tr></thead>
        <tbody>{d.instalments.map((i: R) => <tr key={i.id}><td className="num">{i.seq}</td><td className="num">{i.period}</td><td className="num">{sar(i.amount)}</td><td className="num">{sar(i.deducted)}</td><td className="num">{i.run ?? (i.status === 'deducted' ? 'المخالصة' : '—')}</td></tr>)}</tbody></table>
      {d.instalments.length === 0 && <p className="sub">يُجدول السداد عند الاعتماد.</p>}
    </>}
  </Modal>
}

// ───────────── end of service ─────────────

export function Eos({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const [sp] = useSearchParams()
  const [st, setSt] = useState('')
  const [adding, setAdding] = useState(!!sp.get('employee'))
  const [open, setOpen] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['hr-eos'], queryFn: () => api<{ reasons: { key: string; label: string }[]; rows: R[] }>('/api/hr/eos'), enabled: c.pay })
  if (!c.pay) return <NoAccess />
  const rows = (q.data?.rows ?? []).filter(x => !st || x.status === st)
  const cnt = (s: string) => (q.data?.rows ?? []).filter(x => x.status === s).length
  const cols: Column<R>[] = [
    { key: 'e', header: 'الموظف', sm: 'lead', render: x => <CellText main={<Link to={`/hr/employees/${x.employeeId}`} onClick={e => e.stopPropagation()}>{x.employee}</Link>} sub={<span className="num">{x.no} · {x.empNo}</span>} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'empNo', label: 'الرقم الوظيفي' }, { path: 'employee', label: 'الموظف' }] },
    { key: 'r', header: 'السبب', render: x => <CellText main={x.reasonLabel} sub={<span className="num">آخر يوم {x.lastDay}</span>} />, x: [{ path: 'reasonLabel', label: 'السبب' }, { path: 'lastDay', label: 'آخر يوم', type: 'date' }] },
    { key: 'y', header: 'الخدمة', num: true, sm: 'hide', render: x => `${num(x.serviceYears, 2)} سنة`, x: { path: 'serviceYears', label: 'سنوات الخدمة', type: 'number' } },
    { key: 'g', header: 'المكافأة', num: true, sm: 'hide', render: x => <Money v={x.gratuity} />, x: [{ path: 'gratuity', label: 'المكافأة', type: 'money' }, { path: 'leaveAmount', label: 'بدل الإجازات', type: 'money' }, { path: 'loanBalance', label: 'السلف', type: 'money' }] },
    { key: 'n', header: 'الصافي', num: true, render: x => <Money v={x.net} strong />, x: { path: 'net', label: 'الصافي', type: 'money', sum: true } },
    { key: 's', header: 'الحالة', render: x => <StateBadge tone={EOS_TONE[x.status] ?? 'neutral'} status={x.status}>{x.statusLabel}</StateBadge>, x: { path: 'statusLabel', label: 'الحالة' } },
  ]
  return <>
    <PageHeader title="نهاية الخدمة" icon={Award} subtitle="مكافأة نهاية الخدمة حسب سبب الانتهاء (المواد 84 و85 و87)، وبدل رصيد الإجازات، واسترداد السلف، في مخالصة يعدّها مُعدّ الرواتب ويعتمدها غيره ثم تُصرف."
      actions={c.prepare && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)} data-act="new-eos">مخالصة جديدة</Button>} />
    {act.banner}
    <ListCard tabs={<StatusTabs label="الحالة" value={st} onChange={setSt} items={[{ key: '', label: 'الكل', count: q.data?.rows.length ?? 0 }, { key: 'draft', label: 'مسودة', count: cnt('draft') }, { key: 'approved', label: 'معتمدة', count: cnt('approved'), tone: 'warn' }, { key: 'paid', label: 'مصروفة', count: cnt('paid') }]} />}
      toolbar={<Toolbar end={<><ExportButton title="مخالصات نهاية الخدمة" path="/api/hr/eos" rows="rows" columns={xcols(cols)} only={rows.map(x => x.id)} /><span className="sub"><b className="num">{rows.length}</b> مخالصة</span></>}>{null}</Toolbar>}>
      <DataTable columns={cols} rows={q.data ? rows : undefined} rowKey={x => x.id} loading={q.isLoading} error={q.error} onRowClick={x => setOpen(x.id)} rowAttrs={x => ({ 'data-id': x.id, 'data-no': x.no })} empty="لا مخالصات." />
    </ListCard>
    {adding && <EosForm reasons={q.data?.reasons ?? []} employee={sp.get('employee') ?? ''} onClose={() => setAdding(false)} onSaved={id => { setAdding(false); setOpen(id) }} />}
    {open && <EosModal id={open} me={me} onClose={() => setOpen(null)} />}
  </>
}

function EosFigures({ s }: { s: R }) {
  return <>
    <FactList items={[
      { k: 'المباشرة → آخر يوم', v: <span className="num">{s.hireDate} → {s.lastDay}</span> }, { k: 'مدة الخدمة', v: <span className="num">{num(s.serviceYears, 2)} سنة ({s.serviceDays} يومًا)</span> },
      { k: 'الأجر المعتمد للحساب', v: <Money v={s.monthlyWage} /> }, { k: 'المكافأة الكاملة', v: <Money v={s.gratuityFull} /> }, { k: 'النسبة المستحقة', v: `${num(s.factor * 100, 1)}٪` },
      { k: 'مكافأة نهاية الخدمة', v: <Money v={s.gratuity} strong /> }, { k: `بدل رصيد الإجازة (${num(s.leaveDays)} يوم)`, v: <Money v={s.leaveAmount} /> },
      { k: 'إضافات أخرى', v: <Money v={s.otherAdditions} /> }, { k: 'السلف المتبقية', v: <Money v={-s.loanBalance} /> }, { k: 'خصومات أخرى', v: <Money v={-s.otherDeductions} /> },
      { k: 'الصافي المستحق', v: <Money v={s.net} strong /> },
    ]} />
    <p className="sub">{s.explanation}</p>
  </>
}

function EosForm({ reasons, employee, onClose, onSaved }: { reasons: { key: string; label: string }[]; employee: string; onClose: () => void; onSaved: (id: string) => void }) {
  const act = useAction()
  const [emp, setEmp] = useState(employee)
  const [reason, setReason] = useState('resignation')
  const [lastDay, setLastDay] = useState(ksaToday())
  const [add, setAdd] = useState(0)
  const [ded, setDed] = useState(0)
  const [note, setNote] = useState('')
  const [pv, setPv] = useState<{ ok?: R; err?: string } | null>(null)
  useEffect(() => {
    if (!emp || !lastDay) { setPv(null); return }
    let live = true
    api<R>(`/api/hr/eos/preview?employeeId=${emp}&reason=${reason}&lastDay=${lastDay}`).then(r => live && setPv({ ok: r }), e => live && setPv({ err: (e as Error).message }))
    return () => { live = false }
  }, [emp, reason, lastDay])
  return <Modal open onClose={onClose} width={620} title="مخالصة نهاية خدمة" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button>
    <Button variant="primary" loading={act.busy} disabled={!emp} data-act="save-eos" onClick={() => act.run(async () => { const r = await post<R>('/api/hr/eos', { employeeId: emp, reason, lastDay, otherAdditions: add, otherDeductions: ded, note: note || undefined }); onSaved(r.id) }, 'حُفظت المخالصة مسودة.')}>حفظ مسودة</Button></>}>
    {act.banner}
    <div className="hr-form">
      <EmployeeSelect value={emp} onChange={setEmp} required />
      <Field label="سبب انتهاء الخدمة" required><select value={reason} onChange={e => setReason(e.target.value)}>{reasons.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select></Field>
      <Field label="آخر يوم عمل" required><Input type="date" value={lastDay} onChange={e => setLastDay(e.target.value)} required /></Field>
      <Field label="إضافات أخرى"><Num value={add} onChange={e => setAdd(Number(e.target.value) || 0)} /></Field>
      <Field label="خصومات أخرى"><Num value={ded} onChange={e => setDed(Number(e.target.value) || 0)} /></Field>
      <Field label="ملاحظة"><Input value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></Field>
    </div>
    {pv?.err && <Alert tone="warn">{pv.err}</Alert>}
    {pv?.ok && <Card title="المعاينة" sub="قبل الإضافات والخصومات الأخرى"><EosFigures s={pv.ok} /></Card>}
  </Modal>
}

function EosModal({ id, me, onClose }: { id: string; me?: Me; onClose: () => void }) {
  const c = hrCan(me)
  const act = useAction()
  const [paying, setPaying] = useState(false)
  const q = useQuery({ queryKey: ['hr-eos', id], queryFn: () => api<R>(`/api/hr/eos/${id}`) })
  const s = q.data
  return <Modal open onClose={onClose} width={620} title={s ? `${s.no} — ${s.employee.name}` : 'المخالصة'} actions={<><Button variant="quiet" onClick={onClose}>إغلاق</Button>
    {s && <Button variant="quiet" icon={FileText} onClick={() => act.run(() => download(`/api/hr/eos/${id}/pdf`), 'نُزّلت المخالصة.')}>PDF</Button>}
    {s?.status === 'draft' && c.approve && s.createdBy !== me?.id && <Button variant="primary" icon={BadgeCheck} loading={act.busy} data-act="approve-eos" onClick={() => act.run(() => post(`/api/hr/eos/${id}/approve`, {}), 'اعتُمدت المخالصة وانتهت خدمة الموظف.')}>اعتماد</Button>}
    {s?.status === 'approved' && c.payOut && <Button variant="primary" icon={Banknote} onClick={() => setPaying(true)} data-act="pay-eos">تسجيل الصرف</Button>}</>}>
    {act.banner}
    {s && <>
      <p><StateBadge tone={EOS_TONE[s.status] ?? 'neutral'} status={s.status}>{s.statusLabel}</StateBadge> {s.reasonLabel}{s.paymentRef ? ` · مرجع الصرف ${s.paymentRef}` : ''}</p>
      {s.status === 'draft' && s.createdBy === me?.id && <Alert tone="info">أعددت هذه المخالصة؛ يعتمدها شخص آخر لديه صلاحية اعتماد الرواتب.</Alert>}
      <EosFigures s={s} />
      {s.note && <p className="hr-note">{s.note}</p>}
    </>}
    {paying && <PayModal title="صرف المخالصة" busy={act.busy} onClose={() => setPaying(false)} onSubmit={b => act.run(async () => { await post(`/api/hr/eos/${id}/pay`, b); setPaying(false) }, 'سُجّل صرف المخالصة.')} />}
  </Modal>
}

// ───────────── settings ─────────────

const PCT = ['gosiEmployeeSaudi', 'gosiEmployerSaudi', 'gosiEmployeeNonSaudi', 'gosiEmployerNonSaudi', 'maxDeductionShare']

export function PayrollSettings({ me }: { me?: Me }) {
  const c = hrCan(me)
  const act = useAction()
  const q = useQuery({ queryKey: ['payroll-settings'], queryFn: () => api<{ policy: R; bankFormats: Record<string, string> }>('/api/payroll/settings'), enabled: c.pay })
  if (!c.pay) return <NoAccess />
  const p = q.data?.policy
  if (!p) return <div className="hr-loading">جارٍ التحميل…</div>
  const ro = !c.approve
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const b = formData(ev.currentTarget) as R
    for (const k of PCT) if (typeof b[k] === 'number') b[k] = Math.round(b[k] * 100) / 10000
    const holidays = String(b.holidays ?? '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [date, ...n] = l.split(/\s+/); return { date, name: n.join(' ') || 'عطلة رسمية' } })
    delete b.holidays
    for (const k of ['employerName', 'employerId', 'establishmentId', 'bankCode', 'employerIban']) b[k] ??= ''
    act.run(() => api('/api/payroll/settings', { method: 'PUT', body: JSON.stringify({ ...p, ...b, holidays }) }), 'حُفظت إعدادات الرواتب.')
  }
  const pct = (k: string, label: string) => <Field label={label}><Num name={k} defaultValue={Math.round(p[k] * 10000) / 100} max={100} disabled={ro} /></Field>
  return <>
    <PageHeader title="إعدادات الرواتب" icon={Settings2} crumbs={[{ label: 'الرواتب', to: '/hr/payroll' }, { label: 'الإعدادات' }]}
      subtitle="القيم الافتراضية مأخوذة من نظام العمل ونظام التأمينات الاجتماعية كما فُهمت وقت الإعداد، وتحتاج مراجعة الموارد البشرية والشؤون القانونية قبل التشغيل. يعدّلها من لديه صلاحية اعتماد الرواتب."
      actions={!ro && <Button variant="primary" type="submit" form="hr-policy" loading={act.busy} data-act="save-settings">حفظ</Button>} />
    {act.banner}
    {ro && <Alert tone="info">للعرض فقط: التعديل لمن لديه «اعتماد الرواتب: تعديل».</Alert>}
    <form id="hr-policy" className="hr-form" onSubmit={submit}>
      <fieldset><legend>التأمينات الاجتماعية (٪)</legend>
        {pct('gosiEmployeeSaudi', 'حصة الموظف السعودي')}{pct('gosiEmployerSaudi', 'حصة المنشأة عن السعودي')}{pct('gosiEmployeeNonSaudi', 'حصة الموظف غير السعودي')}{pct('gosiEmployerNonSaudi', 'حصة المنشأة عن غير السعودي')}
        <Field label="الحد الأدنى لأجر الاشتراك"><Num name="gosiMinBase" defaultValue={p.gosiMinBase} disabled={ro} /></Field>
        <Field label="الحد الأعلى لأجر الاشتراك"><Num name="gosiMaxBase" defaultValue={p.gosiMaxBase} disabled={ro} /></Field>
        <label className="hr-check"><input type="checkbox" name="gosiIncludesHousing" defaultChecked={p.gosiIncludesHousing} disabled={ro} /> أجر الاشتراك يشمل بدل السكن</label>
      </fieldset>
      <fieldset><legend>الأجر والدوام</legend>
        <Field label="أيام الشهر لحساب الأجر اليومي"><Input type="number" name="daysPerMonth" defaultValue={p.daysPerMonth} min={28} max={31} disabled={ro} /></Field>
        <Field label="ساعات اليوم"><Input type="number" name="hoursPerDay" defaultValue={p.hoursPerDay} min={1} max={12} disabled={ro} /></Field>
        <Field label="العمل الإضافي"><select name="overtimeMethod" defaultValue={p.overtimeMethod} disabled={ro}><option value="law">أجر الساعة + 50٪ من الأساسي (المادة 107)</option><option value="basic150">150٪ من أجر الساعة الأساسي</option></select></Field>
        {pct('maxDeductionShare', 'الحد الأعلى للاستقطاع من الأجر')}
        <label className="hr-check"><input type="checkbox" name="deductLateness" defaultChecked={p.deductLateness} disabled={ro} /> خصم دقائق التأخير</label>
      </fieldset>
      <fieldset><legend>الإجازات ونهاية الخدمة</legend>
        <Field label="الإجازة السنوية (يوم)"><Input type="number" name="annualLeaveDays" defaultValue={p.annualLeaveDays} min={21} max={60} disabled={ro} /></Field>
        <Field label="بعد سنوات الخدمة"><Input type="number" name="seniorAfterYears" defaultValue={p.seniorAfterYears} min={1} max={40} disabled={ro} /></Field>
        <Field label="الإجازة السنوية بعدها (يوم)"><Input type="number" name="annualLeaveSeniorDays" defaultValue={p.annualLeaveSeniorDays} min={21} max={60} disabled={ro} /></Field>
        <Field label="أجر المكافأة وبدل الإجازة"><select name="gratuityWage" defaultValue={p.gratuityWage} disabled={ro}><option value="total">الأجر الفعلي كاملًا (المادة 2)</option><option value="basicHousing">الأساسي + السكن</option></select></Field>
        <label className="hr-check"><input type="checkbox" name="leaveCalendarDays" defaultChecked={p.leaveCalendarDays} disabled={ro} /> تُحسب الإجازة بالأيام التقويمية</label>
        <Field label="العطل الرسمية (سطر لكل يوم: التاريخ ثم الاسم)"><Textarea name="holidays" rows={4} dir="auto" disabled={ro} defaultValue={(p.holidays ?? []).map((h: R) => `${h.date} ${h.name}`).join('\n')} placeholder="2026-09-23 اليوم الوطني" /></Field>
      </fieldset>
      <fieldset><legend>ملف تحويل الرواتب</legend>
        <Field label="الصيغة"><select name="bankFormat" defaultValue={p.bankFormat} disabled={ro}>{Object.entries(q.data!.bankFormats).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="اسم المنشأة"><Input name="employerName" defaultValue={p.employerName} maxLength={120} disabled={ro} /></Field>
        <Field label="رقم المنشأة (وزارة الموارد البشرية)"><Input name="employerId" defaultValue={p.employerId} maxLength={40} disabled={ro} /></Field>
        <Field label="رقم الاشتراك في التأمينات"><Input name="establishmentId" defaultValue={p.establishmentId} maxLength={40} disabled={ro} /></Field>
        <Field label="رمز البنك"><Input name="bankCode" defaultValue={p.bankCode} maxLength={20} disabled={ro} /></Field>
        <Field label="آيبان حساب المنشأة"><Input name="employerIban" defaultValue={p.employerIban} maxLength={34} dir="ltr" disabled={ro} /></Field>
        <p className="sub">يُؤكد قالب كل بنك معه قبل أول تحويل (docs/HR.md).</p>
      </fieldset>
    </form>
  </>
}
