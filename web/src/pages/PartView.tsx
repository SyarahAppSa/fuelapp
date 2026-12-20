// One part: its label (QR), where it is and who holds it, the actions allowed in its current state, and its full history.
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Gauge, History, MapPin, Package, Pencil, Printer, QrCode, Route, Truck, Zap } from 'lucide-react'
import { api, ksa, post } from '../api'
import { useAction } from '../ui'
import { ActionMenu, Alert, AsidePanel, Badge, Button, Card, CellText, Collapsible, DataTable, DetailLayout, DocExport, Drawer, FactList, Field, PageHeader, Skeleton, type XSheet } from '../ds'
import { MOVE_X, PART_X, TRANSFER_X, day, fateOf, money, num, parseHolder, qrDataUrl, str, useMeta, useParts, type Movement, type Part, type PartStatus, type Transfer } from '../custody'
import { FateFields, HolderSelect, PartPicker, VehicleSelect, WarehouseSelect, WoOrReason } from './CustodyForms'
import { MovesTable, TransfersTable } from './Custody'
import { PartChip } from './adminKit'
import Attachments from './CustodyAttachments'

interface Detail {
  part: Part; movements: Movement[]; transfers: Transfer[]; attachments: { id: string; kind: string; fileName: string }[]
  meter?: { id: string; serial: string; kind?: string; lastCalibration?: string; nextCalibration?: string }; meterResets: { at: string; type: string; reason: string; newBaseline: number }[]
  life: { plate: string; position?: string; from: string; to?: string; days: number; km?: number; hours?: number; endReason?: string }[]; totalKm: number; totalDays: number
}

const PART_FIELDS = PART_X.map(c => ({ ...c, path: `part.${c.path}`, sum: undefined }))
const PART_SHEETS: XSheet[] = [
  { name: 'سجل الحركات', rows: 'movements', columns: MOVE_X }, { name: 'التسليمات', rows: 'transfers', columns: TRANSFER_X },
  { name: 'فترات التركيب', rows: 'life', columns: [{ path: 'plate', label: 'الشاحنة' }, { path: 'position', label: 'الموضع' }, { path: 'from', label: 'من', type: 'date' }, { path: 'to', label: 'إلى', type: 'date' },
    { path: 'days', label: 'الأيام', type: 'int', sum: true }, { path: 'km', label: 'الكيلومترات', type: 'number', sum: true }, { path: 'hours', label: 'الساعات', type: 'number', sum: true }, { path: 'endReason', label: 'سبب الانتهاء' }] },
  { name: 'تصفير العداد', rows: 'meterResets', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'type', label: 'النوع' }, { path: 'reason', label: 'السبب' }, { path: 'newBaseline', label: 'القراءة الجديدة', type: 'number' }] },
]

const actionsFor: Record<PartStatus, [string, string][]> = {
  Stock: [['issue', 'صرف عهدة لشخص'], ['install', 'تركيب على شاحنة'], ['transfer', 'نقل لمستودع آخر'], ['repair', 'إرسال للإصلاح'], ['claim', 'مطالبة ضمان'], ['damaged', 'تسجيل تالف'], ['lost', 'تسجيل مفقود'], ['scrap', 'إتلاف معتمد'], ['inspect', 'فحص دوري']],
  Issued: [['return', 'إرجاع للمستودع'], ['transfer', 'نقل العهدة لشخص آخر'], ['install', 'تركيب على شاحنة'], ['repair', 'إرسال للإصلاح'], ['claim', 'مطالبة ضمان'], ['damaged', 'تسجيل تالف'], ['lost', 'تسجيل مفقود'], ['inspect', 'فحص دوري']],
  Installed: [['replace', 'استبدال بقطعة أخرى'], ['remove', 'فك (مع تحديد المصير)'], ['transfer', 'نقل لشاحنة أخرى'], ['damaged', 'تسجيل تالف'], ['lost', 'تسجيل مفقود'], ['inspect', 'فحص دوري']],
  Repair: [['repair-return', 'عودة من الإصلاح'], ['lost', 'تسجيل مفقود']],
  ReturnedToSupplier: [['claim-result', 'نتيجة مطالبة الضمان'], ['scrap', 'إتلاف معتمد']],
  Damaged: [['review', 'نتيجة المراجعة'], ['repair', 'إرسال للإصلاح'], ['claim', 'مطالبة ضمان'], ['scrap', 'إتلاف معتمد'], ['lost', 'تسجيل مفقود']],
  Lost: [['review', 'نتيجة المراجعة'], ['correct', 'وُجدت: إعادة للمستودع (تصحيح)']],
  Scrapped: [['review', 'نتيجة المراجعة']],
}

