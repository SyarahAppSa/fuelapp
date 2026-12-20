import { useMemo, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Gauge, History, RefreshCcw, ShieldCheck, Truck } from 'lucide-react'
import { api, can, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { formData, useAction, useMeters, useVehicles } from '../ui'
import { Badge, Button, Card, CellText, Collapsible, DataTable, DocExport, Drawer, ExportButton, Field, ListCard, filterText, type XSheet, PageHeader, SearchInput, Skeleton, StatusTabs, Toolbar, type Column } from '../ds'

interface Ledger { last?: number; baselinePending: boolean; readings: { seq: number; reading: number; kind: string; at: string; tripId?: string }[]; resets: { at: string; type: string; reason: string }[] }
type Reading = Ledger['readings'][number]
type Reset = Ledger['resets'][number]

const LEDGER_SHEETS: XSheet[] = [
  { name: 'القراءات', rows: 'readings', columns: [{ path: 'seq', label: '#', type: 'int' }, { path: 'reading', label: 'القراءة', type: 'number' }, { path: 'kind', label: 'النوع' }, { path: 'at', label: 'الوقت', type: 'datetime' }] },
  { name: 'الاستبدال والتصفير', rows: 'resets', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'type', label: 'النوع' }, { path: 'reason', label: 'السبب' }] },
]
const readCols: Column<Reading>[] = [
  { key: 'seq', header: '#', num: true, render: r => r.seq },
  { key: 'r', header: 'القراءة', num: true, sm: 'lead', render: r => <b>{fmt(r.reading)}</b> },
  { key: 'k', header: 'النوع', render: r => r.kind },
  { key: 'at', header: 'الوقت', render: r => <span className="num">{ksa(r.at)}</span> },
]
const resetCols: Column<Reset>[] = [
  { key: 'at', header: 'الوقت', sm: 'lead', render: r => <span className="num">{ksa(r.at)}</span> },
  { key: 't', header: 'النوع', render: r => r.type },
  { key: 'why', header: 'السبب', wrap: true, render: r => r.reason },
]

