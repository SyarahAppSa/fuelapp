// «الاستهلاك حسب المعدة» on the site page: for a period, per tank opening → received (each receipt with its trip, order, meter and receipt no.)
// → issued → closing, and the issues per equipment (litres, times, meter span, litres per meter unit). GET /api/sites/{id}/consumption.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Cog, Fuel, TriangleExclamationPoint } from 'lucide-react'
import { api, fmt } from '../api'
import { CellText, Collapsible, DataTable, DateFilter, Tabs, type Column } from '../ds'
import { monthStart, today } from '../sales'
import '../ds/pages-sitegaps.css'

interface Issue { id: string; tankId?: string; source: 'tank' | 'direct'; sourceLabel: string; tripId?: string; tripNo?: string; at: string; liters: number; equipmentMeter?: number; receivedBy?: string; ref?: string; note?: string }
interface Registered { id: string; code: string; type: string; meterType: 'Hours' | 'Km'; rateUnit: string; norm?: number | null; rate?: number | null; anomalies: number
  anomalyList: { issueId: string; at: string; anomaly: string; code: string }[] }
interface Equip { registered?: Registered | null; equipment: string; liters: number; fromTank: number; direct: number; times: number; last: string; meterFrom?: number; meterTo?: number; meterSpan?: number; litersPerUnit?: number; issues: Issue[] }
interface Receipt { at: string; qty: number; tripId?: string; tripNo?: string; orderNo?: string; meterDelivered?: number; receiptQty?: number; receiptNo?: string }
interface TankC { id: string; name: string; product?: string; opening: number; received: number; issued: number; transfers: number; counts: number; closing: number; balanceNow: number; receipts: Receipt[] }
interface Data { totals: { received: number; issued: number; direct: number; consumed: number; closing: number; withoutEquipment: number }; tanks: TankC[]; equipment: Equip[] }

const q2 = (n?: number | null) => n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(iso))

