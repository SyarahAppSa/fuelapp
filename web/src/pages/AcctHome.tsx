// «المحاسبة والمالية» — the finance home (set-up, what waits for whom, every finance page), and the books' settings pages:
// fiscal years and periods, posting rules («ربط الحسابات»), back-posting of documents and finance approval of operating costs, opening balances.
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen, CalendarRange, CheckCheck, FileSpreadsheet, Landmark, Link2, ListChecks, Scale, Settings2, Upload, Wallet, Receipt, Banknote, FileText,
  Building2, ChartPie, Coins, ShieldCheck, Send, BookOpenCheck, Users, HandCoins, CreditCard, PiggyBank, Ship, Boxes,
} from 'lucide-react'
import { api } from '../api'
import { Alert, Badge, Button, Card, DataTable, EmptyState, Field, Modal, PageHeader, StatStrip, StatTile, Tabs } from '../ds'
import { Amt, EntryLink, FileButton, NotSetUp, Period, StateBadge, monthStart, postJson, putJson, today, uploadFile, useAcct, useRun, type R } from '../acct'

const LINKS: { to: string; label: string; sub: string; icon: typeof BookOpen }[] = [
  { to: '/accounting/journal', label: 'اليومية العامة', sub: 'القيود اليدوية والآلية، المراجعة والاعتماد والترحيل والعكس', icon: BookOpen },
  { to: '/accounting/accounts', label: 'دليل الحسابات', sub: 'الشجرة والأرصدة وحسابات المراقبة', icon: ListChecks },
  { to: '/accounting/reports', label: 'التقارير المالية', sub: 'ميزان المراجعة، الأستاذ، القوائم المالية، الربحية', icon: Scale },
  { to: '/accounting/parties', label: 'كشوف الحسابات', sub: 'العملاء والناقلون والموردون والسائقون وأعمار الذمم', icon: Users },
  { to: '/accounting/notes', label: 'الإشعارات والمرتجعات', sub: 'إشعارات دائنة ومدينة ومرتجع المبيعات', icon: FileText },
  { to: '/accounting/vouchers', label: 'سندات القبض والصرف', sub: 'تحصيل جزئي وكامل، سداد، تحويل بين الحسابات', icon: Receipt },
  { to: '/accounting/banks', label: 'البنوك والمطابقة', sub: 'استيراد كشف البنك والمطابقة والفروقات', icon: Landmark },
  { to: '/accounting/cheques', label: 'الشيكات', sub: 'الواردة والصادرة والمؤجلة والمرتجعة', icon: Banknote },
  { to: '/accounting/cash-custody', label: 'العهد النقدية', sub: 'صرف العهدة وتسويتها بالمصروفات', icon: HandCoins },
  { to: '/accounting/facilities', label: 'التسهيلات البنكية', sub: 'السحب على المكشوف والقروض والضمانات', icon: CreditCard },
  { to: '/accounting/vat', label: 'ضريبة القيمة المضافة', sub: 'الإقرار ببنوده، المطابقة مع الأستاذ، ملف Excel', icon: ShieldCheck },
  { to: '/einvoicing', label: 'متابعة الفوترة الإلكترونية', sub: 'الفواتير والإشعارات لدى «فاتورة»: بانتظار الإرسال، المعتمدة، المرفوضة', icon: Send },
  { to: '/accounting/payroll-events', label: 'أحداث الرواتب', sub: 'استحقاق المسيرات وصرفها والسلف ونهاية الخدمة في الدفاتر', icon: Users },
  { to: '/accounting/trade-events', label: 'أحداث التجارة', sub: 'فواتير التخليص والشحن والتخزين والمصروفات نيابة عن العملاء وتكاليف الوكلاء', icon: Ship },
  { to: '/accounting/inventory-events', label: 'أحداث المخزون والمشتريات', sub: 'الاستلام ومطابقة فواتير الموردين والصرف والتسويات وفواتير مركز الخدمة', icon: Boxes },
  { to: '/accounting/credit', label: 'حدود الائتمان', sub: 'حد العميل وتصنيفه ومنطقته', icon: Wallet },
  { to: '/accounting/assets', label: 'الأصول الثابتة', sub: 'الشاحنات والصهاريج والمعدات والإهلاك', icon: Building2 },
  { to: '/accounting/budgets', label: 'الموازنات', sub: 'الفعلي مقابل الموازنة وتنبيهات التجاوز', icon: PiggyBank },
  { to: '/accounting/overhead', label: 'توزيع المصروفات', sub: 'تحميل المصروفات المشتركة على المشاريع', icon: ChartPie },
  { to: '/accounting/currencies', label: 'العملات', sub: 'أسعار الصرف وإعادة التقييم', icon: Coins },
  { to: '/accounting/posting', label: 'ترحيل المستندات', sub: 'المستندات المعتمدة غير المرحّلة واعتماد التكاليف', icon: CheckCheck },
  { to: '/accounting/periods', label: 'السنوات والفترات', sub: 'فتح وإقفال مبدئي ونهائي', icon: CalendarRange },
  { to: '/accounting/mappings', label: 'ربط الحسابات', sub: 'قواعد الترحيل الآلي لكل عملية', icon: Link2 },
  { to: '/accounting/opening', label: 'الأرصدة الافتتاحية', sub: 'استيراد Excel بمعاينة وتحقق', icon: Upload },
]

