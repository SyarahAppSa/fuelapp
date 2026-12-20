// «وحدات النظام»: the company's optional modules. A module turned off disappears from the menu and its API answers 403 with a clear message.
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Boxes, CarFront, ClipboardCheck, Cog, FileSpreadsheet, Handshake, LayoutGrid, type LucideIcon, ShoppingCart, Truck, UsersRound, Warehouse, Wrench } from 'lucide-react'
import { api } from '../api'
import { Alert, Field, PageHeader, Skeleton, useToast } from '../ds'
import '../ds/pages-sitegaps.css'

interface Mod { key: string; label: string; description: string; enabled: boolean }
const ICON: Record<string, LucideIcon> = { logistics: Truck, projects: ClipboardCheck, portal: Handshake, returnables: Boxes, orderImport: FileSpreadsheet, equipment: Cog, hr: UsersRound, purchasing: ShoppingCart, warehouses: Warehouse, maintenance: Wrench, workshop: CarFront }

export default function Modules() {
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['settings', 'modules'], queryFn: () => api<{ canEdit: boolean; modules: Mod[] }>('/api/settings/modules') })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [reason, setReason] = useState('')
  async function toggle(m: Mod) {
    setBusy(m.key); setErr('')
    try {
      const r = await api<{ canEdit: boolean; modules: Mod[] }>('/api/settings/modules', { method: 'PUT', body: JSON.stringify({ modules: { [m.key]: !m.enabled }, reason: reason.trim() || null }) })
      qc.setQueryData(['settings', 'modules'], r)
      await qc.invalidateQueries({ queryKey: ['me'] })
      toast({ tone: 'ok', text: `${m.enabled ? 'أُوقفت' : 'فُعّلت'} وحدة «${m.label}».` })
    } catch (x) { setErr((x as Error).message) } finally { setBusy(null) }
  }
  const d = q.data
  return (
    <div className="ds-stack" data-page="modules">
      <PageHeader title="وحدات النظام" icon={LayoutGrid} crumbs={[{ label: 'الإدارة' }]}
        subtitle="فعّل ما تحتاجه شركتك فقط. الوحدة الموقوفة تختفي من القائمة وترفض الخدمة طلباتها، ولا تُحذف بياناتها؛ تعود كما هي عند التفعيل." />
      {q.isError && <Alert tone="crit" role="alert">{(q.error as Error).message}</Alert>}
      {err && <Alert tone="crit" role="alert">{err}</Alert>}
      {d && !d.canEdit && <Alert tone="info">التعديل لمدير النظام (صلاحية تعديل المستخدمين).</Alert>}
      {d?.canEdit && <Field label="سبب التغيير" hint="يُحفظ في سجل التدقيق مع كل تفعيل أو إيقاف"><input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="اختياري" /></Field>}
      {!d ? <Skeleton lines={4} h={64} gap={12} /> : (
        <div className="sg-mods">
          {d.modules.map(m => {
            const I = ICON[m.key] ?? LayoutGrid
            return (
              <div key={m.key} className={`sg-mod${m.enabled ? '' : ' off'}`} data-module={m.key} data-enabled={m.enabled}>
                <span className="sg-mod-ic"><I size={20} aria-hidden /></span>
                <div className="sg-mod-t"><b id={`mod-${m.key}`}>{m.label}</b><p>{m.description}</p></div>
                <button type="button" role="switch" className="sg-switch" aria-checked={m.enabled} aria-labelledby={`mod-${m.key}`} disabled={!d.canEdit || busy != null}
                  onClick={() => toggle(m)} title={m.enabled ? 'مفعّلة — اضغط للإيقاف' : 'موقوفة — اضغط للتفعيل'} />
              </div>)
          })}
        </div>)}
    </div>
  )
}