export default function SiteConsumption({ siteId }: { siteId: string }) {
  const [range, setRange] = useState({ from: monthStart(), to: today() })
  const [view, setView] = useState<'equipment' | 'tanks'>('equipment')
  const [open, setOpen] = useState<string | null>(null)
  const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v)).toString()
  const q = useQuery({ queryKey: ['site', siteId, 'consumption', qs], queryFn: () => api<Data>(`/api/sites/${siteId}/consumption?${qs}`), placeholderData: p => p })
  const d = q.data
  const eqCols: Column<Equip>[] = [
    { key: 'e', header: 'المعدة', sm: 'lead', render: e => <CellText main={e.registered ? <Link to={`/equipment/${e.registered.id}`} onClick={ev => ev.stopPropagation()}>{e.equipment}</Link> : e.equipment}
      sub={<>{e.registered && <span className="num">{e.registered.code} · {e.registered.type} · </span>}{`${e.times} صرف · آخرها ${day(e.last)}`}</>} strong /> },
    { key: 'l', header: 'اللترات', num: true, render: e => <CellText main={<b className="num">{fmt(e.liters)}</b>}
      sub={e.direct > 0 ? `خزان ${fmt(e.fromTank)} · مباشر ${fmt(e.direct)}` : undefined} subNum /> },
    { key: 'm', header: 'العداد (من ← إلى)', num: true, render: e => e.meterFrom != null ? <CellText main={`${q2(e.meterFrom)} ← ${q2(e.meterTo)}`} sub={e.meterSpan != null ? `الفرق ${q2(e.meterSpan)}` : 'قراءة واحدة'} mainNum subNum /> : <span className="sub">بلا قراءة</span> },
    { key: 'r', header: 'لتر لكل وحدة عداد', num: true, render: e => {
      const r = e.registered
      if (r?.rate != null) return <span className={`sg-rate${r.norm != null && r.rate > r.norm * 1.15 ? ' bad' : ''}`} data-rate={r.rate}><b className="num">{q2(r.rate)}</b><small>{r.rateUnit}{r.norm != null && <> · معيار <span className="num">{q2(r.norm)}</span></>}</small></span>
      return e.litersPerUnit != null ? <b className="num">{q2(e.litersPerUnit)}</b> : <span className="sub" title="يحتاج قراءتين على الأقل">—</span>
    } },
    { key: 'a', header: 'الشذوذ', render: e => e.registered ? (e.registered.anomalies ? <span className="sg-anom" title={e.registered.anomalyList.map(x => x.anomaly).join('\n')} data-anomalies={e.registered.anomalies}><TriangleExclamationPoint size={14} aria-hidden />{e.registered.anomalies}</span> : <span className="sub">لا يوجد</span>) : <span className="sub" title="غير مسجّلة في سجل المعدات">—</span> },
  ]
  return (
    <Collapsible title="الاستهلاك حسب المعدة" icon={Cog} count={d?.equipment.length} className="so-consumption">
      <div className="so-ltabs" style={{ flexWrap: 'wrap', gap: 8 }} data-consumption>
        <Tabs label="عرض الاستهلاك" value={view} onChange={k => setView(k as 'equipment' | 'tanks')} items={[{ key: 'equipment', label: 'حسب المعدة' }, { key: 'tanks', label: 'رصيد الخزانات' }]} />
        <DateFilter from={range.from} to={range.to} onChange={setRange} />
      </div>
      {d && <p className="sl-note" style={{ margin: '8px 0' }}>المستلم <b className="num">{fmt(d.totals.received)}</b> · المصروف من الخزانات <b className="num">{fmt(d.totals.issued)}</b>
        {d.totals.direct > 0 && <> · تزويد مباشر للمعدات <b className="num" data-direct>{fmt(d.totals.direct)}</b> (خارج رصيد الخزان)</>} · الرصيد آخر الفترة <b className="num">{fmt(d.totals.closing)}</b>
        {d.totals.withoutEquipment > 0 && <> · صرف بلا معدة <b className="num">{fmt(d.totals.withoutEquipment)}</b></>} لتر</p>}
      {view === 'equipment' ? <div className="ds-list">
        <DataTable className="ds-table stack" columns={eqCols} rows={d?.equipment} rowKey={e => e.equipment} loading={q.isLoading} error={q.error} empty="لا صرف في هذه الفترة."
          onRowClick={e => setOpen(open === e.equipment ? null : e.equipment)} rowClass={e => open === e.equipment ? 'picked' : undefined} />
        {open && d?.equipment.find(e => e.equipment === open) && <div style={{ padding: '8px 0' }}>
          <h4 className="sl-sec">صرفيات «{open}»</h4>
          <DataTable className="ds-table stack" rows={d.equipment.find(e => e.equipment === open)!.issues} rowKey={i => i.id} columns={[
            { key: 'a', header: 'الوقت', sm: 'lead', render: i => <span className="num">{day(i.at)}</span> },
            { key: 't', header: 'المصدر', render: i => i.source === 'direct'
              ? <CellText main={i.sourceLabel} sub={i.tripId ? <Link className="num" to={`/trips/${i.tripId}`}>{i.tripNo}</Link> : undefined} />
              : d.tanks.find(t => t.id === i.tankId)?.name ?? '—' },
            { key: 'l', header: 'اللترات', num: true, render: i => <b className="num">{fmt(i.liters)}</b> },
            { key: 'm', header: 'عداد المعدة', num: true, render: i => q2(i.equipmentMeter) },
            { key: 'x', header: 'ملاحظة', render: i => { const an = d.equipment.find(e => e.equipment === open)?.registered?.anomalyList.find(x => x.issueId === i.id); return an ? <span className="sg-anom">{an.anomaly}</span> : '' } },
            { key: 'r', header: 'المستلم', render: i => i.receivedBy ?? '—' },
            { key: 'f', header: 'المرجع', render: i => <span className="sub">{[i.ref, i.note].filter(Boolean).join(' · ')}</span> },
          ]} />
        </div>}
      </div> : <div className="ds-list">
        {d?.tanks.map(t => <div key={t.id} style={{ marginBottom: 12 }}>
          <h4 className="sl-sec"><Fuel size={14} aria-hidden />{t.name}</h4>
          <p className="sl-note num">أول الفترة {fmt(t.opening)} + مستلم {fmt(t.received)} − مصروف {fmt(t.issued)} {t.transfers ? `± تحويل ${fmt(t.transfers)}` : ''} {t.counts ? `± جرد ${fmt(t.counts)}` : ''} = آخر الفترة <b>{fmt(t.closing)}</b> · الآن {fmt(t.balanceNow)}</p>
          <DataTable className="ds-table stack" rows={t.receipts} rowKey={(r, i) => (r.tripId ?? '') + i} empty="لا استلام في الفترة." columns={[
            { key: 'a', header: 'التاريخ', sm: 'lead', render: r => <span className="num">{day(r.at)}</span> },
            { key: 't', header: 'الرحلة / الطلب', render: r => <CellText main={r.tripId ? <Link className="num" to={`/trips/${r.tripId}`}>{r.tripNo}</Link> : '—'} sub={r.orderNo} subNum /> },
            { key: 'q', header: 'أُضيف للخزان', num: true, render: r => <b className="num">{fmt(r.qty)}</b> },
            { key: 'm', header: 'العداد', num: true, render: r => q2(r.meterDelivered) },
            { key: 's', header: 'السند', num: true, render: r => <CellText main={q2(r.receiptQty)} sub={r.receiptNo} mainNum subNum /> },
          ]} />
        </div>)}
      </div>}
    </Collapsible>
  )
}
