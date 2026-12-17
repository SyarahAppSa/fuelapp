// Fleet readiness data helpers: trip phases, refusal cause labels and the live pre-check of a truck / driver / ETA (nothing is saved).
import { useQuery } from '@tanstack/react-query'
import { api, type ReadinessBlock, type TripPhase } from './api'

export const PHASES: [TripPhase, string][] = [['running', 'رحلة جارية'], ['upcoming', 'حجز قادم'], ['awaiting', 'بانتظار الاعتماد'], ['stale', 'رحلة قديمة تحتاج إغلاقًا'], ['closed', 'مغلقة']]
export const phaseLabel = (p?: string) => PHASES.find(([k]) => k === p)?.[1] ?? ''

export const CODE_LABEL: Record<string, string> = {
  'vehicle-status': 'حالة المركبة', maintenance: 'صيانة', 'driver-leave': 'إجازة', 'doc-expired': 'وثيقة منتهية', 'running-conflict': 'رحلة جارية', 'booking-conflict': 'تعارض موعد',
}

export interface Check { blocked: boolean; overridable: boolean; blocks: ReadinessBlock[]; warnings: string[]; message?: string }

export function useReadinessCheck(vehicleId?: string | null, driverId?: string | null, eta?: string | null) {
  const qs = new URLSearchParams(Object.entries({ vehicleId, driverId, eta }).filter(([, v]) => v) as [string, string][]).toString()
  return useQuery({ queryKey: ['readiness-check', qs], queryFn: () => api<Check>(`/api/readiness/check?${qs}`), enabled: !!(vehicleId || driverId), staleTime: 10_000 })
}
