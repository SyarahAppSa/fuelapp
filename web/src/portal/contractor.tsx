// Contractor portal: «مواقعي» (tank balances, low-balance warning, open orders), a site's balance equation per tank with its receipts
// (meter vs. customer receipt) and «الاستهلاك حسب المعدة», «التوريدات», and «تكلفة المواقع» (invoiced, paid, due, cost per litre, Excel).
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Boxes, Building, Cog, Container, Droplets, FileText, Fuel, KeyRound, PackageCheck, PenLine, Receipt, TriangleExclamationPoint } from 'lucide-react'
import { api, blobUrl } from '../api'
import {
  Badge, Button, Card, CellText, DataTable, DateCell, EmptyState, ListCard, Modal, PageHeader, Progress, Skeleton, StatStrip, StatTile, Toolbar, type Column, DocExport, ExportButton, OfficialPdfButton, type XField } from '../ds'
import { ExcelButton, liters, money, usePeriod } from './common'
import { usePortalSites } from './sites'

// ── «مواقعي» ─────────────────────────────────────────────────────────────────────────────────────────────────
export function ContractorSites() {
  const nav = useNavigate()
  const q = usePortalSites()
  const low = (q.data ?? []).flatMap(s => s.tanks).filter(t => t.low).length
  return (
    <>
      <PageHeader title="مواقعي" icon={Building} actions={<ExportButton portal title="مواقعي" path="/api/portal/sites" sheets={[
        { name: 'المواقع', columns: [{ path: 'name', label: 'الموقع' }, { path: 'project', label: 'المشروع' }, { path: 'site', label: 'العنوان' }, { path: 'tanks.length', label: 'الخزانات', type: 'count', sum: true },
          { path: 'openOrders', label: 'طلبات مفتوحة', type: 'int', sum: true }, { path: 'openQty', label: 'الكمية المفتوحة', type: 'number', sum: true }] },
        { name: 'الخزانات', rows: '[].tanks[]', columns: PORTAL_TANK_X }]} />} subtitle="أرصدة خزانات مواقعك الآن، والطلبات المفتوحة لها. افتح الموقع لمعادلة الرصيد والاستلامات والاستهلاك حسب المعدة." />
      {low > 0 && <div className="pt-warn" role="status" data-low={low}><TriangleExclamationPoint size={17} aria-hidden /> {low === 1 ? 'خزان واحد تحت حد الأمان' : `${low} خزانات تحت حد الأمان`}، اطلب التوريد قبل نفاد الرصيد.</div>}
      {q.error && <div className="err" role="alert">{(q.error as Error).message}</div>}
      {q.isLoading && <Card><Skeleton lines={4} h={16} gap={12} /></Card>}
      <div className="pt-sites">
        {q.data?.map(s => (
          <article key={s.id} className="ds-card pt-site" data-site={s.name}>
            <button type="button" className="pt-site-h" onClick={() => nav(`/portal/sites/${s.id}`)} aria-label={`فتح ${s.name}`}>
              <span className="pt-site-ic"><Building size={20} aria-hidden /></span>
              <span className="pt-site-t"><b>{s.name}</b><small>{[s.project, s.site].filter(Boolean).join(' · ')}</small></span>
              {s.tanks.some(t => t.low) && <Badge tone="crit" icon={TriangleExclamationPoint}>رصيد منخفض</Badge>}
            </button>
            <div className="pt-tanks">
              {s.tanks.length === 0 && <div className="sub">لا خزانات مسجلة لهذا الموقع.</div>}
              {s.tanks.map(t => (
                <div key={t.id} className={`pt-tank${t.low ? ' low' : ''}`} data-tank={t.name} data-low={t.low ? '1' : undefined}>
                  <div className="pt-tank-h"><span><Container size={15} aria-hidden /> <b>{t.name}</b> <small className="sub">{t.product}</small></span>
                    <span className="num"><b data-balance>{liters(t.balance)}</b> <small className="sub">/ {liters(t.capacity)} لتر</small></span></div>
                  <Progress total={t.capacity || 1} parts={[{ value: t.balance, color: t.low ? 'var(--crit)' : 'var(--brand)', label: 'الرصيد' }]} label={`الرصيد ${liters(t.balance)} من ${liters(t.capacity)} لتر`} />
                  <div className="pt-tank-f sub"><span>حد الأمان <span className="num">{liters(t.safetyLevel)}</span></span>
                    {t.sensorReading != null && <span>قراءة الحساس <span className="num">{liters(t.sensorReading)}</span></span>}
                    {t.low && <b className="pt-low">تحت حد الأمان</b>}</div>
                </div>))}
            </div>
            <div className="pt-site-f">
              <span className="sub">{s.openOrders ? <>طلبات مفتوحة <b className="num">{s.openOrders}</b> · <span className="num">{liters(s.openQty)}</span> لتر</> : 'لا طلبات مفتوحة'}</span>
              <Link to={`/portal/sites/${s.id}`} data-act="open-site">الرصيد والاستهلاك ←</Link>
            </div>
          </article>))}
      </div>
      {q.data && q.data.length === 0 && <Card><EmptyState icon={Building} title="لا مواقع مرتبطة بحسابك" /></Card>}
    </>
  )
}

