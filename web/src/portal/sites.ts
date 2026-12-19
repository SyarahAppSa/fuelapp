// The contractor's sites with their tanks (GET /api/portal/sites), shared by «مواقعي», the site page and the deliveries filter.
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'

export interface PortalTank { id: string; name: string; product: string; capacity: number; balance: number; safetyLevel: number; low: boolean; sensorReading?: number }
export interface PortalSite { id: string; name: string; project?: string; site: string; tanks: PortalTank[]; openOrders: number; openQty: number }

export const usePortalSites = () => useQuery({ queryKey: ['portal', 'sites'], queryFn: () => api<PortalSite[]>('/api/portal/sites') })
