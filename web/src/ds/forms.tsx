// Form controls: Field (label + control + hint/error, renders `label.fl`), Input/Select/Textarea (plain, styled globally),
// DateRange (month or day pair), SearchInput.
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { CalendarRange, Search } from 'lucide-react'

export function Field({ label, hint, error, required, children, inline }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; required?: boolean; children: ReactNode; inline?: boolean }) {
  return <label className={`fl${inline ? ' inline' : ''}`}>{inline ? <>{children}<span>{label}</span></> : <><span>{label}{required && ' *'}</span>{children}</>}
    {hint && <span className="fl-hint">{hint}</span>}{error && <span className="fl-err" role="alert">{error}</span>}</label>
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} />
export const Select = ({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p}>{children}</select>
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} />

/** From–to picker in one pill. type "month" (yyyy-mm) or "date" (yyyy-mm-dd). */
export function DateRange({ from, to, onChange, type = 'month', max, ids }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void; type?: 'month' | 'date'; max?: string; ids?: [string, string] }) {
  return (
    <div className="ds-range" role="group" aria-label="الفترة">
      <CalendarRange size={16} aria-hidden />
      <label><span className="sr">من</span><input id={ids?.[0]} type={type} value={from} max={to} onChange={e => e.target.value && onChange({ from: e.target.value, to })} /></label>
      <span className="sep">إلى</span>
      <label><span className="sr">إلى</span><input id={ids?.[1]} type={type} value={to} min={from} max={max} onChange={e => e.target.value && onChange({ from, to: e.target.value })} /></label>
    </div>
  )
}

export function SearchInput(p: InputHTMLAttributes<HTMLInputElement>) {
  return <span className="ds-search"><Search size={16} aria-hidden /><input type="search" {...p} /></span>
}
