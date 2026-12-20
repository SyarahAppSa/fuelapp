// Treasury: receipt / payment / transfer vouchers with allocation to open documents (by hand or by due date), printable vouchers;
// cheques (received post-dated, deposit, collect, bounce; issued and cleared); cash custody with settlement; bank facilities (docs/ACCOUNTING.md).
import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Banknote, FileText, HandCoins, Landmark, Plus, Printer, ReceiptText } from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Button, Card, DataTable, Drawer, Field, Modal, PageHeader, SearchInput, StatStrip, StatTile, StatusTabs, Tabs, Toolbar } from '../ds'
import { AccountSelect, Amt, BankSelect, EntryLink, FileButton, NotSetUp, PARTY_KINDS, PartyPicker, StateBadge, money, postJson, putJson, today, useAcct, useBanks, useProjects, useRun, type R } from '../acct'

const newId = () => crypto.randomUUID()
const num = (s: string) => Number(s || 0)

/* ---------------- vouchers ---------------- */

const KIND_TABS = [{ key: '', label: 'الكل' }, { key: 'Receipt', label: 'سندات القبض' }, { key: 'Payment', label: 'سندات الصرف' }, { key: 'Transfer', label: 'التحويلات' }]

export default function AcctVouchers() {
  const st = useAcct()
  const [params, setParams] = useSearchParams()
  const kind = params.get('kind') ?? ''
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [form, setForm] = useState<'' | 'Receipt' | 'Payment' | 'Transfer'>((params.get('new') as 'Receipt') ?? '')
  const url = `/api/accounting/vouchers?${new URLSearchParams({ ...(kind && { kind }), ...(status && { status }), ...(q && { q }) })}`
  const list = useQuery({ queryKey: ['acct', 'vouchers', url], enabled: !!st.data?.initialized, queryFn: () => api<R[]>(url) })
  if (st.data && !st.data.initialized) return <><PageHeader title="سندات القبض والصرف" icon={ReceiptText} /><NotSetUp /></>
  const rows = list.data ?? []
  return <>
    <PageHeader title="سندات القبض والصرف" icon={ReceiptText} subtitle="القبض من العملاء وتخصيصه للفواتير، الصرف للناقلين والموردين والسائقين بعد الاعتماد، والتحويل بين البنوك والصناديق."
      actions={<>
        {st.can.pay && <Button variant="primary" icon={Plus} onClick={() => setForm('Receipt')}>سند قبض</Button>}
        {(st.can.pay || st.can.edit) && <Button icon={Plus} onClick={() => setForm('Payment')}>سند صرف</Button>}
        {st.can.pay && <Button icon={ArrowLeftRight} onClick={() => setForm('Transfer')}>تحويل</Button>}
      </>} />
    <div className="adm-pagetabs"><Tabs label="نوع السند" value={kind} onChange={k => setParams(k ? { kind: k } : {})} items={KIND_TABS} /></div>
    <Toolbar end={<FileButton href={`${url}&format=xlsx`} file="السندات.xlsx" />}>
      <StatusTabs label="الحالة" value={status} onChange={setStatus} items={[{ key: '', label: 'الكل' }, { key: 'Draft', label: 'مسودة' }, { key: 'Approved', label: 'معتمد للصرف' }, { key: 'Posted', label: 'مرحّل' }, { key: 'Cancelled', label: 'ملغى' }]} />
      <SearchInput placeholder="رقم السند، الطرف، المرجع" value={q} onChange={e => setQ(e.target.value)} aria-label="بحث" />
    </Toolbar>
    <Card flush>
      <DataTable rows={rows} rowKey={r => r.id} loading={list.isLoading} empty="لا سندات." rowAttrs={r => ({ 'data-voucher': r.no })} columns={[
        { key: 'n', header: 'السند', sm: 'lead', render: r => <Link className="num" to={`/accounting/vouchers/${r.id}`}>{r.no}</Link> },
        { key: 'k', header: 'النوع', render: r => r.kindLabel },
        { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.date}</span> },
        { key: 'p', header: 'الطرف', render: r => <span className="sl-lane"><b>{r.partyName}</b><span>{r.bank}{r.toBank ? ` ← ${r.toBank}` : ''}</span></span> },
        { key: 'a', header: 'المبلغ', num: true, render: r => <Amt v={r.amount} strong /> },
        { key: 'u', header: 'غير مخصص', num: true, sm: 'hide', render: r => <Amt v={r.unallocated} /> },
        { key: 's', header: 'الحالة', render: r => <StateBadge status={r.status} label={r.statusLabel} /> },
      ]} />
    </Card>
    <VoucherForm kind={form} onClose={() => setForm('')} />
  </>
}

