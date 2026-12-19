// Small building blocks: Button, Badge, StatusChip, ScopeChip, Hint, Tooltip, Avatar, Skeleton, Spinner, EmptyState, Alert, Progress.
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { TriangleExclamationPoint, CircleCheck, Info, Inbox, LoaderCircle, CircleX, type LucideIcon } from 'lucide-react'
import { STATUS, type StatusKind, type Tone } from './status'

type Variant = 'primary' | 'secondary' | 'ghost' | 'quiet' | 'danger'
const VARIANT: Record<Variant, string> = { primary: 'pri', secondary: '', ghost: 'ghost', quiet: 'quiet', danger: 'danger' }
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: LucideIcon; loading?: boolean; to?: string; iconOnly?: boolean
}
/** Button (or a Link styled as one when `to` is given). primary = «.btn.pri» (keep it the one main action of a view). */
export function Button({ variant = 'secondary', size = 'md', icon: Icon, loading, to, iconOnly, className = '', children, disabled, type = 'button', ...rest }: ButtonProps) {
  const cls = ['btn', VARIANT[variant], size !== 'md' ? size : '', iconOnly ? 'icon' : '', className].filter(Boolean).join(' ')
  const sz = size === 'sm' ? 15 : 17
  const inner = <>{loading ? <LoaderCircle size={sz} className="ds-spin" aria-hidden /> : Icon && <Icon size={sz} aria-hidden />}{children}</>
  if (to) {
    const data = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('data-')))
    return <Link className={cls} to={to} aria-label={rest['aria-label']} title={rest.title} {...data}>{inner}</Link>
  }
  return <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{inner}</button>
}

/** A small pill. tone: neutral | brand | ok | warn | crit | info | muted | solid-crit. */
export function Badge({ tone = 'neutral', dot, icon: Icon, children, className = '', ...rest }: { tone?: Tone; dot?: boolean; icon?: LucideIcon; children: ReactNode; className?: string } & Record<`data-${string}`, string | undefined>) {
  return <span className={`chip tone-${tone} ${className}`.trim()} {...rest}>{dot && <i className="dot" aria-hidden />}{Icon && <Icon size={13} aria-hidden />}{children}</span>
}

/** Status of a trip / order / fill report / phase / severity / document / priority, with the server label when given. */
export function StatusChip({ kind, value, label, dot = true }: { kind: StatusKind; value: string; label?: string; dot?: boolean }) {
  const s = STATUS[kind]?.[value]
  return <Badge tone={s?.tone ?? 'neutral'} dot={dot} data-status={value}>{label ?? s?.label ?? value}</Badge>
}

export type Scope = 'now' | 'period'
export const SCOPE_LABEL: Record<Scope, string> = { now: 'الآن', period: 'للفترة المختارة' }
/** «الآن» (current state, not affected by the period) or «للفترة المختارة». Rendered as `.scope` (tests read it). */
export function ScopeChip({ scope, label }: { scope: Scope | 'other'; label?: string }) {
  return <span className={`scope scope-${scope}`}>{label ?? (scope === 'other' ? '' : SCOPE_LABEL[scope])}</span>
}

/** A small «؟» with the definition as tooltip and accessible name (same semantics as the old ui.tsx Hint). */
export function Hint({ text }: { text: string }) {
  return <span className="hint" title={text} aria-label={text} role="img">؟</span>
}
/** CSS tooltip around any element (also keeps the native title for touch/long text). */
export function Tooltip({ text, children }: { text: string; children: ReactNode }) {
  return <span className="ds-tip" data-tip={text}>{children}</span>
}

export function Avatar({ name, size = 32 }: { name?: string | null; size?: number }) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  const ini = parts.length === 0 ? '؟' : parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + ' ' + parts[1][0]
  return <span className="ds-avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{ini}</span>
}

export function Skeleton({ w = '100%', h = 14, lines = 1, gap = 8 }: { w?: number | string; h?: number; lines?: number; gap?: number }) {
  return <span style={{ display: 'flex', flexDirection: 'column', gap }} aria-hidden>{Array.from({ length: lines }, (_, i) => <span key={i} className="ds-skel" style={{ width: i === lines - 1 && lines > 1 ? '60%' : w, height: h }} />)}</span>
}
export function Spinner({ label = 'جارٍ التحميل…' }: { label?: string }) {
  return <span className="row sub" role="status"><LoaderCircle size={16} className="ds-spin" aria-hidden />{label}</span>
}

export function EmptyState({ icon: Icon = Inbox, title, text, action }: { icon?: LucideIcon; title: string; text?: ReactNode; action?: ReactNode }) {
  return <div className="ds-empty"><span className="ds-empty-ic"><Icon size={22} aria-hidden /></span><b>{title}</b>{text && <span>{text}</span>}{action}</div>
}

const ALERT_ICON = { ok: CircleCheck, warn: TriangleExclamationPoint, crit: CircleX, info: Info } as const
/** Inline message box. Use role="alert" (tone crit) only for errors the user must see now. */
export function Alert({ tone = 'info', children, role }: { tone?: keyof typeof ALERT_ICON; children: ReactNode; role?: string }) {
  const I = ALERT_ICON[tone]
  return <div className={`ds-alert tone-${tone}`} role={role}><I size={17} aria-hidden /><div>{children}</div></div>
}

/** Stacked bar of parts (e.g. delivered / loaded-not-delivered / remaining). Values are absolute; total sets the scale. */
export function Progress({ parts, total, label }: { parts: { value: number; color: string; label: string }[]; total: number; label?: string }) {
  const t = Math.max(1, total)
  return <div className="ds-progress" role="img" aria-label={label ?? parts.map(p => `${p.label}: ${p.value}`).join('، ')}>
    {parts.filter(p => p.value > 0).map(p => <span key={p.label} style={{ width: `${Math.min(100, (p.value / t) * 100)}%`, background: p.color }} title={p.label} />)}
  </div>
}
