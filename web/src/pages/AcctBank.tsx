// Banks, cash boxes and cards (each on its ledger account), and «المطابقة البنكية»: statement import (CSV / Excel with a column map), auto-match,
// manual match with the reason of a difference, booking bank-only items (fees), and locking a reconciled period. VAT report and returns (docs/ACCOUNTING.md).
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Landmark, Lock, Plus, Receipt, Upload, Wand2 } from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Button, Card, DataTable, Drawer, Field, Modal, PageHeader, StatStrip, StatTile, StatusTabs, Tabs } from '../ds'
import { AccountSelect, Amt, DocLink, EntryLink, FileButton, NotSetUp, Period, StateBadge, money, postJson, putJson, today, uploadFile, useAcct, useBanks, useRun, type Bank, type R } from '../acct'

const KINDS: [Bank['kind'], string][] = [['Bank', 'بنك'], ['Cash', 'صندوق'], ['Card', 'بطاقة'], ['Cheques', 'حافظة شيكات']]

export default function AcctBanks() {
  const run = useRun()
  const st = useAcct()
  const banks = useBanks(!!st.data?.initialized)
  const [edit, setEdit] = useState<Partial<Bank> | null>(null)
  if (st.data && !st.data.initialized) return <><PageHeader title="البنوك والصناديق" icon={Landmark} /><NotSetUp /></>
  const rows = banks.data ?? []
  return <>
    <PageHeader title="البنوك والصناديق" icon={Landmark} subtitle="كل حساب بنكي أو صندوق أو بطاقة مربوط بحسابه في دليل الحسابات؛ الرصيد من دفتر الأستاذ."
      actions={<>{st.can.close && <Button variant="primary" icon={Plus} onClick={() => setEdit({ kind: 'Bank', currency: 'SAR', isActive: true })}>حساب</Button>}
        <Button to="/accounting/vouchers?new=Transfer" icon={Receipt}>تحويل بين الحسابات</Button></>} />
    {run.banner}
    <StatStrip label="الأرصدة" min={150}>
      {KINDS.map(([k, l]) => { const s = rows.filter(b => b.kind === k); return s.length ? <StatTile key={k} label={l} value={<Amt v={s.reduce((t, b) => t + b.balance, 0)} zero="0.00" />} sub={`${s.length} حساب`} /> : null })}
    </StatStrip>
    <Card flush>
      <DataTable rows={rows} rowKey={b => b.id} loading={banks.isLoading} empty="لا حسابات." rowAttrs={b => ({ 'data-bank': b.name })} columns={[
        { key: 'n', header: 'الحساب', sm: 'lead', render: b => <span className="sl-lane"><b>{b.name}</b><span>{b.kindLabel}{b.bankName ? ` · ${b.bankName}` : ''}{b.iban ? ` · ${b.iban}` : ''}</span></span> },
        { key: 'a', header: 'حساب الأستاذ', render: b => <Link to={`/accounting/reports?tab=ledger&accountId=${b.accountId}`}>{b.code} · {b.account}</Link> },
        { key: 'b', header: 'الرصيد', num: true, render: b => <Amt v={b.balance} strong zero="0.00" /> },
        { key: 'p', header: 'غير مطابق', render: b => b.kind === 'Bank' ? (b.pendingLines ? <Badge tone="warn">{b.pendingLines}</Badge> : <Badge tone="ok">0</Badge>) : '—' },
        { key: 'l', header: 'آخر كشف', render: b => <span className="num">{b.lastStatementTo ?? '—'}</span> },
        { key: 'x', header: '', render: b => <span className="row" style={{ gap: 4 }}>
          {b.kind === 'Bank' && <Button size="sm" to={`/accounting/reconciliation?bank=${b.id}`}>المطابقة</Button>}
          {st.can.close && <Button size="sm" variant="quiet" onClick={() => setEdit(b)}>تعديل</Button>}
        </span> },
      ]} />
    </Card>
    {edit && <BankForm b={edit} onClose={() => setEdit(null)} run={run} />}
  </>
}