function VoucherForm({ kind, onClose }: { kind: '' | 'Receipt' | 'Payment' | 'Transfer'; onClose: () => void }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const projects = useProjects()
  const [party, setParty] = useState({ kind: kind === 'Payment' ? 'Carrier' : 'Customer', id: '', name: '' })
  const [bank, setBank] = useState('')
  const [toBank, setToBank] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [mode, setMode] = useState<'docs' | 'account'>('docs')
  const [expense, setExpense] = useState('')
  const [contract, setContract] = useState('')
  const [alloc, setAlloc] = useState<Record<string, string>>({})
  const [method, setMethod] = useState('bank_transfer')
  const [ref, setRef] = useState('')
  const [memo, setMemo] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [clientId] = useState(newId)
  const partyReady = party.id || party.name.trim().length > 1
  const docsUrl = `/api/accounting/vouchers/open-docs?partyKind=${party.kind}${party.id ? `&partyId=${party.id}` : `&partyName=${encodeURIComponent(party.name)}`}${amount ? `&amount=${num(amount)}` : ''}`
  const docs = useQuery({ queryKey: ['acct', 'open-docs', docsUrl], enabled: !!kind && kind !== 'Transfer' && mode === 'docs' && !!partyReady, queryFn: () => api<R>(docsUrl) })
  const allocated = Object.values(alloc).reduce((s, v) => s + num(v), 0)
  if (!kind) return null
  const title = kind === 'Receipt' ? 'سند قبض جديد' : kind === 'Payment' ? 'سند صرف جديد' : 'تحويل بين الحسابات'
  const auto = () => {
    const sug = (docs.data?.suggestion ?? []) as R[]
    setAlloc(Object.fromEntries(sug.map(s => [`${s.docType}:${s.docId}`, String(s.amount)])))
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      const allocations = Object.entries(alloc).filter(([, v]) => num(v) > 0).map(([k, v]) => { const [docType, docId] = k.split(':'); return { docType, docId, amount: num(v) } })
      const body = {
        kind, date, bankAccountId: bank, toBankAccountId: kind === 'Transfer' ? toBank : null, partyKind: party.kind, partyId: party.id || null, partyName: party.name || null,
        amount: num(amount), allocations: mode === 'docs' ? allocations : [], autoAllocate: false, expenseAccountId: mode === 'account' && expense ? expense : null,
        contractId: contract || null, method, ref: ref || null, memo: memo || null, clientId,
      }
      const path = kind === 'Receipt' ? 'receipts' : kind === 'Payment' ? 'payments' : 'transfers'
      const r = await postJson<R>(`/api/accounting/vouchers/${path}`, body)
      qc.invalidateQueries()   // balances, statements and open documents changed
      onClose(); nav(`/accounting/vouchers/${r.id}`)
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return <Drawer open onClose={onClose} title={title} width={680} footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-voucher" loading={busy}>{kind === 'Payment' ? 'حفظ للاعتماد' : 'حفظ وترحيل'}</Button></>}>
    <form id="acct-voucher" onSubmit={submit} className="acct-form-col">
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      <div className="acct-form-row">
        <Field label="التاريخ" required><input type="date" name="date" value={date} onChange={e => setDate(e.target.value)} required /></Field>
        <Field label="المبلغ" required><input name="amount" inputMode="decimal" type="number" step="0.01" min="0.01" value={amount} onChange={e => setAmount(e.target.value)} required /></Field>
      </div>
      <Field label={kind === 'Transfer' ? 'من حساب' : kind === 'Receipt' ? 'أودع في' : 'يُصرف من'} required><BankSelect name="bank" value={bank} onChange={setBank} /></Field>
      {kind === 'Transfer' && <Field label="إلى حساب" required><BankSelect name="toBank" value={toBank} onChange={setToBank} label="إلى حساب" /></Field>}
      {kind !== 'Transfer' && <>
        <Field label="الطرف" required><PartyPicker kind={party.kind} id={party.id} name={party.name} onChange={p => { setParty(p); setAlloc({}) }}
          kinds={kind === 'Receipt' ? PARTY_KINDS : PARTY_KINDS} /></Field>
        <Tabs variant="seg" label="التوجيه" value={mode} onChange={m => setMode(m as 'docs' | 'account')} items={[{ key: 'docs', label: kind === 'Receipt' ? 'تخصيص لفواتير' : 'تخصيص لمستحقات' }, { key: 'account', label: 'على حساب مقابل' }]} />
        {mode === 'account' && <Field label="الحساب المقابل" required><AccountSelect value={expense} onChange={setExpense} required filter={a => a.control !== 'bank'} /></Field>}
        {mode === 'docs' && partyReady && <div data-open-docs>
          <div className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span className="sub">المفتوح: <b className="num">{money(docs.data?.total)}</b> · المخصص: <b className="num" data-allocated={allocated}>{money(allocated)}</b>{num(amount) > allocated && allocated >= 0 ? <> · دفعة مقدمة: <b className="num">{money(num(amount) - allocated)}</b></> : null}</span>
            <Button size="sm" variant="quiet" onClick={auto} disabled={!amount}>تخصيص تلقائي حسب الاستحقاق</Button>
          </div>
          <DataTable rows={docs.data?.docs as R[] | undefined} rowKey={d => `${d.docType}:${d.docId}`} loading={docs.isLoading} empty="لا مستندات مفتوحة — يُسجل المبلغ دفعة مقدمة." columns={[
            { key: 'n', header: 'المستند', sm: 'lead', render: d => <span className="num">{d.docNo}</span> },
            { key: 'du', header: 'الاستحقاق', render: d => <span className="num">{d.due}{d.daysOverdue > 0 && <Badge tone="warn">{d.daysOverdue} يوم</Badge>}</span> },
            { key: 'o', header: 'المتبقي', num: true, render: d => <Amt v={d.outstanding} /> },
            { key: 'a', header: 'يُخصص', render: d => <input aria-label={`تخصيص ${d.docNo}`} data-alloc={d.docNo} type="number" step="0.01" min="0" max={d.outstanding} style={{ width: 110 }}
              value={alloc[`${d.docType}:${d.docId}`] ?? ''} onChange={e => setAlloc({ ...alloc, [`${d.docType}:${d.docId}`]: e.target.value })} /> },
          ]} />
        </div>}
        <Field label="المشروع (اختياري)"><select value={contract} onChange={e => setContract(e.target.value)} aria-label="المشروع"><option value="">—</option>{(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.no} · {p.title}</option>)}</select></Field>
      </>}
      <div className="acct-form-row">
        <Field label="طريقة الدفع"><select value={method} onChange={e => setMethod(e.target.value)} aria-label="طريقة الدفع">
          <option value="bank_transfer">تحويل بنكي</option><option value="cash">نقدًا</option><option value="card">بطاقة / مدى</option><option value="cheque">شيك</option></select></Field>
        <Field label="المرجع"><input value={ref} onChange={e => setRef(e.target.value)} maxLength={80} /></Field>
      </div>
      <Field label="البيان"><textarea rows={2} value={memo} onChange={e => setMemo(e.target.value)} maxLength={500} /></Field>
      {kind === 'Payment' && <p className="sub">سند الصرف يُحفظ مسودة، ثم يعتمده صاحب صلاحية «اعتماد»، ثم يُصرف ويرحّل بصلاحية «السداد».</p>}
    </form>
  </Drawer>
}