export default function AcctHome() {
  const st = useAcct()
  const run = useRun()
  const [from, setFrom] = useState(monthStart())
  const s = st.data
  const pending = useQuery({ queryKey: ['acct', 'home-pending'], enabled: !!s?.initialized, queryFn: () => api<R>('/api/accounting/posting/pending') })
  const journal = useQuery({ queryKey: ['acct', 'home-journal'], enabled: !!s?.initialized, queryFn: () => api<R>('/api/accounting/journal') })
  const costs = useQuery({ queryKey: ['acct', 'home-costs'], enabled: !!s?.initialized, queryFn: () => api<R[]>('/api/accounting/posting/costs?pending=true') })
  const hr = useQuery({ queryKey: ['acct', 'home-hr'], enabled: !!s?.initialized, queryFn: () => api<R>('/api/accounting/payroll-events?status=pending-gl') })
  const inv = useQuery({ queryKey: ['acct', 'home-inventory'], enabled: !!s?.initialized, queryFn: () => api<R>('/api/accounting/inventory-events?status=pending-gl') })
  const trade = useQuery({ queryKey: ['acct', 'home-trade'], enabled: !!s?.initialized, queryFn: () => api<R>('/api/accounting/trade-events?status=pending-gl') })
  const tabs = journal.data?.tabs ?? {}
  return <>
    <PageHeader title="المحاسبة والمالية" icon={BookOpenCheck} subtitle="الدفاتر مربوطة بالرحلات والفواتير والتحصيل: كل رقم يفتح القيد والمستند الذي أنشأه." />
    {st.isError && <div className="err" role="alert">{(st.error as Error).message}</div>}
    {run.banner}
    {s && !s.initialized && <Card title="تهيئة المحاسبة" icon={Settings2} data-acct="setup">
      <p>تُنشئ التهيئة دليل الحسابات المعتمد للنقل والوقود، والسنة المالية وفتراتها، وقواعد الترحيل، ورموز الضريبة، والصندوق والبنك وحافظتي الشيكات. المستندات المعتمدة من تاريخ «بداية الترحيل» تُرحّل تلقائيًا، وما قبله يُرحّل من «ترحيل المستندات» بعد مراجعته.</p>
      {s.can.close ? <form className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'end' }} onSubmit={(e: FormEvent) => { e.preventDefault(); run.run(() => postJson('/api/accounting/setup', { postingFrom: from }), 'تمت تهيئة المحاسبة.') }}>
        <Field label="بداية الترحيل"><input type="date" name="postingFrom" value={from} onChange={e => setFrom(e.target.value)} required /></Field>
        <Button type="submit" variant="primary" loading={run.busy}>تهيئة المحاسبة</Button>
      </form> : <Alert tone="warn">التهيئة لمن يملك صلاحية «إقفال الفترات والإعدادات المالية».</Alert>}
    </Card>}
    {s?.initialized && <>
      <StatStrip label="المحاسبة">
        <StatTile label="الحسابات" icon={ListChecks} value={s.counts?.accounts ?? '…'} to="/accounting/accounts" />
        <StatTile label="القيود المرحّلة" icon={BookOpen} value={s.counts?.posted ?? '…'} to="/accounting/journal?status=Posted" />
        <StatTile label="قيود في الدورة" icon={FileText} value={s.counts?.drafts ?? '…'} tone={s.counts?.drafts ? 'warn' : ''} sub="مسودة · مرفوع · مراجع · معتمد" to="/accounting/journal" />
        <StatTile label="مستندات لم تُرحّل" icon={CheckCheck} value={pending.data?.counts?.ready ?? '…'} tone={pending.data?.counts?.ready ? 'warn' : ''} to="/accounting/posting" data-ready={pending.data?.counts?.ready} />
        <StatTile label="تكاليف بانتظار المالية" icon={Wallet} value={costs.data?.length ?? '…'} tone={costs.data?.length ? 'warn' : ''} to="/accounting/posting?tab=costs" />
        <StatTile label="أحداث رواتب بانتظار الدفاتر" icon={Users} value={hr.data?.pending ?? '…'} tone={hr.data?.pending ? 'warn' : ''} to="/accounting/payroll-events" />
        <StatTile label="أحداث تجارة بانتظار الدفاتر" icon={Ship} value={trade.data?.pending ?? '…'} tone={trade.data?.pending ? 'warn' : ''} to="/accounting/trade-events" />
        <StatTile label="أحداث مخزون بانتظار الدفاتر" icon={Boxes} value={inv.data?.pending ?? '…'} tone={inv.data?.pending ? 'warn' : ''} to="/accounting/inventory-events" />
      </StatStrip>
      <Card title="بانتظار إجراء" icon={ListChecks}>
        <div className="acct-queue">
          {s.can.review && <Link to="/accounting/journal?status=Submitted">قيود بانتظار المراجعة <Badge tone={tabs.Submitted ? 'warn' : 'neutral'}>{tabs.Submitted ?? 0}</Badge></Link>}
          {s.can.approve && <Link to="/accounting/journal?status=Reviewed">قيود بانتظار الاعتماد <Badge tone={tabs.Reviewed ? 'warn' : 'neutral'}>{tabs.Reviewed ?? 0}</Badge></Link>}
          {s.can.post && <Link to="/accounting/journal?status=Approved">قيود معتمدة بانتظار الترحيل <Badge tone={tabs.Approved ? 'warn' : 'neutral'}>{tabs.Approved ?? 0}</Badge></Link>}
          <Link to="/accounting/journal?status=Draft">مسودات <Badge>{tabs.Draft ?? 0}</Badge></Link>
          <Link to="/accounting/vouchers?status=Draft">سندات صرف بانتظار الاعتماد والسداد</Link>
        </div>
      </Card>
      <Settings />
    </>}
    {s?.initialized && <div className="acct-grid" data-acct="links">
      {LINKS.map(l => <Link key={l.to} to={l.to} className="acct-tile"><l.icon size={20} aria-hidden /><b>{l.label}</b><span>{l.sub}</span></Link>)}
    </div>}
  </>
}

