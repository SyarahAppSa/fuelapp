import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ClipboardCheck, Droplet, Droplets, FileSpreadsheet, FileText, Filter, Hourglass, ListChecks, RotateCcw, Scale, TriangleExclamationPoint, Gauge } from 'lucide-react'
import { api, can, download, fmt, signed } from '../api'
import { useMe } from '../App'
import { DEF, TERMS, ksaMonthStart, ksaToday } from '../glossary'
import { Legend, useCustomers, useDrivers, useStations, useVehicles } from '../ui'
import { Button, Card, DataTable, PageHeader, Skeleton, StatStrip, StatTile, type Column } from '../ds'

interface Row {
  id: string; no: string; at: string; status: string; driver: string; plate: string; place: string; loadRef: string; customer: string; project?: string; meter?: string
  meterBefore?: number; meterAfter?: number; loaded?: number; computed?: number; receipt?: number; loadDifference?: number; difference?: number; differenceFlag: boolean
  approvedBy?: string; approvedAt: string; notes: string; orderNo?: string
  /** loaded − delivered − returned − left in the tank; kept in the payload for compatibility, not shown (one difference: loadDifference) */
  unsettled?: number
}
interface Report { summary: { count: number; loaded: number; computed: number; receipt: number; loadDifference: number; loadedNotDelivered: number; unsettled: number; difference: number; pending: number; flagged: number }; rows: Row[] }

const KEYS = ['from', 'to', 'driverId', 'vehicleId', 'customerId', 'stationId', 'status'] as const
const STATUSES: [string, string][] = [['', 'كل الحالات (عدا الملغاة)'], ['Approved', 'معتمدة'], ['AwaitingApproval', 'بانتظار الاعتماد'], ['UnderReview', 'تحت المراجعة'], ['EnRoute', 'في الطريق'], ['Loaded', 'محمّلة']]

/**
 * «تقرير عمليات التعبئة»: the filters live in the address, so a dashboard number opens exactly its records (same period, same filter),
 * and the Excel button downloads the same query (all rows, no paging). Dates are KSA calendar days.
 * The column order is fixed (tests and the Excel file read it): operation … loaded, delivered, receipt, the two differences, approval, notes.
 */
