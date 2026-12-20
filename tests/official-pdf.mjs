// «PDF رسمي» (docs/EXPORTS.md) and «ملف السائق» on the logistics demo scenario (Seed__LogisticsScenario=true):
//   API: GET /api/{quotes|invoices|carrier-bills|certificates}/{id}/pdf → 200 application/pdf, Arabic file name with the record number,
//   the OFL font IBM Plex Sans Arabic embedded (no host fonts), the number and Arabic labels extractable as text (pdftotext, when installed),
//   an issued invoice of a company with a VAT number titled «فاتورة ضريبية مبسطة» with the ZATCA QR caption, without it a plain «فاتورة»;
//   a driver account is refused (403); every download is one audit row «تنزيل PDF رسمي»; the company settings check the VAT number and logo.
//   Browser: the «PDF رسمي» button on the quote page downloads the server PDF; a driver name in «البيانات الأساسية» opens «ملف السائق»
//   (trucks, trips, allowance statement); a row of «ردود السائقين» opens its drawer.
// Needs the web build in backend/src/FuelUp.Api/wwwroot and psql access to the API's database (audit check), like exports-web.mjs:
//   run-api.sh … Seed__LogisticsScenario=true   then   DB_NAME=fu_x API=http://127.0.0.1:5820 node tests/official-pdf.mjs
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as rawCall, login as rawLogin, nextCode, B, PASS } from './fuauth.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright') } catch { pw = createRequire('/opt/node-tools/')('playwright') }
async function call(...a) { for (let i = 0; ; i++) { const r = await rawCall(...a); if (r.s !== 429 || i > 30) return r; await new Promise(res => setTimeout(res, 3000)); } }
async function login(...a) { for (let i = 0; ; i++) { const r = await rawLogin(...a); if (r.s !== 429 || i > 10) return r; await new Promise(res => setTimeout(res, 15000)); } }
let passes = 0, fails = 0;
const ok = (c, m, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; if (extra !== undefined) console.log('     ', JSON.stringify(extra).slice(0, 600)); } };
const G = (t, p) => call(t, 'GET', p);
const dir = mkdtempSync(join(tmpdir(), 'fu-pdf-'));

const DB = { name: process.env.DB_NAME || 'fuelup', user: process.env.DB_OWNER_USER || 'fuelup', pw: process.env.DB_OWNER_PASSWORD || 'fuelup' };
let CID = '';
const sql = (q) => { try { return execFileSync('psql', ['-h', 'localhost', '-U', DB.user, '-d', DB.name, '-tA', '-v', 'ON_ERROR_STOP=1', '-c', `select set_config('app.company_id','${CID}',false); ${q}`], { env: { ...process.env, PGPASSWORD: DB.pw }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim().split('\n').pop() } catch (e) { return 'ERR ' + (e.stderr || '').toString() } };
let pdftotext = true; try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }) } catch { pdftotext = false; console.log('INFO pdftotext not installed: the text checks are skipped') }
const text = (buf) => { const f = join(dir, 'x.pdf'); writeFileSync(f, buf); return execFileSync('pdftotext', ['-enc', 'UTF-8', f, '-']).toString() };

const admin = (await login('admin', undefined, 'web')).token;
CID = JSON.parse(Buffer.from(admin.split('.')[1], 'base64url').toString()).cid;
const items = (j) => (Array.isArray(j) ? j : j?.items ?? j?.rows ?? []);
const quotes = items((await G(admin, '/api/quotes')).j), invoices = items((await G(admin, '/api/invoices')).j);
const bills = items((await G(admin, '/api/carrier-bills')).j), certs = items((await G(admin, '/api/certificates')).j);
const idOf = (x) => x?.id ?? x?.quote?.id ?? x?.invoice?.id ?? x?.bill?.id ?? x?.certificate?.id;
const noOf = (x) => x?.no ?? x?.quote?.no ?? x?.invoice?.no ?? x?.bill?.no ?? x?.certificate?.no;
const quote = quotes.find(q => (q.status ?? q.quote?.status) === 'Converted') ?? quotes[0];
const issued = invoices.find(i => (i.status ?? i.invoice?.status) !== 'Draft') ?? invoices[0];
const bill = bills[0], cert = certs[0];
ok(quote && issued && bill && cert, `scenario records: quote ${noOf(quote)}, invoice ${noOf(issued)}, carrier bill ${noOf(bill)}, certificate ${noOf(cert)}`);

