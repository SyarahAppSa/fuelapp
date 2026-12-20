// «الفوترة الإلكترونية – المرحلة الثانية» (فاتورة / ZATCA, docs/ZATCA.md).
// • «متابعة الفوترة الإلكترونية» (/einvoicing): every e-document with its state (بانتظار الإرسال، معتمدة، مُبلّغ عنها، مرفوضة، بتحذيرات، متأخرة الإبلاغ)
//   and the platform's reasons; the issued invoices still waiting for data; details (readable copy, phase-2 QR, attempts), XML / PDF, retry; Excel.
// • «إعدادات الفوترة الإلكترونية» (/einvoicing/settings): the billing entity, branches, issuing units (EGS) with the onboarding wizard
//   (OTP → compliance CSID → compliance checks → production CSID), the buyers' tax data, and sandbox test documents.
// • EInvoiceCard: the e-invoice of one customer invoice on its page.
// EInvoicing: View reads; Edit changes and sends (server re-checks; keys and secrets never reach the browser).
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import qrcode from 'qrcode-generator'
import {
  BadgeCheck, Building2, CircleAlert, Cpu, Download, FileCode2, FileText, FlaskConical, KeyRound, MapPin, Plus, RefreshCw, Save, Send, Settings, ShieldCheck, Star, Users as UsersIcon,
} from 'lucide-react'
import { api, can, download, post } from '../api'
import { useMe } from '../App'
import { useAction } from '../ui'
import {
  Alert, Badge, Button, Card, DataTable, DateFilter, Drawer, FactList, Field, FormSection, ListCard, Modal, PageHeader, SaveBar, SearchInput, Skeleton, StatStrip, StatTile, StatusTabs,
  Toolbar, useDebounced, ExportButton, xcols, filterText, shortDate, type Tone, type Column,
} from '../ds'
import { sr } from '../sales'
import '../ds/pages-einvoicing.css'

/* ── types ─────────────────────────────────────────────────────────────── */

type DocStatus = 'Pending' | 'Cleared' | 'Reported' | 'Rejected' | 'Superseded'
export interface EDocRow {
  id: string; sourceKind: string; sourceId: string; sourceNo: string; kind: 'Invoice' | 'CreditNote' | 'DebitNote'; simplified: boolean; typeLabel: string
  status: DocStatus; statusLabel: string; zatcaStatus?: string; validationStatus?: string; lastHttp?: number; environment: string; environmentLabel: string; unit?: string
  icv: number; uuid: string; attempt: number; issuedAt: string; buyerName?: string; originalNo?: string; taxExclusive: number; vat: number; total: number; tries: number
  lastError?: string; firstSentAt?: string; lastTriedAt?: string; nextTryAt?: string; acceptedAt?: string; overdue: boolean; warnings: string[]; errors: string[]; hasCleared: boolean; reasons: string[]
}
interface Need { key?: string; invoiceId: string; no: string; kindLabel?: string; link?: string; send?: string; customerName: string; customerId: string; issuedAt: string; total: number; problems: string[]; ready: boolean }
interface DocList {
  rows: EDocRow[]; needs: Need[]; configured: boolean
  tabs: { all: number; pending: number; cleared: number; reported: number; rejected: number; warnings: number; overdue: number; needs: number }
  totals: { accepted: number; acceptedAmount: number; acceptedVat: number; pendingAmount: number }
  environments: { key: string; label: string; count: number }[]
}
interface DocDetail {
  document: EDocRow; hash: string; pih: string; qr?: string; reason?: string
  attempts: { at: string; endpoint: string; http?: number; outcome: string; ms: number; response?: string }[]
  history: { id: string; attempt: number; icv: number; uuid: string; status: DocStatus; createdAt: string }[]
  readable: {
    title: string; number: string; issueDate: string; issueTime: string; supplyDate?: string; billingReference?: string; reason?: string; icv?: string
    seller: { name: string; vat?: string; address: string }; buyer?: { name: string; vat?: string; id?: string; address: string } | null
    lines: { name: string; qty: number; price: number; net: number; category: string; percent: number; tax: number }[]; taxExclusive: number; tax: number; taxInclusive: number; payable: number
  }
}

const DOC_TONE: Record<DocStatus, Tone> = { Pending: 'warn', Cleared: 'ok', Reported: 'ok', Rejected: 'crit', Superseded: 'muted' }
const ENV_TONE: Record<string, Tone> = { DeveloperPortal: 'info', Simulation: 'warn', Production: 'brand' }

function Qr({ text, size = 4, label = 'رمز الاستجابة السريعة للفاتورة' }: { text: string; size?: number; label?: string }) {
  const q = qrcode(0, 'L'); q.addData(text, 'Byte'); q.make()
  return <img className="einv-qr" src={q.createDataURL(size, 2)} alt={label} width={q.getModuleCount() * size + 4 * size} data-qr />
}

const docPdf = (id: string, no: string) => download(`/api/einvoicing/documents/${id}/pdf`, `${no}.pdf`)
const docXml = (id: string, no: string, cleared = false) => download(`/api/einvoicing/documents/${id}/xml${cleared ? '?cleared=true' : ''}`, `${no}${cleared ? '-cleared' : ''}.xml`)

/* ── «متابعة الفوترة الإلكترونية» ─────────────────────────────────────────── */

/** the source page of an e-document: customer invoices, the books' notes, trade invoices (CI / SI / YI) and their credit notes */
const SOURCE_LINK: Record<string, (id: string) => string> = {
  invoice: id => `/invoices/${id}`, 'credit-note': id => `/accounting/notes/${id}`, 'debit-note': id => `/accounting/notes/${id}`,
  'trade-invoice': id => `/trade/invoices/${id}`, 'trade-credit-note': id => `/trade/invoices/${id}`, 'workshop-invoice': id => `/workshop/jobs/${id}`,
}
const TABS: Record<string, string> = { pending: 'بانتظار الإرسال', cleared: 'معتمدة', reported: 'مُبلّغ عنها', rejected: 'مرفوضة', warnings: 'بتحذيرات', overdue: 'متأخرة الإبلاغ', needs: 'تحتاج بيانات' }
const KINDS: Record<string, string> = { Invoice: 'فواتير', CreditNote: 'إشعارات دائنة', DebitNote: 'إشعارات مدينة' }

function docColumns(open: (r: EDocRow) => void): Column<EDocRow>[] {
  return [
    { key: 'no', header: 'المستند', sm: 'lead', render: r => <span className="sl-lane">
      {SOURCE_LINK[r.sourceKind] ? <Link className="num" to={SOURCE_LINK[r.sourceKind](r.sourceId)} onClick={e => e.stopPropagation()}><b>{r.sourceNo}</b></Link> : <b className="num">{r.sourceNo}</b>}
      <span>{r.typeLabel}{r.originalNo && <> على <span className="num">{r.originalNo}</span></>}</span></span> },
    { key: 'b', header: 'المشتري', wrap: true, render: r => r.buyerName ?? <span className="sub">—</span> },
    { key: 'd', header: 'التاريخ', render: r => <span className="num">{shortDate(r.issuedAt)}</span> },
    { key: 'i', header: 'ICV', num: true, sm: 'hide', render: r => <span className="num">{r.icv}</span> },
    { key: 't', header: 'الإجمالي', num: true, render: r => <b className="num">{sr(r.total)}</b> },
    { key: 's', header: 'الحالة', wrap: true, render: r => <span className="sl-lane">
      <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}><Badge tone={DOC_TONE[r.status]} dot data-status={r.status}>{r.statusLabel}</Badge>
        {r.warnings.length > 0 && <Badge tone="warn">تحذيرات {r.warnings.length}</Badge>}{r.overdue && <Badge tone="crit">تجاوز 24 ساعة</Badge>}</span>
      {r.reasons.length > 0 && <span className={r.status === 'Rejected' ? 'sl-neg' : 'sub'} data-reason>{r.reasons.slice(0, 2).join(' · ')}</span>}</span> },
    { key: 'e', header: 'البيئة', sm: 'hide', render: r => <Badge tone={ENV_TONE[r.environment] ?? 'neutral'}>{r.environmentLabel}</Badge> },
    { key: 'a', header: '', render: r => <Button size="sm" variant="quiet" onClick={e => { e.stopPropagation(); open(r) }} data-act="open">التفاصيل</Button> },
  ]
}