export function VoucherView() {
  const { id } = useParams()
  const st = useAcct()
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'voucher', id], queryFn: () => api<R>(`/api/accounting/vouchers/${id}`) })
  const [cancel, setCancel] = useState(false)
  const [reason, setReason] = useState('')
  const [alloc, setAlloc] = useState<Record<string, string>>({})
  const v = q.data?.voucher
  const act = (path: string, ok: string, body: unknown = {}) => run.run(() => postJson(`/api/accounting/vouchers/${id}/${path}`, body), ok)
  return <>
    <PageHeader title={v ? `${v.kindLabel} ${v.no}` : 'السند'} icon={ReceiptText} crumbs={[{ label: 'السندات', to: '/accounting/vouchers' }]}
      actions={v && <>
        {v.status === 'Draft' && v.kind === 'Payment' && st.can.approve && <Button variant="primary" onClick={() => act('approve', 'اعتُمد السند.')}>اعتماد</Button>}
        {v.status === 'Approved' && st.can.pay && <Button variant="primary" icon={Banknote} onClick={() => act('pay', 'صُرف السند ورُحّل.')}>صرف وترحيل</Button>}
        {(v.status === 'Draft' || v.status === 'Approved') && (st.can.approve || st.can.pay) && <Button variant="danger" onClick={() => setCancel(true)}>إلغاء</Button>}
        <FileButton href={`/api/accounting/vouchers/${id}/pdf`} file={`${v.no}.pdf`} label="طباعة السند" icon={Printer} />
      </>} />
    {run.banner}
    {v && <Card>
      <dl className="acct-facts">
        <div><dt>الحالة</dt><dd><StateBadge status={v.status} label={v.statusLabel} /></dd></div>
        <div><dt>التاريخ</dt><dd className="num">{v.date}</dd></div>
        <div><dt>الطرف</dt><dd>{v.partyName}</dd></div>
        <div><dt>الحساب</dt><dd>{v.bank}{v.toBank ? ` ← ${v.toBank}` : ''}</dd></div>
        <div><dt>المبلغ</dt><dd><Amt v={v.amount} strong /></dd></div>
        <div><dt>المخصص</dt><dd><Amt v={v.allocated} /></dd></div>
        <div><dt>غير مخصص</dt><dd data-unallocated={v.unallocated}><Amt v={v.unallocated} /></dd></div>
        <div><dt>الطريقة / المرجع</dt><dd>{[v.method, v.ref].filter(Boolean).join(' · ') || '—'}</dd></div>
        {v.memo && <div><dt>البيان</dt><dd>{v.memo}</dd></div>}
      </dl>
    </Card>}
    <Card flush title="التخصيص">
      <DataTable rows={v?.allocations as R[] | undefined} rowKey={a => `${a.docId}${a.amount}${a.date}`} empty="غير مخصص لمستندات." columns={[
        { key: 'n', header: 'المستند', sm: 'lead', render: a => a.docType === 'invoice' ? <Link className="num" to={`/invoices/${a.docId}`}>{a.docNo}</Link> : <span className="num">{a.docNo}</span> },
        { key: 'd', header: 'التاريخ', render: a => <span className="num">{a.date}</span> }, { key: 'a', header: 'المبلغ', num: true, render: a => <Amt v={a.amount} /> }]} />
    </Card>
    <Card flush title="القيود">
      <DataTable rows={q.data?.entries as R[] | undefined} rowKey={e => e.id} empty="لم يُرحّل بعد." columns={[
        { key: 'n', header: 'القيد', sm: 'lead', render: e => <EntryLink id={e.id} no={e.no} /> }, { key: 'd', header: 'التاريخ', render: e => <span className="num">{e.date}</span> },
        { key: 't', header: 'المبلغ', num: true, render: e => <Amt v={e.totalDebit} /> }]} />
    </Card>
    {(q.data?.openDocs as R[] | undefined)?.length ? <Card flush title="تخصيص الرصيد غير المخصص" sub="الدفعة المقدمة تُخصص لاحقًا لمستندات الطرف المفتوحة." actions={st.can.pay && <Button size="sm" variant="primary" loading={run.busy}
      onClick={() => act('allocate', 'خُصص الرصيد.', { allocations: Object.entries(alloc).filter(([, x]) => num(x) > 0).map(([k, x]) => { const [docType, docId] = k.split(':'); return { docType, docId, amount: num(x) } }) })}>تخصيص</Button>}>
      <DataTable rows={q.data?.openDocs as R[]} rowKey={d => `${d.docType}:${d.docId}`} columns={[
        { key: 'n', header: 'المستند', sm: 'lead', render: d => <span className="num">{d.docNo}</span> }, { key: 'o', header: 'المتبقي', num: true, render: d => <Amt v={d.outstanding} /> },
        { key: 'a', header: 'يُخصص', render: d => <input type="number" step="0.01" min="0" aria-label={`تخصيص ${d.docNo}`} style={{ width: 110 }} value={alloc[`${d.docType}:${d.docId}`] ?? ''}
          onChange={e => setAlloc({ ...alloc, [`${d.docType}:${d.docId}`]: e.target.value })} /> }]} />
    </Card> : null}
    <Modal open={cancel} onClose={() => setCancel(false)} title="إلغاء السند" actions={<><Button onClick={() => setCancel(false)}>رجوع</Button>
      <Button variant="danger" onClick={() => { act('cancel', 'أُلغي السند.', { note: reason }); setCancel(false) }}>إلغاء السند</Button></>}>
      <Field label="السبب" required><textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} /></Field>
    </Modal>
  </>
}

