// Shared pieces for «نواقص المواقع»: the disabled-module state, the site picker list and the returnables / equipment types.
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PowerOff } from 'lucide-react'
import { api, can, moduleOn, type Me } from './api'
import { Button, EmptyState } from './ds'
import './ds/pages-sitegaps.css'

export const MODULE_LABEL: Record<string, string> = {
  logistics: 'النقليات والمبيعات', projects: 'المشاريع', portal: 'البوابة', returnables: 'القابلة للإرجاع', orderImport: 'استيراد الطلبات', equipment: 'سجل المعدات', hr: 'الموارد البشرية والرواتب',
  purchasing: 'المشتريات', warehouses: 'المستودعات', maintenance: 'الصيانة', workshop: 'مركز الخدمة',
}

/** A page of a module the company turned off: says so, and where to turn it on. */
export function ModuleOff({ module, me }: { module: string; me?: Me }) {
  return (
    <div className="sg-off" data-module-off={module}>
      <EmptyState icon={PowerOff} title={`وحدة «${MODULE_LABEL[module] ?? module}» غير مفعّلة`}
        text="هذه الوحدة متوقفة لشركتك، فلا تظهر صفحاتها ولا تقبل الخدمة طلباتها. يفعّلها مدير النظام من «الإدارة ← وحدات النظام»."
        action={can(me, 'Users', 'Edit') ? <Button variant="primary" to="/admin/modules">وحدات النظام</Button> : undefined} />
    </div>
  )
}

/** Renders the page only when its module is on. */
export function Gate({ me, module, children }: { me?: Me; module: string | string[]; children: ReactNode }) {
  const keys = Array.isArray(module) ? module : [module]
  return keys.some(k => moduleOn(me, k)) ? <>{children}</> : <ModuleOff module={keys[0]} me={me} />
}

export interface SitePick { id: string; name: string; project?: string; site: string }
/** Sites the user may open (Sites section), for the pickers of returnables and equipment. */
export const useSitePicks = (enabled = true) => useQuery({ queryKey: ['sites'], queryFn: () => api<SitePick[]>('/api/sites'), enabled, staleTime: 60_000 })

export type ReturnableKind = 'Pallet' | 'Ibc' | 'Drum' | 'Other'
export const KIND_LABEL: Record<ReturnableKind, string> = { Pallet: 'طبلية', Ibc: 'حاوية IBC', Drum: 'برميل', Other: 'أخرى' }
export interface ReturnableBatch {
  id: string; code: string; customerId: string; site: string; kind: ReturnableKind; kindLabel: string; description?: string | null
  qty: number; returned: number; lost: number; damaged: number; outstanding: number; dueBack?: string | null; daysLate: number
  state: 'open' | 'overdue' | 'closed' | string; stateLabel: string; deliveredAt: string; tripId?: string | null; tripNo?: string | null
  orderId?: string | null; orderNo?: string | null; unitValue?: number | null; lateFeePerDay?: number | null; suggestedCharge?: number | null; note?: string | null
}
export interface ReturnableSummary { batches: number; outstanding: number; overdue: number; overdueItems: number; lost: number; damaged: number; byKind: { kind: string; label: string; outstanding: number }[] }
export interface ReturnableBalance { kind: string; label: string; delivered: number; returned: number; lost: number; damaged: number; outstanding: number; overdue: number }
export interface SiteReturnables { site: { id: string; name: string; site: string }; summary: ReturnableSummary; balances: ReturnableBalance[]; batches: ReturnableBatch[] }

/** The text a returnables QR carries: the batch code, and «/n» for one item of it. */
export const rtQr = (code: string, item?: number) => `FUELUP:RT:${code}${item ? `/${item}` : ''}`
export const eqQr = (code: string) => `FUELUP:EQ:${code}`

export const n0 = (v?: number | null) => v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })
export const day = (iso?: string | null) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—'
