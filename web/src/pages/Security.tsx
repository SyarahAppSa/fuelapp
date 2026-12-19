// «الأمان والجلسات»: my two-step verification, my signed-in devices, my password; for user administrators the accounts
// (enable / disable / end sessions / reset two-step) and the security event log.
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, KeyRound, LaptopMinimal, ListChecks, LogOut, ShieldAlert, ShieldCheck, Smartphone, UsersRound } from 'lucide-react'
import { api, can, ksa, post } from '../api'
import { useMe } from '../App'
import { Avatar, Badge, Button, CellText, Confirm, DataTable, DateCell, Field, ListCard, PageHeader, Pager, SearchInput, SideCard, SplitLayout, StatusTabs, Toolbar, type Column } from '../ds'
import { matches, usePaged } from './adminKit'

interface Session { id: string; client: string; ip?: string; userAgent?: string; createdAt: string; lastSeenAt: string; current: boolean }
interface MySec { mfaEnabled: boolean; mfaRequired: boolean; recoveryCodesLeft: number; lastLoginAt?: string; lastLoginIp?: string; passwordChangedAt: string }
interface UserRow { id: string; username: string; displayName: string; role: string; isActive: boolean; mfaEnabled: boolean; lockoutUntil?: string; lastLoginAt?: string }
interface SecEvent { at: string; action: string; severity: 'Low' | 'Medium' | 'High'; detail?: string; ip?: string; user?: string }

