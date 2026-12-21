// «المستخدمون والصلاحيات»: accounts, their role, and each section's level (بدون / اطلاع / تعديل), as a list, as a users × sections
// matrix, and in a side panel to edit one account's permissions.
import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Eye, KeyRound, Pencil, Plus, ShieldCheck, UserPlus, Users as UsersIcon } from 'lucide-react'
import { api, can, post } from '../api'
import { useMe } from '../App'
import { formData, useAction, useDrivers } from '../ui'
import { Avatar, Badge, Button, CellText, DataTable, DateCell, Drawer, EmptyState, Field, ListCard, PageHeader, Pager, SearchInput, SideCard, SplitLayout, StatusCell, StatusTabs, Tabs, Toolbar, useDebounced, ExportButton, filterText, type Column, type XField } from '../ds'
import { matches, usePaged } from './adminKit'
import { PortalScopeFields } from '../portal/UserScope'
import { isPortalRole } from '../portal/common'

type Level = 'None' | 'View' | 'Edit'
interface UserRow { id: string; username: string; displayName: string; role: string; driverId?: string; carrierId?: string; siteIds?: string[]; contractIds?: string[]; isActive: boolean; mfaEnabled: boolean; lastLoginAt?: string; permissions: { section: string; level: Level }[] }

const sections: [string, string][] = [['Ops', 'التشغيل والرحلات'], ['Moves', 'تقارير الحركة'], ['Approve', 'الاعتماد'], ['Assign', 'الإسناد'], ['Meters', 'العدادات'], ['Tracking', 'التتبع'],
  ['Custody', 'العهد وقطع الغيار'], ['VehicleFile', 'ملف المركبة'], ['Costs', 'التكاليف'], ['Master', 'البيانات الأساسية'], ['Users', 'المستخدمون'], ['Driver', 'تطبيق السائق'], ['Export', 'التصدير'], ['Attendance', 'الحضور والانصراف (للمشرفين)'], ['FillReports', 'تقارير التعبئة (مراجعة واعتماد)'], ['Documents', 'وثائق المركبات والسائقين'], ['Sites', 'المواقع والخزانات'], ['Sales', 'المبيعات والعقود'], ['EInvoicing', 'الفوترة الإلكترونية (فاتورة)'],
  ['Hr', 'الموارد البشرية (الملفات والإجازات والحضور)'], ['Payroll', 'الرواتب (اطلاع على المبالغ / إعداد)'], ['PayrollApprove', 'اعتماد الرواتب (اطلاع = مراجعة)'], ['PayrollPay', 'صرف الرواتب وملف البنك'],
  ['Accounting', 'المحاسبة (دفاتر وقيود وتقارير)'], ['AcctReview', 'مراجعة القيود'], ['AcctApprove', 'اعتماد القيود والمستندات المالية'], ['AcctPost', 'الترحيل والعكس'], ['AcctPay', 'القبض والصرف'], ['AcctClose', 'إقفال الفترات والإعدادات المالية'],
  ['Crm', 'علاقات العملاء'], ['Customs', 'التخليص الجمركي'], ['Shipping', 'الشحن الدولي'], ['Yards', 'ساحات التخزين'],
  ['PurchaseRequest', 'طلبات الشراء'], ['PurchaseApprove', 'اعتماد المشتريات'], ['Purchasing', 'المشتريات (المشتري)'], ['Receiving', 'استلام المشتريات'], ['Warehouses', 'المستودعات (أمين المستودع)'], ['StockApprove', 'اعتماد تسويات المخزون'], ['Maintenance', 'الصيانة']]
const secName = (s: string) => sections.find(x => x[0] === s)?.[1] ?? s
/** A short list for the users table: all sections, or the first three and how many more (the full list is in the title and the matrix). */
const brief = (ps: { section: string }[]) => ps.length >= sections.length ? 'كل الأقسام'
  : ps.slice(0, 3).map(p => secName(p.section).split(' (')[0]).join('، ') + (ps.length > 3 ? ` و${ps.length - 3} أخرى` : '')
