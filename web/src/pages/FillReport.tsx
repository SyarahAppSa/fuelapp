import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { api, can, download, fmt, signed } from '../api'
import { useMe } from '../App'
import { DEF, TERMS, ksaMonthStart, ksaToday } from '../glossary'
import { Hint, Legend, useCustomers, useDrivers, useStations, useVehicles } from '../ui'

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
 */
export default function FillReport() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const filters: Record<string, string> = { from: params.get('from') || ksaMonthStart(), to: params.get('to') || ksaToday() }
  for (const k of KEYS.slice(2)) { const v = params.get(k); if (v) filters[k] = v }
  const qs = new URLSearchParams(filters).toString()
  const { data, isLoading } = useQuery({ queryKey: ['fill', qs], queryFn: () => api<Report>(`/api/reports/fill-operations?${qs}`) })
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
  return (
    <>
      <div className="spread"><h1>تقرير عمليات التعبئة</h1>
        {s && <div className="sumstrip" data-summary>
          <span>عدد العمليات <b data-k="count">{s.count}</b></span>
          <span>{TERMS.loaded} <b data-k="loaded">{fmt(s.loaded)}</b> لتر</span>
          <span>{TERMS.delivered} <b data-k="computed">{fmt(s.computed)}</b> لتر</span>
          <span>{TERMS.receipt} <b data-k="receipt">{fmt(s.receipt)}</b> لتر</span>
          <span>{TERMS.loadedNotDelivered} <Hint text={DEF.loadedVsDelivered} /> <b data-k="loadedNotDelivered">{fmt(s.loadedNotDelivered)}</b> لتر</span>
          <span>{TERMS.loadedVsDelivered} <Hint text={DEF.loadedVsDelivered} /> <b data-k="loadDifference">{signed(s.loadDifference)}</b></span>
          <span>{TERMS.meterVsReceipt} <Hint text={DEF.meterVsReceipt} /> <b data-k="difference">{signed(s.difference)}</b></span>
          <span>غير معتمدة بعد <b>{s.pending}</b></span><span>تحتاج مراجعة <b>{s.flagged}</b></span></div>}
      </div>
      <form className="filter" onSubmit={apply} key={qs}>
        <div className="fg">
          <label className="fl" htmlFor="from">من تاريخ<input id="from" name="from" type="date" defaultValue={filters.from} /></label>
          <label className="fl" htmlFor="to">إلى تاريخ<input id="to" name="to" type="date" defaultValue={filters.to} /></label>
          <label className="fl">السائق<select name="driverId" defaultValue={filters.driverId ?? ''}><option value="">الكل</option>{drivers.data?.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label className="fl">الشاحنة<select name="vehicleId" defaultValue={filters.vehicleId ?? ''}><option value="">الكل</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></label>
          <label className="fl">العميل<select name="customerId" defaultValue={filters.customerId ?? ''}><option value="">الكل</option>{customers.data?.map(c => <option key={c.id} value={c.id}>{c.name} — {c.site}</option>)}</select></label>
          <label className="fl">موقع التعبئة<select name="stationId" defaultValue={filters.stationId ?? ''}><option value="">الكل</option>{stations.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className="fl">الحالة<select name="status" defaultValue={filters.status ?? ''}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <div className="sub">الفترة حسب تاريخ التحميل بتوقيت السعودية، وتشمل اليومين الأول والأخير كاملين. التقرير والإكسل يعرضان كل العمليات المطابقة دون اقتطاع.</div>
        <div className="actions"><button className="btn pri">تطبيق</button><button type="button" className="btn ghost" onClick={() => { setParams({}); setPage(1) }}>إلغاء</button></div>
      </form>
      {can(me, 'Export', 'Edit') && <div className="row" style={{ marginBottom: 10 }}><button className="btn rx" onClick={() => download(`/api/reports/fill-operations?${qs}&format=xlsx`, 'تقرير-عمليات-التعبئة.xlsx')}>إكسل (بالفلاتر نفسها)</button></div>}
      <section className="panel">
        {isLoading ? <div className="sub" style={{ padding: 16 }}>جارٍ التحميل…</div> : rows.length === 0 ? <div className="sub" style={{ padding: 16 }}>لا توجد عمليات مطابقة.</div> : (
          <div className="tblw"><table>
            <thead><tr><th>رقم العملية</th><th>التاريخ والوقت</th><th>الحالة</th><th>السائق</th><th>اللوحة</th><th>مكان التعبئة</th><th>رقم طلب التحميل</th><th>العميل / المشروع</th><th>العداد</th><th>قبل</th><th>بعد</th>
              <th>{TERMS.loaded}</th><th>{TERMS.delivered}</th><th>{TERMS.receipt}</th><th title={DEF.loadedVsDelivered}>{TERMS.loadedVsDelivered}</th><th title={DEF.meterVsReceipt}>{TERMS.meterVsReceipt}</th><th>الاعتماد</th><th>الملاحظات</th></tr></thead>
            <tbody>{rows.slice((page - 1) * size, page * size).map(r => (
              <tr key={r.id} className={r.differenceFlag ? 'flag' : ''} data-no={r.no}>
                <td className="num"><b>{r.no}</b>{r.orderNo && <div className="sub">{r.orderNo}</div>}</td><td className="num">{r.at}</td><td>{r.status}</td><td>{r.driver}</td><td className="num">{r.plate}</td><td>{r.place}</td><td className="num">{r.loadRef}</td>
                <td>{r.customer}<div className="sub">{r.project}</div></td><td className="num">{r.meter ?? '—'}</td><td className="num">{fmt(r.meterBefore)}</td><td className="num">{fmt(r.meterAfter)}</td>
                <td className="num">{fmt(r.loaded)}</td><td className="num">{fmt(r.computed)}</td><td className="num">{fmt(r.receipt)}</td>
                <td className={`num ${r.differenceFlag ? 'diff' : ''}`}>{signed(r.loadDifference)}</td><td className="num">{signed(r.difference)}</td>
                <td>{r.approvedBy ?? '—'}<div className="sub num">{r.approvedAt}</div></td><td style={{ whiteSpace: 'normal', minWidth: 200 }}>{r.notes}</td>
              </tr>))}</tbody>
          </table></div>)}
        {pages > 1 && <div className="pager">{Array.from({ length: pages }, (_, i) => i + 1).map(p => <button key={p} className={p === page ? 'on' : ''} onClick={() => setPage(p)}>{p}</button>)}</div>}
      </section>
      <Legend />
    </>
  )
}
