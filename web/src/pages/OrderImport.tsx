// «استيراد الطلبات»: upload an Excel file of customer orders, review every row (OK / warning / error), fix the site match, then confirm.
// The server checks each row (site by code or name, product, quantity, date, PO already open) and creates the orders in one batch;
// confirming twice creates nothing the second time.
import { useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, CircleX, ClipboardList, Download, FileSpreadsheet, TriangleExclamationPoint, Upload } from 'lucide-react'
import { api, can, download, upload, type Me } from '../api'
import { useCustomers } from '../ui'
import { Alert, Badge, Button, Card, CellText, DataTable, DateCell, EmptyState, Field, PageHeader, Skeleton, StatStrip, StatTile, StatusChip, useToast, type Column, DocExport, ExportButton, type XField, type XSheet } from '../ds'
import { day, n0 } from '../sitegaps'

interface Counts { total: number; ok: number; warning: number; error: number; skipped: number; created: number; qty: number }
interface BatchRow { id: string; no: string; fileName: string; status: 'Draft' | 'Confirmed'; statusLabel: string; createdAt: string; by?: string; confirmedAt?: string | null; counts: Counts }
interface SiteRef { id: string; code?: string | null; name: string; site: string }
interface Row {
  row: number; siteText: string; product: string; qty?: number | null; qtyText?: string | null; requestedDate?: string | null; dateText?: string | null; po?: string | null; notes?: string | null
  customerId?: string | null; customerName?: string | null; matchedBy?: string | null; matchedLabel?: string | null; site?: SiteRef | null; candidates: SiteRef[]
  skip: boolean; state: 'Ok' | 'Warning' | 'Error'; stateLabel: string; messages: string[]; orderId?: string | null; orderNo?: string | null
}
interface Batch {
  id: string; no: string; fileName: string; status: 'Draft' | 'Confirmed'; statusLabel: string; type: string; typeLabel: string; priority: string; priorityLabel: string
  createdAt: string; createdBy?: string; confirmedAt?: string | null; confirmedBy?: string | null; counts: Counts; created?: number | null; canEdit: boolean; rows: Row[]
  orders: { id: string; no: string; customerName: string; site: string; product: string; qtyRequested: number; customerRef?: string | null; requestedTo?: string | null; status: string; statusLabel: string; row?: number | null }[]
}

const BATCH_X: XField[] = [{ path: 'no', label: 'الدفعة' }, { path: 'fileName', label: 'الملف' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'createdAt', label: 'رُفعت', type: 'datetime' },
  { path: 'by', label: 'بواسطة' }, { path: 'confirmedAt', label: 'أُكّدت', type: 'datetime' }, { path: 'counts.total', label: 'الصفوف', type: 'int', sum: true },
  { path: 'counts.error', label: 'أخطاء', type: 'int', sum: true }, { path: 'counts.skipped', label: 'مستبعدة', type: 'int', sum: true }, { path: 'counts.qty', label: 'الكمية', type: 'number', sum: true }]
const IMPORT_FIELDS: XField[] = [{ path: 'no', label: 'الدفعة' }, { path: 'fileName', label: 'الملف' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'typeLabel', label: 'نوع الطلب' },
  { path: 'priorityLabel', label: 'الأولوية' }, { path: 'createdAt', label: 'رُفعت', type: 'datetime' }, { path: 'createdBy', label: 'رفعها' }, { path: 'confirmedAt', label: 'أُكّدت', type: 'datetime' },
  { path: 'confirmedBy', label: 'أكّدها' }, { path: 'counts.total', label: 'الصفوف', type: 'int' }, { path: 'counts.error', label: 'أخطاء', type: 'int' }, { path: 'created', label: 'الطلبات المنشأة', type: 'int' }]