/** Sections grouped the way the menu is, with a short name for the matrix header. */
const groups: [string, [string, string][]][] = [
  ['التشغيل', [['Ops', 'التشغيل'], ['Assign', 'الإسناد'], ['Approve', 'الاعتماد'], ['Moves', 'تقارير الحركة'], ['Tracking', 'التتبع'], ['Sites', 'المواقع'], ['FillReports', 'تقارير التعبئة']]],
  ['الأسطول', [['VehicleFile', 'ملف المركبة'], ['Documents', 'الوثائق'], ['Meters', 'العدادات'], ['Driver', 'تطبيق السائق']]],
  ['المبيعات والمال', [['Sales', 'المبيعات والعقود'], ['Custody', 'العهد'], ['Costs', 'التكاليف'], ['EInvoicing', 'الفوترة الإلكترونية'], ['Export', 'التصدير']]],
  ['المحاسبة', [['Accounting', 'المحاسبة'], ['AcctReview', 'المراجعة'], ['AcctApprove', 'الاعتماد المالي'], ['AcctPost', 'الترحيل'], ['AcctPay', 'القبض والصرف'], ['AcctClose', 'الإقفال']]],
  ['المشتريات والمستودعات', [['PurchaseRequest', 'طلب شراء'], ['PurchaseApprove', 'اعتماد الشراء'], ['Purchasing', 'المشتري'], ['Receiving', 'الاستلام'], ['Warehouses', 'المستودعات'], ['StockApprove', 'اعتماد التسويات'], ['Maintenance', 'الصيانة']]],
  ['الإدارة', [['Master', 'البيانات الأساسية'], ['Users', 'المستخدمون'], ['Attendance', 'الحضور']]],
  ['الموارد البشرية', [['Hr', 'الموارد البشرية'], ['Payroll', 'الرواتب'], ['PayrollApprove', 'اعتماد الرواتب'], ['PayrollPay', 'صرف الرواتب']]],
  ['التجارة واللوجستيات', [['Crm', 'علاقات العملاء'], ['Customs', 'التخليص'], ['Shipping', 'الشحن الدولي'], ['Yards', 'الساحات']]],
]
const roles: [string, string][] = [['Admin', 'مدير المنظومة'], ['OpsSupervisor', 'مشرف تشغيل'], ['Storekeeper', 'أمين مستودع'], ['Driver', 'سائق'], ['Viewer', 'اطلاع فقط'], ['Custom', 'مخصص'], ['Carrier', 'ناقل (بوابة)'], ['Contractor', 'مقاول (بوابة)'], ['Consultant', 'استشاري (بوابة)']]
const USER_X: XField[] = [{ path: 'displayName', label: 'الاسم' }, { path: 'username', label: 'اسم المستخدم' }, { path: 'role', label: 'الدور', map: Object.fromEntries(roles) },
  { path: 'isActive', label: 'نشط', type: 'bool' }, { path: 'mfaEnabled', label: 'التحقق بخطوتين', type: 'bool' }, { path: 'lastLoginAt', label: 'آخر دخول', type: 'datetime' },
  { path: 'permissions.length', label: 'أقسام بصلاحية', type: 'count' }, { path: 'permissions[].section', label: 'الأقسام', map: Object.fromEntries(sections) }]
const roleName = (r: string) => roles.find(x => x[0] === r)?.[1] ?? r
const LEVELS: [Level, string][] = [['None', 'بدون'], ['View', 'اطلاع'], ['Edit', 'تعديل']]
const levelOf = (u: UserRow, s: string): Level => u.permissions.find(p => p.section === s)?.level ?? 'None'

function LevelMark({ level }: { level: Level }) {
  if (level === 'Edit') return <span className="perm-mark edit" title="تعديل" aria-label="تعديل"><Pencil size={13} aria-hidden /></span>
  if (level === 'View') return <span className="perm-mark view" title="اطلاع" aria-label="اطلاع"><Eye size={13} aria-hidden /></span>
  return <span className="perm-mark none" aria-label="بدون">—</span>
}

