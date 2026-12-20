// «عهدتي»: what a driver / employee holds now and the hand-overs waiting for his acceptance (phone first: one card per hand-over,
// two big buttons; refusing asks for the reason).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CircleCheck, Hourglass, Package, PackageCheck, UserRound, X } from 'lucide-react'
import { api, ksa, post } from '../api'
import { useAction } from '../ui'
import type { Transfer } from '../custody'
import { Badge, Button, Card, DocExport, EmptyState, PageHeader, Skeleton, type XSheet } from '../ds'
import { TRANSFER_X } from '../custody'
import { ReasonModal } from './adminKit'

interface Mine { parts: { id: string; internalNo: string; serial?: string; name: string; holderSince?: string; condition?: string }[]; quantities: { catalogId: string; name: string; unit?: string; qty: number; since: string }[]; pending: Transfer[] }

const MINE_SHEETS: XSheet[] = [
  { name: 'القطع في عهدتي', rows: 'parts', columns: [{ path: 'internalNo', label: 'رقم القطعة' }, { path: 'serial', label: 'رقم المصنع' }, { path: 'name', label: 'القطعة' },
    { path: 'holderSince', label: 'منذ', type: 'date' }, { path: 'condition', label: 'الحالة' }] },
  { name: 'مواد بالكمية', rows: 'quantities', columns: [{ path: 'name', label: 'الصنف' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'unit', label: 'الوحدة' }, { path: 'since', label: 'منذ', type: 'date' }] },
  { name: 'بانتظار تأكيدي', rows: 'pending', columns: TRANSFER_X },
]

export default function MyCustody() {
  const q = useQuery({ queryKey: ['custody', 'my'], queryFn: () => api<Mine>('/api/custody/my') })
  const act = useAction()
  const [rejecting, setRejecting] = useState<Transfer | null>(null)
  const m = q.data
  const held = (m?.parts.length ?? 0) + (m?.quantities.length ?? 0)
  return (
    <div className="my-cus">
      <PageHeader title="عهدتي" icon={PackageCheck} subtitle="ما في عهدتك الآن، والتسليمات التي تنتظر تأكيد استلامك."
        actions={m && <DocExport title="كشف عهدتي" path="/api/custody/my" data={m} fields={[{ path: 'parts.length', label: 'قطع', type: 'count' }, { path: 'quantities.length', label: 'أصناف بالكمية', type: 'count' }, { path: 'pending.length', label: 'بانتظار التأكيد', type: 'count' }]} sheets={MINE_SHEETS} />}
        chips={m && <>
          <Badge tone={m.pending.length ? 'warn' : 'ok'} dot icon={Hourglass}>{m.pending.length ? <>بانتظار تأكيدك <b className="num">{m.pending.length}</b></> : 'لا شيء بانتظار تأكيدك'}</Badge>
          <Badge tone="neutral" icon={Package}>في عهدتي <b className="num">{held}</b> · <span className="num">{m.parts.length}</span> قطعة · <span className="num">{m.quantities.length}</span> صنف بالكمية</Badge>
        </>} />
      {act.banner}

      <Card title={`بانتظار تأكيد استلامك (${m?.pending.length ?? 0})`} icon={Hourglass} className="adm-gap my-pend">
        {q.isLoading && <Skeleton lines={3} h={18} gap={12} />}
        {q.isError && <div className="err" role="alert">{(q.error as Error).message}</div>}
        {m?.pending.length === 0 && <EmptyState icon={CircleCheck} title="لا شيء بانتظارك." text="حين يسلّمك أمين المستودع قطعة أو مادة تظهر هنا لتأكيد استلامها." />}
        <div className="my-list">
          {m?.pending.map(t => (
            <article key={t.id} className="my-item" data-transfer={t.no}>
              <div className="my-item-h">
                <span className="my-ic"><Package size={20} aria-hidden /></span>
                <div className="my-item-t">
                  <b>{t.item}</b>
                  <span className="num my-ref">{t.partNo ?? `× ${t.qty}`}</span>
                </div>
                <Badge tone="warn" dot>{t.kindLabel}</Badge>
              </div>
              <div className="my-meta sub">
                <span><UserRound size={13} aria-hidden /> من {t.fromName}{t.handoverBy ? ` · سلّمها ${t.handoverBy}` : ''}</span>
                <span className="num">{ksa(t.requestedAt)}</span>
                {t.condition && <span>الحالة: {t.condition}</span>}
              </div>
              <div className="my-btns">
                <button className="btn ok lg" disabled={act.busy} onClick={() => act.run(() => post(`/api/custody/transfers/${t.id}/accept`, { note: 'استلمت' }), 'أكدت الاستلام.')}><CircleCheck size={18} aria-hidden />استلمت</button>
                <Button size="lg" variant="secondary" icon={X} disabled={act.busy} onClick={() => setRejecting(t)}>رفض</Button>
              </div>
            </article>))}
        </div>
      </Card>

      <Card title="القطع في عهدتي" icon={Package} className="adm-gap" flush>
        {m && held === 0 && <EmptyState icon={Package} title="لا شيء في عهدتك." />}
        <ul className="my-held">
          {m?.parts.map(p => (
            <li key={p.id}><span className="my-ic sm"><Package size={16} aria-hidden /></span>
              <div><b>{p.name}</b><div className="sub"><span className="num">{p.internalNo}</span>{p.serial && <> · <span className="num">{p.serial}</span></>}</div></div>
              <div className="my-held-e"><span className="sub">منذ <span className="num">{ksa(p.holderSince)}</span></span>{p.condition && <Badge tone="neutral">{p.condition}</Badge>}</div></li>))}
          {m?.quantities.map(x => (
            <li key={x.catalogId}><span className="my-ic sm"><Package size={16} aria-hidden /></span>
              <div><b>{x.name}</b><div className="sub">كمية</div></div>
              <div className="my-held-e"><b className="num">× {x.qty} {x.unit}</b><span className="sub">منذ <span className="num">{ksa(x.since)}</span></span></div></li>))}
        </ul>
      </Card>

      <ReasonModal open={!!rejecting} title={`رفض استلام ${rejecting?.item ?? ''}`} label="سبب رفض الاستلام" confirm="رفض الاستلام" busy={act.busy}
        onClose={() => setRejecting(null)} onSubmit={r => { const t = rejecting!; setRejecting(null); act.run(() => post(`/api/custody/transfers/${t.id}/reject`, { reason: r }), 'رفضت الاستلام.') }} />
    </div>
  )
}