const IMPORT_SHEETS: XSheet[] = [
  { name: 'صفوف الملف', rows: 'rows', columns: [{ path: 'row', label: 'الصف', type: 'int' }, { path: 'siteText', label: 'الموقع في الملف' }, { path: 'site.name', label: 'الموقع المطابق' },
    { path: 'matchedLabel', label: 'المطابقة' }, { path: 'product', label: 'المنتج' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'requestedDate', label: 'التاريخ', type: 'date' },
    { path: 'po', label: 'أمر الشراء' }, { path: 'notes', label: 'ملاحظات' }, { path: 'stateLabel', label: 'الحالة' }, { path: 'skip', label: 'مستبعد', type: 'bool' }, { path: 'messages', label: 'الرسائل' }, { path: 'orderNo', label: 'الطلب' }] },
  { name: 'الطلبات المنشأة', rows: 'orders', columns: [{ path: 'no', label: 'الطلب' }, { path: 'row', label: 'الصف', type: 'int' }, { path: 'customerName', label: 'العميل' }, { path: 'site', label: 'الموقع' },
    { path: 'product', label: 'المنتج' }, { path: 'qtyRequested', label: 'الكمية', type: 'number', sum: true }, { path: 'customerRef', label: 'مرجع العميل' }, { path: 'requestedTo', label: 'حتى', type: 'date' }, { path: 'statusLabel', label: 'الحالة' }] },
]

const STATE_TONE = { Ok: 'ok', Warning: 'warn', Error: 'crit' } as const
const STATE_ICON = { Ok: CircleCheck, Warning: TriangleExclamationPoint, Error: CircleX }

