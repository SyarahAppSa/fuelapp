// Receivables and payables in the books: party balances and statements (customers, carriers, suppliers, drivers) with open documents and aging,
// Excel / PDF / e-mail; credit and debit notes and sales returns linked to their invoice; customer credit limits and classification; the e-invoicing
// monitor («متابعة الفوترة الإلكترونية»: waiting, cleared / reported, rejected — the ZATCA connector itself is a separate project).
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileText, Mail, Plus, Send, Users, Wallet } from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Button, Card, DataTable, Drawer, Field, Modal, PageHeader, StatStrip, StatTile, StatusTabs, Tabs } from '../ds'
import { Amt, DocLink, EntryLink, FileButton, NotSetUp, PARTY_KINDS, Period, StateBadge, monthStart, postJson, putJson, today, useAcct, useRun, type R } from '../acct'

const BUCKETS = ['لم يحن', '1–30', '31–60', '61–90', '> 90']

export default function AcctParties() {
  const st = useAcct()
  const [params, setParams] = useSearchParams()
  const kind = params.get('kind') ?? 'Customer'
  const pick = params.get('id') ?? params.get('name') ?? ''
  const list = useQuery({ queryKey: ['acct', 'parties', kind], enabled: !!st.data?.initialized, queryFn: () => api<R>(`/api/accounting/parties?kind=${kind}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="كشوف الحسابات" icon={Users} /><NotSetUp /></>
  const byName = kind === 'Supplier' || kind === 'Other'
  return <>
    <PageHeader title="كشوف الحسابات" icon={Users} subtitle="أرصدة الأطراف من الدفاتر، وكشف كل طرف بحركاته ومستنداته المفتوحة وأعمارها." />
    <div className="adm-pagetabs"><Tabs label="نوع الطرف" value={kind} onChange={k => setParams({ kind: k })} items={PARTY_KINDS.map(([k, l]) => ({ key: k, label: l }))} /></div>
    {!pick && <Card flush title="الأرصدة" sub={list.data ? `الإجمالي ${list.data.total}` : undefined}>
      <DataTable rows={list.data?.rows as R[] | undefined} rowKey={r => r.id ?? r.name} loading={list.isLoading} empty="لا أرصدة." rowAttrs={r => ({ 'data-party': r.name })}
        onRowClick={r => setParams({ kind, ...(byName ? { name: r.name } : { id: r.id }) })} columns={[
          { key: 'n', header: 'الطرف', sm: 'lead', render: r => <span className="sl-lane"><b>{r.name}</b><span>{[r.category, r.region].filter(Boolean).join(' · ')}</span></span> },
          { key: 'b', header: 'الرصيد (الأستاذ)', num: true, render: r => <Amt v={r.balance} strong /> },
          { key: 's', header: 'المستندات المفتوحة', num: true, sm: 'hide', render: r => <Amt v={r.subledger} /> },
          { key: 'l', header: 'حد الائتمان', num: true, sm: 'hide', render: r => r.creditLimit == null ? '—' : <span className="row" style={{ gap: 4 }}><Amt v={r.creditLimit} />{r.overLimit && <Badge tone="crit">تجاوز</Badge>}</span> },
        ]} />
    </Card>}
    {pick && <Statement kind={kind} id={byName ? '' : pick} name={byName ? pick : ''} onBack={() => setParams({ kind })} />}
  </>
}

export function Statement({ kind, id, name, onBack }: { kind: string; id: string; name: string; onBack?: () => void }) {
  const [range, setRange] = useState({ from: monthStart().slice(0, 5) + '01-01', to: today() })
  const [mail, setMail] = useState(false)
  const [to, setTo] = useState('')
  const run = useRun()
  const base = `/api/accounting/parties/statement?kind=${kind}${id ? `&id=${id}` : `&name=${encodeURIComponent(name)}`}&from=${range.from}&to=${range.to}`
  const q = useQuery({ queryKey: ['acct', 'statement', base], queryFn: () => api<R>(base) })
  const d = q.data
  return <>
    <div className="row" style={{ gap: 8, margin: '8px 0', flexWrap: 'wrap' }}>
      {onBack && <Button size="sm" variant="quiet" onClick={onBack}>كل الأطراف</Button>}
      <Period from={range.from} to={range.to} onChange={setRange} />
      <FileButton href={`${base}&format=xlsx`} file={`كشف حساب ${d?.party ?? ''}.xlsx`} />
      <FileButton href={`${base}&format=pdf`} file={`كشف حساب ${d?.party ?? ''}.pdf`} label="PDF للطباعة" />
      <Button size="sm" variant="quiet" icon={Mail} onClick={() => setMail(true)}>إرسال بالبريد</Button>
    </div>
    {run.banner}
    {d && <StatStrip label="الكشف" min={140}>
      <StatTile label="رصيد أول المدة" value={<Amt v={d.opening} zero="0.00" />} /><StatTile label="مدين" value={<Amt v={d.debit} zero="0.00" />} />
      <StatTile label="دائن" value={<Amt v={d.credit} zero="0.00" />} /><StatTile label="الرصيد" value={<Amt v={d.closing} zero="0.00" />} data-closing={d.closing} />
      {d.buckets?.map((b: number, i: number) => <StatTile key={i} label={BUCKETS[i]} value={<Amt v={b} zero="0" />} tone={i >= 3 && b > 0 ? 'crit' : i > 0 && b > 0 ? 'warn' : ''} />)}
    </StatStrip>}
    <Card flush title={d ? `كشف حساب ${d.party}` : 'كشف الحساب'} data-statement>
      <DataTable rows={d?.rows as R[] | undefined} rowKey={(r) => `${r.entryId}${r.account}${r.debit}${r.credit}`} loading={q.isLoading} empty="لا حركات في الفترة." columns={[
        { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.date}</span> },
        { key: 'e', header: 'القيد', sm: 'lead', render: r => <EntryLink id={r.entryId} no={r.entryNo} /> },
        { key: 'm', header: 'البيان', render: r => <span className="sl-lane"><span>{r.memo}</span><span>{r.account}</span></span> },
        { key: 'doc', header: 'المستند', render: r => r.docNo ? <DocLink link={r.link}>{r.docNo}</DocLink> : '—' },
        { key: 'dr', header: 'مدين', num: true, render: r => <Amt v={r.debit} /> }, { key: 'cr', header: 'دائن', num: true, render: r => <Amt v={r.credit} /> },
        { key: 'b', header: 'الرصيد', num: true, render: r => <Amt v={r.balance} zero="0.00" /> },
      ]} />
    </Card>
    <Card flush title="المستندات المفتوحة وأعمارها" data-open-docs>
      <DataTable rows={d?.openDocs as R[] | undefined} rowKey={x => x.docId} empty="لا مستندات مفتوحة." rowClass={x => x.daysOverdue > 0 ? 'flag' : undefined} rowAttrs={x => ({ 'data-doc': x.docNo })} columns={[
        { key: 'n', header: 'المستند', sm: 'lead', render: x => x.docType === 'invoice' ? <Link className="num" to={`/invoices/${x.docId}`}>{x.docNo}</Link> : <span className="num">{x.docNo}</span> },
        { key: 'd', header: 'التاريخ / الاستحقاق', render: x => <span className="num">{x.date} → {x.due}</span> },
        { key: 't', header: 'القيمة', num: true, render: x => <Amt v={x.total} /> }, { key: 'p', header: 'المسدد', num: true, render: x => <Amt v={x.paid} /> },
        { key: 'o', header: 'المتبقي', num: true, render: x => <span data-outstanding={x.outstanding}><Amt v={x.outstanding} strong /></span> },
        { key: 'a', header: 'العمر', render: x => <Badge tone={x.daysOverdue === 0 ? 'neutral' : x.daysOverdue > 60 ? 'crit' : 'warn'}>{x.daysOverdue === 0 ? 'لم يحن' : `متأخر ${x.daysOverdue} يوم`}</Badge> },
      ]} />
    </Card>
    <Modal open={mail} onClose={() => setMail(false)} title="إرسال الكشف بالبريد" actions={<><Button onClick={() => setMail(false)}>إلغاء</Button>
      <Button variant="primary" loading={run.busy} onClick={() => { run.run(() => postJson(base.replace('/statement?', '/statement/send?'), { to }), 'أُرسل الكشف.'); setMail(false) }}>إرسال</Button></>}>
      <Field label="البريد الإلكتروني"><input type="email" value={to} onChange={e => setTo(e.target.value)} /></Field>
      <p className="sub">يتطلب ربط مزوّد بريد للشركة؛ بدونه تُعرض رسالة بذلك ويمكن تنزيل PDF وإرساله يدويًا.</p>
    </Modal>
  </>
}

// ── الإشعارات الدائنة والمدينة ومرتجع المبيعات ───────────────────────────────────────────────────────────────────
export function AcctNotes() {
  const st = useAcct()
  const run = useRun()
  const nav = useNavigate()
  const [status, setStatus] = useState('')
  const [form, setForm] = useState<R | null>(null)
  const q = useQuery({ queryKey: ['acct', 'notes', status], enabled: !!st.data?.initialized, queryFn: () => api<R[]>(`/api/accounting/notes${status ? `?status=${status}` : ''}`) })
  const inv = useQuery({ queryKey: ['acct', 'inv-register'], enabled: !!form, queryFn: () => api<R>('/api/invoices/register') })
  if (st.data && !st.data.initialized) return <><PageHeader title="الإشعارات والمرتجعات" icon={FileText} /><NotSetUp /></>
  const save = (e: FormEvent) => {
    e.preventDefault()
    run.run(async () => { const n = await postJson<R>('/api/accounting/notes', { ...form, subtotal: +form!.subtotal || 0, returnQty: form!.returnQty ? +form!.returnQty : null }); setForm(null); nav(`/accounting/notes/${n.id}`) }, 'حُفظ الإشعار مسودة.')
  }
  return <>
    <PageHeader title="الإشعارات الدائنة والمدينة" icon={FileText} subtitle="مرتبطة بالفاتورة دائمًا؛ تصدر بعد الاعتماد فتُرحّل وتعدّل المتبقي على الفاتورة وتدخل الإقرار الضريبي كتسوية، وتُجهّز للفوترة الإلكترونية."
      actions={st.can.edit && <Button variant="primary" icon={Plus} onClick={() => setForm({ kind: 'Credit', invoiceId: '', date: today(), reason: '', subtotal: '', isReturn: false, full: false })}>إشعار</Button>} />
    {run.banner}
    <Card flush>
      <StatusTabs label="الحالة" value={status} onChange={setStatus} items={[{ key: '', label: 'الكل' }, { key: 'Draft', label: 'مسودة' }, { key: 'Issued', label: 'صادر' }]} />
      <DataTable rows={q.data} rowKey={n => n.id} loading={q.isLoading} empty="لا إشعارات." onRowClick={n => nav(`/accounting/notes/${n.id}`)} rowAttrs={n => ({ 'data-note': n.no })} columns={[
        { key: 'n', header: 'الإشعار', sm: 'lead', render: n => <span className="sl-lane"><b className="num">{n.no}</b><span>{n.kindLabel}</span></span> },
        { key: 'i', header: 'الفاتورة / العميل', render: n => <span className="sl-lane"><Link className="num" to={`/invoices/${n.invoiceId}`} onClick={e => e.stopPropagation()}>{n.invoiceNo}</Link><span>{n.customerName}</span></span> },
        { key: 'r', header: 'السبب', sm: 'hide', render: n => n.reason },
        { key: 't', header: 'الإجمالي', num: true, render: n => <Amt v={n.total} /> },
        { key: 's', header: 'الحالة', render: n => <StateBadge status={n.status} label={n.statusLabel} /> },
      ]} />
    </Card>
    <Drawer open={!!form} onClose={() => setForm(null)} title="إشعار جديد" footer={<Button type="submit" form="note-form" variant="primary" loading={run.busy}>حفظ مسودة</Button>}>
      {form && <form id="note-form" className="acct-form-col" onSubmit={save}>
        <Field label="النوع"><select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}><option value="Credit">إشعار دائن (تخفيض)</option><option value="Debit">إشعار مدين (زيادة)</option></select></Field>
        <Field label="الفاتورة" required><select required value={form.invoiceId} onChange={e => setForm({ ...form, invoiceId: e.target.value })}>
          <option value="">— اختر —</option>{((inv.data?.rows ?? []) as R[]).filter(x => x.state !== 'draft').map(x => <option key={x.id} value={x.id}>{x.no} · {x.customerName} · {x.total}</option>)}
        </select></Field>
        <Field label="التاريخ"><input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
        <Field label="السبب" required><input required minLength={3} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></Field>
        {form.kind === 'Credit' && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={form.isReturn} onChange={e => setForm({ ...form, isReturn: e.target.checked })} /> مرتجع مبيعات</label>}
        {form.isReturn && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={form.full} onChange={e => setForm({ ...form, full: e.target.checked })} /> مرتجع كامل (بقيمة الفاتورة)</label>}
        {form.isReturn && !form.full && <Field label="الكمية المرتجعة (لتر)"><input type="number" value={form.returnQty ?? ''} onChange={e => setForm({ ...form, returnQty: e.target.value })} /></Field>}
        {!form.full && <Field label="المبلغ قبل الضريبة" required><input type="number" step="0.01" required value={form.subtotal} onChange={e => setForm({ ...form, subtotal: e.target.value })} /></Field>}
      </form>}
    </Drawer>
  </>
}

export function NoteView() {
  const { id } = useParams()
  const st = useAcct()
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'note', id], queryFn: () => api<R>(`/api/accounting/notes/${id}`) })
  const n = q.data
  return <>
    <PageHeader title={n ? `${n.kindLabel} ${n.no}` : 'الإشعار'} icon={FileText} crumbs={[{ label: 'الإشعارات', to: '/accounting/notes' }]} chips={n && <StateBadge status={n.status} label={n.statusLabel} />}
      actions={n && <span className="row" style={{ gap: 6 }}>
        {n.status === 'Draft' && st.can.approve && <Button variant="primary" loading={run.busy} onClick={() => run.run(() => postJson(`/api/accounting/notes/${id}/issue`), 'صدر الإشعار ورُحّل.')}>اعتماد وإصدار</Button>}
        <FileButton href={`/api/accounting/notes/${id}/pdf`} file={`${n.no}.pdf`} label="PDF" />
      </span>} />
    {run.banner}
    {n && <Card title="البيانات">
      <div className="acct-facts">
        <span>الفاتورة: <Link to={`/invoices/${n.invoiceId}`}>{n.invoiceNo}</Link></span><span>العميل: <b>{n.customerName}</b></span><span>التاريخ: <b className="num">{n.date}</b></span>
        <span>السبب: <b>{n.reason}</b></span>{n.isReturn && <span>مرتجع{n.returnQty ? ` ${n.returnQty} لتر` : ''}</span>}
        <span>قبل الضريبة: <Amt v={n.subtotal} /></span><span>الضريبة: <Amt v={n.vat} /></span><span>الإجمالي: <Amt v={n.total} strong /></span>
        {n.entry && <span>القيد: <EntryLink id={n.entry.id} no={n.entry.no} /></span>}
      </div>
    </Card>}
    {n && n.status === 'Issued' && n.einvoice && <NoteEInvoice n={n} reload={() => q.refetch()} />}
  </>
}

// ── حدود الائتمان والتصنيف ────────────────────────────────────────────────────────────────────────────────────────
export function AcctCredit() {
  const st = useAcct()
  const run = useRun()
  const [over, setOver] = useState(false)
  const [edit, setEdit] = useState<R | null>(null)
  const q = useQuery({ queryKey: ['acct', 'credit', over], enabled: !!st.data?.initialized, queryFn: () => api<R>(`/api/accounting/credit${over ? '?over=true' : ''}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="حدود الائتمان" icon={Wallet} /><NotSetUp /></>
  return <>
    <PageHeader title="حدود الائتمان وتصنيف العملاء" icon={Wallet} subtitle="عند إصدار فاتورة تتجاوز الحد: تنبيه في سجل الفاتورة، أو منع الإصدار إذا كان الحد «مانعًا»." />
    {run.banner}
    <Card flush actions={<label className="row" style={{ gap: 6 }}><input type="checkbox" checked={over} onChange={e => setOver(e.target.checked)} /> المتجاوزون فقط</label>}>
      <DataTable rows={q.data?.rows as R[] | undefined} rowKey={r => r.id} loading={q.isLoading} rowAttrs={r => ({ 'data-customer': r.name })} columns={[
        { key: 'n', header: 'العميل', sm: 'lead', render: r => <span className="sl-lane"><b>{r.name}</b><span>{[r.category, r.region].filter(Boolean).join(' · ')}</span></span> },
        { key: 'e', header: 'المكشوف', num: true, render: r => <Amt v={r.exposure} /> },
        { key: 'l', header: 'الحد', num: true, render: r => r.limit == null ? '—' : <span className="row" style={{ gap: 4 }}><Amt v={r.limit} />{r.block && <Badge tone="warn">مانع</Badge>}</span> },
        { key: 'o', header: '', render: r => r.over ? <Badge tone="crit" dot>تجاوز الحد</Badge> : null },
        { key: 'x', header: '', render: r => st.can.approve ? <Button size="sm" variant="quiet" onClick={() => setEdit({ ...r })}>تعديل</Button> : null },
      ]} />
    </Card>
    <Drawer open={!!edit} onClose={() => setEdit(null)} title={edit?.name ?? ''} footer={<Button variant="primary" loading={run.busy} onClick={() => edit && run.run(async () => {
      await putJson(`/api/accounting/credit/${edit.id}`, { creditLimit: edit.limit === '' || edit.limit == null ? null : +edit.limit, block: !!edit.block, category: edit.category || null, region: edit.region || null, paymentDays: edit.paymentDays ? +edit.paymentDays : null, note: edit.note || null }); setEdit(null)
    }, 'حُفظ.')}>حفظ</Button>}>
      {edit && <div className="acct-form-col">
        <Field label="حد الائتمان (ر.س)"><input type="number" value={edit.limit ?? ''} onChange={e => setEdit({ ...edit, limit: e.target.value })} /></Field>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!edit.block} onChange={e => setEdit({ ...edit, block: e.target.checked })} /> منع إصدار الفواتير عند التجاوز</label>
        <Field label="التصنيف"><input list="acct-cats" value={edit.category ?? ''} onChange={e => setEdit({ ...edit, category: e.target.value })} /></Field>
        <datalist id="acct-cats">{(q.data?.categories ?? []).map((c: string) => <option key={c} value={c} />)}</datalist>
        <Field label="المنطقة"><input value={edit.region ?? ''} onChange={e => setEdit({ ...edit, region: e.target.value })} /></Field>
        <Field label="أيام السداد"><input type="number" value={edit.paymentDays ?? ''} onChange={e => setEdit({ ...edit, paymentDays: e.target.value })} /></Field>
        <Field label="ملاحظة"><textarea value={edit.note ?? ''} onChange={e => setEdit({ ...edit, note: e.target.value })} rows={2} /></Field>
      </div>}
    </Drawer>
  </>
}

// ── الفوترة الإلكترونية للإشعار: من الموصل الموحد (FuelUp.Zatca) — الحالة والمتابعة في «متابعة الفوترة الإلكترونية» ──────────────────
const EDOC_TONE: Record<string, 'ok' | 'warn' | 'crit' | 'neutral'> = { Cleared: 'ok', Reported: 'ok', Pending: 'warn', Rejected: 'crit', Superseded: 'neutral' }
function NoteEInvoice({ n, reload }: { n: R; reload: () => void }) {
  const run = useRun()
  const e = n.einvoice, d = e.document
  const send = (label: string) => run.run(async () => { await postJson(`/api/accounting/notes/${n.id}/einvoice`); reload() }, label)
  return <Card title="الفوترة الإلكترونية" icon={Send} data-note-einv={d?.status ?? (e.configured ? 'none' : 'off')}
    actions={d && <Link to={`/einvoicing?q=${encodeURIComponent(n.no)}`}>متابعة الفوترة الإلكترونية</Link>}>
    {run.banner}
    {!e.configured && !d && <Alert tone="warn">لا توجد وحدة إصدار مفعّلة لشركتك: يُرسل الإشعار إلى «فاتورة» بعد إكمال الربط في «إعدادات الفوترة الإلكترونية». القيد المحاسبي مرحّل الآن ولا يتكرر.</Alert>}
    {e.configured && !d && <>
      {e.problems?.length > 0 ? <Alert tone="warn"><b>تحتاج بيانات:</b> {e.problems.join(' ')}</Alert> : <p className="sub">جاهز للإرسال إلى الهيئة.</p>}
      {e.canSend && (e.problems?.length ?? 0) === 0 && <Button variant="primary" icon={Send} loading={run.busy} onClick={() => send('أُرسل الإشعار إلى الهيئة.')}>إرسال إلى الهيئة</Button>}
    </>}
    {d && <div className="acct-facts">
      <span>الحالة: <Badge tone={EDOC_TONE[d.status] ?? 'neutral'} dot>{d.statusLabel}</Badge></span>
      <span>النوع: <b>{d.simplified ? 'مبسط (إبلاغ)' : 'ضريبي (اعتماد)'}</b></span>
      <span>العداد (ICV): <b className="num">{d.icv}</b></span><span>المحاولة: <b className="num">{d.attempt}</b></span>
      <span>UUID: <code className="num" style={{ fontSize: 11 }}>{d.uuid}</code></span>
      {d.environment !== 'Production' && <span><Badge tone="warn">بيئة اختبار</Badge></span>}
      {d.errors?.length > 0 && <span className="err-text">أسباب الرفض: {d.errors.join(' | ')}</span>}
      {d.warnings?.length > 0 && <span>تحذيرات: {d.warnings.join(' | ')}</span>}
    </div>}
    {d?.status === 'Rejected' && <Alert tone="crit">رفضت الهيئة المستند. لا يُعدّل الإشعار ولا قيده: صحّح بيانات العميل أو الكيان المفوتر ثم «إعادة الإصدار بعد التصحيح» (مستند جديد برقم تسلسلي جديد)، أو أصدر إشعارًا معاكسًا إن كان المبلغ خطأ.
      {e.canSend && <div style={{ marginTop: 8 }}><Button variant="primary" loading={run.busy} onClick={() => send('أُعيد إصدار الإشعار إلكترونيًا.')}>إعادة الإصدار بعد التصحيح</Button></div>}</Alert>}
    {d?.status === 'Pending' && e.canSend && <Button variant="quiet" loading={run.busy} onClick={() => send('أُعيدت محاولة الإرسال.')}>إعادة المحاولة الآن</Button>}
  </Card>
}
