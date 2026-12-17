// «إعدادات الشركة»: time zone, currency, locale, volume unit and VAT rate used by the operations-cycle screens (مطابقة الشحنة، الفواتير، الخزانات).
// Every office account reads them; only administrators (Users: Edit) change them. The server validates and audits each change.
import { type FormEvent } from 'react'
import { Building2, Lock, Save } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../ui'
import { formatters, useCompanySettings } from '../company'
import { Alert, Button, Card, Field, Skeleton } from '../ds'

const zones = ['Asia/Riyadh', 'Asia/Dubai', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Bahrain', 'Asia/Muscat', 'Africa/Cairo', 'Europe/London', 'UTC']
const unitNames: Record<string, string> = { L: 'لتر (L)', gal: 'جالون (gal)', m3: 'متر مكعب (m3)' }

export default function CompanySettingsForm() {
  const q = useCompanySettings()
  const act = useAction()
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const v = q.data
  if (!v) return <Card><Skeleton lines={4} h={18} gap={14} /></Card>
  const s = v.settings
  const f = formatters(s)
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
    <Card title={`إعدادات الشركة — ${v.name}`} icon={Building2} sub="تُستخدم في شاشات دورة التشغيل (مطابقة الشحنة، الفواتير، الخزانات)؛ الكميات تُسجَّل بالوحدة المختارة دون تحويل.">
      <form className="adm-form" onSubmit={save} aria-label="إعدادات الشركة">
        <div className="adm-grid">
          <Field label="المنطقة الزمنية"><select name="timeZone" defaultValue={s.timeZone} disabled={!v.canEdit}>
            {[...new Set([s.timeZone, ...zones])].map(z => <option key={z} value={z}>{z}</option>)}</select></Field>
          <Field label="العملة (ISO)"><input name="currency" defaultValue={s.currency} pattern="[A-Za-z]{3}" maxLength={3} required disabled={!v.canEdit} dir="ltr" /></Field>
          <Field label="اللغة والمنطقة"><input name="locale" defaultValue={s.locale} maxLength={20} required disabled={!v.canEdit} dir="ltr" /></Field>
          <Field label="وحدة الحجم"><select name="volumeUnit" defaultValue={s.volumeUnit} disabled={!v.canEdit}>{v.units.map(u => <option key={u} value={u}>{unitNames[u] ?? u}</option>)}</select></Field>
          <Field label="ضريبة القيمة المضافة (%)"><input name="vatPct" type="number" min={0} max={100} step={0.01} defaultValue={Math.round(s.vatRate * 10000) / 100} required disabled={!v.canEdit} /></Field>
        </div>
        <div className="adm-preview" aria-label="مثال بالإعدادات الحالية">
          <span className="sub">مثال بالإعدادات الحالية</span>
          <span className="chip tone-neutral num">{f.qty(9990)}</span><span className="chip tone-neutral num">{f.money(20622.03)}</span><span className="chip tone-neutral num">{f.time(new Date().toISOString())}</span>
        </div>
        {act.banner}
        {v.canEdit ? <div className="adm-actions"><Button type="submit" variant="primary" icon={Save} loading={act.busy}>حفظ الإعدادات</Button></div>
          : <Alert tone="info"><Lock size={14} aria-hidden /> تعديل الإعدادات لمدير المنظومة (صلاحية «المستخدمون: تعديل»).</Alert>}
      </form>
    </Card>
  )
}
