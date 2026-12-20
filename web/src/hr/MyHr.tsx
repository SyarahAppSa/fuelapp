// «خدماتي» (self-service): my file summary, leave balances, leave requests, payslips (once the run is locked) and, for a manager,
// the team's pending leave requests. Any signed-in account linked to an employee file (docs/HR.md).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, Ban, CalendarPlus, FileText, UserRound, XCircle } from 'lucide-react'
import { api, download, post } from '../api'
import { useAction } from '../ui'
import { Alert, AsidePanel, Button, Card, CellText, DataTable, DetailLayout, EmptyState, FactList, Field, Input, Modal, PageHeader, Textarea } from '../ds'
import { LEAVE_STATUS, Money, NoteModal, StateBadge, ksaToday, num } from './common'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- API views read loosely
type R = Record<string, any>

export function MyHr() {
  const act = useAction()
  const [asking, setAsking] = useState(false)
  const [rejecting, setRejecting] = useState<R | null>(null)
  const q = useQuery({ queryKey: ['hr-self'], queryFn: () => api<R>('/api/hr/self') })
  const d = q.data
  if (q.error) return <Alert tone="crit" role="alert">{(q.error as Error).message}</Alert>
  if (!d) return <div className="hr-loading">جارٍ التحميل…</div>
  if (!d.linked) return <><PageHeader title="خدماتي" icon={UserRound} /><EmptyState title="حسابك غير مرتبط بملف موظف" text="اطلب من الموارد البشرية ربط حسابك بملفك الوظيفي لتقديم الإجازات والاطلاع على القسائم." /></>
  const e = d.employee
  return <>
    <PageHeader title="خدماتي" icon={UserRound} subtitle={`${e.name} · ${e.empNo} · ${e.jobTitle ?? ''} ${e.department ? '· ' + e.department : ''}`}
      actions={<Button variant="primary" icon={CalendarPlus} onClick={() => setAsking(true)} data-act="request-leave">طلب إجازة</Button>} />
    {act.banner}
    <DetailLayout main={<>
      {d.team.length > 0 && <Card flush title="طلبات فريقك بانتظار قرارك"><DataTable rows={d.team} rowKey={(x: R) => x.id} columns={[
        { key: 'e', header: 'الموظف', sm: 'lead', render: (x: R) => <CellText main={x.employee} sub={<span className="num">{x.no}</span>} /> },
        { key: 't', header: 'الإجازة', render: (x: R) => <CellText main={x.type} sub={<span className="num">{x.from} → {x.to} · {num(x.days)} يوم</span>} /> },
        { key: 'r', header: 'السبب', sm: 'hide', render: (x: R) => x.reason ?? '—' },
        { key: 'a', header: <span className="sr">قرار</span>, smLabel: 'قرار', sm: 'full', render: (x: R) => <span className="sl-actions">
          <Button size="sm" variant="primary" icon={BadgeCheck} loading={act.busy} data-act="team-approve" onClick={() => act.run(() => post(`/api/hr/leaves/${x.id}/approve`, {}), `اعتُمدت إجازة ${x.employee}.`)}>اعتماد</Button>
          <Button size="sm" variant="quiet" icon={Ban} onClick={() => setRejecting(x)}>رفض</Button></span> }]} /></Card>}
      <Card flush title="إجازاتي"><DataTable rows={d.leaves} rowKey={(x: R) => x.id} empty="لا طلبات." rowAttrs={(x: R) => ({ 'data-no': x.no })} columns={[
        { key: 't', header: 'الإجازة', sm: 'lead', render: (x: R) => <CellText main={x.type} sub={<span className="num">{x.no}</span>} /> },
        { key: 'p', header: 'الفترة', render: (x: R) => <CellText main={<span className="num">{x.from} → {x.to}</span>} sub={`${num(x.days)} يوم`} /> },
        { key: 's', header: 'الحالة', render: (x: R) => <span className="ds-stcell"><StateBadge tone={LEAVE_STATUS[x.status] ?? 'neutral'} status={x.status}>{x.statusLabel}</StateBadge>{x.decisionNote && <span className="ds-reason t-muted">{x.decisionNote}</span>}</span> },
        { key: 'a', header: <span className="sr">إجراء</span>, smLabel: 'إجراء', render: (x: R) => x.status === 'Pending' || (x.status === 'Approved' && x.from > ksaToday())
          ? <Button size="sm" variant="quiet" icon={XCircle} loading={act.busy} onClick={() => act.run(() => post(`/api/hr/self/leaves/${x.id}/cancel`, {}), 'أُلغي الطلب.')}>إلغاء</Button> : null }]} /></Card>
      <Card flush title="قسائم الرواتب" sub="تظهر القسيمة بعد إقفال مسير الشهر."><DataTable rows={d.payslips} rowKey={(x: R) => x.id} empty="لا قسائم بعد." columns={[
        { key: 'p', header: 'الشهر', sm: 'lead', render: (x: R) => <CellText main={x.period} sub={x.statusLabel} /> },
        { key: 'g', header: 'الإجمالي', num: true, sm: 'hide', render: (x: R) => <Money v={x.gross} /> }, { key: 'd', header: 'الخصومات', num: true, sm: 'hide', render: (x: R) => <Money v={x.totalDeductions} /> },
        { key: 'n', header: 'الصافي', num: true, render: (x: R) => <Money v={x.net} strong /> },
        { key: 'x', header: <span className="sr">قسيمة</span>, smLabel: 'قسيمة', render: (x: R) => <Button size="sm" variant="quiet" icon={FileText} data-act="my-payslip" onClick={() => act.run(() => download(`/api/hr/self/payslips/${x.id}/pdf`), 'نُزّلت القسيمة.')}>PDF</Button> }]} /></Card>
    </>} aside={<>
      <AsidePanel title="أرصدة الإجازات"><FactList items={d.balances.filter((b: R) => b.balance != null || b.taken > 0).map((b: R) => ({ k: b.name, v: <span className="num">{b.balance != null ? `${num(b.balance)} يوم` : `مأخوذ ${num(b.taken)}`}</span> }))} /></AsidePanel>
      <AsidePanel title="بياناتي"><FactList items={[{ k: 'تاريخ المباشرة', v: <span className="num">{e.hireDate}</span> }, { k: 'مدة الخدمة', v: `${num(e.serviceYears)} سنة` },
        { k: 'الهوية / الإقامة', v: <span className="num">{e.idNumber ?? '—'}{e.idExpiry ? ` · ${e.idExpiry}` : ''}</span> }, { k: 'الفرع', v: e.branch ?? '—' },
        { k: 'السلف المتبقية', v: <Money v={d.loanBalance} /> }]} /></AsidePanel>
    </>} />
    {asking && <SelfLeave types={d.types} balances={d.balances} onClose={() => setAsking(false)} />}
    <NoteModal open={!!rejecting} title={`رفض إجازة ${rejecting?.employee ?? ''}`} label="سبب الرفض" confirm="رفض" required danger busy={act.busy} onClose={() => setRejecting(null)}
      onSubmit={n => act.run(async () => { await post(`/api/hr/leaves/${rejecting!.id}/reject`, { note: n }); setRejecting(null) }, 'رُفض الطلب.')} />
  </>
}