export default function EInvoicingMonitor() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const st = params.get('status') ?? ''
  const kind = params.get('kind') ?? ''
  const [range, setRange] = useState({ from: params.get('from') ?? '', to: params.get('to') ?? '' })
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 350)
  const [openId, setOpenId] = useState<string | null>(params.get('doc'))
  const act = useAction()
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const qs = () => new URLSearchParams(Object.entries({ status: st, kind, from: range.from, to: range.to, q: dq.trim() }).filter(([, v]) => v)).toString()
  const list = useQuery({ queryKey: ['einvoicing', 'documents', st, kind, range.from, range.to, dq], queryFn: () => api<DocList>(`/api/einvoicing/documents?${qs()}`) })
  const d = list.data
  const edit = can(me, 'EInvoicing', 'Edit')
  const cols = docColumns(r => setOpenId(r.id))
  const xextra = [
    { path: 'uuid', label: 'UUID' }, { path: 'taxExclusive', label: 'قبل الضريبة', type: 'money' as const, sum: true }, { path: 'vat', label: 'الضريبة', type: 'money' as const, sum: true },
    { path: 'zatcaStatus', label: 'حالة المنصة' }, { path: 'validationStatus', label: 'نتيجة التحقق' }, { path: 'tries', label: 'المحاولات', type: 'int' as const },
    { path: 'unit', label: 'الوحدة' }, { path: 'acceptedAt', label: 'وقت القبول', type: 'datetime' as const }, { path: 'reasons', label: 'الأسباب / التحذيرات' },
  ]
  return (
    <>
      <PageHeader title="متابعة الفوترة الإلكترونية" icon={ShieldCheck} subtitle="مستندات «فاتورة» (المرحلة الثانية): الاعتماد للفواتير الضريبية، والإبلاغ للمبسطة خلال 24 ساعة، وأسباب الرفض والتحذيرات."
        actions={<Button icon={Settings} to="/einvoicing/settings">الإعدادات والربط</Button>} />
      {list.isError && <div className="err" role="alert">{(list.error as Error).message}</div>}
      {d && !d.configured && <Alert tone="warn">لا توجد وحدة إصدار مفعّلة بعد. أكمل بيانات الكيان المفوتر وربط وحدة في <Link to="/einvoicing/settings">إعدادات الفوترة الإلكترونية</Link>.</Alert>}
      {d?.environments.some(e => e.key !== 'Production') && <Alert tone="info">بعض المستندات أُرسلت إلى بيئة اختبار ({d.environments.filter(e => e.key !== 'Production').map(e => `${e.label}: ${e.count}`).join('، ')}) — ليس لها أثر نظامي.</Alert>}
      <StatStrip label="ملخص الفوترة الإلكترونية" min={150}>
        <StatTile label="معتمدة / مُبلّغ عنها" icon={BadgeCheck} value={d ? d.totals.accepted : '…'} sub={d ? `${sr(d.totals.acceptedAmount)} ر.س · ضريبة ${sr(d.totals.acceptedVat)}` : undefined} tone="ok" data-kpi="accepted" />
        <StatTile label="بانتظار الإرسال" icon={RefreshCw} value={d?.tabs.pending ?? '…'} sub={d ? `${sr(d.totals.pendingAmount)} ر.س` : undefined} tone={d?.tabs.pending ? 'warn' : ''} data-kpi="pending" />
        <StatTile label="مرفوضة" icon={CircleAlert} value={d?.tabs.rejected ?? '…'} tone={d?.tabs.rejected ? 'crit' : ''} data-kpi="rejected" />
        <StatTile label="فواتير تحتاج بيانات" icon={UsersIcon} value={d?.tabs.needs ?? '…'} tone={d?.tabs.needs ? 'warn' : ''} data-kpi="needs" />
      </StatStrip>
      {act.banner}
      <ListCard tabs={<StatusTabs label="حالة المستند" value={st} onChange={k => set('status', k)} items={[
        { key: '', label: 'الكل', count: d?.tabs.all }, { key: 'pending', label: TABS.pending, count: d?.tabs.pending, tone: 'warn' }, { key: 'cleared', label: TABS.cleared, count: d?.tabs.cleared },
        { key: 'reported', label: TABS.reported, count: d?.tabs.reported }, { key: 'rejected', label: TABS.rejected, count: d?.tabs.rejected, tone: 'crit' },
        { key: 'warnings', label: TABS.warnings, count: d?.tabs.warnings }, { key: 'overdue', label: TABS.overdue, count: d?.tabs.overdue, tone: 'crit' },
        { key: 'needs', label: TABS.needs, count: d?.tabs.needs, tone: 'warn', attrs: { 'data-tab': 'needs' } }]} />}
        toolbar={<Toolbar end={<>{st !== 'needs' && <ExportButton title="الفوترة الإلكترونية" path={`/api/einvoicing/documents?${qs()}`} rows="rows" columns={xcols(cols.filter(c => c.key !== 'a'), xextra)}
            filters={filterText([['الحالة', TABS[st]], ['النوع', KINDS[kind]], ['من', range.from], ['إلى', range.to], ['بحث', dq.trim()]])} />}
          <span className="sub"><b className="num">{st === 'needs' ? d?.needs.length ?? 0 : d?.rows.length ?? 0}</b> مستند</span></>}>
          <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="رقم المستند أو المشتري أو UUID" aria-label="بحث في المستندات" maxLength={60} />
          <select value={kind} onChange={e => set('kind', e.target.value)} aria-label="نوع المستند"><option value="">كل الأنواع</option>
            {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <DateFilter from={range.from} to={range.to} onChange={r => { setRange(r); const p = new URLSearchParams(params); for (const k of ['from', 'to'] as const) { if (r[k]) p.set(k, r[k]); else p.delete(k) } setParams(p, { replace: true }) }} />
        </Toolbar>}>
        {st === 'needs'
          ? <DataTable rows={d?.needs} rowKey={n => n.key ?? n.invoiceId} loading={list.isLoading} empty="كل الفواتير والإشعارات الصادرة لها مستند إلكتروني." rowAttrs={n => ({ 'data-need': n.no })} columns={[
              { key: 'no', header: 'المستند', sm: 'lead', render: n => <span className="sl-lane"><Link className="num" to={n.link ?? `/invoices/${n.invoiceId}`}><b>{n.no}</b></Link>{n.kindLabel && n.kindLabel !== 'فاتورة' && <span>{n.kindLabel}</span>}</span> },
              { key: 'c', header: 'العميل', render: n => n.customerName },
              { key: 'd', header: 'صدرت', render: n => <span className="num">{shortDate(n.issuedAt)}</span> },
              { key: 't', header: 'الإجمالي', num: true, render: n => <b className="num">{sr(n.total)}</b> },
              { key: 'p', header: 'المطلوب', wrap: true, render: n => <span className={n.ready ? 'sub' : 'sl-neg'}>{n.problems.join(' ')}</span> },
              { key: 'a', header: '', render: n => <span className="row" style={{ gap: 4 }}>
                {!n.ready && <Button size="sm" variant="quiet" to={`/einvoicing/settings?customer=${n.customerId}#buyers`}>بيانات العميل</Button>}
                {n.ready && edit && <Button size="sm" variant="primary" icon={Send} loading={act.busy} onClick={() => act.run(() => post(n.send ?? `/api/invoices/${n.invoiceId}/einvoice`), `أُرسلت ${n.no} إلى الهيئة.`)}>إرسال الآن</Button>}</span> },
            ]} />
          : <DataTable rows={d?.rows} rowKey={r => r.id} loading={list.isLoading} onRowClick={r => setOpenId(r.id)} rowAttrs={r => ({ 'data-doc': r.sourceNo, 'data-status': r.status })}
              rowClass={r => r.status === 'Rejected' || r.overdue ? 'flag' : undefined}
              empty={d?.tabs.all ? 'لا مستندات مطابقة.' : 'لا مستندات إلكترونية بعد. تُصدر مع إصدار الفاتورة بعد تفعيل الربط.'} columns={cols} />}
      </ListCard>
      <DocDrawer id={openId} onClose={() => setOpenId(null)} edit={edit} />
    </>
  )
}