/* ---------------- cheques ---------------- */

export function AcctCheques() {
  const st = useAcct()
  const run = useRun()
  const [dir, setDir] = useState('Received')
  const [status, setStatus] = useState('')
  const [form, setForm] = useState(false)
  const [action, setAction] = useState<{ id: string; kind: string; no: string } | null>(null)
  const url = `/api/accounting/cheques?direction=${dir}${status ? `&status=${status}` : ''}`
  const list = useQuery({ queryKey: ['acct', 'cheques', url], enabled: !!st.data?.initialized, queryFn: () => api<R>(url) })
  if (st.data && !st.data.initialized) return <><PageHeader title="الشيكات" icon={FileText} /><NotSetUp /></>
  const totals = ((list.data?.totals ?? []) as R[]).filter(t => t.direction === dir)
  const statuses = dir === 'Received' ? [['InHand', 'في الحافظة'], ['Deposited', 'مودع للتحصيل'], ['Collected', 'محصّل'], ['Bounced', 'مرتجع']] : [['Issued', 'صادر'], ['Cleared', 'مصروف'], ['Cancelled', 'ملغى']]
  return <>
    <PageHeader title="الشيكات" icon={FileText} subtitle="الشيكات الواردة المؤجلة في حافظة الشيكات حتى تحصيلها أو ارتدادها، والشيكات الصادرة حتى صرفها من البنك."
      actions={st.can.pay && <Button variant="primary" icon={Plus} onClick={() => setForm(true)}>{dir === 'Received' ? 'شيك وارد' : 'شيك صادر'}</Button>} />
    <div className="adm-pagetabs"><Tabs label="الاتجاه" value={dir} onChange={d => { setDir(d); setStatus('') }} items={[{ key: 'Received', label: 'الواردة' }, { key: 'Issued', label: 'الصادرة' }]} /></div>
    {run.banner}
    <StatusTabs label="الحالة" value={status} onChange={setStatus} items={[{ key: '', label: 'الكل' }, ...statuses.map(([k, l]) => {
      const t = totals.find(x => x.status === k); return { key: k, label: l, count: t ? `${t.n} · ${money(t.amount)}` : undefined, tone: k === 'Bounced' ? 'crit' as const : undefined }
    })]} />
    <Card flush>
      <DataTable rows={list.data?.rows as R[] | undefined} rowKey={c => c.id} loading={list.isLoading} empty="لا شيكات." rowClass={c => c.dueSoon ? 'flag' : undefined} rowAttrs={c => ({ 'data-cheque': c.chequeNo })} columns={[
        { key: 'n', header: 'الشيك', sm: 'lead', render: c => <span className="sl-lane"><b className="num">{c.chequeNo}</b><span>{c.no} · {c.bankName ?? ''}</span></span> },
        { key: 'p', header: 'الطرف', render: c => c.partyName },
        { key: 'a', header: 'المبلغ', num: true, render: c => <Amt v={c.amount} strong /> },
        { key: 'd', header: 'الاستحقاق', render: c => <span className="num">{c.dueDate}{c.postDated && <> <Badge tone="info">مؤجل</Badge></>}{c.dueSoon && <> <Badge tone="warn">{c.daysToDue <= 0 ? 'مستحق' : `بعد ${c.daysToDue} يوم`}</Badge></>}</span> },
        { key: 's', header: 'الحالة', render: c => <span title={c.bounceReason ?? undefined}><StateBadge status={c.status} label={c.statusLabel} /></span> },
        { key: 'x', header: '', render: c => st.can.pay && <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          {c.status === 'InHand' && <Button size="sm" onClick={() => setAction({ id: c.id, kind: 'deposit', no: c.chequeNo })}>إيداع</Button>}
          {(c.status === 'InHand' || c.status === 'Deposited') && <Button size="sm" onClick={() => setAction({ id: c.id, kind: 'collect', no: c.chequeNo })}>تحصيل</Button>}
          {(c.status === 'InHand' || c.status === 'Deposited') && <Button size="sm" variant="danger" onClick={() => setAction({ id: c.id, kind: 'bounce', no: c.chequeNo })}>ارتداد</Button>}
          {c.status === 'Issued' && <Button size="sm" onClick={() => setAction({ id: c.id, kind: 'clear', no: c.chequeNo })}>صُرف من البنك</Button>}
          {c.status === 'Issued' && <Button size="sm" variant="danger" onClick={() => setAction({ id: c.id, kind: 'cancel', no: c.chequeNo })}>إلغاء</Button>}
          <FileButton href={`/api/accounting/cheques/${c.id}/pdf`} file={`${c.no}.pdf`} label="طباعة" icon={Printer} />
        </span> },
      ]} />
    </Card>
    {form && <ChequeForm dir={dir} onClose={() => setForm(false)} run={run} />}
    {action && <ChequeAction {...action} onClose={() => setAction(null)} run={run} />}
  </>
}

