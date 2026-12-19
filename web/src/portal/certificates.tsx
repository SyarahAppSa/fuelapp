// Contractor portal «المستخلصات»: certificates of the contractor's contracts once sent for review, read-only — the same lines, totals
// (approved / pending / before and after change orders) and approval trail as the office page (pages/Projects.tsx), never a decide button.
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, ClipboardCheck, HardHat, History } from 'lucide-react'
import { api } from '../api'
import {
  AsidePanel, Badge, Card, CellText, Collapsible, DataTable, DetailLayout, EmptyState, FactList, ListCard, PageHeader, StatStrip, StatTile, StatusTabs,
  shortDate, type Column, type Tone,
} from '../ds'
import { money, qty3 } from './common'
import '../pages/projects.css'

interface Totals { claimed: number; approved: number; pending: number; underReview: number; returned: number; notSent: number; beforeChanges: number; changeOrders: number; afterChanges: number; approvedChangeOrders: number }
interface CertSummary {
  id: string; no: string; contractId: string; contractNo?: string; contractTitle?: string; customer?: string; periodFrom: string; periodTo: string; status: string; statusLabel: string
  reviewerName?: string; reviewerOrg?: string; notes?: string; createdAt: string; createdBy?: string; submittedAt?: string
  lines: number; approvedLines: number; returnedLines: number; reviewLines: number; totals: Totals
}
interface TrailEvent { at: string; action: string; note?: string; qty?: number; amount?: number; by: string; onBehalfOf?: string; line?: string }
interface CertLine {
  id: string; kind: 'Trip' | 'ChangeOrder'; ref: string; description: string; workDate?: string; qty: number; unitPrice: number; amount: number
  status: 'Draft' | 'Submitted' | 'Approved' | 'Returned'; statusLabel: string; approvedAmount?: number; returnReason?: string; correction?: string; linkedChangeOrderNo?: string
  round: number; decidedAt?: string; decidedBy?: string
}
interface ItemView { id: string; code: string; description: string; unitLabel: string; unitPrice: number; qty: number; approvedQty: number; remaining: number; overrun: number }
interface CertDetail { certificate: CertSummary; contract: { id: string; no: string; title: string; customerName: string }; submittedBy?: string; groups: { item: ItemView; lines: CertLine[]; totals: Totals }[]; trail: TrailEvent[] }

const CERT_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Returned: 'crit', PartiallyApproved: 'info', Approved: 'ok' }
const LINE_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Returned: 'crit', Approved: 'ok' }
const Chip = ({ tone, value, children }: { tone: Tone; value: string; children: ReactNode }) => <Badge tone={tone} dot data-status={value}>{children}</Badge>
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v))

