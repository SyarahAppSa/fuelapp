// «الأمان والجلسات»: my two-step verification, my signed-in devices, my password; for user administrators the accounts
// (enable / disable / end sessions / reset two-step) and the security event log.
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, KeyRound, LaptopMinimal, ListChecks, LogOut, ShieldAlert, ShieldCheck, Smartphone, UsersRound } from 'lucide-react'
import { api, can, ksa, post } from '../api'
import { useMe } from '../App'
import { Avatar, Badge, Button, Card, Confirm, DataTable, Field, PageHeader, StatStrip, StatTile, Tabs, type Column } from '../ds'
import { Count } from './adminKit'

interface Session { id: string; client: string; ip?: string; userAgent?: string; createdAt: string; lastSeenAt: string; current: boolean }
interface MySec { mfaEnabled: boolean; mfaRequired: boolean; recoveryCodesLeft: number; lastLoginAt?: string; lastLoginIp?: string; passwordChangedAt: string }
interface UserRow { id: string; username: string; displayName: string; role: string; isActive: boolean; mfaEnabled: boolean; lockoutUntil?: string; lastLoginAt?: string }
interface SecEvent { at: string; action: string; severity: 'Low' | 'Medium' | 'High'; detail?: string; ip?: string; user?: string }

const sevTone = { Low: 'ok', Medium: 'warn', High: 'crit' } as const
const sevLabel = { Low: 'منخفض', Medium: 'متوسط', High: 'مرتفع' } as const
const ROLE: Record<string, string> = { Admin: 'مدير المنظومة', OpsSupervisor: 'مشرف تشغيل', Storekeeper: 'أمين مستودع', Driver: 'سائق', Viewer: 'اطلاع فقط', Custom: 'مخصص' }
type Ask = { title: string; text: string; path: string; okText: string; label: string }

