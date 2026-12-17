// Overlays: Drawer (side panel), Modal, Confirm, and toasts (ToastProvider + useToast).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleCheck, Info, X, CircleX } from 'lucide-react'
import { Button } from './core'

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [open, onClose])
}

/** Side panel from the start edge (right in RTL). Closes on Escape and on the backdrop. */
export function Drawer({ open, onClose, title, children, footer, width = 560, className = '' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number; className?: string }) {
  useEscape(open, onClose)
  if (!open) return null
  return (
    <div className="ds-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className={`ds-drawer ${className}`.trim()} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} style={{ ['--drawer-w' as string]: `${width}px` }}>
        <div className="ds-drawer-h"><h2>{title}</h2><Button variant="quiet" iconOnly icon={X} aria-label="إغلاق" onClick={onClose} /></div>
        <div className="ds-drawer-b">{children}</div>
        {footer && <div className="ds-drawer-f">{footer}</div>}
      </aside>
    </div>
  )
}

export function Modal({ open, onClose, title, children, actions, width = 480 }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; actions?: ReactNode; width?: number }) {
  useEscape(open, onClose)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) ref.current?.querySelector<HTMLElement>('input, select, textarea, button.pri, button')?.focus() }, [open])
  if (!open) return null
  return (
    <div className="ds-scrim center" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className="ds-modal" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} style={{ ['--modal-w' as string]: `${width}px` }}>
        <div className="ds-modal-h"><h2>{title}</h2><Button variant="quiet" iconOnly icon={X} aria-label="إغلاق" onClick={onClose} /></div>
        <div className="ds-modal-b">{children}</div>
        {actions && <div className="ds-modal-f">{actions}</div>}
      </div>
    </div>
  )
}

/** Yes/no question before a destructive or irreversible step. */
export function Confirm({ open, title, text, confirmLabel = 'تأكيد', danger, busy, onConfirm, onCancel }: { open: boolean; title: string; text?: ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <Modal open={open} onClose={onCancel} title={title} width={420}
    actions={<><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>{confirmLabel}</Button><Button onClick={onCancel}>إلغاء</Button></>}>{text}</Modal>
}

type ToastT = { id: number; tone: 'ok' | 'crit' | 'info'; text: ReactNode }
const ToastCtx = createContext<(t: Omit<ToastT, 'id'>) => void>(() => {})
/** Mount once (main.tsx). Toasts stack bottom-start and disappear after 5 s. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<ToastT[]>([])
  const push = useCallback((t: Omit<ToastT, 'id'>) => {
    const id = Date.now() + Math.random()
    setList(l => [...l.slice(-3), { ...t, id }])
    setTimeout(() => setList(l => l.filter(x => x.id !== id)), 5000)
  }, [])
  const I = { ok: CircleCheck, crit: CircleX, info: Info }
  return <ToastCtx.Provider value={push}>{children}
    <div className="ds-toasts" aria-live="polite">{list.map(t => { const Ic = I[t.tone]; return <div key={t.id} className={`ds-toast ${t.tone}`} role="status"><Ic size={18} aria-hidden /><div>{t.text}</div><button className="x" aria-label="إغلاق" onClick={() => setList(l => l.filter(x => x.id !== t.id))}><X size={16} /></button></div> })}</div>
  </ToastCtx.Provider>
}
export const useToast = () => useContext(ToastCtx)
