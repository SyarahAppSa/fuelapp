// «إعدادات الشركة»: time zone, currency, locale, volume unit and VAT rate used by the operations-cycle screens (مطابقة الشحنة، الفواتير، الخزانات).
// Every office account reads them; only administrators (Users: Edit) change them. The server validates and audits each change.
import { type FormEvent } from 'react'
import { Banknote, Building2, Clock, Eye, Lock, Ruler, Save } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../ui'
import { formatters, useCompanySettings } from '../company'
import { Alert, Badge, Button, Field, FormSection, SaveBar, Skeleton } from '../ds'

const zones = ['Asia/Riyadh', 'Asia/Dubai', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Bahrain', 'Asia/Muscat', 'Africa/Cairo', 'Europe/London', 'UTC']
const zoneNames: Record<string, string> = { 'Asia/Riyadh': 'الرياض (UTC+3)', 'Asia/Dubai': 'دبي (UTC+4)', 'Asia/Qatar': 'الدوحة (UTC+3)', 'Asia/Kuwait': 'الكويت (UTC+3)', 'Asia/Bahrain': 'البحرين (UTC+3)', 'Asia/Muscat': 'مسقط (UTC+4)', 'Africa/Cairo': 'القاهرة', 'Europe/London': 'لندن', UTC: 'UTC' }
const unitNames: Record<string, string> = { L: 'لتر (L)', gal: 'جالون (gal)', m3: 'متر مكعب (m3)' }

export default function CompanySettingsForm() {
  const q = useCompanySettings()
  const act = useAction()
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const v = q.data
  if (!v) return <div className="ds-card" style={{ padding: 20 }}><Skeleton lines={4} h={18} gap={14} /></div>
  const s = v.settings
  const f = formatters(s)
  const ro = !v.canEdit
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const body = {
      timeZone: String(fd.get('timeZone')), currency: String(fd.get('currency')).toUpperCase(), locale: String(fd.get('locale')),
      volumeUnit: String(fd.get('volumeUnit')), vatRate: Number(fd.get('vatPct')) / 100,
    }
    act.run(() => api('/api/settings/company', { method: 'PUT', body: JSON.stringify(body) }), 'حُفظت إعدادات الشركة.')
  }
  return (
    <form className="ds-card adm-formcard co-form" onSubmit={save} aria-label="إعدادات الشركة">
      <header className="co-head">
        <span className="ds-side-ic"><Building2 size={16} aria-hidden /></span>
        <div><h2>إعدادات الشركة — {v.name}</h2><p className="sub">تُستخدم في شاشات دورة التشغيل (مطابقة الشحنة، الفواتير، الخزانات).</p></div>
        {ro && <Badge tone="neutral" icon={Lock}>للاطلاع فقط</Badge>}
      </header>
      <FormSection title="الوقت واللغة" icon={Clock} desc="المنطقة الزمنية تحدّد بداية اليوم ونهايته في التقارير والحضور؛ اللغة والمنطقة تحدّد شكل الأرقام والتواريخ.">
        <Field label="المنطقة الزمنية"><select name="timeZone" defaultValue={s.timeZone} disabled={ro}>
          {[...new Set([s.timeZone, ...zones])].map(z => <option key={z} value={z}>{zoneNames[z] ? `${zoneNames[z]} — ${z}` : z}</option>)}</select></Field>
        <Field label="اللغة والمنطقة" hint="مثال: ar-SA أو en-US"><input name="locale" defaultValue={s.locale} maxLength={20} required disabled={ro} dir="ltr" /></Field>
      </FormSection>
      <FormSection title="المال والضريبة" icon={Banknote} desc="العملة بالرمز الدولي من ثلاثة أحرف، والضريبة تُضاف على الفواتير الجديدة فقط؛ الفواتير الصادرة لا تتغير.">
        <Field label="العملة (ISO)" hint="مثال: SAR"><input name="currency" defaultValue={s.currency} pattern="[A-Za-z]{3}" maxLength={3} required disabled={ro} dir="ltr" /></Field>
        <Field label="ضريبة القيمة المضافة (%)"><input name="vatPct" type="number" min={0} max={100} step={0.01} defaultValue={Math.round(s.vatRate * 10000) / 100} required disabled={ro} /></Field>
      </FormSection>
      <FormSection title="وحدة الكميات" icon={Ruler} desc="الكميات تُسجَّل وتُعرض بالوحدة المختارة دون تحويل للسجلات السابقة.">
        <Field label="وحدة الحجم"><select name="volumeUnit" defaultValue={s.volumeUnit} disabled={ro}>{v.units.map(u => <option key={u} value={u}>{unitNames[u] ?? u}</option>)}</select></Field>
      </FormSection>
      <FormSection title="المعاينة" icon={Eye} desc="هكذا تظهر الكمية والمبلغ والوقت بالإعدادات المحفوظة حاليًا.">
        <div className="adm-preview wide" aria-label="مثال بالإعدادات الحالية">
          <span className="chip tone-neutral num">{f.qty(9990)}</span><span className="chip tone-neutral num">{f.money(20622.03)}</span><span className="chip tone-neutral num">{f.time(new Date().toISOString())}</span>
        </div>
      </FormSection>
      {v.canEdit ? <SaveBar actions={<Button type="submit" variant="primary" icon={Save} loading={act.busy}>حفظ الإعدادات</Button>}>
          {act.banner ?? <>كل تغيير يُسجَّل في سجل التدقيق باسمك.</>}</SaveBar>
        : <div className="co-ro"><Alert tone="info">تعديل الإعدادات لمدير المنظومة (صلاحية «المستخدمون: تعديل»).</Alert></div>}
    </form>
  )
}
