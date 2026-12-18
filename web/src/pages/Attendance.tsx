// «الحضور والانصراف»: my punch (one big button, phone first), my last 30 days, and for supervisors the team's period with corrections.
import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, CircleCheck, Clock, Download, LogIn, LogOut, MapPin, Pencil, TimerOff, Timer, UserRoundCheck, UsersRound } from 'lucide-react'
import { api, can, download, ksa, post } from '../api'
import { useMe } from '../App'
import { ksaMonthStart, ksaToday } from '../glossary'
import { useAction } from '../ui'
import { DayChart, Donut, InsightBand, InsightCard, RankBars, daysText } from '../ds'
import { Avatar, Badge, Button, CellText, DataTable, DateRange, Drawer, EmptyState, Field, ListCard, PageHeader, Pager, SearchInput, StatusCell, StatusTabs, Tabs, Toolbar, useDebounced, type Column, type Tone } from '../ds'
import { matches, usePaged } from './adminKit'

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


export default function Attendance() {
  const { data: me } = useMe()
  const act = useAction()
  const mine = useQuery({ queryKey: ['attendance', 'me'], queryFn: () => api<Mine>('/api/attendance/me'), refetchInterval: 60_000 })
  const manager = can(me, 'Attendance')
  const canFix = can(me, 'Attendance', 'Edit')
  const [range, setRange] = useState({ from: monthStart(), to: today() })
  const team = useQuery({ queryKey: ['attendance', 'team', range], queryFn: () => api<Team>(`/api/attendance?from=${range.from}&to=${range.to}`), enabled: manager })
  const [editing, setEditing] = useState<Rec | null>(null)
  const [tview, setTview] = useState('rec')
  const [tst, setTst] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 250)
  const teamToolbar = (n: number, unit: string) => <Toolbar end={<span className="sub"><b className="num">{n}</b> {unit}</span>}>
    <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث باسم الموظف" aria-label="بحث باسم الموظف" maxLength={60} />
    <DateRange type="date" from={range.from} to={range.to} max={today()} ids={['att-from', 'att-to']} onChange={setRange} />
  </Toolbar>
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
  const myPg = usePaged(mine.data?.records, 10)
  const myCols: Column<Rec>[] = [
    { key: 'd', header: 'اليوم', sm: 'lead', render: r => <b className="num">{r.day}</b> },
    { key: 'io', header: 'الحضور ← الانصراف', render: r => <span className="att-io num">{time(r.checkInAt)}<span aria-hidden>←</span>{time(r.checkOutAt)}</span> },
    { key: 'm', header: 'المدة', num: true, render: r => <b className="num">{hm(r.minutes)}</b> },
    { key: 's', header: 'الحالة', sm: 'full', render: r => <StatusCell chip={<Badge tone={tone(r)} dot>{r.status}</Badge>} reasons={[r.corrected ? 'عُدّل السجل' : null, r.note]} /> },
  ]
  const t = team.data
  const isOpen = (r: Rec) => !r.checkOutAt && !r.forgotten
  const tbase = t?.records.filter(r => matches(dq, r.name))
  const trows = tbase?.filter(r => tst === '' || (tst === 'open' ? isOpen(r) : tst === 'forgot' ? r.forgotten : tst === 'done' ? !!r.checkOutAt : r.corrected))
  const tpg = usePaged(trows, 20, dq + tst + range.from + range.to)
  const sbase = t?.summary.filter(x => matches(dq, x.name, x.username))
  const spg = usePaged(sbase, 20, dq + range.from + range.to)
  const tn = (f: (r: Rec) => boolean) => tbase?.filter(f).length ?? 0
  // the summary band (manager view): the same period and name search as the records tabs
  const done = tbase?.filter(r => !!r.checkOutAt) ?? []
  const avg = done.length ? Math.round(done.reduce((a, r) => a + r.minutes, 0) / done.length) : null
  const dayKeys = (() => { const out: string[] = []; const end = Date.parse(range.to + 'T00:00:00Z'); for (let d = Math.max(Date.parse(range.from + 'T00:00:00Z'), end - 61 * 864e5); d <= end; d += 864e5) out.push(new Date(d).toISOString().slice(0, 10)); return out })()
  const perDay = dayKeys.map(k => ({ key: k, value: new Set(tbase?.filter(r => r.day === k).map(r => r.userId)).size }))
  const hours = (sbase ?? []).map(x => ({ key: x.userId, label: x.name, value: Math.round(x.minutes / 6) / 10 })).sort((a, b) => b.value - a.value)
  const tpick = (k: string) => { setTview('rec'); setTst(tst === k ? '' : k) }
  const sumCols: Column<Team['summary'][number]>[] = [
    { key: 'n', header: 'الموظف', sm: 'lead', render: x => <span className="adm-who"><Avatar name={x.name} size={30} /><CellText main={x.name} sub={x.username} subNum strong /></span> },
    { key: 'd', header: 'أيام الحضور', num: true, render: x => <b className="num">{x.days}</b> },
    { key: 'h', header: 'الساعات', num: true, render: x => <span className="num">{hm(x.minutes)}</span> },
    { key: 's', header: 'الآن', sm: 'full', render: x => <StatusCell chip={x.open - x.forgotten > 0 ? <Badge tone="info" dot>حاضر الآن</Badge> : <Badge tone="neutral" dot>غير حاضر</Badge>}
      reasons={[x.forgotten ? `انصراف منسي ${x.forgotten === 1 ? 'مرة' : x.forgotten + ' مرات'}` : null]} tone="crit" /> },
  ]
  const teamCols: Column<Rec>[] = [
    { key: 'n', header: 'الموظف', sm: 'lead', render: r => <span className="adm-who"><Avatar name={r.name} size={28} /><b>{r.name}</b></span> },
    { key: 'd', header: 'اليوم', render: r => <span className="num">{r.day}</span> },
    { key: 'io', header: 'الحضور ← الانصراف', render: r => <span className="att-io num">{time(r.checkInAt)}<span aria-hidden>←</span>{time(r.checkOutAt)}</span> },
    { key: 'm', header: 'المدة', num: true, render: r => <b className="num">{hm(r.minutes)}</b> },
    { key: 's', header: 'الحالة', sm: 'full', render: r => <StatusCell chip={<Badge tone={tone(r)} dot>{r.status}</Badge>} reasons={[r.corrected ? 'عُدّل السجل' : null, r.note]} /> },
    ...(canFix ? [{ key: 'a', header: <span className="sr">تعديل</span>, smLabel: 'تعديل', render: (r: Rec) => <Button size="sm" variant="quiet" icon={Pencil} onClick={() => setEditing(r)}>تعديل</Button> }] : []),
  ]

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
        <dl className="att-mini">
          <div><dt>أيام الحضور</dt><dd className="num">{new Set(recs.map(r => r.day)).size}</dd></div>
          <div><dt>الساعات</dt><dd className="num">{hm(monthMin)}</dd></div>
          <div className={recs.some(r => r.forgotten) ? 'bad' : undefined}><dt>انصراف منسي</dt><dd className="num">{recs.filter(r => r.forgotten).length}</dd></div>
          <span className="att-mini-l">آخر 30 يومًا</span>
        </dl>
        <div className="att-act">
          {open
            ? <button className="btn punch out" disabled={act.busy} onClick={() => punch('check-out')}><LogOut size={22} aria-hidden />تسجيل الانصراف</button>
            : <button className="btn punch in" disabled={act.busy} onClick={() => punch('check-in')}><LogIn size={22} aria-hidden />تسجيل الحضور</button>}
          <span className="att-note"><MapPin size={13} aria-hidden /> يُرفق موقعك إن سمحت به</span>
        </div>
      </section>

      <ListCard className="att-mine" toolbar={<Toolbar end={<span className="sub"><b className="num">{recs.length}</b> سجل</span>}><span className="ds-list-t"><CalendarDays size={17} aria-hidden />سجلي — آخر 30 يومًا</span></Toolbar>}
        footer={myPg.total > myPg.size && <Pager page={myPg.page} size={myPg.size} total={myPg.total} onPage={myPg.setPage} unit="سجل" />}>
        <DataTable columns={myCols} rows={myPg.rows} rowKey={r => r.id} loading={mine.isLoading} error={mine.error} rowClass={r => r.forgotten ? 'flag' : undefined} empty={<EmptyState icon={CalendarDays} title="لا توجد سجلات بعد." text="اضغط «تسجيل الحضور» لبدء أول يوم." />} />
      </ListCard>

      {manager && (
        <section className="ds-stack adm-gap" aria-label="حضور الموظفين">
          <div className="att-team-h">
            <h2 className="adm-h2"><UsersRound size={18} aria-hidden />حضور الموظفين</h2>
            <div className="row">
              <Tabs variant="seg" label="العرض" value={tview} onChange={setTview} items={[{ key: 'rec', label: 'السجلات' }, { key: 'emp', label: 'حسب الموظف' }]} />
              {can(me, 'Export', 'Edit') && <Button variant="quiet" icon={Download} onClick={() => download(`/api/attendance?from=${range.from}&to=${range.to}&format=xlsx`, `الحضور-${range.from}-${range.to}.xlsx`)}>تصدير Excel</Button>}
            </div>
          </div>
          <InsightBand id="attendance" label="ملخص الحضور" loading={team.isLoading} error={team.error} scope={`${range.from} — ${range.to}${dq ? ' · بالبحث' : ''}`} kpis={[
            { key: 'open', label: 'حاضرون الآن', icon: UserRoundCheck, value: t ? tn(isOpen) : undefined, sub: 'حضور مفتوح اليوم', active: tview === 'rec' && tst === 'open', onClick: () => tpick('open') },
            { key: 'forgot', label: 'نسي الانصراف', icon: TimerOff, value: t ? tn(r => r.forgotten) : undefined, tone: 'crit', sub: 'حضور بلا انصراف بعد نهاية اليوم', active: tview === 'rec' && tst === 'forgot', onClick: () => tpick('forgot') },
            { key: 'done', label: 'أيام مكتملة', icon: CircleCheck, value: t ? tn(r => !!r.checkOutAt) : undefined, tone: 'ok', sub: t ? <><b className="num">{sbase?.length ?? 0}</b> موظف في الفترة</> : undefined, active: tview === 'rec' && tst === 'done', onClick: () => tpick('done') },
            { key: 'fixed', label: 'سجلات معدّلة', icon: Pencil, value: t ? tn(r => r.corrected) : undefined, tone: 'warn', sub: 'عدّلها المشرف بسبب مسجّل', active: tview === 'rec' && tst === 'fixed', onClick: () => tpick('fixed') },
            { key: 'avg', label: 'متوسط اليوم', icon: Timer, value: avg != null ? hm(avg) : '—', unit: 'ساعة', sub: 'للأيام المكتملة' },
          ]} cards={t && <>
            <InsightCard title="الحاضرون يوميًا" meta={daysText({ from: dayKeys[0], to: range.to })}><DayChart points={perDay} unit="موظف" names={['حضروا']} empty="لا حضور في الفترة."
              onPick={d => setRange({ from: d, to: d })} /></InsightCard>
            <InsightCard title="ساعات العمل حسب الموظف" meta="بالساعة"><RankBars points={hours} unit="ساعة" fmtValue={v => v.toLocaleString('en-US')} sel={hours.find(h => h.label === dq)?.key}
              onPick={k => { const h = hours.find(x => x.key === k); if (h) setQ(q === h.label ? '' : h.label) }} empty="لا حضور في الفترة." /></InsightCard>
            <InsightCard title="السجلات حسب الحالة" meta="اضغط للتصفية"><Donut unit="سجل" sel={tview === 'rec' ? tst || undefined : undefined} onPick={tpick} empty="لا سجلات في الفترة."
              data={[{ key: 'done', label: 'مكتملة', value: tn(r => !!r.checkOutAt), color: 'ok' }, { key: 'open', label: 'حاضرون الآن', value: tn(isOpen), color: 'b1' }, { key: 'forgot', label: 'انصراف منسي', value: tn(r => r.forgotten), color: 'crit' }]} /></InsightCard>
          </>} />
          {tview === 'rec' ? (
            <ListCard className="att-team"
              tabs={<StatusTabs label="حالة السجل" value={tst} onChange={setTst} items={[
                { key: '', label: 'الكل', count: tbase?.length ?? '—' },
                { key: 'open', label: 'حاضرون الآن', count: tn(isOpen) },
                { key: 'forgot', label: 'انصراف منسي', count: tn(r => r.forgotten), tone: tn(r => r.forgotten) ? 'crit' : undefined, title: 'حضور بلا انصراف بعد نهاية اليوم' },
                { key: 'done', label: 'مكتملة', count: tn(r => !!r.checkOutAt) },
                { key: 'fixed', label: 'معدّلة', count: tn(r => r.corrected) },
              ]} />}
              toolbar={teamToolbar(trows?.length ?? 0, 'سجل')}
              footer={tpg.total > 0 && <Pager page={tpg.page} size={tpg.size} total={tpg.total} onPage={tpg.setPage} unit="سجل" />}>
              <DataTable columns={teamCols} rows={tpg.rows} rowKey={r => r.id} rowClass={r => r.forgotten ? 'flag' : undefined} loading={team.isLoading} error={team.error}
                empty={<EmptyState icon={CalendarDays} title="لا توجد سجلات في الفترة." />} />
            </ListCard>
          ) : (
            <ListCard className="att-sum" toolbar={teamToolbar(sbase?.length ?? 0, 'موظف')}
              footer={spg.total > 0 && <Pager page={spg.page} size={spg.size} total={spg.total} onPage={spg.setPage} unit="موظف" />}>
              <DataTable columns={sumCols} rows={spg.rows} rowKey={x => x.userId} loading={team.isLoading} error={team.error} rowClass={x => x.forgotten ? 'flag' : undefined}
                empty={<EmptyState icon={UsersRound} title="لا يوجد حضور في الفترة." />} />
            </ListCard>
          )}
        </section>)}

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
