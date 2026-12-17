// Detail pattern: DetailLayout (main column + sticky side summary), FactList, QtyChain, StageTimeline, PhotoGallery/PhotoTile + Lightbox,
// ActionMenu («…» for secondary actions) and Collapsible (history / audit). See ds/README.md «صفحات التفاصيل».
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download, Ellipsis, ImageOff, X, type LucideIcon } from 'lucide-react'
import { usePopover } from './list'

type DataAttrs = { [k: `data-${string}`]: string | number | boolean | undefined }

/** Two columns: the work (main) and a sticky summary (aside, start side in RTL → right). On ≤1100px the aside goes on top. */
export function DetailLayout({ main, aside, className = '' }: { main: ReactNode; aside: ReactNode; className?: string }) {
  return <div className={`ds-detail ${className}`.trim()}><div className="ds-detail-m">{main}</div><aside className="ds-detail-a">{aside}</aside></div>
}

/** A panel of the side summary: small title, then content. */
export function AsidePanel({ title, children, actions, className = '', as = 'section', ...rest }: { title?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string; as?: 'section' | 'div' } & DataAttrs & { 'aria-label'?: string }) {
  const Tag = as
  return <Tag className={`ds-apanel ${className}`.trim()} {...rest}>
    {(title || actions) && <div className="ds-apanel-h">{title && <h2>{title}</h2>}{actions}</div>}
    {children}
  </Tag>
}

/** Label → value rows (one per line, label muted on the start, value on the end). */
export function FactList({ items }: { items: ({ k: ReactNode; v: ReactNode; key?: string; title?: string } | false | null | undefined)[] }) {
  return <dl className="ds-facts">{items.filter(Boolean).map((x, i) => { const f = x as { k: ReactNode; v: ReactNode; key?: string; title?: string }; return <div key={f.key ?? i} title={f.title}><dt>{f.k}</dt><dd>{f.v}</dd></div> })}</dl>
}

/** requested → loaded → delivered → document, with the last step coloured by the result. */
export function QtyChain({ steps, unit = 'لتر' }: { steps: { label: ReactNode; value: string; sub?: ReactNode; tone?: 'ok' | 'crit' | 'warn'; key?: string }[]; unit?: string }) {
  return <ol className="ds-chain">{steps.map((s, i) => (
    <li key={s.key ?? i} className={s.tone ? 't-' + s.tone : undefined}>
      <span className="ds-chain-l">{s.label}</span>
      <span className="ds-chain-v"><b className="num">{s.value}</b>{unit && s.value !== '—' && <small>{unit}</small>}</span>
      {s.sub && <span className="ds-chain-s">{s.sub}</span>}
    </li>))}</ol>
}