export default function Security() {
  const { data: me } = useMe()
  const qc = useQueryClient()
  const sec = useQuery({ queryKey: ['mysec'], queryFn: () => api<MySec>('/api/me/security') })
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<Session[]>('/api/me/sessions') })
  const isUserAdmin = can(me, 'Users')
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserRow[]>('/api/users'), enabled: isUserAdmin })
  const events = useQuery({ queryKey: ['secevents'], queryFn: () => api<SecEvent[]>('/api/security/events?take=100'), enabled: isUserAdmin })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [sev, setSev] = useState('all')
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; okText: string }) => post(path, body),
    onSuccess: (_d, v) => { setMsg({ ok: true, text: v.okText }); setAsk(null); qc.invalidateQueries() },
    onError: (e) => { setMsg({ ok: false, text: (e as Error).message }); setAsk(null) },
  })
  const run = (path: string, okText: string) => act.mutate({ path, okText })

  function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    if (f.get('n') !== f.get('n2')) { setMsg({ ok: false, text: 'كلمتا المرور الجديدتان غير متطابقتين.' }); return }
    act.mutate({ path: '/api/me/password', body: { currentPassword: f.get('c'), newPassword: f.get('n') }, okText: 'تم تغيير كلمة المرور وإنهاء جلساتك الأخرى.' })
    e.currentTarget.reset()
  }

  const s = sec.data
  const sessionCols: Column<Session>[] = [
    { key: 'd', header: 'الجهاز', sm: 'lead', wrap: true, render: x => <span className="adm-who"><span className="adm-dev">{x.client === 'web' ? <LaptopMinimal size={17} aria-hidden /> : <Smartphone size={17} aria-hidden />}</span>
      <span><b>{x.client === 'web' ? 'متصفح' : 'تطبيق الجوال'}</b>{x.current && <Badge tone="ok" dot className="adm-ms">هذا الجهاز</Badge>}<span className="sub adm-ua">{x.userAgent?.slice(0, 70)}</span></span></span> },
    { key: 'ip', header: 'عنوان IP', render: x => <span className="num">{x.ip}</span> },
    { key: 'c', header: 'بدأت', render: x => <span className="num">{ksa(x.createdAt)}</span> },
    { key: 'l', header: 'آخر نشاط', render: x => <span className="num">{ksa(x.lastSeenAt)}</span> },
    { key: 'a', header: '', render: x => !x.current && <Button size="sm" variant="quiet" icon={LogOut} onClick={() => run(`/api/me/sessions/${x.id}/revoke`, 'أُنهيت الجلسة.')}>إنهاء</Button> },
  ]
  const userCols: Column<UserRow>[] = [
    { key: 'u', header: 'المستخدم', sm: 'lead', render: u => <span className="adm-who"><Avatar name={u.displayName} size={30} /><span><b>{u.displayName}</b><span className="sub num">{u.username}</span></span></span> },
    { key: 'r', header: 'الدور', render: u => ROLE[u.role] ?? u.role },
    { key: 's', header: 'الحالة', render: u => { const locked = u.lockoutUntil && new Date(u.lockoutUntil) > new Date()
      return !u.isActive ? <Badge tone="muted" dot>معطّل</Badge> : locked ? <Badge tone="crit" dot>موقوف مؤقتًا</Badge> : <Badge tone="ok" dot>نشط</Badge> } },
    { key: 'm', header: 'التحقق بخطوتين', render: u => u.mfaEnabled ? <Badge tone="ok" icon={ShieldCheck}>مفعّل</Badge> : <span className="sub">—</span> },
    { key: 'l', header: 'آخر دخول', render: u => <span className="num">{ksa(u.lastLoginAt)}</span> },
    { key: 'a', header: 'إجراءات', render: u => { const locked = u.lockoutUntil && new Date(u.lockoutUntil) > new Date()
      return <div className="adm-acts">
        {(locked || !u.isActive) && <Button size="sm" variant="ghost" onClick={() => run(`/api/users/${u.id}/enable`, 'فُعّل الحساب.')}>تفعيل</Button>}
        {u.isActive && u.id !== me?.id && <Button size="sm" variant="quiet" className="adm-danger" onClick={() => setAsk({ title: `تعطيل حساب ${u.displayName}؟`, text: 'لن يستطيع الدخول، وتُنهى كل جلساته فورًا. يمكن تفعيله لاحقًا.', path: `/api/users/${u.id}/disable`, okText: 'عُطّل الحساب وأُنهيت جلساته.', label: 'تعطيل' })}>تعطيل</Button>}
        <Button size="sm" variant="quiet" onClick={() => run(`/api/users/${u.id}/revoke-sessions`, 'أُنهيت جلسات المستخدم.')}>إنهاء الجلسات</Button>
        {me?.role === 'Admin' && u.mfaEnabled && <Button size="sm" variant="quiet" onClick={() => setAsk({ title: `إعادة ضبط التحقق بخطوتين لـ ${u.displayName}؟`, text: 'سيُطلب منه ربط تطبيق المصادقة من جديد عند الدخول التالي.', path: `/api/users/${u.id}/reset-mfa`, okText: 'أُعيد ضبط التحقق بخطوتين.', label: 'إعادة الضبط' })}>إعادة ضبط التحقق</Button>}
      </div> } },
  ]
  const evRows = events.data?.filter(e => sev === 'all' || e.severity === sev)
  const eventCols: Column<SecEvent>[] = [
    { key: 't', header: 'الوقت', render: e => <span className="num">{ksa(e.at)}</span> },
    { key: 's', header: 'الخطورة', render: e => <Badge tone={sevTone[e.severity]} dot>{sevLabel[e.severity]}</Badge> },
    { key: 'a', header: 'الحدث', sm: 'lead', render: e => <span className="num">{e.action}</span> },
    { key: 'u', header: 'المستخدم', render: e => e.user ?? '—' },
    { key: 'ip', header: 'IP', render: e => <span className="num">{e.ip}</span> },
    { key: 'd', header: 'التفاصيل', wrap: true, render: e => e.detail },
  ]

  return (
    <>
      <PageHeader title="الأمان والجلسات" icon={ShieldCheck} subtitle="التحقق بخطوتين، والأجهزة المتصلة بحسابك، وكلمة المرور." />
      {msg && <div className={msg.ok ? 'okmsg' : 'err'} role="status" style={{ marginBottom: 14 }}>{msg.text}</div>}

      <StatStrip min={200} label="حالة حسابي">
        <StatTile icon={s?.mfaEnabled ? ShieldCheck : ShieldAlert} tone={s?.mfaEnabled ? 'ok' : s?.mfaRequired ? 'crit' : 'warn'} label="التحقق بخطوتين"
          value={<span className="adm-tv">{s?.mfaEnabled ? 'مفعّل' : s?.mfaRequired ? 'مطلوب' : 'غير مفعّل'}</span>} sub={s?.mfaEnabled ? 'تطبيق المصادقة مربوط' : 'يُطلب عند الدخول'} />
        <StatTile icon={KeyRound} tone={s && s.mfaEnabled && s.recoveryCodesLeft < 3 ? 'warn' : ''} label="رموز الاسترداد المتبقية" value={s?.recoveryCodesLeft ?? '—'} sub="كل رمز يعمل مرة واحدة" />
        <StatTile icon={Clock} label="آخر دخول" value={<span className="adm-tv num">{ksa(s?.lastLoginAt)}</span>} sub={s?.lastLoginIp && <span className="num">{s.lastLoginIp}</span>} />
        <StatTile icon={LaptopMinimal} label="الأجهزة المتصلة" value={sessions.data?.length ?? '—'} sub={`كلمة المرور منذ ${s ? ksa(s.passwordChangedAt).split(',')[0] : '—'}`} />
      </StatStrip>

      <div className="ds-grid-main adm-gap adm-wide">
        <Card flush title="أجهزتي المتصلة" icon={LaptopMinimal}
          actions={(sessions.data?.length ?? 0) > 1 && <Button size="sm" variant="ghost" icon={LogOut} onClick={() => setAsk({ title: 'إنهاء كل الجلسات الأخرى؟', text: 'تُسجَّل الأجهزة الأخرى خروجًا فورًا ويبقى هذا الجهاز متصلًا.', path: '/api/me/sessions/revoke-others', okText: 'أُنهيت كل الجلسات الأخرى.', label: 'إنهاء الجلسات' })}>إنهاء كل الجلسات الأخرى</Button>}>
          <DataTable columns={sessionCols} rows={sessions.data} rowKey={x => x.id} loading={sessions.isLoading} error={sessions.error} empty="لا توجد جلسات." />
        </Card>
        <Card title="تغيير كلمة المرور" icon={KeyRound} sub="تغييرها يُنهي جلساتك على الأجهزة الأخرى.">
          <form className="adm-form" onSubmit={changePassword}>
            <div className="adm-grid one">
              <Field label="كلمة المرور الحالية"><input id="c" name="c" type="password" autoComplete="current-password" required maxLength={128} /></Field>
              <Field label="الجديدة" hint="10 أحرف على الأقل"><input id="n" name="n" type="password" autoComplete="new-password" required minLength={10} maxLength={64} /></Field>
              <Field label="تأكيد الجديدة"><input id="n2" name="n2" type="password" autoComplete="new-password" required minLength={10} maxLength={64} /></Field>
            </div>
            <div className="adm-actions"><Button type="submit" variant="primary" loading={act.isPending}>تغيير</Button></div>
          </form>
        </Card>
      </div>

      {isUserAdmin && (
        <div className="ds-stack adm-gap">
          <Card flush title="حسابات المستخدمين" icon={UsersRound} actions={<Count n={users.data?.length} unit="حساب" />}>
            <DataTable columns={userCols} rows={users.data} rowKey={u => u.id} loading={users.isLoading} error={users.error} />
          </Card>
          <Card flush title="سجل الأحداث الأمنية" icon={ListChecks}
            actions={<Tabs variant="seg" label="الخطورة" value={sev} onChange={setSev} items={[{ key: 'all', label: 'الكل' }, { key: 'High', label: 'مرتفع', count: events.data?.filter(e => e.severity === 'High').length, crit: true }, { key: 'Medium', label: 'متوسط' }, { key: 'Low', label: 'منخفض' }]} />}>
            <DataTable columns={eventCols} rows={evRows} rowKey={(e, i) => e.at + i} loading={events.isLoading} error={events.error} empty="لا توجد أحداث." />
          </Card>
        </div>
      )}
      <Confirm open={!!ask} title={ask?.title ?? ''} text={ask?.text} confirmLabel={ask?.label} danger busy={act.isPending}
        onConfirm={() => ask && run(ask.path, ask.okText)} onCancel={() => setAsk(null)} />
    </>
  )
}
