// «إعدادات الشركة»: time zone, currency, locale, volume unit and VAT rate used by the operations-cycle screens (مطابقة الشحنة، الفواتير، الخزانات).
// Every office account reads them; only administrators (Users: Edit) change them. The server validates and audits each change.
import { type FormEvent } from 'react'
import { api } from '../api'
import { Field, Panel, useAction } from '../ui'
import { formatters, useCompanySettings } from '../company'

const zones = ['Asia/Riyadh', 'Asia/Dubai', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Bahrain', 'Asia/Muscat', 'Africa/Cairo', 'Europe/London', 'UTC']
const unitNames: Record<string, string> = { L: 'لتر (L)', gal: 'جالون (gal)', m3: 'متر مكعب (m3)' }

export default function CompanySettingsForm() {
  const q = useCompanySettings()
  const act = useAction()
  if (q.isError) return <div className="err" role="alert">{(q.error as Error).message}</div>
  const v = q.data
  if (!v) return <div className="sub">جارٍ التحميل…</div>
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
    <Panel title={`إعدادات الشركة — ${v.name}`}>
      <form className="filter" style={{ margin: 0, boxShadow: 'none' }} onSubmit={save} aria-label="إعدادات الشركة">
        <div className="fg">
          <Field label="المنطقة الزمنية"><select name="timeZone" defaultValue={s.timeZone} disabled={!v.canEdit}>
            {[...new Set([s.timeZone, ...zones])].map(z => <option key={z} value={z}>{z}</option>)}</select></Field>
          <Field label="العملة (ISO)"><input name="currency" defaultValue={s.currency} pattern="[A-Za-z]{3}" maxLength={3} required disabled={!v.canEdit} /></Field>
          <Field label="اللغة والمنطقة"><input name="locale" defaultValue={s.locale} maxLength={20} required disabled={!v.canEdit} /></Field>
          <Field label="وحدة الحجم"><select name="volumeUnit" defaultValue={s.volumeUnit} disabled={!v.canEdit}>{v.units.map(u => <option key={u} value={u}>{unitNames[u] ?? u}</option>)}</select></Field>
          <Field label="ضريبة القيمة المضافة (%)"><input name="vatPct" type="number" min={0} max={100} step={0.01} defaultValue={Math.round(s.vatRate * 10000) / 100} required disabled={!v.canEdit} /></Field>
        </div>
        <div className="sub" style={{ marginTop: 8 }}>
          مثال بالإعدادات الحالية: <span className="num">{f.qty(9990)}</span> · <span className="num">{f.money(20622.03)}</span> · <span className="num">{f.time(new Date().toISOString())}</span>.
          تُستخدم في شاشات دورة التشغيل الجديدة؛ الكميات تُسجَّل بالوحدة المختارة دون تحويل.
        </div>
        {act.banner}
        {v.canEdit ? <div className="actions"><button className="btn pri" disabled={act.busy}>حفظ الإعدادات</button></div>
          : <div className="sub" style={{ marginTop: 8 }}>تعديل الإعدادات لمدير المنظومة (صلاحية «المستخدمون: تعديل»).</div>}
      </form>
    </Panel>
  )
}
