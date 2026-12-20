// Phone-width check (Chromium, 375×812): every main dashboard route, plus one record page of each kind, must not scroll
// sideways (document.documentElement.scrollWidth ≤ innerWidth). Run with the logistics demo scenario loaded — it brings the
// long customer name «شركة الخليج للمقاولات (العرض)» that once widened the filter <select>s on /profit and /reports/waiting.
// Needs the web build served by the API (web/dist copied to backend/src/FuelUp.Api/wwwroot):
//   run-api.sh … Seed__LogisticsScenario=true   then   API=http://127.0.0.1:5820 node tests/mobile-overflow.mjs
// On failure the widest offending elements are printed. WIDTHS=375,548 to try more widths (default 375, plus 430 and 548
// on the filter-heavy report pages).
import { createRequire } from 'node:module';
import { call, token, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) pass++; else { fail++; process.exitCode = 1 } };

const adm = await token('admin');   // enrols two-step verification for the browser sign-in below
const first = async (path, pick = (j) => (Array.isArray(j) ? j : j?.items ?? j?.rows ?? [])[0]?.id) => {
  const r = await call(adm, 'GET', path); return r.s === 200 ? pick(r.j) : undefined;
};

const ONLY = process.env.ROUTES ? process.env.ROUTES.split(',') : null;
const routes = ['/', '/dashboard', '/trips', '/reports/waiting', '/fill-report', '/security', '/attendance', '/fill-reports',
  '/loading-docs', '/orders', '/orders/import', '/dispatch', '/disruptions', '/sites', '/returnables', '/equipment', '/admin/modules',
  '/documents', '/assign', '/meters', '/master', '/users', '/custody', '/my-custody', '/projects/certificates',
  '/projects/change-orders', '/projects/downtime', '/projects/cost-centers', '/quotes', '/quotes/new', '/contracts', '/invoices',
  '/aging', '/carriers', '/allowances', '/carrier-bills', '/costs', '/profit',
  '/crm', '/crm/leads', '/crm/opportunities', '/crm/tickets', '/customs', '/customs/txns', '/customs/reports', '/shipping', '/shipping/shipments', '/shipping/reports', '/yards', '/yards/items', '/yards/billing', '/yards/reports'];
// record pages: one of each, found through the API (skipped when the list is empty)
const detail = [
  ['/trips/', await first('/api/trips', (j) => j?.items?.[0]?.trip?.id ?? j?.items?.[0]?.id)],
  ['/orders/', await first('/api/orders')],
  ['/quotes/', await first('/api/quotes')],
  ['/invoices/', await first('/api/invoices')],
  ['/contracts/', await first('/api/contracts')],
  ['/sites/', await first('/api/sites')],
  ['/projects/certificates/', await first('/api/certificates')],
  ['/drivers/', await first('/api/master/drivers')],
];
for (const [p, id] of detail) if (id) routes.push(p + id); else console.log(`INFO no record for ${p}… (list empty or not reachable)`);

const extra = (process.env.WIDTHS || '').split(',').map(Number).filter(Boolean);
const widths = (r) => [...new Set([375, ...extra, ...(['/profit', '/reports/waiting', '/costs', '/allowances', '/carrier-bills', '/invoices'].includes(r) ? [430, 548] : [])])];

const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: 'Asia/Riyadh', locale: 'ar-SA' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await page.waitForSelector('#code'); await page.fill('#code', await nextCode('admin')); await page.click('button.pri');
await page.waitForSelector('.menu-btn', { timeout: 15000 });

const sawLong = { yes: false };
for (const r of ONLY ?? routes) {
  for (const w of widths(r)) {
    await page.setViewportSize({ width: w, height: 812 });
    await page.goto(B + r);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(400);
    // compare with the width we asked for, not innerWidth: on a mobile viewport the browser widens the layout viewport
    // to fit content that overflows (innerWidth grows to the overflow), which would hide exactly the bug we look for
    const m = await page.evaluate((iw) => {
      const de = document.documentElement;
      const out = [];
      if (de.scrollWidth > iw) for (const el of document.querySelectorAll('body *')) {
        const b = el.getBoundingClientRect();
        if (b.width && (b.right > iw + 1 || b.left < -1)) out.push(el);
      }
      // report the innermost offenders (their ancestors only overflow because of them)
      const off = out.filter(el => !out.some(o => o !== el && el.contains(o))).map(el => { const b = el.getBoundingClientRect();
        return { el: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : ''), text: (el.textContent || '').trim().slice(0, 40), w: Math.round(b.width), l: Math.round(b.left), r: Math.round(b.right) }; });
      return { sw: de.scrollWidth, off: off.sort((a, b) => b.w - a.w).slice(0, 5), long: document.body.innerText.includes('شركة الخليج للمقاولات (العرض)') || [...document.querySelectorAll('option')].some(o => o.textContent.includes('شركة الخليج للمقاولات (العرض)')) };
    }, w);
    if (m.long) sawLong.yes = true;
    ok(m.sw <= w, `${r} @${w}px: no sideways scroll (scrollWidth ${m.sw} ≤ ${w})` + (m.off.length ? ' — widest: ' + JSON.stringify(m.off) : ''));
  }
}
ok(sawLong.yes, 'the logistics scenario is loaded (the long customer name appears on at least one page)');
ok(errors.length === 0, 'no uncaught page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
await browser.close();
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
