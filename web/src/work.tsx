// «لوحة عملي»: shared types and pieces — one action item with its inline actions, the next-owner chip (order hub, trip),
// and the order documents panel (the customer's purchase order that dispatch waits for).
import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Clock, ClipboardList, FileCheck, Fuel, HandCoins, IdCard, Package, Receipt, Route, Siren, Truck, UserRound, UserRoundCheck, ListTodo, FileText, CircleCheck, CircleX, Paperclip, ArrowLeft, type LucideIcon,
} from 'lucide-react'
import { api, blobUrl, can, ksa, post, upload, type Me } from './api'
import { useAction } from './ui'
import { Card } from './ds'

export interface WorkAction { key: string; label: string; kind: 'link' | 'post' | 'upload'; href: string; needsReason: boolean; reasonField?: string | null; param?: string | null }
export interface WorkItem {
  id: string; kind: string; kindLabel: string; title: string; reason: string; recordType: string; recordId: string; recordNo: string; link: string
  owner: string; ownerUser?: string | null; nextOwner?: string | null; dueAt?: string | null; overdue: boolean; severity: 'high' | 'medium' | 'low'
  relation: 'act' | 'follow'; followNote?: string | null; actions: WorkAction[]; at: string
}
export interface Inbox { total: number; act: number; follow: number; overdue: number; counts: Record<string, { label: string; total: number; act: number; overdue: number }>; items: WorkItem[]; at: string }
export interface FleetBlock { code: string; text: string; overridable: boolean; ref?: string; refId?: string; blocking: boolean; fixer: string; fixLink?: string; fixLabel?: string; canFix: boolean }
export interface FleetRow { kind: 'vehicle' | 'driver'; id: string; name: string; sub?: string; pairId?: string | null; pair?: string | null; ready: boolean; available: boolean; state: string; blocks: FleetBlock[]; info: string[]; link: string }
export interface Readiness { trucks: FleetRow[]; drivers: FleetRow[]; summary: { trucks: number; trucksReady: number; trucksBlocked: number; trucksBusy: number; drivers: number; driversReady: number; driversBlocked: number } }
export interface NextActor { role: string; action: string; user?: string | null }

export const SEV_LABEL = { high: 'عاجل', medium: 'مهم', low: 'عادي' } as const

/** The icon of an action-item kind (by its prefix), so the inbox reads at a glance. */
export function kindIcon(kind: string): LucideIcon {
  const k = kind.toLowerCase()
  if (k.startsWith('order')) return ClipboardList
  if (k.startsWith('truck') || k.startsWith('vehicle')) return Truck
  if (k.startsWith('driver')) return UserRound
  if (k.startsWith('custody') || k.startsWith('part')) return Package
  if (k.startsWith('fill')) return FileCheck
  if (k.startsWith('disruption') || k.includes('late')) return Siren
  if (k.startsWith('trip')) return Route
  if (k.startsWith('tank')) return Fuel
  if (k.startsWith('invoice')) return Receipt
  if (k.startsWith('charge')) return HandCoins
  if (k.startsWith('doc')) return IdCard
  return ListTodo
}

/** «الخطوة التالية»: who acts next on this record and what they do. */
export function NextActorChip({ next }: { next?: NextActor | null }) {
  if (!next) return null
  return <div className="next-actor" data-next-actor><ArrowLeft size={16} aria-hidden /><span>الخطوة التالية</span> <b>{next.role}{next.user ? ` (${next.user})` : ''}</b>: {next.action}</div>
}

const dueText = (iso?: string | null, overdue?: boolean) => !iso ? null : `${overdue ? 'متأخر منذ' : 'الموعد'} ${ksa(iso)}`