const ACTION_LABEL: Record<string, string> = { deposit: 'إيداع الشيك للتحصيل', collect: 'تحصيل الشيك', bounce: 'ارتداد الشيك', clear: 'صرف الشيك من البنك', cancel: 'إلغاء الشيك' }
function ChequeAction({ id, kind, no, onClose, run }: { id: string; kind: string; no: string; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [date, setDate] = useState(today())
  const [bank, setBank] = useState('')
  const [reason, setReason] = useState('')
  return <Modal open onClose={onClose} title={`${ACTION_LABEL[kind]} ${no}`} actions={<><Button onClick={onClose}>رجوع</Button>
    <Button variant={kind === 'bounce' || kind === 'cancel' ? 'danger' : 'primary'} onClick={() => { run.run(() => postJson(`/api/accounting/cheques/${id}/${kind}`, { date, bankAccountId: bank || null, reason: reason || null }), 'تم.'); onClose() }}>تأكيد</Button></>}>
    <Field label="التاريخ"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
    {(kind === 'deposit' || kind === 'collect') && <Field label="البنك"><BankSelect value={bank} onChange={setBank} kinds={['Bank']} /></Field>}
    {(kind === 'bounce' || kind === 'cancel') && <Field label="السبب" required><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} /></Field>}
    {kind === 'bounce' && <p className="sub">يعود المبلغ ذمةً على العميل وتُفتح فواتيره من جديد بقيد ارتداد مرتبط.</p>}
  </Modal>
}

function ChequeForm({ dir, onClose, run }: { dir: string; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const nav = useNavigate()
  const [party, setParty] = useState({ kind: dir === 'Received' ? 'Customer' : 'Carrier', id: '', name: '' })
  const [f, setF] = useState({ chequeNo: '', bankName: '', amount: '', issueDate: today(), dueDate: today(), bank: '', memo: '' })
  const [clientId] = useState(newId)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return <Drawer open onClose={onClose} title={dir === 'Received' ? 'شيك وارد' : 'شيك صادر'} footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-cheque" loading={run.busy}>حفظ</Button></>}>
    <form id="acct-cheque" className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      run.run(async () => {
        await postJson(`/api/accounting/cheques/${dir === 'Received' ? 'received' : 'issued'}`, { chequeNo: f.chequeNo, bankName: f.bankName || null, partyKind: party.kind, partyId: party.id || null, partyName: party.name || null,
          amount: num(f.amount), issueDate: f.issueDate, dueDate: f.dueDate, bankAccountId: f.bank || null, autoAllocate: true, memo: f.memo || null, clientId })
        onClose(); nav('/accounting/cheques')
      }, 'سُجّل الشيك.')
    }}>
      {run.banner}
      <Field label="الطرف" required><PartyPicker {...party} onChange={setParty} /></Field>
      <div className="acct-form-row">
        <Field label="رقم الشيك" required><input name="chequeNo" value={f.chequeNo} onChange={set('chequeNo')} required maxLength={40} /></Field>
        <Field label="بنك الشيك"><input value={f.bankName} onChange={set('bankName')} maxLength={100} /></Field>
      </div>
      <div className="acct-form-row">
        <Field label="المبلغ" required><input name="amount" type="number" step="0.01" min="0.01" value={f.amount} onChange={set('amount')} required /></Field>
        <Field label="تاريخ التحرير"><input type="date" value={f.issueDate} onChange={set('issueDate')} /></Field>
        <Field label="تاريخ الاستحقاق" required><input type="date" name="dueDate" value={f.dueDate} onChange={set('dueDate')} required /></Field>
      </div>
      {dir === 'Issued' && <Field label="يُصرف من البنك" required><BankSelect value={f.bank} onChange={v => setF({ ...f, bank: v })} kinds={['Bank']} /></Field>}
      <Field label="البيان"><input value={f.memo} onChange={set('memo')} maxLength={500} /></Field>
      <p className="sub">يُخصص الشيك تلقائيًا لأقدم المستندات المفتوحة للطرف حسب الاستحقاق.</p>
    </form>
  </Drawer>
}

/* ---------------- cash custody ---------------- */