export function DocDrawer({ id, onClose, edit }: { id: string | null; onClose: () => void; edit: boolean }) {
  const act = useAction()
  const q = useQuery({ queryKey: ['einvoicing', 'document', id], queryFn: () => api<DocDetail>(`/api/einvoicing/documents/${id}`), enabled: !!id })
  useEffect(() => { act.clear() }, [id])   // eslint-disable-line react-hooks/exhaustive-deps
  const x = q.data, r = x?.document
  const retryable = r && (r.status === 'Pending' || (r.status === 'Rejected' && ['invoice', 'credit-note', 'debit-note', 'trade-invoice', 'trade-credit-note', 'workshop-invoice'].includes(r.sourceKind)))
  return (
    <Drawer open={!!id} onClose={onClose} width={640} title={r ? `${r.typeLabel} ${r.sourceNo}` : 'المستند الإلكتروني'} footer={r && <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Button icon={FileText} onClick={() => act.run(() => docPdf(r.id, r.sourceNo), 'نُزّلت النسخة المقروءة.')}>النسخة المقروءة PDF</Button>
      <Button icon={FileCode2} onClick={() => act.run(() => docXml(r.id, r.sourceNo), 'نُزّل ملف XML.')}>XML المرسل</Button>
      {r.hasCleared && <Button icon={Download} onClick={() => act.run(() => docXml(r.id, r.sourceNo, true), 'نُزّل XML المعتمد.')}>XML المعتمد من الهيئة</Button>}
      {edit && retryable && <Button variant="primary" icon={RefreshCw} loading={act.busy} onClick={() => act.run(() => post(`/api/einvoicing/documents/${r.id}/retry`),
        r.status === 'Pending' ? 'أُعيد الإرسال بالمستند نفسه.' : 'أُعيد إصدار المستند بعد التصحيح.')} data-act="retry">{r.status === 'Pending' ? 'إعادة المحاولة الآن' : 'إعادة الإصدار بعد التصحيح'}</Button>}
    </span>}>
      {q.isError && <div className="err" role="alert">{(q.error as Error).message}</div>}
      {!x && !q.isError && <Skeleton lines={6} h={16} gap={12} />}
      {act.banner}
      {x && r && <div className="einv-detail" data-doc-detail={r.sourceNo}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          <Badge tone={DOC_TONE[r.status]} dot>{r.statusLabel}</Badge><Badge tone={ENV_TONE[r.environment] ?? 'neutral'}>{r.environmentLabel}</Badge>
          {r.validationStatus && <Badge tone={r.validationStatus === 'PASS' ? 'ok' : r.validationStatus === 'WARNING' ? 'warn' : 'crit'}>التحقق: {r.validationStatus}</Badge>}
        </div>
        {r.errors.length > 0 && <Alert tone="crit"><b>أسباب الرفض:</b><ul className="einv-msgs">{r.errors.map((m, i) => <li key={i} dir="auto">{m}</li>)}</ul>
          {r.sourceKind !== 'test' && 'صحّح البيانات (العميل أو الكيان المفوتر) ثم «إعادة الإصدار بعد التصحيح» — يصدر مستند جديد برقم تسلسلي جديد ويبقى المرفوض في السجل. الفاتورة أو الإشعار نفسه وقيده لا يتغيران.'}</Alert>}
        {r.warnings.length > 0 && <Alert tone="warn"><b>تحذيرات المنصة:</b><ul className="einv-msgs">{r.warnings.map((m, i) => <li key={i} dir="auto">{m}</li>)}</ul></Alert>}
        {r.status === 'Pending' && r.lastError && <Alert tone="warn">{r.lastError}{r.nextTryAt && <> — المحاولة التالية {shortDate(r.nextTryAt)}</>}</Alert>}
        <div className="einv-split">
          <FactList items={[
            { k: 'المشتري', v: r.buyerName ?? '—' },
            r.originalNo ? { k: 'على الفاتورة', v: <span className="num">{r.originalNo}</span> } : null,
            x.reason ? { k: 'السبب', v: x.reason } : null,
            { k: 'الإجمالي', v: <b className="num">{sr(r.total)} ر.س</b> }, { k: 'الضريبة', v: <span className="num">{sr(r.vat)}</span> },
            { k: 'الوحدة', v: r.unit ?? '—' }, { k: 'العداد (ICV)', v: <span className="num">{r.icv}</span> },
            { k: 'UUID', v: <code className="num einv-code">{r.uuid}</code> }, { k: 'الهاش', v: <code className="einv-code">{x.hash}</code> },
            { k: 'هاش المستند السابق', v: <code className="einv-code">{x.pih}</code> },
            { k: 'أول إرسال', v: r.firstSentAt ? shortDate(r.firstSentAt) : '—' }, { k: 'القبول', v: r.acceptedAt ? shortDate(r.acceptedAt) : '—' },
          ]} />
          {x.qr && <figure className="einv-qrbox"><Qr text={x.qr} /><figcaption className="sub">{r.status === 'Cleared' ? 'رمز الفاتورة المعتمدة من الهيئة' : r.simplified ? 'رمز المرحلة الثانية (مختوم)' : 'يُستبدل برمز الهيئة بعد الاعتماد'}</figcaption></figure>}
        </div>
        <Card flush title="النسخة المقروءة" sub={`${x.readable.title} · ${x.readable.issueDate} ${x.readable.issueTime}${x.readable.supplyDate ? ` · التوريد ${x.readable.supplyDate}` : ''}`}>
          <div className="einv-parties">
            <div><b>البائع</b><span>{x.readable.seller.name}</span><span className="num">{x.readable.seller.vat}</span><span className="sub">{x.readable.seller.address}</span></div>
            <div><b>المشتري</b>{x.readable.buyer ? <><span>{x.readable.buyer.name}</span><span className="num">{x.readable.buyer.vat ?? x.readable.buyer.id}</span><span className="sub">{x.readable.buyer.address}</span></> : <span className="sub">مستهلك (مبسطة)</span>}</div>
          </div>
          <DataTable rows={x.readable.lines} rowKey={l => l.name + l.net} columns={[
            { key: 'n', header: 'البند', sm: 'lead', wrap: true, render: l => l.name },
            { key: 'q', header: 'الكمية', num: true, render: l => <span className="num">{l.qty.toLocaleString('en-US')}</span> },
            { key: 'p', header: 'السعر', num: true, render: l => <span className="num">{l.price.toLocaleString('en-US', { maximumFractionDigits: 4 })}</span> },
            { key: 'c', header: 'الفئة', sm: 'hide', render: l => <span className="num">{l.category} {l.percent}%</span> },
            { key: 'a', header: 'الصافي', num: true, render: l => <span className="num">{sr(l.net)}</span> },
          ]} footer={<><tr><td colSpan={4}>الإجمالي قبل الضريبة</td><td className="num">{sr(x.readable.taxExclusive)}</td></tr>
            <tr><td colSpan={4}>ضريبة القيمة المضافة</td><td className="num">{sr(x.readable.tax)}</td></tr>
            <tr><td colSpan={4}><b>الإجمالي شامل الضريبة</b></td><td className="num"><b>{sr(x.readable.taxInclusive)}</b></td></tr></>} />
        </Card>
        <Card flush title="سجل الإرسال" sub="كل محاولة بردّ المنصة (دون بيانات الاعتماد).">
          <DataTable rows={x.attempts} rowKey={a => a.at} empty="لم يُرسل بعد." columns={[
            { key: 't', header: 'الوقت', sm: 'lead', render: a => <span className="num">{shortDate(a.at)}</span> },
            { key: 'e', header: 'المسار', render: a => a.endpoint === 'clearance' ? 'اعتماد' : 'إبلاغ' },
            { key: 'h', header: 'HTTP', num: true, render: a => <span className="num">{a.http ?? '—'}</span> },
            { key: 'o', header: 'النتيجة', render: a => <Badge tone={a.outcome === 'CLEARED' || a.outcome === 'REPORTED' ? 'ok' : a.outcome === 'REJECTED' ? 'crit' : 'warn'}>{a.outcome}</Badge> },
            { key: 'm', header: 'المدة', num: true, sm: 'hide', render: a => <span className="num">{a.ms} ms</span> },
          ]} />
        </Card>
        {x.history.length > 1 && <Card flush title="المحاولات السابقة لهذا المصدر">
          <DataTable rows={x.history} rowKey={h => h.id} columns={[
            { key: 'a', header: '#', render: h => <span className="num">{h.attempt}</span> }, { key: 'i', header: 'ICV', num: true, render: h => <span className="num">{h.icv}</span> },
            { key: 's', header: 'الحالة', render: h => <Badge tone={DOC_TONE[h.status]}>{h.status}</Badge> }, { key: 'u', header: 'UUID', sm: 'hide', render: h => <code className="einv-code">{h.uuid}</code> },
          ]} />
        </Card>}
      </div>}
    </Drawer>
  )
}

