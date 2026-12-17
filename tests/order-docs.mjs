// Test helper: attaches the documents the company requires on a customer order before dispatch (default: «أمر الشراء من العميل»),
// as the order owner does in the order hub. Suites that dispatch new orders call it right after creating the order.
import { B } from './fuauth.mjs';

const pdf = () => new Blob([Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')], { type: 'application/pdf' });

export async function attachRequiredDocs(tok, orderId) {
  const h = { authorization: 'Bearer ' + tok };
  const state = await (await fetch(`${B}/api/orders/${orderId}/documents`, { headers: h })).json();
  for (const m of state.missing ?? []) {
    for (let i = 0; ; i++) {
      const f = new FormData(); f.append('file', pdf(), `${m.code}.pdf`); f.append('code', m.code);
      const r = await fetch(`${B}/api/orders/${orderId}/documents`, { method: 'POST', headers: h, body: f });
      if (r.status === 429 && i < 30) { await new Promise(res => setTimeout(res, 3000)); continue; }
      if (r.status !== 200) throw new Error(`attaching «${m.name}» to order ${orderId} failed: ${r.status} ${await r.text()}`);
      break;
    }
  }
}
