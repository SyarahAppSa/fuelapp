// «المستودعات»: item master (units, barcodes, kits), warehouses and bins, balances and valuation, issues, transfers in transit, adjustments with
// approval, stocktakes with freeze / blind count / variance approval, slow-moving and reorder reports, and the stock card of an item.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeftRight, Boxes, ClipboardCheck, PackageMinus, PackageSearch, Pencil, Plus, Scale, Snowflake, Truck, Warehouse as WhIcon } from 'lucide-react'
import { api, post } from '../api'
import { Alert, Button, Card, CellText, DataTable, DateCell, EmptyState, ExportButton, Field, PageHeader, Skeleton, StatStrip, StatTile, Tabs, useToast, xcols, type Column } from '../ds'
import {
  DocPage, FormModal, LinesCard, LinesEditor, ListPage, NoteModal, St, blankLine, day, fn, fv, n2, sar, stockLines, useAct, useItems, useJ, type EdLine, type Item, type WhPick,
} from './kit'

interface Meta {
  types: { value: string; label: string }[]; targets: { value: string; label: string }[]; adjustReasons: string[]; issueReasons: string[]; categories: string[]
  warehouses: WhPick[]; can: { editItems: boolean; keeper: boolean; approve: boolean; cost: boolean; export: boolean }
}
const useMeta = () => useJ<Meta>('/api/inventory/meta')
const TRACK: Record<string, string> = { Quantity: 'كمية', Individual: 'فردي (رقم تسلسلي)' }
const KIND: Record<string, string> = { General: 'عام', Fuel: 'وقود (خزان)', Transit: 'بضاعة بالطريق' }
const C = 'المستودعات'