export function PortalCertificates() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['portal', 'certificates'], queryFn: () => api<CertSummary[]>('/api/portal/certificates') })
  const [status, setStatus] = useState('')
  const all = q.data ?? []
  const rows = all.filter(r => !status || r.status === status)
  const count = (s: string) => all.filter(r => r.status === s).length
  const cols: Column<CertSummary>[] = [
    { key: 'no', header: 'المستخلص', sm: 'lead', render: r => <CellText main={<span className="num">{r.no}</span>} sub={`${r.contractNo ?? ''} · ${r.customer ?? ''}`} strong /> },
    { key: 'period', header: 'الفترة', render: r => <span className="num">{r.periodFrom} ← {r.periodTo}</span> },
    { key: 'rev', header: 'المراجع', render: r => <CellText main={r.reviewerName ?? '—'} sub={r.reviewerOrg} /> },
    { key: 'st', header: 'الحالة', render: r => <Chip tone={CERT_TONE[r.status] ?? 'neutral'} value={r.status}>{r.statusLabel}</Chip> },
    { key: 'lines', header: 'البنود', num: true, render: r => <span title="معتمد / الكل">{r.approvedLines}/{r.lines}</span> },
    { key: 'claimed', header: 'المطالب به', num: true, render: r => money(r.totals.claimed) },
    { key: 'approved', header: 'المعتمد', num: true, render: r => <b>{money(r.totals.approved)}</b> },
    { key: 'pending', header: 'المعلّق', num: true, render: r => money(r.totals.pending) },
  ]
  const label: Record<string, string> = { Submitted: 'قيد المراجعة', Returned: 'مُعاد للاستكمال', PartiallyApproved: 'معتمد جزئيًا', Approved: 'معتمد' }
  return (
    <>
      <PageHeader title="المستخلصات" icon={ClipboardCheck} subtitle="مستخلصات عقود مواقعك بعد إرسالها للمراجعة: ما اعتُمد، وما بقي معلّقًا وسببه، ومن اعتمد كل خطوة." />
      <ListCard data-list="certificates" tabs={<StatusTabs label="الحالة" value={status} onChange={setStatus}
        items={[{ key: '', label: 'الكل', count: all.length }, ...Object.entries(label).map(([k, v]) => ({ key: k, label: v, count: count(k) }))]} />}>
        <DataTable columns={cols} rows={q.data ? rows : undefined} rowKey={r => r.id} loading={q.isLoading} error={q.error}
          onRowClick={r => nav(`/portal/certificates/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no })}
          empty={<EmptyState icon={ClipboardCheck} title="لا توجد مستخلصات" text="يظهر المستخلص هنا بعد إرساله للمراجعة." />} />
      </ListCard>
    </>
  )
}

export function PortalCertificate() {
  const { id = '' } = useParams()
  const q = useQuery({ queryKey: ['portal', 'certificate', id], queryFn: () => api<CertDetail>(`/api/portal/certificates/${id}`) })
  const crumbs = [{ label: 'المستخلصات', to: '/portal/certificates' }]
  if (q.isLoading) return <PageHeader title="المستخلص" icon={ClipboardCheck} crumbs={crumbs} />
  if (q.error || !q.data) return <><PageHeader title="المستخلص" icon={ClipboardCheck} crumbs={crumbs} /><div className="err" role="alert">{(q.error as Error)?.message}</div></>
  const d = q.data, c = d.certificate, t = c.totals
  const cols: Column<CertLine>[] = [
    { key: 'ref', header: 'التنفيذ', sm: 'lead', render: l => <CellText main={<span className="num">{l.ref}</span>} sub={l.kind === 'ChangeOrder' ? 'أمر تغيير' : l.workDate} /> },
    { key: 'desc', header: 'الوصف', wrap: true, sm: 'full', render: l => <div className="pj-desc">{l.description}
      {l.returnReason && <div className="pj-reason" data-reason>{l.status === 'Approved' ? 'ملاحظة الاعتماد: ' : 'سبب الإرجاع: '}{l.returnReason}</div>}
      {l.correction && <div className="pj-fix">الاستكمال: {l.correction}{l.linkedChangeOrderNo && <> · <span className="num">{l.linkedChangeOrderNo}</span></>}</div>}</div> },
    { key: 'qty', header: 'الكمية', num: true, render: l => qty3(l.qty) },
    { key: 'amount', header: 'المبلغ', num: true, render: l => money(l.amount) },
    { key: 'st', header: 'الحالة', render: l => <CellText main={<Chip tone={LINE_TONE[l.status] ?? 'neutral'} value={l.status}>{l.statusLabel}</Chip>} sub={l.decidedBy ? `${l.decidedBy} · ${shortDate(l.decidedAt)}` : l.round > 1 ? `الجولة ${l.round}` : undefined} /> },
    { key: 'ok', header: 'المعتمد', num: true, render: l => l.approvedAmount != null ? <b>{money(l.approvedAmount)}</b> : '—' },
  ]
  return (
    <div className="pj">
      <PageHeader title={`المستخلص ${c.no}`} icon={ClipboardCheck} crumbs={crumbs} chips={<Chip tone={CERT_TONE[c.status] ?? 'neutral'} value={c.status}>{c.statusLabel}</Chip>}
        subtitle={<>العقد <span className="num">{d.contract.no}</span> · {d.contract.title} · {d.contract.customerName} · الفترة <span className="num">{c.periodFrom} ← {c.periodTo}</span></>} />
      <StatStrip label="مبالغ المستخلص" min={160}>
        <StatTile label="المطالب به" value={money(t.claimed)} unit="ر.س" sub={`${c.approvedLines} معتمد من ${c.lines} بندًا`} data-total="claimed" />
        <StatTile label="المعتمد" value={money(t.approved)} unit="ر.س" tone="ok" icon={CircleCheck} data-total="approved" />
        <StatTile label="المعلّق" value={money(t.pending)} unit="ر.س" tone={t.pending > 0 ? 'warn' : ''} sub={`قيد المراجعة ${money(t.underReview)} · مُعاد ${money(t.returned)}`} data-total="pending" />
        <StatTile label="قبل أوامر التغيير" value={money(t.beforeChanges)} unit="ر.س" data-total="before" />
        <StatTile label="بعد أوامر التغيير" value={money(t.afterChanges)} unit="ر.س" tone="info" sub={`أوامر التغيير ${signed(t.changeOrders)}`} data-total="after" />
      </StatStrip>
      <DetailLayout
        main={<>
          {d.groups.map(g => (
            <Card key={g.item.id} flush title={`${g.item.code} — ${g.item.description}`} icon={HardHat} data-item={g.item.code}
              sub={<span className="pj-itemsub">{g.item.unitLabel} × <span className="num">{money(g.item.unitPrice)}</span> · المتعاقد <span className="num">{qty3(g.item.qty)}</span> · المعتمد حتى الآن <b className="num">{qty3(g.item.approvedQty)}</b> · المتبقي <b className="num">{qty3(g.item.remaining)}</b>{g.item.overrun > 0 && <Badge tone="warn">تجاوز {qty3(g.item.overrun)}</Badge>}</span>}>
              <DataTable columns={cols} rows={g.lines} rowKey={l => l.id} rowAttrs={l => ({ 'data-ref': l.ref, 'data-status': l.status })}
                rowClass={l => l.status === 'Returned' ? 'flag' : l.status === 'Submitted' ? 'warnrow' : undefined} />
              <div className="pj-gtot"><span>المطالب <b className="num">{money(g.totals.claimed)}</b></span><span>المعتمد <b className="num">{money(g.totals.approved)}</b></span><span>المعلّق <b className="num">{money(g.totals.pending)}</b></span></div>
            </Card>))}
          <Collapsible title="سجل الاعتماد" icon={History} count={d.trail.length} open>
            <ol className="pj-trail" aria-label="سجل الاعتماد">
              {d.trail.map((e, i) => <li key={i} data-action={e.action}>
                <span className="pj-trail-t num">{shortDate(e.at)}</span>
                <span><b>{e.action}</b>{e.line && <> · <span className="num">{e.line}</span></>}{e.amount != null && <> · <span className="num">{money(e.amount)}</span></>}
                  <span className="sub"> — {e.by}{e.onBehalfOf && ` عن ${e.onBehalfOf}`}</span>{e.note && <div className="sub">{e.note}</div>}</span>
              </li>)}
            </ol>
          </Collapsible>
        </>}
        aside={<>
          <AsidePanel title="المستخلص">
            <FactList items={[
              { k: 'العقد', v: <span className="num">{d.contract.no}</span> },
              { k: 'المراجع', v: c.reviewerName ? `${c.reviewerName}${c.reviewerOrg ? ` — ${c.reviewerOrg}` : ''}` : 'لم يُحدد' },
              !!c.submittedAt && { k: 'أُرسل', v: `${d.submittedBy ?? ''} · ${shortDate(c.submittedAt)}` },
              !!c.notes && { k: 'ملاحظات', v: c.notes },
            ]} />
          </AsidePanel>
          <AsidePanel title="الخلاصة">
            <FactList items={[
              { k: 'المعتمد', v: <b className="num" data-sum="approved">{money(t.approved)}</b> },
              { k: 'قيد المراجعة', v: <span className="num" data-sum="review">{money(t.underReview)}</span> },
              { k: 'مُعاد للاستكمال', v: <span className="num">{money(t.returned)}</span> },
              { k: 'قبل التغيير', v: <span className="num" data-sum="before">{money(t.beforeChanges)}</span> },
              { k: 'أوامر التغيير', v: <span className="num">{signed(t.changeOrders)}</span> },
              { k: 'بعد التغيير', v: <b className="num" data-sum="after">{money(t.afterChanges)}</b> },
            ]} />
          </AsidePanel>
        </>} />
    </div>
  )
}
