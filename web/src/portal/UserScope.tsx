// «المستخدمون»: what a portal account is bound to — one carrier (role Carrier) or one or more delivery sites (role Contractor).
// Portal accounts hold no office permission; the server checks the binding (UsersController.PortalScopeAsync).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { Field, SearchInput } from '../ds'
import './portal.css'

interface CarrierOpt { id: string; name: string; approved: boolean; isActive: boolean }
interface SiteOpt { id: string; name: string; project?: string; site: string }

export function PortalScopeFields({ role, carrierId, siteIds, onCarrier, onSites }: {
  role: string; carrierId: string; siteIds: string[]; onCarrier: (id: string) => void; onSites: (ids: string[]) => void
}) {
  const carrier = role === 'Carrier'
  const carriers = useQuery({ queryKey: ['carriers'], queryFn: () => api<CarrierOpt[]>('/api/carriers'), enabled: carrier })
  const sites = useQuery({ queryKey: ['master', 'customers'], queryFn: () => api<SiteOpt[]>('/api/master/customers'), enabled: !carrier })
  const [q, setQ] = useState('')
  if (carrier) return (
    <Field label="الناقل *" hint="يرى الحساب طلبات هذا الناقل ورحلاته وفواتيره فقط." error={carriers.error ? (carriers.error as Error).message : undefined}>
      <select name="carrierId" required value={carrierId} onChange={e => onCarrier(e.target.value)} data-scope="carrier">
        <option value="">— اختر الناقل —</option>
        {carriers.data?.filter(c => c.isActive || c.id === carrierId).map(c => <option key={c.id} value={c.id}>{c.name}{c.approved ? '' : ' (غير معتمد)'}</option>)}
      </select>
    </Field>)
  const list = (sites.data ?? []).filter(s => !q || `${s.name} ${s.project ?? ''} ${s.site}`.includes(q.trim()))
  const toggle = (id: string) => onSites(siteIds.includes(id) ? siteIds.filter(x => x !== id) : [...siteIds, id])
  return (
    <Field label={`مواقع المقاول * (${siteIds.length} مختار)`} hint="يرى الحساب أرصدة هذه المواقع وتوريداتها وتكلفتها ومستخلصاتها فقط." error={sites.error ? (sites.error as Error).message : undefined}>
      <div className="pscope" data-scope="sites">
        {(sites.data?.length ?? 0) > 6 && <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث عن موقع" aria-label="بحث عن موقع" />}
        <ul role="group" aria-label="مواقع المقاول">
          {list.map(s => <li key={s.id}><label>
            <input type="checkbox" name="siteIds" value={s.id} checked={siteIds.includes(s.id)} onChange={() => toggle(s.id)} />
            <span><b>{s.name}</b><small className="sub">{[s.project, s.site].filter(Boolean).join(' · ')}</small></span>
          </label></li>)}
          {sites.data && list.length === 0 && <li className="sub">لا مواقع مطابقة.</li>}
        </ul>
      </div>
    </Field>)
}
