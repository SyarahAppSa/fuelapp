// «الصيانة» (fleet workshop): preventive plans by km / hours / date with due alerts, job cards (complaint → diagnosis → parts from the warehouse,
// technician time, external work → close), vehicle maintenance history and the cost report per vehicle (parts, labour, external, downtime).
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CalendarClock, ChartColumn, History, PackageMinus, Plus, Wrench } from 'lucide-react'
import { Alert, Button, Card, PageHeader, CellText, DataTable, DateCell, EmptyState, ExportButton, Field, Skeleton, StatStrip, StatTile, xcols, type Column } from '../ds'
import { DocPage, FormModal, LinesCard, LinesEditor, ListPage, St, blankLine, day, fn, fv, n2, sar, today, useAct, useItems, useJ, type EdLine } from './kit'
import { IssueForm } from './Inventory'

const C = 'الصيانة'
interface Meta { types: string[]; stages: { value: string; label: string }[]; priorities: string[]; technicians: string[]; vehicles: { id: string; plate: string; make?: string | null; model?: string | null; status: string }[]; equipment: { id: string; name: string; code?: string }[]; can: { edit: boolean; cost: boolean; issue: boolean; export: boolean } }
const useMeta = () => useJ<Meta>('/api/maintenance/meta')
const useInvMeta = () => useJ<Parameters<typeof IssueForm>[0]['meta']>('/api/inventory/meta')

