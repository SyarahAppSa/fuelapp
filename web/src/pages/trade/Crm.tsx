// «علاقات العملاء» (docs/TRADE.md): leads → qualification → opportunities by stage with value and probability, activities with reminders,
// complaints with SLA, campaigns, the customer 360 file and the CRM reports. Section «Crm»: View reads, Edit records; closing complaints needs «الاعتماد».
import { useState, type FormEvent } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Activity, BellRing, Building2, ChartPie, Check, ContactRound, Handshake, LifeBuoy, ListChecks, Megaphone, Plus, Settings2, Tags, Target, UserPlus, UserSearch, X } from 'lucide-react'
import { api, can, post, type Me } from '../../api'
import { Alert, Badge, Button, Card, CellText, DataTable, DateCell, DocExport, EmptyState, ExportButton, Field, ListCard, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusTabs, type Column, type XField } from '../../ds'
import { EditBtn, Facts, FilesCard, LookupSelect, LookupsPage, ModuleHome, ReportPage, day, formOf, ksaToday, money, plusDays, useAct, useLookups, useTradeCustomers, type FileRow, type ReportDef, type ScreenGroups } from './kit'

const API = '/api/crm'
const STAGES = ['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Won', 'Lost'] as const
const STAGE_LABEL: Record<string, string> = { Prospecting: 'استكشاف', Qualification: 'تأهيل', Proposal: 'عرض', Negotiation: 'تفاوض', Won: 'فوز', Lost: 'خسارة' }
const LEAD_LABEL: Record<string, string> = { New: 'جديد', Contacted: 'تم التواصل', Qualified: 'مؤهل', Disqualified: 'غير مؤهل', Converted: 'تحوّل لفرصة' }
const ACT_LABEL: Record<string, string> = { Call: 'اتصال', Visit: 'زيارة', Meeting: 'اجتماع', Task: 'مهمة', Email: 'بريد', FollowUp: 'متابعة' }
const PRIO_LABEL: Record<string, string> = { Low: 'منخفضة', Normal: 'عادية', High: 'عالية', Urgent: 'عاجلة' }
const TICKET_LABEL: Record<string, string> = { Open: 'مفتوحة', InProgress: 'قيد المعالجة', Waiting: 'بانتظار العميل', Resolved: 'محلولة', Closed: 'مغلقة' }
const SERVICES: [string, string][] = [['fuel', 'توريد وقود'], ['transport', 'نقل'], ['customs', 'تخليص جمركي'], ['shipping', 'شحن دولي'], ['storage', 'تخزين'], ['other', 'أخرى']]
const stageTone = (s: string) => s === 'Won' ? 'ok' : s === 'Lost' ? 'crit' : 'info'

interface Lead { id: string; no: string; company: string; contactName?: string; phone?: string; email?: string; city?: string; service?: string; serviceLabel?: string; estValue?: number; status: string; statusLabel: string; source?: string; sector?: string; region?: string; campaign?: string; owner?: string; ownerUserId?: string; sourceId?: string; sectorId?: string; regionId?: string; campaignId?: string; qualifyNote?: string; lostReason?: string; disqualifyNote?: string; customerId?: string; opportunityId?: string; note?: string; createdAt: string }
interface Opp { id: string; no: string; title: string; customerId?: string; customer?: string; leadNo?: string; service?: string; serviceLabel?: string; stage: string; stageLabel: string; probability: number; value: number; weighted: number; expectedClose?: string; overdue: boolean; owner?: string; ownerUserId?: string; quoteNo?: string; contractNo?: string; orderNo?: string; quoteId?: string; contractId?: string; orderId?: string; campaignId?: string; lostReason?: string; lostNote?: string; note?: string; createdAt: string; leadId?: string }
interface Act { id: string; type: string; typeLabel: string; subject: string; note?: string; dueAt?: string; reminderAt?: string; owner?: string; done: boolean; doneAt?: string; outcome?: string; overdue: boolean; remind: boolean; about?: string; customerId?: string; leadId?: string; opportunityId?: string; ticketId?: string }
interface Ticket { id: string; no: string; customerId: string; customer?: string; subject: string; description?: string; category?: string; categoryId?: string; priority: string; priorityLabel: string; status: string; statusLabel: string; channel?: string; assigned?: string; assignedUserId?: string; tripNo?: string; orderNo?: string; openedAt: string; dueAt: string; resolvedAt?: string; resolution?: string; breached: boolean; hoursLeft?: number; resolutionHours?: number }

const useUsers = () => useQuery({ queryKey: ['crm', 'users'], queryFn: () => api<{ id: string; displayName: string }[]>('/api/trade/users'), staleTime: 300_000 })

export default function Crm({ me }: { me?: Me }) {
  return (
    <Routes>
      <Route index element={<CrmHome me={me} />} />
      <Route path="leads" element={<Leads me={me} />} />
      <Route path="leads/:id" element={<LeadView />} />
      <Route path="opportunities" element={<Opps me={me} />} />
      <Route path="opportunities/:id" element={<OppView />} />
      <Route path="activities" element={<Activities me={me} />} />
      <Route path="tickets" element={<Tickets me={me} />} />
      <Route path="tickets/:id" element={<TicketView />} />
      <Route path="campaigns" element={<Campaigns me={me} />} />
      <Route path="customers" element={<Customers />} />
      <Route path="customers/:id" element={<Customer360 />} />
      <Route path="lookups" element={<LookupsPage module="crm" title="بيانات العملاء الأساسية" back="علاقات العملاء" />} />
      <Route path="settings" element={<Settings />} />
      <Route path="reports/:name?" element={<ReportPage module="crm" api={`${API}/reports`} reports={REPORTS} back="علاقات العملاء" />} />
    </Routes>
  )
}

const REPORTS: ReportDef[] = [
  { name: 'pipeline', title: 'خط المبيعات', text: 'الفرص المفتوحة حسب المرحلة والمسؤول بالقيمة والقيمة المرجحة بالاحتمال.' },
  { name: 'conversion', title: 'التحويل', text: 'من عميل محتمل إلى مؤهل إلى فرصة إلى فوز، ونسب التحويل حسب المصدر.', period: true },
  { name: 'activities', title: 'الأنشطة حسب المستخدم', text: 'الاتصالات والزيارات والاجتماعات المنجزة والمتأخرة لكل مستخدم.', period: true },
  { name: 'lost', title: 'أسباب الخسارة', text: 'الفرص الخاسرة والعملاء غير المؤهلين حسب السبب.', period: true },
  { name: 'segments', title: 'تقسيم العملاء', text: 'العملاء حسب التصنيف والدرجة والقطاع والمنطقة والمصدر.' },
  { name: 'sla', title: 'الشكاوى والالتزام بـ SLA', text: 'الشكاوى حسب الأولوية والنوع، والمتجاوز لمدة الحل.', period: true },
]

function CrmHome({ me }: { me?: Me }) {
  const acts = useQuery({ queryKey: ['crm', 'acts', 'home'], queryFn: () => api<{ reminders: number; rows: Act[] }>(`${API}/activities?mine=true&open=true`) })
  const opps = useQuery({ queryKey: ['crm', 'opps', 'home'], queryFn: () => api<{ board: { stage: string; count: number; value: number; weighted: number }[] }>(`${API}/opportunities?open=true`) })
  const tk = useQuery({ queryKey: ['crm', 'tickets', 'home'], queryFn: () => api<{ counts: { open: number; breached: number } }>(`${API}/tickets?open=true`) })
  const open = opps.data?.board.filter(b => b.stage !== 'Won' && b.stage !== 'Lost') ?? []
  const edit = can(me, 'Crm', 'Edit')
  const groups: ScreenGroups = [
    ['البيانات الأساسية', [
      { to: '/crm/customers', label: 'العملاء (ملف 360)', icon: Building2, text: 'التصنيف والدرجة وجهات الاتصال وكل ما يخص العميل' },
      { to: '/crm/lookups', label: 'التصنيفات والدرجات والقطاعات', icon: Tags, text: 'المجموعات، المناطق، المصادر، أسباب الخسارة، أنواع الشكاوى' },
      { to: '/crm/campaigns', label: 'الحملات', icon: Megaphone },
    ]],
    ['الإدخالات اليومية', [
      { to: '/crm/leads', label: 'العملاء المحتملون', icon: UserPlus, text: 'تسجيل وتأهيل وتحويل لفرصة' },
      { to: '/crm/opportunities', label: 'الفرص البيعية', icon: Target, text: 'المراحل والقيمة والاحتمال' },
      { to: '/crm/activities', label: 'الأنشطة والمتابعات', icon: Activity, text: 'اتصالات وزيارات واجتماعات بتذكير' },
      { to: '/crm/tickets', label: 'الشكاوى', icon: LifeBuoy, text: 'بمدة حل (SLA)' },
    ]],
    ['التقارير', REPORTS.map(r => ({ to: `/crm/reports/${r.name}`, label: r.title, icon: ChartPie, text: r.text }))],
    ['الإعدادات', [{ to: '/crm/settings', label: 'مدد الحل واحتمالات المراحل', icon: Settings2, show: edit || can(me, 'Crm') }]],
  ]
  return <ModuleHome module="crm" title="علاقات العملاء" icon={Handshake} subtitle="من أول تواصل إلى الفوز بالعقد وخدمة العميل بعده." groups={groups} tiles={
    <StatStrip label="ملخص" min={150}>
      <StatTile label="تذكيرات مستحقة لي" value={acts.data?.reminders ?? '—'} icon={BellRing} tone={acts.data?.reminders ? 'warn' : ''} to="/crm/activities?tab=reminders" data-k="reminders" />
      <StatTile label="أنشطتي المفتوحة" value={acts.data?.rows.length ?? '—'} icon={ListChecks} to="/crm/activities" data-k="myopen" />
      <StatTile label="خط المبيعات" value={money(open.reduce((s, b) => s + b.value, 0))} sub={`مرجّح ${money(open.reduce((s, b) => s + b.weighted, 0))}`} to="/crm/opportunities" data-k="pipeline" />
      <StatTile label="شكاوى مفتوحة" value={tk.data?.counts.open ?? '—'} tone={tk.data?.counts.breached ? 'crit' : ''} sub={tk.data?.counts.breached ? `${tk.data.counts.breached} متجاوزة` : undefined} to="/crm/tickets" data-k="tickets" />
    </StatStrip>} />
}

