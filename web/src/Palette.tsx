// Unified search (Ctrl/⌘+K anywhere): orders, trips, fill reports, trucks, drivers (also by the last digits of the phone),
// customers, documents, parts and users — the server returns only what my permissions open, within my company,
// and folds Arabic letter forms (أ/إ/آ، ة/ه، ى/ي، التطويل) and Arabic-Indic digits. The screens come from the screen registry
// (screens.ts: titles, keywords, module names, the same folding); with nothing typed it lists my favourites and «آخر الشاشات».
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, type Me } from './api'
import { modDef, searchScreens, fold as foldScreen, type ScreenDef } from './screens'
import { useFavorites, useRecent } from './modhome'

interface Hit { type: string; typeLabel: string; id: string; title: string; subtitle?: string; link: string }
interface Result { q: string; normalized: string; total: number; groups: { type: string; label: string; items: Hit[] }[] }

const fold = (s: string) => foldScreen(s).replace(/\s/g, '')

export default function Palette({ screens, me }: { screens: ScreenDef[]; me?: Me }) {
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
  const favs = useFavorites(me)
  const recent = useRecent(me)
  const asHit = (type: string, label: string) => (p: ScreenDef): Hit => ({ type, typeLabel: label, id: p.id, title: p.title, subtitle: [p.group === 'home' ? '' : modDef(p.mod)?.title, p.text].filter(Boolean).join(' · ') || undefined, link: p.to })
  const pageGroups = useMemo(() => {
    const t = q.trim()
    if (t) {
      const hits = searchScreens(screens, t, 12)
      return hits.length ? [{ type: 'page', label: 'الشاشات', items: hits.map(asHit('page', 'الشاشات')) }] : []
    }
    const ok = new Set(screens.map(x => x.id))
    const f = favs.screens.filter(x => ok.has(x.id)), r = recent.filter(x => ok.has(x.id)).slice(0, 8)
    return [
      ...(f.length ? [{ type: 'favorites', label: 'المفضلة', items: f.map(asHit('favorites', 'المفضلة')) }] : []),
      ...(r.length ? [{ type: 'recent', label: 'آخر الشاشات', items: r.map(asHit('recent', 'آخر الشاشات')) }] : []),
    ]
  }, [q, screens, favs.screens, recent]) // eslint-disable-line react-hooks/exhaustive-deps
  const groups: { type: string; label: string; items: Hit[] }[] = useMemo(() => [...pageGroups, ...(q.trim() ? res.data?.groups ?? [] : [])], [pageGroups, res.data, q])
  const flat = useMemo(() => groups.flatMap(g => g.items), [groups])
  useEffect(() => setSel(0), [deb, q])

  if (!open) return null
  const go = (h: Hit) => { setOpen(false); nav(h.link) }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(flat.length - 1, s + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(0, s - 1)) }
    else if (e.key === 'Enter' && flat[sel]) { e.preventDefault(); go(flat[sel]) }
  }
  let i = -1
  return (
    <div className="pal-scrim" onClick={e => e.target === e.currentTarget && setOpen(false)}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="بحث موحّد">
        <div className="pal-in">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flex: 'none' }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={input} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder="ابحث: اسم شاشة، رقم طلب أو رحلة، لوحة شاحنة، سائق أو آخر أرقام جواله، عميل، وثيقة، قطعة…"
            aria-label="بحث" aria-controls="pal-list" aria-activedescendant={flat[sel] ? `pal-${sel}` : undefined} maxLength={80} />
          <kbd>Esc</kbd>
        </div>
        <div className="pal-list" id="pal-list" role="listbox">
          {q.trim() && !enough && <div className="sub pal-note">اكتب حرفين على الأقل للبحث في السجلات.</div>}
          {enough && res.isFetching && !res.data && <div className="sub pal-note">جارٍ البحث…</div>}
          {res.isError && <div className="err pal-note">{(res.error as Error).message}</div>}
          {!q.trim() && groups.length === 0 && <div className="sub pal-note">اكتب اسم شاشة أو رقم سجل. ضع نجمة على الشاشات التي تستخدمها كثيرًا لتظهر هنا.</div>}
          {enough && res.data && res.data.total === 0 && !groups.length && <div className="sub pal-note">لا نتائج لـ «{res.data.q}» ضمن ما تسمح به صلاحياتك.</div>}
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
