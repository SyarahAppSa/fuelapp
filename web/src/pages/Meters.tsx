import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Gauge, History, RefreshCcw, ShieldCheck } from 'lucide-react'
import { api, can, fmt, ksa, post } from '../api'
import { useMe } from '../App'
import { formData, useAction, useMeters, useVehicles } from '../ui'
import { Button, Card, DataTable, EmptyState, Field, PageHeader, StatStrip, StatTile, type Column } from '../ds'

interface Ledger { last?: number; baselinePending: boolean; readings: { seq: number; reading: number; kind: string; at: string; tripId?: string }[]; resets: { at: string; type: string; reason: string }[] }
type Reading = Ledger['readings'][number]
type Reset = Ledger['resets'][number]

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

  function reset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const body = formData(form, ['newBaseline'])
    act.run(async () => { await post(`/api/meters/${sel}/reset`, body); form.reset() }, 'سُجّل الاستبدال/التصفير مع الاحتفاظ بالسجل السابق.')
  }

  const cols: Column<M>[] = [
    { key: 'serial', header: 'الرقم التسلسلي', sm: 'lead', render: m => <span className="num"><b>{m.serial}</b><div className="sub">{m.kind}</div></span> },
    { key: 'veh', header: 'المركبة', render: m => <span className="num">{plate(m.id) ?? '—'}</span> },
    { key: 'go', header: '', smLabel: ' ', render: m => <Button size="sm" variant={sel === m.id ? 'primary' : 'secondary'} icon={History} onClick={() => setSel(m.id)}>السجل</Button> },
  ]

  return (
    <>
      <PageHeader title="العدادات" icon={Gauge} subtitle="سجل تراكمي للإضافة فقط لكل عداد، مع اعتماد القراءة التأسيسية وتوثيق الاستبدال والتصفير." />
      {act.banner}
      <div className="mt-grid">
        <Card flush title="العدادات" icon={Gauge} className="mt-list">
          <DataTable columns={cols} rows={meters.data} loading={meters.isLoading} rowKey={m => m.id} rowClass={m => sel === m.id ? 'picked' : undefined} empty="لا توجد عدادات." />
        </Card>
        <div className="ds-stack mt-side">
          {!sel && <Card><EmptyState icon={History} title="اختر عدادًا" text="اضغط «السجل» بجانب العداد لعرض قراءاته واعتماد القراءة التأسيسية." /></Card>}
          {sel && ledger.isLoading && <Card><div className="sub">جارٍ تحميل السجل…</div></Card>}
          {sel && ledger.data && (
            <>
              <StatStrip min={180} label={`ملخص العداد ${cur?.serial ?? ''}`}>
                <StatTile icon={Gauge} label="آخر قراءة معتمدة" value={fmt(ledger.data.last)} sub={cur ? `${cur.serial}${plate(cur.id) ? ' · ' + plate(cur.id) : ''}` : undefined} />
                <StatTile icon={ledger.data.baselinePending ? ShieldCheck : CheckCircle2} tone={ledger.data.baselinePending ? 'warn' : 'ok'} label="القراءة التأسيسية"
                  value={ledger.data.baselinePending ? 'بانتظار الاعتماد' : 'معتمدة'}
                  sub={ledger.data.baselinePending && edit ? <Button size="sm" className="btn ok" icon={CheckCircle2} disabled={act.busy}
                    onClick={() => act.run(() => post(`/api/meters/${sel}/approve-baseline`), 'اعتُمدت القراءة التأسيسية.')}>اعتماد</Button> : undefined} />
              </StatStrip>
              {edit && <Card title="استبدال أو تصفير العداد (للمشرف)" icon={RefreshCcw}>
                <form className="mt-reset" onSubmit={reset}>
                  <div className="ds-form-grid">
                    <Field label="النوع" required><select name="type" required><option value="استبدال">استبدال</option><option value="تصفير">تصفير</option></select></Field>
                    <Field label="القراءة التأسيسية الجديدة" required><input name="newBaseline" type="number" min={0} required /></Field>
                    <Field label="الرقم التسلسلي الجديد" hint="عند الاستبدال"><input name="newSerial" maxLength={50} /></Field>
                    <Field label="السبب" required><input name="reason" required maxLength={500} /></Field>
                  </div>
                  <div className="mt-go"><Button type="submit" variant="primary" disabled={act.busy}>تسجيل</Button></div>
                </form>
              </Card>}
              <Card flush title="سجل القراءات (للإضافة فقط)" icon={History}>
                <DataTable columns={readCols} rows={ledger.data.readings} rowKey={r => String(r.seq)} empty="لا توجد قراءات بعد." />
              </Card>
              {ledger.data.resets.length > 0 && <Card flush title="الاستبدال والتصفير" icon={RefreshCcw}>
                <DataTable columns={resetCols} rows={ledger.data.resets} rowKey={r => r.at + r.type} />
              </Card>}
            </>)}
        </div>
      </div>
    </>
  )
}