function Settings() {
  const st = useAcct()
  const run = useRun()
  const s = st.data?.settings
  if (!s) return null
  return <Card title="إعدادات المحاسبة" icon={Settings2} sub={`بداية الترحيل ${s.postingFrom} · تقييم المخزون: المتوسط المرجّح`} data-acct="settings">
    {run.banner}
    <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={s.autoPost} disabled={!st.can.close || run.busy}
        onChange={e => run.run(() => putJson('/api/accounting/settings', { autoPost: e.target.checked, separateDuties: s.separateDuties }), 'حُفظت الإعدادات.')} /> ترحيل آلي للمستندات المعتمدة</label>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={s.separateDuties} disabled={!st.can.close || run.busy}
        onChange={e => run.run(() => putJson('/api/accounting/settings', { autoPost: s.autoPost, separateDuties: e.target.checked }), 'حُفظت الإعدادات.')} /> فصل المهام (لا يراجع أو يعتمد الكاتب قيده)</label>
    </div>
  </Card>
}

// ── السنوات والفترات ────────────────────────────────────────────────────────────────────────────────────────────────
export function AcctPeriods() {
  const st = useAcct()
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'periods'], queryFn: () => api<R[]>('/api/accounting/periods'), enabled: !!st.data?.initialized })
  const [move, setMove] = useState<{ id: string; name: string; status: string } | null>(null)
  const [note, setNote] = useState('')
  const [year, setYear] = useState('')
  if (st.data && !st.data.initialized) return <><PageHeader title="السنوات والفترات المالية" icon={CalendarRange} /><NotSetUp /></>
  return <>
    <PageHeader title="السنوات والفترات المالية" icon={CalendarRange} subtitle="الفترة المفتوحة تقبل الترحيل، والمقفلة مبدئيًا تقبل القيود الآلية وقيود من يملك صلاحية الإقفال فقط، والمقفلة نهائيًا لا تقبل شيئًا." />
    {run.banner}
    {st.can.close && <Card title="فتح سنة مالية" icon={CalendarRange}>
      <form className="row" style={{ gap: 10, alignItems: 'end', flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); run.run(() => postJson('/api/accounting/periods/years', { start: year }), 'فُتحت السنة.') }}>
        <Field label="بداية السنة"><input type="date" value={year} onChange={e => setYear(e.target.value)} required /></Field>
        <Button type="submit" loading={run.busy}>فتح السنة (12 فترة شهرية)</Button>
      </form>
    </Card>}
    {(q.data ?? []).map(y => <Card key={y.id} flush title={y.name} sub={`${y.start} → ${y.end}`} data-year={y.name}
      actions={st.can.close && y.status !== 'Closed' ? <Button size="sm" variant="danger" onClick={() => run.run(() => postJson(`/api/accounting/periods/years/${y.id}/close`), 'أُقفلت السنة ورُحّل قيد الإقفال إلى الأرباح المبقاة.')}>إقفال السنة</Button> : <StateBadge status={y.status} label={y.status === 'Closed' ? 'مقفلة' : 'مفتوحة'} />}>
      <DataTable rows={y.periods as R[]} rowKey={p => p.id} rowAttrs={p => ({ 'data-period': p.name })} columns={[
        { key: 'n', header: 'الفترة', sm: 'lead', render: p => <b className="num">{p.name}</b> },
        { key: 'd', header: 'من / إلى', render: p => <span className="num">{p.start} → {p.end}</span> },
        { key: 's', header: 'الحالة', render: p => <StateBadge status={p.status} label={p.statusLabel} /> },
        { key: 'e', header: 'القيود', num: true, render: p => <span className="num">{p.entries}{p.drafts ? ` (${p.drafts} في الدورة)` : ''}</span> },
        { key: 'c', header: 'آخر تغيير', render: p => p.changeNote ?? '—' },
        { key: 'a', header: '', render: p => st.can.close && y.status !== 'Closed' ? <span className="row" style={{ gap: 4 }}>
          {p.status !== 'Open' && <Button size="sm" variant="quiet" onClick={() => setMove({ id: p.id, name: p.name, status: 'Open' })}>فتح</Button>}
          {p.status === 'Open' && <Button size="sm" variant="quiet" onClick={() => setMove({ id: p.id, name: p.name, status: 'SoftClosed' })}>إقفال مبدئي</Button>}
          {p.status !== 'Closed' && <Button size="sm" variant="quiet" onClick={() => setMove({ id: p.id, name: p.name, status: 'Closed' })}>إقفال نهائي</Button>}
        </span> : null },
      ]} />
    </Card>)}
    <Modal open={!!move} onClose={() => setMove(null)} title={move ? `${move.status === 'Open' ? 'فتح' : move.status === 'Closed' ? 'إقفال نهائي' : 'إقفال مبدئي'} الفترة ${move.name}` : ''}
      actions={<><Button onClick={() => setMove(null)}>إلغاء</Button><Button variant="primary" loading={run.busy} onClick={() => { if (move) run.run(() => postJson(`/api/accounting/periods/${move.id}/status`, { status: move.status, note }), 'تغيّرت حالة الفترة.'); setMove(null); setNote('') }}>تأكيد</Button></>}>
      <Field label="السبب / الملاحظة" hint="إعادة فتح فترة تتطلب سببًا يُحفظ في السجل."><textarea value={note} onChange={e => setNote(e.target.value)} rows={3} /></Field>
    </Modal>
  </>
}

