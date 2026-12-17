// Unified search (Ctrl/⌘+K anywhere): orders, trips, fill reports, trucks, drivers (also by the last digits of the phone),
// customers, documents, parts and users — the server returns only what my permissions open, within my company,
// and folds Arabic letter forms (أ/إ/آ، ة/ه، ى/ي، التطويل) and Arabic-Indic digits. Pages of my menu are listed too.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'

interface Hit { type: string; typeLabel: string; id: string; title: string; subtitle?: string; link: string }
interface Result { q: string; normalized: string; total: number; groups: { type: string; label: string; items: Hit[] }[] }

/** Same folding as the server (ArabicText.Normalize), for matching the menu pages locally. */
function fold(s: string) {
  return s.toLowerCase()
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0))
    .split('').filter(c => { const n = c.charCodeAt(0); return !(n === 0x640 || (n >= 0x64B && n <= 0x65F) || n === 0x670 || /\s/.test(c)) }).join('')
}

export default function Palette({ pages }: { pages: { to: string; label: string }[] }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [deb, setDeb] = useState('')
  const [sel, setSel] = useState(0)
  const nav = useNavigate()
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.code === 'KeyK')) { e.preventDefault(); setOpen(o => !o) }
      else if (e.key === 'Escape') setOpen(false)
    }
    const onOpen = () => setOpen(true)
    addEventListener('keydown', onKey); addEventListener('fuelup:palette', onOpen)
    return () => { removeEventListener('keydown', onKey); removeEventListener('fuelup:palette', onOpen) }
  }, [])
  useEffect(() => { if (open) { setQ(''); setDeb(''); setSel(0); setTimeout(() => input.current?.focus(), 0) } }, [open])
  useEffect(() => { const t = setTimeout(() => setDeb(q.trim()), 220); return () => clearTimeout(t) }, [q])

  const enough = fold(deb).length >= 2
  const res = useQuery({ queryKey: ['search', deb], queryFn: () => api<Result>(`/api/search?q=${encodeURIComponent(deb)}`), enabled: open && enough, staleTime: 15_000 })
  const pageHits = useMemo(() => !q.trim() ? pages : pages.filter(p => fold(p.label).includes(fold(q))), [q, pages])
  const flat = useMemo(() => [
    ...(res.data?.groups.flatMap(g => g.items) ?? []),
    ...pageHits.map(p => ({ type: 'page', typeLabel: 'الصفحات', id: p.to, title: p.label, link: p.to } as Hit)),
  ], [res.data, pageHits])
  useEffect(() => setSel(0), [deb])

  if (!open) return null
  const go = (h: Hit) => { setOpen(false); nav(h.link) }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(flat.length - 1, s + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(0, s - 1)) }
    else if (e.key === 'Enter' && flat[sel]) { e.preventDefault(); go(flat[sel]) }
  }
  let i = -1
  const groups: { type: string; label: string; items: Hit[] }[] = [...(res.data?.groups ?? []), ...(pageHits.length ? [{ type: 'page', label: 'الصفحات', items: pageHits.map(p => ({ type: 'page', typeLabel: 'الصفحات', id: p.to, title: p.label, link: p.to })) }] : [])]
  return (
    <div className="pal-scrim" onClick={e => e.target === e.currentTarget && setOpen(false)}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="بحث موحّد">
        <div className="pal-in">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flex: 'none' }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={input} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder="ابحث: رقم طلب أو رحلة، لوحة شاحنة، سائق أو آخر أرقام جواله، عميل، وثيقة، قطعة…"
            aria-label="بحث" aria-controls="pal-list" aria-activedescendant={flat[sel] ? `pal-${sel}` : undefined} maxLength={80} />
          <kbd>Esc</kbd>
        </div>
        <div className="pal-list" id="pal-list" role="listbox">
          {q.trim() && !enough && <div className="sub pal-note">اكتب حرفين على الأقل للبحث في السجلات.</div>}
          {enough && res.isFetching && !res.data && <div className="sub pal-note">جارٍ البحث…</div>}
          {res.isError && <div className="err pal-note">{(res.error as Error).message}</div>}
          {enough && res.data && res.data.total === 0 && <div className="sub pal-note">لا نتائج لـ «{res.data.q}» ضمن ما تسمح به صلاحياتك.</div>}
          {groups.map(g => (
            <div key={g.type} className="pal-g" data-group={g.type}>
              <div className="pal-gh">{g.label}</div>
              {g.items.map(h => { i++; const n = i; return (
                <button key={h.type + h.id} id={`pal-${n}`} type="button" role="option" aria-selected={sel === n} className={`pal-hit${sel === n ? ' on' : ''}`}
                  onMouseEnter={() => setSel(n)} onClick={() => go(h)}>
                  <b>{h.title}</b>{h.subtitle && <span className="sub">{h.subtitle}</span>}
                </button>) })}
            </div>))}
        </div>
        <div className="pal-foot sub"><span><kbd>↑</kbd><kbd>↓</kbd> تنقّل · <kbd>Enter</kbd> فتح</span><span>Ctrl/⌘ + K</span></div>
      </div>
    </div>
  )
}
