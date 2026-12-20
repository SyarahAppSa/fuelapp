// «القابلة للإرجاع»: pallets, IBC containers and drums left at customer sites. Each delivery is a batch with a code (QR), a due-back date and
// its movements (returned / lost / damaged, linked to a trip where relevant). Late or lost items become a return charge on the trip
// (TripCharge, kind Return), approved like any other charge.
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Boxes, CalendarClock, Coins, PackagePlus, Printer, QrCode, Undo2 } from 'lucide-react'
import { api, can, post, type Me } from '../api'
import { TripLink } from '../ui'
import { qrDataUrl } from '../custody'
import {
  Alert, Badge, Button, Card, CellText, DataTable, DateCell, DocExport, Drawer, EmptyState, ExportButton, filterText, type XField, type XSheet, FactList, Field, Modal, PageHeader, Skeleton, StatStrip, StatTile, StatusTabs, ListCard, useToast, type Column,
} from '../ds'
import { KIND_LABEL, day, n0, rtQr, useSitePicks, type ReturnableBatch, type ReturnableKind, type ReturnableSummary, type SiteReturnables as SiteData } from '../sitegaps'

const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)
const plusDays = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 10)
const stateTone = (b: ReturnableBatch) => b.state === 'overdue' ? 'crit' : b.state === 'closed' ? 'muted' : 'info'

export const batchCols = (onOpen?: (b: ReturnableBatch) => void, site = true): Column<ReturnableBatch>[] => [
  { key: 'code', header: 'الدفعة', sm: 'lead', render: b => <CellText strong mainNum main={onOpen ? <button className="sg-link num" onClick={e => { e.stopPropagation(); onOpen(b) }}>{b.code}</button> : b.code}
    sub={`${b.kindLabel}${b.description ? ` · ${b.description}` : ''}`} /> },
  ...(site ? [{ key: 'site', header: 'الموقع', render: (b: ReturnableBatch) => b.site }] : []),
  { key: 'qty', header: 'سُلّم', num: true, render: b => b.qty },
  { key: 'ret', header: 'أُرجع', num: true, render: b => b.returned },
  { key: 'lost', header: 'مفقود/تالف', num: true, render: b => b.lost + b.damaged ? <span className="sg-bad">{b.lost + b.damaged}</span> : 0 },
  { key: 'out', header: 'في الموقع', num: true, render: b => <b>{b.outstanding}</b> },
  { key: 'due', header: 'موعد الإرجاع', render: b => <CellText mainNum main={day(b.dueBack)} sub={b.tripNo ? `الرحلة ${b.tripNo}` : undefined} subNum /> },
  { key: 'st', header: 'الحالة', render: b => <Badge tone={stateTone(b)} dot>{b.stateLabel}</Badge> },
]

export const RET_X: XField[] = [
  { path: 'code', label: 'الدفعة' }, { path: 'kindLabel', label: 'النوع' }, { path: 'description', label: 'الوصف' }, { path: 'site', label: 'الموقع' },
  { path: 'qty', label: 'سُلّم', type: 'int', sum: true }, { path: 'returned', label: 'أُرجع', type: 'int', sum: true }, { path: 'lost', label: 'مفقود', type: 'int', sum: true },
  { path: 'damaged', label: 'تالف', type: 'int', sum: true }, { path: 'outstanding', label: 'في الموقع', type: 'int', sum: true }, { path: 'deliveredAt', label: 'تاريخ التسليم', type: 'date' },
  { path: 'dueBack', label: 'موعد الإرجاع', type: 'date' }, { path: 'daysLate', label: 'أيام التأخير', type: 'int' }, { path: 'stateLabel', label: 'الحالة' },
  { path: 'tripNo', label: 'الرحلة' }, { path: 'orderNo', label: 'الطلب' }, { path: 'unitValue', label: 'قيمة الوحدة', type: 'money' },
  { path: 'lateFeePerDay', label: 'رسم التأخير/يوم', type: 'money' }, { path: 'suggestedCharge', label: 'الرسوم المقترحة', type: 'money', sum: true }, { path: 'note', label: 'ملاحظة' },
]
const BATCH_FIELDS: XField[] = RET_X.map(c => ({ ...c, path: `batch.${c.path}`, sum: undefined }))
const BATCH_SHEETS: XSheet[] = [
  { name: 'الحركات', rows: 'movements', columns: [{ path: 'typeLabel', label: 'الحركة' }, { path: 'qty', label: 'العدد', type: 'int', sum: true }, { path: 'at', label: 'التاريخ', type: 'datetime' },
    { path: 'by', label: 'بواسطة' }, { path: 'tripNo', label: 'الرحلة' }, { path: 'note', label: 'ملاحظة' }] },
  { name: 'رسوم الإرجاع', rows: 'charges', columns: [{ path: 'amount', label: 'المبلغ', type: 'money', sum: true },
    { path: 'status', label: 'الحالة', map: { Pending: 'بانتظار الاعتماد', Approved: 'معتمدة', Rejected: 'مرفوضة' } }, { path: 'createdAt', label: 'التاريخ', type: 'datetime' }, { path: 'note', label: 'ملاحظة' }] },
]

