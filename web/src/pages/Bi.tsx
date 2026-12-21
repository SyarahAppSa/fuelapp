// «لوحة المؤشرات»: the user's favourite screens and «آخر الشاشات», then the management charts his permissions and the company's modules
// open (GET /api/bi decides which widgets come back): revenue and expenses by month (from the ledger when accounting runs, else from the
// invoices and operating costs), receivables aging, trips per day, top customers, stock value by warehouse and payroll cost by month.
// Colours are tokens (ds/insights.css), so light and dark both follow the theme; the grid folds to one column on a phone.
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartNoAxesCombined, Star, History } from 'lucide-react'
import type { Me } from '../api'
import { Card, DayChart, Donut, EmptyState, InsightCard, KpiRow, PageHeader, RankBars, Skeleton, TrendKey, chartTip, compact, type KpiTile, type SliceColor } from '../ds'
import { ScreenChips, sar, useBi, useFavorites, useRecent, type Bi as BiData } from '../modhome'
import '../ds/pages-shell.css'

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
const monthLabel = (k: string) => MONTHS_AR[Number(k.slice(5, 7)) - 1] ?? k
const monthFull = (k: string) => `${monthLabel(k)} ${k.slice(0, 4)}`
const AGING_COLOR: SliceColor[] = ['ok', 'b2', 'b3', 'warn', 'crit']

/** Two series per month (e.g. revenue / expenses): grouped columns, the second a lighter step of the hue plus its own legend chip. */
function MonthBars({ rows, a, b }: { rows: { key: string; a: number; b: number }[]; a: string; b: string }) {
  const any = rows.some(r => r.a || r.b)
  return (
    <div className="bi-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 10, right: 0, bottom: 0, left: 2 }} barCategoryGap="24%">
          <CartesianGrid stroke="var(--ins-grid)" vertical={false} />
          <XAxis dataKey="key" reversed tickFormatter={monthLabel} tick={{ fill: 'var(--ink-3)', fontSize: 11 }} tickLine={false} axisLine={{ stroke: 'var(--ins-line)' }} interval="preserveStartEnd" minTickGap={6} />
          <YAxis hide={!any} orientation="right" tickFormatter={compact} tick={{ fill: 'var(--ink-3)', fontSize: 11 }} tickLine={false} axisLine={false} width={42} tickCount={4} />
          <Tooltip {...chartTip} cursor={{ fill: 'var(--ins-track)' }} labelFormatter={monthFull} formatter={(v: number, n: string) => [`${sar(v)} ر.س`, n === 'a' ? a : b]} />
          <Bar dataKey="a" fill="var(--ins-bar)" radius={[4, 4, 1, 1]} isAnimationActive={false} maxBarSize={22} />
          <Bar dataKey="b" fill="var(--ins-b2nd)" radius={[4, 4, 1, 1]} isAnimationActive={false} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
      {!any && <div className="ins-trend-empty">لا مبالغ في هذه الأشهر.</div>}
    </div>
  )
}

function kpis(w: BiData['widgets']): KpiTile[] {
  const out: KpiTile[] = []
  const re = w.revenueExpenses?.months ?? []
  if (w.revenueExpenses) {
    const ra = re.reduce((s, x) => s + x.a, 0), rb = re.reduce((s, x) => s + x.b, 0)
    out.push({ key: 'rev', label: 'الإيرادات', value: sar(ra), unit: 'ر.س', sub: `في ${re.length} أشهر` })
    out.push({ key: 'net', label: 'الصافي', value: sar(ra - rb), unit: 'ر.س', sub: `المصروفات ${compact(rb)}`, tone: ra - rb < 0 ? 'crit' : '' })
  }
  if (w.aging) out.push({ key: 'aging', label: 'ذمم مدينة غير محصلة', value: sar(w.aging.total), unit: 'ر.س', sub: `${sar(w.aging.buckets.filter(b => b.key === 'd90').reduce((s, b) => s + b.value, 0))} متأخرة أكثر من 90 يومًا` })
  if (w.tripsPerDay) out.push({ key: 'trips', label: 'الرحلات', value: w.tripsPerDay.reduce((s, x) => s + x.value, 0), sub: 'في آخر 30 يومًا' })
  if (w.stockValue) out.push({ key: 'stock', label: 'قيمة المخزون', value: sar(w.stockValue.total), unit: 'ر.س', sub: `${w.stockValue.byWarehouse.length} مستودع` })
  if (w.payrollCost) {
    const p = [...w.payrollCost].reverse().find(x => x.a > 0)
    out.push({ key: 'payroll', label: 'آخر مسير رواتب', value: sar(p?.a), unit: 'ر.س', sub: p ? monthFull(p.key) : 'لا مسير معتمد بعد' })
  }
  return out
}

