// «أحداث الرواتب في الدفاتر»: كل حدث محاسبي من الموارد البشرية (استحقاق المسير، صرفه، السلف، مخالصات نهاية الخدمة) وقيده.
// يُرحّل الحدث تلقائيًا بنفس مفتاحه مرة واحدة؛ ما تعذّر ترحيله (المحاسبة متوقفة، فترة مقفلة، حساب غير مربوط) يبقى «بانتظار الدفاتر» ويُرحّل من هنا بالترتيب.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { UsersRound } from 'lucide-react'
import { api } from '../api'
import { Alert, Button, Card, DataTable, PageHeader, StatusTabs } from '../ds'
import { Amt, NotSetUp, StateBadge, postJson, useAcct, useRun, type R } from '../acct'

const EVENTS: Record<string, string> = { approved: 'استحقاق المسير', 'approval-reversed': 'عكس استحقاق المسير', paid: 'صرف', disbursed: 'صرف سلفة / قرض' }
const SOURCES: Record<string, string> = { payroll: 'مسير رواتب', loan: 'سلفة / قرض', eos: 'نهاية خدمة' }

export default function AcctPayroll() {
  const st = useAcct()
  const run = useRun()
  const [status, setStatus] = useState('')
  const q = useQuery({ queryKey: ['acct', 'payroll-events', status], enabled: !!st.data?.initialized, queryFn: () => api<R>(`/api/accounting/payroll-events${status ? `?status=${status}` : ''}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="أحداث الرواتب" icon={UsersRound} /><NotSetUp /></>
  const pending = q.data?.pending ?? 0
  return <>
    <PageHeader title="أحداث الرواتب في الدفاتر" icon={UsersRound} subtitle="استحقاق المسيرات وصرفها والسلف ونهاية الخدمة: يُرحّل كل حدث مرة واحدة بمفتاحه، بمراكز التكلفة (الإدارة، الفرع، المشروع، الشاحنة)."
      actions={st.can.post && pending > 0 && <Button variant="primary" loading={run.busy} onClick={() => run.run(async () => {
        const r = await postJson<R>('/api/accounting/payroll-events/post-pending')
        await q.refetch()
        if (r.problems?.length) throw new Error(`رُحّل ${r.posted}، وتوقف عند: ${r.problems.join(' ')}`)
      }, 'رُحّلت الأحداث المعلقة.')}>ترحيل المعلق ({pending})</Button>} />
    {run.banner}
    {pending > 0 && <Alert tone="warn">{pending} حدث بانتظار الدفاتر — غالبًا لأن الترحيل التلقائي متوقف، أو التاريخ قبل «بداية الترحيل»، أو الفترة مقفلة، أو حساب غير مربوط في «ربط الحسابات».</Alert>}
    <Card flush>
      <StatusTabs label="الحالة" value={status} onChange={setStatus} items={[{ key: '', label: 'الكل' }, { key: 'pending-gl', label: 'بانتظار الدفاتر', count: pending }, { key: 'posted', label: 'مرحّلة' }]} />
      <DataTable rows={q.data?.rows as R[] | undefined} rowKey={x => x.id} loading={q.isLoading} empty="لا أحداث رواتب بعد." rowAttrs={x => ({ 'data-hr-event': x.key, 'data-status': x.status })} columns={[
        { key: 'n', header: 'المصدر', sm: 'lead', render: x => <span className="sl-lane"><b className="num">{x.sourceNo}</b><span>{SOURCES[x.sourceType] ?? x.sourceType} · {EVENTS[x.event] ?? x.event}</span></span> },
        { key: 'd', header: 'التاريخ', render: x => <span className="num">{x.date}</span> },
        { key: 'm', header: 'البيان', wrap: true, render: x => x.memo },
        { key: 't', header: 'المبلغ', num: true, render: x => <Amt v={x.total} /> },
        { key: 's', header: 'الحالة', render: x => <StateBadge status={x.status === 'posted' ? 'Posted' : 'Pending'} label={x.statusLabel} /> },
        { key: 'e', header: 'القيد', render: x => x.entryNo ? <a className="num" href={`/accounting/journal?q=${encodeURIComponent(x.entryNo)}`}>{x.entryNo}</a> : '—' },
      ]} />
    </Card>
  </>
}