/* ── items ──────────────────────────────────────────────────────────────── */
interface ItemRow extends Item {
  categoryId?: string | null; category?: string | null; brand?: string | null; model?: string | null; mfrPartNo?: string | null; barcode?: string | null
  components: { catalogId: string; qty: number; code?: string; name?: string }[]; preferredSupplierIds: string[]; preferredSuppliers: string[]; minQty?: number | null
  reorderQty?: number | null; weightKg?: number | null; leadTimeDays?: number | null; fuelProduct?: string | null; specs?: string | null; openPo: number; belowReorder: boolean; value?: number | null
}
const itemCols: Column<ItemRow>[] = [
  { key: 'code', header: 'الصنف', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/items/${r.id}`}>{r.name}</Link>} sub={<span className="num">{r.code}{r.barcode ? ` · ${r.barcode}` : ''}</span>} />,
    x: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الاسم' }, { path: 'barcode', label: 'الباركود' }] },
  { key: 'type', header: 'النوع', render: r => <CellText main={r.typeLabel} sub={r.isKit ? 'صنف مجمّع' : TRACK[r.tracking]} />, x: [{ path: 'typeLabel' }, { path: 'tracking', label: 'التتبع', map: TRACK }] },
  { key: 'cat', header: 'التصنيف', sm: 'hide', render: r => r.category ?? '—', x: { path: 'category' } },
  { key: 'unit', header: 'الوحدة', render: r => <CellText main={r.unit} sub={r.units.map(u => `${u.unit}×${n2(u.factor)}`).join('، ') || undefined} />, x: { path: 'unit' } },
  { key: 'qty', header: 'الرصيد', num: true, render: r => <CellText mainNum main={n2(r.onHand)} sub={r.openPo ? `بالطلب ${n2(r.openPo)}` : undefined} />, x: [{ path: 'onHand', type: 'number' }, { path: 'openPo', label: 'بأوامر شراء', type: 'number' }] },
  { key: 'min', header: 'حد الطلب', num: true, sm: 'hide', render: r => n2(r.minQty), x: [{ path: 'minQty', type: 'number' }, { path: 'reorderQty', label: 'كمية إعادة الطلب', type: 'number' }] },
  { key: 'cost', header: 'متوسط التكلفة', num: true, render: r => sar(r.avgCost), x: [{ path: 'avgCost', type: 'number' }, { path: 'value', label: 'القيمة', type: 'money', sum: true }] },
  { key: 'st', header: 'الحالة', render: r => !r.isActive ? <St s="Cancelled" label="موقوف" /> : r.belowReorder ? <St s="Due" label="تحت حد الطلب" /> : <St s="Ok" label="متوفر" />, x: { path: 'isActive', label: 'نشط', type: 'bool' } },
]
export function ItemsPage() {
  const meta = useMeta()
  const [edit, setEdit] = useState<ItemRow | 'new' | null>(null)
  return <>
    <ListPage<ItemRow> id="inv-items" title="دليل الأصناف" icon={Boxes} crumbs={C} subtitle="قطع الغيار والمستهلكات والوقود والخدمات: الوحدات والباركود والأصناف المجمّعة وحدود إعادة الطلب."
      path="/api/inventory/items" columns={itemCols} link={r => `/inventory/items/${r.id}`} flag={r => r.belowReorder && r.isActive}
      search={r => `${r.code} ${r.name} ${r.barcode ?? ''} ${r.brand ?? ''} ${r.category ?? ''}`} qPaths={['code', 'name', 'barcode', 'category']}
      actions={meta.data?.can.editItems && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')} data-act="new-item">صنف جديد</Button>}
      empty="لا توجد أصناف بعد." />
    {edit && <ItemForm item={edit === 'new' ? null : edit} meta={meta.data} onClose={() => setEdit(null)} />}
  </>
}
function ItemForm({ item, meta, onClose }: { item: ItemRow | null; meta?: Meta; onClose: () => void }) {
  const cats = useJ<{ id: string; path: string }[]>('/api/inventory/categories')
  const sups = useJ<{ id: string; name: string }[]>('/api/purchasing/suppliers')
  const items = useItems()
  const qc = useQueryClient()
  const toast = useToast()
  const [units, setUnits] = useState(item?.units.map(u => ({ unit: u.unit, factor: String(u.factor), barcode: u.barcode ?? '' })) ?? [])
  const [kit, setKit] = useState<EdLine[]>(item?.components.map(c => ({ catalogId: c.catalogId, qty: String(c.qty) })) ?? [])
  return <FormModal id="item-form" title={item ? `تعديل «${item.name}»` : 'صنف جديد'} width={760} onClose={onClose} onSubmit={async f => {
    const body = { code: fv(f, 'code'), name: fv(f, 'name'), type: fv(f, 'type'), tracking: fv(f, 'tracking'), categoryId: fv(f, 'categoryId'), brand: fv(f, 'brand'), model: fv(f, 'model'),
      mfrPartNo: fv(f, 'mfrPartNo'), unit: fv(f, 'unit'), barcode: fv(f, 'barcode'), minQty: fn(f, 'minQty'), reorderQty: fn(f, 'reorderQty'), weightKg: fn(f, 'weightKg'),
      leadTimeDays: fn(f, 'leadTimeDays'), specs: fv(f, 'specs'), unitCost: fn(f, 'unitCost'), isActive: f.get('isActive') === 'on',
      preferredSupplierIds: f.getAll('sup').map(String).filter(Boolean),
      units: units.filter(u => u.unit.trim()).map(u => ({ unit: u.unit.trim(), factor: Number(u.factor), barcode: u.barcode.trim() || null })),
      components: kit.filter(k => k.catalogId).map(k => ({ catalogId: k.catalogId, qty: Number(k.qty) })) }
    if (item) await api(`/api/inventory/items/${item.id}`, { method: 'PUT', body: JSON.stringify(body) }); else await post('/api/inventory/items', body)
    toast({ tone: 'ok', text: item ? 'حُفظ الصنف.' : 'أُضيف الصنف.' })
    await qc.invalidateQueries({ queryKey: ['pur'] })
    return true
  }}>
    <div className="pu-grid">
      <Field label="الرمز" required><input name="code" required maxLength={40} defaultValue={item?.code} dir="ltr" /></Field>
      <Field label="الاسم" required><input name="name" required minLength={2} maxLength={150} defaultValue={item?.name} /></Field>
      <Field label="النوع"><select name="type" defaultValue={item?.type ?? 'SparePart'}>{meta?.types.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
      <Field label="التتبع"><select name="tracking" defaultValue={item?.tracking ?? 'Quantity'}><option value="Quantity">كمية</option><option value="Individual">فردي (رقم تسلسلي)</option></select></Field>
      <Field label="التصنيف"><select name="categoryId" defaultValue={item?.categoryId ?? ''}><option value="">—</option>{cats.data?.map(c => <option key={c.id} value={c.id}>{c.path}</option>)}</select></Field>
      <Field label="الوحدة الأساسية" required><input name="unit" required maxLength={20} defaultValue={item?.unit ?? 'حبة'} /></Field>
      <Field label="الباركود"><input name="barcode" maxLength={40} defaultValue={item?.barcode ?? ''} dir="ltr" /></Field>
      <Field label="الماركة"><input name="brand" maxLength={60} defaultValue={item?.brand ?? ''} /></Field>
      <Field label="الموديل"><input name="model" maxLength={60} defaultValue={item?.model ?? ''} /></Field>
      <Field label="رقم القطعة لدى المصنع"><input name="mfrPartNo" maxLength={60} defaultValue={item?.mfrPartNo ?? ''} dir="ltr" /></Field>
      <Field label="حد إعادة الطلب"><input name="minQty" type="number" min={0} step="any" defaultValue={item?.minQty ?? ''} /></Field>
      <Field label="كمية إعادة الطلب"><input name="reorderQty" type="number" min={0} step="any" defaultValue={item?.reorderQty ?? ''} /></Field>
      <Field label="الوزن (كجم)"><input name="weightKg" type="number" min={0} step="any" defaultValue={item?.weightKg ?? ''} /></Field>
      <Field label="مدة التوريد (يوم)"><input name="leadTimeDays" type="number" min={0} max={365} defaultValue={item?.leadTimeDays ?? ''} /></Field>
      {!item && <Field label="تكلفة افتتاحية للوحدة"><input name="unitCost" type="number" min={0} step="any" /></Field>}
      <Field label="الموردون المفضلون" hint="Ctrl لاختيار أكثر من مورد"><select name="sup" multiple defaultValue={item?.preferredSupplierIds ?? []} size={3}>{sups.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <div className="wide"><Field label="المواصفات"><textarea name="specs" maxLength={300} rows={2} defaultValue={item?.specs ?? ''} /></Field></div>
    </div>
    <Card title="وحدات إضافية" sub="مثل كرتون = 12 حبة؛ لكل وحدة باركود اختياري" actions={<Button size="sm" variant="quiet" icon={Plus} onClick={() => setUnits([...units, { unit: '', factor: '1', barcode: '' }])}>وحدة</Button>}>
      {units.length === 0 ? <span className="pu-note">لا وحدات إضافية.</span> : units.map((u, i) => <div className="pu-grid" key={i}>
        <Field label="الوحدة"><input value={u.unit} maxLength={20} onChange={e => setUnits(units.map((x, j) => j === i ? { ...x, unit: e.target.value } : x))} /></Field>
        <Field label="المعامل"><input type="number" step="any" min={0.0001} value={u.factor} onChange={e => setUnits(units.map((x, j) => j === i ? { ...x, factor: e.target.value } : x))} /></Field>
        <Field label="باركود"><input value={u.barcode} dir="ltr" maxLength={40} onChange={e => setUnits(units.map((x, j) => j === i ? { ...x, barcode: e.target.value } : x))} /></Field>
        <Button variant="quiet" size="sm" onClick={() => setUnits(units.filter((_, j) => j !== i))}>حذف</Button></div>)}
    </Card>
    <Card title="مكوّنات الصنف المجمّع" sub="اتركها فارغة لصنف عادي؛ صرف الطقم يصرف مكوّناته" actions={kit.length === 0 && <Button size="sm" variant="quiet" icon={Plus} onClick={() => setKit([blankLine()])}>مكوّن</Button>}>
      {kit.length > 0 ? <LinesEditor lines={kit} setLines={setKit} items={(items.data?.rows ?? []).filter(x => !x.isKit && x.id !== item?.id)} /> : <span className="pu-note">ليس صنفًا مجمّعًا.</span>}
    </Card>
    <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={item?.isActive ?? true} /></Field>
  </FormModal>
}

interface CardRow { at: string; type: string; label: string; doc?: string | null; sourceType?: string | null; sourceId?: string | null; in: number; out: number; balance: number; unitCost?: number | null; value?: number | null; from?: string; to?: string; by?: string; note?: string | null; lot?: string | null }
const srcLink = (t?: string | null, id?: string | null) => !id ? undefined : ({ grn: `/purchasing/receipts/${id}`, issue: `/inventory/issues/${id}`, transfer: `/inventory/transfers/${id}`,
  adjustment: `/inventory/adjustments/${id}`, stocktake: `/inventory/stocktakes/${id}`, return: '/purchasing/returns', workorder: `/maintenance/work-orders/${id}` } as Record<string, string>)[t ?? '']
export function ItemView() {
  const { id = '' } = useParams()
  const [wh, setWh] = useState('')
  const d = useJ<{ item: ItemRow; balances: { warehouseId: string; warehouse: string; qty: number; bin?: string | null }[]; lastIssue?: string | null; lastReceipt?: string | null; usedIn: { id: string; code: string; name: string }[]; canEdit: boolean }>(`/api/inventory/items/${id}`)
  const cardPath = `/api/inventory/items/${id}/card${wh ? `?warehouseId=${wh}` : ''}`
  const card = useJ<{ opening: number; closing: number; current: number; rows: CardRow[] }>(cardPath)
  const meta = useMeta()
  const [edit, setEdit] = useState(false)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const it = d.data.item
  const cols: Column<CardRow>[] = [
    { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.at} />, x: { path: 'at', type: 'datetime' } },
    { key: 'doc', header: 'المستند', sm: 'lead', render: r => { const to = srcLink(r.sourceType, r.sourceId); return <CellText main={to ? <Link to={to}>{r.doc ?? '—'}</Link> : r.doc ?? '—'} sub={r.label} /> }, x: [{ path: 'doc' }, { path: 'label', label: 'الحركة' }] },
    { key: 'ft', header: 'من / إلى', sm: 'hide', render: r => <CellText main={r.to || r.from || '—'} sub={r.from && r.to ? `من ${r.from}` : undefined} />, x: [{ path: 'from', label: 'من' }, { path: 'to', label: 'إلى' }] },
    { key: 'in', header: 'وارد', num: true, render: r => r.in ? n2(r.in) : '', x: { path: 'in', type: 'number', sum: true } },
    { key: 'out', header: 'صادر', num: true, render: r => r.out ? n2(r.out) : '', x: { path: 'out', type: 'number', sum: true } },
    { key: 'bal', header: 'الرصيد', num: true, render: r => <b className="num">{n2(r.balance)}</b>, x: { path: 'balance', type: 'number' } },
    { key: 'cost', header: 'التكلفة', num: true, render: r => sar(r.unitCost), x: [{ path: 'unitCost', type: 'number' }, { path: 'value', label: 'القيمة', type: 'money' }] },
    { key: 'by', header: 'بواسطة', sm: 'hide', render: r => <CellText main={r.by ?? '—'} sub={r.lot ? `دفعة ${r.lot}` : r.note ?? undefined} />, x: [{ path: 'by' }, { path: 'lot', label: 'الدفعة' }, { path: 'note', label: 'ملاحظة' }] },
  ]
  return <div className="ds-stack" data-page="inv-item">
    <DocPage id="inv-item-doc" title="صنف" no={it.code} status={it.isActive ? (it.belowReorder ? 'Due' : 'Ok') : 'Cancelled'} statusLabel={it.isActive ? (it.belowReorder ? 'تحت حد الطلب' : 'متوفر') : 'موقوف'}
      path={`/api/inventory/items/${id}`} data={d.data} crumbs={[{ label: C }, { label: 'دليل الأصناف', to: '/inventory/items' }]} icon={Boxes}
      fields={[{ path: 'item.code', label: 'الرمز' }, { path: 'item.name', label: 'الاسم' }, { path: 'item.typeLabel', label: 'النوع' }, { path: 'item.unit', label: 'الوحدة' }, { path: 'item.onHand', label: 'الرصيد', type: 'number' }, { path: 'item.avgCost', label: 'متوسط التكلفة', type: 'number' }, { path: 'item.value', label: 'القيمة', type: 'money' }]}
      sheets={[{ name: 'الأرصدة', rows: 'balances', columns: [{ path: 'warehouse', label: 'المستودع' }, { path: 'bin', label: 'الموقع' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }] }]}
      actions={d.data.canEdit && <Button icon={Pencil} onClick={() => setEdit(true)}>تعديل</Button>}
      facts={[{ k: 'الاسم', v: it.name }, { k: 'النوع', v: `${it.typeLabel}${it.isKit ? ' · مجمّع' : ''}` }, { k: 'التتبع', v: TRACK[it.tracking] }, { k: 'التصنيف', v: it.category ?? '—' },
        { k: 'الوحدة', v: [it.unit, ...it.units.map(u => `${u.unit} = ${n2(u.factor)} ${it.unit}`)].join('، ') }, it.barcode && { k: 'الباركود', v: <span className="num">{it.barcode}</span> },
        { k: 'الرصيد', v: <b className="num">{n2(it.onHand)}</b> }, { k: 'بأوامر شراء مفتوحة', v: n2(it.openPo) }, { k: 'متوسط التكلفة', v: sar(it.avgCost) }, { k: 'آخر سعر شراء', v: sar(it.lastCost) },
        { k: 'حد / كمية إعادة الطلب', v: `${n2(it.minQty)} / ${n2(it.reorderQty)}` }, it.preferredSuppliers.length > 0 && { k: 'الموردون المفضلون', v: it.preferredSuppliers.join('، ') },
        { k: 'آخر استلام / صرف', v: `${day(d.data.lastReceipt)} / ${day(d.data.lastIssue)}` }]}>
      <LinesCard title="الأرصدة حسب المستودع" rows={d.data.balances} columns={[{ key: 'w', header: 'المستودع', render: b => b.warehouse }, { key: 'bin', header: 'الموقع', render: b => b.bin ?? '—' }, { key: 'q', header: 'الكمية', num: true, render: b => n2(b.qty) }]} empty="لا رصيد." />
      {it.components.length > 0 && <LinesCard title="مكوّنات الطقم" rows={it.components} columns={[{ key: 'c', header: 'المكوّن', render: c => `${c.code ?? ''} ${c.name ?? ''}` }, { key: 'q', header: 'الكمية', num: true, render: c => n2(c.qty) }]} />}
      <Card flush title="بطاقة الصنف" sub="كل حركة وارد وصادر مع الرصيد الجاري والتكلفة" actions={<>
        <select aria-label="المستودع" value={wh} onChange={e => setWh(e.target.value)}><option value="">كل المستودعات</option>{meta.data?.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <ExportButton title={`بطاقة الصنف ${it.code}`} path={cardPath} rows="rows" columns={xcols(cols)} /></>}>
        <DataTable className="ds-table stack" columns={cols} rows={card.data?.rows} loading={card.isLoading} rowKey={(_, i) => String(i)} empty={<EmptyState title="لا حركات." />}
          footer={card.data && <tr><td colSpan={5}>الافتتاحي {n2(card.data.opening)} · الختامي</td><td className="n"><b className="num">{n2(card.data.closing)}</b></td><td colSpan={2} /></tr>} />
      </Card>
    </DocPage>
    {edit && <ItemForm item={it} meta={meta.data} onClose={() => setEdit(false)} />}
  </div>
}

/* ── categories + warehouses ────────────────────────────────────────────── */
interface WhRow extends WhPick { location?: string | null; keeper?: string | null; keeperUserId?: string | null; keeperUser?: string | null; branch?: string | null; site?: string | null; tank?: string | null; tankId?: string | null; isActive: boolean; items: number; qty: number; value?: number | null; siteId?: string | null; contractId?: string | null }
export function WarehousesPage() {
  const meta = useMeta()
  const [edit, setEdit] = useState<WhRow | 'new' | null>(null)
  const [cat, setCat] = useState(false)
  const cats = useJ<{ id: string; code: string; name: string; path: string; items: number; isActive: boolean; parentId?: string | null }[]>('/api/inventory/categories')
  const cols: Column<WhRow>[] = [
    { key: 'n', header: 'المستودع', sm: 'lead', render: w => <CellText strong main={w.name} sub={<span className="num">{w.code ?? ''} · {KIND[w.kind]}</span>} />, x: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'المستودع' }, { path: 'kind', label: 'النوع', map: KIND }] },
    { key: 'l', header: 'الموقع', render: w => <CellText main={w.location ?? w.site ?? '—'} sub={w.branch ?? undefined} />, x: [{ path: 'location', label: 'الموقع' }, { path: 'branch', label: 'الفرع' }] },
    { key: 'k', header: 'أمين المستودع', render: w => w.keeperUser ?? w.keeper ?? '—', x: { path: 'keeper' } },
    { key: 'b', header: 'المواقع الداخلية', sm: 'hide', render: w => w.bins.length ? w.bins.slice(0, 6).join('، ') + (w.bins.length > 6 ? '…' : '') : '—', x: { path: 'bins.length', label: 'عدد المواقع', type: 'count' } },
    { key: 'i', header: 'الأصناف', num: true, render: w => n2(w.items), x: { path: 'items', type: 'int' } },
    { key: 'v', header: 'القيمة', num: true, render: w => sar(w.value), x: { path: 'value', type: 'money', sum: true } },
    { key: 's', header: 'الحالة', render: w => w.frozenNo ? <St s="Frozen" label={`مجمّد للجرد ${w.frozenNo}`} /> : w.isActive ? <St s="Ok" label="نشط" /> : <St s="Cancelled" label="موقوف" />, x: { path: 'isActive', label: 'نشط', type: 'bool' } },
  ]
  return <>
    <ListPage<WhRow> id="inv-warehouses" title="المستودعات" icon={WhIcon} crumbs={C} subtitle="المستودعات ومواقعها الداخلية؛ خزانات الوقود تظهر مستودعات وقود برصيدها من سجل الخزان."
      path="/api/inventory/warehouses" columns={cols} rowKey={w => w.id} search={w => `${w.name} ${w.code ?? ''} ${w.location ?? ''}`}
      actions={<>{meta.data?.can.editItems && <Button variant="quiet" onClick={() => setCat(true)} data-act="new-category">تصنيف جديد</Button>}
        {meta.data?.can.keeper && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')} data-act="new-warehouse">مستودع جديد</Button>}</>} />
    <Card flush title="تصنيفات الأصناف">
      <DataTable className="ds-table stack" rows={cats.data} loading={cats.isLoading} rowKey={c => c.id} columns={[
        { key: 'p', header: 'التصنيف', sm: 'lead', render: c => <CellText main={c.path} sub={c.code} /> }, { key: 'i', header: 'الأصناف', num: true, render: c => c.items }]} empty={<EmptyState title="لا تصنيفات." />} />
    </Card>
    {edit && <WarehouseForm w={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    {cat && <FormModal id="cat-form" title="تصنيف جديد" onClose={() => setCat(false)} onSubmit={async f => {
      await post('/api/inventory/categories', { code: fv(f, 'code'), name: fv(f, 'name'), parentId: fv(f, 'parentId'), isActive: true }); await cats.refetch(); return true }}>
      <div className="pu-grid"><Field label="الرمز" required><input name="code" required maxLength={30} dir="ltr" /></Field><Field label="الاسم" required><input name="name" required minLength={2} maxLength={100} /></Field>
        <Field label="ضمن"><select name="parentId"><option value="">—</option>{cats.data?.map(c => <option key={c.id} value={c.id}>{c.path}</option>)}</select></Field></div>
    </FormModal>}
  </>
}
function WarehouseForm({ w, onClose }: { w: WhRow | null; onClose: () => void }) {
  const { run } = useAct()
  return <FormModal id="wh-form" title={w ? `تعديل «${w.name}»` : 'مستودع جديد'} onClose={onClose} onSubmit={async f => {
    const body = { name: fv(f, 'name'), code: fv(f, 'code'), kind: fv(f, 'kind') ?? 'General', location: fv(f, 'location'), keeper: fv(f, 'keeper'), branch: fv(f, 'branch'),
      keeperUserId: w?.keeperUserId ?? null, siteId: w?.siteId ?? null, contractId: w?.contractId ?? null, tankId: w?.tankId ?? null,
      bins: String(f.get('bins') ?? '').split(/[,،\n]+/).map(s => s.trim()).filter(Boolean), isActive: f.get('isActive') === 'on' }
    return !!(await run('wh', w ? `/api/inventory/warehouses/${w.id}` : '/api/inventory/warehouses', body, 'حُفظ المستودع.', w ? 'PUT' : 'POST'))
  }}>
    <div className="pu-grid">
      <Field label="الاسم" required><input name="name" required minLength={2} maxLength={100} defaultValue={w?.name} /></Field>
      <Field label="الرمز"><input name="code" maxLength={20} defaultValue={w?.code ?? ''} dir="ltr" /></Field>
      <Field label="النوع"><select name="kind" defaultValue={w?.kind ?? 'General'}><option value="General">عام</option><option value="Transit">بضاعة بالطريق</option></select></Field>
      <Field label="الموقع"><input name="location" maxLength={150} defaultValue={w?.location ?? ''} /></Field>
      <Field label="الفرع"><input name="branch" maxLength={60} defaultValue={w?.branch ?? ''} /></Field>
      <Field label="أمين المستودع"><input name="keeper" maxLength={100} defaultValue={w?.keeper ?? ''} /></Field>
      <div className="wide"><Field label="المواقع الداخلية (رف / ممر)" hint="مفصولة بفاصلة، مثل A-01, A-02"><textarea name="bins" rows={2} defaultValue={w?.bins.join(', ') ?? ''} dir="ltr" /></Field></div>
    </div>
    <Field label="نشط" inline><input type="checkbox" name="isActive" defaultChecked={w?.isActive ?? true} /></Field>
  </FormModal>
}

/* ── balances + reports ─────────────────────────────────────────────────── */
interface StockRow { catalogId: string; code: string; name: string; typeLabel: string; unit: string; warehouseId: string; warehouse: string; bin?: string | null; qty: number; total: number; min?: number | null; belowReorder: boolean; avgCost?: number | null; value?: number | null }
const STOCK_TABS = ['stock', 'valuation', 'slow', 'reorder']
export function StockPage() {
  // the tab is in the address (?tab=valuation|slow|reorder) so the screen registry, favourites and the notification centre open it directly
  const [params, setParams] = useSearchParams()
  const tab = STOCK_TABS.includes(params.get('tab') ?? '') ? params.get('tab')! : 'stock'
  const setTab = (t: string) => setParams(p => { const n = new URLSearchParams(p); if (t === 'stock') n.delete('tab'); else n.set('tab', t); return n }, { replace: true })
  const [wh, setWh] = useState('')
  const meta = useMeta()
  const sp = `/api/inventory/stock${wh ? `?warehouseId=${wh}` : ''}`
  const stock = useJ<{ rows: StockRow[]; value?: number | null }>(tab === 'stock' ? sp : null)
  const val = useJ<{ methodLabel: string; data: { rows: StockRow[]; value: number } }>(tab === 'valuation' ? '/api/inventory/reports/valuation' : null)
  const slow = useJ<{ days: number; rows: { catalogId: string; code: string; name: string; unit: string; qty: number; lastIssue?: string | null; lastReceipt?: string | null; idleDays: number; value?: number | null }[]; value?: number | null }>(tab === 'slow' ? '/api/inventory/reports/slow-moving' : null)
  const re = useJ<{ rows: { catalogId: string; code: string; name: string; unit: string; onHand: number; reorderLevel: number; reorderQty: number; onOrder: number; suggested: number; leadTimeDays?: number | null; preferredSupplier?: string | null; lastCost?: number | null; estValue?: number | null }[] }>(tab === 'reorder' ? '/api/inventory/reports/reorder' : null)
  const nav = useNavigate()
  const sCols: Column<StockRow>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/items/${r.catalogId}`}>{r.name}</Link>} sub={r.code} />, x: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }] },
    { key: 'w', header: 'المستودع', render: r => <CellText main={r.warehouse} sub={r.bin ?? undefined} />, x: [{ path: 'warehouse' }, { path: 'bin', label: 'الموقع' }] },
    { key: 'q', header: 'الكمية', num: true, render: r => <CellText mainNum main={n2(r.qty)} sub={r.unit} />, x: [{ path: 'qty', type: 'number', sum: true }, { path: 'unit', label: 'الوحدة' }] },
    { key: 'c', header: 'متوسط التكلفة', num: true, render: r => sar(r.avgCost), x: { path: 'avgCost', type: 'number' } },
    { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', type: 'money', sum: true } },
    { key: 's', header: 'الحالة', render: r => r.belowReorder ? <St s="Due" label="تحت حد الطلب" /> : <St s="Ok" label="كافٍ" />, x: { path: 'belowReorder', label: 'تحت حد الطلب', type: 'bool' } },
  ]
  const slowCols: Column<NonNullable<typeof slow.data>['rows'][number]>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/items/${r.catalogId}`}>{r.name}</Link>} sub={r.code} />, x: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }] },
    { key: 'q', header: 'الكمية', num: true, render: r => n2(r.qty), x: { path: 'qty', type: 'number' } },
    { key: 'li', header: 'آخر صرف', render: r => day(r.lastIssue), x: { path: 'lastIssue', type: 'date' } },
    { key: 'lr', header: 'آخر استلام', render: r => day(r.lastReceipt), x: { path: 'lastReceipt', type: 'date' } },
    { key: 'd', header: 'أيام بلا حركة', num: true, render: r => n2(r.idleDays), x: { path: 'idleDays', type: 'int' } },
    { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', type: 'money', sum: true } },
  ]
  const reCols: Column<NonNullable<typeof re.data>['rows'][number]>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/items/${r.catalogId}`}>{r.name}</Link>} sub={r.code} />, x: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }] },
    { key: 'h', header: 'الرصيد / الحد', num: true, render: r => `${n2(r.onHand)} / ${n2(r.reorderLevel)}`, x: [{ path: 'onHand', label: 'الرصيد', type: 'number' }, { path: 'reorderLevel', label: 'حد الطلب', type: 'number' }] },
    { key: 'o', header: 'بالطلب', num: true, render: r => n2(r.onOrder), x: { path: 'onOrder', type: 'number' } },
    { key: 's', header: 'المقترح', num: true, render: r => <b className="num">{n2(r.suggested)}</b>, x: { path: 'suggested', type: 'number' } },
    { key: 'p', header: 'المورد المفضل', render: r => <CellText main={r.preferredSupplier ?? '—'} sub={r.leadTimeDays ? `${r.leadTimeDays} يوم توريد` : undefined} />, x: { path: 'preferredSupplier' } },
    { key: 'v', header: 'القيمة التقديرية', num: true, render: r => sar(r.estValue), x: { path: 'estValue', type: 'money', sum: true } },
  ]
  return <div className="ds-stack" data-page="inv-stock">
    <PageHeader title="الأرصدة والتقارير" icon={Scale} crumbs={[{ label: C }]} subtitle="أرصدة كل مستودع بالمتوسط المرجّح، وتقييم المخزون، والأصناف الراكدة، واقتراحات إعادة الطلب." />
    <Tabs label="التقارير" value={tab} onChange={setTab} items={[{ key: 'stock', label: 'الأرصدة' }, { key: 'valuation', label: 'تقييم المخزون' }, { key: 'slow', label: 'بطيء الحركة' }, { key: 'reorder', label: 'إعادة الطلب' }]} />
    {tab === 'stock' && <>
      <StatStrip label="ملخص"><StatTile label="قيمة المخزون" value={sar(stock.data?.value)} icon={Scale} data-k="value" /><StatTile label="أصناف تحت حد الطلب" value={stock.data?.rows.filter(r => r.belowReorder).length ?? '—'} tone={stock.data?.rows.some(r => r.belowReorder) ? 'warn' : ''} icon={PackageSearch} /></StatStrip>
      <Card flush title="أرصدة المخزون" actions={<><select aria-label="المستودع" value={wh} onChange={e => setWh(e.target.value)}><option value="">كل المستودعات</option>{meta.data?.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <ExportButton title="أرصدة المخزون" path={sp} rows="rows" columns={xcols(sCols)} /></>}>
        <DataTable className="ds-table stack" columns={sCols} rows={stock.data?.rows} loading={stock.isLoading} error={stock.error} rowKey={r => r.catalogId + r.warehouseId + (r.bin ?? '')} onRowClick={r => nav(`/inventory/items/${r.catalogId}`)} rowClass={r => r.belowReorder ? 'warnrow' : undefined} empty={<EmptyState title="لا أرصدة." />} />
      </Card></>}
    {tab === 'valuation' && <Card flush title={`تقييم المخزون — ${val.data?.methodLabel ?? ''}`} sub={`الإجمالي ${sar(val.data?.data.value)} ر.س`} actions={<ExportButton title="تقييم المخزون" path="/api/inventory/reports/valuation" rows="data.rows" columns={xcols(sCols)} />}>
      <DataTable className="ds-table stack" columns={sCols} rows={val.data?.data.rows} loading={val.isLoading} rowKey={r => r.catalogId + r.warehouseId + (r.bin ?? '')} /></Card>}
    {tab === 'slow' && <Card flush title={`أصناف بلا صرف منذ ${slow.data?.days ?? 90} يومًا`} sub={`قيمتها ${sar(slow.data?.value)} ر.س`} actions={<ExportButton title="بطيء الحركة" path="/api/inventory/reports/slow-moving" rows="rows" columns={xcols(slowCols)} />}>
      <DataTable className="ds-table stack" columns={slowCols} rows={slow.data?.rows} loading={slow.isLoading} rowKey={r => r.catalogId} empty={<EmptyState title="لا أصناف راكدة." />} /></Card>}
    {tab === 'reorder' && <Card flush title="أصناف وصلت حد إعادة الطلب" sub="المقترح = كمية إعادة الطلب بعد خصم ما هو بالطلب" actions={<>
      <Button size="sm" variant="primary" icon={Plus} to="/purchasing/requests?new=reorder" data-act="reorder-pr">طلب شراء بالمقترح</Button>
      <ExportButton title="إعادة الطلب" path="/api/inventory/reports/reorder" rows="rows" columns={xcols(reCols)} /></>}>
      <DataTable className="ds-table stack" columns={reCols} rows={re.data?.rows} loading={re.isLoading} rowKey={r => r.catalogId} empty={<EmptyState title="كل الأصناف فوق حد الطلب." />} /></Card>}
  </div>
}