/* ── e-invoice card on the invoice page ──────────────────────────────────── */

type CardDoc = Pick<EDocRow, 'id' | 'status' | 'statusLabel' | 'typeLabel' | 'simplified' | 'environment' | 'environmentLabel' | 'icv' | 'uuid' | 'attempt' | 'tries' | 'lastError' | 'acceptedAt' | 'firstSentAt' | 'warnings' | 'errors' | 'hasCleared'> & { hash?: string }
interface InvoiceEInvoice {
  configured: boolean; canSend: boolean; issued: boolean; problems: string[]
  document: CardDoc | null
  /** trade invoices: the credit note of a cancelled e-invoiced invoice, and the disbursements kept outside the tax invoice */
  credit?: CardDoc | null; cancelled?: boolean; disbursementsOutside?: number
}

/** The e-invoice of a customer invoice (default) or of another source page (`path`: GET for the status, POST to send — e.g. a trade invoice). */
export function EInvoiceCard({ invoiceId, path }: { invoiceId?: string; path?: string }) {
  const act = useAction()
  const [open, setOpen] = useState(false)
  const url = path ?? `/api/invoices/${invoiceId}/einvoice`
  const q = useQuery({ queryKey: ['einvoicing', 'invoice', url], queryFn: () => api<InvoiceEInvoice>(url) })
  const x = q.data
  if (!x || (!x.configured && !x.document)) return null
  const d = x.document, c = x.credit
  const send = () => act.run(async () => { await post(url); await q.refetch() }, x.cancelled ? 'أُرسل الإشعار الدائن إلى الهيئة.' : 'أُرسلت الفاتورة إلى الهيئة.')
  return (
    <Card title="الفوترة الإلكترونية (فاتورة)" className="noprint" data-einvoice={d?.status ?? 'none'} actions={<Link to="/einvoicing" className="sub">متابعة الفوترة الإلكترونية</Link>}>
      {act.banner}
      {!d && !x.issued && <p className="sub">تُصدر الفاتورة الإلكترونية وتُرسل إلى الهيئة عند إصدار الفاتورة.</p>}
      {!d && x.issued && <>
        {x.problems.length > 0 ? <Alert tone="warn"><b>لم تُرسل بعد:</b> {x.problems.join(' ')}</Alert> : <p className="sub">جاهزة للإرسال؛ تُرسل مع الدفعة التالية.</p>}
        <div className="row" style={{ gap: 6 }}>
          {x.problems.length > 0 && x.canSend && <Button size="sm" to="/einvoicing/settings#buyers">استكمال البيانات</Button>}
          {x.problems.length === 0 && x.canSend && <Button size="sm" variant="primary" icon={Send} loading={act.busy} onClick={send}>إرسال إلى الهيئة الآن</Button>}
        </div>
      </>}
      {d && <>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          <Badge tone={DOC_TONE[d.status]} dot data-einv-status={d.status}>{d.statusLabel}</Badge><Badge tone="neutral">{d.typeLabel}</Badge>
          <Badge tone={ENV_TONE[d.environment] ?? 'neutral'}>{d.environmentLabel}</Badge>
        </div>
        {d.errors.length > 0 && <Alert tone="crit"><ul className="einv-msgs">{d.errors.map((m, i) => <li key={i} dir="auto">{m}</li>)}</ul></Alert>}
        {d.warnings.length > 0 && <Alert tone="warn"><ul className="einv-msgs">{d.warnings.map((m, i) => <li key={i} dir="auto">{m}</li>)}</ul></Alert>}
        {d.status === 'Pending' && d.lastError && <Alert tone="warn">{d.lastError}</Alert>}
        <FactList items={[
          { k: 'UUID', v: <code className="einv-code">{d.uuid}</code> }, { k: 'العداد (ICV)', v: <span className="num">{d.icv}</span> },
          { k: 'القبول', v: d.acceptedAt ? shortDate(d.acceptedAt) : '—' }, { k: 'المحاولات', v: <span className="num">{d.tries}</span> },
        ]} />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <Button size="sm" onClick={() => setOpen(true)}>التفاصيل والرمز</Button>
          <Button size="sm" icon={FileCode2} onClick={() => act.run(() => docXml(d.id, 'einvoice', d.hasCleared), 'نُزّل ملف XML.')}>XML</Button>
          {x.canSend && (d.status === 'Pending' || d.status === 'Rejected') && <Button size="sm" variant="primary" icon={RefreshCw} loading={act.busy} onClick={send}>
            {d.status === 'Pending' ? 'إعادة المحاولة' : 'إعادة الإصدار بعد التصحيح'}</Button>}
        </div>
        <DocDrawer id={open ? d.id : null} onClose={() => setOpen(false)} edit={x.canSend} />
      </>}
      {!!x.disbursementsOutside && <p className="sub" data-einv-outside={x.disbursementsOutside}>المصروفات المستردة نيابة عن العميل ({sr(x.disbursementsOutside)}) خارج الفاتورة الضريبية الإلكترونية: لا تخضع للضريبة ولا تُكتب مع البنود الخاضعة.</p>}
      {x.cancelled && d && d.status !== 'Rejected' && <div data-einv-credit={c?.status ?? 'none'} style={{ marginTop: 8 }}>
        <b>الإشعار الدائن لإلغاء الفاتورة:</b>{' '}
        {c ? <><Badge tone={DOC_TONE[c.status]} dot>{c.statusLabel}</Badge> <span className="num sub">ICV {c.icv}</span>
          {x.canSend && (c.status === 'Pending' || c.status === 'Rejected') && <Button size="sm" variant="primary" icon={RefreshCw} loading={act.busy} onClick={send}>{c.status === 'Pending' ? 'إعادة المحاولة' : 'إعادة الإصدار بعد التصحيح'}</Button>}</>
          : x.canSend ? <Button size="sm" variant="primary" icon={Send} loading={act.busy} onClick={send}>إرسال الإشعار الدائن</Button> : <span className="sub">يُرسل مع الدفعة التالية.</span>}
      </div>}
    </Card>
  )
}

/* ── «إعدادات الفوترة الإلكترونية» ─────────────────────────────────────────── */

interface Profile {
  legalNameAr: string; legalNameEn?: string; vatNumber: string; idScheme: string; idValue: string; street: string; buildingNo: string; district: string; city: string; postalCode: string
  additionalNo?: string; industry: string; paymentMeansCode: string; autoSubmit: boolean; activeFrom?: string; zeroCategory: string; zeroReasonCode?: string; zeroReason?: string; updatedAt: string
}
interface Branch { id: string; name: string; street?: string; buildingNo?: string; district?: string; city?: string; postalCode?: string; additionalNo?: string; isActive: boolean }
interface CheckRow { document: string; label: string; http: number; status?: string; validation?: string; warnings: { code?: string; message?: string }[]; errors: { code?: string; message?: string }[]; passed: boolean }
interface Unit {
  id: string; name: string; branchId?: string; branch?: string; environment: string; environmentLabel: string; status: string; statusLabel: string; step: number; serial: string; commonName: string
  location: string; industry: string; invoiceType: string; isDefault: boolean; hasKey: boolean; complianceRequestId?: string; certificateSubject?: string; certificateIssuer?: string
  certificateExpiry?: string; lastIcv: number; createdAt: string; activatedAt?: string; documents: number; checks?: { at: string; results: CheckRow[] } | null
}
interface Settings {
  profile: Profile | null; problems: string[]; canEdit: boolean; company: { name: string; currency: string; vatRate: number }
  branches: Branch[]; units: Unit[]; environments: { key: string; label: string; url: string }[]; sellerSchemes: string[]; buyerSchemes: string[]
}
interface BuyerRow { id: string; name: string; site: string; project?: string; ready: boolean; problems: string[]; type: string
  buyer: { legalName: string; vatNumber?: string; idScheme?: string; idValue?: string; street?: string; buildingNo?: string; district?: string; city?: string; postalCode?: string; additionalNo?: string; country: string; simplified: boolean } | null }

const SCHEME_LABEL: Record<string, string> = { CRN: 'سجل تجاري', MOM: 'ترخيص وزارة الموارد البشرية', MLS: 'ترخيص البلدية', '700': 'الرقم الموحد 700', SAG: 'ترخيص وزارة الاستثمار', OTH: 'معرّف آخر',
  TIN: 'الرقم المميز', NAT: 'هوية وطنية', GCC: 'هوية خليجية', IQA: 'إقامة', PAS: 'جواز سفر' }