export default function FillReport() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const filters: Record<string, string> = { from: params.get('from') || ksaMonthStart(), to: params.get('to') || ksaToday() }
  for (const k of KEYS.slice(2)) { const v = params.get(k); if (v) filters[k] = v }
  const qs = new URLSearchParams(filters).toString()
  const { data, isLoading, error } = useQuery({ queryKey: ['fill', qs], queryFn: () => api<Report>(`/api/reports/fill-operations?${qs}`) })
  const drivers = useDrivers(), vehicles = useVehicles(), customers = useCustomers(), stations = useStations()
  const [page, setPage] = useState(1)
  const size = 20
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget), next: Record<string, string> = {}
    for (const k of KEYS) { const v = String(f.get(k) ?? ''); if (v) next[k] = v }
    setParams(next); setPage(1)
  }
  const rows = data?.rows ?? []
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const s = data?.summary
  const extra = KEYS.slice(2).filter(k => filters[k]).length

  const cols: Column<Row>[] = [
    { key: 'no', header: 'رقم العملية', sm: 'lead', render: r => <span className="num"><b>{r.no}</b>{r.orderNo && <div className="sub">{r.orderNo}</div>}</span> },
    { key: 'at', header: 'التاريخ والوقت', render: r => <span className="num">{r.at}</span> },
    { key: 'st', header: 'الحالة', render: r => r.status },
    { key: 'drv', header: 'السائق', render: r => r.driver },
    { key: 'plate', header: 'اللوحة', render: r => <span className="num">{r.plate}</span> },
    { key: 'place', header: 'مكان التعبئة', render: r => r.place },
    { key: 'ref', header: 'رقم طلب التحميل', sm: 'hide', render: r => <span className="num">{r.loadRef}</span> },
    { key: 'cust', header: 'العميل / المشروع', wrap: true, render: r => <>{r.customer}<div className="sub">{r.project}</div></> },
    { key: 'meter', header: 'العداد', sm: 'hide', render: r => <span className="num">{r.meter ?? '—'}</span> },
    { key: 'mb', header: 'قبل', num: true, sm: 'hide', render: r => fmt(r.meterBefore) },
    { key: 'ma', header: 'بعد', num: true, sm: 'hide', render: r => fmt(r.meterAfter) },
    { key: 'loaded', header: TERMS.loaded, num: true, render: r => fmt(r.loaded) },
    { key: 'comp', header: TERMS.delivered, num: true, render: r => fmt(r.computed) },
    { key: 'rcpt', header: TERMS.receipt, num: true, render: r => fmt(r.receipt) },
    { key: 'ld', header: TERMS.loadedVsDelivered, title: DEF.loadedVsDelivered, num: true, render: r => signed(r.loadDifference), className: r => r.differenceFlag ? 'diff' : undefined },
    { key: 'mr', header: TERMS.meterVsReceipt, title: DEF.meterVsReceipt, num: true, render: r => signed(r.difference) },
    { key: 'ap', header: 'الاعتماد', render: r => <>{r.approvedBy ?? '—'}<div className="sub num">{r.approvedAt}</div></> },
    { key: 'notes', header: 'الملاحظات', wrap: true, sm: 'hide', render: r => r.notes },
  ]

  return (
    <>
      <PageHeader title="تقرير عمليات التعبئة" icon={ClipboardCheck} subtitle="كل عملية تعبئة في الفترة بكمياتها وفروقها. الفترة حسب تاريخ التحميل بتوقيت السعودية."
        actions={can(me, 'Export', 'Edit') && <Button className="rx" icon={FileSpreadsheet} onClick={() => download(`/api/reports/fill-operations?${qs}&format=xlsx`, 'تقرير-عمليات-التعبئة.xlsx')}>إكسل (بالفلاتر نفسها)</Button>} />

      <form className="fo-filter" onSubmit={apply} key={qs} aria-label="فلاتر التقرير">
        <div className="fo-period">
          <label className="fl" htmlFor="from">من تاريخ<input id="from" name="from" type="date" defaultValue={filters.from} /></label>
          <label className="fl" htmlFor="to">إلى تاريخ<input id="to" name="to" type="date" defaultValue={filters.to} /></label>
        </div>
        <label className="fl">السائق<select name="driverId" defaultValue={filters.driverId ?? ''}><option value="">الكل</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="fl">الشاحنة<select name="vehicleId" defaultValue={filters.vehicleId ?? ''}><option value="">الكل</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></label>
        <label className="fl">العميل<select name="customerId" defaultValue={filters.customerId ?? ''}><option value="">الكل</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></label>
        <label className="fl">موقع التعبئة<select name="stationId" defaultValue={filters.stationId ?? ''}><option value="">الكل</option>{stations.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className="fl">الحالة<select name="status" defaultValue={filters.status ?? ''}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <div className="fo-go"><Button type="submit" variant="primary" icon={Filter}>تطبيق</Button><Button variant="quiet" icon={RotateCcw} onClick={() => { setParams({}); setPage(1) }}>إلغاء</Button></div>
        <div className="sub fo-note">تشمل الفترة اليومين الأول والأخير كاملين. التقرير والإكسل يعرضان كل العمليات المطابقة دون اقتطاع.{extra > 0 && <> · <b>فلاتر إضافية مطبّقة ({extra})</b></>}</div>
      </form>

      {!s && isLoading && <StatStrip min={200}>{Array.from({ length: 5 }, (_, i) => <div key={i} className="ds-tile"><Skeleton lines={2} h={16} /></div>)}</StatStrip>}
      {s && <div className="fo-sum" data-summary>
        <StatStrip min={190} label="كميات الفترة">
          <StatTile compact icon={ListChecks} label="عدد العمليات" value={<span data-k="count">{s.count}</span>} />
          <StatTile compact icon={Droplet} label={TERMS.loaded} value={<span data-k="loaded">{fmt(s.loaded)}</span>} unit="لتر" />
          <StatTile compact icon={Droplets} label={TERMS.delivered} value={<span data-k="computed">{fmt(s.computed)}</span>} unit="لتر" />
          <StatTile compact icon={FileText} label={TERMS.receipt} value={<span data-k="receipt">{fmt(s.receipt)}</span>} unit="لتر" />
          <StatTile compact icon={Hourglass} label={TERMS.loadedNotDelivered} hint={DEF.loadedVsDelivered} value={<span data-k="loadedNotDelivered">{fmt(s.loadedNotDelivered)}</span>} unit="لتر" />
        </StatStrip>
        <StatStrip min={190} label="الفروق والاعتماد">
          <StatTile compact icon={Scale} tone={s.loadDifference ? 'warn' : ''} label={TERMS.loadedVsDelivered} hint={DEF.loadedVsDelivered} value={<span data-k="loadDifference">{signed(s.loadDifference)}</span>} unit="لتر" />
          <StatTile compact icon={Gauge} label={TERMS.meterVsReceipt} hint={DEF.meterVsReceipt} value={<span data-k="difference">{signed(s.difference)}</span>} unit="لتر" />
          <StatTile compact icon={Hourglass} tone={s.pending ? 'info' : ''} label="غير معتمدة بعد" value={s.pending} />
          <StatTile compact icon={TriangleExclamationPoint} tone={s.flagged ? 'crit' : ''} label="تحتاج مراجعة" value={s.flagged} />
        </StatStrip>
      </div>}

      <Card flush title="العمليات" icon={ClipboardCheck} className="fo-table" actions={<span className="sub"><b className="num">{rows.length}</b> عملية{pages > 1 && <> · صفحة <span className="num">{page}/{pages}</span></>}</span>}>
        <DataTable columns={cols} rows={isLoading ? undefined : rows.slice((page - 1) * size, page * size)} loading={isLoading} error={error} rowKey={r => r.id}
          rowClass={r => r.differenceFlag ? 'flag' : undefined} rowAttrs={r => ({ 'data-no': r.no })} empty="لا توجد عمليات مطابقة." />
        {pages > 1 && <div className="pager">{Array.from({ length: pages }, (_, i) => i + 1).map(p => <button key={p} className={p === page ? 'on' : ''} onClick={() => setPage(p)}>{p}</button>)}</div>}
      </Card>
      <Legend />
    </>
  )
}