export function AcctCashCustody() {
  const run = useRun()
  const st = useAcct()
  const [params, setParams] = useSearchParams()
  const open = params.get('open')
  const [form, setForm] = useState(false)
  const list = useQuery({ queryKey: ['acct', 'custody'], enabled: !!st.data?.initialized, queryFn: () => api<R>('/api/accounting/cash-custody') })
  if (st.data && !st.data.initialized) return <><PageHeader title="العهد النقدية" icon={HandCoins} /><NotSetUp /></>
  return <>
    <PageHeader title="العهد النقدية" icon={HandCoins} subtitle="صرف العهدة للسائق أو الموظف، وتسويتها بإيصالات المصروفات (مع الضريبة والرحلة والشاحنة) وإرجاع المتبقي."
      actions={st.can.pay && <Button variant="primary" icon={Plus} onClick={() => setForm(true)}>صرف عهدة</Button>} />
    {run.banner}
    <StatStrip label="العهد المفتوحة لكل حامل" min={170}>
      {((list.data?.holders ?? []) as R[]).map(h => <StatTile key={h.holder} label={h.holder} value={<Amt v={h.remaining} />} sub={`${h.count} عهدة · منذ ${h.oldest}`} />)}
    </StatStrip>
    <Card flush>
      <DataTable rows={list.data?.rows as R[] | undefined} rowKey={c => c.id} loading={list.isLoading} empty="لا عهد." onRowClick={c => setParams({ open: c.id })} rowAttrs={c => ({ 'data-custody': c.no })} columns={[
        { key: 'n', header: 'العهدة', sm: 'lead', render: c => <span className="sl-lane"><b className="num">{c.no}</b><span>{c.purpose}</span></span> },
        { key: 'h', header: 'الحامل', render: c => c.holderName }, { key: 'd', header: 'التاريخ', render: c => <span className="num">{c.date}</span> },
        { key: 'a', header: 'المبلغ', num: true, render: c => <Amt v={c.amount} /> }, { key: 's', header: 'المسوّى', num: true, sm: 'hide', render: c => <Amt v={c.settled} /> },
        { key: 'r', header: 'المتبقي', num: true, render: c => <Amt v={c.remaining} strong /> },
        { key: 'st', header: 'الحالة', render: c => <span className="row" style={{ gap: 4 }}><StateBadge status={c.status === 'Open' ? 'Pending' : 'Settled'} label={c.statusLabel} />{c.status === 'Open' && c.ageDays > 30 && <Badge tone="warn">{c.ageDays} يوم</Badge>}</span> },
      ]} />
    </Card>
    {form && <CustodyForm onClose={() => setForm(false)} run={run} />}
    {open && <CustodyDrawer id={open} onClose={() => setParams({})} />}
  </>
}

function CustodyForm({ onClose, run }: { onClose: () => void; run: ReturnType<typeof useRun> }) {
  const projects = useProjects()
  const [holder, setHolder] = useState({ kind: 'Driver', id: '', name: '' })
  const [bank, setBank] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [purpose, setPurpose] = useState('')
  const [contract, setContract] = useState('')
  const [clientId] = useState(newId)
  return <Drawer open onClose={onClose} title="صرف عهدة نقدية" footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-custody" loading={run.busy}>صرف وترحيل</Button></>}>
    <form id="acct-custody" className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      run.run(async () => { await postJson('/api/accounting/cash-custody', { holderKind: holder.kind, holderId: holder.id || null, holderName: holder.name || null, bankAccountId: bank, amount: num(amount), date, purpose, contractId: contract || null, clientId }); onClose() }, 'صُرفت العهدة.')
    }}>
      {run.banner}
      <Field label="حامل العهدة" required><PartyPicker {...holder} onChange={setHolder} kinds={[['Driver', 'سائق'], ['Other', 'موظف / آخر']]} /></Field>
      <Field label="من الصندوق / البنك" required><BankSelect value={bank} onChange={setBank} /></Field>
      <div className="acct-form-row">
        <Field label="المبلغ" required><input type="number" step="0.01" min="0.01" value={amount} onChange={e => setAmount(e.target.value)} required /></Field>
        <Field label="التاريخ"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      <Field label="الغرض" required><input value={purpose} onChange={e => setPurpose(e.target.value)} required minLength={3} maxLength={300} /></Field>
      <Field label="المشروع"><select aria-label="المشروع" value={contract} onChange={e => setContract(e.target.value)}><option value="">—</option>{(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.no} · {p.title}</option>)}</select></Field>
    </form>
  </Drawer>
}

