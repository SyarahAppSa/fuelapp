// «المستخدمون والصلاحيات»: accounts, their role, and each section's level (بدون / اطلاع / تعديل), as a list, as a users × sections
// matrix, and in a side panel to edit one account's permissions.
import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Eye, KeyRound, Pencil, Plus, ShieldCheck, UserPlus, Users as UsersIcon, UserRoundCheck, UserX } from 'lucide-react'
import { api, can, ksa, post } from '../api'
import { useMe } from '../App'
import { formData, useAction, useDrivers } from '../ui'
import { Avatar, Badge, Button, Card, DataTable, Drawer, Field, PageHeader, SearchInput, StatStrip, StatTile, Tabs, type Column } from '../ds'
import { Count, matches } from './adminKit'

type Level = 'None' | 'View' | 'Edit'
interface UserRow { id: string; username: string; displayName: string; role: string; driverId?: string; isActive: boolean; mfaEnabled: boolean; lastLoginAt?: string; permissions: { section: string; level: Level }[] }

const sections: [string, string][] = [['Ops', 'التشغيل والرحلات'], ['Moves', 'تقارير الحركة'], ['Approve', 'الاعتماد'], ['Assign', 'الإسناد'], ['Meters', 'العدادات'], ['Tracking', 'التتبع'],
  ['Custody', 'العهد وقطع الغيار'], ['VehicleFile', 'ملف المركبة'], ['Costs', 'التكاليف'], ['Master', 'البيانات الأساسية'], ['Users', 'المستخدمون'], ['Driver', 'تطبيق السائق'], ['Export', 'التصدير'], ['Attendance', 'الحضور والانصراف (للمشرفين)'], ['FillReports', 'تقارير التعبئة (مراجعة واعتماد)'], ['Documents', 'وثائق المركبات والسائقين'], ['Sites', 'المواقع والخزانات']]
const secName = (s: string) => sections.find(x => x[0] === s)?.[1] ?? s
/** A short list for the users table: all sections, or the first three and how many more (the full list is in the title and the matrix). */
const brief = (ps: { section: string }[]) => ps.length >= sections.length ? 'كل الأقسام'
  : ps.slice(0, 3).map(p => secName(p.section).split(' (')[0]).join('، ') + (ps.length > 3 ? ` و${ps.length - 3} أخرى` : '')