const sevTone = { Low: 'ok', Medium: 'warn', High: 'crit' } as const
const sevLabel = { Low: 'منخفض', Medium: 'متوسط', High: 'مرتفع' } as const
const ROLE: Record<string, string> = { Admin: 'مدير المنظومة', OpsSupervisor: 'مشرف تشغيل', Storekeeper: 'أمين مستودع', Driver: 'سائق', Viewer: 'اطلاع فقط', Custom: 'مخصص', Carrier: 'ناقل (بوابة)', Contractor: 'مقاول (بوابة)', Consultant: 'استشاري (بوابة)' }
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
  const [uq, setUq] = useState('')
  const [ust, setUst] = useState('')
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
    { key: 'l', header: 'آخر نشاط', render: x => <CellText main={<DateCell iso={x.lastSeenAt} />} sub={<>بدأت <span className="num">{ksa(x.createdAt).split(',')[0]}</span></>} /> },
    { key: 'a', header: '', render: x => !x.current && <Button size="sm" variant="quiet" icon={LogOut} onClick={() => run(`/api/me/sessions/${x.id}/revoke`, 'أُنهيت الجلسة.')}>إنهاء</Button> },
  ]
  const userCols: Column<UserRow>[] = [
    { key: 'u', header: 'المستخدم', sm: 'lead', render: u => <span className="adm-who"><Avatar name={u.displayName} size={30} /><CellText main={u.displayName} sub={<><span className="num">{u.username}</span> · {ROLE[u.role] ?? u.role}</>} strong /></span> },
    { key: 's', header: 'الحالة', render: u => { const locked = u.lockoutUntil && new Date(u.lockoutUntil) > new Date()
      return !u.isActive ? <Badge tone="muted" dot>معطّل</Badge> : locked ? <Badge tone="crit" dot>موقوف مؤقتًا</Badge> : <Badge tone="ok" dot>نشط</Badge> } },
    { key: 'm', header: 'التحقق بخطوتين', render: u => u.mfaEnabled ? <Badge tone="ok" icon={ShieldCheck}>مفعّل</Badge> : <span className="sub">—</span> },
    { key: 'l', header: 'آخر دخول', sm: 'hide', render: u => u.lastLoginAt ? <DateCell iso={u.lastLoginAt} /> : <span className="sub">—</span> },
    { key: 'a', header: 'إجراءات', sm: 'full', render: u => { const locked = u.lockoutUntil && new Date(u.lockoutUntil) > new Date()
      return <div className="adm-acts">
        {(locked || !u.isActive) && <Button size="sm" variant="ghost" onClick={() => run(`/api/users/${u.id}/enable`, 'فُعّل الحساب.')}>تفعيل</Button>}
        {u.isActive && u.id !== me?.id && <Button size="sm" variant="quiet" className="adm-danger" onClick={() => setAsk({ title: `تعطيل حساب ${u.displayName}؟`, text: 'لن يستطيع الدخول، وتُنهى كل جلساته فورًا. يمكن تفعيله لاحقًا.', path: `/api/users/${u.id}/disable`, okText: 'عُطّل الحساب وأُنهيت جلساته.', label: 'تعطيل' })}>تعطيل</Button>}
        <Button size="sm" variant="quiet" onClick={() => run(`/api/users/${u.id}/revoke-sessions`, 'أُنهيت جلسات المستخدم.')}>إنهاء الجلسات</Button>
        {me?.role === 'Admin' && u.mfaEnabled && <Button size="sm" variant="quiet" onClick={() => setAsk({ title: `إعادة ضبط التحقق بخطوتين لـ ${u.displayName}؟`, text: 'سيُطلب منه ربط تطبيق المصادقة من جديد عند الدخول التالي.', path: `/api/users/${u.id}/reset-mfa`, okText: 'أُعيد ضبط التحقق بخطوتين.', label: 'إعادة الضبط' })}>إعادة ضبط التحقق</Button>}
      </div> } },
  ]
  const locked = (u: UserRow) => !!u.lockoutUntil && new Date(u.lockoutUntil) > new Date()
  const ubase = users.data?.filter(u => matches(uq, u.displayName, u.username, ROLE[u.role]))
  const urows = ubase?.filter(u => ust === '' || (ust === 'active' ? u.isActive && !locked(u) : ust === 'disabled' ? !u.isActive : locked(u)))
  const upg = usePaged(urows, 15, uq + ust)
  const evRows = events.data?.filter(e => sev === 'all' || e.severity === sev)
  const epg = usePaged(evRows, 20, sev)
  const evN = (k: SecEvent['severity']) => events.data?.filter(e => e.severity === k).length ?? 0
  const eventCols: Column<SecEvent>[] = [
    { key: 't', header: 'الوقت', render: e => <DateCell iso={e.at} /> },
    { key: 'a', header: 'الحدث', sm: 'lead', render: e => <CellText main={e.action} sub={e.detail} mainNum /> },
    { key: 's', header: 'الخطورة', render: e => <Badge tone={sevTone[e.severity]} dot>{sevLabel[e.severity]}</Badge> },
    { key: 'u', header: 'المستخدم', render: e => <CellText main={e.user ?? '—'} sub={e.ip} subNum /> },
  ]
  const mfaTone = s?.mfaEnabled ? 'ok' : s?.mfaRequired ? 'crit' : 'warn'

  return (
    <>
      <PageHeader title="الأمان والجلسات" icon={ShieldCheck} subtitle="التحقق بخطوتين، والأجهزة المتصلة بحسابك، وكلمة المرور." />
      {msg && <div className={msg.ok ? 'okmsg' : 'err'} role="status" style={{ marginBottom: 14 }}>{msg.text}</div>}

      <section className="ds-card sec-me" aria-label="حالة حسابي">
        <div className={`sec-me-mfa t-${mfaTone}`}>
          <span className="sec-me-ic">{s?.mfaEnabled ? <ShieldCheck size={22} aria-hidden /> : <ShieldAlert size={22} aria-hidden />}</span>
          <span className="sec-me-t"><span className="sub">التحقق بخطوتين</span><b>{s ? (s.mfaEnabled ? 'مفعّل' : s.mfaRequired ? 'مطلوب' : 'غير مفعّل') : '—'}</b>
            <span className="sub">{s?.mfaEnabled ? 'تطبيق المصادقة مربوط بحسابك' : 'يُطلب عند الدخول التالي'}</span></span>
        </div>
        <dl className="sec-me-f">
          <div><dt><KeyRound size={14} aria-hidden />رموز الاسترداد</dt><dd className={s && s.mfaEnabled && s.recoveryCodesLeft < 3 ? 't-warn' : undefined}><span className="num">{s?.recoveryCodesLeft ?? '—'}</span> <small>متبقية</small></dd></div>
          <div><dt><Clock size={14} aria-hidden />آخر دخول</dt><dd><span className="num">{ksa(s?.lastLoginAt)}</span>{s?.lastLoginIp && <small className="num">{s.lastLoginIp}</small>}</dd></div>
          <div><dt><LaptopMinimal size={14} aria-hidden />الأجهزة المتصلة</dt><dd><span className="num">{sessions.data?.length ?? '—'}</span></dd></div>
          <div><dt><KeyRound size={14} aria-hidden />كلمة المرور</dt><dd><small>منذ</small> <span className="num">{s ? ksa(s.passwordChangedAt).split(',')[0] : '—'}</span></dd></div>
        </dl>
      </section>

      <SplitLayout className="adm-gap" main={
        <ListCard toolbar={<Toolbar end={(sessions.data?.length ?? 0) > 1 && <Button size="sm" variant="ghost" icon={LogOut} onClick={() => setAsk({ title: 'إنهاء كل الجلسات الأخرى؟', text: 'تُسجَّل الأجهزة الأخرى خروجًا فورًا ويبقى هذا الجهاز متصلًا.', path: '/api/me/sessions/revoke-others', okText: 'أُنهيت كل الجلسات الأخرى.', label: 'إنهاء الجلسات' })}>إنهاء كل الجلسات الأخرى</Button>}>
            <span className="ds-list-t"><LaptopMinimal size={17} aria-hidden />أجهزتي المتصلة <span className="ds-count num">{sessions.data?.length ?? 0}</span></span></Toolbar>}>
          <DataTable columns={sessionCols} rows={sessions.data} rowKey={x => x.id} loading={sessions.isLoading} error={sessions.error} empty="لا توجد جلسات." />
        </ListCard>}
        side={<SideCard title="تغيير كلمة المرور" icon={KeyRound} sub="تغييرها يُنهي جلساتك على الأجهزة الأخرى.">
          <form className="adm-form" onSubmit={changePassword}>
            <Field label="كلمة المرور الحالية"><input id="c" name="c" type="password" autoComplete="current-password" required maxLength={128} /></Field>
            <Field label="الجديدة" hint="10 أحرف على الأقل، وليست من الكلمات الشائعة."><input id="n" name="n" type="password" autoComplete="new-password" required minLength={10} maxLength={64} /></Field>
            <Field label="تأكيد الجديدة"><input id="n2" name="n2" type="password" autoComplete="new-password" required minLength={10} maxLength={64} /></Field>
            <Button type="submit" variant="primary" loading={act.isPending}>تغيير</Button>
          </form>
        </SideCard>} />

      {isUserAdmin && (
        <div className="ds-stack adm-gap">
          <h2 className="adm-h2"><UsersRound size={18} aria-hidden />إدارة الحسابات</h2>
          <ListCard className="sec-users"
            tabs={<StatusTabs label="حالة الحساب" value={ust} onChange={setUst} items={[
              { key: '', label: 'الكل', count: ubase?.length ?? '—' },
              { key: 'active', label: 'نشطة', count: ubase?.filter(u => u.isActive && !locked(u)).length ?? 0 },
              { key: 'locked', label: 'موقوفة مؤقتًا', count: ubase?.filter(locked).length ?? 0, tone: ubase?.some(locked) ? 'crit' : undefined, title: 'بعد محاولات دخول خاطئة' },
              { key: 'disabled', label: 'معطّلة', count: ubase?.filter(u => !u.isActive).length ?? 0 },
            ]} />}
            toolbar={<Toolbar end={<span className="sub"><b className="num">{urows?.length ?? 0}</b> حساب</span>}>
              <SearchInput value={uq} onChange={e => setUq(e.target.value)} placeholder="بحث بالاسم أو اسم المستخدم" aria-label="بحث في الحسابات" maxLength={60} /></Toolbar>}
            footer={upg.total > 0 && <Pager page={upg.page} size={upg.size} total={upg.total} onPage={upg.setPage} unit="حساب" />}>
            <DataTable columns={userCols} rows={upg.rows} rowKey={u => u.id} loading={users.isLoading} error={users.error} rowClass={u => locked(u) ? 'flag' : undefined} />
          </ListCard>
          <ListCard className="sec-events"
            tabs={<StatusTabs label="الخطورة" value={sev} onChange={setSev} items={[
              { key: 'all', label: 'الكل', count: events.data?.length ?? '—' }, { key: 'High', label: 'مرتفع', count: evN('High'), tone: evN('High') ? 'crit' : undefined },
              { key: 'Medium', label: 'متوسط', count: evN('Medium'), tone: evN('Medium') ? 'warn' : undefined }, { key: 'Low', label: 'منخفض', count: evN('Low') }]} />}
            toolbar={<Toolbar end={<span className="sub">آخر 100 حدث</span>}><span className="ds-list-t"><ListChecks size={17} aria-hidden />سجل الأحداث الأمنية</span></Toolbar>}
            footer={epg.total > 0 && <Pager page={epg.page} size={epg.size} total={epg.total} onPage={epg.setPage} unit="حدث" />}>
            <DataTable columns={eventCols} rows={epg.rows} rowKey={(e, i) => e.at + i} loading={events.isLoading} error={events.error} rowClass={e => e.severity === 'High' ? 'flag' : e.severity === 'Medium' ? 'warnrow' : undefined} empty="لا توجد أحداث." />
          </ListCard>
        </div>
      )}
      <Confirm open={!!ask} title={ask?.title ?? ''} text={ask?.text} confirmLabel={ask?.label} danger busy={act.isPending}
        onConfirm={() => ask && run(ask.path, ask.okText)} onCancel={() => setAsk(null)} />
    </>
  )
}
