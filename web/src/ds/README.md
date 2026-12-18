# نظام التصميم — FuelUp design system

مكوّنات وأنماط موحّدة للوحة الويب (RTL، خط IBM Plex Sans Arabic مستضاف ذاتيًا، فاتح/داكن).
Shared tokens and components for the web dashboard (RTL, self-hosted IBM Plex Sans Arabic, light/dark).

```ts
import { PageHeader, Card, StatStrip, StatTile, DataTable, StatusChip, Button } from '../ds'
```

## الملفات / Files

| File | Contents |
|---|---|
| `tokens.css` | CSS variables only: colors, semantic tones (`--ok/--warn/--crit/--info` + `-soft`), radius `--r-*`, shadow, spacing `--sp-*`, type scale `--fs-*`, sidebar/hero colors. Dark mode = OS preference or `data-theme` on `<html>`. Base element styles. |
| `ds.css` | Component classes (`.btn`, `.chip`, `.ds-card`, `.ds-strip`, `.ds-tile`, `.ds-table`, `.ds-tabs`, `.seg`, forms, overlays, empty/skeleton, hero). Also the legacy status classes (`.st-*`, `.ph-*`, `.sev-*`). |
| `shell.css` | Sidebar, top bar, bell, user menu, mobile drawer (≤900px). |
| `work.css` | Page-specific: work board, work item, login, orders, order hub. |
| `insights.tsx` + `insights.css` | Summary band above a list («ملخص القائمة»): `InsightBand`, `KpiRow`, `InsightCard`, `Donut`, `RankBars`, `DayChart` (see below). Also `compact` / `chartTip`, shared with the dashboard. |
| `theme.ts` | `useTheme()` → `[choice, setChoice, shown]`; stored in `localStorage['fuelup:theme']` (`light`/`dark`/`system`). |
| `status.ts` | `STATUS[kind][value] → { tone, label }` for trip, order, fill, phase, severity, doc, priority. |

## المكوّنات / Components

- **Layout:** `PageHeader` (h1, icon, crumbs, chips, actions, scope) · `Card` (title, icon, actions, footer, `flush` for tables) · `SectionTitle` · `StatStrip` + `StatTile` · `Tabs` (`line` | `seg`) · `KeyValue`
- **Data:** `DataTable` (sticky header, `num` columns end-aligned, `onRowClick`, loading/error/empty states, `stack` → cards on ≤640px with `data-label`) · `StatusChip kind value` · `Badge` · `Progress` · `ChartCard` + `SERIES`, `axisTick`, `gridProps`, `tooltipProps` (recharts)
- **Actions/forms:** `Button` (`primary|secondary|ghost|quiet|danger`, `size`, `icon`, `loading`, `to` → Link) · `Field`, `Input`, `Select`, `Textarea`, `DateRange`, `SearchInput`
- **Feedback/overlay:** `Alert` (`.err` keeps `role=alert`) · `EmptyState` · `Skeleton` · `Spinner` · `Hint` (term glossary) · `Tooltip` · `Avatar` · `Drawer` · `Modal` · `Confirm` · `useToast()` (`ToastProvider` is mounted in `main.tsx`) · `Scope`/`ScopeChip` («الآن» / «للفترة المختارة»)

## القواعد / Rules

