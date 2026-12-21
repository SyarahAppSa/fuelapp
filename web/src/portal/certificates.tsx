// Portal «المستخلصات», two readers:
//  - the contractor: certificates of its sites' contracts once sent for review, read-only (lines, totals, approval trail, Excel);
//  - the consultant («استشاري»): certificates of the contracts bound to its account — it approves, partly approves or returns each line under review
//    itself (recorded as the consultant's account, never «on behalf»), and downloads the Excel. Server: PortalController (consultant/*).
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, ClipboardCheck, HardHat, History, ListChecks, Undo2 } from 'lucide-react'
import { api, post } from '../api'
import {
  AsidePanel, Badge, Button, Card, CellText, Collapsible, DataTable, DetailLayout, EmptyState, FactList, Field, ListCard, Modal, PageHeader, StatStrip, StatTile, StatusTabs,
  shortDate, useToast, type Column, type Tone, DocExport, ExportButton, Toolbar } from '../ds'
import { money, qty3 } from './common'
import { CERT_FIELDS, CERT_SHEETS, CERT_X } from '../projectsX'
import '../pages/projects.css'

interface Totals { claimed: number; approved: number; pending: number; underReview: number; returned: number; notSent: number; beforeChanges: number; changeOrders: number; afterChanges: number; approvedChangeOrders: number }
interface CertSummary {
  id: string; no: string; contractId: string; contractNo?: string; contractTitle?: string; customer?: string; periodFrom: string; periodTo: string; status: string; statusLabel: string
  reviewerName?: string; reviewerOrg?: string; notes?: string; createdAt: string; createdBy?: string; submittedAt?: string
  lines: number; approvedLines: number; returnedLines: number; reviewLines: number; totals: Totals
  invoice?: { no: string; statusLabel: string; total: number } | null
}
interface TrailEvent { at: string; action: string; note?: string; qty?: number; amount?: number; by: string; onBehalfOf?: string; byRole?: string; line?: string }
interface CertLine {
  id: string; kind: 'Trip' | 'ChangeOrder' | 'Progress'; ref: string; description: string; workDate?: string; qty: number; unitPrice: number; amount: number
  status: 'Draft' | 'Submitted' | 'Approved' | 'Returned'; statusLabel: string; approvedAmount?: number; returnReason?: string; correction?: string; linkedChangeOrderNo?: string
  round: number; decidedAt?: string; decidedBy?: string; decidedRole?: string
}
interface ItemView { id: string; code: string; description: string; unit: string; unitLabel: string; unitPrice: number; qty: number; value: number; approvedQty: number; remaining: number; overrun: number; progress?: number | null; progressCap?: number | null }
interface CertDetail { certificate: CertSummary; contract: { id: string; no: string; title: string; customerName: string }; submittedBy?: string; groups: { item: ItemView; lines: CertLine[]; totals: Totals }[]; trail: TrailEvent[] }

const CERT_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Returned: 'crit', PartiallyApproved: 'info', Approved: 'ok' }
const LINE_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Returned: 'crit', Approved: 'ok' }
const Chip = ({ tone, value, children }: { tone: Tone; value: string; children: ReactNode }) => <Badge tone={tone} dot data-status={value}>{children}</Badge>
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v))
const who = (role?: string, onBehalfOf?: string) => role === 'Consultant' ? ' (الاستشاري)' : onBehalfOf ? ` عن ${onBehalfOf}` : ''
const prog = (i: ItemView, v?: number | null) => v == null ? '—' : i.unit === 'Lump' ? `${qty3(v)}%` : `${qty3(v)} ${i.unitLabel}`