/** «القابلة للإرجاع» on the site page: balance per kind, the site's batches, new delivery. */
export function SiteReturnables({ siteId }: { siteId: string }) {
  const q = useQuery({ queryKey: ['returnables', 'site', siteId], queryFn: () => api<SiteData & { can: { edit: boolean; charge: boolean }; trips?: { id: string; no: string }[] | null }>(`/api/returnables/sites/${siteId}`) })
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const d = q.data
  if (q.isError) return null
  return (
    <Card title="القابلة للإرجاع" icon={Boxes} className="sg-site-rt" data-returnables={siteId}
      actions={d?.can.edit && <Button size="sm" icon={PackagePlus} onClick={() => setAdding(true)}>تسليم جديد</Button>}>
      {!d ? <Skeleton lines={3} h={16} gap={10} /> : d.balances.length === 0 ? <EmptyState icon={Boxes} title="لا طبالي ولا حاويات مسلّمة لهذا الموقع." /> : (
        <div className="sg-section">
          <div className="sg-kinds">
            {d.balances.map(k => (
              <div key={k.kind} className={`sg-kind${k.overdue ? ' late' : ''}`} data-kind={k.kind} data-outstanding={k.outstanding}>
                <div className="sg-kind-h"><b>{k.label}</b>{k.overdue > 0 && <Badge tone="crit">متأخر {k.overdue}</Badge>}</div>
                <div className="sg-kind-v num">{k.outstanding}<small>في الموقع</small></div>
                <div className="sg-kind-f"><span>سُلّم <b className="num">{k.delivered}</b></span><span>أُرجع <b className="num">{k.returned}</b></span>
                  {k.lost > 0 && <span>مفقود <b className="num">{k.lost}</b></span>}{k.damaged > 0 && <span>تالف <b className="num">{k.damaged}</b></span>}</div>
              </div>))}
          </div>
          <div className="ds-list"><DataTable className="ds-table stack" columns={batchCols(b => setOpen(b.id), false)} rows={d.batches.slice(0, 12)} rowKey={b => b.id}
            rowClass={b => b.state === 'overdue' ? 'flag' : undefined} onRowClick={b => setOpen(b.id)} rowAttrs={b => ({ 'data-code': b.code })} /></div>
          <Link to={`/returnables?site=${siteId}`} className="sub">كل دفعات الموقع ←</Link>
        </div>)}
      <BatchDrawer id={open} onClose={() => setOpen(null)} />
      {d && <NewBatch open={adding} onClose={() => setAdding(false)} siteId={siteId} trips={d.trips ?? []} />}
    </Card>
  )
}