// ───────────── leads ─────────────

const LEAD_X: XField[] = [{ path: 'no', label: 'الرقم' }, { path: 'company', label: 'الجهة' }, { path: 'contactName', label: 'جهة الاتصال' }, { path: 'phone', label: 'الهاتف' }, { path: 'city', label: 'المدينة' },
  { path: 'serviceLabel', label: 'الخدمة' }, { path: 'estValue', label: 'القيمة التقديرية', type: 'money', sum: true }, { path: 'source', label: 'المصدر' }, { path: 'campaign', label: 'الحملة' }, { path: 'owner', label: 'المسؤول' },
  { path: 'statusLabel', label: 'الحالة' }, { path: 'createdAt', label: 'التاريخ', type: 'datetime' }]

function Leads({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? 'active'; const qtext = sp.get('q') ?? ''
  const qs = new URLSearchParams({ ...(tab !== 'active' && tab !== 'all' ? { status: tab } : {}), ...(qtext ? { q: qtext } : {}) })
  const q = useQuery({ queryKey: ['crm', 'leads', qs.toString()], queryFn: () => api<{ counts: Record<string, number>; rows: Lead[] }>(`${API}/leads?${qs}`) })
  const rows = tab === 'active' ? q.data?.rows.filter(r => r.status === 'New' || r.status === 'Contacted' || r.status === 'Qualified') : q.data?.rows
  const [adding, setAdding] = useState(false)
  const c = q.data?.counts ?? {}
  return (
    <div className="ds-stack" data-page="crm-leads">
      <PageHeader title="العملاء المحتملون" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="سجّل الجهة، تواصل، أهّلها ثم حوّلها لفرصة بيعية (ولعميل جديد إن لم يكن مسجلًا)."
        actions={can(me, 'Crm', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>عميل محتمل</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => setSp({ tab: v }, { replace: true })} items={[
        { key: 'active', label: 'قيد العمل' }, { key: 'New', label: 'جديد', count: c.New }, { key: 'Contacted', label: 'تم التواصل', count: c.Contacted }, { key: 'Qualified', label: 'مؤهل', count: c.Qualified },
        { key: 'Converted', label: 'تحوّل', count: c.Converted }, { key: 'Disqualified', label: 'غير مؤهل', count: c.Disqualified }, { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><input type="search" aria-label="بحث" placeholder="الجهة، الرقم، الهاتف…" defaultValue={qtext} onKeyDown={e => { if (e.key === 'Enter') { const n = new URLSearchParams(sp); const v = (e.target as HTMLInputElement).value.trim(); if (v) n.set('q', v); else n.delete('q'); setSp(n, { replace: true }) } }} />
          <span className="ds-count num">{rows?.length ?? ''}</span><ExportButton title="العملاء المحتملون" path={`${API}/leads?${qs}`} rows="rows" columns={LEAD_X} /></div>}>
        <DataTable className="ds-table stack" rows={rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/crm/leads/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no, 'data-status': r.status })}
          empty={<EmptyState icon={UserPlus} title="لا يوجد عملاء محتملون." />} columns={[
            { key: 'c', header: 'الجهة', sm: 'lead', render: r => <CellText strong main={r.company} sub={`${r.no}${r.contactName ? ` · ${r.contactName}` : ''}`} /> },
            { key: 's', header: 'الخدمة', render: r => r.serviceLabel || '—' },
            { key: 'v', header: 'القيمة التقديرية', num: true, render: r => money(r.estValue) },
            { key: 'src', header: 'المصدر', render: r => <CellText main={r.source ?? '—'} sub={r.campaign} /> },
            { key: 'o', header: 'المسؤول', render: r => r.owner ?? '—' },
            { key: 'st', header: 'الحالة', render: r => <Badge tone={r.status === 'Converted' ? 'ok' : r.status === 'Disqualified' ? 'muted' : 'info'} dot>{r.statusLabel}</Badge> },
          ]} />
      </ListCard>
      {adding && <LeadForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function LeadForm({ lead, onClose }: { lead?: Lead; onClose: () => void }) {
  const lk = useLookups('crm'); const users = useUsers(); const nav = useNavigate()
  const camps = useQuery({ queryKey: ['crm', 'campaigns'], queryFn: () => api<{ id: string; name: string }[]>(`${API}/campaigns`) })
  const { busy, err, act } = useAct([['crm']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    const body = { company: s('company'), contactName: s('contactName'), phone: s('phone'), email: s('email'), city: s('city'), sourceId: s('sourceId'), sectorId: s('sectorId'), regionId: s('regionId'), campaignId: s('campaignId'), ownerUserId: s('ownerUserId'), service: s('service'), estValue: n('estValue'), note: s('note') }
    act(() => lead ? api<Lead>(`${API}/leads/${lead.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<Lead>(`${API}/leads`, body), 'حُفظ.', r => { onClose(); if (!lead && r) nav(`/crm/leads/${r.id}`) })
  }
  return (
    <Modal open onClose={onClose} title={lead ? `تعديل ${lead.no}` : 'عميل محتمل جديد'} width={640}>
      <form className="ds-stack" onSubmit={submit} aria-label="عميل محتمل">
        <div className="sg-form">
          <Field label="الجهة" required><input name="company" required minLength={2} maxLength={150} defaultValue={lead?.company} /></Field>
          <Field label="جهة الاتصال"><input name="contactName" maxLength={120} defaultValue={lead?.contactName} /></Field>
          <Field label="الهاتف"><input name="phone" maxLength={30} defaultValue={lead?.phone} dir="ltr" /></Field>
          <Field label="البريد"><input name="email" type="email" maxLength={120} defaultValue={lead?.email} dir="ltr" /></Field>
          <Field label="المدينة"><input name="city" maxLength={80} defaultValue={lead?.city} /></Field>
          <Field label="الخدمة"><select name="service" defaultValue={lead?.service ?? ''}><option value="">—</option>{SERVICES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="القيمة التقديرية"><input name="estValue" type="number" min={0} step="any" defaultValue={lead?.estValue} /></Field>
          <LookupSelect name="sourceId" label="المصدر" rows={lk.of('crm.source')} value={lead?.sourceId} />
          <LookupSelect name="sectorId" label="القطاع" rows={lk.of('crm.sector')} value={lead?.sectorId} />
          <LookupSelect name="regionId" label="المنطقة" rows={lk.of('crm.region')} value={lead?.regionId} />
          <Field label="الحملة"><select name="campaignId" defaultValue={lead?.campaignId ?? ''}><option value="">بدون</option>{camps.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="المسؤول"><select name="ownerUserId" defaultValue={lead?.ownerUserId ?? ''}><option value="">أنا</option>{users.data?.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
        </div>
        <Field label="ملاحظة"><textarea name="note" maxLength={1000} rows={2} defaultValue={lead?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

function LeadView() {
  const { id } = useParams(); const nav = useNavigate()
  const q = useQuery({ queryKey: ['crm', 'lead', id], queryFn: () => api<{ lead: Lead; contacts: { id: string; name: string; title?: string; phone?: string; email?: string }[]; activities: Act[]; history: { at: string; action: string; detail: string }[]; can: { edit: boolean; createCustomer: boolean } }>(`${API}/leads/${id}`) })
  const lk = useLookups('crm'); const custs = useTradeCustomers()
  const { busy, err, act } = useAct([['crm']])
  const [mode, setMode] = useState<'' | 'edit' | 'qualify' | 'disq' | 'convert' | 'act'>('')
  const d = q.data, l = d?.lead
  if (!d || !l) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  const open = l.status !== 'Converted' && l.status !== 'Disqualified'
  return (
    <div className="ds-stack" data-page="crm-lead" data-status={l.status}>
      <PageHeader title={l.company} crumbs={[{ label: 'علاقات العملاء', to: '/crm' }, { label: 'العملاء المحتملون', to: '/crm/leads' }]} chips={<><Badge tone="info" dot>{l.statusLabel}</Badge><span className="num">{l.no}</span></>}
        actions={d.can.edit && <>
          {open && l.status !== 'Qualified' && <Button variant="primary" icon={Check} onClick={() => setMode('qualify')}>تأهيل</Button>}
          {open && <Button variant={l.status === 'Qualified' ? 'primary' : 'secondary'} icon={Target} onClick={() => setMode('convert')}>تحويل لفرصة</Button>}
          {open && <Button variant="quiet" icon={X} onClick={() => setMode('disq')}>غير مؤهل</Button>}
          <Button variant="quiet" icon={Plus} onClick={() => setMode('act')}>نشاط</Button>
          {open && <EditBtn onClick={() => setMode('edit')} />}
          <DocExport compact title="عميل محتمل" no={l.no} path={`${API}/leads/${id}`} data={d as never} fields={LEAD_X.map(c => ({ ...c, path: `lead.${c.path}`, sum: undefined }))} date={l.createdAt} />
        </>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'qualify' && <Card title="تأهيل"><form className="sg-form" aria-label="تأهيل" onSubmit={e => { e.preventDefault(); const { s } = formOf(e); act(() => post(`${API}/leads/${id}/qualify`, { note: s('note') }), 'أُهّل.', () => setMode('')) }}>
        <Field label="ما يؤهله (الحاجة، الميزانية، صاحب القرار)"><input name="note" maxLength={500} /></Field><Button type="submit" variant="primary" loading={busy}>تأهيل</Button></form></Card>}
      {mode === 'disq' && <Card title="غير مؤهل"><form className="sg-form" aria-label="غير مؤهل" onSubmit={e => { e.preventDefault(); const { s } = formOf(e); act(() => post(`${API}/leads/${id}/disqualify`, { lostReasonId: s('lostReasonId'), note: s('note') }), 'سُجّل.', () => setMode('')) }}>
        <LookupSelect name="lostReasonId" label="السبب" rows={lk.of('crm.lostReason')} /><Field label="ملاحظة" required><input name="note" required minLength={3} maxLength={500} /></Field><Button type="submit" variant="danger" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'convert' && <Card title="تحويل لفرصة بيعية"><form className="sg-form" aria-label="تحويل لفرصة" onSubmit={e => { e.preventDefault(); const { s, n } = formOf(e)
        act(() => post<{ opportunityId?: string; id?: string }>(`${API}/leads/${id}/convert`, { customerId: s('customerId'), newCustomerSite: s('site'), opportunityTitle: s('title'), value: n('value') ?? 0, expectedClose: s('close') }), 'تحوّل لفرصة.', () => { setMode(''); q.refetch() }) }}>
        <Field label="العميل" hint={d.can.createCustomer ? 'اتركه فارغًا لتسجيله عميلًا جديدًا' : 'يلزم اختيار عميل مسجل'}><select name="customerId" defaultValue="" required={!d.can.createCustomer}><option value="">{d.can.createCustomer ? `عميل جديد: ${l.company}` : 'اختر'}</option>{custs.data?.map(c => <option key={c.id} value={c.id}>{c.name}{c.site ? ` — ${c.site}` : ''}</option>)}</select></Field>
        {d.can.createCustomer && <Field label="موقع العميل الجديد"><input name="site" maxLength={150} defaultValue={l.city} /></Field>}
        <Field label="عنوان الفرصة" required><input name="title" required minLength={3} maxLength={150} defaultValue={`${l.serviceLabel || 'خدمات'} — ${l.company}`} /></Field>
        <Field label="القيمة"><input name="value" type="number" min={0} step="any" defaultValue={l.estValue} /></Field>
        <Field label="الإغلاق المتوقع"><input name="close" type="date" defaultValue={plusDays(30)} /></Field>
        <Button type="submit" variant="primary" loading={busy}>تحويل</Button></form></Card>}
      {mode === 'act' && <ActivityForm onClose={() => setMode('')} link={{ leadId: l.id }} />}
      {mode === 'edit' && <LeadForm lead={l} onClose={() => setMode('')} />}
      <Facts title="البيانات" items={[
        { k: 'جهة الاتصال', v: l.contactName ?? '—' }, { k: 'الهاتف', v: <span className="num" dir="ltr">{l.phone ?? '—'}</span> }, { k: 'البريد', v: l.email ?? '—' }, { k: 'المدينة', v: l.city ?? '—' },
        { k: 'الخدمة', v: l.serviceLabel || '—' }, { k: 'القيمة التقديرية', v: <span className="num">{money(l.estValue)}</span> }, { k: 'المصدر', v: l.source ?? '—' }, { k: 'الحملة', v: l.campaign ?? '—' },
        { k: 'المسؤول', v: l.owner ?? '—' }, l.qualifyNote ? { k: 'التأهيل', v: l.qualifyNote } : null, l.lostReason || l.disqualifyNote ? { k: 'سبب عدم التأهيل', v: [l.lostReason, l.disqualifyNote].filter(Boolean).join(' — ') } : null,
        l.opportunityId ? { k: 'الفرصة', v: <Link to={`/crm/opportunities/${l.opportunityId}`}>فتح الفرصة</Link> } : null, l.customerId ? { k: 'العميل', v: <Link to={`/crm/customers/${l.customerId}`}>ملف العميل</Link> } : null,
      ]} />
      <ActivitiesCard rows={d.activities} />
      <Card title="السجل" flush><ul className="trade-files">{d.history.map((h, i) => <li key={i}><b>{h.action}</b> <small><DateCell iso={h.at} /> · {h.detail}</small></li>)}</ul></Card>
      {l.status === 'Converted' && l.opportunityId && <Button variant="quiet" onClick={() => nav(`/crm/opportunities/${l.opportunityId}`)}>الفرصة ←</Button>}
    </div>
  )
}

// ───────────── opportunities ─────────────

const OPP_X: XField[] = [{ path: 'no', label: 'الرقم' }, { path: 'title', label: 'الفرصة' }, { path: 'customer', label: 'العميل' }, { path: 'serviceLabel', label: 'الخدمة' }, { path: 'stageLabel', label: 'المرحلة' },
  { path: 'probability', label: 'الاحتمال %', type: 'int' }, { path: 'value', label: 'القيمة', type: 'money', sum: true }, { path: 'weighted', label: 'القيمة المرجحة', type: 'money', sum: true },
  { path: 'expectedClose', label: 'الإغلاق المتوقع', type: 'date' }, { path: 'owner', label: 'المسؤول' }, { path: 'quoteNo', label: 'عرض السعر' }, { path: 'contractNo', label: 'العقد' }, { path: 'orderNo', label: 'الطلب' }, { path: 'lostReason', label: 'سبب الخسارة' }]

function Opps({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const view = sp.get('view') ?? 'board'; const stage = sp.get('stage') ?? ''
  const qs = new URLSearchParams({ ...(stage ? { stage } : view === 'board' ? { open: 'true' } : {}) })
  const q = useQuery({ queryKey: ['crm', 'opps', qs.toString()], queryFn: () => api<{ board: { stage: string; label: string; count: number; value: number; weighted: number }[]; rows: Opp[] }>(`${API}/opportunities?${qs}`) })
  const [adding, setAdding] = useState(false)
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  return (
    <div className="ds-stack" data-page="crm-opps">
      <PageHeader title="الفرص البيعية" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="القيمة المرجحة = القيمة × احتمال المرحلة. الفوز يُحسب كاملًا والخسارة صفرًا."
        actions={can(me, 'Crm', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>فرصة</Button>} />
      <StatStrip label="المراحل" min={130}>{q.data?.board.map(b => <StatTile key={b.stage} label={b.label} value={money(b.value)} sub={`${b.count} فرصة · مرجّح ${money(b.weighted)}`} active={stage === b.stage} onClick={() => set('stage', stage === b.stage ? '' : b.stage)} data-k={b.stage} />)}</StatStrip>
      <ListCard tabs={<StatusTabs label="العرض" value={view} onChange={v => set('view', v)} items={[{ key: 'board', label: 'اللوحة' }, { key: 'list', label: 'القائمة' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.rows.length ?? ''}</span><ExportButton title="الفرص البيعية" path={`${API}/opportunities?${qs}`} rows="rows" columns={OPP_X} /></div>}>
        {view === 'board' && !stage ? (
          <div className="trade-board" role="list" aria-label="لوحة الفرص">{STAGES.filter(s => s !== 'Won' && s !== 'Lost').map(s => (
            <section key={s} className="trade-col" data-stage={s} role="listitem"><h3>{STAGE_LABEL[s]} <span className="num">{q.data?.rows.filter(o => o.stage === s).length ?? 0}</span></h3>
              {q.data?.rows.filter(o => o.stage === s).map(o => <Link key={o.id} to={`/crm/opportunities/${o.id}`} className={`trade-cardlet${o.overdue ? ' late' : ''}`} data-no={o.no}>
                <b>{o.title}</b><small>{o.customer ?? o.leadNo}</small><span className="num">{money(o.value)} · {o.probability}%</span></Link>)}
            </section>))}</div>
        ) : <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/crm/opportunities/${r.id}`)} rowAttrs={r => ({ 'data-no': r.no, 'data-stage': r.stage })}
          empty={<EmptyState icon={Target} title="لا فرص." />} columns={oppCols} />}
      </ListCard>
      {adding && <OppForm onClose={() => setAdding(false)} />}
    </div>
  )
}
const oppCols: Column<Opp>[] = [
  { key: 't', header: 'الفرصة', sm: 'lead', render: r => <CellText strong main={r.title} sub={`${r.no}${r.customer ? ` · ${r.customer}` : ''}`} /> },
  { key: 's', header: 'المرحلة', render: r => <Badge tone={stageTone(r.stage)} dot>{r.stageLabel}</Badge> },
  { key: 'v', header: 'القيمة', num: true, render: r => money(r.value) },
  { key: 'p', header: 'الاحتمال', num: true, render: r => `${r.probability}%` },
  { key: 'w', header: 'المرجحة', num: true, render: r => money(r.weighted) },
  { key: 'c', header: 'الإغلاق المتوقع', render: r => <span className={`num${r.overdue ? ' sg-bad' : ''}`}>{day(r.expectedClose)}</span> },
  { key: 'o', header: 'المسؤول', render: r => r.owner ?? '—' },
]

function OppForm({ opp, onClose }: { opp?: Opp; onClose: () => void }) {
  const custs = useTradeCustomers(); const users = useUsers(); const nav = useNavigate()
  const { busy, err, act } = useAct([['crm']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    const body = { title: s('title'), customerId: s('customerId'), leadId: opp?.leadId ?? null, service: s('service'), value: n('value') ?? 0, probability: n('probability'), expectedClose: s('expectedClose'), ownerUserId: s('ownerUserId'), campaignId: opp?.campaignId ?? null, quoteId: opp?.quoteId ?? null, contractId: opp?.contractId ?? null, orderId: opp?.orderId ?? null, note: s('note') }
    act(() => opp ? api<Opp>(`${API}/opportunities/${opp.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<Opp>(`${API}/opportunities`, body), 'حُفظت الفرصة.', r => { onClose(); if (!opp && r) nav(`/crm/opportunities/${r.id}`) })
  }
  return (
    <Modal open onClose={onClose} title={opp ? `تعديل ${opp.no}` : 'فرصة جديدة'} width={600}>
      <form className="ds-stack" onSubmit={submit} aria-label="فرصة">
        <div className="sg-form">
          <Field label="العنوان" required><input name="title" required minLength={3} maxLength={150} defaultValue={opp?.title} /></Field>
          <LookupSelect name="customerId" label="العميل" required empty="اختر" rows={custs.data ?? []} value={opp?.customerId} />
          <Field label="الخدمة"><select name="service" defaultValue={opp?.service ?? ''}><option value="">—</option>{SERVICES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="القيمة" required><input name="value" type="number" min={0} step="any" required defaultValue={opp?.value} /></Field>
          <Field label="الاحتمال %" hint="فارغ = احتمال المرحلة"><input name="probability" type="number" min={0} max={100} defaultValue={opp?.probability} /></Field>
          <Field label="الإغلاق المتوقع"><input name="expectedClose" type="date" defaultValue={opp?.expectedClose ?? plusDays(30)} /></Field>
          <Field label="المسؤول"><select name="ownerUserId" defaultValue={opp?.ownerUserId ?? ''}><option value="">أنا</option>{users.data?.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
        </div>
        <Field label="ملاحظة"><textarea name="note" rows={2} maxLength={1000} defaultValue={opp?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

function OppView() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['crm', 'opp', id], queryFn: () => api<{ opportunity: Opp; activities: Act[]; history: { stage: string; label: string; at: string; by?: string; probability: number; note?: string }[]; files: FileRow[]; can: { edit: boolean } }>(`${API}/opportunities/${id}`) })
  const lk = useLookups('crm')
  const { busy, err, act } = useAct([['crm']])
  const [mode, setMode] = useState<'' | 'edit' | 'stage' | 'act'>('')
  const [to, setTo] = useState('')
  const d = q.data, o = d?.opportunity
  if (!d || !o) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  const closed = o.stage === 'Won' || o.stage === 'Lost'
  return (
    <div className="ds-stack" data-page="crm-opp" data-stage={o.stage}>
      <PageHeader title={o.title} crumbs={[{ label: 'علاقات العملاء', to: '/crm' }, { label: 'الفرص', to: '/crm/opportunities' }]} chips={<><Badge tone={stageTone(o.stage)} dot>{o.stageLabel}</Badge><span className="num">{o.no}</span></>}
        actions={<>{d.can.edit && !closed && <><Button variant="primary" onClick={() => setMode('stage')}>تغيير المرحلة</Button><EditBtn onClick={() => setMode('edit')} /></>}
          {d.can.edit && <Button variant="quiet" icon={Plus} onClick={() => setMode('act')}>نشاط</Button>}
          <DocExport compact title="فرصة بيعية" no={o.no} path={`${API}/opportunities/${id}`} data={d as never} fields={OPP_X.map(c => ({ ...c, path: `opportunity.${c.path}`, sum: undefined }))} date={o.createdAt}
            sheets={[{ name: 'المراحل', rows: 'history', columns: [{ path: 'label', label: 'المرحلة' }, { path: 'at', label: 'التاريخ', type: 'datetime' }, { path: 'by', label: 'بواسطة' }, { path: 'probability', label: 'الاحتمال', type: 'int' }, { path: 'note', label: 'ملاحظة' }] }]} /></>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'stage' && <Card title="تغيير المرحلة"><form className="sg-form" aria-label="تغيير المرحلة" onSubmit={e => { e.preventDefault(); const { s, n } = formOf(e)
        act(() => post(`${API}/opportunities/${id}/stage`, { stage: s('stage'), probability: n('probability'), lostReasonId: s('lostReasonId'), note: s('note') }), 'تغيّرت المرحلة.', () => setMode('')) }}>
        <Field label="المرحلة" required><select name="stage" required value={to} onChange={e => setTo(e.target.value)}><option value="">اختر</option>{STAGES.filter(s => s !== o.stage).map(s => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></Field>
        <Field label="الاحتمال %" hint="فارغ = احتمال المرحلة"><input name="probability" type="number" min={0} max={100} /></Field>
        {to === 'Lost' && <LookupSelect name="lostReasonId" label="سبب الخسارة" required empty="اختر" rows={lk.of('crm.lostReason')} />}
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'edit' && <OppForm opp={o} onClose={() => setMode('')} />}
      {mode === 'act' && <ActivityForm onClose={() => setMode('')} link={{ opportunityId: o.id, customerId: o.customerId }} />}
      <StatStrip label="القيمة" min={140}><StatTile label="القيمة" value={money(o.value)} data-k="value" /><StatTile label="الاحتمال" value={`${o.probability}%`} data-k="prob" /><StatTile label="المرجحة" value={money(o.weighted)} data-k="weighted" /></StatStrip>
      <Facts title="البيانات" items={[
        { k: 'العميل', v: o.customerId ? <Link to={`/crm/customers/${o.customerId}`}>{o.customer}</Link> : '—' }, { k: 'الخدمة', v: o.serviceLabel || '—' }, { k: 'الإغلاق المتوقع', v: <span className="num">{day(o.expectedClose)}</span> },
        { k: 'المسؤول', v: o.owner ?? '—' }, o.leadNo ? { k: 'العميل المحتمل', v: o.leadNo } : null,
        o.quoteNo ? { k: 'عرض السعر', v: <Link to={`/quotes/${o.quoteId}`}>{o.quoteNo}</Link> } : null, o.contractNo ? { k: 'العقد', v: <Link to={`/contracts/${o.contractId}`}>{o.contractNo}</Link> } : null, o.orderNo ? { k: 'الطلب', v: o.orderNo } : null,
        o.lostReason ? { k: 'سبب الخسارة', v: `${o.lostReason}${o.lostNote ? ` — ${o.lostNote}` : ''}` } : null, o.note ? { k: 'ملاحظة', v: o.note } : null,
      ]} />
      <Card title="مسار المراحل" flush><div className="ds-list"><DataTable className="ds-table stack" rows={d.history} rowKey={(h, i) => `${h.stage}-${i}`} columns={[
        { key: 's', header: 'المرحلة', sm: 'lead', render: h => <Badge tone={stageTone(h.stage)}>{h.label}</Badge> }, { key: 'a', header: 'التاريخ', render: h => <DateCell iso={h.at} /> },
        { key: 'p', header: 'الاحتمال', num: true, render: h => `${h.probability}%` }, { key: 'b', header: 'بواسطة', render: h => h.by ?? '' }, { key: 'n', header: 'ملاحظة', render: h => h.note ?? '' },
      ]} /></div></Card>
      <ActivitiesCard rows={d.activities} />
      <FilesCard ownerType="opportunity" ownerId={o.id} files={d.files} canEdit={d.can.edit} invalidate={[['crm', 'opp', id!]]} title="العروض والمستندات" />
    </div>
  )
}

// ───────────── activities ─────────────

function ActivityForm({ onClose, link, act: a }: { onClose: () => void; link: { customerId?: string | null; leadId?: string; opportunityId?: string; ticketId?: string }; act?: Act }) {
  const users = useUsers(); const custs = useTradeCustomers(!link.leadId && !link.customerId && !link.opportunityId && !link.ticketId)
  const { busy, err, act } = useAct([['crm']])
  const free = !link.leadId && !link.customerId && !link.opportunityId && !link.ticketId
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s } = formOf(e)
    const iso = (k: string) => s(k) ? new Date(`${s(k)}:00+03:00`).toISOString() : null
    const body = { type: s('type'), subject: s('subject'), note: s('note'), dueAt: iso('dueAt'), reminderAt: iso('reminderAt'), ownerUserId: s('ownerUserId'), customerId: s('customerId') ?? link.customerId ?? null, leadId: link.leadId ?? null, opportunityId: link.opportunityId ?? null, ticketId: link.ticketId ?? null, quoteId: null, orderId: null, contractId: null }
    act(() => a ? api(`${API}/activities/${a.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post(`${API}/activities`, body), 'حُفظ النشاط.', onClose)
  }
  const local = (iso?: string) => iso ? new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(0, 16) : ''
  return (
    <Modal open onClose={onClose} title={a ? 'تعديل النشاط' : 'نشاط جديد'} width={560}>
      <form className="ds-stack" onSubmit={submit} aria-label="نشاط">
        <div className="sg-form">
          <Field label="النوع"><select name="type" defaultValue={a?.type ?? 'Call'}>{Object.entries(ACT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="الموضوع" required><input name="subject" required minLength={2} maxLength={200} defaultValue={a?.subject} /></Field>
          {free && <LookupSelect name="customerId" label="العميل" required empty="اختر" rows={custs.data ?? []} />}
          <Field label="الموعد"><input name="dueAt" type="datetime-local" defaultValue={local(a?.dueAt) || `${plusDays(1)}T10:00`} /></Field>
          <Field label="التذكير"><input name="reminderAt" type="datetime-local" defaultValue={local(a?.reminderAt) || `${plusDays(1)}T09:00`} /></Field>
          <Field label="المسؤول"><select name="ownerUserId" defaultValue=""><option value="">أنا</option>{users.data?.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
        </div>
        <Field label="ملاحظة"><textarea name="note" rows={2} maxLength={1000} defaultValue={a?.note} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

function ActivitiesCard({ rows }: { rows: Act[] }) {
  const { act } = useAct([['crm']])
  return <Card title="الأنشطة والمتابعات" icon={Activity} flush>{rows.length === 0 ? <EmptyState title="لا أنشطة." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={rows} rowKey={a => a.id} columns={actCols(a => act(() => post(`${API}/activities/${a.id}/done`, { outcome: prompt('النتيجة') ?? null }), 'أُنجز.'))} /></div>}</Card>
}
const actCols = (done?: (a: Act) => void): Column<Act>[] => [
  { key: 's', header: 'النشاط', sm: 'lead', render: a => <CellText strong main={a.subject} sub={[a.typeLabel, a.about].filter(Boolean).join(' · ')} /> },
  { key: 'd', header: 'الموعد', render: a => <span className={a.overdue ? 'sg-bad' : ''}><DateCell iso={a.dueAt} /></span> },
  { key: 'o', header: 'المسؤول', render: a => a.owner ?? '—' },
  { key: 'st', header: 'الحالة', render: a => a.done ? <CellText main={<Badge tone="ok">منجز</Badge>} sub={a.outcome} /> : a.remind ? <Badge tone="warn" icon={BellRing}>تذكير</Badge> : a.overdue ? <Badge tone="crit">متأخر</Badge> : <Badge tone="info">مفتوح</Badge> },
  ...(done ? [{ key: 'x', header: '', render: (a: Act) => !a.done ? <Button size="sm" variant="quiet" icon={Check} onClick={e => { e.stopPropagation(); done(a) }}>إنجاز</Button> : null }] : []),
]

function Activities({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'mine'
  const qs = new URLSearchParams(tab === 'mine' ? { mine: 'true', open: 'true' } : tab === 'reminders' ? { mine: 'true', reminders: 'true' } : tab === 'open' ? { open: 'true' } : {})
  const q = useQuery({ queryKey: ['crm', 'acts', qs.toString()], queryFn: () => api<{ reminders: number; rows: Act[] }>(`${API}/activities?${qs}`) })
  const [adding, setAdding] = useState(false)
  const { err, act } = useAct([['crm']])
  return (
    <div className="ds-stack" data-page="crm-activities">
      <PageHeader title="الأنشطة والمتابعات" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="اتصالات وزيارات واجتماعات ومهام بموعد وتذكير، مرتبطة بالعميل أو الفرصة أو الشكوى."
        actions={can(me, 'Crm', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>نشاط</Button>} />
      {err && <Alert tone="crit">{err}</Alert>}
      <ListCard tabs={<StatusTabs label="العرض" value={tab} onChange={v => setSp({ tab: v }, { replace: true })} items={[{ key: 'mine', label: 'أنشطتي المفتوحة' }, { key: 'reminders', label: 'تذكيرات مستحقة', count: q.data?.reminders, tone: 'warn' }, { key: 'open', label: 'كل المفتوحة' }, { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.rows.length ?? ''}</span><ExportButton title="الأنشطة" path={`${API}/activities?${qs}`} rows="rows" columns={[{ path: 'typeLabel', label: 'النوع' }, { path: 'subject', label: 'الموضوع' }, { path: 'about', label: 'الجهة' }, { path: 'dueAt', label: 'الموعد', type: 'datetime' }, { path: 'owner', label: 'المسؤول' }, { path: 'done', label: 'منجز', type: 'bool' }, { path: 'outcome', label: 'النتيجة' }]} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} rowAttrs={r => ({ 'data-subject': r.subject })} empty={<EmptyState icon={Activity} title="لا أنشطة." />}
          columns={actCols(can(me, 'Crm', 'Edit') ? a => act(() => post(`${API}/activities/${a.id}/done`, { outcome: prompt('النتيجة') ?? null }), 'أُنجز.') : undefined)} />
      </ListCard>
      {adding && <ActivityForm onClose={() => setAdding(false)} link={{}} />}
    </div>
  )
}

// ───────────── tickets ─────────────

const TK_X: XField[] = [{ path: 'no', label: 'الرقم' }, { path: 'customer', label: 'العميل' }, { path: 'subject', label: 'الموضوع' }, { path: 'category', label: 'النوع' }, { path: 'priorityLabel', label: 'الأولوية' },
  { path: 'statusLabel', label: 'الحالة' }, { path: 'assigned', label: 'المسؤول' }, { path: 'openedAt', label: 'فُتحت', type: 'datetime' }, { path: 'dueAt', label: 'موعد الحل', type: 'datetime' },
  { path: 'resolvedAt', label: 'حُلّت', type: 'datetime' }, { path: 'breached', label: 'تجاوزت SLA', type: 'bool' }, { path: 'resolutionHours', label: 'ساعات الحل', type: 'number' }, { path: 'resolution', label: 'الحل' }]

function Tickets({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams(); const nav = useNavigate()
  const tab = sp.get('tab') ?? 'open'
  const qs = new URLSearchParams(tab === 'open' ? { open: 'true' } : tab === 'breached' ? { breached: 'true' } : tab === 'all' ? {} : { status: tab })
  const q = useQuery({ queryKey: ['crm', 'tickets', qs.toString()], queryFn: () => api<{ counts: { open: number; breached: number; resolved: number; closed: number }; rows: Ticket[] }>(`${API}/tickets?${qs}`) })
  const [adding, setAdding] = useState(false)
  const c = q.data?.counts
  return (
    <div className="ds-stack" data-page="crm-tickets">
      <PageHeader title="الشكاوى" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="لكل شكوى موعد حل حسب أولويتها (SLA)؛ تُغلق بعد الحل من صاحب صلاحية الاعتماد."
        actions={can(me, 'Crm', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>شكوى</Button>} />
      <ListCard tabs={<StatusTabs label="الحالة" value={tab} onChange={v => setSp({ tab: v }, { replace: true })} items={[{ key: 'open', label: 'مفتوحة', count: c?.open }, { key: 'breached', label: 'متجاوزة SLA', count: c?.breached, tone: 'crit' }, { key: 'Resolved', label: 'محلولة', count: c?.resolved }, { key: 'Closed', label: 'مغلقة', count: c?.closed }, { key: 'all', label: 'الكل' }]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.rows.length ?? ''}</span><ExportButton title="الشكاوى" path={`${API}/tickets?${qs}`} rows="rows" columns={TK_X} /></div>}>
        <DataTable className="ds-table stack" rows={q.data?.rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/crm/tickets/${r.id}`)} rowClass={r => r.breached ? 'flag' : undefined} rowAttrs={r => ({ 'data-no': r.no, 'data-status': r.status })}
          empty={<EmptyState icon={LifeBuoy} title="لا شكاوى." />} columns={[
            { key: 's', header: 'الشكوى', sm: 'lead', render: r => <CellText strong main={r.subject} sub={`${r.no} · ${r.customer ?? ''}`} /> },
            { key: 'p', header: 'الأولوية', render: r => <Badge tone={r.priority === 'Urgent' || r.priority === 'High' ? 'warn' : 'neutral'}>{r.priorityLabel}</Badge> },
            { key: 'st', header: 'الحالة', render: r => <Badge tone={r.status === 'Closed' ? 'muted' : r.status === 'Resolved' ? 'ok' : 'info'} dot>{r.statusLabel}</Badge> },
            { key: 'd', header: 'موعد الحل', render: r => <CellText main={<DateCell iso={r.dueAt} />} sub={r.breached ? 'متجاوزة' : r.hoursLeft != null ? `متبقٍ ${r.hoursLeft} ساعة` : r.resolutionHours != null ? `حُلّت في ${r.resolutionHours} ساعة` : undefined} /> },
            { key: 'a', header: 'المسؤول', render: r => r.assigned ?? '—' },
          ]} />
      </ListCard>
      {adding && <TicketForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function TicketForm({ t, onClose }: { t?: Ticket; onClose: () => void }) {
  const custs = useTradeCustomers(); const lk = useLookups('crm'); const users = useUsers(); const nav = useNavigate()
  const { busy, err, act } = useAct([['crm']])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s } = formOf(e)
    const body = { customerId: s('customerId'), subject: s('subject'), description: s('description'), categoryId: s('categoryId'), priority: s('priority'), channel: s('channel'), assignedUserId: s('assignedUserId'), tripId: null, orderId: null }
    act(() => t ? api<Ticket>(`${API}/tickets/${t.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post<Ticket>(`${API}/tickets`, body), 'حُفظت الشكوى.', r => { onClose(); if (!t && r) nav(`/crm/tickets/${r.id}`) })
  }
  return (
    <Modal open onClose={onClose} title={t ? `تعديل ${t.no}` : 'شكوى جديدة'} width={600}>
      <form className="ds-stack" onSubmit={submit} aria-label="شكوى">
        <div className="sg-form">
          <LookupSelect name="customerId" label="العميل" required empty="اختر" rows={custs.data ?? []} value={t?.customerId} />
          <Field label="الموضوع" required><input name="subject" required minLength={3} maxLength={200} defaultValue={t?.subject} /></Field>
          <LookupSelect name="categoryId" label="النوع" rows={lk.of('crm.ticketCategory')} value={t?.categoryId} />
          <Field label="الأولوية"><select name="priority" defaultValue={t?.priority ?? 'Normal'}>{Object.entries(PRIO_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="القناة"><select name="channel" defaultValue={t?.channel ?? 'هاتف'}><option>هاتف</option><option>بريد</option><option>زيارة</option><option>واتساب</option><option>البوابة</option></select></Field>
          <Field label="المسؤول"><select name="assignedUserId" defaultValue={t?.assignedUserId ?? ''}><option value="">بدون</option>{users.data?.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
        </div>
        <Field label="التفاصيل"><textarea name="description" rows={3} maxLength={2000} defaultValue={t?.description} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

function TicketView() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['crm', 'ticket', id], queryFn: () => api<{ ticket: Ticket; activities: Act[]; history: { at: string; action: string; detail: string }[]; files: FileRow[]; can: { edit: boolean; close: boolean } }>(`${API}/tickets/${id}`) })
  const { busy, err, act } = useAct([['crm']])
  const [mode, setMode] = useState<'' | 'edit' | 'status' | 'act'>('')
  const [st, setSt] = useState('InProgress')
  const d = q.data, t = d?.ticket
  if (!d || !t) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  const final = t.status === 'Closed'
  const nexts = ['InProgress', 'Waiting', 'Resolved', ...(d.can.close && t.status === 'Resolved' ? ['Closed'] : [])].filter(s => s !== t.status)
  return (
    <div className="ds-stack" data-page="crm-ticket" data-status={t.status}>
      <PageHeader title={t.subject} crumbs={[{ label: 'علاقات العملاء', to: '/crm' }, { label: 'الشكاوى', to: '/crm/tickets' }]} chips={<><Badge tone={t.breached ? 'crit' : 'info'} dot>{t.statusLabel}</Badge><span className="num">{t.no}</span></>}
        actions={<>{d.can.edit && !final && <><Button variant="primary" onClick={() => setMode('status')}>تحديث الحالة</Button><EditBtn onClick={() => setMode('edit')} /><Button variant="quiet" icon={Plus} onClick={() => setMode('act')}>متابعة</Button></>}
          <DocExport compact title="شكوى" no={t.no} path={`${API}/tickets/${id}`} data={d as never} fields={TK_X.map(c => ({ ...c, path: `ticket.${c.path}`, sum: undefined }))} date={t.openedAt} /></>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'status' && <Card title="تحديث الحالة"><form className="sg-form" aria-label="حالة الشكوى" onSubmit={e => { e.preventDefault(); const { s } = formOf(e); act(() => post(`${API}/tickets/${id}/status`, { status: st, resolution: s('resolution') }), 'حُدّثت.', () => setMode('')) }}>
        <Field label="الحالة"><select value={st} onChange={e => setSt(e.target.value)}>{nexts.map(s => <option key={s} value={s}>{TICKET_LABEL[s]}</option>)}</select></Field>
        {st === 'Resolved' && <Field label="الحل" required><input name="resolution" required maxLength={1000} /></Field>}
        <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'edit' && <TicketForm t={t} onClose={() => setMode('')} />}
      {mode === 'act' && <ActivityForm onClose={() => setMode('')} link={{ ticketId: t.id, customerId: t.customerId }} />}
      {t.breached && <Alert tone="crit">تجاوزت الشكوى مدة الحل المحددة لأولويتها.</Alert>}
      <Facts title="البيانات" items={[
        { k: 'العميل', v: <Link to={`/crm/customers/${t.customerId}`}>{t.customer}</Link> }, { k: 'النوع', v: t.category ?? '—' }, { k: 'الأولوية', v: t.priorityLabel }, { k: 'القناة', v: t.channel ?? '—' },
        { k: 'المسؤول', v: t.assigned ?? '—' }, { k: 'فُتحت', v: <DateCell iso={t.openedAt} /> }, { k: 'موعد الحل', v: <DateCell iso={t.dueAt} /> }, t.resolvedAt ? { k: 'حُلّت', v: <DateCell iso={t.resolvedAt} /> } : null,
        t.resolution ? { k: 'الحل', v: t.resolution } : null, t.description ? { k: 'التفاصيل', v: t.description } : null,
      ]} />
      <ActivitiesCard rows={d.activities} />
      <FilesCard ownerType="ticket" ownerId={t.id} files={d.files} canEdit={d.can.edit && !final} invalidate={[['crm', 'ticket', id!]]} />
      <Card title="السجل" flush><ul className="trade-files">{d.history.map((h, i) => <li key={i}><b>{h.action}</b> <small><DateCell iso={h.at} /> · {h.detail}</small></li>)}</ul></Card>
    </div>
  )
}

// ───────────── campaigns ─────────────

interface Camp { id: string; name: string; channel?: string; start: string; end?: string; budget?: number; status: string; statusLabel: string; note?: string; leads: number; converted: number; opportunities: number; wonValue: number; costPerLead?: number }
function Campaigns({ me }: { me?: Me }) {
  const q = useQuery({ queryKey: ['crm', 'campaigns'], queryFn: () => api<Camp[]>(`${API}/campaigns`) })
  const [edit, setEdit] = useState<Camp | 'new' | null>(null)
  const { busy, err, act } = useAct([['crm']])
  const c = edit && edit !== 'new' ? edit : undefined
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s, n } = formOf(e)
    const body = { name: s('name'), channel: s('channel'), start: s('start'), end: s('end'), budget: n('budget'), status: s('status'), note: s('note') }
    act(() => c ? api(`${API}/campaigns/${c.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post(`${API}/campaigns`, body), 'حُفظت الحملة.', () => setEdit(null))
  }
  return (
    <div className="ds-stack" data-page="crm-campaigns">
      <PageHeader title="الحملات" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="العملاء المحتملون والفرص والقيمة المكسوبة لكل حملة، وتكلفة العميل المحتمل."
        actions={can(me, 'Crm', 'Edit') && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>حملة</Button>} />
      <ListCard toolbar={<div className="ds-toolbar sg-toolbar"><span className="ds-count num">{q.data?.length ?? ''}</span><ExportButton title="الحملات" path={`${API}/campaigns`} columns={[{ path: 'name', label: 'الحملة' }, { path: 'channel', label: 'القناة' }, { path: 'start', label: 'البداية', type: 'date' }, { path: 'end', label: 'النهاية', type: 'date' }, { path: 'budget', label: 'الميزانية', type: 'money', sum: true }, { path: 'leads', label: 'العملاء المحتملون', type: 'int', sum: true }, { path: 'converted', label: 'المحوّلون', type: 'int', sum: true }, { path: 'wonValue', label: 'قيمة الفوز', type: 'money', sum: true }, { path: 'costPerLead', label: 'تكلفة العميل المحتمل', type: 'money' }, { path: 'statusLabel', label: 'الحالة' }]} /></div>}>
        <DataTable className="ds-table stack" rows={q.data} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => can(me, 'Crm', 'Edit') && setEdit(r)} empty={<EmptyState icon={Megaphone} title="لا حملات." />} columns={[
          { key: 'n', header: 'الحملة', sm: 'lead', render: r => <CellText strong main={r.name} sub={r.channel} /> },
          { key: 'd', header: 'الفترة', render: r => <span className="num">{day(r.start)} — {day(r.end)}</span> },
          { key: 'b', header: 'الميزانية', num: true, render: r => money(r.budget) },
          { key: 'l', header: 'محتملون / محوّلون', num: true, render: r => `${r.leads} / ${r.converted}` },
          { key: 'w', header: 'قيمة الفوز', num: true, render: r => money(r.wonValue) },
          { key: 's', header: 'الحالة', render: r => <Badge tone={r.status === 'Active' ? 'ok' : 'muted'} dot>{r.statusLabel}</Badge> },
        ]} />
      </ListCard>
      {edit && <Modal open onClose={() => setEdit(null)} title={c ? `تعديل ${c.name}` : 'حملة جديدة'} width={560}>
        <form className="ds-stack" onSubmit={submit} aria-label="حملة"><div className="sg-form">
          <Field label="الاسم" required><input name="name" required minLength={2} maxLength={150} defaultValue={c?.name} /></Field>
          <Field label="القناة"><input name="channel" maxLength={60} defaultValue={c?.channel} placeholder="معرض، إعلان، بريد…" /></Field>
          <Field label="البداية" required><input name="start" type="date" required defaultValue={c?.start ?? ksaToday()} /></Field>
          <Field label="النهاية"><input name="end" type="date" defaultValue={c?.end} /></Field>
          <Field label="الميزانية"><input name="budget" type="number" min={0} step="any" defaultValue={c?.budget} /></Field>
          <Field label="الحالة"><select name="status" defaultValue={c?.status ?? 'Planned'}><option value="Planned">مخططة</option><option value="Active">نشطة</option><option value="Done">منتهية</option></select></Field>
        </div><Field label="ملاحظة"><input name="note" maxLength={1000} defaultValue={c?.note} /></Field>
          {err && <Alert tone="crit" role="alert">{err}</Alert>}
          <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Modal>}
    </div>
  )
}

// ───────────── customers (360) ─────────────

interface CustRow { id: string; code?: string; name: string; site: string; category?: string; grade?: string; sector?: string; region?: string; source?: string; owner?: string; openOpps: number; pipeline: number; openTickets: number; lastActivity?: string; hasProfile: boolean }
function Customers() {
  const [qtext, setQ] = useState(''); const nav = useNavigate()
  const q = useQuery({ queryKey: ['crm', 'customers'], queryFn: () => api<CustRow[]>(`${API}/customers`) })
  const rows = q.data?.filter(r => !qtext || r.name.includes(qtext) || r.site.includes(qtext) || (r.code ?? '').includes(qtext))
  return (
    <div className="ds-stack" data-page="crm-customers">
      <PageHeader title="العملاء" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="سجل العملاء نفسه في فيول آب، مع تصنيف CRM وملف 360 لكل عميل." />
      <ListCard toolbar={<div className="ds-toolbar sg-toolbar"><input type="search" aria-label="بحث" placeholder="اسم العميل أو الموقع…" value={qtext} onChange={e => setQ(e.target.value)} /><span className="ds-count num">{rows?.length ?? ''}</span>
        <ExportButton title="العملاء" path={`${API}/customers`} columns={[{ path: 'name', label: 'العميل' }, { path: 'site', label: 'الموقع' }, { path: 'category', label: 'التصنيف' }, { path: 'grade', label: 'الدرجة' }, { path: 'sector', label: 'القطاع' }, { path: 'region', label: 'المنطقة' }, { path: 'source', label: 'المصدر' }, { path: 'owner', label: 'المسؤول' }, { path: 'openOpps', label: 'فرص مفتوحة', type: 'int', sum: true }, { path: 'pipeline', label: 'قيمة الفرص', type: 'money', sum: true }, { path: 'openTickets', label: 'شكاوى مفتوحة', type: 'int', sum: true }, { path: 'lastActivity', label: 'آخر نشاط', type: 'datetime' }]} /></div>}>
        <DataTable className="ds-table stack" rows={rows} loading={q.isLoading} error={q.error} rowKey={r => r.id} onRowClick={r => nav(`/crm/customers/${r.id}`)} rowAttrs={r => ({ 'data-name': r.name })} empty={<EmptyState icon={UserSearch} title="لا عملاء." />} columns={[
          { key: 'n', header: 'العميل', sm: 'lead', render: r => <CellText strong main={r.name} sub={r.site} /> },
          { key: 'c', header: 'التصنيف / الدرجة', render: r => <CellText main={r.category ?? '—'} sub={r.grade} /> },
          { key: 's', header: 'القطاع / المنطقة', render: r => <CellText main={r.sector ?? '—'} sub={r.region} /> },
          { key: 'o', header: 'المسؤول', render: r => r.owner ?? '—' },
          { key: 'p', header: 'فرص مفتوحة', num: true, render: r => r.openOpps ? `${r.openOpps} · ${money(r.pipeline)}` : '—' },
          { key: 't', header: 'شكاوى', num: true, render: r => r.openTickets || '—' },
          { key: 'a', header: 'آخر نشاط', render: r => <DateCell iso={r.lastActivity} /> },
        ]} />
      </ListCard>
    </div>
  )
}

interface C360 {
  customer: { id: string; name: string; site: string; project?: string; recipient?: string; recipientPhone?: string }
  profile?: { categoryId?: string; gradeId?: string; sectorId?: string; groupId?: string; regionId?: string; sourceId?: string; ownerUserId?: string; creditLimit?: number; website?: string; note?: string; category?: string; grade?: string; sector?: string; group?: string; region?: string; source?: string; owner?: string } | null
  contacts: { id: string; name: string; title?: string; phone?: string; email?: string; isPrimary: boolean; note?: string; isActive: boolean }[]
  activities: Act[]; opportunities: Opp[]; tickets: Ticket[]
  quotes?: { id: string; no: string; status: string; createdAt: string }[] | null; contracts?: { id: string; no: string; title?: string; status?: string }[] | null
  orders?: { id: string; no: string; status: string; createdAt: string }[] | null; trips?: { id: string; no: string; status: string }[] | null
  invoices?: { count: number; issued: number; drafts: number } | null
  customs?: { id: string; no: string; stage: string; stageLabel?: string }[] | null; shipping?: { id: string; no: string; status: string; statusLabel?: string }[] | null; yards?: { inYard: number } | Record<string, unknown> | null
  tradeInvoices?: { count: number; total: number; paid: number; outstanding: number } | null
  summary: { openOpps: number; pipeline: number; weighted: number; won: number; openTickets: number; breached: number; pendingActivities: number }
  can: { edit: boolean }
}
function Customer360() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['crm', 'c360', id], queryFn: () => api<C360>(`${API}/customers/${id}`) })
  const lk = useLookups('crm'); const users = useUsers()
  const { busy, err, act } = useAct([['crm']])
  const [mode, setMode] = useState<'' | 'profile' | 'contact' | 'act'>('')
  const d = q.data
  if (!d) return q.isError ? <Alert tone="crit">{(q.error as Error).message}</Alert> : <Skeleton lines={8} h={18} />
  const p = d.profile, s = d.summary
  function saveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s: v, n } = formOf(e)
    act(() => api(`${API}/customers/${id}/profile`, { method: 'PUT', body: JSON.stringify({ categoryId: v('categoryId'), gradeId: v('gradeId'), sectorId: v('sectorId'), groupId: v('groupId'), regionId: v('regionId'), sourceId: v('sourceId'), ownerUserId: v('ownerUserId'), creditLimit: n('creditLimit'), website: v('website'), note: v('note') }) }), 'حُفظ الملف.', () => setMode(''))
  }
  function addContact(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { s: v, b } = formOf(e)
    act(() => post(`${API}/contacts`, { customerId: id, leadId: null, name: v('name'), title: v('title'), phone: v('phone'), email: v('email'), isPrimary: b('isPrimary'), note: null }), 'أُضيفت جهة الاتصال.', () => setMode(''))
  }
  const list = (title: string, rows: { id: string; no: string; label?: string }[] | undefined | null, to: (id: string) => string) => rows && rows.length > 0 && (
    <Card title={title} flush><ul className="trade-files">{rows.map(r => <li key={r.id}><Link to={to(r.id)}>{r.no}</Link> <small>{r.label}</small></li>)}</ul></Card>)
  return (
    <div className="ds-stack" data-page="crm-360">
      <PageHeader title={d.customer.name} icon={ContactRound} crumbs={[{ label: 'علاقات العملاء', to: '/crm' }, { label: 'العملاء', to: '/crm/customers' }]} subtitle={d.customer.site}
        actions={d.can.edit && <><Button variant="primary" onClick={() => setMode('profile')}>تصنيف العميل</Button><Button icon={Plus} onClick={() => setMode('contact')}>جهة اتصال</Button><Button variant="quiet" icon={Plus} onClick={() => setMode('act')}>نشاط</Button></>} />
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {mode === 'profile' && <Card title="تصنيف العميل"><form className="sg-form" onSubmit={saveProfile} aria-label="تصنيف العميل">
        <LookupSelect name="categoryId" label="التصنيف" rows={lk.of('crm.category')} value={p?.categoryId} /><LookupSelect name="gradeId" label="الدرجة" rows={lk.of('crm.grade')} value={p?.gradeId} />
        <LookupSelect name="sectorId" label="القطاع" rows={lk.of('crm.sector')} value={p?.sectorId} /><LookupSelect name="groupId" label="المجموعة" rows={lk.of('crm.group')} value={p?.groupId} />
        <LookupSelect name="regionId" label="المنطقة" rows={lk.of('crm.region')} value={p?.regionId} /><LookupSelect name="sourceId" label="المصدر" rows={lk.of('crm.source')} value={p?.sourceId} />
        <Field label="المسؤول"><select name="ownerUserId" defaultValue={p?.ownerUserId ?? ''}><option value="">بدون</option>{users.data?.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
        <Field label="حد الائتمان"><input name="creditLimit" type="number" min={0} step="any" defaultValue={p?.creditLimit} /></Field>
        <Field label="الموقع الإلكتروني"><input name="website" maxLength={150} defaultValue={p?.website} dir="ltr" /></Field>
        <Field label="ملاحظة"><input name="note" maxLength={1000} defaultValue={p?.note} /></Field>
        <Button type="submit" variant="primary" loading={busy}>حفظ</Button></form></Card>}
      {mode === 'contact' && <Card title="جهة اتصال"><form className="sg-form" onSubmit={addContact} aria-label="جهة اتصال">
        <Field label="الاسم" required><input name="name" required minLength={2} maxLength={120} /></Field><Field label="المسمى"><input name="title" maxLength={80} /></Field>
        <Field label="الهاتف"><input name="phone" maxLength={30} dir="ltr" /></Field><Field label="البريد"><input name="email" type="email" maxLength={120} dir="ltr" /></Field>
        <label className="row"><input type="checkbox" name="isPrimary" /> رئيسية</label><Button type="submit" variant="primary" loading={busy}>إضافة</Button></form></Card>}
      {mode === 'act' && <ActivityForm onClose={() => setMode('')} link={{ customerId: id }} />}
      <StatStrip label="ملخص" min={140}>
        <StatTile label="فرص مفتوحة" value={s.openOpps} sub={money(s.pipeline)} data-k="opps" /><StatTile label="المرجحة" value={money(s.weighted)} data-k="weighted" />
        <StatTile label="المكسوب" value={money(s.won)} tone="ok" data-k="won" /><StatTile label="شكاوى مفتوحة" value={s.openTickets} tone={s.breached ? 'crit' : ''} data-k="tickets" />
        <StatTile label="أنشطة معلقة" value={s.pendingActivities} data-k="acts" />
        {d.tradeInvoices && <StatTile label="رصيد فواتير التجارة" value={money(d.tradeInvoices.outstanding)} sub={`${d.tradeInvoices.count} فاتورة`} data-k="tradeinv" />}
        {d.invoices && <StatTile label="فواتير الوقود الصادرة" value={money(d.invoices.issued)} sub={`${d.invoices.count} فاتورة`} data-k="fuelinv" />}
      </StatStrip>
      <Facts title="الملف" items={[
        { k: 'التصنيف', v: p?.category ?? '—' }, { k: 'الدرجة', v: p?.grade ?? '—' }, { k: 'القطاع', v: p?.sector ?? '—' }, { k: 'المجموعة', v: p?.group ?? '—' }, { k: 'المنطقة', v: p?.region ?? '—' },
        { k: 'المصدر', v: p?.source ?? '—' }, { k: 'المسؤول', v: p?.owner ?? '—' }, { k: 'حد الائتمان', v: <span className="num">{money(p?.creditLimit)}</span> }, { k: 'المستلم', v: [d.customer.recipient, d.customer.recipientPhone].filter(Boolean).join(' · ') || '—' },
      ]} />
      <Card title="جهات الاتصال" flush>{d.contacts.length === 0 ? <EmptyState title="لا جهات اتصال." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.contacts} rowKey={c => c.id} columns={[
        { key: 'n', header: 'الاسم', sm: 'lead', render: c => <CellText strong main={c.name} sub={c.title} /> }, { key: 'p', header: 'الهاتف', render: c => <span className="num" dir="ltr">{c.phone ?? '—'}</span> },
        { key: 'e', header: 'البريد', render: c => c.email ?? '—' }, { key: 'r', header: '', render: c => c.isPrimary ? <Badge tone="info">رئيسية</Badge> : null }]} /></div>}</Card>
      <Card title="الفرص" flush>{d.opportunities.length === 0 ? <EmptyState title="لا فرص." /> : <div className="ds-list"><DataTable className="ds-table stack" rows={d.opportunities} rowKey={o => o.id} columns={oppCols.slice(0, 5).map(c => c.key === 't' ? { ...c, render: (o: Opp) => <Link to={`/crm/opportunities/${o.id}`}>{o.title}</Link> } : c)} /></div>}</Card>
      <ActivitiesCard rows={d.activities} />
      <Card title="الشكاوى" flush>{d.tickets.length === 0 ? <EmptyState title="لا شكاوى." /> : <ul className="trade-files">{d.tickets.map(t => <li key={t.id}><Link to={`/crm/tickets/${t.id}`}>{t.no} — {t.subject}</Link> <small>{t.statusLabel}{t.breached ? ' · متجاوزة' : ''}</small></li>)}</ul>}</Card>
      <div className="trade-groups">
        {list('عروض الأسعار', d.quotes?.map(x => ({ id: x.id, no: x.no, label: x.status })), i => `/quotes/${i}`)}
        {list('العقود', d.contracts?.map(x => ({ id: x.id, no: x.no, label: x.title })), i => `/contracts/${i}`)}
        {list('الطلبات', d.orders?.map(x => ({ id: x.id, no: x.no, label: x.status })), i => `/orders/${i}`)}
        {list('الرحلات', d.trips?.map(x => ({ id: x.id, no: x.no, label: x.status })), i => `/trips/${i}`)}
        {list('معاملات التخليص', d.customs?.map(x => ({ id: x.id, no: x.no, label: x.stageLabel ?? x.stage })), i => `/customs/txns/${i}`)}
        {list('الشحنات', d.shipping?.map(x => ({ id: x.id, no: x.no, label: x.statusLabel ?? x.status })), i => `/shipping/shipments/${i}`)}
      </div>
    </div>
  )
}

// ───────────── settings ─────────────

function Settings() {
  const q = useQuery({ queryKey: ['crm', 'settings'], queryFn: () => api<{ sla: { priority: string; label: string; hours: number }[]; stages: { stage: string; label: string; probability: number }[]; canEdit: boolean }>(`${API}/settings`) })
  const { busy, err, act } = useAct([['crm']])
  const d = q.data
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const { n } = formOf(e)
    act(() => api(`${API}/settings`, { method: 'PUT', body: JSON.stringify({ slaHours: Object.fromEntries(d!.sla.map(s => [s.priority, n(`sla.${s.priority}`)])), probabilities: Object.fromEntries(d!.stages.map(s => [s.stage, n(`p.${s.stage}`)])) }) }), 'حُفظت الإعدادات.')
  }
  return (
    <div className="ds-stack" data-page="crm-settings">
      <PageHeader title="إعدادات علاقات العملاء" crumbs={[{ label: 'علاقات العملاء', to: '/crm' }]} subtitle="مدة الحل لكل أولوية شكوى، والاحتمال الافتراضي لكل مرحلة فرصة." />
      {!d ? <Skeleton lines={6} h={16} /> : <form className="ds-stack" onSubmit={submit} aria-label="إعدادات CRM">
        <Card title="مدة الحل (ساعات)"><div className="sg-form">{d.sla.map(s => <Field key={s.priority} label={s.label}><input name={`sla.${s.priority}`} type="number" min={1} max={720} defaultValue={s.hours} disabled={!d.canEdit} /></Field>)}</div></Card>
        <Card title="احتمال المرحلة (%)"><div className="sg-form">{d.stages.map(s => <Field key={s.stage} label={s.label}><input name={`p.${s.stage}`} type="number" min={0} max={100} defaultValue={s.probability} disabled={!d.canEdit || s.stage === 'Won' || s.stage === 'Lost'} /></Field>)}</div></Card>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        {d.canEdit && <div><Button type="submit" variant="primary" loading={busy}>حفظ</Button></div>}
      </form>}
    </div>
  )
}

export { LEAD_LABEL, ACT_LABEL }