1. **لا ألوان ثابتة.** استخدم المتغيرات (`var(--brand)`, `var(--crit-soft)`…) حتى يعمل الوضع الداكن. No hard-coded hex in pages.
2. **الأحمر للخطر فقط.** `--accent` red is for the active nav bar and critical states, not decoration.
3. **أرقام الإحصاء في `StatStrip`.** Tiles flex-wrap and grow, so a row never leaves a hole or an orphan card; ~4–7 tiles per strip. Keep tiles compact (label, number, one sub line).
4. **الجداول في `Card flush`** with `DataTable`; numeric columns `num: true`; use `stack` when the table must read on a phone.
5. **الحالات بـ`StatusChip`** (one place for label + tone). Do not invent new status colors.
6. **عنوان الصفحة `PageHeader`** — one per page (tests look for `h1`). Put primary actions in `actions`, secondary ones as `quiet` buttons below.
7. **الأيقونات** from `lucide-react` (pinned), 16–18px in text, 20px in tiles. lucide 1.x names: `TriangleExclamationPoint`, `CircleCheck`, `CircleX`, `LoaderCircle`, `Building`, `ChartColumn`.
8. **CSP:** fonts and images from `'self'` only — no Google Fonts, no external CDNs, no `data:` fonts (`assetsInlineLimit: 0` in `vite.config.ts`).
9. **Keep test hooks:** never drop `data-*` attributes, ids, `h1` text or the class names tests select on when restyling (`grep -n "locator\|waitForSelector" tests/*-web.mjs`).

## تحويل صفحة قديمة / Converting a legacy page

Legacy classes (`.card`, `.panel`, `.kpis`, `.kpi`, `.tile`, `.hero`, `.stats/.stat`, `.filter`, `.fg`, `.pager`, `.drawer`, `.st-*`) are re-mapped onto tokens in `index.css`, so unconverted pages already follow the theme. To convert one:

1. `<h1>` + intro → `PageHeader title subtitle icon actions`.
2. KPI rows (`.kpis`, `.stats`, `.tiles`) → `StatStrip` of `StatTile` (keep `onClick`/`to`, `active`, existing `data-*`).
3. `<table>` in `.card` → `Card flush title` + `DataTable` (keep row links and cell classes such as `diff` via `className`).
4. Filter forms → `form.filter` with `Field`/`Select`/`DateRange`/`SearchInput`; submit button at the end of the row.
5. Status spans → `StatusChip`; empty text → `EmptyState`; spinners → `Skeleton`/`Spinner`.
6. Side panels → `Drawer`; confirmations → `Confirm`; success messages → `useToast()` (keep `.okmsg` where a test waits for it).
7. Check 1440 and 390 widths in light and dark; no horizontal page scroll (`document.documentElement.scrollWidth ≤ 390`).

## نمط القوائم / List pattern (`list.tsx`, `list.css`)

Used by «توثيق التعبئة»، «تقارير التعبئة»، «الرحلات»، «طلبات العملاء». One card holds the whole list:

```tsx
<ListCard tabs={<StatusTabs label="الحالة" items={[{ key: '', label: 'الكل', count: 94 }, …]} value={status} onChange={setStatus} />}
          toolbar={<Toolbar onSubmit={…} end={<span className="ds-count">…</span>}>
                     <SearchInput name="q" … /> <DateFilter from to onChange /> <FilterPopover count={n} onClear={…}>…</FilterPopover>
                   </Toolbar>}
          footer={<Pager page size total onPage />}>
  <DataTable className="ds-table stack" columns={…} rows={…} rowClass={r => r.flag ? 'flag' : ''} />
</ListCard>
```

- **Tabs with counts** replace KPI tiles that acted as filters (keep their `data-total` / `.stat` hooks on the tab via `className` / `attrs`).
- **Search is debounced** (`useDebounced`, 350 ms); Enter submits at once. Rare filters go in `FilterPopover` («تصفية»), export is a quiet button in the `PageHeader`.
- **Cells:** `DateCell` (17/12 · 05:03, full KSA time in the tooltip), `CellText` (main + muted sub, one line each with ellipsis), `PersonCell`, `QtyFlow` (loaded → delivered + diff chip, red only when outside tolerance; values carry `data-q`), `PhotoProgress` (segments instead of thumbnails, `data-photos`), `StatusCell` = one `StatusChip` + one `ReasonLine`.
- **Rows** are ~54 px, header sticky under the top bar; problems are marked with a start-edge bar (`tr.flag` crit, `tr.warnrow` warn), never a tinted row.
- **Phone:** `.ds-list .ds-table.stack` turns rows into compact cards (no labels; `sm: 'lead'` is the title line, `sm: 'full'` gets its own line, `sm: 'hide'` drops the cell).