// ── a site: balance equation, receipts, consumption per equipment ────────────────────────────────────────────
interface Receipt { at: string; qty: number; tripId?: string; tripNo?: string; orderNo?: string; meterDelivered?: number; receiptQty?: number; receiptNo?: string }
interface TankCons { id: string; name: string; product: string; opening: number; received: number; issued: number; transfers: number; counts: number; closing: number; balanceNow: number; sensor?: number; receipts: Receipt[] }
interface Equip { equipment: string; liters: number; fromTank: number; direct: number; times: number; last: string; meterFrom?: number; meterTo?: number; meterSpan?: number; litersPerUnit?: number
  issues: { id: string; tankId?: string; source: 'tank' | 'direct'; sourceLabel: string; tripNo?: string; at: string; liters: number; equipmentMeter?: number; receivedBy?: string; ref?: string; note?: string }[] }
interface Consumption { site: { id: string; name: string; site: string }; totals: { received: number; issued: number; direct: number; consumed: number; closing: number; withoutEquipment: number }; tanks: TankCons[]; equipment: Equip[] }

const sign = (v: number) => (v >= 0 ? '+ ' : '− ') + liters(Math.abs(v))
/** Meter vs. customer receipt of one tank receipt: equal (within 0.5 L), different, or not comparable. */
function Check({ r }: { r: Receipt }) {
  if (r.meterDelivered == null || r.receiptQty == null) return <Badge tone="neutral" data-check="na">لا يمكن المقارنة</Badge>
  const d = r.meterDelivered - r.receiptQty
  return Math.abs(d) < 0.5 ? <Badge tone="ok" dot data-check="ok">العداد = السند</Badge> : <Badge tone="warn" dot data-check="diff">فرق <span className="num">{sign(d)}</span></Badge>
}

