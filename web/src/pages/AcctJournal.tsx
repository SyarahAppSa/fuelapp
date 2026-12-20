// «اليومية العامة» and «دليل الحسابات»: the journal list (by workflow state), one entry with its workflow (submit → review → approve → post,
// return with a reason, reversal of a posted entry), a manual entry form (balanced lines, party / project / truck per line, split of a line across
// cost centres by percent, foreign currency at a rate), and the chart of accounts as a tree with balances.
import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, ListChecks, Plus, Trash2, Undo2, Split } from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Button, Card, Collapsible, DataTable, Drawer, Field, Modal, PageHeader, StatusTabs, Toolbar, SearchInput, useDebounced } from '../ds'
import { AccountSelect, Amt, DocLink, NotSetUp, Period, StateBadge, postJson, putJson, today, useAccounts, useAcct, useProjects, useRun, type Account, type R } from '../acct'
import { useVehicles } from '../ui'

const STATES: [string, string][] = [['', 'الكل'], ['Draft', 'مسودة'], ['Submitted', 'مرفوع للمراجعة'], ['Reviewed', 'مُراجع'], ['Approved', 'معتمد'], ['Posted', 'مرحّل']]

export default function AcctJournal() {
  const st = useAcct()
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const [range, setRange] = useState({ from: params.get('from') ?? '', to: params.get('to') ?? '' })
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 350)
  const qs = new URLSearchParams()
  if (status) qs.set('status', status)
  if (range.from) qs.set('from', range.from)
  if (range.to) qs.set('to', range.to)
  if (dq) qs.set('q', dq)
  const list = useQuery({ queryKey: ['acct', 'journal', qs.toString()], enabled: !!st.data?.initialized, queryFn: () => api<R>(`/api/accounting/journal?${qs}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="اليومية العامة" icon={BookOpen} /><NotSetUp /></>
  const tabs = list.data?.tabs ?? {}
  return <>
    <PageHeader title="اليومية العامة" icon={BookOpen} subtitle="القيد الآلي يُرحّل من مستنده المعتمد؛ القيد اليدوي يمر بالرفع والمراجعة والاعتماد ثم الترحيل. القيد المرحّل لا يُعدّل: يُصحّح بقيد عكسي مرتبط به."
      actions={st.can.edit && <Button variant="primary" icon={Plus} to="/accounting/journal/new">قيد يدوي</Button>} />
    <Card flush>
      <StatusTabs label="حالة القيد" value={status} onChange={k => setParams(k ? { status: k } : {}, { replace: true })}
        items={STATES.map(([k, l]) => ({ key: k, label: l, count: k ? tabs[k] ?? 0 : Object.values(tabs as Record<string, number>).reduce((a, b) => a + b, 0) }))} />
      <Toolbar><SearchInput placeholder="رقم القيد أو البيان أو المستند" value={q} onChange={e => setQ(e.target.value)} /><Period from={range.from} to={range.to} onChange={setRange} /></Toolbar>
      <DataTable rows={list.data?.rows as R[] | undefined} rowKey={e => e.id} loading={list.isLoading} empty="لا قيود." rowAttrs={e => ({ 'data-entry': e.no, 'data-status': e.status })} columns={[
        { key: 'n', header: 'القيد', sm: 'lead', render: e => <span className="sl-lane"><Link className="num" to={`/accounting/journal/${e.id}`}><b>{e.no}</b></Link><span className="num">{e.date}</span></span> },
        { key: 'm', header: 'البيان', render: e => <span className="sl-lane"><span>{e.memo}</span><span>{e.kindLabel}{e.sourceNo ? ` · ${e.sourceLabel} ${e.sourceNo}` : ''}</span></span> },
        { key: 'a', header: 'المبلغ', num: true, render: e => <Amt v={e.totalDebit} /> },
        { key: 's', header: 'الحالة', render: e => <StateBadge status={e.status} label={e.statusLabel} /> },
        { key: 'b', header: 'الكاتب', sm: 'hide', render: e => e.createdBy ?? 'النظام' },
      ]} />
    </Card>
  </>
}

export function JournalView() {
  const { id } = useParams()
  const st = useAcct()
  const run = useRun()
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['acct', 'entry', id], queryFn: () => api<R>(`/api/accounting/journal/${id}`) })
  const [ret, setRet] = useState(false)
  const [rev, setRev] = useState(false)
  const [reason, setReason] = useState('')
  const [revDate, setRevDate] = useState('')
  const e = q.data?.entry, lines: R[] = q.data?.lines ?? []
  const move = (action: string, ok: string, note?: string) => run.run(() => postJson(`/api/accounting/journal/${id}/${action}`, { note }), ok)
  const manual = e && e.kind !== 'System'
  return <>
    <PageHeader title={e ? `القيد ${e.no}` : 'القيد'} icon={BookOpen} crumbs={[{ label: 'اليومية العامة', to: '/accounting/journal' }]}
      chips={e && <><StateBadge status={e.status} label={e.statusLabel} /><Badge>{e.kindLabel}</Badge></>}
      subtitle={e ? `${e.date} · ${e.memo}` : undefined}
      actions={e && <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {manual && e.status === 'Draft' && st.can.edit && <><Button icon={undefined} to={`/accounting/journal/${id}/edit`}>تعديل</Button><Button variant="primary" loading={run.busy} onClick={() => move('submit', 'رُفع القيد للمراجعة.')}>رفع للمراجعة</Button></>}
        {manual && e.status === 'Submitted' && st.can.review && <Button variant="primary" loading={run.busy} onClick={() => move('review', 'رُوجع القيد.')}>مراجعة</Button>}
        {manual && e.status === 'Reviewed' && st.can.approve && <Button variant="primary" loading={run.busy} onClick={() => move('approve', 'اعتُمد القيد.')}>اعتماد</Button>}
        {manual && e.status === 'Approved' && st.can.post && <Button variant="primary" loading={run.busy} onClick={() => move('post', 'رُحّل القيد.')}>ترحيل</Button>}
        {manual && ['Submitted', 'Reviewed', 'Approved'].includes(e.status) && (st.can.review || st.can.approve) && <Button onClick={() => setRet(true)}>إعادة للكاتب</Button>}
        {e.status === 'Posted' && !e.reversedBy && st.can.post && <Button variant="danger" icon={Undo2} onClick={() => setRev(true)}>قيد عكسي</Button>}
      </span>} />
    {run.banner}
    {q.isError && <div className="err" role="alert">{(q.error as Error).message}</div>}
    {e?.reversedBy && <Alert tone="warn">عُكس هذا القيد بالقيد <Link to={`/accounting/journal/${e.reversedBy.id}`} data-reversed-by>{e.reversedBy.no}</Link>.</Alert>}
    {e?.reversalOf && <Alert tone="info">هذا قيد عكسي للقيد <Link to={`/accounting/journal/${e.reversalOf.id}`}>{e.reversalOf.no}</Link>.</Alert>}
    {e?.link && <Alert tone="info">المستند المصدر: <DocLink link={e.link}><b>{e.sourceLabel} {e.sourceNo}</b></DocLink></Alert>}
    <Card flush title="سطور القيد" sub={e ? `الفترة ${e.period?.name ?? ''}${e.currency && e.currency !== 'SAR' ? ` · العملة ${e.currency} بسعر ${e.rate}` : ''}` : undefined}>
      <DataTable rows={lines} rowKey={l => l.id} loading={q.isLoading} rowAttrs={l => ({ 'data-line': l.code })} columns={[
        { key: 'a', header: 'الحساب', sm: 'lead', render: l => <Link to={`/accounting/reports?tab=ledger&accountId=${l.accountId}`}>{l.code} · {l.account}</Link> },
        { key: 'm', header: 'البيان', render: l => <span className="sl-lane"><span>{l.memo ?? '—'}</span><span>{[l.party, l.tripNo && `رحلة ${l.tripNo}`, l.plate, l.project, l.department && `إدارة ${l.department}`, l.branch && `فرع ${l.branch}`, l.taxCode && `ضريبة ${l.taxCode}`].filter(Boolean).join(' · ')}</span></span> },
        { key: 'doc', header: 'المستند', sm: 'hide', render: l => l.docNo ? <DocLink link={l.docLink}>{l.docNo}</DocLink> : (l.tripId ? <Link to={`/trips/${l.tripId}`}>{l.tripNo}</Link> : '—') },
        { key: 'd', header: 'مدين', num: true, render: l => <Amt v={l.debit} /> },
        { key: 'c', header: 'دائن', num: true, render: l => <Amt v={l.credit} /> },
      ]} footer={e && <tr><td colSpan={3}><b>الإجمالي</b></td><td className="num"><b data-total-debit>{e.totalDebit}</b></td><td className="num"><b>{e.totalCredit}</b></td></tr>} />
    </Card>
    {e && <Card title="الدورة">
      <div className="acct-trail">
        <span>كتبه: <b>{e.createdBy ?? 'النظام'}</b></span>
        {e.submittedBy && <span>رفعه: <b>{e.submittedBy}</b></span>}
        {e.reviewedBy && <span>راجعه: <b>{e.reviewedBy}</b></span>}
        {e.approvedBy && <span>اعتمده: <b>{e.approvedBy}</b></span>}
        {e.postedBy && <span>رحّله: <b>{e.postedBy}</b></span>}
      </div>
    </Card>}
    <Collapsible title="سجل القيد" count={q.data?.audit?.length}>
      <DataTable rows={q.data?.audit as R[] | undefined} rowKey={(x) => `${x.at}${x.action}`} columns={[
        { key: 't', header: 'الوقت', render: x => <span className="num">{new Date(x.at).toLocaleString('en-GB', { timeZone: 'Asia/Riyadh' })}</span> },
        { key: 'a', header: 'الإجراء', render: x => x.action }, { key: 'd', header: 'التفاصيل', render: x => x.detail }, { key: 'b', header: 'بواسطة', render: x => x.by ?? '—' }]} />
    </Collapsible>
    <Modal open={ret} onClose={() => setRet(false)} title="إعادة القيد للكاتب" actions={<><Button onClick={() => setRet(false)}>إلغاء</Button><Button variant="primary" onClick={() => { move('return', 'أُعيد القيد.', reason); setRet(false); setReason('') }}>إعادة</Button></>}>
      <Field label="السبب" required><textarea value={reason} onChange={x => setReason(x.target.value)} rows={3} /></Field>
    </Modal>
    <Modal open={rev} onClose={() => setRev(false)} title={`قيد عكسي للقيد ${e?.no ?? ''}`} actions={<><Button onClick={() => setRev(false)}>إلغاء</Button>
      <Button variant="danger" loading={run.busy} onClick={() => run.run(async () => { const r = await postJson<R>(`/api/accounting/journal/${id}/reverse`, { reason, date: revDate || null }); setRev(false); nav(`/accounting/journal/${r.id}`) }, 'رُحّل القيد العكسي.')}>ترحيل القيد العكسي</Button></>}>
      <p className="sub">يبقى القيد الأصلي محفوظًا، ويُرحّل قيد بنفس السطور معكوسة ومرتبط به.</p>
      <Field label="سبب العكس" required><textarea value={reason} onChange={x => setReason(x.target.value)} rows={3} /></Field>
      <Field label="تاريخ القيد العكسي" hint="فارغ: تاريخ القيد الأصلي إن كانت فترته مفتوحة، وإلا اليوم."><input type="date" value={revDate} onChange={x => setRevDate(x.target.value)} /></Field>
    </Modal>
  </>
}

interface Line { accountId: string; debit: string; credit: string; memo: string; contractId: string; vehicleId: string; partyName: string; split: { contractId: string; vehicleId: string; pct: string }[] }
const blank = (): Line => ({ accountId: '', debit: '', credit: '', memo: '', contractId: '', vehicleId: '', partyName: '', split: [] })

export function JournalForm() {
  const { id } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const st = useAcct()
  const projects = useProjects()
  const vehicles = useVehicles()
  const accounts = useAccounts()
  const existing = useQuery({ queryKey: ['acct', 'entry', id], enabled: !!id, queryFn: () => api<R>(`/api/accounting/journal/${id}`) })
  const [date, setDate] = useState(today())
  const [memo, setMemo] = useState('')
  const [currency, setCurrency] = useState('SAR')
  const [rate, setRate] = useState('')
  const [lines, setLines] = useState<Line[]>([blank(), blank()])
  const [loaded, setLoaded] = useState(false)
  const [splitAt, setSplitAt] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (id && existing.data && !loaded) {
    const e = existing.data.entry
    setDate(e.date); setMemo(e.memo); setCurrency(e.currency ?? 'SAR'); setRate(e.rate && e.currency !== 'SAR' ? String(e.rate) : '')
    setLines((existing.data.lines as R[]).map(l => ({ accountId: l.accountId, debit: l.debit ? String(l.currency ? Math.max(l.fcAmount, 0) : l.debit) : '', credit: l.credit ? String(l.currency ? Math.max(-l.fcAmount, 0) : l.credit) : '', memo: l.memo ?? '',
      contractId: l.contractId ?? '', vehicleId: l.vehicleId ?? '', partyName: l.partyName ?? '', split: [] })))
    setLoaded(true)
  }
  const byId = useMemo(() => new Map((accounts.data ?? []).map(a => [a.id, a] as [string, Account])), [accounts.data])
  const tD = lines.reduce((s, l) => s + (+l.debit || 0), 0), tC = lines.reduce((s, l) => s + (+l.credit || 0), 0)
  const set = (i: number, p: Partial<Line>) => setLines(lines.map((l, k) => k === i ? { ...l, ...p } : l))
  async function save(ev: FormEvent) {
    ev.preventDefault(); setErr(''); setBusy(true)
    const body = {
      date, memo, currency: currency === 'SAR' ? null : currency, rate: rate ? +rate : null,
      lines: lines.filter(l => l.accountId).map(l => ({
        accountId: l.accountId, debit: +l.debit || 0, credit: +l.credit || 0, memo: l.memo || null, contractId: l.contractId || null, vehicleId: l.vehicleId || null,
        partyName: byId.get(l.accountId)?.control ? (l.partyName || null) : null,
        split: l.split.length ? l.split.map(s => ({ contractId: s.contractId || null, vehicleId: s.vehicleId || null, pct: +s.pct })) : null,
      })),
    }
    try {
      const r = id ? await putJson<R>(`/api/accounting/journal/${id}`, body) : await postJson<R>('/api/accounting/journal', body)
      qc.invalidateQueries({ queryKey: ['acct'] })
      nav(`/accounting/journal/${r.id ?? id}`)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  if (st.data && !st.data.initialized) return <><PageHeader title="قيد يدوي" icon={BookOpen} /><NotSetUp /></>
  const sl = splitAt != null ? lines[splitAt] : null
  return <>
    <PageHeader title={id ? 'تعديل قيد' : 'قيد يدوي جديد'} icon={BookOpen} crumbs={[{ label: 'اليومية العامة', to: '/accounting/journal' }]}
      subtitle="يُحفظ مسودة ثم يُرفع للمراجعة. القيد متوازن: مجموع المدين = مجموع الدائن." />
    {err && <div className="err" role="alert">{err}</div>}
    <form onSubmit={save} data-journal-form>
      <Card title="رأس القيد">
        <div className="acct-form-row">
          <Field label="التاريخ" required><input type="date" name="date" value={date} onChange={e => setDate(e.target.value)} required /></Field>
          <Field label="البيان" required><input name="memo" value={memo} onChange={e => setMemo(e.target.value)} required minLength={3} /></Field>
          <Field label="العملة"><input name="currency" value={currency} maxLength={3} onChange={e => setCurrency(e.target.value.toUpperCase())} /></Field>
          {currency !== 'SAR' && <Field label="سعر الصرف" hint="فارغ: آخر سعر في «العملات»"><input name="rate" type="number" step="0.000001" value={rate} onChange={e => setRate(e.target.value)} /></Field>}
        </div>
      </Card>
      <Card flush title="السطور" actions={<Button size="sm" icon={Plus} onClick={() => setLines([...lines, blank()])}>سطر</Button>}>
        <div className="acct-lines">
          {lines.map((l, i) => {
            const acc = byId.get(l.accountId)
            return <div className="acct-line" key={i} data-line={i}>
              <AccountSelect value={l.accountId} onChange={v => set(i, { accountId: v })} label={`حساب السطر ${i + 1}`} />
              <input type="number" step="0.01" min="0" aria-label={`مدين ${i + 1}`} placeholder="مدين" value={l.debit} onChange={e => set(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />
              <input type="number" step="0.01" min="0" aria-label={`دائن ${i + 1}`} placeholder="دائن" value={l.credit} onChange={e => set(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />
              <input aria-label={`بيان ${i + 1}`} placeholder="بيان السطر" value={l.memo} onChange={e => set(i, { memo: e.target.value })} />
              {acc?.control && <input aria-label={`الطرف ${i + 1}`} placeholder={`الطرف (${acc.controlLabel})`} value={l.partyName} onChange={e => set(i, { partyName: e.target.value })} required />}
              <select aria-label={`المشروع ${i + 1}`} value={l.contractId} onChange={e => set(i, { contractId: e.target.value })}>
                <option value="">— المشروع —</option>{(projects.data ?? []).map(c => <option key={c.id} value={c.id}>{c.no} · {c.title}</option>)}
              </select>
              <select aria-label={`الشاحنة ${i + 1}`} value={l.vehicleId} onChange={e => set(i, { vehicleId: e.target.value })}>
                <option value="">— الشاحنة —</option>{(vehicles.data ?? []).map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}
              </select>
              <span className="row" style={{ gap: 4 }}>
                <Button size="sm" variant="quiet" icon={Split} onClick={() => setSplitAt(i)} title="توزيع على مراكز تكلفة">{l.split.length ? `${l.split.length} أجزاء` : 'توزيع'}</Button>
                {lines.length > 2 && <Button size="sm" variant="quiet" icon={Trash2} iconOnly aria-label="حذف السطر" onClick={() => setLines(lines.filter((_, k) => k !== i))} />}
              </span>
            </div>
          })}
        </div>
        <div className={`acct-totals${Math.abs(tD - tC) > 0.001 ? ' off' : ''}`} data-balanced={Math.abs(tD - tC) < 0.001}>
          <span>مدين <b className="num">{tD.toFixed(2)}</b></span><span>دائن <b className="num">{tC.toFixed(2)}</b></span>
          <span>{Math.abs(tD - tC) < 0.001 ? 'متوازن' : `الفرق ${(tD - tC).toFixed(2)}`}</span>
        </div>
      </Card>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <Button type="submit" variant="primary" loading={busy}>حفظ المسودة</Button>
        <Button to="/accounting/journal">إلغاء</Button>
      </div>
    </form>
    <Drawer open={sl != null} onClose={() => setSplitAt(null)} title="توزيع السطر على مراكز التكلفة"
      footer={<Button onClick={() => setSplitAt(null)}>تم</Button>}>
      {sl && <>
        <p className="sub">يُقسم مبلغ السطر بالنسب (مجموعها 100٪) على مشاريع أو شاحنات؛ يُنشأ سطر لكل جزء.</p>
        {sl.split.map((s, k) => <div className="row" key={k} style={{ gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
          <select aria-label="مشروع الجزء" value={s.contractId} onChange={e => set(splitAt!, { split: sl.split.map((x, j) => j === k ? { ...x, contractId: e.target.value } : x) })}>
            <option value="">— المشروع —</option>{(projects.data ?? []).map(c => <option key={c.id} value={c.id}>{c.no}</option>)}
          </select>
          <select aria-label="شاحنة الجزء" value={s.vehicleId} onChange={e => set(splitAt!, { split: sl.split.map((x, j) => j === k ? { ...x, vehicleId: e.target.value } : x) })}>
            <option value="">— الشاحنة —</option>{(vehicles.data ?? []).map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}
          </select>
          <input type="number" aria-label="النسبة" placeholder="٪" value={s.pct} style={{ width: 80 }} onChange={e => set(splitAt!, { split: sl.split.map((x, j) => j === k ? { ...x, pct: e.target.value } : x) })} />
          <Button size="sm" variant="quiet" icon={Trash2} iconOnly aria-label="حذف" onClick={() => set(splitAt!, { split: sl.split.filter((_, j) => j !== k) })} />
        </div>)}
        <Button size="sm" icon={Plus} onClick={() => set(splitAt!, { split: [...sl.split, { contractId: '', vehicleId: '', pct: '' }] })}>جزء</Button>
        <p>المجموع: <b className="num">{sl.split.reduce((s, x) => s + (+x.pct || 0), 0)}٪</b></p>
      </>}
    </Drawer>
  </>
}

// ── دليل الحسابات ───────────────────────────────────────────────────────────────────────────────────────────────
const TYPES: [Account['type'], string][] = [['Asset', 'أصول'], ['Liability', 'خصوم'], ['Equity', 'حقوق ملكية'], ['Revenue', 'إيرادات'], ['Expense', 'مصروفات']]
export function AcctAccounts() {
  const st = useAcct()
  const accounts = useAccounts(!!st.data?.initialized)
  const run = useRun()
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<Partial<Account> | null>(null)
  if (st.data && !st.data.initialized) return <><PageHeader title="دليل الحسابات" icon={ListChecks} /><NotSetUp /></>
  const rows = (accounts.data ?? []).filter(a => !q || a.code.startsWith(q) || a.name.includes(q))
  const save = () => {
    if (!edit) return
    const body = { code: edit.code, name: edit.name, type: edit.type, parentId: edit.parentId || null, isPostable: edit.isPostable ?? true, control: edit.control || null, isActive: edit.isActive ?? true, description: edit.description || null }
    run.run(async () => { if (edit.id) await putJson(`/api/accounting/accounts/${edit.id}`, body); else await postJson('/api/accounting/accounts', body); setEdit(null) }, 'حُفظ الحساب.')
  }
  return <>
    <PageHeader title="دليل الحسابات" icon={ListChecks} subtitle="الحسابات الرئيسية تجمع أرصدة فروعها؛ الترحيل على الحسابات الفرعية فقط. حسابات المراقبة (العملاء، الناقلون، الموردون، السائقون، الضريبة) تتطلب الطرف في كل سطر."
      actions={st.can.edit && <Button variant="primary" icon={Plus} onClick={() => setEdit({ type: 'Expense', isPostable: true, isActive: true })}>حساب</Button>} />
    {run.banner}
    <Card flush>
      <Toolbar><SearchInput placeholder="الرمز أو الاسم" value={q} onChange={e => setQ(e.target.value)} /></Toolbar>
      <DataTable rows={rows} rowKey={a => a.id} loading={accounts.isLoading} rowClass={a => a.isPostable ? undefined : 'acct-head'} rowAttrs={a => ({ 'data-account': a.code })} columns={[
        { key: 'c', header: 'الرمز', sm: 'lead', render: a => <b className="num" style={{ paddingInlineStart: (a.level - 1) * 14 }}>{a.code}</b> },
        { key: 'n', header: 'الحساب', render: a => <span className="sl-lane"><span>{a.isPostable ? <Link to={`/accounting/reports?tab=ledger&accountId=${a.id}`}>{a.name}</Link> : <b>{a.name}</b>}</span><span>{a.typeLabel}{a.controlLabel ? ` · مراقبة: ${a.controlLabel}` : ''}{a.isActive ? '' : ' · موقوف'}</span></span> },
        { key: 'b', header: 'الرصيد', num: true, render: a => <Amt v={a.balance} strong={!a.isPostable} /> },
        { key: 'e', header: '', render: a => st.can.edit ? <Button size="sm" variant="quiet" onClick={() => setEdit(a)}>تعديل</Button> : null },
      ]} />
    </Card>
    <Drawer open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `تعديل ${edit.code}` : 'حساب جديد'} footer={<Button variant="primary" loading={run.busy} onClick={save}>حفظ</Button>}>
      {edit && <div className="acct-form-col">
        <Field label="الرمز" required><input value={edit.code ?? ''} onChange={e => setEdit({ ...edit, code: e.target.value })} disabled={edit.used} /></Field>
        <Field label="الاسم" required><input value={edit.name ?? ''} onChange={e => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="النوع"><select value={edit.type} onChange={e => setEdit({ ...edit, type: e.target.value as Account['type'] })} disabled={edit.used}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="الحساب الرئيسي"><AccountSelect postable={false} filter={a => !a.isPostable} value={edit.parentId ?? ''} onChange={v => setEdit({ ...edit, parentId: v })} label="الحساب الرئيسي" /></Field>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={edit.isPostable ?? true} onChange={e => setEdit({ ...edit, isPostable: e.target.checked })} /> حساب فرعي (يُرحّل عليه)</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={edit.isActive ?? true} onChange={e => setEdit({ ...edit, isActive: e.target.checked })} /> نشط</label>
        <Field label="الوصف"><textarea value={edit.description ?? ''} onChange={e => setEdit({ ...edit, description: e.target.value })} rows={2} /></Field>
      </div>}
    </Drawer>
  </>
}

