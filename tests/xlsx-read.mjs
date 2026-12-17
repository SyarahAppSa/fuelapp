// Minimal .xlsx reader for tests (no dependencies): unzips with node:zlib and reads the sheet XML.
//   const wb = readXlsx(buffer); wb.sheets → ['العمليات', ...]; wb.rows('العمليات') → [[cell, ...], ...] (numbers as numbers)
import { inflateRawSync } from 'node:zlib';

function unzip(buf) {
  // end of central directory: last 22+ bytes, signature 0x06054b50
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    files[name] = method === 0 ? data : inflateRawSync(data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
const texts = (xml) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>|<(?:\w+:)?t(?:\s[^>]*)?\/>/g)].map(m => unesc(m[1] ?? '')).join('');
const colIndex = (ref) => { let n = 0; for (const c of ref.replace(/\d+/g, '')) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };

export function readXlsx(buf) {
  const f = unzip(Buffer.from(buf));
  const str = (k) => f[k]?.toString('utf8') ?? '';
  const shared = [...str('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m => texts(m[1]));
  const rels = Object.fromEntries([...str('xl/_rels/workbook.xml.rels').matchAll(/<(?:\w+:)?Relationship\b([^>]*)\/?>/g)]
    .map(m => [/Id="([^"]+)"/.exec(m[1])?.[1], /Target="([^"]+)"/.exec(m[1])?.[1]]));
  const sheets = [...str('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>/g)].map(m => ({
    name: unesc(/name="([^"]*)"/.exec(m[1])[1]), target: rels[/r:id="([^"]+)"/.exec(m[1])[1]],
  }));
  function rows(name) {
    const s = sheets.find(x => x.name === name); if (!s) return null;
    const path = s.target.startsWith('/') ? s.target.slice(1) : 'xl/' + s.target.replace(/^\.\//, '');
    const out = [];
    for (const r of str(path).matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const idx = +/\br="(\d+)"/.exec(r[1])[1] - 1; const row = [];
      for (const c of (r[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1])[1], type = /\bt="(\w+)"/.exec(c[1])?.[1], body = c[2] ?? '';
        const v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
        row[colIndex(ref)] = type === 's' ? shared[+v] : type === 'inlineStr' ? texts(body) : type === 'str' || type === 'b' ? unesc(v ?? '') : v == null ? '' : Number(v);
      }
      out[idx] = Array.from(row, x => x ?? '');
    }
    return Array.from(out, x => x ?? []);
  }
  return { sheets: sheets.map(s => s.name), rows };
}

/** Rows as objects keyed by the header row (row 1). */
export function table(wb, name) {
  const r = wb.rows(name); if (!r) return null;
  const [head, ...body] = r;
  return { head, rows: body.filter(x => x.some(v => v !== '')).map(x => Object.fromEntries(head.map((h, i) => [h, x[i] ?? '']))) };
}