const PAYMENT: Record<string, string> = { '10': 'نقدًا', '30': 'تحويل بنكي (آجل)', '42': 'حساب بنكي', '48': 'بطاقة', '1': 'غير محدد' }
const INVOICE_TYPES: Record<string, string> = { '1100': 'ضريبية ومبسطة', '1000': 'ضريبية فقط', '0100': 'مبسطة فقط' }
const fd = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }
const blank = (v?: string) => (v ?? '').trim() || null

export function EInvoicingSettings() {
  const act = useAction()
  const [params] = useSearchParams()
  const q = useQuery({ queryKey: ['einvoicing', 'settings'], queryFn: () => api<Settings>('/api/einvoicing/settings') })
  const [unitModal, setUnitModal] = useState(false)
  const [branchEdit, setBranchEdit] = useState<Branch | 'new' | null>(null)
  const [wizard, setWizard] = useState<string | null>(null)
  if (q.isError) return <><PageHeader title="إعدادات الفوترة الإلكترونية" icon={Settings} /><div className="err" role="alert">{(q.error as Error).message}</div></>
  const s = q.data
  if (!s) return <><PageHeader title="إعدادات الفوترة الإلكترونية" icon={Settings} crumbs={[{ label: 'متابعة الفوترة الإلكترونية', to: '/einvoicing' }]} /><div className="ds-card" style={{ padding: 20 }}><Skeleton lines={6} h={18} gap={14} /></div></>
  const ro = !s.canEdit, p = s.profile
  const active = s.units.find(u => u.status === 'Active' && u.isDefault) ?? s.units.find(u => u.status === 'Active')
  function saveProfile(e: FormEvent<HTMLFormElement>) {
    const v = fd(e)
    act.run(() => api('/api/einvoicing/profile', { method: 'PUT', body: JSON.stringify({
      legalNameAr: v.legalNameAr, legalNameEn: blank(v.legalNameEn), vatNumber: v.vatNumber.trim(), idScheme: v.idScheme, idValue: v.idValue.trim(), street: v.street, buildingNo: v.buildingNo.trim(),
      district: v.district, city: v.city, postalCode: v.postalCode.trim(), additionalNo: blank(v.additionalNo), industry: blank(v.industry), paymentMeansCode: v.paymentMeansCode,
      autoSubmit: v.autoSubmit === 'on', activeFrom: v.activeFrom ? new Date(`${v.activeFrom}T00:00:00+03:00`).toISOString() : null,
      zeroCategory: v.zeroCategory, zeroReasonCode: blank(v.zeroReasonCode), zeroReason: blank(v.zeroReason),
    }) }), 'حُفظت بيانات الكيان المفوتر.')
  }
  return (
    <>
      <PageHeader title="إعدادات الفوترة الإلكترونية" icon={Settings} crumbs={[{ label: 'متابعة الفوترة الإلكترونية', to: '/einvoicing' }]}
        subtitle="الربط مع منصة «فاتورة» (المرحلة الثانية): الكيان المفوتر، الفروع، وحدات إصدار الفواتير وشهاداتها، وبيانات العملاء الضريبية."
        chips={active ? <Badge tone="ok" dot>مفعّلة: {active.name} · {active.environmentLabel}</Badge> : <Badge tone="warn" dot>غير مفعّلة</Badge>} />
      {act.banner}
      <form className="ds-card adm-formcard" onSubmit={saveProfile} aria-label="الكيان المفوتر" data-form="profile">
        <FormSection title="الكيان المفوتر" icon={Building2} desc="كما في شهادة التسجيل في ضريبة القيمة المضافة. تظهر في كل فاتورة إلكترونية وفي طلب الشهادة (CSR).">
          <Field label="الاسم القانوني (عربي)" required><input name="legalNameAr" defaultValue={p?.legalNameAr ?? s.company.name} maxLength={200} required disabled={ro} /></Field>
          <Field label="الاسم القانوني (إنجليزي)"><input name="legalNameEn" defaultValue={p?.legalNameEn ?? ''} maxLength={200} disabled={ro} dir="ltr" /></Field>
          <Field label="الرقم الضريبي" hint="15 رقمًا يبدأ وينتهي بالرقم 3" required><input name="vatNumber" defaultValue={p?.vatNumber ?? ''} inputMode="numeric" pattern="3[0-9]{13}3" maxLength={15} required disabled={ro} dir="ltr" /></Field>
          <Field label="نوع المعرّف الآخر" required><select name="idScheme" defaultValue={p?.idScheme ?? 'CRN'} disabled={ro}>{s.sellerSchemes.map(k => <option key={k} value={k}>{SCHEME_LABEL[k] ?? k} ({k})</option>)}</select></Field>
          <Field label="رقم المعرّف (السجل التجاري…)" required><input name="idValue" defaultValue={p?.idValue ?? ''} maxLength={50} required disabled={ro} dir="ltr" /></Field>
          <Field label="النشاط (لطلب الشهادة)"><input name="industry" defaultValue={p?.industry ?? ''} maxLength={100} disabled={ro} placeholder="نقل وتوريد الوقود" /></Field>
        </FormSection>
        <FormSection title="العنوان الوطني" icon={MapPin} desc="العنوان المسجل لدى الهيئة؛ رقم المبنى 4 أرقام والرمز البريدي 5 أرقام.">
          <Field label="الشارع" required><input name="street" defaultValue={p?.street ?? ''} maxLength={127} required disabled={ro} /></Field>
          <Field label="رقم المبنى" required><input name="buildingNo" defaultValue={p?.buildingNo ?? ''} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required disabled={ro} dir="ltr" /></Field>
          <Field label="الحي" required><input name="district" defaultValue={p?.district ?? ''} maxLength={127} required disabled={ro} /></Field>
          <Field label="المدينة" required><input name="city" defaultValue={p?.city ?? ''} maxLength={127} required disabled={ro} /></Field>
          <Field label="الرمز البريدي" required><input name="postalCode" defaultValue={p?.postalCode ?? ''} inputMode="numeric" pattern="[0-9]{5}" maxLength={5} required disabled={ro} dir="ltr" /></Field>
          <Field label="الرقم الإضافي"><input name="additionalNo" defaultValue={p?.additionalNo ?? ''} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} disabled={ro} dir="ltr" /></Field>
        </FormSection>
        <FormSection title="الإرسال" icon={Send} desc="مع الإرسال التلقائي تُختم الفاتورة وتُرسل عند إصدارها؛ ما يتعذر يُعاد تلقائيًا بالمستند نفسه، والمرفوض يظهر في المتابعة بسببه.">
          <Field label="الإرسال التلقائي عند الإصدار" inline><input type="checkbox" name="autoSubmit" defaultChecked={p?.autoSubmit ?? true} disabled={ro} /></Field>
          <Field label="يبدأ من تاريخ" hint="الفواتير الصادرة قبله لا تُرسل"><input type="date" name="activeFrom" defaultValue={p?.activeFrom ? p.activeFrom.slice(0, 10) : ''} disabled={ro} /></Field>
          <Field label="طريقة الدفع الافتراضية"><select name="paymentMeansCode" defaultValue={p?.paymentMeansCode ?? '30'} disabled={ro}>{Object.entries(PAYMENT).map(([k, v]) => <option key={k} value={k}>{v} ({k})</option>)}</select></Field>
          <Field label="البنود بنسبة 0%" hint="فئة الضريبة وسببها كما تعتمده المالية"><select name="zeroCategory" defaultValue={p?.zeroCategory ?? 'O'} disabled={ro}>
            <option value="Z">خاضعة بنسبة صفر (Z)</option><option value="E">معفاة (E)</option><option value="O">خارج نطاق الضريبة (O)</option></select></Field>
          <Field label="رمز سبب الإعفاء / الصفر" hint="مثل VATEX-SA-34-1"><input name="zeroReasonCode" defaultValue={p?.zeroReasonCode ?? ''} maxLength={30} disabled={ro} dir="ltr" /></Field>
          <Field label="نص السبب"><input name="zeroReason" defaultValue={p?.zeroReason ?? ''} maxLength={200} disabled={ro} /></Field>
        </FormSection>
        {s.problems.length > 0 && p && <div style={{ padding: '0 16px' }}><Alert tone="warn">{s.problems.join(' ')}</Alert></div>}
        {s.canEdit ? <SaveBar actions={<Button type="submit" variant="primary" icon={Save} loading={act.busy}>حفظ بيانات الكيان</Button>}>كل تغيير يُسجَّل في سجل التدقيق.</SaveBar>
          : <div className="co-ro"><Alert tone="info">التعديل لمن يملك صلاحية «الفوترة الإلكترونية: تعديل».</Alert></div>}
      </form>

      <Card flush title="الفروع" sub="يظهر عنوان الفرع في فواتير وحداته (اختياري؛ بدونه يُستخدم عنوان الكيان)." icon={MapPin}
        actions={s.canEdit && <Button size="sm" icon={Plus} onClick={() => setBranchEdit('new')}>إضافة فرع</Button>}>
        <DataTable rows={s.branches} rowKey={b => b.id} empty="لا فروع؛ تُستخدم بيانات الكيان." columns={[
          { key: 'n', header: 'الفرع', sm: 'lead', render: b => <b>{b.name}</b> },
          { key: 'a', header: 'العنوان', wrap: true, render: b => [b.street, b.buildingNo, b.district, b.city, b.postalCode].filter(Boolean).join('، ') || <span className="sub">عنوان الكيان</span> },
          { key: 's', header: 'الحالة', render: b => <Badge tone={b.isActive ? 'ok' : 'muted'}>{b.isActive ? 'نشط' : 'موقوف'}</Badge> },
          { key: 'e', header: '', render: b => s.canEdit && <Button size="sm" variant="quiet" onClick={() => setBranchEdit(b)}>تعديل</Button> },
        ]} />
      </Card>

      <Card flush title="وحدات إصدار الفواتير (EGS)" icon={Cpu} sub="لكل وحدة مفتاح خاص وشهادة من الهيئة. التفعيل: رمز OTP من بوابة فاتورة ← شهادة الامتثال ← فحوص الامتثال ← شهادة الإنتاج."
        actions={s.canEdit && <Button size="sm" icon={Plus} onClick={() => setUnitModal(true)} disabled={s.problems.length > 0} title={s.problems.length ? 'أكمل بيانات الكيان أولًا' : undefined}>إضافة وحدة</Button>}>
        <DataTable rows={s.units} rowKey={u => u.id} rowAttrs={u => ({ 'data-unit': u.name, 'data-unit-status': u.status })} empty="لا وحدات بعد." columns={[
          { key: 'n', header: 'الوحدة', sm: 'lead', render: u => <span className="sl-lane"><b>{u.name}{u.isDefault && <Star size={13} aria-label="الافتراضية" style={{ marginInlineStart: 4 }} />}</b><span className="num" dir="ltr">{u.serial}</span></span> },
          { key: 'e', header: 'البيئة', render: u => <Badge tone={ENV_TONE[u.environment] ?? 'neutral'}>{u.environmentLabel}</Badge> },
          { key: 's', header: 'الحالة', render: u => <span className="sl-lane"><Badge tone={u.status === 'Active' ? 'ok' : u.status === 'Retired' ? 'muted' : 'warn'} dot>{u.statusLabel}</Badge>
            {u.certificateExpiry && <span className="sub">الشهادة حتى <span className="num">{u.certificateExpiry.slice(0, 10)}</span></span>}</span> },
          { key: 't', header: 'المستندات', num: true, sm: 'hide', render: u => <span className="sl-lane"><span className="num">{u.documents}</span><span className="sub">ICV {u.lastIcv}</span></span> },
          { key: 'a', header: '', render: u => <Button size="sm" variant={u.status !== 'Active' && u.status !== 'Retired' ? 'primary' : 'quiet'} onClick={() => setWizard(u.id)} data-act="wizard">
            {u.status === 'Active' || u.status === 'Retired' ? 'التفاصيل' : 'متابعة التفعيل'}</Button> },
        ]} />
      </Card>

      <BuyersCard canEdit={s.canEdit} schemes={s.buyerSchemes} focus={params.get('customer')} />
      {active && active.environment !== 'Production' && s.canEdit && <TestDocuments unit={active} />}

      <UnitModal open={unitModal} onClose={() => setUnitModal(false)} s={s} onCreated={id => { setUnitModal(false); setWizard(id) }} />
      <BranchModal branch={branchEdit} onClose={() => setBranchEdit(null)} />
      <UnitWizard unit={s.units.find(u => u.id === wizard) ?? null} canEdit={s.canEdit} onClose={() => setWizard(null)} />
    </>
  )
}

