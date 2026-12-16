// Fleet readiness pieces shared by the trips list, the dispatch board, the truck file and the assignment page:
// the trip phase chip, the list of refusal causes returned by the server, and the live pre-check of a truck / driver / ETA.
import { ApiError, type ReadinessBlock } from './api'
import { CODE_LABEL, phaseLabel, type Check } from './readinessData'

export function PhaseChip({ phase, label, reason }: { phase?: string; label?: string; reason?: string }) {
  if (!phase) return null
  return <span className={`chip ph-${phase}`} title={reason}>{label ?? phaseLabel(phase)}</span>
}

/** Each cause of a refusal with its kind and whether policy allows an override. */
export function BlockList({ blocks }: { blocks: ReadinessBlock[] }) {
  return <ul className="blocks" role="list">{blocks.map((b, i) => (
    <li key={i} className={b.overridable ? 'ov' : ''}><span className="chip">{CODE_LABEL[b.code] ?? b.code}</span>{b.text}
      <span className="sub" style={{ color: 'inherit' }}>{b.overridable ? '· يقبل التجاوز بسبب مكتوب' : '· لا يقبل التجاوز'}</span></li>))}</ul>
}

/** The server's refusal: plain message, or the causes with an override field when every cause is overridable. */
export function RefusalView({ error, overrideName = 'overrideReason' }: { error: unknown; overrideName?: string }) {
  if (!error) return null
  const e = error as ApiError
  if (!e.blocks?.length) return <div className="err" role="alert" style={{ marginTop: 8 }}>{e.message}</div>
  return (
    <div className="card" role="alert" style={{ padding: 12, marginTop: 10, boxShadow: 'inset 0 0 0 1.5px var(--crit)' }}>
      <b>{e.overridable ? 'موانع تقبل التجاوز:' : 'لا يمكن التنفيذ:'}</b>
      <BlockList blocks={e.blocks} />
      {e.overridable && <label className="fl" style={{ marginTop: 8 }}>سبب التجاوز (يُسجّل في سجل التدقيق) *<textarea name={overrideName} maxLength={500} rows={2} required minLength={3} /></label>}
    </div>
  )
}

export function CheckNotice({ check }: { check?: Check }) {
  if (!check || (!check.blocked && check.warnings.length === 0)) return null
  return (
    <div style={{ marginTop: 8 }}>
      {check.blocked && <><div className="sub">فحص الجاهزية قبل الإسناد:</div><BlockList blocks={check.blocks} /></>}
      {check.warnings.map((w, i) => <div key={i} className="sub" style={{ color: 'var(--warn)' }}>تنبيه: {w}</div>)}
    </div>
  )
}