function BankForm({ b, onClose, run }: { b: Partial<Bank>; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [v, setV] = useState({ name: b.name ?? '', kind: b.kind ?? 'Bank', bankName: b.bankName ?? '', iban: b.iban ?? '', accountId: b.accountId ?? '', currency: b.currency ?? 'SAR', isActive: b.isActive ?? true, isDefault: b.isDefault ?? false })
  return <Drawer open onClose={onClose} title={b.id ? b.name : 'حساب بنكي / صندوق'} footer={<><Button onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="acct-bank" loading={run.busy}>حفظ</Button></>}>
    <form id="acct-bank" className="acct-form-col" onSubmit={e => {
      e.preventDefault()
      const body = { ...v, bankName: v.bankName || null, iban: v.iban || null }
      run.run(async () => { await (b.id ? putJson(`/api/accounting/banks/${b.id}`, body) : postJson('/api/accounting/banks', body)); onClose() }, 'حُفظ الحساب.')
    }}>
      {run.banner}
      <Field label="الاسم" required><input value={v.name} onChange={e => setV({ ...v, name: e.target.value })} required /></Field>
      <div className="acct-form-row">
        <Field label="النوع"><select aria-label="النوع" value={v.kind} onChange={e => setV({ ...v, kind: e.target.value as Bank['kind'] })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="العملة"><input value={v.currency} onChange={e => setV({ ...v, currency: e.target.value.toUpperCase() })} maxLength={3} /></Field>
      </div>
      <Field label="حساب الأستاذ" required hint="حساب فرعي من نوع «بنك / صندوق»."><AccountSelect value={v.accountId} onChange={x => setV({ ...v, accountId: x })} required filter={a => a.control === 'bank'} /></Field>
      <div className="acct-form-row">
        <Field label="البنك"><input value={v.bankName} onChange={e => setV({ ...v, bankName: e.target.value })} /></Field>
        <Field label="الآيبان"><input dir="ltr" value={v.iban} onChange={e => setV({ ...v, iban: e.target.value })} /></Field>
      </div>
      <Field label="نشط" inline><input type="checkbox" checked={v.isActive} onChange={e => setV({ ...v, isActive: e.target.checked })} /></Field>
      <Field label="الافتراضي لنوعه" inline><input type="checkbox" checked={v.isDefault} onChange={e => setV({ ...v, isDefault: e.target.checked })} /></Field>
    </form>
  </Drawer>
}

/* ---------------- reconciliation ---------------- */

export function AcctReconciliation() {
  const st = useAcct()
  const banks = useBanks(!!st.data?.initialized)
  const [params, setParams] = useSearchParams()
  const list = (banks.data ?? []).filter(b => b.kind === 'Bank')
  const bankId = params.get('bank') ?? list[0]?.id ?? ''
  const [state, setState] = useState('')
  const [imp, setImp] = useState(false)
  const [match, setMatch] = useState<R | null>(null)
  const [book, setBook] = useState<R | null>(null)
  const [lock, setLock] = useState(false)
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'recon', bankId], enabled: !!bankId, queryFn: () => api<R>(`/api/accounting/reconciliation/${bankId}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="المطابقة البنكية" icon={Landmark} /><NotSetUp /></>
  const d = q.data
  const s = d?.summary ?? {}
  const rows = ((d?.rows ?? []) as R[]).filter(r => !state || r.state === state)
  return <>
    <PageHeader title="المطابقة البنكية" icon={Landmark} subtitle="استورد كشف البنك، وطابق حركاته مع قيود الحساب، وسجّل ما في البنك وليس في الدفاتر، واشرح كل فرق."
      actions={bankId && <>
        {st.can.edit && <Button variant="primary" icon={Upload} onClick={() => setImp(true)}>استيراد كشف</Button>}
        {st.can.edit && <Button icon={Wand2} loading={run.busy} onClick={() => run.run(async () => { const r = await postJson<R>(`/api/accounting/reconciliation/${bankId}/auto-match`); return r }, 'تمت المطابقة الآلية.')}>مطابقة آلية</Button>}
        {st.can.post && <Button icon={Lock} onClick={() => setLock(true)}>قفل المطابقة</Button>}
        <FileButton href={`/api/accounting/reconciliation/${bankId}?format=xlsx`} file="المطابقة البنكية.xlsx" />
      </>} />
    <div className="row" style={{ gap: 8, margin: '6px 0' }}>
      <label className="sub">البنك <select aria-label="البنك" value={bankId} onChange={e => setParams({ bank: e.target.value })}>{list.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    </div>
    {!list.length && <Alert tone="info">أضف حسابًا بنكيًا من «البنوك والصناديق» أولًا.</Alert>}
    {run.banner}
    {d && <StatStrip label="ملخص المطابقة" min={150}>
      <StatTile label="رصيد البنك (الكشف)" value={<Amt v={s.bankBalance} zero="0.00" />} sub={s.statementNo ?? 'لا كشف'} />
      <StatTile label="+ إيداعات في الطريق" value={<Amt v={s.outstandingDeposits} zero="0.00" />} />
      <StatTile label="− مدفوعات لم تُصرف" value={<Amt v={s.unpresentedPayments} zero="0.00" />} />
      <StatTile label="− في البنك وليس في الدفاتر" value={<Amt v={s.bankNotBooked} zero="0.00" />} tone={s.pending ? 'warn' : ''} />
      <StatTile label="− فروقات مشروحة" value={<Amt v={s.differences} zero="0.00" />} />
      <StatTile label="= الرصيد المعدّل" value={<Amt v={s.adjusted} zero="0.00" />} />
      <StatTile label="رصيد الدفاتر" value={<Amt v={s.bookBalance} zero="0.00" />} tone={s.adjusted != null && Math.abs(s.adjusted - s.bookBalance) > 0.005 ? 'crit' : 'ok'} data-recon-ok={s.adjusted != null && Math.abs(s.adjusted - s.bookBalance) < 0.005 ? '1' : '0'} />
    </StatStrip>}
    <StatusTabs label="الحالة" value={state} onChange={setState} items={[{ key: '', label: 'الكل' }, { key: 'Matched', label: 'مطابقة', count: s.matched }, { key: 'Pending', label: 'معلقة', count: s.pending, tone: 'warn' }]} />
    <Card flush title="حركات كشف البنك">
      <DataTable rows={rows} rowKey={r => r.id} loading={q.isLoading} empty="لا حركات — استورد كشف البنك." rowAttrs={r => ({ 'data-line': r.ref ?? r.description, 'data-state': r.state })} columns={[
        { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.date}</span> },
        { key: 'b', header: 'البيان', sm: 'lead', render: r => <span className="sl-lane"><b>{r.description}</b><span>{r.ref}</span></span> },
        { key: 'a', header: 'المبلغ', num: true, render: r => <Amt v={r.amount} strong /> },
        { key: 's', header: 'الحالة', render: r => <span className="sl-lane"><StateBadge status={r.state} label={r.stateLabel} />{r.difference ? <span className="sub">فرق {money(r.difference)} · {r.diffReason}</span> : null}</span> },
        { key: 'e', header: 'القيود', render: r => ((r.book ?? []) as R[]).filter(Boolean).map(b => <span key={b.id} style={{ marginInlineEnd: 6 }}><EntryLink id={b.entryId} no={b.entryNo} /></span>) },
        { key: 'x', header: '', render: r => r.reconciled ? <Badge tone="muted">مقفلة</Badge> : r.state === 'Pending' ? <span className="row" style={{ gap: 4 }}>
          {st.can.edit && <Button size="sm" onClick={() => setMatch(r)}>مطابقة</Button>}
          {st.can.post && <Button size="sm" variant="quiet" onClick={() => setBook(r)}>تسجيل قيد</Button>}
        </span> : st.can.edit && <Button size="sm" variant="quiet" onClick={() => run.run(() => postJson(`/api/accounting/reconciliation/lines/${r.id}/unmatch`), 'أُلغيت المطابقة.')}>إلغاء المطابقة</Button> },
      ]} />
    </Card>
    <Card flush title="قيود الدفاتر غير الظاهرة في الكشف" sub="إيداعات في الطريق وشيكات / تحويلات لم تُصرف بعد.">
      <DataTable rows={d?.book as R[] | undefined} rowKey={b => b.id} empty="كل القيود مطابقة." columns={[
        { key: 'd', header: 'التاريخ', render: b => <span className="num">{b.date}</span> }, { key: 'e', header: 'القيد', sm: 'lead', render: b => <EntryLink id={b.entryId} no={b.entryNo} /> },
        { key: 'm', header: 'البيان', render: b => b.memo }, { key: 'doc', header: 'المستند', render: b => b.docNo ? <DocLink link={b.link}>{b.docNo}</DocLink> : '—' },
        { key: 'a', header: 'المبلغ', num: true, render: b => <Amt v={b.amount} /> }]} />
    </Card>
    {imp && <ImportStatement bankId={bankId} onClose={() => setImp(false)} run={run} />}
    {match && <MatchModal line={match} book={(d?.book ?? []) as R[]} onClose={() => setMatch(null)} run={run} />}
    {book && <BookModal line={book} onClose={() => setBook(null)} run={run} />}
    <LockModal open={lock} bankId={bankId} onClose={() => setLock(false)} run={run} />
  </>
}

function ImportStatement({ bankId, onClose, run }: { bankId: string; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [file, setFile] = useState<File | null>(null)
  const [m, setM] = useState({ headerRow: '1', dateCol: '1', descriptionCol: '2', refCol: '3', amountCol: '4', debitCol: '', creditCol: '', dateFormat: '', opening: '', closing: '' })
  const [prev, setPrev] = useState<R | null>(null)
  const [err, setErr] = useState('')
  const map = () => JSON.stringify({ headerRow: +m.headerRow, dateCol: +m.dateCol, descriptionCol: +m.descriptionCol, refCol: m.refCol ? +m.refCol : null, amountCol: m.amountCol ? +m.amountCol : null,
    debitCol: m.debitCol ? +m.debitCol : null, creditCol: m.creditCol ? +m.creditCol : null, dateFormat: m.dateFormat || null, opening: m.opening ? +m.opening : null, closing: m.closing ? +m.closing : null })
  const set = (k: keyof typeof m) => (e: { target: { value: string } }) => setM({ ...m, [k]: e.target.value })
  const preview = async () => { if (!file) return; setErr(''); try { setPrev(await uploadFile<R>(`/api/accounting/reconciliation/${bankId}/preview`, file, { map: map() })) } catch (x) { setErr((x as Error).message) } }
  return <Drawer open onClose={onClose} title="استيراد كشف البنك" width={760} footer={<><Button onClick={onClose}>إغلاق</Button>
    <Button variant="primary" disabled={!prev || prev.errors?.length > 0} loading={run.busy} onClick={() => file && run.run(async () => { await uploadFile(`/api/accounting/reconciliation/${bankId}/import`, file, { map: map() }); onClose() }, 'استُورد الكشف وطوبق آليًا.')}>استيراد</Button></>}>
    {run.banner}
    {err && <Alert tone="crit">{err}</Alert>}
    <Field label="الملف (CSV أو Excel)" required><input type="file" accept=".csv,.txt,.xlsx" onChange={e => { setFile(e.target.files?.[0] ?? null); setPrev(null) }} /></Field>
    <p className="sub">ربط الأعمدة (رقم العمود يبدأ من 1). المبلغ بعمود واحد موجب للإيداع وسالب للسحب، أو بعمودي مدين ودائن.</p>
    <div className="acct-form-row">
      <Field label="صف العناوين"><input type="number" min="0" value={m.headerRow} onChange={set('headerRow')} /></Field>
      <Field label="التاريخ"><input type="number" min="1" value={m.dateCol} onChange={set('dateCol')} /></Field>
      <Field label="البيان"><input type="number" min="1" value={m.descriptionCol} onChange={set('descriptionCol')} /></Field>
      <Field label="المرجع"><input type="number" min="1" value={m.refCol} onChange={set('refCol')} /></Field>
    </div>
    <div className="acct-form-row">
      <Field label="المبلغ"><input type="number" min="1" value={m.amountCol} onChange={set('amountCol')} /></Field>
      <Field label="سحب (مدين)"><input type="number" min="1" value={m.debitCol} onChange={set('debitCol')} /></Field>
      <Field label="إيداع (دائن)"><input type="number" min="1" value={m.creditCol} onChange={set('creditCol')} /></Field>
      <Field label="صيغة التاريخ"><input dir="ltr" placeholder="dd/MM/yyyy" value={m.dateFormat} onChange={set('dateFormat')} /></Field>
    </div>
    <div className="acct-form-row">
      <Field label="الرصيد الافتتاحي في الكشف"><input type="number" step="0.01" value={m.opening} onChange={set('opening')} /></Field>
      <Field label="الرصيد الختامي في الكشف"><input type="number" step="0.01" value={m.closing} onChange={set('closing')} /></Field>
    </div>
    <Button onClick={preview} disabled={!file}>معاينة</Button>
    {prev && <>
      <StatStrip min={120}><StatTile label="حركات" value={prev.totals.count} /><StatTile label="إيداعات" value={<Amt v={prev.totals.deposits} zero="0" />} />
        <StatTile label="سحوبات" value={<Amt v={prev.totals.withdrawals} zero="0" />} /><StatTile label="مستوردة سابقًا" value={prev.totals.duplicates} tone={prev.totals.duplicates ? 'warn' : ''} /></StatStrip>
      {(prev.errors as R[]).length > 0 && <Alert tone="crit">{(prev.errors as R[]).slice(0, 10).map((x, i) => <div key={i}>صف {x.row ?? x.line}: {x.error}</div>)}</Alert>}
      <DataTable rows={(prev.lines as R[]).slice(0, 200)} rowKey={l => String(l.row)} columns={[
        { key: 'd', header: 'التاريخ', render: l => <span className="num">{l.date}</span> }, { key: 'b', header: 'البيان', sm: 'lead', render: l => l.description },
        { key: 'r', header: 'المرجع', render: l => l.ref }, { key: 'a', header: 'المبلغ', num: true, render: l => <Amt v={l.amount} /> },
        { key: 'x', header: '', render: l => l.duplicate && <Badge tone="warn">مستوردة</Badge> }]} />
    </>}
  </Drawer>
}

function MatchModal({ line, book, onClose, run }: { line: R; book: R[]; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [sel, setSel] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const total = book.filter(b => sel.includes(b.id)).reduce((s, b) => s + b.amount, 0)
  const diff = Math.round((line.amount - total) * 100) / 100
  const near = [...book].sort((a, b) => Math.abs(a.amount - line.amount) - Math.abs(b.amount - line.amount))
  return <Modal open onClose={onClose} width={640} title={`مطابقة ${line.description} (${money(line.amount)})`} actions={<><Button onClick={onClose}>إلغاء</Button>
    <Button variant="primary" disabled={!sel.length} onClick={() => { run.run(() => postJson(`/api/accounting/reconciliation/lines/${line.id}/match`, { journalLineIds: sel, diffReason: reason || null }), 'طوبقت الحركة.'); onClose() }}>مطابقة</Button></>}>
    <div className="acct-match-list">
      {near.map(b => <label key={b.id} className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={sel.includes(b.id)} onChange={e => setSel(e.target.checked ? [...sel, b.id] : sel.filter(x => x !== b.id))} />
        <span className="num">{b.date}</span> <span className="num">{b.entryNo}</span> <span>{b.memo}</span> <b className="num">{money(b.amount)}</b>
      </label>)}
      {!near.length && <p className="sub">لا قيود غير مطابقة على هذا الحساب — سجّل قيدًا للحركة.</p>}
    </div>
    <p>المحدد <b className="num">{money(total)}</b> · الفرق <b className="num" data-diff={diff}>{money(diff)}</b></p>
    {diff !== 0 && sel.length > 0 && <Field label="سبب الفرق" required><input value={reason} onChange={e => setReason(e.target.value)} placeholder="عمولة بنكية، فرق تقريب…" /></Field>}
  </Modal>
}

function BookModal({ line, onClose, run }: { line: R; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [acc, setAcc] = useState('')
  const [memo, setMemo] = useState(line.description ?? '')
  const [tax, setTax] = useState('')
  return <Modal open onClose={onClose} title={`تسجيل قيد لحركة البنك ${money(line.amount)}`} actions={<><Button onClick={onClose}>إلغاء</Button>
    <Button variant="primary" disabled={!acc} onClick={() => { run.run(() => postJson(`/api/accounting/reconciliation/lines/${line.id}/book`, { accountId: acc, memo, taxCode: tax || null }), 'رُحّل القيد وطوبقت الحركة.'); onClose() }}>ترحيل</Button></>}>
    <p className="sub">لحركات البنك غير المسجلة في الدفاتر (عمولات، فوائد، خصومات مباشرة): يُرحّل قيد على الحساب المقابل ويُطابق.</p>
    <Field label="الحساب المقابل" required><AccountSelect value={acc} onChange={setAcc} filter={a => a.control !== 'bank'} /></Field>
    <Field label="البيان" required><input value={memo} onChange={e => setMemo(e.target.value)} minLength={3} /></Field>
    <Field label="الضريبة"><select aria-label="الضريبة" value={tax} onChange={e => setTax(e.target.value)}><option value="">بدون</option><option value="S">قياسية 15%</option></select></Field>
  </Modal>
}

function LockModal({ open, bankId, onClose, run }: { open: boolean; bankId: string; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [to, setTo] = useState(today())
  return <Modal open={open} onClose={onClose} title="قفل المطابقة حتى تاريخ" actions={<><Button onClick={onClose}>إلغاء</Button>
    <Button variant="primary" onClick={() => { run.run(() => postJson(`/api/accounting/reconciliation/${bankId}/lock`, { to }), 'قُفلت المطابقة.'); onClose() }}>قفل</Button></>}>
    <p className="sub">تُقفل الحركات المطابقة حتى التاريخ ولا تُلغى مطابقتها بعده. يجب ألا تبقى حركات معلقة قبله.</p>
    <Field label="حتى"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
  </Modal>
}

/* ---------------- VAT ---------------- */

const quarterStart = () => { const d = new Date(today()); const m = Math.floor(d.getMonth() / 3) * 3; return `${d.getFullYear()}-${String(m + 1).padStart(2, '0')}-01` }

export function AcctVat() {
  const st = useAcct()
  const run = useRun()
  const [tab, setTab] = useState('report')
  const [range, setRange] = useState({ from: quarterStart(), to: today() })
  const [corr, setCorr] = useState('')
  const [cf, setCf] = useState('')
  const [drill, setDrill] = useState<number | null>(null)
  const [file, setFile] = useState<R | null>(null)
  const base = `/api/accounting/vat/report?from=${range.from}&to=${range.to}&corrections=${Number(corr || 0)}&carriedForward=${Number(cf || 0)}`
  const q = useQuery({ queryKey: ['acct', 'vat', base], enabled: !!st.data?.initialized, queryFn: () => api<R>(base) })
  const returns = useQuery({ queryKey: ['acct', 'vat-returns'], enabled: !!st.data?.initialized && tab === 'returns', queryFn: () => api<R[]>('/api/accounting/vat/returns') })
  if (st.data && !st.data.initialized) return <><PageHeader title="ضريبة القيمة المضافة" icon={Receipt} /><NotSetUp /></>
  const d = q.data
  const rc = d?.recon ?? {}
  return <>
    <PageHeader title="ضريبة القيمة المضافة" icon={Receipt} subtitle="الإقرار بحسب بنود نموذج الهيئة من القيود المرحّلة، مطابقًا مع حسابات الضريبة في الأستاذ، مع ملف عمل Excel ومرجع التقديم." />
    <div className="adm-pagetabs"><Tabs label="الضريبة" value={tab} onChange={setTab} items={[{ key: 'report', label: 'تقرير الفترة' }, { key: 'returns', label: 'الإقرارات' }]} /></div>
    {run.banner}
    {tab === 'report' && <>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
        <Period from={range.from} to={range.to} onChange={setRange} />
        <label className="sub">تصحيحات الفترات السابقة <input type="number" step="0.01" style={{ width: 110 }} value={corr} onChange={e => setCorr(e.target.value)} /></label>
        <label className="sub">رصيد مرحّل <input type="number" step="0.01" style={{ width: 110 }} value={cf} onChange={e => setCf(e.target.value)} /></label>
        <FileButton href={`${base}&format=xlsx`} file={`إقرار الضريبة ${range.from}.xlsx`} label="ملف عمل الإقرار (Excel)" />
        {st.can.edit && <Button size="sm" onClick={() => run.run(() => postJson('/api/accounting/vat/returns', { from: range.from, to: range.to, corrections: Number(corr || 0), carriedForward: Number(cf || 0), notes: null }), 'حُفظ الإقرار مسودة.')}>حفظ الإقرار</Button>}
      </div>
      {d?.saved && <Alert tone="info">إقرار الفترة محفوظ: <StateBadge status={d.saved.status} label={d.saved.statusLabel} /> {d.saved.filingRef && <>· مرجع التقديم <b>{d.saved.filingRef}</b></>}</Alert>}
      <Card flush title="بنود الإقرار" sub="اضغط على أي مبلغ لفتح الفواتير والقيود وراءه.">
        <DataTable rows={d?.boxes as R[] | undefined} rowKey={b => String(b.no)} loading={q.isLoading} rowAttrs={b => ({ 'data-box': b.no })} columns={[
          { key: 'n', header: 'البند', render: b => <span className="num">{b.no}</span> },
          { key: 'l', header: 'الوصف', sm: 'lead', render: b => b.label },
          { key: 'a', header: 'المبلغ', num: true, render: b => b.amount ? <button className="linkbtn" data-box-amount={b.amount} onClick={() => setDrill(b.no)}><Amt v={b.amount} /></button> : <Amt v={b.amount} /> },
          { key: 'j', header: 'التعديل', num: true, render: b => <Amt v={b.adjustment} /> },
          { key: 'v', header: 'الضريبة', num: true, render: b => <span data-vat={b.vat}>{b.vat && b.no !== 16 ? <button className="linkbtn" data-box-vat={b.vat} onClick={() => setDrill(b.no)}><Amt v={b.vat} /></button> : <Amt v={b.vat} strong={b.no === 16} />}</span> },
        ]} />
      </Card>
      {d && <Card title="المطابقة مع دفتر الأستاذ" data-vat-recon>
        <StatStrip min={150}>
          <StatTile label="ضريبة المخرجات (الأستاذ)" value={<Amt v={rc.ledgerOutput} zero="0.00" />} /><StatTile label="ضريبة المخرجات (التقرير)" value={<Amt v={rc.reportOutput} zero="0.00" />} />
          <StatTile label="فرق المخرجات" value={<Amt v={rc.differenceOutput} zero="0.00" />} tone={rc.differenceOutput ? 'crit' : 'ok'} />
          <StatTile label="ضريبة المدخلات (الأستاذ)" value={<Amt v={rc.ledgerInput} zero="0.00" />} /><StatTile label="ضريبة المدخلات (التقرير)" value={<Amt v={rc.reportInput} zero="0.00" />} />
          <StatTile label="فرق المدخلات" value={<Amt v={rc.differenceInput} zero="0.00" />} tone={rc.differenceInput ? 'crit' : 'ok'} />
          <StatTile label="صافي الضريبة" value={<Amt v={d.net} strong zero="0.00" />} data-net={d.net} />
        </StatStrip>
        {rc.untagged > 0 && <Alert tone="warn">{rc.untagged} سطر على حسابات الضريبة بلا رمز ضريبي — راجعها في دفتر الأستاذ.</Alert>}
      </Card>}
    </>}
    {tab === 'returns' && <Card flush title="الإقرارات المحفوظة">
      <DataTable rows={returns.data} rowKey={r => r.id} loading={returns.isLoading} empty="لا إقرارات محفوظة." columns={[
        { key: 'p', header: 'الفترة', sm: 'lead', render: r => <span className="num">{r.from} → {r.to}</span> },
        { key: 'n', header: 'صافي الضريبة', num: true, render: r => <Amt v={r.netVat} strong /> },
        { key: 's', header: 'الحالة', render: r => <StateBadge status={r.status} label={r.statusLabel} /> },
        { key: 'f', header: 'مرجع التقديم', render: r => r.filingRef ? <span className="num">{r.filingRef} · {r.filedOn}</span> : '—' },
        { key: 'x', header: '', render: r => <span className="row" style={{ gap: 4 }}>
          {r.status === 'Draft' && st.can.approve && <Button size="sm" variant="primary" onClick={() => run.run(() => postJson(`/api/accounting/vat/returns/${r.id}/approve`), 'اعتُمد الإقرار وحُفظت نسخته.')}>اعتماد</Button>}
          {r.status === 'Approved' && st.can.approve && <Button size="sm" onClick={() => setFile(r)}>تسجيل التقديم</Button>}
          <Button size="sm" variant="quiet" onClick={() => { setRange({ from: r.from, to: r.to }); setTab('report') }}>عرض</Button>
        </span> },
      ]} />
    </Card>}
    {drill != null && <VatDrill from={range.from} to={range.to} box={drill} onClose={() => setDrill(null)} />}
    {file && <FileReturn r={file} onClose={() => setFile(null)} run={run} />}
  </>
}

function VatDrill({ from, to, box, onClose }: { from: string; to: string; box: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ['acct', 'vat-lines', from, to, box], queryFn: () => api<R[]>(`/api/accounting/vat/lines?from=${from}&to=${to}&box=${box}`) })
  const rows = q.data ?? []
  return <Drawer open onClose={onClose} title={`البند ${box} — المستندات والقيود`} width={820}>
    <p className="sub">المبلغ الخاضع <b className="num" data-drill-base>{money(rows.reduce((s, r) => s + r.base, 0))}</b> · الضريبة <b className="num" data-drill-vat>{money(rows.reduce((s, r) => s + r.vat, 0))}</b></p>
    <DataTable rows={rows} rowKey={r => r.lineId} loading={q.isLoading} empty="لا سطور." columns={[
      { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.date}</span> },
      { key: 'doc', header: 'المستند', sm: 'lead', render: r => <span className="sl-lane"><DocLink link={r.link}>{r.docNo ?? r.sourceLabel}</DocLink><span>{r.sourceLabel} · {r.party ?? ''}</span></span> },
      { key: 'e', header: 'القيد', render: r => <EntryLink id={r.entryId} no={r.entryNo} /> },
      { key: 't', header: 'الرمز', render: r => <span className="num">{r.taxCode}{r.adjustment && <> <Badge tone="info">تعديل</Badge></>}</span> },
      { key: 'b', header: 'الخاضع', num: true, render: r => <Amt v={r.base} /> }, { key: 'v', header: 'الضريبة', num: true, render: r => <Amt v={r.vat} /> },
    ]} />
  </Drawer>
}

function FileReturn({ r, onClose, run }: { r: R; onClose: () => void; run: ReturnType<typeof useRun> }) {
  const [ref, setRef] = useState('')
  const [on, setOn] = useState(today())
  return <Modal open onClose={onClose} title={`تسجيل تقديم الإقرار ${r.from} → ${r.to}`} actions={<><Button onClick={onClose}>إلغاء</Button>
    <Button variant="primary" disabled={!ref.trim()} onClick={() => { run.run(() => postJson(`/api/accounting/vat/returns/${r.id}/file`, { filingRef: ref, filedOn: on }), 'سُجل مرجع التقديم.'); onClose() }}>حفظ</Button></>}>
    <p className="sub">يُقدَّم الإقرار عبر بوابة الهيئة؛ سجّل هنا مرجع التقديم وتاريخه.</p>
    <Field label="مرجع التقديم" required><input value={ref} onChange={e => setRef(e.target.value)} maxLength={60} /></Field>
    <Field label="تاريخ التقديم"><input type="date" value={on} onChange={e => setOn(e.target.value)} /></Field>
  </Modal>
}