export function PortalCertificates({ consultant = false }: { consultant?: boolean }) {
  const nav = useNavigate()
  const base = consultant ? '/api/portal/consultant/certificates' : '/api/portal/certificates'
  const q = useQuery({ queryKey: ['portal', 'certificates', consultant], queryFn: () => api<CertSummary[]>(base) })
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
      <PageHeader title="المستخلصات" icon={ClipboardCheck} subtitle={consultant
        ? 'مستخلصات العقود المسندة إليك للمراجعة: اعتمد كل بند أو أعده للمقاول مع السبب.'
        : 'مستخلصات عقود مواقعك بعد إرسالها للمراجعة: ما اعتُمد، وما بقي معلّقًا وسببه، ومن اعتمد كل خطوة.'} />
      <ListCard data-list="certificates" toolbar={<Toolbar end={<ExportButton portal title="المستخلصات" path={base} columns={CERT_X} where={status ? { eq: { status: [status] } } : undefined}
        filters={status ? `الحالة: ${label[status]}` : undefined} />}><span className="ds-count num">{rows.length} مستخلص</span></Toolbar>} tabs={<StatusTabs label="الحالة" value={status} onChange={setStatus}
        items={[{ key: '', label: 'الكل', count: all.length }, ...Object.entries(label).map(([k, v]) => ({ key: k, label: v, count: count(k), tone: consultant && k === 'Submitted' && count(k) ? 'warn' as const : undefined }))]} />}>
        <DataTable columns={cols} rows={q.data ? rows : undefined} rowKey={r => r.id} loading={q.isLoading} error={q.error}
          onRowClick={r => nav(`/portal/${consultant ? 'review' : 'certificates'}/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no })}
          empty={<EmptyState icon={ClipboardCheck} title="لا توجد مستخلصات" text="يظهر المستخلص هنا بعد إرساله للمراجعة." />} />
      </ListCard>
    </>
  )
}

export function PortalCertificate({ consultant = false }: { consultant?: boolean }) {
  const { id = '' } = useParams()
  const toast = useToast()
  const base = consultant ? '/api/portal/consultant/certificates' : '/api/portal/certificates'
  const q = useQuery({ queryKey: ['portal', 'certificate', id, consultant], queryFn: () => api<CertDetail>(`${base}/${id}`) })
  const crumbs = [{ label: 'المستخلصات', to: consultant ? '/portal/review' : '/portal/certificates' }]
  const [busy, setBusy] = useState(false)
  const [returning, setReturning] = useState<CertLine | null>(null)
  const [partial, setPartial] = useState<CertLine | null>(null)
  const decide = async (lines: object[], ok: string) => {
    setBusy(true)
    try { await post(`${base}/${id}/decide`, { lines }); toast({ tone: 'ok', text: ok }); q.refetch() } catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  if (q.isLoading) return <PageHeader title="المستخلص" icon={ClipboardCheck} crumbs={crumbs} />
  if (q.error || !q.data) return <><PageHeader title="المستخلص" icon={ClipboardCheck} crumbs={crumbs} /><div className="err" role="alert">{(q.error as Error)?.message}</div></>
  const d = q.data, c = d.certificate, t = c.totals
  const review = consultant ? d.groups.flatMap(g => g.lines).filter(l => l.status === 'Submitted') : []
  const cols: Column<CertLine>[] = [
    { key: 'ref', header: 'التنفيذ', sm: 'lead', render: l => <CellText main={<span className="num">{l.ref}</span>} sub={l.kind === 'ChangeOrder' ? 'أمر تغيير' : l.kind === 'Progress' ? 'مطالبة إنجاز تراكمية' : l.workDate} /> },
    { key: 'desc', header: 'الوصف', wrap: true, sm: 'full', render: l => <div className="pj-desc">{l.description}
      {l.returnReason && <div className="pj-reason" data-reason>{l.status === 'Approved' ? 'ملاحظة الاعتماد: ' : 'سبب الإرجاع: '}{l.returnReason}</div>}
      {l.correction && <div className="pj-fix">الاستكمال: {l.correction}{l.linkedChangeOrderNo && <> · <span className="num">{l.linkedChangeOrderNo}</span></>}</div>}</div> },
    { key: 'qty', header: 'الكمية', num: true, render: l => qty3(l.qty) },
    { key: 'amount', header: 'المبلغ', num: true, render: l => money(l.amount) },
    { key: 'st', header: 'الحالة', render: l => <CellText main={<Chip tone={LINE_TONE[l.status] ?? 'neutral'} value={l.status}>{l.statusLabel}</Chip>} sub={l.decidedBy ? `${l.decidedBy}${who(l.decidedRole)} · ${shortDate(l.decidedAt)}` : l.round > 1 ? `الجولة ${l.round}` : undefined} /> },
    { key: 'ok', header: 'المعتمد', num: true, render: l => l.approvedAmount != null ? <b>{money(l.approvedAmount)}</b> : '—' },
    ...(consultant ? [{ key: 'act', header: <span className="sr">قرار</span>, smLabel: 'قرار', render: (l: CertLine) => l.status === 'Submitted' ? <div className="pj-acts">
      <Button size="sm" variant="primary" icon={CircleCheck} data-act="approve" disabled={busy} onClick={() => decide([{ lineId: l.id, approve: true }], `اعتُمد ${l.ref}`)}>اعتماد</Button>
      <Button size="sm" icon={Undo2} data-act="return" onClick={() => setReturning(l)}>إعادة</Button>
      {l.qty > 1 && <Button size="sm" variant="quiet" data-act="partial" onClick={() => setPartial(l)}>جزئي</Button>}
    </div> : null }] : []),
  ]
  return (
    <div className="pj">
      <PageHeader title={`المستخلص ${c.no}`} icon={ClipboardCheck} crumbs={crumbs} chips={<Chip tone={CERT_TONE[c.status] ?? 'neutral'} value={c.status}>{c.statusLabel}</Chip>}
        subtitle={<>العقد <span className="num">{d.contract.no}</span> · {d.contract.title} · {d.contract.customerName} · الفترة <span className="num">{c.periodFrom} ← {c.periodTo}</span></>}
        actions={<>
          {review.length > 1 && <Button variant="primary" icon={ListChecks} loading={busy} data-act="approve-all" onClick={() => decide(review.map(l => ({ lineId: l.id, approve: true })), `اعتُمد ${review.length} بندًا`)}>اعتماد الكل ({review.length})</Button>}
          <DocExport portal title="المستخلص" no={c.no} path={`${base}/${id}`} href={`${base}/${id}/export`} pdf={`${base}/${id}/pdf`} data={d} fields={CERT_FIELDS} sheets={CERT_SHEETS} date={c.periodTo} />
        </>} />
      {consultant && review.length > 0 && <div className="pj-preview" data-review={review.length}>بانتظار قرارك: <b className="num">{review.length}</b> بندًا بقيمة <b className="num">{money(t.underReview)}</b> ر.س. يُسجَّل كل قرار باسم حسابك.</div>}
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
              sub={g.item.progress != null
                ? <span className="pj-itemsub">{g.item.unit === 'Lump' ? <>مقطوع بقيمة <span className="num">{money(g.item.value)}</span></> : <>{g.item.unitLabel} × <span className="num">{money(g.item.unitPrice)}</span></>} · الإنجاز المعتمد <b className="num">{prog(g.item, g.item.progress)}</b> من <span className="num">{prog(g.item, g.item.progressCap)}</span></span>
                : <span className="pj-itemsub">{g.item.unitLabel} × <span className="num">{money(g.item.unitPrice)}</span> · المتعاقد <span className="num">{qty3(g.item.qty)}</span> · المعتمد حتى الآن <b className="num">{qty3(g.item.approvedQty)}</b> · المتبقي <b className="num">{qty3(g.item.remaining)}</b>{g.item.overrun > 0 && <Badge tone="warn">تجاوز {qty3(g.item.overrun)}</Badge>}</span>}>
              <DataTable columns={cols} rows={g.lines} rowKey={l => l.id} rowAttrs={l => ({ 'data-ref': l.ref, 'data-status': l.status })}
                rowClass={l => l.status === 'Returned' ? 'flag' : l.status === 'Submitted' ? 'warnrow' : undefined} />
              <div className="pj-gtot"><span>المطالب <b className="num">{money(g.totals.claimed)}</b></span><span>المعتمد <b className="num">{money(g.totals.approved)}</b></span><span>المعلّق <b className="num">{money(g.totals.pending)}</b></span></div>
            </Card>))}
          <Collapsible title="سجل الاعتماد" icon={History} count={d.trail.length} open>
            <ol className="pj-trail" aria-label="سجل الاعتماد">
              {d.trail.map((e, i) => <li key={i} data-action={e.action}>
                <span className="pj-trail-t num">{shortDate(e.at)}</span>
                <span><b>{e.action}</b>{e.line && <> · <span className="num">{e.line}</span></>}{e.amount != null && <> · <span className="num">{money(e.amount)}</span></>}
                  <span className="sub"> — {e.by}{who(e.byRole, e.onBehalfOf)}</span>{e.note && <div className="sub">{e.note}</div>}</span>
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
              !!c.invoice && { k: 'الفاتورة', v: <span><span className="num">{c.invoice.no}</span> · {c.invoice.statusLabel} · <span className="num">{money(c.invoice.total)}</span></span> },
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
      {returning && <ReturnModal line={returning} busy={busy} onClose={() => setReturning(null)}
        onSubmit={reason => { decide([{ lineId: returning.id, approve: false, reason }], `أُعيد ${returning.ref} للمقاول`); setReturning(null) }} />}
      {partial && <PartialModal line={partial} busy={busy} onClose={() => setPartial(null)}
        onSubmit={(qty, reason) => { decide([{ lineId: partial.id, approve: true, approvedQty: qty, reason }], `اعتُمد ${partial.ref} جزئيًا`); setPartial(null) }} />}
    </div>
  )
}

function ReturnModal({ line, busy, onClose, onSubmit }: { line: CertLine; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [v, setV] = useState('')
  return <Modal open onClose={onClose} title={`إعادة ${line.ref} للمقاول`} width={480}
    actions={<><Button variant="primary" loading={busy} disabled={!v.trim()} data-act="confirm-return" onClick={() => onSubmit(v.trim())}>إعادة للاستكمال</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <Field label="سبب الإرجاع" required><textarea name="reason" rows={3} maxLength={1000} value={v} onChange={e => setV(e.target.value)} placeholder="ما الذي يلزم المقاول استكماله" /></Field>
  </Modal>
}

function PartialModal({ line, busy, onClose, onSubmit }: { line: CertLine; busy: boolean; onClose: () => void; onSubmit: (qty: number, reason: string) => void }) {
  const [qty, setQty] = useState(String(line.qty)); const [reason, setReason] = useState('')
  const n = Number(qty)
  return <Modal open onClose={onClose} title={`اعتماد ${line.ref} جزئيًا`} width={480}
    actions={<><Button variant="primary" loading={busy} disabled={!(n > 0 && n <= line.qty) || (n < line.qty && !reason.trim())} data-act="confirm-partial" onClick={() => onSubmit(n, reason.trim())}>اعتماد</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="ds-form-grid">
      <Field label={`المعتمد (من ${qty3(line.qty)})`} required><input type="number" name="approvedQty" min={0} max={line.qty} step="any" value={qty} onChange={e => setQty(e.target.value)} /></Field>
      <Field label="السبب" required={n < line.qty}><input name="reason" maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
    </div>
    <div className="sub">المبلغ المعتمد: <span className="num">{money(Math.round(n * line.unitPrice * 100) / 100)}</span></div>
  </Modal>
}
