// «تفاصيل العقد» (/contracts/:id): one page for every contract — sales and project — with tabs:
//  • الشروط: terms of the version in force, the contracting modes with their usage (bundle: reserved / executed / committed / remaining;
//    weekly reservation per site for a week, with week navigation), and the edit form (Sales: Edit; editing a signed contract opens a new version).
//  • التعرفة: the contract's sell tariff lines. • البنود: the project items (bill of quantities, embedded from Projects.tsx).
//  • الإصدارات: draft → submitted → approved internally (by another user than the author) → sent → signed (who, date, signed PDF) → in force,
//    and the history. E-signature / e-mail is not connected: the version is handed over by hand and its signed copy uploaded (server hook IContractSignature).
//  • الفواتير: invoices of the contract's orders (Costs: View).
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, CalendarRange, ChevronLeft, ChevronRight, FilePlus2, FileSignature, FileText, GitBranch, History, Paperclip, PenLine, Receipt, RotateCcw, Send, Upload } from 'lucide-react'
import { api, can, download, post, upload } from '../api'
import { useMe } from '../App'
import { useAction } from '../ui'
import { Alert, Badge, Button, Card, DataTable, EmptyState, Field, FactList, Modal, PageHeader, StageTimeline, StatStrip, StatTile, Tabs, selectColumn, type Column, type Selection, DocExport, type XField, type XSheet } from '../ds'
import { CONTRACT_TONE, VERSION_TONE, Validity, addDays, sr, today, type Contract, type VersionStatus } from '../sales'
import { ContractForm, ContractTariffs } from './Contracts'
import { ContractItems } from './Projects'

interface Terms {
  title: string; from: string; to?: string; paymentDays: number; supportTerms?: string; notes?: string; bundleUnit?: 'Trips' | 'Liters' | null; bundleQty?: number | null
  bundleFrom?: string | null; bundleTo?: string | null; bundlePrice?: number | null; weeklyTrips?: number | null; allocations: { siteId: string; siteName: string; tripsPerWeek: number }[]
}
interface VFile { id: string; kind: string; fileName: string; contentType: string; size: number; uploadedAt: string; by?: string }
interface Version {
  no: number; status: VersionStatus; statusLabel: string; terms: Terms; tariffs: { tariffId: string; side: string; basis: string; rate: number; lane: string; from: string; to?: string }[]
  changeNote?: string; diff: string[]; createdAt: string; createdBy?: string; lastEditedBy?: string; submittedAt?: string; submittedBy?: string; approvedAt?: string; approvedBy?: string
  sentAt?: string; sentBy?: string; sentTo?: string; sentVia?: string; externalRef?: string; signedOn?: string; signedByName?: string; signedByTitle?: string; signedAttachmentId?: string
  signedRecordedAt?: string; signedRecordedBy?: string; direct: boolean; supersededAt?: string; files: VFile[]; canApprove: boolean
}
interface Balance { reserved: number; executed: number; committed: number; remaining: number; percent: number | null; over: boolean }
interface Usage {
  bundle: (Balance & { unit: 'Trips' | 'Liters'; unitLabel: string; from?: string; to?: string; price?: number; unitPrice?: number; active: boolean }) | null
  weekly: { weekStart: string; weekEnd: string; reserved: number; executed: number; planned: number; remaining: number; percent: number | null; over: boolean; unallocated: number; otherSites: number
    sites: { siteId: string; siteName: string; reserved: number; executed: number; planned: number; remaining: number; percent: number | null; over: boolean }[]
    history: { weekStart: string; executed: number; reserved: number }[] } | null
}
export interface InvoiceListRow {
  id: string; no: string; orderId: string; orderNo?: string; customerId: string; customerName: string; contractId?: string; contractNo?: string; status: 'Draft' | 'Issued'
  state: 'draft' | 'open' | 'partial' | 'paid'; stateLabel: string; currency: string; subtotal: number; vat: number; total: number; collected: number; outstanding: number
  createdAt: string; issuedAt?: string; issueDate?: string; paymentDays: number; dueDate?: string; daysOverdue: number; overdue: boolean; bucket: string; lines: number
}
export interface InvoiceTotals { count: number; drafts: { count: number; amount: number }; issued: { count: number; amount: number }; collected: number; outstanding: number; overdue: { count: number; amount: number } }
interface Detail {
  contract: Contract & { createdBy?: string; isProject: boolean }
  inForceVersion?: number; openVersion?: number; versions: Version[]
  history: { at: string; versionNo?: number; action: string; note?: string; by?: string }[]
  usage: Usage | null
  orders: { id: string; no: string; customerName: string; site: string; qtyRequested: number; status: string; statusLabel: string; createdAt: string }[]
  invoices: { rows: InvoiceListRow[]; totals: InvoiceTotals } | null
  signature: { provider: string; note: string }
}

const n0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const qty = (v?: number | null) => v == null ? '—' : n0.format(v)
const when = (iso?: string) => iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : '—'
export const STATE_TONE: Record<InvoiceListRow['state'], 'neutral' | 'warn' | 'info' | 'ok'> = { draft: 'neutral', open: 'warn', partial: 'info', paid: 'ok' }