export interface StageItem { key: string; title: ReactNode; done: boolean; at?: ReactNode; badge?: ReactNode; children?: ReactNode; attrs?: DataAttrs }
/** Vertical timeline of stages: marker (check or number), title + time on one line, body underneath. */
export function StageTimeline({ items, label }: { items: StageItem[]; label: string }) {
  return <ol className="ds-tl" aria-label={label}>{items.map((s, i) => (
    <li key={s.key} className={s.done ? 'done' : ''} {...s.attrs}>
      <span className="ds-tl-mk" aria-hidden>{s.done ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
      <div className="ds-tl-c">
        <div className="ds-tl-h"><h3>{s.title}</h3>{s.at && <span className="ds-tl-at num">{s.at}</span>}{s.badge}</div>
        {s.children && <div className="ds-tl-b">{s.children}</div>}
      </div>
    </li>))}</ol>
}

/** Grid of photo tiles (3–4 per row on desktop, 2 on phones). */
export function PhotoGallery({ children, className = '', min = 180, fixed }: { children: ReactNode; className?: string; min?: number
  /** exactly this many tiles of `min` px (no stretching), e.g. a stage's photos beside its facts */
  fixed?: number }) {
  const style = fixed ? { gridTemplateColumns: `repeat(${fixed}, ${min}px)` } : { ['--ph-min' as string]: `${min}px` }
  return <div className={`ds-gallery ${className}`.trim()} style={style}>{children}</div>
}

/** One photo: image (button → lightbox), label, a compact meta row and small actions. Rendered as <figure>. */
export function PhotoTool({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return <button type="button" className="ds-ptool" aria-label={label} title={label} onClick={e => { e.stopPropagation(); onClick() }}><Icon size={15} aria-hidden /></button>
}
export function PhotoTile({ src, label, onOpen, meta, actions, tools, badge, missing, missingText = 'لم تُلتقط', className = '', children, ...data }: {
  src?: string | null; label: ReactNode; onOpen?: () => void; meta?: ReactNode; actions?: ReactNode; badge?: ReactNode; missing?: boolean; missingText?: ReactNode; className?: string; children?: ReactNode
  /** small icon buttons over the photo's top corner (download, retake…) */
  tools?: ReactNode
} & DataAttrs) {
  return (
    <figure className={`ds-photo ${missing ? 'none' : 'has'} ${className}`.trim()} {...data}>
      <div className="ds-photo-i">
      {missing ? <div className="frp-img empty missing"><ImageOff size={20} aria-hidden /><span>{missingText}</span></div>
        : src ? <button type="button" className="frp-img" onClick={onOpen} aria-label={`تكبير صورة ${typeof label === 'string' ? label : ''}`}><img src={src} alt={typeof label === 'string' ? label : ''} /></button>
          : <div className="frp-img empty"><span className="ds-skel" style={{ width: '100%', height: '100%' }} /></div>}
      {tools && <div className="ds-photo-t">{tools}</div>}
      </div>
      <figcaption>
        <div className="ds-photo-h"><b>{label}</b>{badge}</div>
        {meta && <div className="ds-photo-m">{meta}</div>}
        {children}
        {actions && <div className="ds-photo-a">{actions}</div>}
      </figcaption>
    </figure>
  )
}

export interface LightboxItem { src: string; label: string; onDownload?: () => void }
/** Full-screen photo (class «lightbox»): click the photo or Escape to close, ←/→ between photos, optional download. */
export function Lightbox({ items, index, onIndex, onClose }: { items: LightboxItem[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const it = items[index]
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && index < items.length - 1) onIndex(index + 1)
      else if (e.key === 'ArrowRight' && index > 0) onIndex(index - 1)
    }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [index, items.length, onClose, onIndex])
  if (!it) return null
  return (
    <div className="lightbox" role="dialog" aria-label={it.label} onClick={onClose}>
      <button type="button" className="lb-x" aria-label="إغلاق" onClick={onClose}><X size={20} aria-hidden /></button>
      {index > 0 && <button type="button" className="lb-nav prev" aria-label="الصورة السابقة" onClick={e => { e.stopPropagation(); onIndex(index - 1) }}><ChevronRight size={26} aria-hidden /></button>}
      <img src={it.src} alt={it.label} />
      {index < items.length - 1 && <button type="button" className="lb-nav next" aria-label="الصورة التالية" onClick={e => { e.stopPropagation(); onIndex(index + 1) }}><ChevronLeft size={26} aria-hidden /></button>}
      <div className="lightbox-cap" onClick={e => e.stopPropagation()}>
        <span>{it.label}{items.length > 1 && <span className="num lb-n"> · {index + 1}/{items.length}</span>}</span>
        {it.onDownload && <button type="button" className="btn sm" onClick={it.onDownload}><Download size={15} aria-hidden />تنزيل</button>}
      </div>
    </div>
  )
}
/** Lightbox state for a gallery: open(i), and the element to render. */
export function useLightbox(items: LightboxItem[]) {
  const [i, setI] = useState<number | null>(null)
  return { open: (n: number) => setI(n), el: i == null ? null : <Lightbox items={items} index={i} onIndex={setI} onClose={() => setI(null)} /> }
}

export interface ActionItem { label: ReactNode; icon?: LucideIcon; onClick?: () => void; to?: string; danger?: boolean; hidden?: boolean; pressed?: boolean }
/** «…» button with a short menu of secondary actions. */
export function ActionMenu({ items, label = 'إجراءات أخرى', text }: { items: ActionItem[]; label?: string; text?: ReactNode }) {
  const { open, setOpen, ref } = usePopover()
  const shown = items.filter(x => !x.hidden)
  if (shown.length === 0) return null
  return (
    <div className="ds-amenu" ref={ref}>
      <button type="button" className={`btn${text ? '' : ' icon'}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}><Ellipsis size={18} aria-hidden />{text}</button>
      {open && <div className="pop ds-amenu-l" role="menu">{shown.map((x, i) => {
        const inner = <>{x.icon && <x.icon size={16} aria-hidden />}<span>{x.label}</span></>
        const cls = `ds-amenu-i${x.danger ? ' danger' : ''}${x.pressed ? ' on' : ''}`
        return x.to ? <Link key={i} role="menuitem" className={cls} to={x.to} onClick={() => setOpen(false)}>{inner}</Link>
          : <button key={i} type="button" role="menuitem" className={cls} onClick={() => { setOpen(false); x.onClick?.() }}>{inner}</button>
      })}</div>}
    </div>
  )
}

/** A section that starts closed (history, audit log, versions): native <details> so it needs no state. */
export function Collapsible({ title, icon: Icon, count, children, open, className = '' }: { title: ReactNode; icon?: LucideIcon; count?: number; children: ReactNode; open?: boolean; className?: string }) {
  return (
    <details className={`ds-card ds-coll ${className}`.trim()} open={open}>
      <summary>{Icon && <Icon size={17} aria-hidden />}<h2>{title}</h2>{count != null && <span className="ds-count num">{count}</span>}<ChevronDown size={16} className="ds-coll-c" aria-hidden /></summary>
      <div className="ds-coll-b">{children}</div>
    </details>
  )
}