interface SLine { accountId: string; description: string; amount: string; vat: string; receiptNo: string; vendor: string }
function CustodyDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const st = useAcct()
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'custody', id], queryFn: () => api<R>(`/api/accounting/cash-custody/${id}`) })
  const [lines, setLines] = useState<SLine[]>([{ accountId: '', description: '', amount: '', vat: '', receiptNo: '', vendor: '' }])
  const [returned, setReturned] = useState('')
  const [retBank, setRetBank] = useState('')
  const c = q.data?.custody
  const total = lines.reduce((s, l) => s + num(l.amount) + num(l.vat), 0) + num(returned)
  const upd = (i: number, k: keyof SLine, v: string) => setLines(lines.map((l, j) => j === i ? { ...l, [k]: v } : l))
  return <Drawer open onClose={onClose} title={c ? `العهدة ${c.no} — ${c.holderName}` : 'العهدة'} width={760}>
    {run.banner}
    {c && <dl className="acct-facts">
      <div><dt>المبلغ</dt><dd><Amt v={c.amount} /></dd></div><div><dt>المسوّى</dt><dd><Amt v={c.settled} /></dd></div>
      <div><dt>المرتجع</dt><dd><Amt v={c.returned} /></dd></div><div><dt>المتبقي</dt><dd data-remaining={c.remaining}><Amt v={c.remaining} strong /></dd></div>
      <div><dt>الغرض</dt><dd>{c.purpose}</dd></div>
    </dl>}
    <h3>التسويات</h3>
    <DataTable rows={q.data?.settlements as R[] | undefined} rowKey={s => s.id} empty="لا تسويات بعد." columns={[
      { key: 'n', header: 'التسوية', sm: 'lead', render: s => <span className="num">{s.no}</span> }, { key: 'd', header: 'التاريخ', render: s => <span className="num">{s.date}</span> },
      { key: 't', header: 'المصروفات', num: true, render: s => <Amt v={s.total} /> }, { key: 'r', header: 'المرتجع', num: true, render: s => <Amt v={s.returned} /> },
      { key: 's', header: 'الحالة', render: s => s.entry ? <EntryLink id={s.entry.id} no={s.entry.no} /> : <StateBadge status={s.status === 'Approved' ? 'Posted' : 'Draft'} label={s.statusLabel} /> },
      { key: 'x', header: '', render: s => s.status !== 'Approved' && st.can.approve && <Button size="sm" variant="primary" onClick={() => run.run(() => postJson(`/api/accounting/cash-custody/settlements/${s.id}/approve`), 'اعتُمدت التسوية ورُحّلت.')}>اعتماد وترحيل</Button> },
    ]} />
    {c?.status === 'Open' && st.can.edit && <form className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      run.run(async () => {
        await postJson(`/api/accounting/cash-custody/${id}/settlements`, { date: today(), returned: num(returned), returnBankAccountId: retBank || null,
          lines: lines.filter(l => l.accountId && num(l.amount) > 0).map(l => ({ accountId: l.accountId, description: l.description, amount: num(l.amount), vat: num(l.vat), receiptNo: l.receiptNo || null, vendor: l.vendor || null })) })
        setLines([{ accountId: '', description: '', amount: '', vat: '', receiptNo: '', vendor: '' }]); setReturned('')
      }, 'حُفظت التسوية بانتظار الاعتماد.')
    }}>
      <h3>تسوية جديدة</h3>
      <div className="acct-lines">
        {lines.map((l, i) => <div key={i} className="acct-line">
          <AccountSelect value={l.accountId} onChange={v => upd(i, 'accountId', v)} label="حساب المصروف" />
          <input aria-label="الوصف" placeholder="الوصف" value={l.description} onChange={e => upd(i, 'description', e.target.value)} required={!!l.accountId} />
          <input aria-label="المبلغ قبل الضريبة" placeholder="المبلغ" type="number" step="0.01" min="0" value={l.amount} onChange={e => upd(i, 'amount', e.target.value)} />
          <input aria-label="الضريبة" placeholder="الضريبة" type="number" step="0.01" min="0" value={l.vat} onChange={e => upd(i, 'vat', e.target.value)} />
          <input aria-label="رقم الإيصال" placeholder="رقم الإيصال" value={l.receiptNo} onChange={e => upd(i, 'receiptNo', e.target.value)} />
          <input aria-label="المورد" placeholder="المورد" value={l.vendor} onChange={e => upd(i, 'vendor', e.target.value)} />
        </div>)}
      </div>
      <Button size="sm" variant="quiet" icon={Plus} onClick={() => setLines([...lines, { accountId: '', description: '', amount: '', vat: '', receiptNo: '', vendor: '' }])}>سطر</Button>
      <div className="acct-form-row">
        <Field label="نقد مُرتجع"><input type="number" step="0.01" min="0" value={returned} onChange={e => setReturned(e.target.value)} /></Field>
        {num(returned) > 0 && <Field label="أُرجع إلى"><BankSelect value={retBank} onChange={setRetBank} kinds={['Cash', 'Bank']} /></Field>}
      </div>
      <div className="acct-totals"><span>إجمالي التسوية <b className="num">{money(total)}</b></span>{c && total > c.remaining + 0.005 && <span className="err-text">أكبر من المتبقي ({money(c.remaining)})</span>}</div>
      <Button type="submit" variant="primary" loading={run.busy}>حفظ التسوية</Button>
    </form>}
  </Drawer>
}

/* ---------------- facilities ---------------- */