/** Cumulative meters: append-only ledger, baseline approval, documented replacement/zeroing (supervisor only, enforced by the server). */
export default function Meters() {
  const { data: me } = useMe()
  const edit = can(me, 'Meters', 'Edit')
  const act = useAction()
  const meters = useMeters(), vehicles = useVehicles()
  const [sel, setSel] = useState<string | null>(null)
  const ledger = useQuery({ queryKey: ['ledger', sel], queryFn: () => api<Ledger>(`/api/meters/${sel}/ledger`), enabled: !!sel })
  type M = NonNullable<typeof meters.data>[number]
  const plate = (id: string) => vehicles.data?.find(v => v.meterId === id)?.plate
  const cur = meters.data?.find(m => m.id === sel)
  const [tab, setTab] = useState('all'), [text, setText] = useState('')
  const all = meters.data ?? []
  const fitted = all.filter(m => plate(m.id)).length
  const rows = useMemo(() => meters.data?.filter(m => (tab === 'all' || (tab === 'fitted') === !!plate(m.id))
    && (!text.trim() || [m.serial, m.kind, plate(m.id)].some(x => x?.toLowerCase().includes(text.trim().toLowerCase())))), [meters.data, vehicles.data, tab, text]) // eslint-disable-line react-hooks/exhaustive-deps

  function reset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const body = formData(form, ['newBaseline'])
    act.run(async () => { await post(`/api/meters/${sel}/reset`, body); form.reset() }, 'سُجّل الاستبدال/التصفير مع الاحتفاظ بالسجل السابق.')
  }

  const cols: Column<M>[] = [
    { key: 'serial', header: 'الرقم التسلسلي', sm: 'lead', render: m => <CellText mainNum strong main={m.serial} sub={m.kind} /> },
    { key: 'veh', header: 'المركبة', render: m => plate(m.id) ? <span className="mt-veh"><Truck size={14} aria-hidden /><span className="num">{plate(m.id)}</span></span> : <span className="sub">غير مركّب على مركبة</span> },
    { key: 'go', header: '', smLabel: ' ', render: m => <Button size="sm" variant={sel === m.id ? 'primary' : 'secondary'} icon={History} onClick={e => { e.stopPropagation(); setSel(m.id) }}>السجل</Button> },
  ]
  const L = ledger.data

  return (
    <>
      <PageHeader title="العدادات" icon={Gauge} subtitle="سجل تراكمي للإضافة فقط لكل عداد، مع اعتماد القراءة التأسيسية وتوثيق الاستبدال والتصفير." />
      {!sel && act.banner}
      <ListCard className="mt-list"
        tabs={<StatusTabs label="تصفية العدادات" value={tab} onChange={setTab} items={[
          { key: 'all', label: 'الكل', count: all.length },
          { key: 'fitted', label: 'مركّبة على مركبة', count: fitted },
          { key: 'free', label: 'غير مركّبة', count: all.length - fitted, tone: 'warn' },
        ]} />}
        toolbar={<Toolbar end={<><span className="ds-count num">{rows?.length ?? 0} عداد</span>
          <ExportButton title="العدادات" path="/api/master/meters" columns={[{ path: 'serial', label: 'الرقم التسلسلي' }, { path: 'kind', label: 'النوع' }]} only={tab !== 'all' || text.trim() ? rows?.map(m => m.id) ?? [] : undefined}
            filters={filterText([['التصفية', tab === 'fitted' ? 'مركّبة على مركبة' : tab === 'free' ? 'غير مركّبة' : ''], ['بحث', text.trim()]])} /></>}>
          <SearchInput placeholder="ابحث بالرقم التسلسلي أو النوع أو اللوحة…" value={text} onChange={e => setText(e.target.value)} aria-label="بحث في العدادات" />
        </Toolbar>}>
        <DataTable columns={cols} rows={rows} loading={meters.isLoading} rowKey={m => m.id} onRowClick={m => setSel(m.id)} rowClass={m => sel === m.id ? 'picked' : undefined}
          empty={text || tab !== 'all' ? 'لا عدادات تطابق التصفية.' : 'لا توجد عدادات.'} />
      </ListCard>
      <Drawer open={!!sel} onClose={() => setSel(null)} width={620} className="mt-drawer"
        title={<span className="mt-dt">سجل العداد <span className="num">{cur?.serial}</span>{cur && plate(cur.id) && <Badge tone="neutral" icon={Truck}><span className="num">{plate(cur.id)}</span></Badge>}</span>}>
        {act.banner}
        {ledger.isLoading && <Skeleton lines={6} />}
        {L && <div className="mt-body">
          <div className="row" style={{ justifyContent: 'flex-end' }}><DocExport compact title="سجل العداد" no={cur?.serial} path={`/api/meters/${sel}/ledger`} data={L}
            fields={[{ path: 'last', label: 'آخر قراءة معتمدة', type: 'number' }, { path: 'baselinePending', label: 'القراءة التأسيسية بانتظار الاعتماد', type: 'bool' }]} sheets={LEDGER_SHEETS} /></div>
          <div className="mt-sum">
            <div className="mt-last"><span className="sub">آخر قراءة معتمدة</span><b className="num">{fmt(L.last)}</b>{cur?.kind && <span className="sub">{cur.kind}</span>}</div>
            <div className={`mt-base ${L.baselinePending ? 'warn' : 'ok'}`}>
              {L.baselinePending ? <ShieldCheck size={20} aria-hidden /> : <CheckCircle2 size={20} aria-hidden />}
              <div><span className="sub">القراءة التأسيسية</span><b>{L.baselinePending ? 'بانتظار الاعتماد' : 'معتمدة'}</b></div>
              {L.baselinePending && edit && <Button size="sm" className="btn ok" icon={CheckCircle2} disabled={act.busy}
                onClick={() => act.run(() => post(`/api/meters/${sel}/approve-baseline`), 'اعتُمدت القراءة التأسيسية.')}>اعتماد</Button>}
            </div>
          </div>
          <Card flush title="سجل القراءات (للإضافة فقط)" icon={History} actions={<span className="ds-count num">{L.readings.length}</span>}>
            <DataTable columns={readCols} rows={L.readings} rowKey={r => String(r.seq)} empty="لا توجد قراءات بعد." />
          </Card>
          {L.resets.length > 0 && <Card flush title="الاستبدال والتصفير" icon={RefreshCcw}>
            <DataTable columns={resetCols} rows={L.resets} rowKey={r => r.at + r.type} />
          </Card>}
          {edit && <Collapsible title="استبدال أو تصفير العداد (للمشرف)" icon={RefreshCcw} className="mt-resetc">
            <form className="mt-reset" onSubmit={reset}>
              <div className="ds-form-grid">
                <Field label="النوع" required><select name="type" required><option value="استبدال">استبدال</option><option value="تصفير">تصفير</option></select></Field>
                <Field label="القراءة التأسيسية الجديدة" required><input name="newBaseline" type="number" min={0} required /></Field>
                <Field label="الرقم التسلسلي الجديد" hint="عند الاستبدال"><input name="newSerial" maxLength={50} /></Field>
                <Field label="السبب" required><input name="reason" required maxLength={500} /></Field>
              </div>
              <div className="mt-go"><Button type="submit" variant="primary" disabled={act.busy}>تسجيل</Button></div>
            </form>
          </Collapsible>}
        </div>}
      </Drawer>
    </>
  )
}