export function ContractorSite() {
  const { id = '' } = useParams()
  const p = usePeriod()
  const sites = usePortalSites()
  const site = sites.data?.find(s => s.id === id)
  const q = useQuery({ queryKey: ['portal', 'consumption', id, p.qs], queryFn: () => api<Consumption>(`/api/portal/sites/${id}/consumption?${p.qs}`) })
  const d = q.data
  const rcols: Column<Receipt>[] = [
    { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.at} /> },
    { key: 'trip', header: 'الرحلة', sm: 'lead', render: r => <CellText main={<span className="num">{r.tripNo ?? '—'}</span>} sub={r.orderNo ? `الطلب ${r.orderNo}` : undefined} /> },
    { key: 'qty', header: 'أُضيف للخزان', num: true, render: r => <b>{liters(r.qty)}</b> },
    { key: 'meter', header: 'العداد', num: true, render: r => liters(r.meterDelivered) },
    { key: 'rq', header: 'سند الاستلام', num: true, render: r => liters(r.receiptQty) },
    { key: 'rno', header: 'رقم السند', render: r => <span className="num">{r.receiptNo || '—'}</span> },
    { key: 'chk', header: 'المطابقة', render: r => <Check r={r} /> },
  ]
  const ecols: Column<Equip>[] = [
    { key: 'e', header: 'المعدة', sm: 'lead', render: e => <CellText main={<b>{e.equipment}</b>} sub={`${e.times} مرة صرف`} /> },
    { key: 'l', header: 'اللترات', num: true, render: e => <CellText main={<b>{liters(e.liters)}</b>} sub={e.direct > 0 ? `خزان ${liters(e.fromTank)} · مباشر ${liters(e.direct)}` : undefined} subNum /> },
    { key: 'm', header: 'عداد المعدة', num: true, render: e => e.meterFrom != null ? <span className="num">{qtyText(e.meterFrom)} ← {qtyText(e.meterTo)}</span> : '—' },
    { key: 's', header: 'الفرق', num: true, render: e => qtyText(e.meterSpan) },
    { key: 'u', header: 'لتر / وحدة', num: true, title: 'لترات الصرف بعد أول قراءة ÷ فرق عداد المعدة (ساعة أو كم)', render: e => e.litersPerUnit != null ? <b data-lpu>{e.litersPerUnit.toLocaleString('en-US', { maximumFractionDigits: 2 })}</b> : '—' },
    { key: 'last', header: 'آخر صرف', render: e => <DateCell iso={e.last} /> },
  ]
  return (
    <>
      <PageHeader title={site?.name ?? d?.site.name ?? 'الموقع'} icon={Building} crumbs={[{ label: 'مواقعي', to: '/portal/sites' }]}
        subtitle={[site?.project, site?.site ?? d?.site.site].filter(Boolean).join(' · ')}
        actions={d && <DocExport portal title="معادلة رصيد الموقع" no={d.site.name} path={`/api/portal/sites/${id}/consumption?${p.qs}`} data={d} date={p.to} fields={[
          { path: 'site.name', label: 'الموقع' }, { path: 'site.site', label: 'العنوان' }, { path: 'totals.received', label: 'المستلم', type: 'number' }, { path: 'totals.issued', label: 'المصروف', type: 'number' },
          { path: 'totals.direct', label: 'تزويد مباشر', type: 'number' }, { path: 'totals.consumed', label: 'الاستهلاك', type: 'number' }, { path: 'totals.closing', label: 'رصيد الإقفال', type: 'number' }]}
          sheets={[{ name: 'الخزانات', rows: 'tanks', columns: [{ path: 'name', label: 'الخزان' }, { path: 'product', label: 'المنتج' }, { path: 'opening', label: 'الافتتاحي', type: 'number', sum: true },
            { path: 'received', label: 'المستلم', type: 'number', sum: true }, { path: 'issued', label: 'المصروف', type: 'number', sum: true }, { path: 'transfers', label: 'التحويلات', type: 'number', sum: true },
            { path: 'counts', label: 'فروق الجرد', type: 'number', sum: true }, { path: 'closing', label: 'الإقفال', type: 'number', sum: true }, { path: 'balanceNow', label: 'الرصيد الآن', type: 'number', sum: true }] },
            { name: 'الاستلامات', rows: 'tanks[].receipts[]', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'tripNo', label: 'الرحلة' }, { path: 'orderNo', label: 'الطلب' },
              { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'meterDelivered', label: 'عداد التسليم', type: 'number' }, { path: 'receiptNo', label: 'سند الاستلام' }] },
            { name: 'المعدات', rows: 'equipment', columns: [{ path: 'equipment', label: 'المعدة' }, { path: 'liters', label: 'اللترات', type: 'number', sum: true }, { path: 'fromTank', label: 'من الخزان', type: 'number', sum: true },
              { path: 'direct', label: 'مباشر', type: 'number', sum: true }, { path: 'times', label: 'المرات', type: 'int', sum: true }, { path: 'meterSpan', label: 'تقدم العداد', type: 'number' }, { path: 'litersPerUnit', label: 'لتر/وحدة', type: 'number' }] }]} />} />
      <Toolbar className="pt-filter">{p.filter}</Toolbar>
      {q.error && <div className="err" role="alert">{(q.error as Error).message}</div>}
      <StatStrip label="خلاصة الفترة" min={150}>
        <StatTile label="المستلم" value={liters(d?.totals.received)} unit="لتر" icon={PackageCheck} scopeLabel={p.label} data-total="received" />
        <StatTile label="المصروف" value={liters(d?.totals.issued)} unit="لتر" icon={Fuel} data-total="issued" />
        {(d?.totals.direct ?? 0) > 0 && <StatTile label="تزويد مباشر للمعدات" value={liters(d?.totals.direct)} unit="لتر" sub="من الصهريج، خارج رصيد الخزان" data-total="direct" />}
        <StatTile label="رصيد الإقفال" value={liters(d?.totals.closing)} unit="لتر" icon={Droplets} tone="info" data-total="closing" />
        <StatTile label="صرف بلا معدة" value={liters(d?.totals.withoutEquipment)} unit="لتر" tone={d?.totals.withoutEquipment ? 'warn' : ''} data-total="no-equipment" />
      </StatStrip>
      {d?.tanks.map(t => (
        <Card key={t.id} title={`${t.name} — ${t.product}`} icon={Container} data-tank={t.name} flush
          sub={<>الرصيد الدفتري الآن <b className="num">{liters(t.balanceNow)}</b> لتر{t.sensor != null && <> · الحساس <span className="num">{liters(t.sensor)}</span></>}</>}>
          <div className="pt-eq" role="group" aria-label={`معادلة رصيد ${t.name}`} data-equation>
            <Term k="أول الفترة" v={liters(t.opening)} />
            <Op>+</Op><Term k="المستلم" v={liters(t.received)} tone="ok" data="received" />
            <Op>−</Op><Term k="المصروف" v={liters(t.issued)} data="issued" />
            {(t.transfers !== 0 || t.counts !== 0) && <><Op>±</Op><Term k="تحويل وجرد" v={sign(t.transfers + t.counts)} /></>}
            <Op>=</Op><Term k="آخر الفترة" v={liters(t.closing)} strong data="closing" />
          </div>
          <h3 className="pt-h3 pad">الاستلامات <small className="sub">({t.receipts.length}) — كمية العداد مقابل سند الاستلام</small></h3>
          <DataTable columns={rcols} rows={t.receipts} rowKey={(r, i) => (r.tripId ?? '') + i} rowAttrs={r => ({ 'data-receipt': r.tripNo })}
            rowClass={r => r.meterDelivered != null && r.receiptQty != null && Math.abs(r.meterDelivered - r.receiptQty) >= 0.5 ? 'warnrow' : undefined}
            empty="لا استلامات في هذه الفترة." />
        </Card>))}
      {d && d.tanks.length === 0 && <Card><EmptyState icon={Container} title="لا خزانات مسجلة لهذا الموقع" /></Card>}
      <Card title="الاستهلاك حسب المعدة" icon={Cog} flush data-card="equipment"
        sub="كل صرف من الخزان مسجل باسم المعدة وقراءة عدادها؛ اللتر لكل وحدة = اللترات بعد أول قراءة ÷ فرق العداد.">
        <DataTable columns={ecols} rows={d?.equipment} rowKey={e => e.equipment} loading={q.isLoading} rowAttrs={e => ({ 'data-equipment': e.equipment })}
          empty="لا صرف في هذه الفترة." />
      </Card>
    </>
  )
}
const qtyText = (v?: number | null) => v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 1 })
const Op = ({ children }: { children: string }) => <span className="pt-eq-op" aria-hidden>{children}</span>
function Term({ k, v, tone, strong, data }: { k: string; v: string; tone?: 'ok'; strong?: boolean; data?: string }) {
  return <span className={`pt-eq-t${tone ? ' ' + tone : ''}${strong ? ' strong' : ''}`} data-term={data}><small>{k}</small><b className="num">{v}</b></span>
}