export default function PartView() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const meta = useMeta()
  const q = useQuery({ queryKey: ['custody', 'part', id], queryFn: () => api<Detail>(`/api/custody/parts/${id}`) })
  const d = q.data
  if (q.isError) return <div className="err">{(q.error as Error).message}</div>
  if (!d) return <div className="ds-stack"><Skeleton w={260} h={30} /><Skeleton lines={6} h={18} gap={14} /></div>
  const p = d.part
  const canEdit = !!meta.data?.canEdit
  const facts: [string, ReactNode][] = [
    ['الصنف', `${p.code} · ${p.name}`], ['الفئة', p.category], ['الرقم التسلسلي', <span className="num">{p.serial ?? '—'}</span>], ['الماركة / الموديل', `${p.brand ?? ''} ${p.model ?? ''}`], ['رقم المصنع', p.mfrPartNo ?? '—'],
    ['المورد / الفاتورة', `${p.supplier ?? '—'} · ${p.invoiceNo ?? '—'}`], ['تاريخ الشراء', day(p.purchaseDate)], ...(meta.data?.canSeeCost ? [['التكلفة', money(p.cost)] as [string, ReactNode]] : []),
    ['الضمان', `${p.warranty}${p.warrantyEnd ? ` · ${day(p.warrantyStart)} ← ${day(p.warrantyEnd)}` : ''}`], ['شروط الضمان', p.warrantyTerms ?? '—'], ['رقم الدفعة', p.batchNo ?? '—'], ['المواصفات', p.specs ?? '—'],
    ['الحالة الفنية', p.condition ?? '—'], ['آخر فحص / القادم', `${day(p.lastInspection)} / ${day(p.nextInspection)}`], ['تاريخ الانتهاء', day(p.expiryDate)],
    ['الشاحنة', p.vehicleId ? <Link to={`/custody/truck/${p.vehicleId}`}>{p.plate}{p.position ? ` · ${p.position}` : ''}</Link> : '—'], ['التركيب', p.installedAt ? `${ksa(p.installedAt)} · ${p.installKm ?? '—'} كم${p.installHours != null ? ` · ${p.installHours} ساعة` : ''}` : '—'],
    ['حامل العهدة', p.holder ? `${p.holder} (${p.holderType}) منذ ${ksa(p.holderSince)}` : '—'], ['المستودع', p.warehouse ? `${p.warehouse}${p.bin ? ` · ${p.bin}` : ''}` : '—'],
    ['الإصلاح', p.repairVendor ? `${p.repairVendor} · أُرسلت ${ksa(p.repairSentAt)} · متوقعة ${day(p.repairExpectedAt)}${p.repairCost != null ? ` · ${money(p.repairCost)}` : ''}` : '—'],
    ['مطالبة الضمان', p.claimRef ? `${p.claimRef} · ${ksa(p.claimOpenedAt)}${p.claimResult ? ` · ${p.claimResult}` : ''}` : '—'], ['آخر موقع (تالف/مفقود)', p.lastLocation ?? '—'], ['نتيجة المراجعة', p.reviewOutcome ?? '—'],
    ['سبب الحالة', p.statusReason ?? '—'], ['ملاحظات', p.notes ?? '—'],
  ]
  const groups: [string, string[]][] = [['الصنف والمصنع', ['الصنف', 'الفئة', 'الرقم التسلسلي', 'الماركة / الموديل', 'رقم المصنع', 'المواصفات', 'رقم الدفعة']],
    ['الشراء والضمان', ['المورد / الفاتورة', 'تاريخ الشراء', 'التكلفة', 'الضمان', 'شروط الضمان']],
    ['الموقع والحالة', ['الشاحنة', 'التركيب', 'حامل العهدة', 'المستودع', 'الحالة الفنية', 'آخر فحص / القادم', 'تاريخ الانتهاء', 'سبب الحالة']],
    ['الإصلاح والمراجعة', ['الإصلاح', 'مطالبة الضمان', 'آخر موقع (تالف/مفقود)', 'نتيجة المراجعة', 'ملاحظات']]]
  const fact = new Map(facts)
  const empty = (v: ReactNode) => v == null || v === '—' || v === '— / —' || v === ' ' || (typeof v === 'string' && /^[\s—·/]*$/.test(v))
  const wTone = p.warranty === 'ينتهي قريبًا' ? 'warn' : p.warranty === 'ساري' ? 'ok' : 'neutral'

  const aside = <>
    <AsidePanel title="ملصق القطعة" className="pv-label">
      <div className="pv-label-in">
        <img className="pv-qr" src={qrDataUrl(p.internalNo)} alt={`QR ${p.internalNo}`} />
        <div className="pv-label-t"><b className="num pv-no">{p.internalNo}</b><span className="sub">{p.code} · {p.category}</span><PartChip s={p.status} label={p.statusLabel} /></div>
      </div>
      <Button size="sm" icon={QrCode} onClick={() => nav(`/custody/labels?ids=${p.id}`)}>طباعة الملصق</Button>
    </AsidePanel>
    <AsidePanel title="أين هي الآن" className={p.pendingTransfer ? 'pv-where-p warn' : 'pv-where-p'}>
      <div className="pv-where"><MapPin size={16} aria-hidden /><b>{p.location || '—'}</b></div>
      <span className="sub">{p.pendingTransfer ? `تسليم معلّق ${p.pendingTransfer}` : p.holderSince ? `منذ ${ksa(p.holderSince)}` : p.installedAt ? `مركّبة منذ ${ksa(p.installedAt)}` : ''}</span>
      {p.vehicleId && <Button size="sm" icon={Truck} to={`/custody/truck/${p.vehicleId}`}>ملف الشاحنة</Button>}
    </AsidePanel>
    <AsidePanel title="الاستخدام والضمان">
      <FactList items={[
        { k: 'على الشاحنات', v: <span className="num">{d.totalKm.toLocaleString('en-US')} كم</span> },
        { k: 'مدة التركيب', v: <span className="num">{d.totalDays} يومًا · {d.life.length} فترة</span> },
        { k: 'الضمان', v: <Badge tone={wTone} dot>{p.warranty}</Badge> },
        !!p.warrantyEnd && { k: 'ينتهي', v: <span className="num">{day(p.warrantyEnd)}</span> },
        !!p.nextInspection && { k: 'الفحص القادم', v: <span className="num">{day(p.nextInspection)}</span> },
      ]} />
    </AsidePanel>
  </>
  const main = <>
    {canEdit && <PartActions p={p} />}
    <Card title="بيانات القطعة" icon={Package} actions={canEdit && <EditPart p={p} />}>
      <div className="pv-facts">{groups.map(([g, keys]) => { const items = keys.filter(k => fact.has(k) && !empty(fact.get(k))); return items.length === 0 ? null : <section key={g}><h4 className="adm-fs">{g}</h4>
        <FactList items={items.map(k => ({ key: k, k, v: fact.get(k) }))} /></section> })}</div>
    </Card>
    {d.meter && <Card title="عداد الوقود المرتبط" icon={Gauge}><FactList items={[
      { k: 'الرقم التسلسلي', v: <span className="num">{d.meter.serial}</span> }, { k: 'النوع', v: d.meter.kind ?? '—' },
      { k: 'آخر معايرة', v: <span className="num">{day(d.meter.lastCalibration)}</span> }, { k: 'المعايرة القادمة', v: <span className="num">{day(d.meter.nextCalibration)}</span> },
      { k: 'التصفير/الاستبدال', v: d.meterResets.map(r => `${ksa(r.at)} ${r.type}: ${r.reason}`).join(' · ') || '—' }]} /></Card>}
    {d.life.length > 0 && <Card flush title="فترات التركيب" icon={Truck} className="ds-list" sub="العمر والكيلومترات على كل شاحنة">
      <DataTable columns={[
        { key: 'p', header: 'الشاحنة', sm: 'lead', render: l => <CellText main={l.plate} sub={l.position} mainNum strong /> },
        { key: 'f', header: 'الفترة', render: l => <CellText main={<span className="num">{ksa(l.from).split(',')[0]} ← {l.to ? ksa(l.to).split(',')[0] : 'الآن'}</span>} sub={l.endReason} /> },
        { key: 'd', header: 'الأيام', num: true, render: l => l.days }, { key: 'km', header: 'كم', num: true, render: l => l.km != null ? l.km.toLocaleString('en-US') : '—' },
        { key: 't', header: 'الحالة', render: l => l.to ? <Badge tone="neutral">فُكّت</Badge> : <Badge tone="ok" dot>ما زالت مركّبة</Badge> }]} rows={d.life} rowKey={(_, i) => String(i)} />
    </Card>}
    {d.transfers.length > 0 && <Card flush title="التسليمات" icon={Route} className="ds-list"><TransfersTable rows={d.transfers} canDecide={canEdit} /></Card>}
    <Collapsible title="سجل الحركات" icon={History} count={d.movements.length} open={d.movements.length <= 6}>
      <p className="sub pv-note">لا يُحذف أي سطر؛ التصحيح حركة جديدة.</p>
      <MovesTable rows={d.movements} showPart={false} />
    </Collapsible>
    <Attachments ownerType="part" ownerId={p.id} files={d.attachments} canEdit={canEdit} />
  </>
  return (
    <>
      <PageHeader className="noprint" icon={Package} crumbs={[{ label: 'العُهد وقطع الغيار', to: '/custody' }, { label: 'القطع', to: '/custody?tab=parts' }]}
        title={<span className="num">{p.internalNo}</span>} chips={<PartChip s={p.status} label={p.statusLabel} />}
        subtitle={<>{p.name} · <span className="num">{p.serial ?? 'بدون رقم مصنع'}</span>{p.location ? <> · {p.location}</> : ''}</>}
        actions={<><Button icon={Printer} onClick={() => window.print()}>طباعة السجل</Button>
          <DocExport print={false} title="سجل العهدة" no={p.internalNo} path={`/api/custody/parts/${p.id}`} data={d} fields={PART_FIELDS} sheets={PART_SHEETS} />
          <ActionMenu items={[{ label: 'طباعة الملصق', icon: QrCode, onClick: () => nav(`/custody/labels?ids=${p.id}`) }, { label: 'كل القطع', icon: Package, to: '/custody?tab=parts' }, { label: 'رجوع', icon: ArrowRight, onClick: () => nav(-1) }]} /></>} />
      <DetailLayout className="pv-detail" main={main} aside={aside} />
    </>
  )
}