/* ── stock documents ────────────────────────────────────────────────────── */
interface SLine { lineNo: number; catalogId: string; code: string; name: string; unit: string; qty: number; lotNo?: string | null; partIds?: string[] | null; note?: string | null; unitCost?: number | null; value?: number | null; receivedQty?: number | null; shortage?: number | null }
const lineCols = (extra: Column<SLine>[] = []): Column<SLine>[] => [
  { key: 'i', header: 'الصنف', sm: 'lead', render: l => <CellText strong main={<Link to={`/inventory/items/${l.catalogId}`}>{l.name}</Link>} sub={l.code} /> },
  { key: 'q', header: 'الكمية', num: true, render: l => <CellText mainNum main={n2(l.qty)} sub={l.unit} /> },
  ...extra,
  { key: 'c', header: 'التكلفة', num: true, render: l => sar(l.unitCost) },
  { key: 'v', header: 'القيمة', num: true, render: l => sar(l.value) },
  { key: 'n', header: 'ملاحظة', sm: 'hide', render: l => [l.lotNo && `دفعة ${l.lotNo}`, l.partIds?.length ? `${l.partIds.length} قطعة` : '', l.note].filter(Boolean).join(' · ') || '—' },
]
const lineSheet = (rows = 'lines') => ({ name: 'البنود', rows, columns: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }, { path: 'unit', label: 'الوحدة' }, { path: 'qty', label: 'الكمية', type: 'number' as const },
  { path: 'unitCost', label: 'التكلفة', type: 'number' as const }, { path: 'value', label: 'القيمة', type: 'money' as const, sum: true }, { path: 'lotNo', label: 'الدفعة' }, { path: 'note', label: 'ملاحظة' }] })