const CONTRACT_FIELDS: XField[] = [
  { path: 'contract.no', label: 'رقم العقد' }, { path: 'contract.title', label: 'العنوان' }, { path: 'contract.customerName', label: 'العميل' },
  { path: 'contract.statusLabel', label: 'الحالة' }, { path: 'current.no', label: 'الإصدار الساري', type: 'int' as const }, { path: 'current.signedOn', label: 'تاريخ التوقيع', type: 'date' as const },
  { path: 'current.signedByName', label: 'وقّعه' }, { path: 'contract.from', label: 'السريان من', type: 'date' as const }, { path: 'contract.to', label: 'السريان إلى', type: 'date' as const, fallback: 'مفتوح' },
  { path: 'contract.paymentDays', label: 'مهلة السداد (يوم)', type: 'int' as const },
  { path: 'contract.bundleQty', label: 'الباقة', type: 'number' as const }, { path: 'contract.bundleUnit', label: 'وحدة الباقة', map: { Trips: 'رحلة', Liters: 'لتر' } },
  { path: 'contract.bundleFrom', label: 'الباقة من', type: 'date' as const }, { path: 'contract.bundleTo', label: 'الباقة إلى', type: 'date' as const }, { path: 'contract.bundlePrice', label: 'سعر الباقة (ر.س)', type: 'money' as const },
  { path: 'contract.weeklyTrips', label: 'حجز رحلات/أسبوع', type: 'int' as const }, { path: 'contract.supportTerms', label: 'شروط الدعم' }, { path: 'contract.notes', label: 'ملاحظات' },
  { path: 'contract.createdBy', label: 'أنشأه' },
]
const CONTRACT_SHEETS: XSheet[] = [
  { name: 'تعرفة الإصدار الساري', rows: 'current.tariffs', columns: [{ path: 'side', label: 'النوع', map: { Sell: 'بيع', Buy: 'شراء (ناقل)', Allowance: 'رد السائق' } }, { path: 'lane', label: 'المسار' },
    { path: 'rate', label: 'السعر (ر.س)', type: 'number' as const }, { path: 'basis', label: 'الوحدة', map: { PerLiter: 'للتر', PerTrip: 'للرحلة' } }, { path: 'from', label: 'من', type: 'date' as const }, { path: 'to', label: 'إلى', type: 'date' as const }] },
  { name: 'توزيع الحجز', rows: 'contract.allocations', columns: [{ path: 'siteName', label: 'الموقع' }, { path: 'tripsPerWeek', label: 'رحلات/أسبوع', type: 'int' as const, sum: true }] },
  { name: 'الطلبات', rows: 'orders', columns: [{ path: 'no', label: 'الطلب' }, { path: 'site', label: 'الموقع' }, { path: 'qtyRequested', label: 'المطلوب (لتر)', type: 'number' as const, sum: true }, { path: 'statusLabel', label: 'الحالة' }, { path: 'createdAt', label: 'التاريخ', type: 'date' as const }] },
  { name: 'السجل', rows: 'history', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' as const }, { path: 'versionNo', label: 'الإصدار', type: 'int' as const }, { path: 'action', label: 'الإجراء' }, { path: 'by', label: 'بواسطة' }, { path: 'note', label: 'ملاحظة' }] },
]

export default function ContractView() {
  const { id = '' } = useParams()
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const q = useQuery({ queryKey: ['contract', id], queryFn: () => api<Detail>(`/api/contracts/${id}`) })
  const edit = can(me, 'Sales', 'Edit')
  if (q.isError) return <><PageHeader title="العقد" icon={FileSignature} crumbs={[{ label: 'العقود والتعرفة', to: '/contracts' }]} /><div className="err" role="alert">{(q.error as Error).message}</div></>
  if (!q.data) return <PageHeader title="العقد" icon={FileSignature} crumbs={[{ label: 'العقود والتعرفة', to: '/contracts' }]} subtitle="جارٍ التحميل…" />
  const d = q.data, c = d.contract
  const open = d.versions.find(v => v.no === d.openVersion)
  const tabs = [
    { key: 'terms', label: 'الشروط' }, { key: 'tariffs', label: 'التعرفة', count: c.tariffs },
    ...(c.isProject || edit ? [{ key: 'items', label: 'البنود', count: c.items ?? 0 }] : []),
    { key: 'versions', label: 'الإصدارات والتوقيع', count: d.versions.length, crit: !!open && open.status !== 'Draft' },
    ...(d.invoices ? [{ key: 'invoices', label: 'الفواتير', count: d.invoices.rows.length }] : []),
  ]
  const tab = tabs.some(t => t.key === params.get('tab')) ? params.get('tab')! : 'terms'
  const setTab = (t: string) => { const p = new URLSearchParams(params); if (t === 'terms') p.delete('tab'); else p.set('tab', t); setParams(p, { replace: true }) }
  return (
    <div className="ct-page" data-contract={c.no}>
      <PageHeader title={`العقد ${c.no}`} icon={FileSignature} crumbs={[{ label: 'العقود والتعرفة', to: '/contracts' }]}
        subtitle={`${c.title} · ${c.customerName}`}
        chips={<span className="row" style={{ gap: 6, flexWrap: 'wrap' }}><Badge tone={CONTRACT_TONE[c.status]} dot data-status={c.status}>{c.statusLabel}</Badge>
          {c.inForce && <span className="sl-tag ok">نافذ اليوم</span>}
          {d.inForceVersion && <span className="sl-tag" data-in-force={d.inForceVersion}>الساري: الإصدار <span className="num">{d.inForceVersion}</span></span>}
          {open && <Badge tone={VERSION_TONE[open.status]} data-open-version={open.status}>{`الإصدار ${open.no}: ${open.statusLabel}`}</Badge>}</span>}
        actions={<DocExport title="عقد" no={c.no} path={`/api/contracts/${c.id}`} data={d} date={c.from} fields={CONTRACT_FIELDS} sheets={CONTRACT_SHEETS} />} />
      <div className="adm-pagetabs"><Tabs label="أقسام العقد" value={tab} onChange={setTab} items={tabs} /></div>
      {tab === 'terms' && <TermsTab d={d} edit={edit} onVersions={() => setTab('versions')} />}
      {tab === 'tariffs' && <Card><ContractTariffs contract={c} edit={edit} /></Card>}
      {tab === 'items' && <div className="ct-embed"><ContractItems /></div>}
      {tab === 'versions' && <VersionsTab d={d} edit={edit} />}
      {tab === 'invoices' && d.invoices && <InvoicesTab inv={d.invoices} />}
    </div>
  )
}

// ───────────── الشروط ─────────────

function TermsTab({ d, edit, onVersions }: { d: Detail; edit: boolean; onVersions: () => void }) {
  const c = d.contract
  const open = d.versions.find(v => v.no === d.openVersion)
  const [editing, setEditing] = useState(false)
  const mode = [c.bundleUnit && `باقة ${qty(c.bundleQty)} ${c.bundleUnit === 'Trips' ? 'رحلة' : 'لتر'}`, c.weeklyTrips && `حجز ${c.weeklyTrips} رحلة في الأسبوع`, c.isProject && 'عقد مشروع (بنود وكميات)'].filter(Boolean).join(' · ') || 'حسب الطلب (التسعير من التعرفة)'
  return (
    <div className="ct-terms">
      {open && <Alert tone="info">الإصدار <b className="num">{open.no}</b> ({open.statusLabel}) مفتوح للتعديل؛ {d.inForceVersion ? <>الشروط أدناه من الإصدار الساري <b className="num">{d.inForceVersion}</b> حتى يُوقَّع الجديد. </> : 'العقد لم يُوقَّع بعد. '}
        <button type="button" className="linkbtn" onClick={onVersions}>متابعة الإصدار</button></Alert>}
      <Card title="شروط العقد" icon={FileText} actions={edit && <Button size="sm" variant={editing ? 'secondary' : 'primary'} icon={PenLine} onClick={() => setEditing(!editing)}>{editing ? 'إغلاق التعديل' : d.inForceVersion && !open ? 'تعديل (إصدار جديد)' : 'تعديل'}</Button>}>
        <FactList items={[
          { k: 'العميل', v: c.customerName }, { k: 'السريان', v: <Validity from={c.from} to={c.to} active={c.status !== 'Suspended' && c.status !== 'Ended'} /> },
          { k: 'مهلة السداد', v: <span><b className="num">{c.paymentDays}</b> يوم {c.paymentDays === 0 ? '(مستحقة عند الإصدار)' : `(الاستحقاق = الإصدار + ${c.paymentDays})`}</span> },
          { k: 'نمط التعاقد', v: mode },
          c.supportTerms ? { k: 'شروط الدعم', v: c.supportTerms } : null, c.notes ? { k: 'ملاحظات', v: c.notes } : null,
          { k: 'أنشأه', v: <span>{c.createdBy ?? '—'} · <span className="num">{when(c.createdAt)}</span></span> },
        ]} />
        {editing && <div className="ct-edit">
          {d.inForceVersion && <p className="sl-note">تعديل الشروط ينشئ إصدارًا جديدًا (مسودة) أو يعدّل المسودة المفتوحة؛ الإصدار {d.inForceVersion} يبقى ساريًا حتى توقيع الجديد. الإيقاف والإنهاء يطبَّقان فورًا.</p>}
          <ContractForm key={(open?.no ?? 0) + c.status} contract={open ? { ...c, ...termsToContract(open.terms) } : c} onDone={() => setEditing(false)} /></div>}
      </Card>
      {d.usage && <UsageCards id={c.id} usage={d.usage} />}
      <Card flush title="طلبات العقد" icon={Receipt} sub="الرحلات المسلَّمة لهذه الطلبات هي المنفذ من الباقة والحجز.">
        <DataTable rows={d.orders} rowKey={o => o.id} empty="لا طلبات على هذا العقد بعد." columns={[
          { key: 'no', header: 'الطلب', sm: 'lead', render: o => <Link className="num" to={`/orders/${o.id}`}>{o.no}</Link> },
          { key: 's', header: 'الموقع', render: o => o.site },
          { key: 'q', header: 'الكمية', num: true, render: o => <span className="num">{qty(o.qtyRequested)}</span> },
          { key: 'st', header: 'الحالة', render: o => o.statusLabel },
        ]} />
      </Card>
    </div>
  )
}

const termsToContract = (t: Terms): Partial<Contract> => ({ title: t.title, from: t.from, to: t.to, paymentDays: t.paymentDays, supportTerms: t.supportTerms, notes: t.notes,
  bundleUnit: t.bundleUnit, bundleQty: t.bundleQty, bundleFrom: t.bundleFrom, bundleTo: t.bundleTo, bundlePrice: t.bundlePrice, weeklyTrips: t.weeklyTrips, allocations: t.allocations })

function Meter({ b, unit }: { b: Pick<Balance, 'reserved' | 'executed' | 'committed' | 'over'>; unit: string }) {
  const pe = b.reserved > 0 ? Math.min(100, (b.executed / b.reserved) * 100) : 0
  const pc = b.reserved > 0 ? Math.min(100 - pe, (b.committed / b.reserved) * 100) : 0
  return <span className={`ct-meter${b.over ? ' over' : ''}`} role="img" aria-label={`منفذ ${qty(b.executed)} ومخطط ${qty(b.committed)} من ${qty(b.reserved)} ${unit}`}>
    <i className="ex" style={{ width: `${pe}%` }} /><i className="co" style={{ width: `${pc}%` }} /></span>
}

function UsageCards({ id, usage }: { id: string; usage: Usage }) {
  const [weekOf, setWeekOf] = useState<string | null>(null)
  const wq = useQuery({ queryKey: ['contract', id, 'usage', weekOf], enabled: !!weekOf, queryFn: () => api<Usage>(`/api/contracts/${id}/usage?weekOf=${weekOf}`) })
  const w = (weekOf ? wq.data?.weekly : null) ?? usage.weekly
  const b = usage.bundle
  return (
    <div className="ct-usage">
      {b && <Card title={`الباقة: ${qty(b.reserved)} ${b.unitLabel}`} icon={CalendarRange} sub={<span><span className="num">{b.from}</span> ← <span className="num">{b.to}</span>{b.price != null && <> · بسعر <b className="num">{sr(b.price)}</b> ر.س{b.unitPrice != null && <> (<span className="num">{b.unitPrice}</span> لل{b.unit === 'Trips' ? 'رحلة' : 'لتر'})</>}</>}{!b.active && ' · خارج فترة الباقة اليوم'}</span>}>
        <div data-bundle data-remaining={b.remaining}>
          <StatStrip label="استهلاك الباقة" min={130}>
            <StatTile label="المحجوز" value={qty(b.reserved)} unit={b.unitLabel} />
            <StatTile label="المنفذ (مسلَّم)" value={qty(b.executed)} unit={b.unitLabel} tone="ok" sub={b.percent != null ? `${b.percent}%` : undefined} />
            <StatTile label="مخطط لم يُسلَّم" value={qty(b.committed)} unit={b.unitLabel} />
            <StatTile label="المتبقي" value={qty(b.remaining)} unit={b.unitLabel} tone={b.over ? 'crit' : b.remaining === 0 ? 'warn' : ''} sub={b.over ? 'تجاوز الباقة' : undefined} />
          </StatStrip>
          <Meter b={b} unit={b.unitLabel} />
          <span className="ct-legend"><i className="ex" />منفذ <i className="co" />مخطط <i />متبقٍ</span>
        </div>
      </Card>}
      {w && <Card title={`حجز السعة: ${w.reserved} رحلة في الأسبوع`} icon={CalendarRange}
        actions={<span className="row ct-weeknav" style={{ gap: 4 }}>
          <Button size="sm" variant="quiet" iconOnly icon={ChevronRight} aria-label="الأسبوع السابق" onClick={() => setWeekOf(addDays(w.weekStart, -7))} />
          <span className="num" data-week={w.weekStart}>{w.weekStart} — {w.weekEnd}</span>
          <Button size="sm" variant="quiet" iconOnly icon={ChevronLeft} aria-label="الأسبوع التالي" disabled={addDays(w.weekStart, 7) > today()} onClick={() => setWeekOf(addDays(w.weekStart, 7))} />
        </span>}>
        <div data-weekly data-executed={w.executed}>
          <StatStrip label="الأسبوع" min={130}>
            <StatTile label="المحجوز" value={w.reserved} unit="رحلة" />
            <StatTile label="المنفذ هذا الأسبوع" value={w.executed} unit="رحلة" tone={w.over ? 'crit' : 'ok'} sub={w.over ? 'تجاوز الحجز' : w.percent != null ? `${w.percent}%` : undefined} />
            <StatTile label="المتبقي" value={w.remaining} unit="رحلة" />
            <StatTile label="رحلات مخططة لم تُسلَّم" value={w.planned} unit="رحلة" />
          </StatStrip>
          <Meter b={{ reserved: w.reserved, executed: w.executed, committed: 0, over: w.over }} unit="رحلة" />
          {w.sites.length > 0 && <DataTable rows={w.sites} rowKey={s => s.siteId} rowAttrs={s => ({ 'data-site': s.siteName })} columns={[
            { key: 's', header: 'الموقع', sm: 'lead', render: s => s.siteName },
            { key: 'r', header: 'المحجوز', num: true, render: s => <span className="num">{s.reserved}</span> },
            { key: 'e', header: 'المنفذ', num: true, render: s => <b className="num">{s.executed}</b> },
            { key: 'p', header: 'مخطط', num: true, render: s => <span className="num">{s.planned}</span> },
            { key: 'm', header: 'المتبقي', num: true, render: s => <span className="row" style={{ gap: 4 }}><span className="num">{s.remaining}</span>{s.over && <Badge tone="crit">تجاوز</Badge>}</span> },
          ]} />}
          <p className="sub">{w.unallocated > 0 && <>غير موزَّع على موقع: <b className="num">{w.unallocated}</b> رحلة. </>}{w.otherSites > 0 && <>رحلات لمواقع أخرى هذا الأسبوع: <b className="num">{w.otherSites}</b>. </>}
            آخر 4 أسابيع: {w.history.map(h => <span key={h.weekStart} className="num ct-hist" title={`أسبوع ${h.weekStart}`}>{h.executed}/{h.reserved}</span>)}</p>
        </div>
      </Card>}
    </div>
  )
}

// ───────────── الإصدارات والتوقيع ─────────────

const STEPS: [VersionStatus, string][] = [['Draft', 'مسودة'], ['Submitted', 'بانتظار الاعتماد الداخلي'], ['Approved', 'معتمد داخليًا'], ['Sent', 'أُرسل للعميل'], ['Signed', 'موقّع وساري']]
const ORDER: VersionStatus[] = ['Draft', 'Submitted', 'Approved', 'Sent', 'Signed']

function VersionsTab({ d, edit }: { d: Detail; edit: boolean }) {
  const act = useAction()
  const nav = useNavigate()
  const c = d.contract
  const open = d.versions.find(v => v.no === d.openVersion)
  const [dlg, setDlg] = useState<null | 'submit' | 'approve' | 'return' | 'send' | 'sign' | 'amend' | 'attach'>(null)
  const step = (action: string, body: object, ok: string) => act.run(async () => { await post(`/api/contracts/${c.id}/${action}`, body); setDlg(null) }, ok)
  const idx = open ? ORDER.indexOf(open.status) : -1
  return (
    <div className="ct-versions">
      {act.banner}
      <Alert tone="info"><b>التوقيع:</b> {d.signature.note}</Alert>
      {open ? <Card title={`الإصدار ${open.no} — ${open.statusLabel}`} icon={GitBranch} data-flow={open.status}
        sub={d.inForceVersion ? `الإصدار ${d.inForceVersion} يبقى ساريًا حتى توقيع هذا الإصدار.` : 'العقد يسري عند تسجيل توقيع العميل.'}
        actions={edit && <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {open.status === 'Draft' && <Button variant="primary" icon={Send} onClick={() => setDlg('submit')}>إرسال للاعتماد</Button>}
          {open.status === 'Submitted' && (open.canApprove
            ? <Button variant="primary" icon={BadgeCheck} onClick={() => setDlg('approve')}>اعتماد الإصدار</Button>
            : <span className="sl-tag warn" data-needs-other>يعتمده مستخدم آخر غير من أعدّه</span>)}
          {open.status === 'Approved' && <Button variant="primary" icon={Send} onClick={() => setDlg('send')}>إرسال للعميل للتوقيع</Button>}
          {open.status === 'Sent' && <Button variant="primary" icon={FileSignature} onClick={() => setDlg('sign')}>تسجيل توقيع العميل</Button>}
          {open.status !== 'Draft' && <Button icon={RotateCcw} onClick={() => setDlg('return')}>إعادة للتعديل</Button>}
          <Button variant="quiet" icon={Paperclip} onClick={() => setDlg('attach')}>إرفاق ملف</Button>
        </span>}>
        <StageTimeline label="مسار الإصدار" items={STEPS.map(([k, l], i) => ({ key: k, title: l, done: i <= idx && !(k === 'Signed'), attrs: { 'data-step': k },
          at: k === 'Draft' ? <span>{open.createdBy} · <span className="num">{when(open.createdAt)}</span></span>
            : k === 'Submitted' && open.submittedAt ? <span>{open.submittedBy} · <span className="num">{when(open.submittedAt)}</span></span>
            : k === 'Approved' && open.approvedAt ? <span>{open.approvedBy} · <span className="num">{when(open.approvedAt)}</span></span>
            : k === 'Sent' && open.sentAt ? <span>إلى {open.sentTo} · {open.sentBy} · <span className="num">{when(open.sentAt)}</span></span> : undefined }))} />
        <VersionBody v={open} cid={c.id} />
      </Card> : edit && d.inForceVersion && c.status !== 'Ended' && <Card title="تعديل عقد ساري" icon={FilePlus2} sub="يُفتح إصدار جديد بشروط الإصدار الساري لتعدّلها؛ يبقى الساري نافذًا حتى يُوقَّع الجديد.">
        <Button variant="primary" icon={FilePlus2} onClick={() => setDlg('amend')}>فتح إصدار جديد للتعديل</Button></Card>}

      <Card flush title="كل الإصدارات" icon={History}>
        <div className="ct-vlist">{d.versions.map(v => <section key={v.no} className="ct-ver" data-version-no={v.no} data-version-status={v.status}>
          <header><b>الإصدار <span className="num">{v.no}</span></b><Badge tone={VERSION_TONE[v.status]} dot>{v.statusLabel}</Badge>
            {v.no === d.inForceVersion && <span className="sl-tag ok">الساري</span>}{v.direct && <span className="sl-tag">مسجّل مباشرة (عقد ورقي)</span>}</header>
          {v.signedOn && <p>وقّعه <b>{v.signedByName}</b>{v.signedByTitle ? ` (${v.signedByTitle})` : ''} بتاريخ <span className="num">{v.signedOn}</span> · سجّله {v.signedRecordedBy}</p>}
          {v.supersededAt && <p className="sub">حلّ محله إصدار أحدث في <span className="num">{when(v.supersededAt)}</span></p>}
          {v.no !== open?.no && <VersionBody v={v} cid={c.id} compact />}
          {v.direct && v.status === 'Signed' && !v.signedAttachmentId && edit && <Button size="sm" icon={Upload} onClick={() => setDlg('attach')}>رفع النسخة الموقعة</Button>}
        </section>)}</div>
      </Card>

      <Card title="سجل العقد" icon={History} sub="كل خطوة بمن نفّذها ومتى؛ لا يُعدَّل ولا يُحذف.">
        <ol className="ct-history" data-history>{d.history.map((h, i) => <li key={i}><span className="num sub">{when(h.at)}</span>
          <b>{h.action}</b>{h.versionNo != null && <span className="sl-tag">إ{h.versionNo}</span>}<span className="sub">{h.by}</span>{h.note && <p>{h.note}</p>}</li>)}</ol>
      </Card>

      {dlg === 'amend' && <NoteDialog title="فتح إصدار جديد" label="سبب التعديل" busy={act.busy} confirm="فتح الإصدار" onClose={() => setDlg(null)}
        onOk={note => act.run(async () => { await post(`/api/contracts/${c.id}/versions`, { note }); setDlg(null); nav(`/contracts/${c.id}?tab=terms`) }, 'فُتح إصدار جديد؛ عدّل شروطه من تبويب «الشروط».')} />}
      {dlg === 'submit' && <NoteDialog title="إرسال الإصدار للاعتماد الداخلي" label="ملاحظة" busy={act.busy} confirm="إرسال للاعتماد" text="تُحفظ صورة من أسطر التعرفة الحالية مع الإصدار. يعتمده مستخدم آخر لديه صلاحية تعديل المبيعات."
        onClose={() => setDlg(null)} onOk={note => step('submit', { note }, 'أُرسل الإصدار للاعتماد.')} />}
      {dlg === 'approve' && <NoteDialog title="اعتماد الإصدار داخليًا" label="ملاحظة" busy={act.busy} confirm="اعتماد" onClose={() => setDlg(null)} onOk={note => step('approve', { note }, 'اعتُمد الإصدار.')} />}
      {dlg === 'return' && <NoteDialog title="إعادة الإصدار للتعديل" label="السبب" required busy={act.busy} confirm="إعادة" onClose={() => setDlg(null)} onOk={note => step('return', { note }, 'أُعيد الإصدار مسودة.')} />}
      {dlg === 'send' && <SendDialog busy={act.busy} onClose={() => setDlg(null)} onOk={b => step('send', b, 'سُجّل إرسال الإصدار للعميل.')} />}
      {dlg === 'sign' && open && <SignDialog cid={c.id} v={open} onClose={() => setDlg(null)} />}
      {dlg === 'attach' && <AttachDialog cid={c.id} no={open?.no ?? d.versions.find(v => v.direct && !v.signedAttachmentId)?.no ?? d.versions[0].no}
        signedOnly={!open} onClose={() => setDlg(null)} />}
    </div>
  )
}

function VersionBody({ v, cid, compact }: { v: Version; cid: string; compact?: boolean }) {
  return <div className="ct-vbody">
    {v.changeNote && <p className="sl-note">{v.changeNote}</p>}
    {v.diff.length > 0 && <ul className="ct-diff" data-diff>{v.diff.map((x, i) => <li key={i}>{x}</li>)}</ul>}
    {!compact && <FactList items={[{ k: 'العنوان', v: v.terms.title }, { k: 'السريان', v: <span className="num">{v.terms.from} ← {v.terms.to ?? 'مفتوح'}</span> },
      { k: 'مهلة السداد', v: <span className="num">{v.terms.paymentDays} يوم</span> },
      v.terms.bundleUnit ? { k: 'الباقة', v: <span><span className="num">{qty(v.terms.bundleQty)}</span> {v.terms.bundleUnit === 'Trips' ? 'رحلة' : 'لتر'} · <span className="num">{v.terms.bundleFrom} ← {v.terms.bundleTo}</span>{v.terms.bundlePrice != null && <> · <span className="num">{sr(v.terms.bundlePrice)}</span> ر.س</>}</span> } : null,
      v.terms.weeklyTrips ? { k: 'الحجز الأسبوعي', v: <span><span className="num">{v.terms.weeklyTrips}</span> رحلة{v.terms.allocations.length > 0 && ' — ' + v.terms.allocations.map(a => `${a.siteName}: ${a.tripsPerWeek}`).join('، ')}</span> } : null,
      v.tariffs.length ? { k: 'التعرفة عند الإرسال', v: v.tariffs.map(t => `${t.lane}: ${t.rate} ${t.basis}`).join(' · ') } : null]} />}
    {v.files.length > 0 && <ul className="ct-files">{v.files.map(f => <li key={f.id}>
      <button type="button" className="linkbtn" onClick={() => download(`/api/contracts/${cid}/files/${f.id}`, f.fileName || 'file')}>{f.kind === 'signed' ? <FileSignature size={14} aria-hidden /> : <Paperclip size={14} aria-hidden />} {f.fileName}</button>
      <span className="sub">{f.kind === 'signed' ? 'النسخة الموقعة' : 'مرفق'} · {f.by}</span></li>)}</ul>}
  </div>
}

function NoteDialog({ title, label, text, required, busy, confirm, onClose, onOk }: { title: string; label: string; text?: ReactNode; required?: boolean; busy: boolean; confirm: string; onClose: () => void; onOk: (note?: string) => void }) {
  const [note, setNote] = useState('')
  return <Modal open onClose={onClose} title={title} width={460} actions={<><Button variant="primary" loading={busy} disabled={required && !note.trim()} onClick={() => onOk(note.trim() || undefined)}>{confirm}</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="adm-form">{text && <p className="sl-note">{text}</p>}<Field label={label} required={required}><textarea name="note" rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></Field></div>
  </Modal>
}

function SendDialog({ busy, onClose, onOk }: { busy: boolean; onClose: () => void; onOk: (b: { recipient: string; note?: string }) => void }) {
  const [to, setTo] = useState(''), [note, setNote] = useState('')
  return <Modal open onClose={onClose} title="إرسال الإصدار للعميل للتوقيع" width={480} actions={<><Button variant="primary" icon={Send} loading={busy} disabled={!to.trim()} onClick={() => onOk({ recipient: to.trim(), note: note.trim() || undefined })}>تسجيل الإرسال</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="adm-form">
      <Alert tone="warn">لا يوجد ربط بريد أو توقيع إلكتروني: سلّم الإصدار للعميل بنفسك (بريد، تسليم باليد)، ثم سجّل توقيعه وارفع نسخته الموقعة.</Alert>
      <Field label="المستلم لدى العميل" required hint="الاسم أو البريد."><input name="recipient" value={to} maxLength={150} onChange={e => setTo(e.target.value)} /></Field>
      <Field label="ملاحظة"><input name="note" value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></Field>
    </div>
  </Modal>
}

function SignDialog({ cid, v, onClose }: { cid: string; v: Version; onClose: () => void }) {
  const act = useAction()
  const [file, setFile] = useState<File | null>(null)
  const [by, setBy] = useState(''), [title, setTitle] = useState(''), [on, setOn] = useState(today())
  const existing = v.files.find(f => f.kind === 'signed' && f.contentType === 'application/pdf')
  const ok = by.trim() && on && (file || existing)
  return <Modal open onClose={onClose} title={`تسجيل توقيع العميل — الإصدار ${v.no}`} width={500}
    actions={<><Button variant="primary" icon={FileSignature} loading={act.busy} disabled={!ok} onClick={() => act.run(async () => {
      let attachmentId = existing?.id
      if (file) { const f = new FormData(); f.append('file', file); f.append('kind', 'signed'); attachmentId = (await upload<{ id: string }>(`/api/contracts/${cid}/versions/${v.no}/files`, f)).id }
      await post(`/api/contracts/${cid}/sign`, { signedBy: by.trim(), signedByTitle: title.trim() || undefined, signedOn: on, attachmentId })
      onClose()
    }, 'سُجّل التوقيع؛ الإصدار ساري الآن.')}>تسجيل التوقيع</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="adm-form" data-sign-form>
      {act.banner}
      <Field label="النسخة الموقعة (PDF)" required={!existing} hint={existing ? `مرفوعة: ${existing.fileName} — ارفع غيرها للاستبدال.` : 'ملف PDF حتى 10 ميجابايت.'}>
        <input type="file" name="signed" accept="application/pdf" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
      <div className="adm-grid two">
        <Field label="وقّعه (لدى العميل)" required><input name="signedBy" value={by} maxLength={150} onChange={e => setBy(e.target.value)} /></Field>
        <Field label="صفته"><input name="signedByTitle" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="تاريخ التوقيع" required><input name="signedOn" type="date" value={on} max={today()} onChange={e => setOn(e.target.value)} /></Field>
      </div>
    </div>
  </Modal>
}

function AttachDialog({ cid, no, signedOnly, onClose }: { cid: string; no: number; signedOnly: boolean; onClose: () => void }) {
  const act = useAction()
  const [file, setFile] = useState<File | null>(null)
  const [kind, setKind] = useState(signedOnly ? 'signed' : 'attachment')
  return <Modal open onClose={onClose} title={`إرفاق ملف بالإصدار ${no}`} width={460}
    actions={<><Button variant="primary" icon={Upload} loading={act.busy} disabled={!file} onClick={() => act.run(async () => {
      const f = new FormData(); f.append('file', file!); f.append('kind', kind); await upload(`/api/contracts/${cid}/versions/${no}/files`, f); onClose()
    }, 'أُرفق الملف.')}>رفع</Button><Button onClick={onClose}>إلغاء</Button></>}>
    <div className="adm-form">
      {act.banner}
      {!signedOnly && <Field label="نوع الملف"><select value={kind} onChange={e => setKind(e.target.value)}><option value="attachment">مرفق (ملحق، خطاب)</option><option value="signed">النسخة الموقعة (PDF)</option></select></Field>}
      <Field label="الملف" hint="PDF أو صورة حتى 10 ميجابايت."><input type="file" accept="application/pdf,image/*" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
    </div>
  </Modal>
}

// ───────────── الفواتير ─────────────

/** Columns of an invoice list (the register and a contract's invoices); `x` = the same values in «تنزيل Excel». */
export function invoiceColumns(showCustomer = true, sel?: Selection, rows?: InvoiceListRow[]): Column<InvoiceListRow>[] {
  return [
    ...(sel ? [selectColumn(sel, rows, (r: InvoiceListRow) => r.id, 'تحديد الفاتورة')] : []),
    { key: 'no', header: 'الفاتورة', sm: 'lead', render: r => <span className="sl-lane"><b className="num">{r.no}</b><span className="num">{r.orderNo ?? ''}{r.contractNo ? ` · ${r.contractNo}` : ''}</span></span>,
      x: [{ path: 'no' }, { path: 'orderNo', label: 'الطلب' }, { path: 'contractNo', label: 'العقد' }] },
    ...(showCustomer ? [{ key: 'cu', header: 'العميل', render: (r: InvoiceListRow) => r.customerName, x: { path: 'customerName' } }] : []),
    { key: 'd', header: 'الإصدار / الاستحقاق', render: r => r.state === 'draft' ? <span className="sub">لم تصدر</span>
      : <span className="sl-lane"><span className="num">{r.issueDate}</span><span className={r.overdue ? 'sl-neg' : undefined}>يستحق <span className="num">{r.dueDate}</span>{r.overdue && <> · متأخرة <b className="num">{r.daysOverdue}</b> يوم</>}</span></span>,
      x: [{ path: 'issueDate', label: 'تاريخ الإصدار', type: 'date' }, { path: 'paymentDays', label: 'مهلة السداد (يوم)', type: 'int' }, { path: 'dueDate', label: 'تاريخ الاستحقاق', type: 'date' },
        { path: 'daysOverdue', label: 'أيام التأخير', type: 'int' }] },
    { key: 't', header: 'الإجمالي', num: true, render: r => <span className="num">{sr(r.total)}</span>,
      x: [{ path: 'subtotal', label: 'قبل الضريبة', type: 'money', sum: true }, { path: 'vat', label: 'الضريبة', type: 'money', sum: true }, { path: 'total', label: 'الإجمالي', type: 'money', sum: true }] },
    { key: 'c', header: 'المحصل', num: true, sm: 'hide', render: r => <span className="num">{sr(r.collected)}</span>, x: { path: 'collected', type: 'money', sum: true } },
    { key: 'o', header: 'المتبقي', num: true, render: r => <b className="num" data-outstanding={r.outstanding}>{sr(r.outstanding)}</b>, x: { path: 'outstanding', type: 'money', sum: true } },
    { key: 's', header: 'الحالة', sm: 'full', render: r => <span className="row" style={{ gap: 6 }}><Badge tone={STATE_TONE[r.state]} dot>{r.stateLabel}</Badge>{r.overdue && <span className="chip tone-crit">متأخرة</span>}</span>,
      x: [{ path: 'stateLabel' }, { path: 'overdue', label: 'متأخرة', type: 'bool' }] },
  ]
}
export function InvoiceRows({ rows, empty, showCustomer = true, sel }: { rows?: InvoiceListRow[]; empty: ReactNode; showCustomer?: boolean; sel?: Selection }) {
  const nav = useNavigate()
  return <DataTable rows={rows} rowKey={r => r.id} onRowClick={r => nav(`/invoices/${r.id}`)} rowAttrs={r => ({ 'data-id': r.id, 'data-state': r.state })} empty={empty}
    rowClass={r => r.overdue ? 'flag' : r.state === 'draft' ? 'warnrow' : undefined} columns={invoiceColumns(showCustomer, sel, rows)} />
}

function InvoicesTab({ inv }: { inv: NonNullable<Detail['invoices']> }) {
  const t = inv.totals
  return <>
    <StatStrip label="فواتير العقد" min={150}>
      <StatTile label="الصادر" value={sr(t.issued.amount)} unit="ر.س" sub={`${t.issued.count} فاتورة`} />
      <StatTile label="المحصل" value={sr(t.collected)} unit="ر.س" tone="ok" />
      <StatTile label="المتبقي" value={sr(t.outstanding)} unit="ر.س" tone={t.outstanding ? 'warn' : ''} />
      <StatTile label="متأخر السداد" value={sr(t.overdue.amount)} unit="ر.س" tone={t.overdue.count ? 'crit' : ''} sub={`${t.overdue.count} فاتورة`} />
    </StatStrip>
    <Card flush title="فواتير العقد" icon={Receipt}><InvoiceRows rows={inv.rows} showCustomer={false} empty={<EmptyState icon={Receipt} title="لا فواتير" text="تُنشأ الفاتورة من الطلب بعد اعتماد رحلاته." />} /></Card>
  </>
}
