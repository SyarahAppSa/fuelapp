// Consultant portal «أوامر التغيير»: change orders of the contracts bound to the consultant's account once the contractor sends them —
// what changes (original → new), the price and schedule impact, the attached documents; the consultant approves or rejects (with a reason)
// as itself. Certificates are in ./certificates.tsx (consultant mode). Server: PortalController consultant/change-orders*.
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, FileText, GitCompareArrows, History, Paperclip, Undo2 } from 'lucide-react'
import { api, download, post } from '../api'
import {
  AsidePanel, Badge, Button, Card, CellText, Collapsible, DataTable, DateCell, DetailLayout, EmptyState, FactList, Field, ListCard, Modal, PageHeader, StatStrip, StatTile, StatusTabs,
  shortDate, useToast, type Column, type Tone, DocExport, ExportButton, Toolbar } from '../ds'
import type { ChangeOrder } from '../pages/Projects'
import { CO_FIELDS, CO_SHEETS, CO_STATUS, CO_X } from '../projectsX'
import { money } from './common'
import '../pages/projects.css'

const CO_TONE: Record<string, Tone> = { Draft: 'neutral', Submitted: 'warn', Approved: 'ok', Rejected: 'muted' }
const Chip = ({ tone, value, children }: { tone: Tone; value: string; children: ReactNode }) => <Badge tone={tone} dot data-status={value}>{children}</Badge>
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v))
const BASE = '/api/portal/consultant/change-orders'

export function ConsultantChangeOrders() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['portal', 'consultant', 'change-orders'], queryFn: () => api<ChangeOrder[]>(BASE) })
  const [status, setStatus] = useState('Submitted')
  const all = q.data ?? []
  const rows = all.filter(r => !status || r.status === status)
  const count = (s: string) => all.filter(r => r.status === s).length
  const cols: Column<ChangeOrder>[] = [
    { key: 'no', header: 'أمر التغيير', sm: 'lead', render: r => <CellText main={<span className="num">{r.no}</span>} sub={`${r.kindLabel} · ${r.contractNo ?? ''}`} strong /> },
    { key: 'ref', header: 'الرحلة / الطلب', render: r => <span className="num">{r.tripNo ?? r.orderNo ?? '—'}</span> },
    { key: 'chg', header: 'الأصل ← المعدّل', wrap: true, sm: 'full', render: r => <span className="pj-chg"><s>{r.originalValue}</s> ← <b>{r.newValue}</b></span> },
    { key: 'price', header: 'أثر السعر', num: true, render: r => signed(r.priceImpact) },
    { key: 'st', header: 'الحالة', render: r => <CellText main={<Chip tone={CO_TONE[r.status] ?? 'neutral'} value={r.status}>{r.statusLabel}</Chip>} sub={r.decidedBy} /> },
    { key: 'at', header: 'أُرسل', render: r => <DateCell iso={r.submittedAt ?? r.createdAt} /> },
  ]
  return (
    <>
      <PageHeader title="أوامر التغيير" icon={GitCompareArrows} subtitle="أوامر التغيير في العقود المسندة إليك: اعتمدها أو ارفضها مع السبب بعد مراجعة المرفقات." />
      <ListCard data-list="change-orders" toolbar={<Toolbar end={<ExportButton portal title="أوامر التغيير" path={BASE} columns={CO_X} where={status ? { eq: { status: [status] } } : undefined}
        filters={status ? `الحالة: ${CO_STATUS[status]}` : undefined} />}><span className="ds-count num">{rows.length} أمر</span></Toolbar>} tabs={<StatusTabs label="الحالة" value={status} onChange={setStatus} items={[
        { key: 'Submitted', label: 'بانتظار قرارك', count: count('Submitted'), tone: count('Submitted') ? 'warn' : undefined },
        { key: 'Approved', label: 'معتمد', count: count('Approved') }, { key: 'Rejected', label: 'مرفوض', count: count('Rejected') }, { key: '', label: 'الكل', count: all.length }]} />}>
        <DataTable columns={cols} rows={q.data ? rows : undefined} rowKey={r => r.id} loading={q.isLoading} error={q.error} rowAttrs={r => ({ 'data-no': r.no })}
          onRowClick={r => nav(`/portal/change-orders/${r.id}`)} empty={<EmptyState icon={GitCompareArrows} title="لا توجد أوامر تغيير" />} />
      </ListCard>
    </>
  )
}

interface Detail { changeOrder: ChangeOrder; files: { id: string; fileName: string; size: number; uploadedAt: string; by?: string }[]; history: { at: string; action: string; detail?: string; by?: string }[] }