interface IssueRow { id: string; no: string; warehouse: string; warehouseId: string; target: string; targetLabel: string; targetName?: string | null; plate?: string | null; workOrderId?: string | null; contract?: string; costCenter?: string | null; reason?: string | null; receivedBy?: string | null; km?: number | null; at: string; by: string; status: string; statusLabel: string; lines: SLine[]; items: number; value?: number | null }
const issueCols: Column<IssueRow>[] = [
  { key: 'no', header: 'الإذن', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/issues/${r.id}`}>{r.no}</Link>} sub={r.warehouse} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'warehouse', label: 'المستودع' }] },
  { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.at} />, x: { path: 'at', type: 'datetime' } },
  { key: 't', header: 'إلى', render: r => <CellText main={r.targetName ?? r.plate ?? '—'} sub={r.targetLabel} />, x: [{ path: 'targetLabel', label: 'الجهة' }, { path: 'targetName', label: 'إلى' }, { path: 'plate', label: 'اللوحة' }] },
  { key: 'r', header: 'المستلم', sm: 'hide', render: r => <CellText main={r.receivedBy ?? '—'} sub={r.reason ?? undefined} />, x: [{ path: 'receivedBy' }, { path: 'reason', label: 'السبب' }] },
  { key: 'i', header: 'البنود', num: true, render: r => n2(r.items), x: { path: 'items', type: 'number' } },
  { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', type: 'money', sum: true } },
  { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } },
]
export function IssuesPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  return <>
    <ListPage<IssueRow> id="inv-issues" title="أذونات الصرف" icon={PackageMinus} crumbs={C} subtitle="صرف المخزون إلى مركبة أو معدة أو مشروع أو أمر صيانة أو مركز تكلفة، بتكلفة المتوسط المرجّح."
      path="/api/inventory/issues" columns={issueCols} link={r => `/inventory/issues/${r.id}`} search={r => `${r.no} ${r.targetName ?? ''} ${r.plate ?? ''} ${r.receivedBy ?? ''}`} qPaths={['no', 'targetName', 'plate', 'receivedBy']}
      actions={meta.data?.can.keeper && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-issue">إذن صرف</Button>} />
    {open && meta.data && <IssueForm meta={meta.data} onClose={() => setOpen(false)} />}
  </>
}
export function IssueForm({ meta, onClose, workOrderId, vehicleId, done }: { meta: Meta; onClose: () => void; workOrderId?: string; vehicleId?: string; done?: () => void }) {
  const items = useItems()
  const vehicles = useJ<{ id: string; plate: string }[]>('/api/maintenance/meta')
  const { run } = useAct()
  const nav = useNavigate()
  const [target, setTarget] = useState(workOrderId ? 'WorkOrder' : 'Vehicle')
  const [lines, setLines] = useState<EdLine[]>([blankLine()])
  const [client] = useState(() => crypto.randomUUID())
  const vlist = (vehicles.data as unknown as { vehicles?: { id: string; plate: string }[] })?.vehicles ?? []
  return <FormModal id="issue-form" title="إذن صرف" width={820} onClose={onClose} submit="صرف" onSubmit={async f => {
    const r = await run<{ id: string }>('issue', '/api/inventory/issues', {
      warehouseId: fv(f, 'warehouseId'), target, targetId: target === 'Vehicle' ? fv(f, 'vehicleId') : target === 'WorkOrder' ? workOrderId : null, targetName: fv(f, 'targetName'),
      workOrderId: workOrderId ?? null, costCenter: fv(f, 'costCenter'), reason: fv(f, 'reason'), receivedBy: fv(f, 'receivedBy'), km: fn(f, 'km'), lines: stockLines(lines), clientId: client,
    }, 'صُرفت الأصناف.')
    if (!r) return false
    if (done) done(); else nav(`/inventory/issues/${r.id}`)
    return true
  }}>
    <div className="pu-grid">
      <Field label="المستودع" required><select name="warehouseId" required>{meta.warehouses.filter(w => w.kind !== 'Fuel').map(w => <option key={w.id} value={w.id} disabled={!!w.frozenNo}>{w.name}{w.frozenNo ? ' (مجمّد للجرد)' : ''}</option>)}</select></Field>
      {!workOrderId && <Field label="الصرف إلى"><select value={target} onChange={e => setTarget(e.target.value)}>{meta.targets.filter(t => t.value !== 'WorkOrder').map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>}
      {target === 'Vehicle' && !workOrderId && <Field label="المركبة" required><select name="vehicleId" required defaultValue={vehicleId}>{vlist.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>}
      {target !== 'Vehicle' && target !== 'WorkOrder' && <Field label="الجهة" required><input name="targetName" required maxLength={150} /></Field>}
      <Field label="مركز التكلفة"><input name="costCenter" maxLength={100} /></Field>
      <Field label="المستلم"><input name="receivedBy" maxLength={100} /></Field>
      <Field label="عداد المركبة (كم)"><input name="km" type="number" min={0} step="any" /></Field>
      <Field label="السبب"><input name="reason" list="issue-reasons" maxLength={300} /><datalist id="issue-reasons">{meta.issueReasons.map(r => <option key={r} value={r} />)}</datalist></Field>
    </div>
    <LinesEditor lines={lines} setLines={setLines} items={(items.data?.rows ?? []).filter(i => i.type !== 'Service' && i.type !== 'Fuel')} lot />
  </FormModal>
}
export function IssueView() {
  const { id = '' } = useParams()
  const d = useJ<{ issue: IssueRow }>(`/api/inventory/issues/${id}`)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const r = d.data.issue
  return <DocPage id="inv-issue" title="إذن صرف" no={r.no} status={r.status} statusLabel={r.statusLabel} path={`/api/inventory/issues/${id}`} data={d.data} date={r.at} icon={PackageMinus}
    crumbs={[{ label: C }, { label: 'أذونات الصرف', to: '/inventory/issues' }]}
    fields={[{ path: 'issue.no', label: 'الرقم' }, { path: 'issue.at', label: 'التاريخ', type: 'datetime' }, { path: 'issue.warehouse', label: 'المستودع' }, { path: 'issue.targetLabel', label: 'الجهة' }, { path: 'issue.targetName', label: 'إلى' }, { path: 'issue.plate', label: 'اللوحة' }, { path: 'issue.receivedBy', label: 'المستلم' }, { path: 'issue.value', label: 'القيمة', type: 'money' }]}
    sheets={[lineSheet('issue.lines')]}
    facts={[{ k: 'المستودع', v: r.warehouse }, { k: 'الجهة', v: `${r.targetLabel}: ${r.targetName ?? r.plate ?? '—'}` }, r.workOrderId && { k: 'أمر الصيانة', v: <Link to={`/maintenance/work-orders/${r.workOrderId}`}>{r.targetName}</Link> },
      r.costCenter && { k: 'مركز التكلفة', v: r.costCenter }, { k: 'المستلم', v: r.receivedBy ?? '—' }, r.km != null && { k: 'العداد', v: n2(r.km) }, { k: 'السبب', v: r.reason ?? '—' }, { k: 'بواسطة', v: r.by }, { k: 'القيمة', v: <b className="num">{sar(r.value)}</b> }]}>
    <LinesCard title="البنود" rows={r.lines} columns={lineCols()} />
  </DocPage>
}

interface TrRow { id: string; no: string; fromWarehouseId: string; from: string; toWarehouseId: string; to: string; status: string; statusLabel: string; note?: string | null; createdAt: string; createdBy: string; shippedAt?: string | null; shippedBy?: string | null; receivedAt?: string | null; receivedBy?: string | null; shortageAdjustmentId?: string | null; lines: SLine[]; items: number; value?: number | null }
const trCols: Column<TrRow>[] = [
  { key: 'no', header: 'التحويل', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/transfers/${r.id}`}>{r.no}</Link>} sub={`${r.from} ← ${r.to}`} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'from', label: 'من' }, { path: 'to', label: 'إلى' }] },
  { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.createdAt} />, x: { path: 'createdAt', type: 'datetime' } },
  { key: 'sh', header: 'الشحن / الاستلام', sm: 'hide', render: r => <CellText main={r.shippedAt ? `شُحن ${day(r.shippedAt)}` : '—'} sub={r.receivedAt ? `استُلم ${day(r.receivedAt)}` : undefined} />, x: [{ path: 'shippedAt', label: 'الشحن', type: 'date' }, { path: 'receivedAt', label: 'الاستلام', type: 'date' }] },
  { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', type: 'money', sum: true } },
  { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } },
]
const TR_TABS = [{ key: 'Draft', label: 'مسودة' }, { key: 'InTransit', label: 'بالطريق' }, { key: 'Received', label: 'مستلم' }, { key: 'Cancelled', label: 'ملغى' }]
export function TransfersPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  return <>
    <ListPage<TrRow> id="inv-transfers" title="التحويلات بين المستودعات" icon={ArrowLeftRight} crumbs={C} subtitle="الشحن يُخرج الكمية إلى «بضاعة بالطريق» والاستلام يُدخلها؛ العجز يُرفع تسويةً للاعتماد."
      path="/api/inventory/transfers" columns={trCols} link={r => `/inventory/transfers/${r.id}`} statusPath="status" tabs={TR_TABS} search={r => `${r.no} ${r.from} ${r.to}`} qPaths={['no', 'from', 'to']}
      actions={meta.data?.can.keeper && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-transfer">تحويل جديد</Button>} />
    {open && meta.data && <TransferForm meta={meta.data} onClose={() => setOpen(false)} />}
  </>
}
function TransferForm({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  const items = useItems()
  const { run } = useAct()
  const nav = useNavigate()
  const [lines, setLines] = useState<EdLine[]>([blankLine()])
  const whs = meta.warehouses.filter(w => w.kind === 'General')
  return <FormModal id="transfer-form" title="تحويل جديد" width={820} onClose={onClose} submit="حفظ المسودة" onSubmit={async f => {
    const r = await run<{ id: string }>('tr', '/api/inventory/transfers', { fromWarehouseId: fv(f, 'from'), toWarehouseId: fv(f, 'to'), note: fv(f, 'note'), lines: stockLines(lines) }, 'حُفظ التحويل.')
    if (r) nav(`/inventory/transfers/${r.id}`)
    return !!r
  }}>
    <div className="pu-grid">
      <Field label="من مستودع" required><select name="from" required>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="إلى مستودع" required><select name="to" required defaultValue={whs[1]?.id}>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
    </div>
    <LinesEditor lines={lines} setLines={setLines} items={(items.data?.rows ?? []).filter(i => i.type !== 'Service' && i.type !== 'Fuel' && !i.isKit)} lot />
  </FormModal>
}
export function TransferView() {
  const { id = '' } = useParams()
  const d = useJ<TrRow>(`/api/inventory/transfers/${id}`)
  const meta = useMeta()
  const { run, busy } = useAct()
  const [recv, setRecv] = useState<Record<number, string> | null>(null)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const r = d.data
  const keeper = meta.data?.can.keeper
  return <DocPage id="inv-transfer" title="تحويل" no={r.no} status={r.status} statusLabel={r.statusLabel} path={`/api/inventory/transfers/${id}`} data={r} date={r.createdAt} icon={Truck}
    crumbs={[{ label: C }, { label: 'التحويلات', to: '/inventory/transfers' }]}
    fields={[{ path: 'no', label: 'الرقم' }, { path: 'from', label: 'من' }, { path: 'to', label: 'إلى' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'shippedAt', label: 'الشحن', type: 'datetime' }, { path: 'receivedAt', label: 'الاستلام', type: 'datetime' }, { path: 'value', label: 'القيمة', type: 'money' }]}
    sheets={[{ ...lineSheet(), columns: [...lineSheet().columns, { path: 'receivedQty', label: 'المستلم', type: 'number' }, { path: 'shortage', label: 'العجز', type: 'number' }] }]}
    actions={keeper && <>
      {r.status === 'Draft' && <Button variant="primary" loading={busy === 'ship'} onClick={() => run('ship', `/api/inventory/transfers/${id}/ship`, {}, 'شُحن التحويل.')} data-act="ship">شحن</Button>}
      {r.status === 'InTransit' && <Button variant="primary" onClick={() => setRecv(Object.fromEntries(r.lines.map(l => [l.lineNo, String(l.qty)])))} data-act="receive">استلام</Button>}
      {(r.status === 'Draft' || r.status === 'InTransit') && <Button variant="quiet" loading={busy === 'cancel'} onClick={() => run('cancel', `/api/inventory/transfers/${id}/cancel`, {}, 'أُلغي التحويل.')} data-act="cancel">إلغاء</Button>}</>}
    facts={[{ k: 'من', v: r.from }, { k: 'إلى', v: r.to }, { k: 'أنشأه', v: `${r.createdBy} · ${day(r.createdAt)}` }, r.shippedBy && { k: 'شحنه', v: `${r.shippedBy} · ${day(r.shippedAt)}` },
      r.receivedBy && { k: 'استلمه', v: `${r.receivedBy} · ${day(r.receivedAt)}` }, r.shortageAdjustmentId && { k: 'تسوية العجز', v: <Link to={`/inventory/adjustments/${r.shortageAdjustmentId}`}>فتح التسوية</Link> },
      { k: 'القيمة', v: <b className="num">{sar(r.value)}</b> }, r.note && { k: 'ملاحظة', v: r.note }]}>
    {recv ? <Card title="الكميات المستلمة" sub="أي نقص يُرفع تسوية عجز للاعتماد ويبقى في «بضاعة بالطريق» حتى تُعتمد">
      <div className="ds-stack">{r.lines.map(l => <div className="pu-grid" key={l.lineNo}><span>{l.code} — {l.name} <span className="pu-note">(المشحون {n2(l.qty)} {l.unit})</span></span>
        <Field label="المستلم"><input type="number" min={0} max={l.qty} step="any" name={`recv-${l.lineNo}`} value={recv[l.lineNo]} onChange={e => setRecv({ ...recv, [l.lineNo]: e.target.value })} /></Field></div>)}
        <div className="sg-actions"><Button variant="primary" loading={busy === 'recv'} data-act="confirm-receive" onClick={async () => {
          if (await run('recv', `/api/inventory/transfers/${id}/receive`, { lines: r.lines.map(l => ({ lineNo: l.lineNo, receivedQty: Number(recv[l.lineNo] ?? 0) })) }, 'استُلم التحويل.')) setRecv(null)
        }}>تأكيد الاستلام</Button><Button variant="quiet" onClick={() => setRecv(null)}>إلغاء</Button></div></div>
    </Card> : null}
    <LinesCard title="البنود" rows={r.lines} columns={lineCols([{ key: 'rq', header: 'المستلم', num: true, render: l => l.receivedQty == null ? '—' : <span className="num">{n2(l.receivedQty)}{l.shortage ? <b className="pu-note"> (عجز {n2(l.shortage)})</b> : null}</span> }])} />
  </DocPage>
}

interface AdjRow { id: string; no: string; warehouseId: string; warehouse: string; reason: string; note?: string | null; status: string; statusLabel: string; sourceType?: string | null; sourceId?: string | null; sourceNo?: string | null; createdAt: string; createdById?: string; createdBy: string; decidedAt?: string | null; decidedBy?: string | null; decisionNote?: string | null; lines: SLine[]; items: number; gain: number; loss: number; value?: number | null }
const adjCols: Column<AdjRow>[] = [
  { key: 'no', header: 'التسوية', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/adjustments/${r.id}`}>{r.no}</Link>} sub={r.warehouse} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'warehouse', label: 'المستودع' }] },
  { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.createdAt} />, x: { path: 'createdAt', type: 'datetime' } },
  { key: 'r', header: 'السبب', render: r => <CellText main={r.reason} sub={r.sourceNo ?? r.note ?? undefined} />, x: [{ path: 'reason', label: 'السبب' }, { path: 'sourceNo', label: 'المصدر' }] },
  { key: 'g', header: 'زيادة / نقص', num: true, render: r => <span className="num">+{n2(r.gain)} / −{n2(r.loss)}</span>, x: [{ path: 'gain', label: 'زيادة', type: 'number' }, { path: 'loss', label: 'نقص', type: 'number' }] },
  { key: 'v', header: 'القيمة', num: true, render: r => sar(r.value), x: { path: 'value', type: 'money', sum: true } },
  { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } },
]
const ADJ_TABS = [{ key: 'PendingApproval', label: 'بانتظار الاعتماد' }, { key: 'Posted', label: 'مرحّلة' }, { key: 'Rejected', label: 'مرفوضة' }]
export function AdjustmentsPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  return <>
    <ListPage<AdjRow> id="inv-adjustments" title="تسويات المخزون" icon={Scale} crumbs={C} subtitle="زيادة أو نقص (تالف، فاقد، فرق جرد، رصيد افتتاحي) لا تمسّ الرصيد حتى يعتمدها معتمد التسويات."
      path="/api/inventory/adjustments" columns={adjCols} link={r => `/inventory/adjustments/${r.id}`} statusPath="status" tabs={ADJ_TABS} flag={r => r.status === 'PendingApproval'} search={r => `${r.no} ${r.reason} ${r.warehouse}`} qPaths={['no', 'reason', 'warehouse']}
      actions={meta.data?.can.keeper && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-adjustment">تسوية جديدة</Button>} />
    {open && meta.data && <AdjustmentForm meta={meta.data} onClose={() => setOpen(false)} />}
  </>
}
function AdjustmentForm({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  const items = useItems()
  const { run } = useAct()
  const nav = useNavigate()
  const [lines, setLines] = useState<EdLine[]>([blankLine()])
  return <FormModal id="adjustment-form" title="تسوية مخزون" width={820} onClose={onClose} submit="إرسال للاعتماد" onSubmit={async f => {
    const r = await run<{ id: string }>('adj', '/api/inventory/adjustments', { warehouseId: fv(f, 'warehouseId'), reason: fv(f, 'reason'), note: fv(f, 'note'), lines: stockLines(lines) }, 'أُرسلت التسوية للاعتماد.')
    if (r) nav(`/inventory/adjustments/${r.id}`)
    return !!r
  }}>
    <div className="pu-grid">
      <Field label="المستودع" required><select name="warehouseId" required>{meta.warehouses.filter(w => w.kind === 'General').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      <Field label="السبب" required><select name="reason" required>{meta.adjustReasons.map(r => <option key={r}>{r}</option>)}</select></Field>
      <Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
    </div>
    <p className="pu-note">الكمية الموجبة زيادة والسالبة نقص؛ تكلفة الزيادة اختيارية (الافتراضي متوسط التكلفة).</p>
    <LinesEditor lines={lines} setLines={setLines} items={(items.data?.rows ?? []).filter(i => i.type !== 'Service' && i.type !== 'Fuel' && !i.isKit)} negative price lot />
  </FormModal>
}
export function AdjustmentView() {
  const { id = '' } = useParams()
  const d = useJ<{ adjustment: AdjRow; canApprove: boolean }>(`/api/inventory/adjustments/${id}`)
  const { run, busy } = useAct()
  const [ask, setAsk] = useState<'' | 'approve' | 'reject'>('')
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const r = d.data.adjustment
  return <DocPage id="inv-adjustment" title="تسوية مخزون" no={r.no} status={r.status} statusLabel={r.statusLabel} path={`/api/inventory/adjustments/${id}`} data={d.data} date={r.createdAt} icon={Scale}
    crumbs={[{ label: C }, { label: 'تسويات المخزون', to: '/inventory/adjustments' }]}
    fields={[{ path: 'adjustment.no', label: 'الرقم' }, { path: 'adjustment.warehouse', label: 'المستودع' }, { path: 'adjustment.reason', label: 'السبب' }, { path: 'adjustment.statusLabel', label: 'الحالة' }, { path: 'adjustment.createdBy', label: 'أنشأها' }, { path: 'adjustment.decidedBy', label: 'قرّرها' }, { path: 'adjustment.value', label: 'القيمة', type: 'money' }]}
    sheets={[lineSheet('adjustment.lines')]}
    actions={d.data.canApprove && r.status === 'PendingApproval' && <>
      <Button variant="primary" onClick={() => setAsk('approve')} data-act="approve">اعتماد وترحيل</Button><Button variant="danger" onClick={() => setAsk('reject')} data-act="reject">رفض</Button></>}
    facts={[{ k: 'المستودع', v: r.warehouse }, { k: 'السبب', v: r.reason }, r.sourceNo && { k: 'المصدر', v: r.sourceType === 'stocktake' && r.sourceId ? <Link to={`/inventory/stocktakes/${r.sourceId}`}>{r.sourceNo}</Link> : r.sourceType === 'transfer' && r.sourceId ? <Link to={`/inventory/transfers/${r.sourceId}`}>{r.sourceNo}</Link> : r.sourceNo },
      { k: 'أنشأها', v: `${r.createdBy} · ${day(r.createdAt)}` }, r.decidedBy && { k: 'القرار', v: `${r.decidedBy} · ${day(r.decidedAt)}` }, r.decisionNote && { k: 'ملاحظة القرار', v: r.decisionNote },
      { k: 'القيمة', v: <b className="num">{sar(r.value)}</b> }, r.note && { k: 'ملاحظة', v: r.note }]}>
    {r.status === 'PendingApproval' && <Alert tone="warn">لا تؤثر هذه التسوية على الرصيد حتى تُعتمد. لا يعتمدها من أنشأها.</Alert>}
    <LinesCard title="البنود" rows={r.lines} columns={lineCols()} />
    {ask && <NoteModal title={ask === 'approve' ? 'اعتماد التسوية' : 'رفض التسوية'} required={ask === 'reject'} danger={ask === 'reject'} label={ask === 'reject' ? 'سبب الرفض' : 'ملاحظة'} busy={!!busy}
      onClose={() => setAsk('')} onSave={async note => { if (await run(ask, `/api/inventory/adjustments/${id}/${ask}`, { note: note || null }, ask === 'approve' ? 'اعتُمدت التسوية ورُحّلت.' : 'رُفضت التسوية.')) setAsk('') }} />}
  </DocPage>
}

interface StkLine { catalogId: string; code: string; name: string; unit: string; bin?: string | null; bookQty?: number | null; countedQty?: number | null; variance?: number | null; varianceValue?: number | null; unitCost?: number | null; note?: string | null }
interface StkRow { id: string; no: string; warehouseId: string; warehouse: string; blind: boolean; note?: string | null; status: string; statusLabel: string; adjustmentId?: string | null; createdAt: string; createdBy: string; frozenAt?: string | null; submittedAt?: string | null; submittedBy?: string | null; decidedAt?: string | null; decidedBy?: string | null; lines: StkLine[]; items: number; counted: number; differences: number; varianceValue?: number | null }
const stkCols: Column<StkRow>[] = [
  { key: 'no', header: 'الجرد', sm: 'lead', render: r => <CellText strong main={<Link to={`/inventory/stocktakes/${r.id}`}>{r.no}</Link>} sub={r.warehouse} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'warehouse', label: 'المستودع' }] },
  { key: 'at', header: 'التاريخ', render: r => <DateCell iso={r.createdAt} />, x: { path: 'createdAt', type: 'datetime' } },
  { key: 'c', header: 'المعدود', num: true, render: r => `${n2(r.counted)} / ${n2(r.items)}`, x: [{ path: 'counted', label: 'المعدود', type: 'int' }, { path: 'items', label: 'الأصناف', type: 'int' }] },
  { key: 'd', header: 'الفروقات', num: true, render: r => n2(r.differences), x: { path: 'differences', type: 'int' } },
  { key: 'v', header: 'قيمة الفرق', num: true, render: r => sar(r.varianceValue), x: { path: 'varianceValue', type: 'money', sum: true } },
  { key: 's', header: 'الحالة', render: r => <St s={r.status} label={r.statusLabel} />, x: { path: 'statusLabel', label: 'الحالة' } },
]
export function StocktakesPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  const nav = useNavigate()
  const { run } = useAct()
  return <>
    <ListPage<StkRow> id="inv-stocktakes" title="الجرد" icon={ClipboardCheck} crumbs={C} subtitle="تجميد المستودع، عدّ أعمى، فروقات بالقيمة، واعتماد يرحّل تسوية واحدة."
      path="/api/inventory/stocktakes" columns={stkCols} link={r => `/inventory/stocktakes/${r.id}`} search={r => `${r.no} ${r.warehouse}`} qPaths={['no', 'warehouse']}
      actions={meta.data?.can.keeper && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-stocktake">جرد جديد</Button>} />
    {open && meta.data && <FormModal id="stocktake-form" title="جرد جديد" onClose={() => setOpen(false)} submit="إنشاء" onSubmit={async f => {
      const r = await run<{ id: string }>('stk', '/api/inventory/stocktakes', { warehouseId: fv(f, 'warehouseId'), categoryId: null, type: null, blind: f.get('blind') === 'on', note: fv(f, 'note') }, 'أُنشئ الجرد.')
      if (r) nav(`/inventory/stocktakes/${r.id}`)
      return !!r
    }}>
      <div className="pu-grid"><Field label="المستودع" required><select name="warehouseId" required>{meta.data.warehouses.filter(w => w.kind === 'General').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        <Field label="ملاحظة"><input name="note" maxLength={500} /></Field></div>
      <Field label="عدّ أعمى (لا تظهر الكمية الدفترية للعادّ)" inline><input type="checkbox" name="blind" defaultChecked /></Field>
    </FormModal>}
  </>
}
export function StocktakeView() {
  const { id = '' } = useParams()
  const d = useJ<{ stocktake: StkRow; canApprove: boolean; canCount: boolean }>(`/api/inventory/stocktakes/${id}`)
  const { run, busy } = useAct()
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [ask, setAsk] = useState(false)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const s = d.data.stocktake
  const counting = s.status === 'Frozen' && d.data.canCount
  const val = (l: StkLine) => counts[l.catalogId] ?? (l.countedQty == null ? '' : String(l.countedQty))
  const cols: Column<StkLine>[] = [
    { key: 'i', header: 'الصنف', sm: 'lead', render: l => <CellText strong main={l.name} sub={`${l.code}${l.bin ? ` · ${l.bin}` : ''}`} /> },
    { key: 'b', header: 'الدفتري', num: true, render: l => l.bookQty == null ? <span className="pu-note">مخفي</span> : n2(l.bookQty) },
    { key: 'c', header: 'المعدود', num: true, render: l => counting ? <input type="number" min={0} step="any" aria-label={`عدد ${l.name}`} name={`count-${l.code}`} className="num" style={{ maxWidth: 110 }} value={val(l)} onChange={e => setCounts({ ...counts, [l.catalogId]: e.target.value })} /> : n2(l.countedQty) },
    { key: 'v', header: 'الفرق', num: true, render: l => l.variance == null ? '—' : <b className="num">{l.variance > 0 ? '+' : ''}{n2(l.variance)}</b> },
    { key: 'vv', header: 'قيمة الفرق', num: true, render: l => sar(l.varianceValue) },
  ]
  return <DocPage id="inv-stocktake" title="جرد" no={s.no} status={s.status} statusLabel={s.statusLabel} path={`/api/inventory/stocktakes/${id}`} data={d.data} date={s.createdAt} icon={ClipboardCheck}
    crumbs={[{ label: C }, { label: 'الجرد', to: '/inventory/stocktakes' }]}
    fields={[{ path: 'stocktake.no', label: 'الرقم' }, { path: 'stocktake.warehouse', label: 'المستودع' }, { path: 'stocktake.statusLabel', label: 'الحالة' }, { path: 'stocktake.differences', label: 'الفروقات', type: 'int' }, { path: 'stocktake.varianceValue', label: 'قيمة الفرق', type: 'money' }]}
    sheets={[{ name: 'العد', rows: 'stocktake.lines', columns: [{ path: 'code', label: 'الرمز' }, { path: 'name', label: 'الصنف' }, { path: 'bin', label: 'الموقع' }, { path: 'bookQty', label: 'الدفتري', type: 'number' }, { path: 'countedQty', label: 'المعدود', type: 'number' }, { path: 'variance', label: 'الفرق', type: 'number' }, { path: 'varianceValue', label: 'قيمة الفرق', type: 'money', sum: true }] }]}
    actions={<>
      {s.status === 'Draft' && d.data.canCount && <Button variant="primary" icon={Snowflake} loading={busy === 'freeze'} onClick={() => run('freeze', `/api/inventory/stocktakes/${id}/freeze`, {}, 'جُمّد المستودع وبدأ العد.')} data-act="freeze">تجميد وبدء العد</Button>}
      {counting && <><Button loading={busy === 'save'} onClick={async () => { if (await run('save', `/api/inventory/stocktakes/${id}/counts`, { lines: s.lines.filter(l => val(l) !== '').map(l => ({ catalogId: l.catalogId, countedQty: Number(val(l)) })) }, 'حُفظ العد.', 'PUT')) setCounts({}) }} data-act="save-counts">حفظ العد</Button>
        <Button variant="primary" loading={busy === 'submit'} onClick={async () => { await run('save', `/api/inventory/stocktakes/${id}/counts`, { lines: s.lines.filter(l => val(l) !== '').map(l => ({ catalogId: l.catalogId, countedQty: Number(val(l)) })) }, 'حُفظ العد.', 'PUT'); await run('submit', `/api/inventory/stocktakes/${id}/submit`, {}, 'أُرسل الجرد للاعتماد.') }} data-act="submit-count">إرسال للاعتماد</Button></>}
      {s.status === 'Submitted' && d.data.canApprove && <Button variant="primary" onClick={() => setAsk(true)} data-act="approve">اعتماد الفروقات</Button>}
      {(s.status === 'Draft' || s.status === 'Frozen' || s.status === 'Submitted') && d.data.canCount && <Button variant="quiet" loading={busy === 'cancel'} onClick={() => run('cancel', `/api/inventory/stocktakes/${id}/cancel`, {}, 'أُلغي الجرد.')} data-act="cancel">إلغاء</Button>}</>}
    facts={[{ k: 'المستودع', v: s.warehouse }, { k: 'نوع العد', v: s.blind ? 'أعمى' : 'مكشوف' }, { k: 'المعدود', v: `${n2(s.counted)} من ${n2(s.items)}` }, { k: 'الفروقات', v: n2(s.differences) },
      { k: 'قيمة الفرق', v: <b className="num">{sar(s.varianceValue)}</b> }, s.adjustmentId && { k: 'التسوية', v: <Link to={`/inventory/adjustments/${s.adjustmentId}`}>فتح التسوية</Link> },
      { k: 'أنشأه', v: `${s.createdBy} · ${day(s.createdAt)}` }, s.decidedBy && { k: 'اعتمده', v: `${s.decidedBy} · ${day(s.decidedAt)}` }]}>
    {s.status === 'Frozen' && <Alert tone="warn">المستودع مجمّد: لا صرف ولا استلام ولا تحويل منه حتى يُعتمد الجرد أو يُلغى.</Alert>}
    <LinesCard title="أصناف الجرد" rows={s.lines} columns={cols} />
    {ask && <NoteModal title="اعتماد الجرد" busy={!!busy} onClose={() => setAsk(false)} onSave={async note => { if (await run('approve', `/api/inventory/stocktakes/${id}/approve`, { note: note || null }, 'اعتُمد الجرد ورُحّلت الفروقات.')) setAsk(false) }} />}
  </DocPage>
}

/** Accounting events of the inventory (what an accounting module would post), read-only. */
export function InventoryEvents() {
  const ev = useJ<{ key: string; event: string; sourceNo?: string | null; sourceType: string; sourceId: string; date: string; amount: number; lines: { role: string; debit: number; credit: number; memo?: string | null }[]; postedRef?: string | null }[]>('/api/inventory/events')
  return <Card flush title="الأحداث المحاسبية للمخزون والمشتريات" sub="تُسجَّل هنا مرة واحدة لكل مستند، لتستلمها وحدة المحاسبة وترحّلها">
    <DataTable className="ds-table stack" rows={ev.data} loading={ev.isLoading} rowKey={e => e.key} columns={[
      { key: 'd', header: 'التاريخ', render: e => day(e.date) }, { key: 'e', header: 'الحدث', sm: 'lead', render: e => <CellText main={e.event} sub={e.sourceNo ?? e.sourceType} /> },
      { key: 'a', header: 'المبلغ', num: true, render: e => sar(e.amount) }, { key: 'l', header: 'الأطراف', render: e => e.lines.map(l => `${l.role} ${l.debit ? 'مدين' : 'دائن'} ${sar(l.debit || l.credit)}`).join(' · '), wrap: true },
      { key: 'p', header: 'الترحيل', render: e => e.postedRef ? <St s="Posted" label={e.postedRef} /> : <St s="Draft" label="لم يُرحّل" /> }]} empty={<EmptyState title="لا أحداث." />} />
  </Card>
}