function PartActions({ p }: { p: Part }) {
  const opts = actionsFor[p.status]
  const [action, setAction] = useState(opts[0]?.[0] ?? '')
  const [vehicleId, setVehicleId] = useState(p.vehicleId ?? '')
  const [toKind, setToKind] = useState(p.status === 'Installed' ? 'vehicle' : p.status === 'Stock' ? 'warehouse' : 'driver')
  const [fixed, setFixed] = useState('yes')
  const [accepted, setAccepted] = useState('yes')
  const meta = useMeta()
  const all = useParts('take=2000')
  const act = useAction()
  const base = `/api/custody/parts/${p.id}`
  const s = (f: FormData, k: string) => str(f.get(k))
  if (p.pendingTransfer) return <div><Alert tone="warn">القطعة في تسليم معلّق ({p.pendingTransfer}). أكمل التسليم أو ارفضه من قائمة التسليمات قبل أي إجراء آخر.</Alert></div>

  const forms: Record<string, [ReactNode, (f: FormData) => Promise<unknown>, string]> = {
    issue: [<><HolderSelect /><WoOrReason /><Field label="سلّمها"><input name="handoverBy" maxLength={100} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field>
      <Field inline label="وقّع المستلم عند الاستلام"><input type="checkbox" name="receiverSigned" /></Field></>,
      f => post(`${base}/issue`, { ...parseHolder(f.get('holder')), workOrderId: s(f, 'workOrderId'), reason: s(f, 'reason'), handoverBy: s(f, 'handoverBy'), note: s(f, 'note'), receiverSigned: f.get('receiverSigned') === 'on' }), 'سُجّل الصرف.'],
    install: [<><VehicleSelect onChange={setVehicleId} /><Field label={p.category === 'إطار' ? 'الموضع *' : 'الموضع'}><input name="position" list="pv-pos" maxLength={60} required={p.category === 'إطار'} /><datalist id="pv-pos">{meta.data?.tyrePositions.map(x => <option key={x} value={x} />)}</datalist></Field>
      <Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="ساعات التشغيل"><input name="hours" type="number" min={0} /></Field><WoOrReason vehicleId={vehicleId} /></>,
      f => post(`${base}/install`, { vehicleId: s(f, 'vehicleId'), position: s(f, 'position'), km: num(f.get('km')), hours: num(f.get('hours')), workOrderId: s(f, 'workOrderId'), reason: s(f, 'reason') }), 'رُكّبت القطعة.'],
    replace: [<><PartPicker parts={(all.data ?? []).filter(x => (x.status === 'Stock' || x.status === 'Issued') && !x.pendingTransfer && x.category === p.category)} name="newPartId" label="القطعة الجديدة *" />
      <Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="ساعات التشغيل"><input name="hours" type="number" min={0} /></Field><Field label="سبب الاستبدال *"><input name="reasonText" required minLength={3} maxLength={300} /></Field>
      <FateFields /><WoOrReason vehicleId={p.vehicleId} reasonName="issueReason" /></>,
      f => post('/api/custody/replace', { oldPartId: p.id, newPartId: s(f, 'newPartId'), km: num(f.get('km')), hours: num(f.get('hours')), reason: s(f, 'reasonText'), oldPartFate: fateOf(f), workOrderId: s(f, 'workOrderId'), issueReason: s(f, 'issueReason') }), 'تم الاستبدال.'],
    remove: [<><Field label="عداد الشاحنة (كم)"><input name="km" type="number" min={0} /></Field><Field label="ساعات التشغيل"><input name="hours" type="number" min={0} /></Field><Field label="سبب الفك *"><input name="reasonText" required minLength={3} maxLength={300} /></Field><FateFields /></>,
      f => post(`${base}/remove`, { km: num(f.get('km')), hours: num(f.get('hours')), reason: s(f, 'reasonText'), fate: fateOf(f) }), 'فُكّت القطعة.'],
    transfer: [<>
      <Field label="إلى"><select value={toKind} onChange={e => setToKind(e.target.value)}>
        {p.status === 'Installed' ? <option value="vehicle">شاحنة أخرى</option> : <><option value="driver">شخص (سائق/موظف)</option><option value="warehouse">مستودع</option></>}</select></Field>
      {toKind === 'driver' && <HolderSelect label="المستلم *" />}{toKind === 'warehouse' && <WarehouseSelect name="toId" label="المستودع *" />}
      {toKind === 'vehicle' && <><VehicleSelect name="toId" label="الشاحنة المستلمة *" /><Field label="الموضع"><input name="position" maxLength={60} /></Field><Field label="عداد الشاحنة الحالية (كم)"><input name="km" type="number" min={0} /></Field></>}
      <Field label="حالة القطعة"><input name="condition" maxLength={40} /></Field><Field label="المسلِّم"><input name="handoverBy" maxLength={100} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>,
      f => { const h = parseHolder(f.get('holder')); return post(`${base}/transfer`, { toKind: toKind === 'driver' ? h.holderKind : toKind, toId: toKind === 'driver' ? h.holderId : s(f, 'toId'), position: s(f, 'position'), km: num(f.get('km')), condition: s(f, 'condition'), handoverBy: s(f, 'handoverBy'), note: s(f, 'note') }) }, 'سُجّل التسليم بانتظار قبول المستلم.'],
    return: [<><WarehouseSelect /><Field label="موقع التخزين"><input name="bin" maxLength={40} /></Field><Field label="الحالة عند الإرجاع"><input name="condition" maxLength={40} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>,
      f => post(`${base}/return`, { warehouseId: s(f, 'warehouseId'), bin: s(f, 'bin'), condition: s(f, 'condition'), note: s(f, 'note') }), 'أُرجعت للمستودع.'],
    repair: [<><Field label="الورشة *"><input name="vendor" required maxLength={100} /></Field><Field label="العودة المتوقعة"><input name="expectedReturn" type="date" /></Field><Field label="التكلفة التقديرية"><input name="estimatedCost" type="number" min={0} step="0.01" /></Field>
      <Field label="السبب / العطل *"><input name="reasonText" required minLength={3} maxLength={300} /></Field><Field label="رقم سند الإرسال"><input name="docRef" maxLength={60} /></Field><WoOrReason vehicleId={p.vehicleId} /></>,
      f => post(`${base}/repair-send`, { vendor: s(f, 'vendor'), expectedReturn: s(f, 'expectedReturn'), estimatedCost: num(f.get('estimatedCost')), reason: s(f, 'reasonText'), workOrderId: s(f, 'workOrderId'), docRef: s(f, 'docRef') }), 'أُرسلت للإصلاح.'],
    'repair-return': [<><Field label="النتيجة"><select value={fixed} onChange={e => setFixed(e.target.value)}><option value="yes">أُصلحت</option><option value="no">تعذّر إصلاحها (تالفة)</option></select></Field>
      {fixed === 'yes' && <><WarehouseSelect label="إلى المستودع *" /><Field label="موقع التخزين"><input name="bin" maxLength={40} /></Field></>}
      <Field label="التكلفة الفعلية"><input name="cost" type="number" min={0} step="0.01" /></Field><Field label="رقم الفاتورة/السند"><input name="docRef" maxLength={60} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>,
      f => post(`${base}/repair-return`, { fixed: fixed === 'yes', warehouseId: s(f, 'warehouseId'), bin: s(f, 'bin'), cost: num(f.get('cost')), docRef: s(f, 'docRef'), note: s(f, 'note') }), 'سُجّلت العودة من الإصلاح.'],
    claim: [<><Field label="رقم المطالبة *"><input name="claimRef" required maxLength={60} /></Field><Field label="السبب *"><input name="reasonText" required minLength={3} maxLength={300} /></Field></>,
      f => post(`${base}/claim`, { claimRef: s(f, 'claimRef'), reason: s(f, 'reasonText') }), 'رُفعت مطالبة الضمان.'],
    'claim-result': [<><Field label="النتيجة"><select value={accepted} onChange={e => setAccepted(e.target.value)}><option value="yes">مقبولة (استبدال/إصلاح)</option><option value="no">مرفوضة</option></select></Field>
      <Field label="التفاصيل *"><input name="result" required minLength={2} maxLength={300} /></Field>{accepted === 'yes' && <WarehouseSelect label="إلى المستودع *" />}</>,
      f => post(`${base}/claim-result`, { accepted: accepted === 'yes', result: s(f, 'result'), warehouseId: s(f, 'warehouseId') }), 'سُجّلت نتيجة المطالبة.'],
    damaged: [<><Field label="السبب *"><input name="reasonText" required minLength={3} maxLength={300} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>,
      f => post(`${base}/damaged`, { reason: s(f, 'reasonText'), note: s(f, 'note') }), 'سُجّلت القطعة تالفة.'],
    lost: [<><Field label="السبب / الظروف *"><input name="reasonText" required minLength={3} maxLength={300} /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>,
      f => post(`${base}/lost`, { reason: s(f, 'reasonText'), note: s(f, 'note') }), 'سُجّلت القطعة مفقودة.'],
    review: [<Field label="نتيجة المراجعة *"><input name="outcome" required minLength={3} maxLength={300} placeholder="مثال: تُحمّل على الموظف / استهلاك طبيعي / حادث" /></Field>,
      f => post(`${base}/review`, { outcome: s(f, 'outcome') }), 'سُجّلت نتيجة المراجعة.'],
    scrap: [<><Field label="سبب الإتلاف *"><input name="reasonText" required minLength={3} maxLength={300} /></Field><Field label="رقم/ملاحظة الاعتماد *"><input name="approval" required minLength={2} maxLength={300} /></Field></>,
      f => post(`${base}/scrap`, { reason: s(f, 'reasonText'), approval: s(f, 'approval') }), 'أُتلفت القطعة باعتماد.'],
    inspect: [<><Field label="النتيجة"><select name="passed" defaultValue="yes"><option value="yes">اجتازت الفحص</option><option value="no">لم تجتز</option></select></Field><Field label="الفحص القادم"><input name="next" type="date" /></Field><Field label="ملاحظة"><input name="note" maxLength={500} /></Field></>,
      f => post(`${base}/inspect`, { passed: f.get('passed') === 'yes', nextInspection: s(f, 'next'), note: s(f, 'note') }), 'سُجّل الفحص.'],
    correct: [<><WarehouseSelect label="إعادة إلى المستودع *" /><Field label="سبب التصحيح *"><input name="reasonText" required minLength={5} maxLength={300} /></Field></>,
      f => post(`${base}/correct`, { warehouseId: s(f, 'warehouseId'), reason: s(f, 'reasonText') }), 'سُجّل التصحيح كحركة جديدة.'],
  }
  const cur = forms[action]
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    act.run(() => cur[1](f), cur[2])
  }
  return (
    <Card title="إجراء على القطعة" icon={Zap} className="noprint pv-actions" sub="الإجراءات المتاحة لحالتها الحالية فقط؛ كل إجراء يُسجَّل حركة في السجل.">
      <div className="cus-acts" role="group" aria-label="الإجراء">{opts.map(([k, l]) => <button type="button" key={k} className={k === action ? 'on' : ''} aria-pressed={k === action} onClick={() => setAction(k)}>{l}</button>)}</div>
      <form className="adm-form" onSubmit={submit} key={action + p.status}>
        {act.banner}
        {cur && <><div className="adm-grid">{cur[0]}</div><div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy}>تنفيذ</Button></div></>}
      </form>
    </Card>
  )
}

