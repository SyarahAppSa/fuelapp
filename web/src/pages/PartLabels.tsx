// Printable QR labels for parts (A4 sheet). The QR holds the internal number; a USB or phone scanner types it into the search box.
import { useQueries } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Printer, QrCode } from 'lucide-react'
import { api } from '../api'
import { qrDataUrl, type Part } from '../custody'
import { Alert, Button, PageHeader, Skeleton } from '../ds'

export default function PartLabels() {
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const ids = (sp.get('ids') ?? '').split(',').filter(Boolean).slice(0, 80)
  const qs = useQueries({ queries: ids.map(id => ({ queryKey: ['custody', 'part', id], queryFn: () => api<{ part: Part }>(`/api/custody/parts/${id}`) })) })
  const parts = qs.map(q => q.data?.part).filter((p): p is Part => !!p)
  const loading = qs.some(q => q.isLoading)
  return (
    <>
      <PageHeader className="noprint" title="ملصقات QR للقطع" icon={QrCode} crumbs={[{ label: 'العُهد وقطع الغيار', to: '/custody' }, { label: 'القطع', to: '/custody?tab=parts' }]}
        subtitle="ورقة A4 بثلاثة أعمدة؛ الرمز يحمل رقم القطعة الداخلي ويقرؤه الماسح في خانة البحث."
        actions={<><Button variant="quiet" icon={ArrowRight} onClick={() => nav(-1)}>رجوع</Button><Button variant="primary" icon={Printer} disabled={!parts.length} onClick={() => window.print()}>طباعة الملصقات ({parts.length})</Button></>} />
      {ids.length === 0 && <div className="noprint"><Alert tone="info">لم تُحدَّد قطع. اختر القطع من تبويب «القطع» ثم «طباعة ملصقات QR».</Alert></div>}
      {loading && parts.length === 0 && <div className="noprint"><Skeleton lines={3} h={96} gap={10} /></div>}
      <div className="labels">
        {parts.map(p => (
          <div className="label" key={p.id}>
            <img src={qrDataUrl(p.internalNo, 3)} alt={`QR ${p.internalNo}`} />
            <div><b className="num">{p.internalNo}</b><div>{p.name}</div><div className="num sub">{p.serial ?? ''}</div><div className="sub">{p.brand ?? ''} {p.model ?? ''}</div></div>
          </div>))}
      </div>
    </>
  )
}