/** New delivery of returnables to a site. */
function NewBatch({ open, onClose, siteId, trips }: { open: boolean; onClose: () => void; siteId?: string; trips?: { id: string; no: string }[] }) {
  const sites = useSitePicks(open && !siteId)
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('')
    const f = new FormData(e.currentTarget)
    const s = (k: string) => { const v = String(f.get(k) ?? '').trim(); return v || null }
    const nn = (k: string) => s(k) == null ? null : Number(s(k))
    setBusy(true)
    try {
      const r = await post<{ batch: ReturnableBatch }>('/api/returnables/batches', {
        customerId: siteId ?? s('customerId'), kind: s('kind'), qty: Number(s('qty')), description: s('description'), dueBack: s('dueBack'),
        unitValue: nn('unitValue'), lateFeePerDay: nn('lateFeePerDay'), tripId: s('tripId'), note: s('note'),
      })
      toast({ tone: 'ok', text: `سُجّلت الدفعة ${r.batch?.code ?? ''}.` })
      qc.invalidateQueries({ queryKey: ['returnables'] })
      onClose()
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title="تسليم قابلة للإرجاع" width={560}>
      <form className="ds-stack" onSubmit={submit} aria-label="تسليم قابلة للإرجاع" id="rt-new">
        <div className="sg-form">
          {!siteId && <Field label="الموقع" required><select name="customerId" required defaultValue=""><option value="">اختر</option>{sites.data?.map(x => <option key={x.id} value={x.id}>{x.name} — {x.site}</option>)}</select></Field>}
          <Field label="النوع" required><select name="kind" required defaultValue="Pallet">{(Object.keys(KIND_LABEL) as ReturnableKind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
          <Field label="العدد" required><input name="qty" type="number" min={1} max={100000} required /></Field>
          <Field label="موعد الإرجاع"><input name="dueBack" type="date" min={today()} defaultValue={plusDays(14)} /></Field>
          <Field label="الوصف"><input name="description" maxLength={150} placeholder="حاويات IBC ألف لتر…" /></Field>
          {trips && trips.length > 0 && <Field label="مع الرحلة"><select name="tripId" defaultValue=""><option value="">بلا رحلة</option>{trips.map(t => <option key={t.id} value={t.id}>{t.no}</option>)}</select></Field>}
          <Field label="قيمة الوحدة" hint="لرسوم الفقد أو التلف"><input name="unitValue" type="number" min={0} step="any" /></Field>
          <Field label="رسم التأخير لكل يوم" hint="لكل وحدة متأخرة"><input name="lateFeePerDay" type="number" min={0} step="any" /></Field>
        </div>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
        {err && <Alert tone="crit" role="alert">{err}</Alert>}
        <div className="sg-actions"><Button type="submit" variant="primary" loading={busy}>حفظ التسليم</Button><Button onClick={onClose}>إلغاء</Button></div>
      </form>
    </Modal>
  )
}

interface Detail {
  batch: ReturnableBatch
  movements: { id: string; type: string; typeLabel: string; qty: number; at: string; tripId?: string | null; tripNo?: string | null; note?: string | null; by?: string }[]
  charges: { id: string; tripId: string; amount?: number | null; note?: string | null; status: string; createdAt: string }[]
  trips: { id: string; no: string }[]; can: { edit: boolean; charge: boolean }
}
const CHARGE_LABEL: Record<string, string> = { Pending: 'بانتظار الاعتماد', Approved: 'معتمدة', Rejected: 'مرفوضة' }

/** One batch: facts, QR, movements, return / loss form and the return charge. */
export function BatchDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['returnables', 'batch', id], queryFn: () => api<Detail>(`/api/returnables/batches/${id}`), enabled: !!id })
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [mode, setMode] = useState<'' | 'move' | 'charge'>('')
  const d = q.data
  const b = d?.batch
  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setErr('')
    try { await fn(); toast({ tone: 'ok', text: ok }); setMode(''); qc.invalidateQueries({ queryKey: ['returnables'] }) } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  function move(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    act(() => post(`/api/returnables/batches/${id}/movements`, { type: f.get('type'), qty: Number(f.get('qty')), tripId: f.get('tripId') || null, note: String(f.get('note') ?? '').trim() || null }), 'سُجّلت الحركة.')
  }
  function charge(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const amount = String(f.get('amount') ?? '').trim()
    act(() => post(`/api/returnables/batches/${id}/charge`, { amount: amount ? Number(amount) : null, tripId: f.get('tripId') || null, note: String(f.get('note') ?? '').trim() || null }), 'أُضيفت رسوم الإرجاع للرحلة، وتنتظر الاعتماد.')
  }
  const pending = d?.charges.some(c => c.status === 'Pending')
  const chargeable = !!b && (b.daysLate > 0 || b.lost + b.damaged > 0)
  return (
    <Drawer open={!!id} onClose={() => { setMode(''); setErr(''); onClose() }} title={b ? <>الدفعة <span className="num">{b.code}</span></> : 'الدفعة'} width={600}>
      {!d || !b ? <Skeleton lines={6} h={16} gap={12} /> : (
        <div className="sg-section" data-batch={b.code}>
          <div className="sg-qr">
            <img src={qrDataUrl(rtQr(b.code), 4)} alt={`QR ${b.code}`} />
            <div><b className="num">{b.code}</b><div>{b.kindLabel} × <span className="num">{b.qty}</span></div><div className="sub">{b.site}</div>
              <Button size="sm" variant="quiet" icon={Printer} to={`/returnables/labels?ids=${b.id}`}>طباعة الملصقات</Button>
              <DocExport compact title="دفعة قابلة للإرجاع" no={b.code} path={`/api/returnables/batches/${b.id}`} data={d} fields={BATCH_FIELDS} sheets={BATCH_SHEETS} date={b.deliveredAt} /></div>
          </div>
          <FactList items={[
            { k: 'الحالة', v: <Badge tone={stateTone(b)} dot>{b.stateLabel}</Badge> },
            { k: 'في الموقع', v: <b className="num">{b.outstanding}</b> },
            { k: 'سُلّم', v: <><span className="num">{b.qty}</span> · <DateCell iso={b.deliveredAt} /></> },
            { k: 'أُرجع / مفقود / تالف', v: <span className="num">{b.returned} / {b.lost} / {b.damaged}</span> },
            { k: 'موعد الإرجاع', v: <span className="num">{day(b.dueBack)}</span> },
            b.tripNo ? { k: 'الرحلة', v: <TripLink id={b.tripId} no={b.tripNo} /> } : null,
            b.unitValue != null ? { k: 'قيمة الوحدة', v: <span className="num">{n0(b.unitValue)}</span> } : null,
            b.lateFeePerDay != null ? { k: 'رسم التأخير/يوم', v: <span className="num">{n0(b.lateFeePerDay)}</span> } : null,
            b.suggestedCharge ? { k: 'الرسوم المقترحة', v: <b className="num">{n0(b.suggestedCharge)}</b> } : null,
            b.note ? { k: 'ملاحظة', v: b.note } : null,
          ]} />
          {err && <Alert tone="crit" role="alert">{err}</Alert>}
          <div className="sg-actions">
            {d.can.edit && b.outstanding > 0 && <Button variant={mode === 'move' ? 'secondary' : 'primary'} icon={Undo2} onClick={() => setMode(mode === 'move' ? '' : 'move')}>إرجاع / فقد</Button>}
            {d.can.charge && chargeable && !pending && <Button icon={Coins} onClick={() => setMode(mode === 'charge' ? '' : 'charge')}>رسوم الإرجاع</Button>}
          </div>
          {mode === 'move' && (
            <form className="sg-form" onSubmit={move} aria-label="حركة إرجاع">
              <Field label="الحركة" required><select name="type" defaultValue="Returned"><option value="Returned">إرجاع</option><option value="Lost">مفقود</option><option value="Damaged">تالف</option></select></Field>
              <Field label="العدد" required><input name="qty" type="number" min={1} max={b.outstanding} defaultValue={b.outstanding} required /></Field>
              <Field label="مع الرحلة"><select name="tripId" defaultValue=""><option value="">بلا رحلة</option>{d.trips.map(t => <option key={t.id} value={t.id}>{t.no}</option>)}</select></Field>
              <Field label="ملاحظة" hint="إلزامية للمفقود والتالف"><input name="note" maxLength={500} /></Field>
              <Button type="submit" variant="primary" loading={busy}>حفظ</Button>
            </form>)}
          {mode === 'charge' && (
            <form className="sg-form" onSubmit={charge} aria-label="رسوم الإرجاع">
              <Field label="المبلغ" hint={b.suggestedCharge ? `المقترح ${n0(b.suggestedCharge)}` : 'حسب العقد'}><input name="amount" type="number" min={0} step="any" defaultValue={b.suggestedCharge || ''} /></Field>
              <Field label="على الرحلة" hint="الافتراضي رحلة التسليم"><select name="tripId" defaultValue={b.tripId ?? ''}><option value="">رحلة التسليم</option>{d.trips.map(t => <option key={t.id} value={t.id}>{t.no}</option>)}</select></Field>
              <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
              <Button type="submit" variant="primary" loading={busy}>إضافة الرسوم</Button>
            </form>)}
          {pending && <Alert tone="info">على الدفعة رسوم إرجاع بانتظار الاعتماد في الرحلة.</Alert>}
          <h3 className="sg-h4"><CalendarClock size={15} aria-hidden /> الحركات</h3>
          <div className="ds-list"><DataTable className="ds-table stack" rows={d.movements} rowKey={m => m.id} rowAttrs={m => ({ 'data-move': m.type })} columns={[
            { key: 't', header: 'الحركة', sm: 'lead', render: m => <CellText main={m.typeLabel} sub={m.note ?? undefined} /> },
            { key: 'q', header: 'العدد', num: true, render: m => m.qty },
            { key: 'at', header: 'التاريخ', render: m => <CellText main={<DateCell iso={m.at} />} sub={m.by} /> },
            { key: 'tr', header: 'الرحلة', render: m => <TripLink id={m.tripId} no={m.tripNo} /> },
          ]} /></div>
          {d.charges.length > 0 && <>
            <h3 className="sg-h4"><Coins size={15} aria-hidden /> رسوم الإرجاع</h3>
            <ul className="sg-msgs">{d.charges.map(c => <li key={c.id} data-charge={c.status}><b className="num">{c.amount != null ? n0(c.amount) : '—'}</b> · {CHARGE_LABEL[c.status] ?? c.status} · {c.note}</li>)}</ul>
          </>}
        </div>)}
    </Drawer>
  )
}

