// «الحضور والانصراف»: my punch (one big button, phone first), my last 30 days, and for supervisors the team's period with corrections.
import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Clock, Download, LogIn, LogOut, MapPin, Pencil, TimerReset, TriangleExclamationPoint, UsersRound } from 'lucide-react'
import { api, can, download, ksa, post } from '../api'
import { useMe } from '../App'
import { ksaMonthStart, ksaToday } from '../glossary'
import { useAction } from '../ui'
import { Badge, Button, Card, DataTable, DateRange, Drawer, Field, PageHeader, StatStrip, StatTile, type Column, type Tone } from '../ds'
import { Count } from './adminKit'

interface Rec { id: string; userId: string; name?: string; day: string; checkInAt: string; checkOutAt?: string; minutes: number; status: string; forgotten: boolean; corrected: boolean; note?: string }
interface Mine { open: Rec | null; todayMinutes: number; records: Rec[] }
interface Team { from: string; to: string; summary: { userId: string; name: string; username?: string; days: number; minutes: number; open: number; forgotten: number }[]; records: Rec[] }

const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
const monthStart = ksaMonthStart   // KSA calendar days, whatever the browser's time zone
const today = ksaToday
const tone = (r: Rec): Tone => r.checkOutAt ? 'ok' : r.forgotten ? 'crit' : 'info'
const time = (iso?: string) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : '—')
// datetime-local input value in Saudi time (UTC+3, no daylight saving)
const toLocal = (iso?: string) => iso ? new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(0, 16) : ''
const fromLocal = (v: string) => v ? new Date(v + ':00+03:00').toISOString() : null

/** Optional location with the punch: asked once, never required (attendance still works without it). */
function position(): Promise<{ lat?: number; lng?: number }> {
  return new Promise(res => {
    if (!navigator.geolocation) return res({})
    navigator.geolocation.getCurrentPosition(p => res({ lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) }), () => res({}), { timeout: 5000, maximumAge: 60_000 })
  })
}

function StatusBadge({ r }: { r: Rec }) {
  return <span className="row" style={{ gap: 4 }}><Badge tone={tone(r)} dot>{r.status}</Badge>{r.corrected && <span className="sub">مُعدّل</span>}</span>
}