const FAC_KINDS: [string, string][] = [['Overdraft', 'حساب جاري مدين'], ['Loan', 'قرض'], ['Guarantee', 'خطاب ضمان'], ['LetterOfCredit', 'اعتماد مستندي'], ['CardLimit', 'حد بطاقة ائتمانية']]
export function AcctFacilities() {
  const run = useRun()
  const st = useAcct()
  const banks = useBanks()
  const [edit, setEdit] = useState<R | null>(null)
  const list = useQuery({ queryKey: ['acct', 'facilities'], enabled: !!st.data?.initialized, queryFn: () => api<R>('/api/accounting/facilities') })
  const cards = useMemo(() => (banks.data ?? []).filter(b => b.kind === 'Card'), [banks.data])
  if (st.data && !st.data.initialized) return <><PageHeader title="التسهيلات البنكية" icon={Landmark} /><NotSetUp /></>
  const t = list.data?.totals ?? {}
  return <>
    <PageHeader title="التسهيلات البنكية والبطاقات" icon={Landmark} subtitle="الحدود الممنوحة والمستخدم منها (من رصيد الحساب في الأستاذ) والمتاح وتاريخ الانتهاء."
      actions={st.can.close && <Button variant="primary" icon={Plus} onClick={() => setEdit({ kind: 'Overdraft', isActive: true })}>تسهيل</Button>} />
    {run.banner}
    <StatStrip label="الإجمالي" min={150}>
      <StatTile label="الحدود" value={<Amt v={t.limit} zero="0.00" />} /><StatTile label="المستخدم" value={<Amt v={t.used} zero="0.00" />} />
      <StatTile label="المتاح" value={<Amt v={t.available} zero="0.00" />} />
    </StatStrip>
    <Card flush>
      <DataTable rows={list.data?.rows as R[] | undefined} rowKey={f => f.id} loading={list.isLoading} empty="لا تسهيلات مسجلة." onRowClick={f => st.can.close && setEdit(f)} columns={[
        { key: 'n', header: 'التسهيل', sm: 'lead', render: f => <span className="sl-lane"><b>{f.name}</b><span>{f.kindLabel} · {f.bankName ?? ''}</span></span> },
        { key: 'l', header: 'الحد', num: true, render: f => <Amt v={f.limit} /> }, { key: 'u', header: 'المستخدم', num: true, render: f => <Amt v={f.used} /> },
        { key: 'a', header: 'المتاح', num: true, render: f => <Amt v={f.available} strong /> },
        { key: 'p', header: 'الاستخدام', render: f => f.usage == null ? '—' : <Badge tone={f.usage >= 90 ? 'crit' : f.usage >= 75 ? 'warn' : 'neutral'}>{f.usage}%</Badge> },
        { key: 'e', header: 'الانتهاء', render: f => <span className="num">{f.expiry ?? '—'}{f.alert === 'expiring' && <> <Badge tone="warn">ينتهي قريبًا</Badge></>}{f.alert === 'over' && <> <Badge tone="crit">تجاوز الحد</Badge></>}</span> },
      ]} />
    </Card>
    {cards.length > 0 && <Card flush title="البطاقات الائتمانية" sub="حسابات من نوع «بطاقة» في البنوك والصناديق.">
      <DataTable rows={cards} rowKey={b => b.id} columns={[{ key: 'n', header: 'البطاقة', sm: 'lead', render: b => b.name }, { key: 'b', header: 'الرصيد', num: true, render: b => <Amt v={b.balance} /> }]} />
    </Card>}
    {edit && <FacilityForm f={edit} onClose={() => setEdit(null)} run={run} />}
  </>
}

function FacilityForm({ f, onClose, run }: { f: R; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [v, setV] = useState({ name: f.name ?? '', kind: f.kind ?? 'Overdraft', bankName: f.bankName ?? '', accountId: f.accountId ?? '', limit: String(f.limit ?? ''), rate: f.rate == null ? '' : String(f.rate),
    start: f.start ?? '', expiry: f.expiry ?? '', manualUsed: f.manualUsed == null ? '' : String(f.manualUsed), notes: f.notes ?? '', isActive: f.isActive ?? true })
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value })
  return <Drawer open onClose={onClose} title={f.id ? f.name : 'تسهيل بنكي'} footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-fac" loading={run.busy}>حفظ</Button></>}>
    <form id="acct-fac" className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      const body = { ...v, accountId: v.accountId || null, limit: num(v.limit), rate: v.rate ? num(v.rate) : null, start: v.start || null, expiry: v.expiry || null, manualUsed: v.manualUsed ? num(v.manualUsed) : null, bankName: v.bankName || null, notes: v.notes || null }
      run.run(async () => { await (f.id ? putJson(`/api/accounting/facilities/${f.id}`, body) : postJson('/api/accounting/facilities', body)); onClose() }, 'حُفظ التسهيل.')
    }}>
      {run.banner}
      <Field label="الاسم" required><input value={v.name} onChange={set('name')} required minLength={2} /></Field>
      <div className="acct-form-row">
        <Field label="النوع"><select value={v.kind} onChange={set('kind')} aria-label="النوع">{FAC_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="البنك"><input value={v.bankName} onChange={set('bankName')} /></Field>
      </div>
      <Field label="حساب الأستاذ" hint="المستخدم = رصيده الدائن. للضمانات والاعتمادات أدخل المستخدم يدويًا."><AccountSelect value={v.accountId} onChange={x => setV({ ...v, accountId: x })} /></Field>
      <div className="acct-form-row">
        <Field label="الحد" required><input type="number" step="0.01" min="0" value={v.limit} onChange={set('limit')} required /></Field>
        <Field label="المستخدم (يدوي)"><input type="number" step="0.01" min="0" value={v.manualUsed} onChange={set('manualUsed')} /></Field>
        <Field label="النسبة %"><input type="number" step="0.01" value={v.rate} onChange={set('rate')} /></Field>
      </div>
      <div className="acct-form-row">
        <Field label="البداية"><input type="date" value={v.start} onChange={set('start')} /></Field>
        <Field label="الانتهاء"><input type="date" value={v.expiry} onChange={set('expiry')} /></Field>
      </div>
      <Field label="ملاحظات"><textarea rows={2} value={v.notes} onChange={set('notes')} /></Field>
      <Field label="نشط" inline><input type="checkbox" checked={v.isActive} onChange={e => setV({ ...v, isActive: e.target.checked })} /></Field>
    </form>
  </Drawer>
}