export function ConsultantChangeOrder() {
  const { id = '' } = useParams()
  const toast = useToast()
  const q = useQuery({ queryKey: ['portal', 'consultant', 'change-order', id], queryFn: () => api<Detail>(`${BASE}/${id}`) })
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const crumbs = [{ label: 'أوامر التغيير', to: '/portal/change-orders' }]
  if (!q.data) return <><PageHeader title="أمر التغيير" icon={GitCompareArrows} crumbs={crumbs} />{q.error && <div className="err" role="alert">{(q.error as Error).message}</div>}</>
  const { changeOrder: c, files, history } = q.data
  const act = async (approve: boolean, note?: string) => {
    setBusy(true)
    try { await post(`${BASE}/${id}/${approve ? 'approve' : 'reject'}`, { note: note ?? null }); toast({ tone: 'ok', text: approve ? `اعتُمد ${c.no}` : `رُفض ${c.no}` }); q.refetch() }
    catch (e) { toast({ tone: 'crit', text: (e as Error).message }) } finally { setBusy(false) }
  }
  return (
    <div className="pj">
      <PageHeader title={`أمر التغيير ${c.no}`} icon={GitCompareArrows} crumbs={crumbs} chips={<Chip tone={CO_TONE[c.status] ?? 'neutral'} value={c.status}>{c.statusLabel}</Chip>} subtitle={c.title}
        actions={<>{c.status === 'Submitted' && <>
          <Button variant="primary" icon={CircleCheck} loading={busy} data-act="co-approve" onClick={() => act(true)}>اعتماد</Button>
          <Button icon={Undo2} data-act="co-reject" onClick={() => setRejecting(true)}>رفض</Button></>}
          <DocExport portal title="أمر التغيير" no={c.no} path={`${BASE}/${id}`} data={q.data} fields={CO_FIELDS} sheets={CO_SHEETS} date={c.createdAt} /></>} />
      <DetailLayout
        main={<>
          <Card title="التغيير" icon={GitCompareArrows}>
            <div className="pj-cmp" data-kind={c.kind}>
              <div><span className="sub">الأصل</span><b>{c.originalValue}</b></div>
              <span aria-hidden className="pj-arrow">←</span>
              <div><span className="sub">المعدّل</span><b>{c.newValue}</b></div>
            </div>
            <StatStrip label="أثر التغيير" min={150}>
              <StatTile label="أثر السعر" value={signed(c.priceImpact)} unit="ر.س" tone={c.priceImpact > 0 ? 'warn' : ''} />
              <StatTile label="أثر الموعد" value={c.scheduleDays != null ? `${c.scheduleDays > 0 ? '+' : ''}${c.scheduleDays}` : '—'} unit="يوم" sub={c.newDate ? `الموعد الجديد ${c.newDate}` : undefined} />
            </StatStrip>
            <p className="pj-reasonp"><b>السبب: </b>{c.reason}</p>
            {c.decisionNote && <div className="sub">ملاحظة القرار: {c.decisionNote}</div>}
          </Card>
          <Card title="المرفقات" icon={Paperclip}>
            {files.length === 0 ? <div className="sub">لا توجد مرفقات.</div> :
              <ul className="pj-files">{files.map(f => <li key={f.id}><FileText size={16} aria-hidden />
                <button type="button" className="linklike" onClick={() => download(`${BASE}/${id}/files/${f.id}`, f.fileName || 'file')}>{f.fileName || 'ملف'}</button>
                <span className="sub">{Math.ceil(f.size / 1024)} KB · {f.by} · {shortDate(f.uploadedAt)}</span></li>)}</ul>}
          </Card>
          <Collapsible title="السجل" icon={History} count={history.length}>
            <ol className="pj-trail">{history.map((h, i) => <li key={i}><span className="pj-trail-t num">{shortDate(h.at)}</span><span><b>{h.action}</b><span className="sub"> — {h.by}</span>{h.detail && <div className="sub">{h.detail}</div>}</span></li>)}</ol>
          </Collapsible>
        </>}
        aside={<AsidePanel title="البيانات">
          <FactList items={[
            { k: 'النوع', v: c.kindLabel },
            !!c.contractNo && { k: 'العقد', v: <span className="num">{c.contractNo}</span> },
            !!c.item && { k: 'بند العقد', v: c.item },
            !!c.tripNo && { k: 'الرحلة', v: <span className="num">{c.tripNo}</span> },
            !!c.submittedAt && { k: 'أرسله', v: `${c.submittedBy ?? ''} · ${shortDate(c.submittedAt)}` },
            !!c.decidedAt && { k: c.status === 'Rejected' ? 'رفضه' : 'اعتمده', v: <span data-decided-by>{c.decidedBy}{c.decidedRole === 'Consultant' ? ' (الاستشاري)' : ''} · {shortDate(c.decidedAt)}</span> },
          ]} />
        </AsidePanel>} />
      {rejecting && <RejectModal no={c.no} busy={busy} onClose={() => setRejecting(false)} onSubmit={note => { act(false, note); setRejecting(false) }} />}
    </div>
  )
}

function RejectModal({ no, busy, onClose, onSubmit }: { no: string; busy: boolean; onClose: () => void; onSubmit: (note: string) => void }) {
  const [v, setV] = useState('')
  return <Modal open onClose={onClose} title={`رفض ${no}`} width={480}
    actions={<><Button variant="primary" loading={busy} disabled={!v.trim()} data-act="confirm-reject" onClick={() => onSubmit(v.trim())}>رفض</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <Field label="سبب الرفض" required><textarea name="note" rows={3} maxLength={1000} value={v} onChange={e => setV(e.target.value)} /></Field>
  </Modal>
}