function BranchModal({ branch, onClose }: { branch: Branch | 'new' | null; onClose: () => void }) {
  const act = useAction()
  const b = branch === 'new' ? null : branch
  useEffect(() => { act.clear() }, [branch])   // eslint-disable-line react-hooks/exhaustive-deps
  function save(e: FormEvent<HTMLFormElement>) {
    const v = fd(e)
    const body = { name: v.name, street: blank(v.street), buildingNo: blank(v.buildingNo), district: blank(v.district), city: blank(v.city), postalCode: blank(v.postalCode), additionalNo: blank(v.additionalNo), isActive: v.isActive === 'on' }
    act.run(async () => { await api(b ? `/api/einvoicing/branches/${b.id}` : '/api/einvoicing/branches', { method: b ? 'PUT' : 'POST', body: JSON.stringify(body) }); onClose() }, 'حُفظ الفرع.')
  }
  return (
    <Modal open={!!branch} onClose={onClose} title={b ? `تعديل ${b.name}` : 'إضافة فرع'} width={560}>
      <form onSubmit={save} className="einv-form" key={b?.id ?? 'new'}>
        <Field label="اسم الفرع" required><input name="name" defaultValue={b?.name ?? ''} maxLength={100} required /></Field>
        <Field label="الشارع"><input name="street" defaultValue={b?.street ?? ''} maxLength={127} /></Field>
        <Field label="رقم المبنى"><input name="buildingNo" defaultValue={b?.buildingNo ?? ''} pattern="[0-9]{4}" maxLength={4} dir="ltr" /></Field>
        <Field label="الحي"><input name="district" defaultValue={b?.district ?? ''} maxLength={127} /></Field>
        <Field label="المدينة"><input name="city" defaultValue={b?.city ?? ''} maxLength={127} /></Field>
        <Field label="الرمز البريدي"><input name="postalCode" defaultValue={b?.postalCode ?? ''} pattern="[0-9]{5}" maxLength={5} dir="ltr" /></Field>
        <Field label="الرقم الإضافي"><input name="additionalNo" defaultValue={b?.additionalNo ?? ''} pattern="[0-9]{4}" maxLength={4} dir="ltr" /></Field>
        <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={b?.isActive ?? true} /></Field>
        {act.banner}
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><Button onClick={onClose}>إلغاء</Button><Button type="submit" variant="primary" loading={act.busy}>حفظ</Button></div>
      </form>
    </Modal>
  )
}