function EditPart({ p }: { p: Part }) {
  const act = useAction()
  const [open, setOpen] = useState(false)
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const g = (k: string) => str(f.get(k))
    const body = { catalogId: p.catalogId, serial: g('serial'), brand: g('brand'), model: g('model'), supplier: g('supplier'), invoiceNo: g('invoiceNo'), purchaseDate: g('purchaseDate'), cost: num(f.get('cost')) ?? p.cost,
      warrantyStart: g('warrantyStart'), warrantyEnd: g('warrantyEnd'), warrantyTerms: g('warrantyTerms'), batchNo: g('batchNo'), specs: g('specs'), expiryDate: g('expiryDate'), nextInspection: g('nextInspection'),
      condition: g('condition'), notes: g('notes'), meterId: p.meterId, bin: g('bin'), reason: g('reason') }
    act.run(() => api(`/api/custody/parts/${p.id}`, { method: 'PUT', body: JSON.stringify(body) }), 'حُفظ التعديل (القيم السابقة في سجل التعديلات).')
  }
  return (
    <>
      <Button variant="ghost" size="sm" icon={Pencil} onClick={() => setOpen(true)}>تعديل البيانات</Button>
      <Drawer open={open} onClose={() => setOpen(false)} width={640} title="تعديل بيانات القطعة">
        <form className="adm-form" onSubmit={save}>
          <Alert tone="info">يُحفظ سبب التعديل والقيم السابقة في سجل التعديلات.</Alert>
          {act.banner}
          <div className="adm-grid two">
            <Field label="الرقم التسلسلي"><input name="serial" defaultValue={p.serial} dir="ltr" maxLength={60} /></Field><Field label="الماركة"><input name="brand" defaultValue={p.brand} maxLength={60} /></Field>
            <Field label="الموديل"><input name="model" defaultValue={p.model} maxLength={60} /></Field><Field label="المورد"><input name="supplier" defaultValue={p.supplier} maxLength={100} /></Field>
            <Field label="الفاتورة"><input name="invoiceNo" defaultValue={p.invoiceNo} maxLength={60} /></Field><Field label="تاريخ الشراء"><input name="purchaseDate" type="date" defaultValue={p.purchaseDate} /></Field>
            <Field label="التكلفة"><input name="cost" type="number" min={0} step="0.01" defaultValue={p.cost} /></Field><Field label="بداية الضمان"><input name="warrantyStart" type="date" defaultValue={p.warrantyStart} /></Field>
            <Field label="نهاية الضمان"><input name="warrantyEnd" type="date" defaultValue={p.warrantyEnd} /></Field><Field label="شروط الضمان"><input name="warrantyTerms" defaultValue={p.warrantyTerms} maxLength={300} /></Field>
            <Field label="رقم الدفعة"><input name="batchNo" defaultValue={p.batchNo} maxLength={60} /></Field><Field label="المواصفات"><input name="specs" defaultValue={p.specs} maxLength={300} /></Field>
            <Field label="تاريخ الانتهاء"><input name="expiryDate" type="date" defaultValue={p.expiryDate} /></Field><Field label="الفحص القادم"><input name="nextInspection" type="date" defaultValue={p.nextInspection} /></Field>
            <Field label="الحالة الفنية"><input name="condition" defaultValue={p.condition} maxLength={40} /></Field><Field label="موقع التخزين"><input name="bin" defaultValue={p.bin} maxLength={40} /></Field>
            <Field label="ملاحظات"><input name="notes" defaultValue={p.notes} maxLength={500} /></Field><Field label="سبب التعديل *"><input name="reason" required minLength={3} maxLength={500} /></Field>
          </div>
          <div className="adm-actions"><Button type="submit" variant="primary" loading={act.busy}>حفظ</Button><Button onClick={() => setOpen(false)}>إلغاء</Button></div>
        </form>
      </Drawer>
    </>
  )
}