/** Sections grouped the way the menu is, with a short name for the matrix header. */
const groups: [string, [string, string][]][] = [
  ['التشغيل', [['Ops', 'التشغيل'], ['Assign', 'الإسناد'], ['Approve', 'الاعتماد'], ['Moves', 'تقارير الحركة'], ['Tracking', 'التتبع'], ['Sites', 'المواقع'], ['FillReports', 'تقارير التعبئة']]],
  ['الأسطول', [['VehicleFile', 'ملف المركبة'], ['Documents', 'الوثائق'], ['Meters', 'العدادات'], ['Driver', 'تطبيق السائق']]],
  ['المخزون والمال', [['Custody', 'العهد'], ['Costs', 'التكاليف'], ['Export', 'التصدير']]],
  ['الإدارة', [['Master', 'البيانات الأساسية'], ['Users', 'المستخدمون'], ['Attendance', 'الحضور']]],
]
const roles: [string, string][] = [['Admin', 'مدير المنظومة'], ['OpsSupervisor', 'مشرف تشغيل'], ['Storekeeper', 'أمين مستودع'], ['Driver', 'سائق'], ['Viewer', 'اطلاع فقط'], ['Custom', 'مخصص']]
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

  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const b = formData(form)
    act.run(async () => { await post('/api/users', { ...b, levels: b.role === 'Custom' ? {} : undefined }); form.reset() }, 'أُنشئ المستخدم. عند أول دخول لحسابات الإدارة سيُطلب تفعيل التحقق بخطوتين.')
  }
  function startEdit(u: UserRow) {
    setEditing(u)
    setLevels(Object.fromEntries(sections.map(([s]) => [s, levelOf(u, s)])))
  }
  function save() {
    if (!editing) return
    const body = { username: editing.username, displayName: editing.displayName, role: editing.role, driverId: editing.driverId ?? null, levels }
    act.run(async () => { await api(`/api/users/${editing.id}/permissions`, { method: 'PUT', body: JSON.stringify(body) }); setEditing(null) }, 'حُفظت الصلاحيات.')
  }

  const all = users.data
  const rows = all?.filter(u => matches(q, u.displayName, u.username, roleName(u.role)))
  const cols: Column<UserRow>[] = [
    { key: 'u', header: 'المستخدم', sm: 'lead', render: u => <span className="adm-who"><Avatar name={u.displayName} size={32} /><span><b>{u.displayName}</b><span className="sub num">{u.username}</span></span></span> },
    { key: 'r', header: 'الدور', render: u => <Badge tone={u.role === 'Admin' ? 'brand' : u.role === 'Driver' ? 'info' : 'neutral'}>{roleName(u.role)}</Badge> },
    { key: 's', header: 'الحالة', render: u => u.isActive ? <Badge tone="ok" dot>نشط</Badge> : <Badge tone="muted" dot>معطّل</Badge> },
    { key: 'm', header: 'التحقق بخطوتين', render: u => u.mfaEnabled ? <Badge tone="ok" icon={ShieldCheck}>مفعّل</Badge> : <span className="sub">—</span> },
    { key: 'l', header: 'آخر دخول', render: u => <span className="num">{ksa(u.lastLoginAt)}</span> },
    { key: 'p', header: 'الصلاحيات', wrap: true, render: u => {
      const ed = u.permissions.filter(p => p.level === 'Edit'), vw = u.permissions.filter(p => p.level === 'View')
      return <div className="perm-sum" title={u.permissions.map(p => `${secName(p.section)}: ${p.level === 'Edit' ? 'تعديل' : 'اطلاع'}`).join(' · ')}>
        {ed.length > 0 && <span className="perm-line"><span className="perm-mark edit"><Pencil size={12} aria-hidden /></span>{brief(ed)}</span>}
        {vw.length > 0 && <span className="perm-line sub"><span className="perm-mark view"><Eye size={12} aria-hidden /></span>{brief(vw)}</span>}
        {ed.length + vw.length === 0 && <span className="sub">بدون صلاحيات</span>}
      </div> } },
    ...(edit ? [{ key: 'a', header: '', render: (u: UserRow) => <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => startEdit(u)}>تعديل الصلاحيات</Button> }] : []),
  ]

  return (
    <>
      <PageHeader title="المستخدمون والصلاحيات" icon={UsersIcon} subtitle="الحسابات وأدوارها، وصلاحية كل قسم: بدون، اطلاع، أو تعديل. لا يمنح أحد صلاحية أعلى من صلاحيته." />
      {all && <StatStrip min={170} label="ملخص الحسابات">
        <StatTile compact icon={UsersIcon} label="كل الحسابات" value={all.length} />
        <StatTile compact icon={UserRoundCheck} tone="ok" label="نشطة" value={all.filter(u => u.isActive).length} />
        <StatTile compact icon={UserX} label="معطّلة" value={all.filter(u => !u.isActive).length} />
        <StatTile compact icon={ShieldCheck} tone="info" label="التحقق بخطوتين مفعّل" value={all.filter(u => u.mfaEnabled).length} sub={`من ${all.length}`} />
      </StatStrip>}
      <div className="adm-body">
        {!editing && act.banner}
        <Tabs label="طريقة العرض" value={view} onChange={setView} items={[{ key: 'list', label: 'المستخدمون', count: all?.length }, { key: 'matrix', label: 'مصفوفة الصلاحيات' }]} />
        {view === 'list' ? (
          <div className={`adm-split${edit ? '' : ' solo'}`}>
            <Card flush title="المستخدمون" icon={UsersIcon} actions={<><SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو المستخدم" aria-label="تصفية المستخدمين" maxLength={60} /><Count n={rows?.length} unit="حساب" /></>}
              footer={<span className="sub">التعطيل، وإنهاء الجلسات، وإعادة ضبط التحقق بخطوتين: من صفحة «الأمان والجلسات».</span>}>
              <DataTable columns={cols} rows={rows} rowKey={u => u.id} loading={users.isLoading} error={users.error} empty="لا يوجد مستخدمون." />
            </Card>
            {edit && <Card title="إنشاء مستخدم" icon={UserPlus} className="adm-side" sub="حسابات الإدارة تُطالَب بالتحقق بخطوتين عند أول دخول.">
              <form className="adm-form" onSubmit={create}>
                <div className="adm-grid one">
                  <Field label="اسم المستخدم *"><input name="username" required pattern="[a-zA-Z0-9._\-]{3,32}" maxLength={32} dir="ltr" autoComplete="off" /></Field>
                  <Field label="الاسم الظاهر *"><input name="displayName" required minLength={2} maxLength={80} /></Field>
                  <Field label="كلمة المرور الأولى *" hint="10 أحرف على الأقل، وليست من الكلمات الشائعة."><input name="password" type="password" required minLength={10} maxLength={64} autoComplete="new-password" /></Field>
                  <Field label="الدور *"><select name="role" required defaultValue="Driver">{roles.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                  <Field label="ربط بسائق (لحسابات السائقين)"><select name="driverId"><option value="">—</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
                </div>
                <div className="adm-actions"><Button type="submit" variant="primary" icon={Plus} loading={act.busy}>إنشاء مستخدم</Button></div>
              </form>
            </Card>}
          </div>
        ) : (
          <Card flush title="مصفوفة الصلاحيات" icon={KeyRound} actions={<span className="perm-legend sub"><LevelMark level="Edit" /> تعديل <LevelMark level="View" /> اطلاع <LevelMark level="None" /> بدون</span>}>
            <div className="tblw perm-matrix-w">
              <table className="perm-matrix">
                <thead>
                  <tr><th rowSpan={2} className="perm-user">المستخدم</th>{groups.map(([g, ss]) => <th key={g} colSpan={ss.length} className="perm-g">{g}</th>)}</tr>
                  <tr>{groups.flatMap(([g, ss]) => ss.map(([s, short], i) => <th key={s} className={`perm-h${i === 0 ? ' gs' : ''}`} title={secName(s)} data-group={g}>{short}</th>))}</tr>
                </thead>
                <tbody>{all?.map(u => (
                  <tr key={u.id} className={edit ? 'click' : undefined} onClick={edit ? () => startEdit(u) : undefined}>
                    <td className="perm-user"><b>{u.displayName}</b><span className="sub">{roleName(u.role)}{!u.isActive && ' · معطّل'}</span></td>
                    {groups.flatMap(([, ss]) => ss.map(([s], i) => <td key={s} className={`perm-c${i === 0 ? ' gs' : ''}`}><LevelMark level={levelOf(u, s)} /></td>))}
                  </tr>))}</tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      <Drawer open={!!editing} onClose={() => setEditing(null)} width={620} title={`صلاحيات ${editing?.displayName ?? ''}`}
        footer={<><Button variant="primary" onClick={save} loading={act.busy}>حفظ</Button><Button onClick={() => setEditing(null)}>إلغاء</Button></>}>
        {editing && <>
          {act.banner}
          <div className="row"><Avatar name={editing.displayName} size={40} /><div><b>{editing.displayName}</b><div className="sub num">{editing.username} · {roleName(editing.role)}</div></div></div>
          {groups.map(([g, ss]) => (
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
