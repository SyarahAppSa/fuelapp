// «المستخدمون»: what a portal account is bound to — one carrier (role Carrier), one or more delivery sites (role Contractor) or one or more
// project contracts (role Consultant «استشاري»: reviews their certificates and change orders).
// Portal accounts hold no office permission; the server checks the binding (UsersController.PortalScopeAsync).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { Field, SearchInput } from '../ds'
import './portal.css'

interface CarrierOpt { id: string; name: string; approved: boolean; isActive: boolean }
interface SiteOpt { id: string; name: string; project?: string; site: string }
interface ContractOpt { id: string; no: string; title: string; customerName: string; statusLabel: string }

export function PortalScopeFields({ role, carrierId, siteIds, onCarrier, onSites, contractIds = [], onContracts }: {
  role: string; carrierId: string; siteIds: string[]; onCarrier: (id: string) => void; onSites: (ids: string[]) => void; contractIds?: string[]; onContracts?: (ids: string[]) => void
}) {
  const carrier = role === 'Carrier', consultant = role === 'Consultant'
  const carriers = useQuery({ queryKey: ['carriers'], queryFn: () => api<CarrierOpt[]>('/api/carriers'), enabled: carrier })
  const sites = useQuery({ queryKey: ['master', 'customers'], queryFn: () => api<SiteOpt[]>('/api/master/customers'), enabled: role === 'Contractor' })
  const contracts = useQuery({ queryKey: ['contracts'], queryFn: () => api<ContractOpt[]>('/api/contracts'), enabled: consultant })
  const [q, setQ] = useState('')
  if (consultant) {
    const all = (contracts.data ?? []).filter(c => !q || `${c.no} ${c.title} ${c.customerName}`.includes(q.trim()))
    const flip = (id: string) => onContracts?.(contractIds.includes(id) ? contractIds.filter(x => x !== id) : [...contractIds, id])
    return (
      <Field label={`عقود الاستشاري * (${contractIds.length} مختار)`} hint="يرى الحساب مستخلصات هذه العقود وأوامر تغييرها بعد إرسالها، ويعتمدها أو يعيدها باسمه." error={contracts.error ? (contracts.error as Error).message : undefined}>
        <div className="pscope" data-scope="contracts">
          {(contracts.data?.length ?? 0) > 6 && <SearchInput value={q} onChange={e => setQ(e.target.value)} placeholder="بحث عن عقد" aria-label="بحث عن عقد" />}
          <ul role="group" aria-label="عقود الاستشاري">
            {all.map(c => <li key={c.id}><label>
              <input type="checkbox" name="contractIds" value={c.id} checked={contractIds.includes(c.id)} onChange={() => flip(c.id)} />
              <span><b className="num">{c.no}</b> {c.title}<small className="sub">{c.customerName} · {c.statusLabel}</small></span>
            </label></li>)}
            {contracts.data && all.length === 0 && <li className="sub">لا عقود مطابقة.</li>}
          </ul>
        </div>
      </Field>)
  }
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
