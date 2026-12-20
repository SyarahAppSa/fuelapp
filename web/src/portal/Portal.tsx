// «البوابة»: what a carrier, a contractor or a consultant («استشاري») sees with its own account. Portal accounts hold no office section (every office endpoint
// answers 403), so this shell replaces the office one entirely: no side menu, no «لوحة عملي», no inbox / notification / search calls.
// Every number comes from /api/portal/*, which the server filters by the carrier or the sites bound to the account.
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Boxes, Building, ClipboardCheck, ClipboardList, FileText, GitCompareArrows, Handshake, LogOut, PackageCheck, Receipt, Truck, Wallet, type LucideIcon } from 'lucide-react'
import { api, logout, moduleOn, type Me } from '../api'
import { ThemeToggle } from '../shell'
import { Alert } from '../ds'
import { CarrierBills, CarrierHandovers, CarrierOrders, CarrierTrips } from './carrier'
import { ContractorDeliveries, ContractorQuotes, ContractorReturnables, ContractorSite, ContractorSites, SiteCosts } from './contractor'
import { PortalCertificate, PortalCertificates } from './certificates'
import { ConsultantChangeOrder, ConsultantChangeOrders } from './consultant'
import './portal.css'

export interface PortalMe {
  kind: 'carrier' | 'contractor' | 'consultant'; carrier?: { id: string; name: string }; sites?: { id: string; name: string; project?: string; site: string }[]
  contracts?: { id: string; no: string; title: string; customerName: string }[]
}

interface Item { to: string; label: string; icon: LucideIcon }
const CARRIER: Item[] = [
  { to: '/portal/orders', label: 'طلباتي', icon: ClipboardList },
  { to: '/portal/trips', label: 'رحلاتي', icon: Truck },
  { to: '/portal/handovers', label: 'التسليم بين المراحل', icon: Handshake },
  { to: '/portal/bills', label: 'فواتيري ومدفوعاتي', icon: Wallet },
]
const CONTRACTOR: Item[] = [
  { to: '/portal/sites', label: 'مواقعي', icon: Building },
  { to: '/portal/deliveries', label: 'التوريدات', icon: PackageCheck },
  { to: '/portal/costs', label: 'تكلفة المواقع', icon: Receipt },
  { to: '/portal/quotes', label: 'عروض الأسعار', icon: FileText },
  { to: '/portal/certificates', label: 'المستخلصات', icon: ClipboardCheck },
  { to: '/portal/returnables', label: 'القابلة للإرجاع', icon: Boxes },
]
const CONSULTANT: Item[] = [
  { to: '/portal/review', label: 'المستخلصات', icon: ClipboardCheck },
  { to: '/portal/change-orders', label: 'أوامر التغيير', icon: GitCompareArrows },
]

export const usePortalMe = () => useQuery({ queryKey: ['portal', 'me'], queryFn: () => api<PortalMe>('/api/portal/me'), staleTime: 300_000 })

export default function Portal({ me }: { me: Me }) {
  const carrier = me.role === 'Carrier', consultant = me.role === 'Consultant'
  const pm = usePortalMe()
  const nav = useNavigate()
  const qc = useQueryClient()
  const items = carrier ? CARRIER.filter(i => i.to !== '/portal/handovers' || moduleOn(me, 'logistics')) : consultant ? CONSULTANT : CONTRACTOR.filter(i => (i.to !== '/portal/returnables' || moduleOn(me, 'returnables')) && (i.to !== '/portal/quotes' || moduleOn(me, 'logistics')))
  const sites = pm.data?.sites ?? [], contracts = pm.data?.contracts ?? []
  const account = carrier ? pm.data?.carrier?.name
    : consultant ? (contracts.length === 0 ? undefined : contracts.length <= 2 ? contracts.map(c => c.no).join('، ') : `${contracts[0].no} و${contracts.length - 1} عقود أخرى`)
    : sites.length === 0 ? undefined : sites.length <= 2 ? sites.map(s => s.name).join('، ') : `${sites[0].name} و${sites.length - 1} مواقع أخرى`
  const kind = carrier ? 'carrier' : consultant ? 'consultant' : 'contractor'
  const out = async () => { await logout(); qc.clear(); nav('/login') }
  return (
    <div className="pt" data-portal={kind}>
      <header className="pt-top">
        <div className="pt-bar">
          <span className="pt-brand"><img src="/logo_mark.png" alt="" /><span><b>فيول آب</b><small>{carrier ? 'بوابة الناقلين' : consultant ? 'بوابة الاستشاري' : 'بوابة المقاولين'}</small></span></span>
          <span className="pt-acct" data-account title={consultant ? contracts.map(c => `${c.no} — ${c.title}`).join('، ') : sites.length > 2 ? sites.map(s => s.name).join('، ') : undefined}>
            <b>{account ?? '…'}</b><small>{me.displayName}</small>
          </span>
          <span className="pt-end">
            <ThemeToggle />
            <button type="button" className="btn top-ic pt-out" onClick={out} aria-label="خروج" title="خروج"><LogOut size={19} aria-hidden /></button>
          </span>
        </div>
        <nav className="pt-nav" aria-label="قائمة البوابة">
          {items.map(i => <NavLink key={i.to} to={i.to}><i.icon size={17} aria-hidden /><span>{i.label}</span></NavLink>)}
        </nav>
      </header>
      <main className="pt-main">
        {pm.error ? <Alert tone="crit" role="alert">{(pm.error as Error).message}</Alert> : (
          <Routes>
            {carrier ? <>
              <Route path="/portal/orders" element={<CarrierOrders />} />
              <Route path="/portal/trips" element={<CarrierTrips />} />
              <Route path="/portal/handovers" element={<CarrierHandovers />} />
              <Route path="/portal/bills" element={<CarrierBills />} />
            </> : consultant ? <>
              <Route path="/portal/review" element={<PortalCertificates consultant />} />
              <Route path="/portal/review/:id" element={<PortalCertificate consultant />} />
              <Route path="/portal/change-orders" element={<ConsultantChangeOrders />} />
              <Route path="/portal/change-orders/:id" element={<ConsultantChangeOrder />} />
            </> : <>
              <Route path="/portal/sites" element={<ContractorSites />} />
              <Route path="/portal/sites/:id" element={<ContractorSite />} />
              <Route path="/portal/deliveries" element={<ContractorDeliveries />} />
              <Route path="/portal/costs" element={<SiteCosts />} />
              {moduleOn(me, 'logistics') && <Route path="/portal/quotes" element={<ContractorQuotes />} />}
              {moduleOn(me, 'returnables') && <Route path="/portal/returnables" element={<ContractorReturnables />} />}
              <Route path="/portal/certificates" element={<PortalCertificates />} />
              <Route path="/portal/certificates/:id" element={<PortalCertificate />} />
            </>}
            <Route path="*" element={<Navigate to={items[0].to} replace />} />
          </Routes>)}
      </main>
    </div>
  )
}