function UnitModal({ open, onClose, s, onCreated }: { open: boolean; onClose: () => void; s: Settings; onCreated: (id: string) => void }) {
  const act = useAction()
  const [env, setEnv] = useState('Simulation')
  function save(e: FormEvent<HTMLFormElement>) {
    const v = fd(e)
    act.run(async () => {
      const u = await post<Unit>('/api/einvoicing/units', { name: v.name, branchId: v.branchId || null, environment: env, location: blank(v.location), industry: blank(v.industry), invoiceType: v.invoiceType })
      onCreated(u.id)
    }, 'أُنشئت الوحدة: مفتاحها الخاص وطلب الشهادة جاهزان.')
  }
  return (
    <Modal open={open} onClose={onClose} title="إضافة وحدة إصدار" width={600}>
      <form onSubmit={save} className="einv-form">
        <Field label="اسم الوحدة" required hint="مثل: نظام فيول آب — الفرع الرئيسي"><input name="name" maxLength={60} required /></Field>
        <Field label="البيئة" required><select value={env} onChange={e => setEnv(e.target.value)} name="environment">
          {s.environments.map(e => <option key={e.key} value={e.key}>{e.label}</option>)}</select></Field>
        {env === 'Production' && <Alert tone="warn">بيئة الإنتاج تُصدر فواتير نظامية باسم الشركة. ابدأ بالمحاكاة واختبر المسار قبلها، واستخدم رمز OTP من بوابة فاتورة لحساب الشركة.</Alert>}
        {env === 'DeveloperPortal' && <Alert tone="info">بوابة المطورين للاختبار الفني فقط (رمز OTP التجريبي 123345 وبيانات تجريبية).</Alert>}
        <Field label="الفرع"><select name="branchId" defaultValue=""><option value="">— الكيان —</option>{s.branches.filter(b => b.isActive).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="أنواع الفواتير" hint="ما ستصدره الوحدة؛ تُفحص كلها قبل التفعيل"><select name="invoiceType" defaultValue="1100">{Object.entries(INVOICE_TYPES).map(([k, v]) => <option key={k} value={k}>{v} ({k})</option>)}</select></Field>
        <Field label="الموقع" hint="العنوان المختصر للفرع (مثل RRRD2929)"><input name="location" maxLength={100} dir="ltr" /></Field>
        <Field label="النشاط"><input name="industry" maxLength={100} /></Field>
        {act.banner}
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><Button onClick={onClose}>إلغاء</Button><Button type="submit" variant="primary" icon={KeyRound} loading={act.busy}>إنشاء المفتاح وطلب الشهادة</Button></div>
      </form>
    </Modal>
  )
}

const STEPS = ['إنشاء المفتاح وطلب الشهادة', 'شهادة الامتثال (OTP)', 'فحوص الامتثال', 'شهادة الإنتاج']

function UnitWizard({ unit: u, canEdit, onClose }: { unit: Unit | null; canEdit: boolean; onClose: () => void }) {
  const act = useAction()
  const [checks, setChecks] = useState<CheckRow[] | null>(null)
  useEffect(() => { act.clear(); setChecks(null) }, [u?.id])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!u) return null
  const rows = checks ?? u.checks?.results ?? null
  return (
    <Drawer open onClose={onClose} width={640} title={`الوحدة ${u.name}`} footer={canEdit && <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Button icon={Download} onClick={() => act.run(() => download(`/api/einvoicing/units/${u.id}/csr`, `${u.commonName}.csr`), 'نُزّل طلب الشهادة.')}>تنزيل طلب الشهادة (CSR)</Button>
      {u.status === 'Active' && !u.isDefault && <Button icon={Star} loading={act.busy} onClick={() => act.run(() => post(`/api/einvoicing/units/${u.id}/default`), 'أصبحت الوحدة الافتراضية.')}>جعلها الافتراضية</Button>}
      {u.status !== 'Retired' && <Button variant="danger" loading={act.busy} onClick={() => { const note = window.prompt('سبب إيقاف الوحدة؟'); if (note) act.run(() => post(`/api/einvoicing/units/${u.id}/retire`, { note }), 'أُوقفت الوحدة.') }}>إيقاف الوحدة</Button>}
    </span>}>
      <div data-wizard={u.status}>
        <ol className="einv-steps" aria-label="مراحل التفعيل">{STEPS.map((t, i) => <li key={t} className={u.step > i + 1 || u.status === 'Active' ? 'done' : u.step === i + 1 ? 'on' : ''}><span className="num">{i + 1}</span>{t}</li>)}</ol>
        {act.banner}
        <FactList items={[
          { k: 'البيئة', v: <Badge tone={ENV_TONE[u.environment] ?? 'neutral'}>{u.environmentLabel}</Badge> }, { k: 'الحالة', v: u.statusLabel },
          { k: 'الرقم التسلسلي', v: <code className="einv-code">{u.serial}</code> }, { k: 'الاسم في الشهادة', v: <code className="einv-code">{u.commonName}</code> },
          { k: 'أنواع الفواتير', v: INVOICE_TYPES[u.invoiceType] ?? u.invoiceType }, { k: 'الفرع', v: u.branch ?? '—' },
          { k: 'المفتاح الخاص', v: u.hasKey ? 'محفوظ مشفّرًا على الخادم (لا يُعرض)' : '—' },
          u.certificateIssuer ? { k: 'مصدر الشهادة', v: <code className="einv-code">{u.certificateIssuer}</code> } : null,
          u.certificateExpiry ? { k: 'تنتهي الشهادة', v: <span className="num">{u.certificateExpiry.slice(0, 10)}</span> } : null,
          { k: 'آخر عداد (ICV)', v: <span className="num">{u.lastIcv}</span> },
        ]} />
        {canEdit && u.status === 'New' && <form className="einv-form" onSubmit={e => { const v = fd(e); act.run(() => post(`/api/einvoicing/units/${u.id}/compliance-csid`, { otp: v.otp.trim() }), 'صدرت شهادة الامتثال.') }}>
          <Alert tone="info">ادخل إلى بوابة «فاتورة» بحساب الشركة ← «تهيئة وحدة جديدة» ← أنشئ رمز OTP (صالح ساعة) لعدد وحدة واحدة، ثم أدخله هنا. {u.environment === 'DeveloperPortal' && 'في بوابة المطورين الرمز التجريبي 123345.'}</Alert>
          <Field label="رمز OTP" required><input name="otp" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required dir="ltr" autoComplete="one-time-code" /></Field>
          <Button type="submit" variant="primary" icon={KeyRound} loading={act.busy}>طلب شهادة الامتثال</Button>
        </form>}
        {canEdit && (u.status === 'ComplianceIssued' || (u.status === 'ComplianceChecked' && rows)) && <div style={{ marginTop: 12 }}>
          <Button variant={u.status === 'ComplianceIssued' ? 'primary' : 'secondary'} icon={ShieldCheck} loading={act.busy}
            onClick={() => act.run(async () => { const r = await post<{ passed: boolean; results: CheckRow[] }>(`/api/einvoicing/units/${u.id}/compliance-checks`); setChecks(r.results); if (!r.passed) throw new Error('لم تجتز كل المستندات فحوص الامتثال؛ راجع الأسباب.') }, 'اجتازت المستندات فحوص الامتثال.')}>
            {u.status === 'ComplianceIssued' ? 'تشغيل فحوص الامتثال' : 'إعادة الفحوص'}</Button></div>}
        {rows && <Card flush title="نتائج فحوص الامتثال" sub="مستند نموذجي من كل نوع ستصدره الوحدة، يُرسل إلى الهيئة للتحقق.">
          <DataTable rows={rows} rowKey={c => c.document} rowAttrs={c => ({ 'data-check': c.document, 'data-passed': String(c.passed) })} columns={[
            { key: 'd', header: 'المستند', sm: 'lead', render: c => c.label },
            { key: 's', header: 'النتيجة', render: c => <Badge tone={c.passed ? 'ok' : 'crit'} dot>{c.status ?? `HTTP ${c.http}`}</Badge> },
            { key: 'v', header: 'التحقق', render: c => c.validation ?? '—' },
            { key: 'm', header: 'الرسائل', wrap: true, render: c => [...c.errors, ...c.warnings].map(m => `${m.code ?? ''} ${m.message ?? ''}`).join(' · ') || <span className="sub">—</span> },
          ]} />
        </Card>}
        {canEdit && u.status === 'ComplianceChecked' && <div style={{ marginTop: 12 }}>
          <Button variant="primary" icon={BadgeCheck} loading={act.busy} onClick={() => act.run(() => post(`/api/einvoicing/units/${u.id}/production-csid`), 'صدرت شهادة الإنتاج وفُعّلت الوحدة.')}>طلب شهادة الإنتاج وتفعيل الوحدة</Button></div>}
        {u.status === 'Active' && <Alert tone="ok">الوحدة مفعّلة{u.isDefault ? ' وهي الافتراضية' : ''}: تُختم بها الفواتير وتُرسل إلى {u.environmentLabel}.</Alert>}
      </div>
    </Drawer>
  )
}