export default function OrderImport({ me }: { me?: Me }) {
  const nav = useNavigate()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [over, setOver] = useState(false)
  const list = useQuery({ queryKey: ['order-imports'], queryFn: () => api<BatchRow[]>('/api/order-imports') })
  const edit = can(me, 'Ops', 'Edit')

  async function send(file?: File | null) {
    if (!file) return
    setErr('')
    if (!/\.xlsx$/i.test(file.name)) { setErr('الملف يجب أن يكون Excel بصيغة ‎.xlsx'); return }
    setBusy(true)
    try {
      const fd = new FormData(); fd.append('file', file)
      const b = await upload<Batch>('/api/order-imports', fd)
      toast({ tone: 'ok', text: `قُرئ الملف: ${b.counts.total} صف.` })
      nav(`/orders/import/${b.id}`)
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files?.[0]) }

  const cols: Column<BatchRow>[] = [
    { key: 'no', header: 'الدفعة', sm: 'lead', render: b => <CellText strong mainNum main={<Link to={`/orders/import/${b.id}`}>{b.no}</Link>} sub={b.fileName} /> },
    { key: 'st', header: 'الحالة', render: b => <Badge tone={b.status === 'Confirmed' ? 'ok' : 'info'} dot>{b.statusLabel}</Badge> },
    { key: 'rows', header: 'الصفوف', num: true, render: b => <CellText mainNum main={b.counts.total} sub={b.counts.error ? `${b.counts.error} خطأ` : b.counts.warning ? `${b.counts.warning} تنبيه` : 'سليمة'} /> },
    { key: 'made', header: 'الطلبات المنشأة', num: true, render: b => b.status === 'Confirmed' ? b.counts.created : '—' },
    { key: 'qty', header: 'الكمية', num: true, render: b => n0(b.counts.qty) },
    { key: 'at', header: 'رُفعت', render: b => <CellText main={<DateCell iso={b.createdAt} />} sub={b.by} /> },
  ]
  return (
    <div className="ds-stack" data-page="order-import">
      <PageHeader title="استيراد الطلبات" icon={FileSpreadsheet} crumbs={[{ label: 'طلبات العملاء', to: '/orders' }]}
        subtitle="ارفع ملف Excel بطلبات العملاء، راجع كل صف، ثم أنشئ الطلبات دفعة واحدة."
        actions={<Button icon={Download} onClick={() => download('/api/order-imports/template', 'قالب-استيراد-الطلبات.xlsx').catch(x => setErr((x as Error).message))}>تنزيل القالب</Button>} />
      <ol className="sg-steps" aria-label="الخطوات">
        <li><div><b>نزّل القالب</b><small>ستة أعمدة: الموقع، المنتج، الكمية، التاريخ، أمر الشراء، ملاحظات. الورقة الثانية فيها رموز المواقع.</small></div></li>
        <li><div><b>ارفع الملف</b><small>حتى 500 صف بصيغة ‎.xlsx. يُطابَق الموقع برمزه أو باسمه.</small></div></li>
        <li><div><b>راجع وصحّح</b><small>الأخطاء تمنع الإنشاء، والتنبيهات للعلم. اختر الموقع الصحيح أو استبعد الصف.</small></div></li>
        <li><div><b>أكّد</b><small>تُنشأ الطلبات في دفعة واحدة برقم مرجعي، والتأكيد المكرر لا يكرر الطلبات.</small></div></li>
      </ol>
      {edit ? (
        <div className={`sg-drop${over ? ' over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
          <div className="sg-drop-t"><Upload size={26} aria-hidden /><div><b>اسحب ملف Excel هنا أو اختره</b><small>يُقرأ الملف ولا يُنشأ أي طلب قبل التأكيد.</small></div></div>
          <label className="btn pri">
            <FileSpreadsheet size={16} aria-hidden />{busy ? 'جارٍ القراءة…' : 'اختيار ملف'}
            <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden disabled={busy} aria-label="ملف الطلبات"
              onChange={e => { send(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        </div>) : <Alert tone="info">رفع الملفات لمن لديه صلاحية التعديل على التشغيل.</Alert>}
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      <Card flush title="دفعات الاستيراد" icon={ClipboardList} className="ds-list" actions={<ExportButton title="دفعات استيراد الطلبات" path="/api/order-imports" columns={BATCH_X} />}>
        <DataTable className="ds-table stack" columns={cols} rows={list.data} loading={list.isLoading} error={list.error} rowKey={b => b.id}
          onRowClick={b => nav(`/orders/import/${b.id}`)} rowAttrs={b => ({ 'data-batch': b.no })}
          empty={<EmptyState icon={FileSpreadsheet} title="لا توجد دفعات بعد." text="ارفع أول ملف للبدء." />} />
      </Card>
    </div>
  )
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function OrderImportBatch({ me: _me }: { me?: Me }) {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['order-import', id], queryFn: () => api<Batch>(`/api/order-imports/${id}`) })
  const customers = useCustomers()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [type, setType] = useState<string>('')
  const [priority, setPriority] = useState<string>('')
  const [filter, setFilter] = useState<'' | 'Error' | 'Warning'>('')
  const b = q.data

  async function fix(rows: { row: number; customerId?: string | null; skip?: boolean }[]) {
    setBusy(true); setErr('')
    try {
      const nb = await api<Batch>(`/api/order-imports/${id}/rows`, { method: 'PUT', body: JSON.stringify({ rows }) })
      qc.setQueryData(['order-import', id], nb)
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  async function confirm() {
    if (!b) return
    setBusy(true); setErr('')
    try {
      const nb = await api<Batch>(`/api/order-imports/${id}/confirm`, { method: 'POST', body: JSON.stringify({ type: type || b.type, priority: priority || b.priority }) })
      qc.setQueryData(['order-import', id], nb)
      qc.invalidateQueries({ queryKey: ['order-imports'] }); qc.invalidateQueries({ queryKey: ['orders'] })
      toast({ tone: 'ok', text: nb.created ? `أُنشئ ${nb.created} طلب.` : 'الدفعة مؤكدة من قبل؛ لم يُنشأ طلب جديد.' })
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }

  if (q.isError) return <Alert tone="crit" role="alert">{(q.error as Error).message}</Alert>
  if (!b) return <div className="ds-stack"><Skeleton w={260} h={28} /><Skeleton lines={6} h={18} gap={12} /></div>
  const c = b.counts
  const draft = b.status === 'Draft'
  const rows = b.rows.filter(r => !filter || (r.state === filter && !r.skip))
  const siteOptions = (r: Row) => {
    const all = customers.data ?? []
    const first = r.candidates.length ? r.candidates : []
    const rest = all.filter(x => !first.some(f => f.id === x.id))
    return { first, rest }
  }
  const cols: Column<Row>[] = [
    { key: 'row', header: 'الصف', num: true, width: 56, render: r => <span className="num">{r.row}</span> },
    { key: 'state', header: 'الحالة', render: r => { const I = STATE_ICON[r.state]; return r.skip ? <Badge tone="muted">مستبعد</Badge> : <Badge tone={STATE_TONE[r.state]} icon={I}>{r.stateLabel}</Badge> } },
    {
      key: 'site', header: 'الموقع', sm: 'lead', wrap: true, render: r => (
        <div className="sg-site">
          <CellText main={r.site ? <>{r.site.name}{r.site.code && <span className="num sub"> · {r.site.code}</span>}</> : <span className="sg-bad">غير مطابق</span>}
            sub={<>الملف: «{r.siteText || '—'}»{r.matchedLabel && ` · ${r.matchedLabel}`}</>} />
          {b.canEdit && !r.skip && (() => {
            const o = siteOptions(r)
            return <select aria-label={`موقع الصف ${r.row}`} data-row={r.row} value={r.customerId ?? ''} disabled={busy} onChange={e => e.target.value && fix([{ row: r.row, customerId: e.target.value }])}>
              <option value="">{r.customerId ? 'تغيير الموقع…' : 'اختر الموقع…'}</option>
              {o.first.length > 0 && <optgroup label="مواقع محتملة">{o.first.map(s => <option key={s.id} value={s.id}>{s.name} — {s.site}{s.code ? ` (${s.code})` : ''}</option>)}</optgroup>}
              <optgroup label="كل المواقع">{o.rest.map(s => <option key={s.id} value={s.id}>{s.name} — {s.site}{s.code ? ` (${s.code})` : ''}</option>)}</optgroup>
            </select>
          })()}
        </div>) },
    { key: 'p', header: 'المنتج', render: r => r.product || '—' },
    { key: 'q', header: 'الكمية', num: true, render: r => r.qty != null ? n0(r.qty) : <span className="sg-bad">{r.qtyText || '—'}</span> },
    { key: 'd', header: 'التاريخ المطلوب', render: r => r.requestedDate ? <span className="num">{day(r.requestedDate)}</span> : <span className="sg-bad">{r.dateText || '—'}</span> },
    { key: 'po', header: 'أمر الشراء', render: r => <span className="num">{r.po ?? '—'}</span> },
    { key: 'msg', header: 'الملاحظات', sm: 'full', wrap: true, render: r => (
      <>
        {r.messages.length > 0 && <ul className="sg-msgs">{r.messages.map((m, i) => <li key={i} className={r.state === 'Error' ? 'e' : 'w'}>{m}</li>)}</ul>}
        {r.notes && <div className="sub">{r.notes}</div>}
        {r.orderNo && <Link className="num" to={`/orders/${r.orderId}`}>{r.orderNo}</Link>}
        {!r.messages.length && !r.notes && !r.orderNo && '—'}
      </>) },
    ...(b.canEdit ? [{ key: 'skip', header: 'استبعاد', render: (r: Row) => (
      <label className="sg-skipbox"><input type="checkbox" checked={r.skip} disabled={busy} data-skip={r.row} onChange={e => fix([{ row: r.row, skip: e.target.checked }])} />لا تنشئ</label>) }] : []),
  ]
  const blocking = c.error > 0
  return (
    <div className="ds-stack" data-page="order-import-batch" data-status={b.status}>
      <PageHeader title={<>دفعة الاستيراد <span className="num">{b.no}</span></>} icon={FileSpreadsheet}
        crumbs={[{ label: 'طلبات العملاء', to: '/orders' }, { label: 'استيراد الطلبات', to: '/orders/import' }]}
        chips={<Badge tone={draft ? 'info' : 'ok'} dot>{b.statusLabel}</Badge>}
        subtitle={<>{b.fileName} · رفعها {b.createdBy ?? '—'}{b.confirmedAt && <> · أكّدها {b.confirmedBy ?? '—'}</>}</>}
        actions={<DocExport title="دفعة الاستيراد" no={b.no} path={`/api/order-imports/${b.id}`} data={b} fields={IMPORT_FIELDS} sheets={IMPORT_SHEETS} date={b.createdAt} />} />
      <StatStrip label="ملخص الدفعة" min={140}>
        <StatTile label="الصفوف" value={c.total} data-k="total" onClick={() => setFilter('')} active={filter === ''} />
        <StatTile label="سليمة" value={c.ok} tone="ok" data-k="ok" />
        <StatTile label="تنبيهات" value={c.warning} tone={c.warning ? 'warn' : ''} data-k="warning" onClick={() => setFilter(filter === 'Warning' ? '' : 'Warning')} active={filter === 'Warning'} />
        <StatTile label="أخطاء" value={c.error} tone={c.error ? 'crit' : ''} data-k="error" onClick={() => setFilter(filter === 'Error' ? '' : 'Error')} active={filter === 'Error'} />
        <StatTile label="مستبعدة" value={c.skipped} data-k="skipped" />
        <StatTile label={draft ? 'الكمية المطلوبة' : 'الطلبات المنشأة'} value={draft ? n0(c.qty) : c.created} unit={draft ? 'لتر' : undefined} data-k="created" />
      </StatStrip>
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {draft && b.canEdit && (
        <div className="sg-confirm" data-confirm>
          <Field label="نوع الطلب"><select value={type || b.type} onChange={e => setType(e.target.value)} aria-label="نوع الطلب">
            <option value="Transport">نقل فقط</option><option value="TransportAndSupply">توريد ونقل</option></select></Field>
          <Field label="الأولوية"><select value={priority || b.priority} onChange={e => setPriority(e.target.value)} aria-label="الأولوية">
            <option value="Scheduled">مجدول</option><option value="Urgent">عاجل</option></select></Field>
          <div className="sg-confirm-note">{blocking
            ? <>صحّح الصفوف ذات الأخطاء أو استبعدها أولًا (<b className="num">{c.error}</b>).</>
            : <>سيُنشأ <b className="num">{c.total - c.skipped}</b> طلب بكمية <b className="num">{n0(c.qty)}</b> لتر. التنبيهات لا تمنع الإنشاء.</>}</div>
          <Button variant="primary" icon={CircleCheck} loading={busy} disabled={blocking || c.total - c.skipped === 0} onClick={confirm} data-action="confirm">إنشاء الطلبات</Button>
        </div>)}
      {!draft && b.created != null && <Alert tone="ok">{b.created ? `أُنشئ ${b.created} طلب من هذه الدفعة.` : 'هذه الدفعة مؤكدة من قبل؛ لم يُنشأ طلب جديد.'}</Alert>}
      <Card flush title="صفوف الملف" icon={FileSpreadsheet} className="ds-list" actions={filter && <Button size="sm" variant="quiet" onClick={() => setFilter('')}>عرض الكل</Button>}>
        <DataTable className="ds-table stack" columns={cols} rows={rows} rowKey={r => String(r.row)}
          rowClass={r => r.skip ? 'sg-skip' : r.state === 'Error' ? 'flag' : r.state === 'Warning' ? 'warnrow' : undefined}
          rowAttrs={r => ({ 'data-row': String(r.row), 'data-state': r.skip ? 'skip' : r.state })} empty="لا صفوف بهذه الحالة." />
      </Card>
      {b.orders.length > 0 && (
        <Card flush title={`الطلبات المنشأة (${b.orders.length})`} icon={ClipboardList} className="ds-list" data-created>
          <DataTable className="ds-table stack" rows={b.orders} rowKey={o => o.id} rowAttrs={o => ({ 'data-order': o.no })} columns={[
            { key: 'no', header: 'الطلب', sm: 'lead', render: o => <CellText strong mainNum main={<Link to={`/orders/${o.id}`}>{o.no}</Link>} sub={o.row ? `الصف ${o.row}` : undefined} /> },
            { key: 'c', header: 'الموقع', render: o => <CellText main={o.customerName} sub={o.site} /> },
            { key: 'p', header: 'المنتج', render: o => o.product },
            { key: 'q', header: 'الكمية', num: true, render: o => n0(o.qtyRequested) },
            { key: 'po', header: 'أمر الشراء', render: o => <span className="num">{o.customerRef ?? '—'}</span> },
            { key: 's', header: 'الحالة', render: o => <StatusChip kind="order" value={o.status} label={o.statusLabel} /> },
          ]} />
        </Card>)}
    </div>
  )
}