/** Every rule here (no granting above your own level, only an Admin manages Admins) is enforced by the server too. */
export default function Users() {
  const { data: me } = useMe()
  const edit = can(me, 'Users', 'Edit')
  const act = useAction()
  const drivers = useDrivers()
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserRow[]>('/api/users') })
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [levels, setLevels] = useState<Record<string, Level>>({})
  const [view, setView] = useState('list')
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 250)
  const [status, setStatus] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  // portal accounts (ناقل / مقاول / استشاري): no permission grid, bound to a carrier, to sites or to project contracts instead
  const [newRole, setNewRole] = useState('Driver')
  const [scope, setScope] = useState<{ carrierId: string; siteIds: string[]; contractIds: string[] }>({ carrierId: '', siteIds: [], contractIds: [] })
  const scopeBody = (role: string) => role === 'Carrier' ? { carrierId: scope.carrierId || null, levels: {} } : role === 'Contractor' ? { siteIds: scope.siteIds, levels: {} } : role === 'Consultant' ? { contractIds: scope.contractIds, levels: {} } : {}

  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const b = formData(form)
    const portal = isPortalRole(String(b.role))
    if (portal) { delete b.driverId; delete b.carrierId; delete b.siteIds; delete b.contractIds }
    act.run(async () => {
      await post('/api/users', { ...b, levels: b.role === 'Custom' ? {} : undefined, ...scopeBody(String(b.role)) })
      form.reset(); setNewRole('Driver'); setScope({ carrierId: '', siteIds: [], contractIds: [] })
    }, portal ? 'أُنشئ حساب البوابة. سيُطلب منه تفعيل التحقق بخطوتين عند أول دخول.' : 'أُنشئ المستخدم. عند أول دخول لحسابات الإدارة سيُطلب تفعيل التحقق بخطوتين.')
  }
  function startEdit(u: UserRow) {
    setEditing(u)
    setLevels(Object.fromEntries(sections.map(([s]) => [s, levelOf(u, s)])))
    setScope({ carrierId: u.carrierId ?? '', siteIds: u.siteIds ?? [], contractIds: u.contractIds ?? [] })
  }
  function save() {
    if (!editing) return
    const body = isPortalRole(editing.role) ? { username: editing.username, displayName: editing.displayName, role: editing.role, driverId: null, ...scopeBody(editing.role) }
      : { username: editing.username, displayName: editing.displayName, role: editing.role, driverId: editing.driverId ?? null, levels }
    act.run(async () => { await api(`/api/users/${editing.id}/permissions`, { method: 'PUT', body: JSON.stringify(body) }); setEditing(null) }, 'حُفظت الصلاحيات.')
  }

  const all = users.data
  const roleOf = (u: UserRow) => roleFilter === '' || u.role === roleFilter
  const base = all?.filter(u => roleOf(u) && matches(dq, u.displayName, u.username, roleName(u.role)))
  const rows = base?.filter(u => status === '' || (status === 'active' ? u.isActive : status === 'disabled' ? !u.isActive : !u.mfaEnabled && u.role !== 'Driver'))
  const pg = usePaged(rows, 20, dq + status + roleFilter + view)
  const cnt = (f: (u: UserRow) => boolean) => base?.filter(f).length ?? 0
  const cols: Column<UserRow>[] = [
    { key: 'u', header: 'المستخدم', sm: 'lead', render: u => <span className="adm-who"><Avatar name={u.displayName} size={32} /><CellText main={u.displayName} sub={u.username} subNum strong /></span> },
    { key: 'r', header: 'الدور', render: u => <Badge tone={u.role === 'Admin' ? 'brand' : u.role === 'Driver' ? 'info' : 'neutral'}>{roleName(u.role)}</Badge> },
    { key: 'p', header: 'الصلاحيات', render: u => {
      const ed = u.permissions.filter(p => p.level === 'Edit'), vw = u.permissions.filter(p => p.level === 'View')
      return <div className="perm-sum" title={u.permissions.map(p => `${secName(p.section)}: ${p.level === 'Edit' ? 'تعديل' : 'اطلاع'}`).join(' · ')}>
        {ed.length > 0 && <span className="perm-line"><span className="perm-mark edit"><Pencil size={12} aria-hidden /></span><span className="perm-txt">{brief(ed)}</span></span>}
        {vw.length > 0 && <span className="perm-line sub"><span className="perm-mark view"><Eye size={12} aria-hidden /></span><span className="perm-txt">{brief(vw)}</span></span>}
        {ed.length + vw.length === 0 && <span className="sub">{u.role === 'Carrier' ? 'بوابة الناقل' : u.role === 'Contractor' ? `بوابة المقاول · ${u.siteIds?.length ?? 0} موقع` : u.role === 'Consultant' ? `بوابة الاستشاري · ${u.contractIds?.length ?? 0} عقد` : 'بدون صلاحيات'}</span>}
      </div> } },
    { key: 's', header: 'الحالة', sm: 'full', render: u => <StatusCell chip={u.isActive ? <Badge tone="ok" dot>نشط</Badge> : <Badge tone="muted" dot>معطّل</Badge>}
      reasons={[u.mfaEnabled ? 'التحقق بخطوتين مفعّل' : u.role === 'Driver' ? null : 'التحقق بخطوتين غير مفعّل']} tone={!u.mfaEnabled && u.role !== 'Driver' ? 'warn' : 'muted'} /> },
    { key: 'l', header: 'آخر دخول', sm: 'hide', render: u => u.lastLoginAt ? <DateCell iso={u.lastLoginAt} /> : <span className="sub">لم يدخل بعد</span> },
    ...(edit ? [{ key: 'a', header: <span className="sr">تعديل</span>, smLabel: 'تعديل', sm: 'hide' as const, render: (u: UserRow) => <Button size="sm" variant="ghost" icon={KeyRound} onClick={e => { e.stopPropagation(); startEdit(u) }}>تعديل الصلاحيات</Button> }] : []),
  ]
  const mrows = all?.filter(u => roleOf(u) && matches(dq, u.displayName, u.username))

  const createForm = edit && <SideCard title="إنشاء مستخدم" icon={UserPlus} id="new-user" sub="حسابات الإدارة تُطالَب بالتحقق بخطوتين عند أول دخول.">
    <form className="adm-form" onSubmit={create}>
      <Field label="اسم المستخدم *" hint="أحرف لاتينية وأرقام و . _ -"><input name="username" required pattern="[a-zA-Z0-9._\-]{3,32}" maxLength={32} dir="ltr" autoComplete="off" /></Field>
      <Field label="الاسم الظاهر *"><input name="displayName" required minLength={2} maxLength={80} /></Field>
      <Field label="كلمة المرور الأولى *" hint="10 أحرف على الأقل، وليست من الكلمات الشائعة."><input name="password" type="password" required minLength={10} maxLength={64} autoComplete="new-password" /></Field>
      <div className="adm-grid two">
        <Field label="الدور *"><select name="role" required value={newRole} onChange={e => setNewRole(e.target.value)}>{roles.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {!isPortalRole(newRole) && <Field label="ربط بسائق"><select name="driverId"><option value="">—</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
      </div>
      {isPortalRole(newRole) && <PortalScopeFields role={newRole} carrierId={scope.carrierId} siteIds={scope.siteIds} onCarrier={id => setScope({ ...scope, carrierId: id })} onSites={ids => setScope({ ...scope, siteIds: ids })} contractIds={scope.contractIds} onContracts={ids => setScope({ ...scope, contractIds: ids })} />}
      <Button type="submit" variant="primary" icon={Plus} loading={act.busy}>إنشاء مستخدم</Button>
    </form>
  </SideCard>

  const toolbar = <Toolbar end={<><span className="sub"><b className="num">{view === 'list' ? rows?.length ?? 0 : mrows?.length ?? 0}</b> حساب</span>
    <ExportButton title="المستخدمون والصلاحيات" path="/api/users" columns={USER_X} only={dq || status || roleFilter ? (view === 'list' ? rows : mrows)?.map(u => u.id) ?? [] : undefined}
      filters={filterText([['بحث', dq], ['الدور', roleFilter && roleName(roleFilter)], ['الحالة', status]])} /></>}>
    <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو اسم المستخدم" aria-label="تصفية المستخدمين" maxLength={60} />
    <select aria-label="الدور" value={roleFilter} data-empty={roleFilter ? undefined : ''} onChange={e => setRoleFilter(e.target.value)}><option value="">كل الأدوار</option>{roles.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
  </Toolbar>

  return (
    <>
      <PageHeader title="المستخدمون والصلاحيات" icon={UsersIcon} subtitle="الحسابات وأدوارها، وصلاحية كل قسم: بدون، اطلاع، أو تعديل. لا يمنح أحد صلاحية أعلى من صلاحيته."
        actions={<Button variant="quiet" icon={ShieldCheck} to="/security">الأمان والجلسات</Button>} />
      {!editing && act.banner}
      <div className="adm-pagetabs"><Tabs label="طريقة العرض" value={view} onChange={setView} items={[{ key: 'list', label: 'المستخدمون', count: all?.length }, { key: 'matrix', label: 'مصفوفة الصلاحيات' }]} /></div>
      {view === 'list' ? (
        <SplitLayout side={createForm} main={
          <ListCard className="usr-list"
            tabs={<StatusTabs label="حالة الحساب" value={status} onChange={setStatus} items={[
              { key: '', label: 'الكل', count: base?.length ?? '—' },
              { key: 'active', label: 'نشطة', count: cnt(u => u.isActive) },
              { key: 'disabled', label: 'معطّلة', count: cnt(u => !u.isActive), tone: cnt(u => !u.isActive) ? 'warn' : undefined },
              { key: 'nomfa', label: 'بلا تحقق بخطوتين', count: cnt(u => !u.mfaEnabled && u.role !== 'Driver'), tone: cnt(u => !u.mfaEnabled && u.role !== 'Driver') ? 'warn' : undefined, title: 'حسابات الإدارة التي لم تفعّل التحقق بخطوتين' },
            ]} />}
            toolbar={toolbar}
            footer={<>{pg.total > 0 && <Pager page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} unit="حساب" />}</>}>
            <DataTable className="usr-table" columns={cols} rows={pg.rows} rowKey={u => u.id} loading={users.isLoading} error={users.error} onRowClick={edit ? startEdit : undefined}
              rowClass={u => u.isActive ? undefined : 'usr-off'} rowAttrs={u => ({ 'data-user': u.username })} empty={<EmptyState icon={UsersIcon} title="لا يوجد مستخدمون مطابقون." />} />
            <div className="ds-list-note sub">التعطيل، وإنهاء الجلسات، وإعادة ضبط التحقق بخطوتين: من صفحة «الأمان والجلسات».</div>
          </ListCard>} />
      ) : (
        <ListCard className="perm-card" toolbar={<Toolbar end={<span className="perm-legend sub"><LevelMark level="Edit" /> تعديل <LevelMark level="View" /> اطلاع <LevelMark level="None" /> بدون</span>}>
            <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم" aria-label="تصفية المصفوفة" maxLength={60} />
            <select aria-label="الدور" value={roleFilter} data-empty={roleFilter ? undefined : ''} onChange={e => setRoleFilter(e.target.value)}><option value="">كل الأدوار</option>{roles.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </Toolbar>}>
          <div className="perm-matrix-w">
            <table className="perm-matrix">
              <thead>
                <tr><th rowSpan={2} className="perm-user">المستخدم</th>{groups.map(([g, ss], gi) => <th key={g} colSpan={ss.length} className={`perm-g g${gi}`}>{g}</th>)}</tr>
                <tr>{groups.flatMap(([g, ss], gi) => ss.map(([s, short], i) => <th key={s} className={`perm-h g${gi}${i === 0 ? ' gs' : ''}`} title={secName(s)} data-group={g}><span>{short}</span></th>))}</tr>
              </thead>
              <tbody>{mrows?.map(u => (
                <tr key={u.id} className={edit ? 'click' : undefined} onClick={edit ? () => startEdit(u) : undefined}>
                  <td className="perm-user"><span className="adm-who"><Avatar name={u.displayName} size={28} /><span><b>{u.displayName}</b><span className="sub">{roleName(u.role)}{!u.isActive && ' · معطّل'}</span></span></span></td>
                  {groups.flatMap(([, ss], gi) => ss.map(([s], i) => <td key={s} className={`perm-c g${gi}${i === 0 ? ' gs' : ''}`}><LevelMark level={levelOf(u, s)} /></td>))}
                </tr>))}</tbody>
            </table>
          </div>
          {/* phones: one compact card per user (the grid needs a wide screen) */}
          <ul className="perm-cards">{mrows?.map(u => {
            const ed = u.permissions.filter(p => p.level === 'Edit').length, vw = u.permissions.filter(p => p.level === 'View').length
            return <li key={u.id}><button type="button" disabled={!edit} onClick={() => startEdit(u)}>
              <Avatar name={u.displayName} size={32} /><span className="perm-cards-t"><b>{u.displayName}</b><span className="sub">{roleName(u.role)}</span></span>
              <span className="perm-cards-n"><span className="perm-mark edit"><Pencil size={12} aria-hidden /></span><b className="num">{ed}</b><span className="perm-mark view"><Eye size={12} aria-hidden /></span><b className="num">{vw}</b></span>
            </button></li> })}</ul>
        </ListCard>
      )}

      <Drawer open={!!editing} onClose={() => setEditing(null)} width={620} title={`صلاحيات ${editing?.displayName ?? ''}`}
        footer={<><Button variant="primary" onClick={save} loading={act.busy}>حفظ</Button><Button onClick={() => setEditing(null)}>إلغاء</Button></>}>
        {editing && <>
          {act.banner}
          <div className="perm-who"><Avatar name={editing.displayName} size={40} /><div><b>{editing.displayName}</b><div className="sub"><span className="num">{editing.username}</span> · {roleName(editing.role)}</div></div>
            <span className="perm-who-n sub"><span className="perm-mark edit"><Pencil size={12} aria-hidden /></span><b className="num">{Object.values(levels).filter(l => l === 'Edit').length}</b> تعديل · <span className="perm-mark view"><Eye size={12} aria-hidden /></span><b className="num">{Object.values(levels).filter(l => l === 'View').length}</b> اطلاع</span></div>
          {isPortalRole(editing.role) ? <>
            <div className="sub" style={{ margin: '12px 0' }}>حساب بوابة: لا يحمل صلاحيات المكتب، ويرى ما يخص {editing.role === 'Carrier' ? 'الناقل المرتبط به' : 'المواقع المرتبطة به'} فقط.</div>
            <PortalScopeFields role={editing.role} carrierId={scope.carrierId} siteIds={scope.siteIds} onCarrier={id => setScope({ ...scope, carrierId: id })} onSites={ids => setScope({ ...scope, siteIds: ids })} contractIds={scope.contractIds} onContracts={ids => setScope({ ...scope, contractIds: ids })} />
          </> : groups.map(([g, ss]) => (
            <section key={g} className="perm-group">
              <div className="perm-group-h"><h3>{g}</h3>
                <span className="perm-all">الكل: {LEVELS.map(([l, t]) => <button key={l} type="button" className="btn quiet sm" onClick={() => setLevels({ ...levels, ...Object.fromEntries(ss.map(([s]) => [s, l])) })}>{t}</button>)}</span></div>
              {ss.map(([s]) => { const label = secName(s); return (
                <div key={s} className="perm-row">
                  <span className="perm-name">{label}</span>
                  <div className="perm-seg" role="radiogroup" aria-label={label}>
                    {LEVELS.map(([l, t]) => <label key={l} className={`lv-${l}${levels[s] === l ? ' on' : ''}`}>
                      <input type="radio" className="sr" aria-label={`${label}: ${l}`} name={`lv-${s}`} checked={levels[s] === l} onChange={() => setLevels({ ...levels, [s]: l })} />{t}</label>)}
                  </div>
                </div>) })}
            </section>))}
        </>}
      </Drawer>
    </>
  )
}
