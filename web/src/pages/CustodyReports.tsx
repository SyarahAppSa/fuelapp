// The 14 custody reports: pick a report, filter, view, export to Excel, or print (the browser's "Save as PDF").
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Eye, FileSpreadsheet, Printer, Table2 } from 'lucide-react'
import { api, download, ksa } from '../api'
import { holderValue, parseHolder, useCVehicles, useHolders, useMeta, useWarehouses, type Report } from '../custody'
import { Alert, Button, Card, DataTable, Field, Skeleton } from '../ds'
import { Count } from './adminKit'

interface ReportInfo { no: number; key: string; title: string; hint: string }

/** Which filters each report uses. */
const filters: Record<string, string[]> = {
  custody: ['holder', 'category'], installed: ['vehicle', 'category'], history: ['q'], issues: ['period', 'vehicle', 'holder', 'category'], replacements: ['period', 'vehicle', 'category'],
  transfers: ['period', 'vehicle', 'holder', 'category'], inventory: ['warehouse', 'category'], shortages: ['category'], damaged: ['period', 'category'], warranty: ['days', 'category'],
  life: ['vehicle', 'category'], costs: ['period', 'vehicle'], repair: ['period', 'category'], clearance: ['holder', 'period'],
}

export default function CustodyReports() {
  const [sp, setSp] = useSearchParams()
  const list = useQuery({ queryKey: ['custody', 'reports'], queryFn: () => api<ReportInfo[]>('/api/custody/reports') })
  const meta = useMeta()
  const vehicles = useCVehicles()
  const holders = useHolders()
  const wh = useWarehouses()
  const key = sp.get('r') ?? 'custody'
  const params = new URLSearchParams()
  for (const k of ['from', 'to', 'vehicleId', 'category', 'warehouseId', 'q', 'days']) { const v = sp.get(k); if (v) params.set(k, v) }
  const h = parseHolder(sp.get('holder'))
  if (h.holderId) { params.set('holderKind', h.holderKind!); params.set('holderId', h.holderId) }
  const qs = params.toString()
  const needsPart = key === 'history' && !sp.get('q')
  const rep = useQuery({ queryKey: ['custody', 'report', key, qs], queryFn: () => api<Report>(`/api/custody/reports/${key}?${qs}`), enabled: !needsPart, retry: false })
  const info = list.data?.find(r => r.key === key)
  const use = filters[key] ?? []

  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const next = new URLSearchParams({ tab: 'reports', r: key })
    for (const k of ['from', 'to', 'vehicleId', 'category', 'warehouseId', 'q', 'days', 'holder']) { const v = String(f.get(k) ?? '').trim(); if (v) next.set(k, v) }
    setSp(next)
  }
  return (
    <div className="rep">
      <nav className="reppick noprint" aria-label="التقارير">
        {list.isLoading && <Skeleton lines={2} h={44} gap={8} />}
        {list.data?.map(r => <button key={r.key} type="button" className={r.key === key ? 'on' : ''} aria-pressed={r.key === key} onClick={() => setSp({ tab: 'reports', r: r.key })} title={r.hint}><span className="num">{r.no}</span><span className="rp-t">{r.title}</span></button>)}
      </nav>
      <div className="rep-main">
        <Card className="noprint" title={info?.title ?? 'التقرير'} icon={Table2} sub={info?.hint}>
          <form className="adm-form" onSubmit={apply} key={key + qs}>
            <div className="adm-grid">
              {use.includes('period') && <><Field label="من تاريخ"><input type="date" name="from" defaultValue={sp.get('from') ?? ''} /></Field><Field label="إلى تاريخ"><input type="date" name="to" defaultValue={sp.get('to') ?? ''} /></Field></>}
              {use.includes('vehicle') && <Field label="الشاحنة"><select name="vehicleId" defaultValue={sp.get('vehicleId') ?? ''}><option value="">الكل</option>{vehicles.data?.map(v => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></Field>}
              {use.includes('holder') && <Field label="الموظف / السائق"><select name="holder" defaultValue={sp.get('holder') ?? ''}><option value="">الكل</option>{holders.data?.map(x => <option key={x.id} value={holderValue(x)}>{x.name} · {x.role}</option>)}</select></Field>}
              {use.includes('category') && <Field label="الفئة"><select name="category" defaultValue={sp.get('category') ?? ''}><option value="">الكل</option>{meta.data?.categories.map(c => <option key={c}>{c}</option>)}</select></Field>}
              {use.includes('warehouse') && <Field label="المستودع"><select name="warehouseId" defaultValue={sp.get('warehouseId') ?? ''}><option value="">الكل</option>{wh.data?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>}
              {use.includes('q') && <Field label="رقم القطعة أو الرقم التسلسلي *"><input name="q" defaultValue={sp.get('q') ?? ''} required dir="ltr" placeholder="P-000123" /></Field>}
              {use.includes('days') && <Field label="ينتهي خلال (يوم)"><input type="number" name="days" min={1} max={365} defaultValue={sp.get('days') ?? '30'} /></Field>}
            </div>
            <div className="adm-actions">
              <Button type="submit" variant="primary" icon={Eye}>عرض</Button>
              {meta.data?.canExport && rep.data && <Button className="rx" icon={FileSpreadsheet} onClick={() => download(`/api/custody/reports/${key}?${qs}&format=xlsx`, `${rep.data!.title}.xlsx`)}>إكسل</Button>}
              {rep.data && <Button icon={Printer} onClick={() => window.print()}>طباعة / PDF</Button>}
            </div>
          </form>
        </Card>
        {rep.isError && <div className="err" role="alert">{(rep.error as Error).message}</div>}
        {needsPart && <Alert tone="info">أدخل رقم القطعة أو امسح الباركود لعرض سجل حياتها.</Alert>}
        {rep.isLoading && !needsPart && <Skeleton lines={5} h={18} gap={12} />}
        {rep.data && <ReportView r={rep.data} />}
      </div>
    </div>
  )
}

function ReportView({ r }: { r: Report }) {
  return (
    <div className="report">
      <div className="report-head"><img src="/logo_full.png" alt="" /><div><h2>{r.title}</h2><div className="sub">{r.subtitle}</div><div className="sub num">أُعدّ في {ksa(r.generatedAt)}</div></div></div>
      <div className="rep-meta noprint sub">{r.subtitle} · أُعدّ في <span className="num">{ksa(r.generatedAt)}</span></div>
      {r.tables.map(t => (
        <Card key={t.title} flush title={t.title} icon={Table2} actions={<Count n={t.rows.length} unit="سطر" />}>
          <DataTable columns={t.columns.map((c, j) => ({ key: String(j), header: c, num: t.rows.some(row => typeof row[j] === 'number'), sm: j === 0 ? 'lead' as const : undefined,
            render: (row: (string | number | null)[]) => { const v = row[j]; return typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v ?? '' } }))}
            rows={t.rows} rowKey={(_, i) => String(i)} empty="لا بيانات." />
        </Card>))}
    </div>
  )
}