interface Plan { id: string; name: string; vehicleId?: string | null; plate?: string | null; equipmentId?: string | null; equipment?: string | null; everyKm?: number | null; everyHours?: number | null; everyDays?: number | null; alertKm?: number | null; alertHours?: number | null; alertDays?: number | null; lastDate?: string | null; lastKm?: number | null; lastHours?: number | null; tasks?: string | null; isActive: boolean; parts: { catalogId: string; qty: number; code?: string; name?: string }[]; currentKm?: number | null; due: string; dueLabel: string; nextKm?: number | null; nextDate?: string | null; kmLeft?: number | null; daysLeft?: number | null; openWorkOrder?: { id: string; no: string } | null }
export function PlansPage() {
  const meta = useMeta()
  const { run } = useAct()
  const nav = useNavigate()
  const [edit, setEdit] = useState<Plan | 'new' | null>(null)
  const [done, setDone] = useState<Plan | null>(null)
  const cols: Column<Plan>[] = [
    { key: 'n', header: 'الخطة', sm: 'lead', render: p => <CellText strong main={p.name} sub={p.plate ?? p.equipment ?? undefined} />, x: [{ path: 'name', label: 'الخطة' }, { path: 'plate', label: 'المركبة' }, { path: 'equipment', label: 'المعدة' }] },
    { key: 'e', header: 'التكرار', render: p => [p.everyKm && `كل ${n2(p.everyKm)} كم`, p.everyHours && `كل ${n2(p.everyHours)} ساعة`, p.everyDays && `كل ${p.everyDays} يوم`].filter(Boolean).join(' أو '), x: [{ path: 'everyKm', label: 'كل كم', type: 'number' }, { path: 'everyHours', label: 'كل ساعة', type: 'number' }, { path: 'everyDays', label: 'كل يوم', type: 'int' }] },
    { key: 'l', header: 'آخر تنفيذ', render: p => <CellText main={day(p.lastDate)} sub={p.lastKm != null ? `${n2(p.lastKm)} كم` : undefined} />, x: [{ path: 'lastDate', type: 'date' }, { path: 'lastKm', label: 'عداد آخر تنفيذ', type: 'number' }] },
    { key: 'x', header: 'الاستحقاق التالي', render: p => <CellText main={[p.nextKm != null && `${n2(p.nextKm)} كم`, p.nextDate && day(p.nextDate)].filter(Boolean).join(' · ') || '—'} sub={p.currentKm != null ? `العداد الآن ${n2(p.currentKm)}` : undefined} />, x: [{ path: 'nextKm', label: 'الاستحقاق كم', type: 'number' }, { path: 'nextDate', label: 'الاستحقاق تاريخ', type: 'date' }] },
    { key: 's', header: 'الحالة', render: p => <><St s={p.due} label={p.dueLabel} />{p.openWorkOrder && <Link to={`/maintenance/work-orders/${p.openWorkOrder.id}`}> {p.openWorkOrder.no}</Link>}</>, x: { path: 'dueLabel', label: 'الحالة' } },
    { key: 'a', header: '', x: false, render: p => meta.data?.can.edit && <span className="sg-actions">
      <Button size="sm" onClick={e => { e.stopPropagation(); setEdit(p) }}>تعديل</Button>
      {!p.openWorkOrder && p.vehicleId && <Button size="sm" variant="primary" onClick={async e => { e.stopPropagation(); const w = await run<{ id: string }>('wo', '/api/maintenance/work-orders', { vehicleId: p.vehicleId, type: 'صيانة دورية', complaint: `${p.name}${p.tasks ? ` — ${p.tasks}` : ''}`, planId: p.id, km: p.currentKm, outOfService: true }, 'فُتح أمر الصيانة.'); if (w) nav(`/maintenance/work-orders/${w.id}`) }} data-act="open-wo">فتح أمر</Button>}
      <Button size="sm" variant="quiet" onClick={e => { e.stopPropagation(); setDone(p) }}>تسجيل تنفيذ</Button></span> },
  ]
  return <>
    <ListPage<Plan> id="mnt-plans" title="خطط الصيانة الوقائية" icon={CalendarClock} crumbs={C} subtitle="حسب الكيلومترات أو ساعات التشغيل أو المدة، مع تنبيه قبل الاستحقاق وقطع مقترحة من المستودع."
      path="/api/maintenance/plans" columns={cols} statusPath="due" tabs={[{ key: 'Due', label: 'مستحقة' }, { key: 'Soon', label: 'قريبة' }, { key: 'Ok', label: 'في موعدها' }]} flag={p => p.due === 'Due'}
      search={p => `${p.name} ${p.plate ?? ''} ${p.equipment ?? ''}`} qPaths={['name', 'plate']}
      actions={meta.data?.can.edit && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')} data-act="new-plan">خطة جديدة</Button>} />
    {edit && meta.data && <PlanForm meta={meta.data} plan={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    {done && <FormModal id="plan-done" title={`تسجيل تنفيذ «${done.name}»`} onClose={() => setDone(null)} onSubmit={async f => !!(await run('done', `/api/maintenance/plans/${done.id}/done`, { date: fv(f, 'date'), km: fn(f, 'km'), hours: fn(f, 'hours'), note: fv(f, 'note') }, 'سُجّل التنفيذ وأُعيد حساب الاستحقاق.'))}>
      <div className="pu-grid"><Field label="التاريخ"><input name="date" type="date" defaultValue={today()} /></Field><Field label="العداد (كم)"><input name="km" type="number" min={0} step="any" defaultValue={done.currentKm ?? ''} /></Field>
        <Field label="ساعات التشغيل"><input name="hours" type="number" min={0} step="any" /></Field><Field label="ملاحظة"><input name="note" maxLength={300} /></Field></div>
    </FormModal>}
  </>
}
function PlanForm({ meta, plan, onClose }: { meta: Meta; plan: Plan | null; onClose: () => void }) {
  const items = useItems()
  const { run } = useAct()
  const [parts, setParts] = useState<EdLine[]>(plan?.parts.map(p => ({ catalogId: p.catalogId, qty: String(p.qty) })) ?? [])
  return <FormModal id="plan-form" title={plan ? `تعديل «${plan.name}»` : 'خطة صيانة'} width={760} onClose={onClose} onSubmit={async f => !!(await run('plan', plan ? `/api/maintenance/plans/${plan.id}` : '/api/maintenance/plans', {
    name: fv(f, 'name'), vehicleId: fv(f, 'vehicleId'), equipmentId: fv(f, 'equipmentId'), everyKm: fn(f, 'everyKm'), everyHours: fn(f, 'everyHours'), everyDays: fn(f, 'everyDays'), alertKm: fn(f, 'alertKm'), alertHours: fn(f, 'alertHours'),
    alertDays: fn(f, 'alertDays'), lastDate: fv(f, 'lastDate'), lastKm: fn(f, 'lastKm'), lastHours: fn(f, 'lastHours'), tasks: fv(f, 'tasks'), isActive: f.get('isActive') === 'on', parts: parts.filter(p => p.catalogId).map(p => ({ catalogId: p.catalogId, qty: Number(p.qty) })),
  }, 'حُفظت الخطة.', plan ? 'PUT' : 'POST'))}>
    <div className="pu-grid">
      <Field label="الاسم" required><input name="name" required minLength={2} maxLength={100} defaultValue={plan?.name} /></Field>
      <Field label="المركبة"><select name="vehicleId" defaultValue={plan?.vehicleId ?? ''}><option value="">—</option>{meta.vehicles.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>
      <Field label="أو المعدة"><select name="equipmentId" defaultValue={plan?.equipmentId ?? ''}><option value="">—</option>{meta.equipment.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
      <Field label="كل (كم)"><input name="everyKm" type="number" min={1} step="any" defaultValue={plan?.everyKm ?? ''} /></Field>
      <Field label="كل (ساعة تشغيل)"><input name="everyHours" type="number" min={1} step="any" defaultValue={plan?.everyHours ?? ''} /></Field>
      <Field label="كل (يوم)"><input name="everyDays" type="number" min={1} max={3650} defaultValue={plan?.everyDays ?? ''} /></Field>
      <Field label="تنبيه قبل (كم)"><input name="alertKm" type="number" min={0} step="any" defaultValue={plan?.alertKm ?? 500} /></Field>
      <Field label="تنبيه قبل (ساعة)"><input name="alertHours" type="number" min={0} step="any" defaultValue={plan?.alertHours ?? ''} /></Field>
      <Field label="تنبيه قبل (يوم)"><input name="alertDays" type="number" min={0} max={365} defaultValue={plan?.alertDays ?? 7} /></Field>
      <Field label="آخر تنفيذ"><input name="lastDate" type="date" defaultValue={plan?.lastDate ?? ''} /></Field>
      <Field label="عداد آخر تنفيذ"><input name="lastKm" type="number" min={0} step="any" defaultValue={plan?.lastKm ?? ''} /></Field>
      <Field label="ساعات آخر تنفيذ"><input name="lastHours" type="number" min={0} step="any" defaultValue={plan?.lastHours ?? ''} /></Field>
      <div className="wide"><Field label="الأعمال"><textarea name="tasks" rows={2} maxLength={1000} defaultValue={plan?.tasks ?? ''} /></Field></div>
    </div>
    <Card title="القطع المقترحة" actions={parts.length === 0 && <Button size="sm" variant="quiet" icon={Plus} onClick={() => setParts([blankLine()])}>قطعة</Button>}>
      {parts.length ? <LinesEditor lines={parts} setLines={setParts} items={(items.data?.rows ?? []).filter(i => i.type !== 'Service')} /> : <span className="pu-note">لا قطع مقترحة.</span>}
    </Card>
    <Field label="نشطة" inline><input type="checkbox" name="isActive" defaultChecked={plan?.isActive ?? true} /></Field>
  </FormModal>
}

interface Job { id: string; no: string; vehicleId?: string | null; plate?: string | null; type: string; complaint?: string | null; diagnosis?: string | null; technician?: string | null; priority?: string | null; stage: string; stageLabel: string; planId?: string | null; plan?: string | null; km?: number | null; workshop?: string | null; outOfService: boolean; closed: boolean; openedAt: string; openedBy?: string | null; closedAt?: string | null; closeNote?: string | null; hours: number; downtimeHours: number; partsCost: number; labourCost: number; externalCost: number; total: number }
const jobCols: Column<Job>[] = [
  { key: 'no', header: 'أمر الصيانة', sm: 'lead', render: j => <CellText strong main={<Link to={`/maintenance/work-orders/${j.id}`}>{j.no}</Link>} sub={`${j.plate ?? ''} · ${j.type}`} />, x: [{ path: 'no', label: 'الرقم' }, { path: 'plate', label: 'المركبة' }, { path: 'type', label: 'النوع' }] },
  { key: 'at', header: 'الفتح', render: j => <DateCell iso={j.openedAt} />, x: [{ path: 'openedAt', type: 'datetime' }, { path: 'closedAt', label: 'الإغلاق', type: 'datetime' }] },
  { key: 'c', header: 'الشكوى', sm: 'full', render: j => <CellText main={j.complaint ?? '—'} sub={j.technician ?? undefined} />, x: [{ path: 'complaint', label: 'الشكوى' }, { path: 'diagnosis', label: 'التشخيص' }, { path: 'technician', label: 'الفني' }] },
  { key: 'd', header: 'التوقف', num: true, render: j => `${n2(j.downtimeHours)} س`, x: { path: 'downtimeHours', label: 'ساعات التوقف', type: 'number', sum: true } },
  { key: 't', header: 'التكلفة', num: true, render: j => <CellText mainNum main={sar(j.total)} sub={`قطع ${sar(j.partsCost)}`} />, x: [{ path: 'partsCost', label: 'القطع', type: 'money', sum: true }, { path: 'labourCost', label: 'العمالة', type: 'money', sum: true }, { path: 'externalCost', label: 'خارجي', type: 'money', sum: true }, { path: 'total', label: 'الإجمالي', type: 'money', sum: true }] },
  { key: 's', header: 'المرحلة', render: j => <><St s={j.stage} label={j.stageLabel} />{j.outOfService && !j.closed && <St s="Due" label="خارج الخدمة" />}</>, x: [{ path: 'stageLabel', label: 'المرحلة' }, { path: 'outOfService', label: 'خارج الخدمة', type: 'bool' }] },
]
export function WorkOrdersPage() {
  const meta = useMeta()
  const [open, setOpen] = useState(false)
  const { run } = useAct()
  const nav = useNavigate()
  return <>
    <ListPage<Job> id="mnt-jobs" title="أوامر الصيانة" icon={Wrench} crumbs={C} subtitle="بطاقة العمل: الشكوى، التشخيص، القطع من المستودع، ساعات الفني، الأعمال الخارجية، والتوقف."
      path="/api/maintenance/work-orders" columns={jobCols} link={j => `/maintenance/work-orders/${j.id}`} statusPath="stage" tabs={(meta.data?.stages ?? []).map(s => ({ key: s.value, label: s.label }))}
      flag={j => j.outOfService && !j.closed} search={j => `${j.no} ${j.plate ?? ''} ${j.complaint ?? ''} ${j.technician ?? ''}`} qPaths={['no', 'plate', 'complaint', 'technician']}
      actions={meta.data?.can.edit && <Button variant="primary" icon={Plus} onClick={() => setOpen(true)} data-act="new-wo">أمر صيانة</Button>} />
    {open && meta.data && <FormModal id="wo-form" title="أمر صيانة" width={720} onClose={() => setOpen(false)} submit="فتح الأمر" onSubmit={async f => {
      const w = await run<{ id: string }>('wo', '/api/maintenance/work-orders', { vehicleId: fv(f, 'vehicleId'), type: fv(f, 'type'), complaint: fv(f, 'complaint'), priority: fv(f, 'priority'), planId: null, km: fn(f, 'km'), technician: fv(f, 'technician'), workshop: fv(f, 'workshop'), outOfService: f.get('oos') === 'on' }, 'فُتح أمر الصيانة.')
      if (w) nav(`/maintenance/work-orders/${w.id}`)
      return !!w
    }}>
      <div className="pu-grid">
        <Field label="المركبة" required><select name="vehicleId" required>{meta.data.vehicles.map(v => <option key={v.id} value={v.id}>{v.plate}{v.make ? ` — ${v.make} ${v.model ?? ''}` : ''}</option>)}</select></Field>
        <Field label="النوع" required><select name="type" required>{meta.data.types.map(t => <option key={t}>{t}</option>)}</select></Field>
        <Field label="الأولوية"><select name="priority">{meta.data.priorities.map(p => <option key={p}>{p}</option>)}</select></Field>
        <Field label="العداد (كم)"><input name="km" type="number" min={0} step="any" /></Field>
        <Field label="الفني"><input name="technician" list="techs" maxLength={100} /><datalist id="techs">{meta.data.technicians.map(t => <option key={t} value={t} />)}</datalist></Field>
        <Field label="الورشة"><input name="workshop" maxLength={100} /></Field>
        <div className="wide"><Field label="الشكوى / المطلوب" required><textarea name="complaint" required minLength={3} maxLength={1000} rows={3} /></Field></div>
      </div>
      <Field label="المركبة خارج الخدمة (تُمنع من الإسناد ويُحسب التوقف)" inline><input type="checkbox" name="oos" defaultChecked /></Field>
    </FormModal>}
  </>
}
export function WorkOrderView() {
  const { id = '' } = useParams()
  const d = useJ<{ job: Job; labour: { technician: string; hours: number; date?: string | null; note?: string | null; rate: number; amount: number }[]; external: { vendor: string; description: string; invoiceNo?: string | null; cost: number }[]; parts: { id: string; at: string; label: string; name: string; code?: string; qty: number; doc?: string | null; sourceType?: string | null; sourceId?: string | null; cost?: number | null }[]; issues: { id: string; no: string; at: string; warehouse: string; value: number }[]; canEdit: boolean; canIssue: boolean }>(`/api/maintenance/work-orders/${id}`)
  const meta = useMeta()
  const inv = useInvMeta()
  const { run, busy } = useAct()
  const [m, setM] = useState<'' | 'labour' | 'external' | 'issue' | 'close' | 'edit'>('')
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const j = d.data.job
  const ed = d.data.canEdit && !j.closed
  return <DocPage id="mnt-job" title="أمر صيانة" no={j.no} status={j.stage} statusLabel={j.stageLabel} path={`/api/maintenance/work-orders/${id}`} data={d.data} date={j.openedAt} icon={Wrench}
    crumbs={[{ label: C }, { label: 'أوامر الصيانة', to: '/maintenance/work-orders' }]}
    fields={[{ path: 'job.no', label: 'الرقم' }, { path: 'job.plate', label: 'المركبة' }, { path: 'job.type', label: 'النوع' }, { path: 'job.complaint', label: 'الشكوى' }, { path: 'job.diagnosis', label: 'التشخيص' }, { path: 'job.technician', label: 'الفني' }, { path: 'job.km', label: 'العداد', type: 'number' }, { path: 'job.stageLabel', label: 'المرحلة' }, { path: 'job.partsCost', label: 'القطع', type: 'money' }, { path: 'job.labourCost', label: 'العمالة', type: 'money' }, { path: 'job.externalCost', label: 'خارجي', type: 'money' }, { path: 'job.total', label: 'الإجمالي', type: 'money' }]}
    sheets={[{ name: 'القطع', rows: 'parts', columns: [{ path: 'at', label: 'التاريخ', type: 'datetime' }, { path: 'code', label: 'الرمز' }, { path: 'name', label: 'القطعة' }, { path: 'qty', label: 'الكمية', type: 'number' }, { path: 'doc', label: 'المستند' }, { path: 'cost', label: 'التكلفة', type: 'money', sum: true }] },
      { name: 'العمالة', rows: 'labour', columns: [{ path: 'date', label: 'التاريخ', type: 'date' }, { path: 'technician', label: 'الفني' }, { path: 'hours', label: 'الساعات', type: 'number', sum: true }, { path: 'rate', label: 'الأجر', type: 'number' }, { path: 'amount', label: 'المبلغ', type: 'money', sum: true }] },
      { name: 'خارجي', rows: 'external', columns: [{ path: 'vendor', label: 'الجهة' }, { path: 'description', label: 'العمل' }, { path: 'invoiceNo', label: 'الفاتورة' }, { path: 'cost', label: 'التكلفة', type: 'money', sum: true }] }]}
    actions={ed && <>
      {d.data.canIssue && <Button variant="primary" icon={PackageMinus} onClick={() => setM('issue')} data-act="issue-parts">صرف قطع</Button>}
      <Button onClick={() => setM('labour')} data-act="labour">ساعات فني</Button><Button onClick={() => setM('external')} data-act="external">عمل خارجي</Button>
      <Button onClick={() => setM('edit')} data-act="edit">التشخيص والمرحلة</Button><Button variant="quiet" onClick={() => setM('close')} data-act="close">إغلاق</Button></>}
    facts={[{ k: 'المركبة', v: j.vehicleId ? <Link to={`/maintenance/vehicles/${j.vehicleId}`}>{j.plate}</Link> : j.plate }, { k: 'النوع', v: `${j.type}${j.priority ? ` · ${j.priority}` : ''}` }, j.plan && { k: 'الخطة', v: j.plan },
      { k: 'العداد', v: n2(j.km) }, { k: 'الفني', v: j.technician ?? '—' }, j.workshop && { k: 'الورشة', v: j.workshop }, { k: 'فُتح', v: `${day(j.openedAt)}${j.openedBy ? ` · ${j.openedBy}` : ''}` },
      j.closedAt && { k: 'أُغلق', v: `${day(j.closedAt)}${j.closeNote ? ` · ${j.closeNote}` : ''}` }, { k: 'خارج الخدمة', v: j.outOfService ? `نعم · ${n2(j.downtimeHours)} ساعة توقف` : 'لا' },
      { k: 'القطع', v: sar(j.partsCost) }, { k: 'العمالة', v: `${sar(j.labourCost)} (${n2(j.hours)} ساعة)` }, { k: 'خارجي', v: sar(j.externalCost) }, { k: 'الإجمالي', v: <b className="num">{sar(j.total)}</b> }]}>
    <Card title="الشكوى والتشخيص"><p>{j.complaint}</p>{j.diagnosis ? <p><b>التشخيص: </b>{j.diagnosis}</p> : <p className="pu-note">لم يُسجّل تشخيص.</p>}</Card>
    <LinesCard title="القطع المصروفة من المستودع" rows={d.data.parts} columns={[{ key: 'at', header: 'التاريخ', render: p => <DateCell iso={p.at} /> }, { key: 'n', header: 'القطعة', sm: 'lead', render: p => <CellText main={p.name} sub={p.code} /> },
      { key: 'q', header: 'الكمية', num: true, render: p => n2(p.qty) }, { key: 'doc', header: 'المستند', render: p => p.sourceType === 'issue' && p.sourceId ? <Link to={`/inventory/issues/${p.sourceId}`}>{p.doc}</Link> : p.doc ?? p.label }, { key: 'c', header: 'التكلفة', num: true, render: p => sar(p.cost) }]} empty="لم تُصرف قطع." />
    <LinesCard title="ساعات الفنيين" rows={d.data.labour} columns={[{ key: 'd', header: 'التاريخ', render: l => day(l.date) }, { key: 't', header: 'الفني', sm: 'lead', render: l => <CellText main={l.technician} sub={l.note ?? undefined} /> }, { key: 'h', header: 'الساعات', num: true, render: l => n2(l.hours) }, { key: 'r', header: 'الأجر', num: true, render: l => sar(l.rate) }, { key: 'a', header: 'المبلغ', num: true, render: l => sar(l.amount) }]} empty="لا ساعات مسجلة." />
    <LinesCard title="الأعمال الخارجية" rows={d.data.external} columns={[{ key: 'v', header: 'الجهة', sm: 'lead', render: x => <CellText main={x.vendor} sub={x.invoiceNo ?? undefined} /> }, { key: 'd', header: 'العمل', render: x => x.description }, { key: 'c', header: 'التكلفة', num: true, render: x => sar(x.cost) }]} empty="لا أعمال خارجية." />
    {m === 'issue' && inv.data && <IssueForm meta={inv.data} workOrderId={j.id} onClose={() => setM('')} done={() => d.refetch()} />}
    {m === 'labour' && <FormModal id="labour-form" title="ساعات فني" onClose={() => setM('')} onSubmit={async f => !!(await run('lab', `/api/maintenance/work-orders/${id}/labour`, { technician: fv(f, 'technician'), hours: fn(f, 'hours'), rate: fn(f, 'rate') ?? 0, date: fv(f, 'date'), note: fv(f, 'note') }, 'سُجّلت الساعات.'))}>
      <div className="pu-grid"><Field label="الفني" required><input name="technician" list="techs2" required minLength={2} maxLength={100} defaultValue={j.technician ?? ''} /><datalist id="techs2">{meta.data?.technicians.map(t => <option key={t} value={t} />)}</datalist></Field>
        <Field label="الساعات" required><input name="hours" type="number" min={0.1} max={200} step="any" required /></Field><Field label="أجر الساعة"><input name="rate" type="number" min={0} step="any" defaultValue={85} /></Field>
        <Field label="التاريخ"><input name="date" type="date" defaultValue={today()} /></Field><div className="wide"><Field label="العمل المنجز"><input name="note" maxLength={300} /></Field></div></div>
    </FormModal>}
    {m === 'external' && <FormModal id="external-form" title="عمل خارجي" onClose={() => setM('')} onSubmit={async f => !!(await run('ext', `/api/maintenance/work-orders/${id}/external`, { vendor: fv(f, 'vendor'), description: fv(f, 'description'), cost: fn(f, 'cost') ?? 0, invoiceNo: fv(f, 'invoiceNo') }, 'سُجّل العمل الخارجي.'))}>
      <div className="pu-grid"><Field label="الجهة" required><input name="vendor" required minLength={2} maxLength={150} /></Field><Field label="رقم الفاتورة"><input name="invoiceNo" maxLength={60} /></Field>
        <Field label="التكلفة" required><input name="cost" type="number" min={0} step="any" required /></Field><div className="wide"><Field label="العمل" required><input name="description" required minLength={2} maxLength={300} /></Field></div></div>
    </FormModal>}
    {m === 'edit' && meta.data && <FormModal id="job-edit" title="التشخيص والمرحلة" onClose={() => setM('')} onSubmit={async f => !!(await run('upd', `/api/maintenance/work-orders/${id}`, { complaint: fv(f, 'complaint'), diagnosis: fv(f, 'diagnosis'), technician: fv(f, 'technician'), priority: fv(f, 'priority'), stage: fv(f, 'stage'), km: fn(f, 'km'), workshop: fv(f, 'workshop') }, 'حُفظ أمر الصيانة.', 'PUT'))}>
      <div className="pu-grid"><Field label="المرحلة"><select name="stage" defaultValue={j.stage}>{meta.data.stages.filter(s => s.value !== 'Done').map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="الأولوية"><select name="priority" defaultValue={j.priority ?? ''}>{meta.data.priorities.map(p => <option key={p}>{p}</option>)}</select></Field>
        <Field label="الفني"><input name="technician" maxLength={100} defaultValue={j.technician ?? ''} /></Field><Field label="العداد"><input name="km" type="number" min={0} step="any" defaultValue={j.km ?? ''} /></Field>
        <Field label="الورشة"><input name="workshop" maxLength={100} defaultValue={j.workshop ?? ''} /></Field>
        <div className="wide"><Field label="الشكوى"><textarea name="complaint" rows={2} maxLength={1000} defaultValue={j.complaint ?? ''} /></Field></div>
        <div className="wide"><Field label="التشخيص"><textarea name="diagnosis" rows={3} maxLength={2000} defaultValue={j.diagnosis ?? ''} /></Field></div></div>
    </FormModal>}
    {m === 'close' && <FormModal id="job-close" title={`إغلاق ${j.no}`} submit="إغلاق الأمر" onClose={() => setM('')} onSubmit={async f => !!(await run('close', `/api/maintenance/work-orders/${id}/close`, { note: fv(f, 'note'), km: fn(f, 'km') }, 'أُغلق أمر الصيانة وعادت المركبة للخدمة.'))}>
      <div className="pu-grid"><Field label="العداد عند التسليم"><input name="km" type="number" min={0} step="any" defaultValue={j.km ?? ''} /></Field><Field label="ملاحظة الإغلاق"><input name="note" maxLength={500} /></Field></div>
      {j.planId && <p className="pu-note">يُسجّل تنفيذ خطة «{j.plan}» ويُعاد حساب موعدها التالي.</p>}
    </FormModal>}
    {busy && null}
  </DocPage>
}
export function VehicleHistory() {
  const { id = '' } = useParams()
  const d = useJ<{ vehicle: { id: string; plate: string; make?: string | null; model?: string | null; year?: number | null; km?: number | null }; jobs: Job[]; plans: Plan[] }>(`/api/maintenance/vehicles/${id}/history`)
  if (!d.data) return d.error ? <Alert tone="crit">{(d.error as Error).message}</Alert> : <Skeleton lines={6} />
  const v = d.data.vehicle
  const t = d.data.jobs.reduce((a, j) => ({ total: a.total + j.total, parts: a.parts + j.partsCost, down: a.down + j.downtimeHours }), { total: 0, parts: 0, down: 0 })
  return <div className="ds-stack" data-page="mnt-vehicle">
    <PageHeader title={`سجل صيانة ${v.plate}`} icon={History} crumbs={[{ label: 'الصيانة' }, { label: 'تكاليف الصيانة', to: '/maintenance/costs' }]} />
    <Card title="الملخص" sub={[v.make, v.model, v.year].filter(Boolean).join(' ') + (v.km != null ? ` · العداد ${n2(v.km)} كم` : '')} actions={<ExportButton title={`سجل صيانة ${v.plate}`} path={`/api/maintenance/vehicles/${id}/history`} rows="jobs" columns={xcols(jobCols)} />} icon={History}>
      <StatStrip label="ملخص"><StatTile label="أوامر الصيانة" value={d.data.jobs.length} /><StatTile label="إجمالي التكلفة" value={sar(t.total)} /><StatTile label="القطع" value={sar(t.parts)} /><StatTile label="ساعات التوقف" value={n2(t.down)} /></StatStrip>
    </Card>
    <Card flush title="أوامر الصيانة"><DataTable className="ds-table stack" columns={jobCols} rows={d.data.jobs} rowKey={j => j.id} empty={<EmptyState title="لا أوامر صيانة." />} /></Card>
    <Card flush title="الخطط الوقائية"><DataTable className="ds-table stack" rows={d.data.plans} rowKey={p => p.id} columns={[{ key: 'n', header: 'الخطة', render: p => p.name }, { key: 's', header: 'الحالة', render: p => <St s={p.due} label={p.dueLabel} /> }]} empty={<EmptyState title="لا خطط." />} /></Card>
  </div>
}
export function MaintenanceCosts() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const path = `/api/maintenance/reports/costs${from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''}`
  const d = useJ<{ rows: { vehicleId: string; plate: string; jobs: number; open: number; preventive: number; parts: number; labour: number; external: number; total: number; hours: number; downtimeHours: number }[]; total: number }>(path)
  const nav = useNavigate()
  const cols: Column<NonNullable<typeof d.data>['rows'][number]>[] = [
    { key: 'p', header: 'المركبة', sm: 'lead', render: r => <Link to={`/maintenance/vehicles/${r.vehicleId}`}>{r.plate}</Link>, x: { path: 'plate', label: 'المركبة' } },
    { key: 'j', header: 'الأوامر', num: true, render: r => <CellText mainNum main={n2(r.jobs)} sub={`${r.preventive} وقائي · ${r.open} مفتوح`} />, x: [{ path: 'jobs', type: 'int', sum: true }, { path: 'preventive', label: 'وقائي', type: 'int' }, { path: 'open', label: 'مفتوح', type: 'int' }] },
    { key: 'pa', header: 'القطع', num: true, render: r => sar(r.parts), x: { path: 'parts', type: 'money', sum: true } },
    { key: 'l', header: 'العمالة', num: true, render: r => sar(r.labour), x: { path: 'labour', type: 'money', sum: true } },
    { key: 'e', header: 'خارجي', num: true, render: r => sar(r.external), x: { path: 'external', type: 'money', sum: true } },
    { key: 't', header: 'الإجمالي', num: true, render: r => <b className="num">{sar(r.total)}</b>, x: { path: 'total', type: 'money', sum: true } },
    { key: 'd', header: 'التوقف (ساعة)', num: true, render: r => n2(r.downtimeHours), x: { path: 'downtimeHours', type: 'number', sum: true } },
  ]
  return <div className="ds-stack" data-page="mnt-costs">
    <PageHeader title="تكاليف الصيانة" icon={ChartColumn} crumbs={[{ label: 'الصيانة' }]} subtitle="قطع وعمالة وأعمال خارجية وساعات توقف كل مركبة من أوامر الصيانة." />
    <Card flush title="تكاليف الصيانة حسب المركبة" icon={ChartColumn} sub={`الإجمالي ${sar(d.data?.total)} ر.س`} actions={<>
      <Field label="من"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field><Field label="إلى"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
      <ExportButton title="تكاليف الصيانة" path={path} rows="rows" columns={xcols(cols)} /></>}>
      <DataTable className="ds-table stack" columns={cols} rows={d.data?.rows} loading={d.isLoading} rowKey={r => r.vehicleId} onRowClick={r => nav(`/maintenance/vehicles/${r.vehicleId}`)} empty={<EmptyState title="لا تكاليف في الفترة." />} />
    </Card>
  </div>
}