function SelfLeave({ types, balances, onClose }: { types: R[]; balances: R[]; onClose: () => void }) {
  const act = useAction()
  const [typeId, setTypeId] = useState(types[0]?.id ?? '')
  const [from, setFrom] = useState(ksaToday())
  const [to, setTo] = useState(ksaToday())
  const [reason, setReason] = useState('')
  const t = types.find(x => x.id === typeId)
  const b = balances.find(x => x.code === t?.code)
  return <Modal open onClose={onClose} title="طلب إجازة" actions={<><Button variant="quiet" onClick={onClose}>إلغاء</Button>
    <Button variant="primary" loading={act.busy} data-act="send-leave" onClick={() => act.run(async () => { await post('/api/hr/self/leaves', { typeId, from, to, reason: reason || undefined }); onClose() }, 'أُرسل الطلب إلى مديرك والموارد البشرية.')}>إرسال</Button></>}>
    {act.banner}
    <div className="hr-form one">
      <Field label="النوع" required><select value={typeId} onChange={e => setTypeId(e.target.value)}>{types.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      {b?.balance != null && <p className="sub">الرصيد المتاح: <b className="num">{num(b.balance)}</b> يوم{t?.needsDocument ? ' · يلزم إرفاق مستند لدى الموارد البشرية' : ''}</p>}
      <Field label="من" required><Input type="date" value={from} onChange={e => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value) }} /></Field>
      <Field label="إلى" required><Input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></Field>
      <Field label="السبب"><Textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} /></Field>
    </div>
  </Modal>
}