export default function Bi({ me }: { me?: Me }) {
  const [months, setMonths] = useState(6)
  const q = useBi(months, !!me)
  const favs = useFavorites(me)
  const recent = useRecent(me)
  const w = q.data?.widgets
  const cards = w ? [
    w.revenueExpenses && (
      <InsightCard key="re" className="bi-card" title="الإيرادات والمصروفات شهريًا" meta={w.revenueExpenses.sourceLabel}>
        <TrendKey a="الإيرادات" b="المصروفات" />
        <MonthBars rows={w.revenueExpenses.months} a="الإيرادات" b="المصروفات" />
      </InsightCard>),
    w.aging && (
      <InsightCard key="aging" className="bi-card" title="أعمار الذمم المدينة" meta={<>الإجمالي <b className="num">{sar(w.aging.total)}</b> ر.س</>}>
        <Donut data={w.aging.buckets.map((b, i) => ({ key: b.key, label: b.label, value: Math.round(b.value), color: AGING_COLOR[i] ?? 'muted' }))} unit="ر.س" empty="لا ذمم مستحقة." />
      </InsightCard>),
    w.tripsPerDay && (
      <InsightCard key="trips" className="bi-card" title="الرحلات يوميًا" meta="آخر 30 يومًا">
        <DayChart points={w.tripsPerDay} unit="رحلة" names={['الرحلات']} />
      </InsightCard>),
    w.topCustomers && (
      <InsightCard key="top" className="bi-card" title="أكبر العملاء" meta={`المفوتر في ${months} أشهر`}>
        <RankBars points={w.topCustomers} max={8} unit="ر.س" empty="لا فواتير في هذه الأشهر." />
      </InsightCard>),
    w.stockValue && (
      <InsightCard key="stock" className="bi-card" title="قيمة المخزون حسب المستودع" meta={<>الإجمالي <b className="num">{sar(w.stockValue.total)}</b> ر.س</>}>
        <RankBars points={w.stockValue.byWarehouse} max={8} unit="ر.س" empty="لا أرصدة في المستودعات." />
      </InsightCard>),
    w.payrollCost && (
      <section key="payroll" id="payroll" className="bi-anchor">
        <InsightCard className="bi-card" title="تكلفة الرواتب شهريًا" meta="المسيرات المعتمدة">
          <TrendKey a="إجمالي الرواتب" b="تكلفة صاحب العمل" />
          <MonthBars rows={w.payrollCost} a="إجمالي الرواتب" b="تكلفة صاحب العمل" />
        </InsightCard>
      </section>),
  ].filter(Boolean) : []
  return (
    <div className="ds-stack bi-page ins-vars" data-page="bi">
      <PageHeader title="لوحة المؤشرات" icon={ChartNoAxesCombined} subtitle="مفضلتك وآخر الشاشات، ومؤشرات الإدارة بحسب صلاحياتك ووحدات النظام المفعّلة."
        actions={<label className="bi-tools"><span className="sub">الفترة</span>
          <select value={months} onChange={e => setMonths(Number(e.target.value))} aria-label="عدد الأشهر">
            {[3, 6, 12, 24].map(n => <option key={n} value={n}>آخر {n} أشهر</option>)}
          </select></label>} />
      <Card title="المفضلة" icon={Star} className="bi-favs">
        <ScreenChips screens={favs.screens} me={me} label="الشاشات المفضلة" empty="ضع نجمة ☆ بجانب أي شاشة (في الشريط العلوي أو صفحة الوحدة) لتظهر هنا وفي القائمة الجانبية." />
      </Card>
      <section id="recent" className="bi-anchor">
        <Card title="آخر الشاشات" icon={History}>
          <ScreenChips screens={recent.slice(0, 9)} me={me} label="آخر الشاشات" empty="لم تفتح شاشات بعد على هذا الجهاز." />
        </Card>
      </section>
      {q.isLoading && <Skeleton h={180} />}
      {q.isError && <div className="err">{(q.error as Error).message}</div>}
      {w && cards.length === 0 && <EmptyState icon={ChartNoAxesCombined} title="لا مؤشرات متاحة لصلاحياتك." text="تظهر هنا مؤشرات المالية والتشغيل والمستودعات والرواتب لمن يملك صلاحياتها." />}
      {w && cards.length > 0 && <>
        <KpiRow items={kpis(w)} />
        <div className="bi-grid">{cards}</div>
      </>}
    </div>
  )
}
