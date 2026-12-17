// Calm forms and list + side-form pages (admin / settings): FormSection (title + helper text beside the fields),
// SaveBar (sticky footer with the save action), SplitLayout (a list with its «add» form in a sticky side column) and SideCard.
// See ds/README.md «النماذج».
import './form.css'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

type DataAttrs = { [k: `data-${string}`]: string | number | boolean | undefined }

/** One section of a settings form: the title and a short explanation on the start side, the fields on the end side (stacked on phones). */
export function FormSection({ title, desc, icon: Icon, children, className = '', ...data }: { title: ReactNode; desc?: ReactNode; icon?: LucideIcon; children: ReactNode; className?: string } & DataAttrs) {
  return (
    <section className={`ds-fsec ${className}`.trim()} {...data}>
      <header className="ds-fsec-h">
        <h3>{Icon && <Icon size={16} aria-hidden />}{title}</h3>
        {desc && <p>{desc}</p>}
      </header>
      <div className="ds-fsec-b">{children}</div>
    </section>
  )
}

/** Sticky bar at the bottom of a form card: a status line (e.g. «تُحفظ التغييرات لكل الشركة») and the actions (save first). */
export function SaveBar({ children, actions, className = '' }: { children?: ReactNode; actions: ReactNode; className?: string }) {
  return (
    <div className={`ds-savebar ${className}`.trim()}>
      <div className="ds-savebar-t">{children}</div>
      <div className="ds-savebar-a">{actions}</div>
    </div>
  )
}

/** A list (main) and its form (side, sticky on desktop). Below 1100px the side card follows the list. */
export function SplitLayout({ main, side, className = '' }: { main: ReactNode; side?: ReactNode; className?: string }) {
  return <div className={`ds-split${side ? '' : ' solo'} ${className}`.trim()}><div className="ds-split-m">{main}</div>{side && <aside className="ds-split-s">{side}</aside>}</div>
}

/** The card of a side form: small icon + title, one helper line, then the body. `id` lets a «إضافة» link jump to it on phones. */
export function SideCard({ title, icon: Icon, sub, children, id, className = '', headingLevel = 2, actions }: {
  title: ReactNode; icon?: LucideIcon; sub?: ReactNode; children: ReactNode; id?: string; className?: string; headingLevel?: 2 | 3; actions?: ReactNode
}) {
  const H = headingLevel === 3 ? 'h3' : 'h2'
  return (
    <section className={`ds-card ds-side ${className}`.trim()} id={id}>
      <header className="ds-side-h">
        <div className="ds-side-t">{Icon && <span className="ds-side-ic"><Icon size={16} aria-hidden /></span>}<H>{title}</H>{actions && <span className="ds-side-x">{actions}</span>}</div>
        {sub && <p>{sub}</p>}
      </header>
      <div className="ds-side-b">{children}</div>
    </section>
  )
}