async function pdf(tok, path) {
  const r = await fetch(B + path, { headers: { authorization: 'Bearer ' + tok } });
  return { s: r.status, type: r.headers.get('content-type') ?? '', cd: decodeURIComponent(r.headers.get('content-disposition') ?? ''), cache: r.headers.get('cache-control') ?? '', buf: Buffer.from(await r.arrayBuffer()) };
}
const pages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;

// ── company profile: the VAT number and logo are checked; the ZATCA QR needs the VAT number ──────────────────────────
const settings = (await G(admin, '/api/settings/company')).j;
const s0 = settings.settings, prof0 = settings.profile ?? {};
const base = { timeZone: s0.timeZone, currency: s0.currency, locale: s0.locale, volumeUnit: s0.volumeUnit, vatRate: s0.vatRate };
const put = (extra) => call(admin, 'PUT', '/api/settings/company', { ...base, ...extra });
ok((await put({ vatNumber: '123' })).s === 400, 'settings: a VAT number that is not 15 digits starting and ending with 3 is refused (400)');
ok((await put({ logo: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') })).s === 400, 'settings: a logo whose content is not a PNG/JPEG is refused (400)');
await put({ vatNumber: '' });   // start without a VAT number

const audit0 = Number(sql(`select count(*) from audit where action = 'تنزيل PDF رسمي'`));
let downloads = 0;
{
  const r = await pdf(admin, `/api/invoices/${idOf(issued)}/pdf`); downloads++;
  ok(r.s === 200 && r.type.startsWith('application/pdf'), `invoice without a VAT number: ${r.s} ${r.type}`);
  if (pdftotext) { const t = text(r.buf); ok(!/ZATCA/.test(t) && /فاتورة/.test(t), 'invoice without a VAT number: a plain «فاتورة», no ZATCA QR caption'); }
}
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const saved = await put({ vatNumber: '310122393500003', address: 'الجبيل الصناعية — شارع الملك فهد', logo: png });
ok(saved.s === 200 && saved.j?.profile?.vatNumber === '310122393500003' && saved.j?.profile?.logo?.startsWith('data:image/png'), 'settings: VAT number, address and logo saved', saved.j?.profile);

// ── the four documents ─────────────────────────────────────────────────────────────────────────────────────────────
const docs = [['quotes', quote, 'عرض سعر'], ['invoices', issued, 'فاتورة'], ['carrier-bills', bill, 'فاتورة ناقل'], ['certificates', cert, 'مستخلص']];
for (const [kind, rec, label] of docs) {
  const r = await pdf(admin, `/api/${kind}/${idOf(rec)}/pdf`); downloads++;
  const no = noOf(rec);
  ok(r.s === 200 && r.type.startsWith('application/pdf') && r.buf.subarray(0, 5).toString() === '%PDF-', `${kind}: ${r.s} ${r.type}, ${r.buf.length} bytes, ${pages(r.buf)} page(s)`);
  ok(r.cd.includes(`${no}.pdf`) && /[\u0600-\u06FF]/.test(r.cd) && /no-store/.test(r.cache), `${kind}: Arabic file name with the number (${r.cd.split("''").pop()}), not cached`);
  const raw = r.buf.toString('latin1');
  ok(/IBMPlexSansArabic/.test(raw) && /FontFile2/.test(raw), `${kind}: IBM Plex Sans Arabic embedded (subset TrueType), no host font`);
  if (pdftotext) {
    const t = text(r.buf);
    // pdftotext writes the few ligature glyphs of the font (lam-alef, «شر», «لي»…) in reverse order; these words have none
    const words = { quotes: ['عرض سعر', 'موقع التسليم', 'المبلغ'], invoices: ['مبسطة', 'العميل', 'ZATCA'], 'carrier-bills': ['ناقل', 'المبلغ'], certificates: ['مستخلص', 'العقد'] }[kind];
    const miss = [no, ...words, 'صفحة'].filter(w => !t.includes(w));
    ok(miss.length === 0, `${kind}: text extractable: ${no}, ${words.join('، ')}, «صفحة n من m»` + (miss.length ? ` — missing ${miss.join(', ')}` : ''));
  }
}
const drv = (await login('driver1')).token;
for (const [kind, rec] of docs) {
  const r = await pdf(drv, `/api/${kind}/${idOf(rec)}/pdf`);
  ok(r.s === 403, `driver account: ${kind} PDF refused (${r.s})`);
}
const notFound = await pdf(admin, '/api/invoices/00000000-0000-0000-0000-000000000001/pdf');
ok(notFound.s === 404, `unknown invoice → ${notFound.s}`);
const audit1 = Number(sql(`select count(*) from audit where action = 'تنزيل PDF رسمي'`));
ok(audit1 - audit0 === downloads, `audit: one «تنزيل PDF رسمي» row per download (${audit1 - audit0} for ${downloads}; refusals write none)`);
const zDetail = sql(`select detail from audit where action = 'تنزيل PDF رسمي' and entity = 'invoice' order by id desc limit 1`);
ok(/ZATCA/.test(zDetail), `audit detail names the ZATCA QR: ${zDetail}`);

// ── browser: «PDF رسمي» button, «ملف السائق», the allowance drawer ─────────────────────────────────────────────────
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ar-SA', timezoneId: 'Asia/Riyadh', acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(B + '/login');
await page.fill('#u', 'admin'); await page.fill('#p', PASS); await page.click('button.pri');
await page.waitForSelector('#code'); await page.fill('#code', await nextCode('admin')); await page.click('button.pri');
await page.waitForURL(u => !/\/login/.test(u.pathname), { timeout: 20000 });

await page.goto(B + `/quotes/${idOf(quote)}`);
const btn = page.locator('[data-act="doc-pdf"]').first();
await btn.waitFor({ timeout: 15000 });
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), btn.click()]);
const f = join(dir, 'quote.pdf'); await dl.saveAs(f);
ok(dl.suggestedFilename().endsWith(`${noOf(quote)}.pdf`) && readFileSync(f).subarray(0, 5).toString() === '%PDF-', `quote page: «PDF رسمي» downloads ${dl.suggestedFilename()}`);

await page.goto(B + '/master?tab=drivers');
const link = page.locator('[data-driver-link]').first();
await link.waitFor({ timeout: 15000 });
const dname = (await link.innerText()).trim();
await link.click();
await page.waitForURL(/\/drivers\/[0-9a-f-]{36}/, { timeout: 15000 });
await page.waitForLoadState('networkidle').catch(() => {});
const body = await page.locator('main, #root').first().innerText();
const blocks = ['ملف السائق', 'الشاحنات المسندة', 'آخر الرحلات', 'كشف الردود', 'العهدة لدى السائق'].filter(w => !body.includes(w));
ok(body.includes(dname) && blocks.length === 0, `driver name «${dname}» in «البيانات الأساسية» opens «ملف السائق» (trucks, trips, allowances, custody)` + (blocks.length ? ` — missing ${blocks.join(', ')}` : ''));
ok(await page.locator('[data-act="doc-excel"]').count() > 0 && await page.locator('[data-act="doc-print"]').count() > 0, 'driver file: Excel and «طباعة / PDF» buttons');

await page.goto(B + '/allowances');
await page.waitForLoadState('networkidle').catch(() => {});
const row = page.locator('.ds-table tbody tr').first();
if (await row.count()) {
  await row.click({ position: { x: 40, y: 10 } });
  const drawer = page.locator('.ds-drawer');
  await drawer.waitFor({ timeout: 10000 }).catch(() => {});
  const dt = (await drawer.count()) ? await drawer.innerText() : '';
  ok(/رد السائق/.test(dt), 'allowances: a row opens the «رد السائق» drawer');
} else console.log('INFO no allowance rows: drawer not checked');
await browser.close();
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

// restore the company profile as found
const back = await put({ vatNumber: prof0.vatNumber ?? '', address: prof0.address ?? '', ...(prof0.logo ? { logo: prof0.logo } : { removeLogo: true }) });
ok(back.s === 200 && (back.j?.profile?.vatNumber ?? null) === (prof0.vatNumber || null) && !back.j?.profile?.logo === !prof0.logo, `company profile restored (${back.s})`, back.j);
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passes} passed, ${fails} failed`);