export default function Returnables({ me }: { me?: Me }) {
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const tab = sp.get('tab') ?? (sp.get('site') ? 'all' : 'open')
  const site = sp.get('site') ?? ''
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const sites = useSitePicks()
  const qs = new URLSearchParams({ ...(site ? { siteId: site } : {}), ...(tab === 'overdue' ? { overdue: 'true' } : tab === 'open' ? { open: 'true' } : {}) })
  const q = useQuery({ queryKey: ['returnables', 'list', qs.toString()], queryFn: () => api<{ summary: ReturnableSummary; rows: ReturnableBatch[] }>(`/api/returnables?${qs}`) })
  const all = useQuery({ queryKey: ['returnables', 'list', site ? `siteId=${site}` : ''], queryFn: () => api<{ summary: ReturnableSummary; rows: ReturnableBatch[] }>(`/api/returnables${site ? `?siteId=${site}` : ''}`) })
  const s = all.data?.summary
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const rows = q.data?.rows
  return (
    <div className="ds-stack" data-page="returnables">
      <PageHeader title="القابلة للإرجاع" icon={Boxes} subtitle="الطبالي وحاويات IBC والبراميل في مواقع العملاء: الرصيد، مواعيد الإرجاع، المتأخر والمفقود."
        actions={<>
          {rows && rows.length > 0 && <Button variant="quiet" icon={QrCode} onClick={() => nav(`/returnables/labels?ids=${rows.slice(0, 40).map(r => r.id).join(',')}`)}>ملصقات QR</Button>}
          {can(me, 'Sites', 'Edit') && <Button variant="primary" icon={PackagePlus} onClick={() => setAdding(true)}>تسليم جديد</Button>}
        </>} />
      <StatStrip label="ملخص" min={150}>
        <StatTile label="في المواقع" value={s?.outstanding ?? '—'} icon={Boxes} sub={s?.byKind.map(k => `${k.label} ${k.outstanding}`).join(' · ') || undefined} data-k="outstanding" />
        <StatTile label="دفعات متأخرة" value={s?.overdue ?? '—'} tone={s?.overdue ? 'crit' : ''} sub={s ? `${s.overdueItems} وحدة` : undefined} onClick={() => set('tab', 'overdue')} active={tab === 'overdue'} data-k="overdue" />
        <StatTile label="مفقود" value={s?.lost ?? '—'} tone={s?.lost ? 'warn' : ''} data-k="lost" />
        <StatTile label="تالف" value={s?.damaged ?? '—'} tone={s?.damaged ? 'warn' : ''} data-k="damaged" />
      </StatStrip>
      <ListCard className="ds-list"
        tabs={<StatusTabs label="العرض" value={tab} onChange={k => set('tab', k)} items={[
          { key: 'open', label: 'في المواقع' }, { key: 'overdue', label: 'متأخرة', count: s?.overdue, tone: 'crit' }, { key: 'all', label: 'الكل', count: s?.batches },
        ]} />}
        toolbar={<div className="ds-toolbar sg-toolbar"><select aria-label="الموقع" value={site} onChange={e => set('site', e.target.value)}><option value="">كل المواقع</option>{sites.data?.map(x => <option key={x.id} value={x.id}>{x.name} — {x.site}</option>)}</select>
          <span className="ds-count num">{rows?.length ?? ''}</span>
          <ExportButton title="القابلة للإرجاع" path={`/api/returnables?${qs}`} columns={RET_X} rows="rows"
            filters={filterText([['العرض', tab === 'overdue' ? 'متأخرة' : tab === 'open' ? 'في المواقع' : 'الكل'], ['الموقع', site && sites.data?.find(x => x.id === site)?.name]])} /></div>}>
        <DataTable className="ds-table stack" columns={batchCols(b => setOpen(b.id))} rows={rows} loading={q.isLoading} error={q.error} rowKey={b => b.id}
          onRowClick={b => setOpen(b.id)} rowClass={b => b.state === 'overdue' ? 'flag' : undefined} rowAttrs={b => ({ 'data-code': b.code, 'data-state': b.state })}
          empty={<EmptyState icon={Boxes} title={tab === 'overdue' ? 'لا توجد دفعات متأخرة.' : 'لا توجد دفعات.'} />} />
      </ListCard>
      <BatchDrawer id={open} onClose={() => setOpen(null)} />
      <NewBatch open={adding} onClose={() => setAdding(false)} siteId={undefined} />
    </div>
  )
}