## نمط التفاصيل / Detail pattern (`detail.tsx`, `detail.css`)

```tsx
<PageHeader title chips={<StatusChip …/>} subtitle="one line of context" actions={<><Button variant="primary">…</Button><ActionMenu items={[…]} /></>} />
<DetailLayout main={<>…cards, StageTimeline, PhotoGallery…, <Collapsible title="السجل">…</Collapsible></>}
              aside={<><AsidePanel title="الحالة">…</AsidePanel><AsidePanel title="الكمية"><QtyChain steps={…} /></AsidePanel></>} />
```

- `DetailLayout`: main column + sticky 320 px aside on desktop; ≤1100 px one column with the aside on top.
- `AsidePanel` + `FactList` (label/value rows, falsy items skipped) + `QtyChain` (المطلوب → المحمّل → المسلّم → الفرق).
- `StageTimeline` for stage-by-stage records; `PhotoGallery` (`min` tile width, or `fixed` for an exact column count) of `PhotoTile` (label, badge, compact meta row with icons, `PhotoTool` icon buttons revealed on hover, missing state).
- `useLightbox(items)` → `{ open(i), el }`: full-screen viewer with ←/→/Esc and a download button (`.lightbox`, `.lightbox-cap .btn`).
- `ActionMenu` («…») holds secondary actions; `Collapsible` hides audit/history tables by default.

## شريط الملخص / Insight band (`insights.tsx`, `insights.css`)

Above the main lists (orders, trips, fill reports, loading docs, documents, custody, attendance, sites), in the dashboard's language:

```tsx
<InsightBand id="orders" scope="كل الفترات" loading={q.isLoading} error={q.error}
  kpis={[{ key: 'late', label: 'متأخرة', icon: TimerOff, value: 3, tone: 'crit', sub: 'انتهى موعد التسليم', active, onClick: () => setLate(true) }, …]}
  cards={<>
    <InsightCard title="الطلبات حسب الحالة" meta="اضغط للتصفية"><Donut unit="طلب" data={[{ key, label, value, color: 'ok' | 'warn' | 'crit' | 'b1'…'b4' | 'muted' }]} sel onPick /></InsightCard>
    <InsightCard title="أكثر العملاء طلبًا"><RankBars points={[{ key, label, value }]} onPick empty="…" /></InsightCard>
    <InsightCard title="الطلبات يوميًا"><DayChart points={[{ key: '2026-12-18', value, value2? }]} kind="column" | "area" unit="طلب" onPick /></InsightCard>
  </>} />
```

- **Numbers = the list.** The band shows the list's own filter without its status / phase (so the split stays whole); paged lists get it from the
  same endpoint with `insights=true` (orders, trips, fill reports, loading docs). A tile or a segment applies the list's existing filter.
- **Colour:** one hue per chart (`--ins-bar`, the top / selected bar full, the rest muted); `ok / warn / crit` only for status. No red backgrounds.
- **Collapsible** («إخفاء الملخص»), remembered per page in `localStorage['fuelup:band:<id>']`. Classes are `ins-*` only, so tests that count
  `.chip`, `.stat`, rows or tiles never see the band. Phone: 2-column tiles, cards swipe sideways inside the band.

## الوضع الداكن / Dark theme

Dark mode is the dashboard's «وضع العرض» palette: deep navy page with a soft glow (`--app-bg-img`, fixed), cards a step lighter with a thin
luminous edge (`--card-sheen`, `--card-edge`), high-contrast numbers, softened text inks (all text pairs ≥ 4.5:1). Light mode is unchanged
(`--app-bg-img: none`, `--card-sheen: none`).