// ── «التوريدات» ──────────────────────────────────────────────────────────────────────────────────────────────
const DELIVERY_X: XField[] = [{ path: 'no', label: 'الرحلة' }, { path: 'site', label: 'الموقع' }, { path: 'orderNo', label: 'الطلب' }, { path: 'product', label: 'المنتج' }, { path: 'at', label: 'الوقت', type: 'datetime' },
  { path: 'delivered', label: 'المسلّم', type: 'number', sum: true }, { path: 'received', label: 'المستلم', type: 'number', sum: true }, { path: 'meter', label: 'قراءة العداد', type: 'number' },
  { path: 'receiptNo', label: 'سند الاستلام' }, { path: 'direct', label: 'تزويد مباشر', type: 'number', sum: true }, { path: 'equipment', label: 'المعدات' }, { path: 'recipient', label: 'المستلم' }]
const PORTAL_TANK_X: XField[] = [{ path: 'name', label: 'الخزان' }, { path: 'product', label: 'المنتج' }, { path: 'capacity', label: 'السعة', type: 'number', sum: true }, { path: 'balance', label: 'الرصيد', type: 'number', sum: true },
  { path: 'safetyLevel', label: 'حد الأمان', type: 'number' }, { path: 'low', label: 'تحت حد الأمان', type: 'bool' }]

interface DeliveryStop {
  seq: number; site: string; delivered: number; target: 'tank' | 'equipment'; equipment?: string; equipmentMeter?: number; operator?: string
  recipient?: { name: string; phone?: string; method: 'Signature' | 'Code'; at: string; signature: boolean } | null
}
interface DeliveryRow {
  id: string; no: string; site?: string; orderNo?: string; product: string; at?: string; delivered: number; received?: number; meter?: number; receiptNo: string
  direct: number; equipment: string; recipient: string; stops: DeliveryStop[]
}
interface DeliveriesResp { summary: { trips: number; delivered: number; direct: number; confirmed: number }; rows: DeliveryRow[] }
interface DeliveryCode { tripId: string; no: string; seq: number; site: string; driver?: string; plate?: string; expiresAt: string; code?: string }

/** «رموز التسليم»: a driver at the gate asked for a one-time code; the site gives it to him to confirm the delivery. */
function DeliveryCodes() {
  const q = useQuery({ queryKey: ['portal', 'delivery-codes'], queryFn: () => api<DeliveryCode[]>('/api/portal/deliveries/codes'), refetchInterval: 30_000 })
  if (!q.data?.length) return null
  return (
    <Card title="رموز التسليم النشطة" icon={KeyRound} className="pt-gap" data-codes>
      <p className="pt-hint">أعطِ الرمز للسائق عند البوابة بعد التأكد من الكمية؛ يؤكد به استلامكم للتوريد. لا يراه السائق في تطبيقه.</p>
      <ul className="pt-codes">
        {q.data.map(c => <li key={c.tripId + c.seq} data-code-trip={c.no}>
          <span><b className="num">{c.no}</b><small>{c.site}{c.driver ? ` · ${c.driver}` : ''}{c.plate ? ` · ${c.plate}` : ''}</small></span>
          <b className="num pt-code" data-code>{c.code ?? '—'}</b>
          <small>ينتهي <DateCell iso={c.expiresAt} /></small>
        </li>)}
      </ul>
    </Card>
  )
}