/** Printable QR labels: one per item of each batch («RT-…/n»), so each pallet or container carries its own. */
export function ReturnableLabels() {
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const ids = (sp.get('ids') ?? '').split(',').filter(Boolean).slice(0, 40)
  const perItem = sp.get('items') !== '0'
  const qs = useQueries({ queries: ids.map(id => ({ queryKey: ['returnables', 'batch', id], queryFn: () => api<Detail>(`/api/returnables/batches/${id}`) })) })
  const batches = qs.map(q => q.data?.batch).filter((b): b is ReturnableBatch => !!b)
  const labels = batches.flatMap(b => perItem ? Array.from({ length: Math.min(b.qty, 200) }, (_, i) => ({ b, n: i + 1 })) : [{ b, n: 0 }]).slice(0, 400)
  return (
    <>
      <PageHeader className="noprint" title="ملصقات القابلة للإرجاع" icon={QrCode} crumbs={[{ label: 'القابلة للإرجاع', to: '/returnables' }]}
        subtitle="ملصق لكل وحدة يحمل رمز الدفعة ورقم الوحدة؛ الماسح يفتح الدفعة مباشرة."
        actions={<>
          <Button variant="quiet" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button>
          <Button variant="quiet" onClick={() => { const n = new URLSearchParams(sp); n.set('items', perItem ? '0' : '1'); nav(`/returnables/labels?${n}`, { replace: true }) }}>{perItem ? 'ملصق لكل دفعة' : 'ملصق لكل وحدة'}</Button>
          <Button variant="primary" icon={Printer} disabled={!labels.length} onClick={() => window.print()}>طباعة ({labels.length})</Button>
        </>} />
      {ids.length === 0 && <div className="noprint"><Alert tone="info">لم تُحدَّد دفعات. افتح دفعة ثم «طباعة الملصقات».</Alert></div>}
      {qs.some(q => q.isLoading) && labels.length === 0 && <div className="noprint"><Skeleton lines={3} h={96} gap={10} /></div>}
      <div className="labels">
        {labels.map(({ b, n }) => (
          <div className="label" key={`${b.id}-${n}`} data-label={rtQr(b.code, n)}>
            <img src={qrDataUrl(rtQr(b.code, n), 3)} alt={`QR ${b.code}${n ? `/${n}` : ''}`} />
            <div><b className="num">{b.code}{n ? ` / ${n}` : ''}</b><div>{b.kindLabel}{n ? ` ${n} من ${b.qty}` : ` × ${b.qty}`}</div><div className="sub">{b.site}</div><div className="num sub">إرجاع حتى {day(b.dueBack)}</div></div>
          </div>))}
      </div>
    </>
  )
}