/** One action item: what, why (naming the record), who owns it and who is next, and the actions this user may take right here. */
export function WorkItemCard({ item, onDone }: { item: WorkItem; onDone?: (text: string) => void }) {
  const act = useAction()
  const qc = useQueryClient()
  const [ask, setAsk] = useState<WorkAction | null>(null)
  const [reason, setReason] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<WorkAction | null>(null)
  const done = (text: string) => { qc.invalidateQueries(); onDone?.(text) }
  function run(a: WorkAction, body?: Record<string, string>) {
    act.run(async () => { await post(a.href, body ?? {}); setAsk(null); setReason(''); done(`${a.label}: ${item.recordNo}`) }, `تم: ${a.label} — ${item.recordNo}`)
  }
  function click(a: WorkAction) {
    if (a.kind === 'upload') { setPending(a); file.current?.click(); return }
    if (a.needsReason) { setAsk(ask?.key === a.key ? null : a); return }
    run(a, a.reasonField ? { [a.reasonField]: 'من لوحة عملي' } : undefined)
  }
  function picked(f: File | undefined) {
    if (!f || !pending) return
    const fd = new FormData(); fd.append('file', f); if (pending.param) fd.append('code', pending.param)
    const a = pending
    act.run(async () => { await upload(a.href, fd); done(`${a.label}: ${item.recordNo}`) }, `أُرفق المستند للطلب ${item.recordNo}`)
    if (file.current) file.current.value = ''
  }
  const Icon = kindIcon(item.kind)
  return (
    <article className={`wi sev-${item.severity}${item.overdue ? ' overdue' : ''} rel-${item.relation}`} data-item={item.id} data-kind={item.kind} data-record={item.recordNo}>
      <span className="wi-ic" aria-hidden><Icon size={18} /></span>
      <div className="wi-top">
        <span className="chip wi-kind">{item.kindLabel}</span>
        {item.overdue ? <span className="chip tone-crit"><Clock size={12} aria-hidden />متأخر</span> : <span className={`chip sev sev-${item.severity}`}>{SEV_LABEL[item.severity]}</span>}
        {item.relation === 'follow' && <span className="chip tone-info">متابعة</span>}
        {item.dueAt && <span className="sub num wi-due"><Clock size={12} aria-hidden />{dueText(item.dueAt, item.overdue)}</span>}
      </div>
      <Link className="wi-title" to={item.link}>{item.title}</Link>
      <p className="wi-reason">{item.reason}</p>
      <div className="wi-owner">
        <span><UserRoundCheck size={13} aria-hidden /><span className="sub">المسؤول:</span> <b>{item.owner}</b>{item.ownerUser ? ` — ${item.ownerUser}` : ''}</span>
        {item.nextOwner && <span><ArrowLeft size={13} aria-hidden /><span className="sub">بعده:</span> {item.nextOwner}</span>}
      </div>
      {item.followNote && <div className="wi-follow">{item.followNote}</div>}
      {item.actions.length > 0 && (
        <div className="wi-actions">
          {item.actions.map((a, i) => a.kind === 'link'
            ? <Link key={a.key} className={`btn sm ${i === 0 && item.relation === 'act' ? 'pri' : ''}`} to={a.href}>{a.label}</Link>
            : <button key={a.key} type="button" className={`btn sm ${a.key === 'reject' ? 'danger-ghost' : 'pri'}`} disabled={act.busy} data-action={a.key} onClick={() => click(a)}>{a.kind === 'upload' && <Paperclip size={14} aria-hidden />}{a.label}</button>)}
          <input ref={file} type="file" accept="application/pdf,image/jpeg,image/png" hidden onChange={e => picked(e.target.files?.[0])} aria-label="ملف المستند" />
        </div>)}
      {ask && (
        <form className="wi-ask" onSubmit={e => { e.preventDefault(); run(ask, { [ask.reasonField ?? 'reason']: reason }) }}>
          <label className="fl">السبب ({ask.label}) *<input value={reason} onChange={e => setReason(e.target.value)} required minLength={3} maxLength={500} autoFocus /></label>
          <div className="row"><button className="btn pri sm" disabled={act.busy}>تأكيد</button><button type="button" className="btn sm" onClick={() => setAsk(null)}>إلغاء</button></div>
        </form>)}
      {act.banner}
    </article>
  )
}