function SignatureButton({ tripId, seq, label }: { tripId: string; seq: number; label: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function open() { setBusy(true); try { setUrl(await blobUrl(`/api/portal/deliveries/${tripId}/signature?seq=${seq}`)) } finally { setBusy(false) } }
  return <>
    <Button size="sm" variant="quiet" icon={PenLine} loading={busy} onClick={open} data-signature>التوقيع</Button>
    <Modal open={!!url} onClose={() => { if (url) URL.revokeObjectURL(url); setUrl(null) }} title={`توقيع المستلم: ${label}`}>
      {url && <img src={url} alt="توقيع المستلم" className="pt-sig" />}
    </Modal>
  </>
}

function RecipientCell({ r }: { r: DeliveryRow }) {
  const confirmed = r.stops.filter(s => s.recipient)
  if (!confirmed.length) return <Badge tone="muted">بلا تأكيد</Badge>
  return <span className="pt-rcp">{confirmed.map(s => <span key={s.seq} data-recipient={s.recipient!.name}>
    <CellText main={s.recipient!.name} sub={`${s.recipient!.method === 'Code' ? 'برمز لمرة واحدة' : 'بالتوقيع'}${s.recipient!.phone ? ` · ${s.recipient!.phone}` : ''}`} />
    {s.recipient!.signature && <SignatureButton tripId={r.id} seq={s.seq} label={`${r.no} / ${s.recipient!.name}`} />}
  </span>)}</span>
}

export function ContractorDeliveries() {
  const p = usePeriod()
  const sites = usePortalSites()
  const [siteId, setSiteId] = useSiteParam()
  const q = useQuery({ queryKey: ['portal', 'deliveries', siteId, p.qs], queryFn: () => api<DeliveriesResp>(`/api/portal/deliveries?${p.qs}${siteId ? `&siteId=${siteId}` : ''}`) })
  const s = q.data?.summary
  const cols: Column<DeliveryRow>[] = [
    { key: 'no', header: 'الرحلة', sm: 'lead', render: r => <CellText main={<span className="num">{r.no}</span>} sub={r.orderNo ? `الطلب ${r.orderNo}` : undefined} strong /> },
    { key: 'at', header: 'التسليم', render: r => <DateCell iso={r.at} /> },
    { key: 'site', header: 'الموقع', wrap: true, render: r => r.site ?? '—' },
    { key: 'p', header: 'المنتج', render: r => r.product },
    { key: 'd', header: 'المسلّم', num: true, render: r => <b>{liters(r.delivered)}</b> },
    { key: 'm', header: 'العداد', num: true, render: r => liters(r.meter) },
    { key: 'r', header: 'سند الاستلام', num: true, render: r => <CellText main={liters(r.received)} sub={r.receiptNo || undefined} subNum /> },
    { key: 'eq', header: 'تزويد مباشر', num: true, wrap: true, render: r => r.direct > 0 ? <CellText main={liters(r.direct)} sub={r.equipment} /> : '—' },
    { key: 'rc', header: 'المستلم', wrap: true, sm: 'full', render: r => <RecipientCell r={r} /> },
    { key: 'c', header: 'المطابقة', render: r => <Check r={{ at: '', qty: r.delivered, meterDelivered: r.meter, receiptQty: r.received }} /> },
  ]
  return (
    <>
      <PageHeader title="التوريدات" icon={PackageCheck} subtitle="الرحلات المعتمدة إلى مواقعك: الكمية المسلّمة وقراءة العداد وسند الاستلام، ومن استلمها، والتزويد المباشر للمعدات." />
      <DeliveryCodes />
      <StatStrip label="إجماليات الفترة" min={170}>
        <StatTile label="التوريدات" value={s ? s.trips : '—'} unit="رحلة" scopeLabel={p.label} data-total="trips" />
        <StatTile label="المسلّم" value={liters(s?.delivered)} unit="لتر" tone="info" data-total="delivered" />
        <StatTile label="منها تزويد مباشر للمعدات" value={liters(s?.direct)} unit="لتر" data-total="direct" />
        <StatTile label="مؤكدة من المستلم" value={s ? s.confirmed : '—'} unit="رحلة" tone="ok" data-total="confirmed" />
      </StatStrip>
      <ListCard data-list="deliveries" toolbar={<Toolbar end={<><span className="ds-count num">{q.data?.rows.length ?? 0}</span>
        <ExportButton portal title="التوريدات" path={`/api/portal/deliveries?${p.qs}${siteId ? `&siteId=${siteId}` : ''}`} sheets={[{ name: 'التوريدات', rows: 'rows', columns: DELIVERY_X },
          { name: 'نقاط التسليم', rows: 'rows[].stops[]', columns: [{ path: 'seq', label: '#', type: 'int' }, { path: 'site', label: 'الموقع' }, { path: 'delivered', label: 'المسلّم', type: 'number', sum: true },
            { path: 'target', label: 'إلى', map: { tank: 'خزان', equipment: 'معدة' } }, { path: 'equipment', label: 'المعدة' }, { path: 'equipmentMeter', label: 'عداد المعدة', type: 'number' },
            { path: 'recipient.name', label: 'المستلم' }, { path: 'recipient.at', label: 'وقت الاستلام', type: 'datetime' }] }]}
          filters={`الفترة ${p.from} ← ${p.to}${siteId ? ` · الموقع: ${sites.data?.find(x => x.id === siteId)?.name ?? ''}` : ''}`} /></>}>
        {(sites.data?.length ?? 0) > 1 && <select aria-label="الموقع" value={siteId} onChange={e => setSiteId(e.target.value)}><option value="">كل المواقع</option>{sites.data?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        {p.filter}</Toolbar>}>
        <DataTable columns={cols} rows={q.data?.rows} rowKey={r => r.id} loading={q.isLoading} error={q.error} rowAttrs={r => ({ 'data-trip': r.no })}
          empty={<EmptyState icon={PackageCheck} title="لا توريدات معتمدة في هذه الفترة" />} />
      </ListCard>
    </>
  )
}
function useSiteParam(): [string, (v: string) => void] {
  const [sp, setSp] = useSearchParams()
  return [sp.get('siteId') ?? '', v => { const n = new URLSearchParams(sp); if (v) n.set('siteId', v); else n.delete('siteId'); setSp(n, { replace: true }) }]
}

// ── «تكلفة المواقع» ──────────────────────────────────────────────────────────────────────────────────────────
interface CostSite { siteId: string; site: string; project?: string; invoices: number; liters: number; subtotal: number; vat: number; total: number; paid: number; due: number; perLiter?: number }
interface CostInvoice { id: string; no: string; customerId: string; site: string; issuedAt?: string; subtotal: number; vat: number; total: number; paid: number; due: number; liters: number }
interface CostsResp { summary: { liters: number; total: number; paid: number; due: number }; sites: CostSite[]; invoices: CostInvoice[] }

export function SiteCosts() {
  const p = usePeriod()
  const q = useQuery({ queryKey: ['portal', 'site-costs', p.qs], queryFn: () => api<CostsResp>(`/api/portal/site-costs?${p.qs}`) })
  const s = q.data?.summary
  const scols: Column<CostSite>[] = [
    { key: 's', header: 'الموقع', sm: 'lead', wrap: true, render: r => <CellText main={<b>{r.site}</b>} sub={r.project} /> },
    { key: 'n', header: 'الفواتير', num: true, render: r => r.invoices },
    { key: 'l', header: 'اللترات', num: true, render: r => liters(r.liters) },
    { key: 't', header: 'الإجمالي', num: true, render: r => <b>{money(r.total)}</b> },
    { key: 'p', header: 'المدفوع', num: true, render: r => money(r.paid) },
    { key: 'd', header: 'المتبقي', num: true, render: r => r.due > 0 ? <b className="pt-due">{money(r.due)}</b> : money(r.due) },
    { key: 'pl', header: 'التكلفة للتر', num: true, render: r => <b data-per-liter>{r.perLiter != null ? r.perLiter.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : '—'}</b> },
  ]
  const icols: Column<CostInvoice>[] = [
    { key: 'no', header: 'الفاتورة', sm: 'lead', render: r => <CellText main={<span className="num">{r.no}</span>} sub={r.site} strong /> },
    { key: 'at', header: 'تاريخ الإصدار', render: r => <DateCell iso={r.issuedAt} time={false} /> },
    { key: 'l', header: 'اللترات', num: true, render: r => liters(r.liters) },
    { key: 'st', header: 'قبل الضريبة', num: true, render: r => money(r.subtotal) },
    { key: 'v', header: 'الضريبة', num: true, render: r => money(r.vat) },
    { key: 't', header: 'الإجمالي', num: true, render: r => <b>{money(r.total)}</b> },
    { key: 'p', header: 'المدفوع', num: true, render: r => money(r.paid) },
    { key: 'd', header: 'المتبقي', num: true, render: r => money(r.due) },
    { key: 'pdf', header: '', smLabel: 'المستند', render: r => <OfficialPdfButton compact path={`/api/portal/invoices/${r.id}/pdf`} name={`فاتورة ${r.no}`} /> },
  ]
  return (
    <>
      <PageHeader title="تكلفة المواقع" icon={Receipt} subtitle="ما فُوتر على كل موقع من فواتير صادرة، والمدفوع والمتبقي، والتكلفة لكل لتر مسلّم."
/>
      <StatStrip label="إجماليات الفترة" min={160}>
        <StatTile label="اللترات المفوترة" value={liters(s?.liters)} unit="لتر" scopeLabel={p.label} data-total="liters" />
        <StatTile label="الإجمالي" value={money(s?.total)} unit="ر.س" tone="info" data-total="total" />
        <StatTile label="المدفوع" value={money(s?.paid)} unit="ر.س" tone="ok" data-total="paid" />
        <StatTile label="المتبقي" value={money(s?.due)} unit="ر.س" tone={s?.due ? 'warn' : ''} data-total="due" />
      </StatStrip>
      <ListCard data-list="site-costs" toolbar={<Toolbar end={<ExcelButton path={`/api/portal/site-costs?${p.qs}&format=xlsx`} title={`تكلفة المواقع ${p.from} ${p.to}`} />}>{p.filter}</Toolbar>}>
        <DataTable columns={scols} rows={q.data?.sites} rowKey={r => r.siteId} loading={q.isLoading} error={q.error} rowAttrs={r => ({ 'data-site': r.site })}
          empty="لا مواقع." />
      </ListCard>
      <Card title="الفواتير الصادرة" icon={Receipt} flush className="pt-gap">
        <DataTable columns={icols} rows={q.data?.invoices} rowKey={r => r.id} rowAttrs={r => ({ 'data-invoice': r.no })} empty="لا فواتير صادرة في هذه الفترة." />
      </Card>
    </>
  )
}

// ── «عروض الأسعار»: quotes offered to the contractor's sites (selling price only), each with its «PDF رسمي» ───────────────
interface PortalQuote { id: string; no: string; site: string; product: string; typeLabel: string; qty: number; basisLabel: string; rate: number; estTrips: number; amount: number
  fuelPricePerLiter?: number | null; fuelAmount: number; validUntil: string; status: string; statusLabel: string; createdAt: string }
const QUOTE_TONE: Record<string, 'ok' | 'info' | 'neutral'> = { Approved: 'info', Converted: 'ok', Expired: 'neutral' }
const QUOTES_X: XField[] = [{ path: 'no', label: 'العرض' }, { path: 'site', label: 'الموقع' }, { path: 'typeLabel', label: 'النوع' }, { path: 'product', label: 'المنتج' },
  { path: 'qty', label: 'الكمية (لتر)', type: 'number', sum: true }, { path: 'basisLabel', label: 'أساس السعر' }, { path: 'rate', label: 'سعر النقل', type: 'money' },
  { path: 'amount', label: 'قيمة النقل', type: 'money', sum: true }, { path: 'fuelAmount', label: 'قيمة الوقود', type: 'money', sum: true }, { path: 'validUntil', label: 'صالح حتى', type: 'date' },
  { path: 'statusLabel', label: 'الحالة' }, { path: 'createdAt', label: 'التاريخ', type: 'datetime' }]

export function ContractorQuotes() {
  const q = useQuery({ queryKey: ['portal', 'quotes'], queryFn: () => api<PortalQuote[]>('/api/portal/quotes') })
  const cols: Column<PortalQuote>[] = [
    { key: 'no', header: 'العرض', sm: 'lead', render: r => <CellText main={<span className="num">{r.no}</span>} sub={r.site} strong /> },
    { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.createdAt} time={false} /> },
    { key: 'p', header: 'المنتج', render: r => <CellText main={r.product} sub={r.typeLabel} /> },
    { key: 'q', header: 'الكمية', num: true, render: r => liters(r.qty) },
    { key: 'r', header: 'سعر النقل', num: true, render: r => <CellText main={money(r.rate)} sub={r.basisLabel} /> },
    { key: 'a', header: 'الإجمالي قبل الضريبة', num: true, render: r => <b>{money(r.amount + r.fuelAmount)}</b> },
    { key: 'v', header: 'صالح حتى', render: r => <span className="num">{r.validUntil}</span> },
    { key: 's', header: 'الحالة', render: r => <Badge tone={QUOTE_TONE[r.status] ?? 'neutral'} dot data-status={r.status}>{r.statusLabel}</Badge> },
    { key: 'pdf', header: '', smLabel: 'المستند', render: r => <OfficialPdfButton compact path={`/api/portal/quotes/${r.id}/pdf`} name={`عرض سعر ${r.no}`} /> },
  ]
  return (
    <>
      <PageHeader title="عروض الأسعار" icon={FileText} subtitle="عروض الأسعار المقدَّمة لمواقعك: السعر والكمية والصلاحية، وكل عرض بملف «PDF رسمي»." />
      <ListCard data-list="quotes" toolbar={<Toolbar end={<ExportButton portal title="عروض الأسعار" path="/api/portal/quotes" columns={QUOTES_X} />}><span className="ds-count num">{q.data?.length ?? 0} عرض</span></Toolbar>}>
        <DataTable columns={cols} rows={q.data} rowKey={r => r.id} loading={q.isLoading} error={q.error} rowAttrs={r => ({ 'data-quote': r.no })}
          empty={<EmptyState icon={FileText} title="لا توجد عروض أسعار" text="يظهر العرض هنا بعد اعتماده وتقديمه لموقعك." />} />
      </ListCard>
    </>
  )
}

// ── «القابلة للإرجاع»: pallets, IBC containers and drums at the contractor's sites (no values or charges) ─────────
interface RtBatch { id: string; code: string; kindLabel: string; description?: string | null; qty: number; returned: number; lost: number; damaged: number; outstanding: number
  dueBack?: string | null; daysLate: number; state: string; stateLabel: string; deliveredAt: string; tripNo?: string | null }
interface RtSite { site: { id: string; name: string; site: string }; summary: { outstanding: number; overdue: number; overdueItems: number }
  balances: { kind: string; label: string; delivered: number; returned: number; lost: number; damaged: number; outstanding: number; overdue: number }[]; batches: RtBatch[] }
const rtDay = (iso?: string | null) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—'

export function ContractorReturnables() {
  const q = useQuery({ queryKey: ['portal', 'returnables'], queryFn: () => api<RtSite[]>('/api/portal/returnables') })
  const all = q.data ?? []
  const out = all.reduce((a, s) => a + s.summary.outstanding, 0)
  const late = all.reduce((a, s) => a + s.summary.overdueItems, 0)
  const cols: Column<RtBatch>[] = [
    { key: 'c', header: 'الدفعة', sm: 'lead', render: b => <CellText strong mainNum main={b.code} sub={`${b.kindLabel}${b.description ? ` · ${b.description}` : ''}`} /> },
    { key: 'd', header: 'التسليم', render: b => <CellText main={<DateCell iso={b.deliveredAt} time={false} />} sub={b.tripNo ?? undefined} subNum /> },
    { key: 'q', header: 'سُلّم', num: true, render: b => b.qty },
    { key: 'r', header: 'أُرجع', num: true, render: b => b.returned },
    { key: 'o', header: 'لديكم', num: true, render: b => <b>{b.outstanding}</b> },
    { key: 'due', header: 'موعد الإرجاع', render: b => <span className="num">{rtDay(b.dueBack)}</span> },
    { key: 's', header: 'الحالة', render: b => <Badge tone={b.state === 'overdue' ? 'crit' : b.state === 'closed' ? 'muted' : 'info'} dot>{b.stateLabel}</Badge> },
  ]
  return (
    <>
      <PageHeader title="القابلة للإرجاع" icon={Boxes} actions={<ExportButton portal title="القابلة للإرجاع" path="/api/portal/returnables" sheets={[{ name: 'الدفعات', rows: '[].batches[]', columns: [
        { path: 'code', label: 'الدفعة' }, { path: 'kindLabel', label: 'النوع' }, { path: 'description', label: 'الوصف' }, { path: 'qty', label: 'سُلّم', type: 'int', sum: true }, { path: 'returned', label: 'أُرجع', type: 'int', sum: true },
        { path: 'lost', label: 'مفقود', type: 'int', sum: true }, { path: 'damaged', label: 'تالف', type: 'int', sum: true }, { path: 'outstanding', label: 'لديكم', type: 'int', sum: true },
        { path: 'deliveredAt', label: 'سُلّم في', type: 'date' }, { path: 'dueBack', label: 'موعد الإرجاع', type: 'date' }, { path: 'daysLate', label: 'أيام التأخير', type: 'int' }, { path: 'stateLabel', label: 'الحالة' }, { path: 'tripNo', label: 'الرحلة' }] },
        { name: 'الأرصدة حسب الموقع', columns: [{ path: 'site.name', label: 'الموقع' }, { path: 'summary.outstanding', label: 'لديكم', type: 'int', sum: true }, { path: 'summary.overdue', label: 'دفعات متأخرة', type: 'int', sum: true },
          { path: 'summary.overdueItems', label: 'وحدات متأخرة', type: 'int', sum: true }] }]} />} subtitle="الطبالي وحاويات IBC والبراميل الموجودة في مواقعك ومواعيد إرجاعها. أرجِعها في موعدها لتجنّب رسوم التأخير." />
      {q.error && <div className="err" role="alert">{(q.error as Error).message}</div>}
      {q.isLoading && <Card><Skeleton lines={4} h={16} gap={12} /></Card>}
      {q.data && <StatStrip label="الملخص" min={150}>
        <StatTile label="لديكم الآن" value={out} icon={Boxes} data-k="outstanding" />
        <StatTile label="متأخر عن موعده" value={late} tone={late ? 'crit' : ''} data-k="overdue" />
      </StatStrip>}
      {all.filter(s => s.batches.length > 0).map(s => (
        <ListCard key={s.site.id} data-rt-site={s.site.name} toolbar={<div className="ds-toolbar"><b>{s.site.name}</b><span className="sub">{s.balances.map(k => `${k.label}: ${k.outstanding}`).join(' · ')}</span></div>}>
          <DataTable className="ds-table stack" columns={cols} rows={s.batches} rowKey={b => b.id} rowClass={b => b.state === 'overdue' ? 'flag' : undefined} rowAttrs={b => ({ 'data-code': b.code })} />
        </ListCard>))}
      {q.data && all.every(s => s.batches.length === 0) && <Card><EmptyState icon={Boxes} title="لا طبالي ولا حاويات مسجلة على مواقعك." /></Card>}
    </>
  )
}