export default function Attendance() {
  const { data: me } = useMe()
  const act = useAction()
  const mine = useQuery({ queryKey: ['attendance', 'me'], queryFn: () => api<Mine>('/api/attendance/me'), refetchInterval: 60_000 })
  const manager = can(me, 'Attendance')
  const canFix = can(me, 'Attendance', 'Edit')
  const [range, setRange] = useState({ from: monthStart(), to: today() })
  const team = useQuery({ queryKey: ['attendance', 'team', range], queryFn: () => api<Team>(`/api/attendance?from=${range.from}&to=${range.to}`), enabled: manager })
  const [editing, setEditing] = useState<Rec | null>(null)
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 30_000); return () => clearInterval(t) }, [])

  const open = mine.data?.open
  const sinceOpen = open ? Math.round((Date.now() - new Date(open.checkInAt).getTime()) / 60_000) : 0
  const punch = (kind: 'check-in' | 'check-out') =>
    act.run(async () => { const pos = await position(); await post(`/api/attendance/${kind}`, pos) }, kind === 'check-in' ? 'سُجّل حضورك.' : 'سُجّل انصرافك.')

  function saveCorrection(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body = { checkInAt: fromLocal(String(f.get('in'))), checkOutAt: fromLocal(String(f.get('out'))), reason: String(f.get('reason')) }
    const id = editing!.id
    act.run(async () => { await api(`/api/attendance/${id}`, { method: 'PUT', body: JSON.stringify(body) }); setEditing(null) }, 'عُدّل السجل وحُفظ السبب في سجل التدقيق.')
  }

  const recs = mine.data?.records ?? []
  const monthMin = recs.reduce((a, r) => a + r.minutes, 0)
  const myCols: Column<Rec>[] = [
    { key: 'd', header: 'التاريخ', sm: 'lead', render: r => <b className="num">{r.day}</b> },
    { key: 'i', header: 'الحضور', render: r => <span className="num">{time(r.checkInAt)}</span> },
    { key: 'o', header: 'الانصراف', render: r => <span className="num">{time(r.checkOutAt)}</span> },
    { key: 'm', header: 'المدة', num: true, render: r => hm(r.minutes) },
    { key: 's', header: 'الحالة', render: r => <StatusBadge r={r} /> },
  ]
  const sumCols: Column<Team['summary'][number]>[] = [
    { key: 'n', header: 'الموظف', sm: 'lead', render: s => <><b>{s.name}</b> <span className="sub num">{s.username}</span></> },
    { key: 'd', header: 'أيام الحضور', num: true, render: s => s.days },
    { key: 'h', header: 'إجمالي الساعات', num: true, render: s => hm(s.minutes) },
    { key: 'o', header: 'حاضر الآن', num: true, render: s => s.open - s.forgotten },
    { key: 'f', header: 'انصراف منسي', num: true, render: s => s.forgotten, className: s => s.forgotten ? 'diff' : undefined },
  ]
  const teamCols: Column<Rec>[] = [
    { key: 'n', header: 'الموظف', sm: 'lead', render: r => <b>{r.name}</b> },
    { key: 'd', header: 'التاريخ', render: r => <span className="num">{r.day}</span> },
    { key: 'i', header: 'الحضور', render: r => <span className="num">{ksa(r.checkInAt)}</span> },
    { key: 'o', header: 'الانصراف', render: r => <span className="num">{ksa(r.checkOutAt)}</span> },
    { key: 'm', header: 'المدة', num: true, render: r => hm(r.minutes) },
    { key: 's', header: 'الحالة', render: r => <StatusBadge r={r} /> },
    ...(canFix ? [{ key: 'a', header: '', render: (r: Rec) => <Button size="sm" variant="quiet" icon={Pencil} onClick={() => setEditing(r)}>تعديل</Button> }] : []),
  ]
  const t = team.data

  return (
    <>
      <PageHeader title="الحضور والانصراف" icon={Clock} subtitle="سجّل حضورك وانصرافك بضغطة واحدة؛ الموقع يُرفق إن سمحت به ولا يُشترط." />
      {!editing && act.banner}
      <section className="ds-hero att-hero" aria-label="حضوري اليوم">
        <div className="att-now">
          <span className="att-state">{open ? <><i className="att-live" aria-hidden />أنت حاضر الآن</> : 'لم تسجّل حضورًا مفتوحًا'}</span>
          <b className="att-big num">{open ? hm(sinceOpen) : hm(mine.data?.todayMinutes ?? 0)}<small>{open ? 'ساعة منذ الحضور' : 'ساعة اليوم'}</small></b>
          <span className="att-since">{open ? <>منذ <span className="num">{ksa(open.checkInAt)}</span></> : <>مجموع اليوم <span className="num">{hm(mine.data?.todayMinutes ?? 0)}</span> ساعة</>}</span>
        </div>
        <div className="att-act">
          {open
            ? <button className="btn punch out" disabled={act.busy} onClick={() => punch('check-out')}><LogOut size={22} aria-hidden />تسجيل الانصراف</button>
            : <button className="btn punch in" disabled={act.busy} onClick={() => punch('check-in')}><LogIn size={22} aria-hidden />تسجيل الحضور</button>}
          <span className="att-note"><MapPin size={13} aria-hidden /> يُرفق موقعك إن سمحت به</span>
        </div>
      </section>

      <StatStrip min={160} label="ملخص آخر 30 يومًا">
        <StatTile compact icon={TimerReset} label="مجموع اليوم" value={hm((mine.data?.todayMinutes ?? 0) + sinceOpen)} unit="ساعة" />
        <StatTile compact icon={CalendarDays} label="أيام الحضور (30 يومًا)" value={new Set(recs.map(r => r.day)).size} />
        <StatTile compact icon={Clock} label="الساعات (30 يومًا)" value={hm(monthMin)} />
        <StatTile compact icon={TriangleExclamationPoint} tone={recs.some(r => r.forgotten) ? 'crit' : ''} label="انصراف منسي" value={recs.filter(r => r.forgotten).length} />
      </StatStrip>

      <Card flush title="سجلي (آخر 30 يومًا)" icon={CalendarDays} className="adm-gap" actions={<Count n={recs.length} unit="سجل" />}>
        <DataTable columns={myCols} rows={mine.data?.records} rowKey={r => r.id} loading={mine.isLoading} error={mine.error} rowClass={r => r.forgotten ? 'flag' : undefined} empty="لا توجد سجلات بعد." />
      </Card>

      {manager && (
        <div className="ds-stack adm-gap">
          <div className="adm-toolbar">
            <h2 className="ds-sec-t" style={{ margin: 0 }}><UsersRound size={18} aria-hidden /> حضور الموظفين</h2>
            <div className="row">
              <DateRange type="date" from={range.from} to={range.to} max={today()} ids={['att-from', 'att-to']} onChange={setRange} />
              {can(me, 'Export', 'Edit') && <Button className="rx" icon={Download} onClick={() => download(`/api/attendance?from=${range.from}&to=${range.to}&format=xlsx`, `الحضور-${range.from}-${range.to}.xlsx`)}>إكسل</Button>}
            </div>
          </div>
          {t && <StatStrip min={160} label="ملخص الفترة">
            <StatTile compact icon={UsersRound} label="موظفون حضروا" value={t.summary.filter(s => s.days > 0).length} scope="period" />
            <StatTile compact icon={Clock} label="إجمالي الساعات" value={hm(t.summary.reduce((a, s) => a + s.minutes, 0))} scope="period" />
            <StatTile compact icon={LogIn} tone="info" label="حاضرون الآن" value={t.summary.reduce((a, s) => a + s.open - s.forgotten, 0)} scope="now" />
            <StatTile compact icon={TriangleExclamationPoint} tone={t.summary.some(s => s.forgotten) ? 'crit' : ''} label="انصراف منسي" value={t.summary.reduce((a, s) => a + s.forgotten, 0)} scope="period" />
          </StatStrip>}
          <div className="ds-grid-2 adm-wide">
            <Card flush title="إجمالي الموظفين في الفترة" icon={UsersRound}>
              <DataTable columns={sumCols} rows={t?.summary} rowKey={s => s.userId} loading={team.isLoading} error={team.error} empty="لا يوجد حضور في الفترة." />
            </Card>
            <Card flush title="سجلات الفترة" icon={CalendarDays} actions={<Count n={t?.records.length} unit="سجل" />}>
              <DataTable columns={teamCols} rows={t?.records} rowKey={r => r.id} rowClass={r => r.forgotten ? 'flag' : undefined} loading={team.isLoading} empty="لا توجد سجلات." />
            </Card>
          </div>
        </div>)}

      <Drawer open={!!editing} onClose={() => setEditing(null)} width={460} title={`تعديل سجل ${editing?.name ?? ''} — ${editing?.day ?? ''}`}>
        {editing && <form className="adm-form" onSubmit={saveCorrection}>
          {act.banner}
          <div className="adm-grid one">
            <Field label="الحضور *"><input name="in" type="datetime-local" required defaultValue={toLocal(editing.checkInAt)} /></Field>
            <Field label="الانصراف"><input name="out" type="datetime-local" defaultValue={toLocal(editing.checkOutAt)} /></Field>
            <Field label="سبب التعديل *" hint="يُحفظ في سجل التدقيق مع القيم السابقة."><input name="reason" required minLength={3} maxLength={500} /></Field>
          </div>
          <div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy}>حفظ التعديل</Button><Button onClick={() => setEditing(null)}>إلغاء</Button></div>
        </form>}
      </Drawer>
    </>
  )
}