interface DocFile { id: string; code: string; fileName: string; size: number; uploadedAt: string; by?: string }
interface OrderDocsState { applies: boolean; overridable: boolean; required: { code: string; name: string; present: boolean; files: DocFile[] }[]; others: DocFile[]; missing: { code: string; name: string }[]; blocked: boolean; message?: string }

async function openFile(orderId: string, f: DocFile) {
  const url = await blobUrl(`/api/orders/${orderId}/documents/${f.id}`)
  window.open(url, '_blank', 'noopener')
}

/** «مستندات الطلب»: the documents the company requires before dispatch (default: the customer's purchase order). */
export function OrderDocsPanel({ orderId, me, open }: { orderId: string; me?: Me; open: boolean }) {
  const q = useQuery({ queryKey: ['order', orderId, 'documents'], queryFn: () => api<OrderDocsState>(`/api/orders/${orderId}/documents`) })
  const act = useAction()
  const [code, setCode] = useState('')
  const d = q.data
  if (!d) return null
  const edit = open && can(me, 'Ops', 'Edit')
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const form = e.currentTarget
    act.run(async () => { await upload(`/api/orders/${orderId}/documents`, fd); form.reset(); setCode('') }, 'أُرفق المستند.')
  }
  return (
    <Card title="مستندات الطلب" icon={FileText} className="order-docs"
      actions={d.blocked ? <span className="chip tone-crit" data-doc-flag><CircleX size={13} aria-hidden />ناقص مستند</span> : <span className="chip tone-ok"><CircleCheck size={13} aria-hidden />المستندات مكتملة</span>}>
      <div className="ds-stack" style={{ gap: 10 }}>
        {d.message && <div className="err" role="status">{d.message}{d.overridable ? '' : ' (لا يقبل التجاوز)'}</div>}
        {!d.applies && <div className="sub">الطلب أقدم من بدء اشتراط المستندات؛ لا يمنع الإسناد.</div>}
        <ul className="docs-req">
          {d.required.map(r => (
            <li key={r.code} className={r.present ? 'ok' : 'missing'}>
              {r.present ? <CircleCheck size={16} aria-hidden /> : <CircleX size={16} aria-hidden />}<b>{r.name}</b>
              {r.files.map(f => <button key={f.id} type="button" className="btn linkish" onClick={() => openFile(orderId, f).catch(x => alert((x as Error).message))}>{f.fileName} <span className="sub num">{ksa(f.uploadedAt)}{f.by ? ` · ${f.by}` : ''}</span></button>)}
              {!r.present && <span className="sub">مطلوب قبل الإسناد</span>}
            </li>))}
          {d.others.map(f => <li key={f.id}><FileText size={16} aria-hidden /><button type="button" className="btn linkish" onClick={() => openFile(orderId, f).catch(x => alert((x as Error).message))}>{f.fileName}</button> <span className="sub num">{ksa(f.uploadedAt)}</span></li>)}
        </ul>
        {edit && (
          <form className="row" onSubmit={send}>
            <select name="code" required value={code} onChange={e => setCode(e.target.value)} style={{ width: 'auto', flex: '1 1 160px' }} aria-label="نوع المستند">
              <option value="">نوع المستند</option>
              {d.required.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}
              <option value="other">مستند آخر</option>
            </select>
            <input name="file" type="file" required accept="application/pdf,image/jpeg,image/png" style={{ width: 'auto', flex: '2 1 180px' }} aria-label="الملف" />
            <button className="btn pri" disabled={act.busy}><Paperclip size={16} aria-hidden />إرفاق</button>
          </form>)}
        {act.banner}
      </div>
    </Card>
  )
}