// ── ربط الحسابات (قواعد الترحيل) ───────────────────────────────────────────────────────────────────────────────────
export function AcctMappings() {
  const st = useAcct()
  const run = useRun()
  const q = useQuery({ queryKey: ['acct', 'mappings'], queryFn: () => api<R[]>('/api/accounting/mappings'), enabled: !!st.data?.initialized })
  const accounts = useQuery({ queryKey: ['acct', 'accounts'], queryFn: () => api<R[]>('/api/accounting/accounts'), enabled: !!st.data?.initialized })
  const [edit, setEdit] = useState<Record<string, string>>({})
  if (st.data && !st.data.initialized) return <><PageHeader title="ربط الحسابات" icon={Link2} /><NotSetUp /></>
  const changed = Object.keys(edit).length
  return <>
    <PageHeader title="ربط الحسابات" icon={Link2} subtitle="الحساب الذي يُرحّل عليه محرك الترحيل كل جانب من كل عملية معتمدة (الفاتورة، فاتورة الناقل، رد السائق، التحصيل، السداد، التكاليف، الإشعارات…)."
      actions={st.can.close && changed > 0 && <Button variant="primary" loading={run.busy} onClick={() => run.run(async () => { await putJson('/api/accounting/mappings', { map: edit }); setEdit({}) }, 'حُفظ الربط.')}>حفظ ({changed})</Button>} />
    {run.banner}
    <Card flush title="قواعد الترحيل">
      <DataTable rows={q.data} rowKey={m => m.key} loading={q.isLoading} rowAttrs={m => ({ 'data-map': m.key })} columns={[
        { key: 'l', header: 'العملية / الجانب', sm: 'lead', render: m => <b>{m.label}</b> },
        { key: 'k', header: 'المفتاح', sm: 'hide', render: m => <code>{m.key}</code> },
        { key: 'a', header: 'الحساب', render: m => st.can.close
          ? <select aria-label={m.label} value={edit[m.key] ?? m.accountId ?? ''} onChange={e => setEdit({ ...edit, [m.key]: e.target.value })}>
              {(accounts.data ?? []).filter(a => a.isPostable).map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          : <span>{m.code} · {m.name}</span> },
      ]} />
    </Card>
  </>
}

// ── ترحيل المستندات واعتماد التكاليف ───────────────────────────────────────────────────────────────────────────────
export function AcctPosting() {
  const st = useAcct()
  const run = useRun()
  const params = new URLSearchParams(location.search)
  const [tab, setTab] = useState(params.get('tab') === 'costs' ? 'costs' : 'docs')
  const [range, setRange] = useState({ from: st.data?.settings?.postingFrom ?? monthStart(), to: today() })
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [open, setOpen] = useState<R | null>(null)
  const q = useQuery({ queryKey: ['acct', 'pending', range], enabled: !!st.data?.initialized && tab === 'docs', queryFn: () => api<R>(`/api/accounting/posting/pending?from=${range.from}&to=${range.to}&all=true`) })
  const costs = useQuery({ queryKey: ['acct', 'costs', range], enabled: !!st.data?.initialized && tab === 'costs', queryFn: () => api<R[]>(`/api/accounting/posting/costs?from=${range.from}&to=${range.to}`) })
  if (st.data && !st.data.initialized) return <><PageHeader title="ترحيل المستندات" icon={CheckCheck} /><NotSetUp /></>
  const rows: R[] = q.data?.rows ?? []
  const key = (r: R) => `${r.draft.sourceType}:${r.draft.sourceId}`
  const ready = rows.filter(r => r.state === 'ready' || r.state === 'history')
  const chosen = ready.filter(r => sel[key(r)] && r.draft.sourceType !== 'cost')
  return <>
    <PageHeader title="ترحيل المستندات" icon={CheckCheck} subtitle="المستندات المعتمدة تُرحّل تلقائيًا من تاريخ بداية الترحيل. هنا ما قبله أو ما فات، مع معاينة القيد قبل ترحيله؛ والترحيل مرة واحدة لكل مستند وحدث مهما تكرر."
      actions={tab === 'docs' && st.can.post && chosen.length > 0 && <Button variant="primary" loading={run.busy} data-post-selected onClick={() => run.run(async () => { await postJson('/api/accounting/posting/post', { items: chosen.map(r => ({ type: r.draft.sourceType, id: r.draft.sourceId })) }); setSel({}) }, `رُحّل ${chosen.length} مستند.`)}>ترحيل المحدد ({chosen.length})</Button>} />
    {run.banner}
    <div className="adm-pagetabs"><Tabs label="العرض" value={tab} onChange={setTab} items={[{ key: 'docs', label: 'المستندات', count: q.data?.counts?.ready }, { key: 'costs', label: 'اعتماد تكاليف التشغيل' }]} /></div>
    <div className="row" style={{ margin: '8px 0', gap: 10, flexWrap: 'wrap' }}><Period from={range.from} to={range.to} onChange={setRange} /></div>
    {tab === 'docs' && <>
      {q.data && <StatStrip label="المستندات" min={150}>
        <StatTile label="الكل" value={q.data.counts.total} /><StatTile label="مرحّلة" value={q.data.counts.posted} tone="ok" />
        <StatTile label="جاهزة للترحيل" value={q.data.counts.ready} tone={q.data.counts.ready ? 'warn' : ''} data-ready={q.data.counts.ready} /><StatTile label="قبل بداية الترحيل" value={q.data.counts.history} />
      </StatStrip>}
      <Card flush title="المستندات المعتمدة">
        <DataTable rows={rows} rowKey={key} loading={q.isLoading} empty="لا مستندات في الفترة." rowAttrs={r => ({ 'data-doc': r.draft.sourceNo, 'data-state': r.state })} columns={[
          { key: 'c', header: '', render: r => (r.state === 'ready' || r.state === 'history') && r.draft.sourceType !== 'cost' ? <input type="checkbox" aria-label={`اختيار ${r.draft.sourceNo}`} checked={!!sel[key(r)]} onChange={e => setSel({ ...sel, [key(r)]: e.target.checked })} /> : null },
          { key: 'k', header: 'المستند', sm: 'lead', render: r => <span className="sl-lane"><b className="num">{r.draft.sourceNo}</b><span>{r.kind}</span></span> },
          { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.draft.date}</span> },
          { key: 'a', header: 'المبلغ', num: true, render: r => <Amt v={r.draft.debit} /> },
          { key: 's', header: 'الحالة', render: r => r.state === 'posted' ? <Badge tone="ok" dot>مرحّل</Badge> : r.state === 'problem' ? <Badge tone="crit" dot>{r.draft.problems?.join('، ')}</Badge>
            : r.draft.sourceType === 'cost' ? <Badge tone="warn" dot>بانتظار اعتماد المالية</Badge> : r.state === 'history' ? <Badge tone="info" dot>قبل بداية الترحيل</Badge> : <Badge tone="warn" dot>جاهز</Badge> },
          { key: 'v', header: '', render: r => <Button size="sm" variant="quiet" onClick={() => setOpen(r)}>معاينة القيد</Button> },
        ]} />
      </Card>
    </>}
    {tab === 'costs' && <Card flush title="تكاليف التشغيل" sub="تكلفة التشغيل «مسجّلة» حتى تعتمدها المالية؛ الاعتماد يرحّلها على الرحلة والشاحنة.">
      <DataTable rows={costs.data} rowKey={c => c.id} loading={costs.isLoading} empty="لا تكاليف في الفترة." rowAttrs={c => ({ 'data-cost': c.id, 'data-state': c.state })} columns={[
        { key: 'k', header: 'النوع', sm: 'lead', render: c => <span className="sl-lane"><b>{c.kindLabel}</b><span>{c.vendor ?? ''} {c.externalRef ? `· ${c.externalRef}` : ''}</span></span> },
        { key: 't', header: 'الرحلة / الشاحنة', render: c => <span className="sl-lane">{c.tripId ? <Link className="num" to={`/trips/${c.tripId}`}>{c.tripNo}</Link> : <span>—</span>}<span className="num">{c.plate ?? ''}</span></span> },
        { key: 'a', header: 'المبلغ', num: true, render: c => <Amt v={c.amount} /> },
        { key: 's', header: 'الحالة', render: c => c.state === 'posted' ? <span className="row" style={{ gap: 6 }}><Badge tone="ok" dot>معتمد ومرحّل</Badge><EntryLink id={c.entryId} no={c.entryNo} /></span> : <Badge tone="warn" dot>{c.stateLabel}</Badge> },
        { key: 'x', header: '', render: c => c.state !== 'posted' && st.can.approve ? <Button size="sm" variant="primary" onClick={() => run.run(() => postJson(`/api/accounting/posting/costs/${c.id}/approve`), 'اعتُمدت التكلفة ورُحّلت.')}>اعتماد وترحيل</Button> : null },
      ]} />
    </Card>}
    <Modal open={!!open} onClose={() => setOpen(null)} width={760} title={open ? `معاينة قيد ${open.draft.sourceNo}` : ''}>
      {open && <>
        <p className="sub">{open.draft.memo}</p>
        {open.draft.problems?.length > 0 && <Alert tone="crit">{open.draft.problems.join('، ')}</Alert>}
        <DataTable rows={open.draft.lines as R[]} rowKey={(l) => `${l.accountId}${l.debit}${l.credit}${l.memo}`} columns={[
          { key: 'a', header: 'الحساب', render: l => <span>{l.code} · {l.name}</span> }, { key: 'm', header: 'البيان', render: l => l.memo },
          { key: 'd', header: 'مدين', num: true, render: l => <Amt v={l.debit} /> }, { key: 'c', header: 'دائن', num: true, render: l => <Amt v={l.credit} /> },
        ]} footer={<tr><td colSpan={2}><b>الإجمالي</b></td><td className="num"><b>{open.draft.debit}</b></td><td className="num"><b>{open.draft.credit}</b></td></tr>} />
      </>}
    </Modal>
  </>
}

