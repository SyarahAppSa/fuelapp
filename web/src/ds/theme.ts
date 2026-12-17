// Theme choice: 'system' (follow the OS), 'light' or 'dark'. Stored per browser; any storage failure falls back to 'system'.
import { useEffect, useState } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'
const KEY = 'fuelup:theme'

export function readTheme(): ThemeChoice {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system' } catch { return 'system' }
}
export function applyTheme(t: ThemeChoice) {
  const el = document.documentElement
  if (t === 'system') el.removeAttribute('data-theme'); else el.setAttribute('data-theme', t)
}
/** The theme actually shown now (resolves 'system' with the OS setting). */
export function effectiveTheme(t: ThemeChoice): 'light' | 'dark' {
  if (t !== 'system') return t
  try { return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return 'light' }
}

/** [choice, setChoice, shown]: persists the choice and applies it to <html data-theme>. */
export function useTheme() {
  const [t, setT] = useState<ThemeChoice>(readTheme)
  const [, tick] = useState(0)
  useEffect(() => { applyTheme(t); try { if (t === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, t) } catch { /* private mode */ } }, [t])
  useEffect(() => {
    let mq: MediaQueryList | null = null
    try { mq = matchMedia('(prefers-color-scheme: dark)') } catch { return }
    const on = () => tick(x => x + 1)
    mq.addEventListener('change', on); return () => mq?.removeEventListener('change', on)
  }, [])
  return [t, setT, effectiveTheme(t)] as const
}