function BuyersCard({ canEdit, schemes, focus }: { canEdit: boolean; schemes: string[]; focus: string | null }) {
  const q = useQuery({ queryKey: ['einvoicing', 'buyers'], queryFn: () => api<BuyerRow[]>('/api/einvoicing/buyers') })
  const [edit, setEdit] = useState<BuyerRow | null>(null)
  const [filter, setFilter] = useState('')
  useEffect(() => { if (focus && q.data) { const r = q.data.find(x => x.id === focus); if (r && canEdit) setEdit(r) } }, [focus, q.data, canEdit])
  const rows = q.data?.filter(r => !filter || (filter === 'missing' ? !r.ready : r.ready))
  return (
    <Card flush title="البيانات الضريبية للعملاء" icon={UsersIcon} sub="الفاتورة الضريبية تحتاج اسم المشتري القانوني ورقمه الضريبي (أو معرّفًا آخر) وعنوانه الوطني؛ العميل الفرد يُصدر له فواتير مبسطة." id="buyers"
      actions={<select value={filter} onChange={e => setFilter(e.target.value)} aria-label="تصفية العملاء"><option value="">كل العملاء</option><option value="missing">تنقصهم بيانات</option><option value="ready">مكتملة</option></select>}>
      <DataTable rows={rows} rowKey={r => r.id} loading={q.isLoading} empty="لا عملاء." rowAttrs={r => ({ 'data-buyer': r.name })} columns={[
        { key: 'n', header: 'العميل', sm: 'lead', render: r => <span className="sl-lane"><b>{r.name}</b><span className="sub">{[r.site, r.project].filter(Boolean).join(' · ')}</span></span> },
        { key: 'l', header: 'الاسم القانوني', wrap: true, render: r => r.buyer?.legalName ?? <span className="sub">—</span> },
        { key: 'v', header: 'الرقم الضريبي / المعرّف', render: r => <span className="num" dir="ltr">{r.buyer?.vatNumber ?? (r.buyer?.idValue ? `${r.buyer.idScheme} ${r.buyer.idValue}` : '—')}</span> },
        { key: 't', header: 'نوع الفواتير', render: r => r.type },
        { key: 's', header: 'الحالة', wrap: true, render: r => r.ready ? <Badge tone="ok">مكتملة</Badge> : <span className="sl-neg">{r.problems.join(' ')}</span> },
        { key: 'e', header: '', render: r => canEdit && <Button size="sm" variant="quiet" onClick={() => setEdit(r)}>تعديل</Button> },
      ]} />
      <BuyerModal row={edit} schemes={schemes} onClose={() => setEdit(null)} />
    </Card>
  )
}

function BuyerModal({ row, schemes, onClose }: { row: BuyerRow | null; schemes: string[]; onClose: () => void }) {
  const act = useAction()
  const b = row?.buyer
  const [simple, setSimple] = useState(false)
  useEffect(() => { act.clear(); setSimple(b?.simplified ?? false) }, [row])   // eslint-disable-line react-hooks/exhaustive-deps
  function save(e: FormEvent<HTMLFormElement>) {
    const v = fd(e)
    act.run(async () => {
      await api(`/api/einvoicing/buyers/${row!.id}`, { method: 'PUT', body: JSON.stringify({ legalName: v.legalName, vatNumber: blank(v.vatNumber), idScheme: blank(v.idScheme), idValue: blank(v.idValue),
        street: blank(v.street), buildingNo: blank(v.buildingNo), district: blank(v.district), city: blank(v.city), postalCode: blank(v.postalCode), additionalNo: blank(v.additionalNo), country: blank(v.country) ?? 'SA', simplified: simple }) })
      onClose()
    }, 'حُفظت البيانات الضريبية للعميل.')
  }
  return (
    <Modal open={!!row} onClose={onClose} title={`البيانات الضريبية — ${row?.name ?? ''}`} width={600}>
      {row && <form onSubmit={save} className="einv-form" key={row.id}>
        <Field label="نوع الفواتير"><select value={simple ? '1' : '0'} onChange={e => setSimple(e.target.value === '1')}><option value="0">ضريبية (منشأة — اعتماد مسبق)</option><option value="1">مبسطة (فرد — إبلاغ خلال 24 ساعة)</option></select></Field>
        <Field label="الاسم القانوني" required><input name="legalName" defaultValue={b?.legalName ?? row.name} maxLength={200} required /></Field>
        {!simple && <>
          <Field label="الرقم الضريبي" hint="15 رقمًا يبدأ وينتهي بالرقم 3 (أو معرّف آخر لغير المسجل)"><input name="vatNumber" defaultValue={b?.vatNumber ?? ''} pattern="3[0-9]{13}3" maxLength={15} dir="ltr" /></Field>
          <Field label="نوع المعرّف الآخر"><select name="idScheme" defaultValue={b?.idScheme ?? ''}><option value="">—</option>{schemes.map(k => <option key={k} value={k}>{SCHEME_LABEL[k] ?? k} ({k})</option>)}</select></Field>
          <Field label="رقم المعرّف"><input name="idValue" defaultValue={b?.idValue ?? ''} maxLength={50} dir="ltr" /></Field>
          <Field label="الشارع" required><input name="street" defaultValue={b?.street ?? ''} maxLength={127} /></Field>
          <Field label="رقم المبنى" required><input name="buildingNo" defaultValue={b?.buildingNo ?? ''} pattern="[0-9]{4}" maxLength={4} dir="ltr" /></Field>
          <Field label="الحي" required><input name="district" defaultValue={b?.district ?? ''} maxLength={127} /></Field>
          <Field label="المدينة" required><input name="city" defaultValue={b?.city ?? ''} maxLength={127} /></Field>
          <Field label="الرمز البريدي" required><input name="postalCode" defaultValue={b?.postalCode ?? ''} pattern="[0-9]{5}" maxLength={5} dir="ltr" /></Field>
          <Field label="الرقم الإضافي"><input name="additionalNo" defaultValue={b?.additionalNo ?? ''} pattern="[0-9]{4}" maxLength={4} dir="ltr" /></Field>
          <Field label="الدولة (رمز من حرفين)"><input name="country" defaultValue={b?.country ?? 'SA'} pattern="[A-Za-z]{2}" maxLength={2} dir="ltr" /></Field>
        </>}
        {act.banner}
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><Button onClick={onClose}>إلغاء</Button><Button type="submit" variant="primary" loading={act.busy}>حفظ</Button></div>
      </form>}
    </Modal>
  )
}

function TestDocuments({ unit }: { unit: Unit }) {
  const act = useAction()
  const docs = useQuery({ queryKey: ['einvoicing', 'documents', 'accepted-invoices'], queryFn: () => api<DocList>('/api/einvoicing/documents?kind=Invoice') })
  const originals = docs.data?.rows.filter(r => r.status === 'Cleared' || r.status === 'Reported') ?? []
  const [orig, setOrig] = useState('')
  const [last, setLast] = useState<{ statusLabel: string; icv: number; errors: string[]; warnings: string[] } | null>(null)
  const send = (body: object, label: string) => act.run(async () => { const t = await post<{ statusLabel: string; icv: number; errors: string[]; warnings: string[] }>('/api/einvoicing/test-documents', body); setLast(t) }, `أُرسل ${label}.`)
  const o = originals.find(r => r.id === orig)
  return (
    <Card title="مستندات تجريبية" icon={FlaskConical} sub={`ترسل عبر المسار الكامل (ختم، تسلسل، إرسال، حفظ) إلى ${unit.environmentLabel} — لا تُتاح في الإنتاج.`} data-card="test-documents">
      {act.banner}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button icon={FileText} loading={act.busy} onClick={() => send({ kind: 'Invoice', simplified: false }, 'فاتورة ضريبية تجريبية')}>فاتورة ضريبية</Button>
        <Button icon={FileText} loading={act.busy} onClick={() => send({ kind: 'Invoice', simplified: true }, 'فاتورة مبسطة تجريبية')}>فاتورة مبسطة</Button>
        <select value={orig} onChange={e => setOrig(e.target.value)} aria-label="الفاتورة الأصلية للإشعار"><option value="">الفاتورة الأصلية للإشعار…</option>
          {originals.map(r => <option key={r.id} value={r.id}>{r.sourceNo} · {r.typeLabel} · {sr(r.total)}</option>)}</select>
        <Button disabled={!o} loading={act.busy} onClick={() => send({ kind: 'CreditNote', simplified: o!.simplified, originalDocumentId: orig, reason: 'تصحيح الكمية المسلمة (تجريبي)' }, 'إشعار دائن تجريبي')}>إشعار دائن</Button>
        <Button disabled={!o} loading={act.busy} onClick={() => send({ kind: 'DebitNote', simplified: o!.simplified, originalDocumentId: orig, reason: 'رسوم انتظار معتمدة (تجريبي)' }, 'إشعار مدين تجريبي')}>إشعار مدين</Button>
      </div>
      {last && <p className="sub" data-test-result style={{ marginTop: 8 }}>آخر مستند: <b>{last.statusLabel}</b> · ICV <span className="num">{last.icv}</span>
        {last.errors.length > 0 && <span className="sl-neg"> · {last.errors.join(' · ')}</span>}{last.warnings.length > 0 && <> · {last.warnings.join(' · ')}</>} — <Link to="/einvoicing">المتابعة</Link></p>}
    </Card>
  )
}