// ── الأرصدة الافتتاحية ────────────────────────────────────────────────────────────────────────────────────────────
export function AcctOpening() {
  const st = useAcct()
  const run = useRun()
  const [file, setFile] = useState<File | null>(null)
  const [toEquity, setToEquity] = useState(false)
  const [prev, setPrev] = useState<R | null>(null)
  const [err, setErr] = useState('')
  if (st.data && !st.data.initialized) return <><PageHeader title="الأرصدة الافتتاحية" icon={Upload} /><NotSetUp /></>
  const preview = async () => { if (!file) return; setErr(''); try { setPrev(await uploadFile<R>('/api/accounting/opening/preview', file, { balanceToEquity: String(toEquity) })) } catch (e) { setErr((e as Error).message) } }
  return <>
    <PageHeader title="الأرصدة الافتتاحية" icon={Upload} subtitle={`تُرحّل بقيد افتتاحي واحد بتاريخ اليوم السابق لبداية الترحيل (${st.data?.settings?.postingFrom ?? '…'}). افحص المعاينة قبل الترحيل: الحسابات غير الموجودة والأطراف وعدم التوازن.`}
      actions={<FileButton href="/api/accounting/opening/template" file="قالب الأرصدة الافتتاحية.xlsx" label="تنزيل القالب" icon={FileSpreadsheet} />} />
    {run.banner}
    {err && <div className="err" role="alert">{err}</div>}
    <Card title="الملف" icon={Upload}>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="file" accept=".xlsx" aria-label="ملف الأرصدة" onChange={e => { setFile(e.target.files?.[0] ?? null); setPrev(null) }} />
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={toEquity} onChange={e => setToEquity(e.target.checked)} /> موازنة الفرق على «حساب الأرصدة الافتتاحية»</label>
        <Button onClick={preview} disabled={!file}>معاينة</Button>
        {prev?.ok && st.can.post && <Button variant="primary" loading={run.busy} data-post-opening onClick={() => file && run.run(async () => { await uploadFile('/api/accounting/opening/post', file, { balanceToEquity: String(toEquity) }); setPrev(null) }, 'رُحّلت الأرصدة الافتتاحية.')}>ترحيل الأرصدة</Button>}
      </div>
    </Card>
    {prev && <>
      {prev.already && <Alert tone="warn">يوجد قيد افتتاحي مرحّل؛ اعكسه من «اليومية» لاستبداله.</Alert>}
      <StatStrip label="المعاينة" min={150}><StatTile label="مدين" value={prev.summary?.debit} /><StatTile label="دائن" value={prev.summary?.credit} /><StatTile label="الأخطاء" value={prev.errors?.length ?? 0} tone={prev.errors?.length ? 'crit' : 'ok'} /></StatStrip>
      {prev.errors?.length > 0 && <Card flush title="الأخطاء"><DataTable rows={prev.errors as R[]} rowKey={(x) => `${x.line}${x.error}`} columns={[
        { key: 'r', header: 'السطر', num: true, render: x => x.line }, { key: 'e', header: 'الخطأ', render: x => <span className="err-text" data-error>{x.error}</span> }]} /></Card>}
      <Card flush title="سطور القيد"><DataTable rows={prev.lines as R[]} rowKey={(l) => `${l.code}${l.debit}${l.credit}${l.memo}`} empty={<EmptyState title="لا سطور" />} columns={[
        { key: 'a', header: 'الحساب', render: l => `${l.code} · ${l.name}` }, { key: 'm', header: 'البيان', render: l => l.memo },
        { key: 'd', header: 'مدين', num: true, render: l => <Amt v={l.debit} /> }, { key: 'c', header: 'دائن', num: true, render: l => <Amt v={l.credit} /> }]} /></Card>
    </>}
  </>
}
