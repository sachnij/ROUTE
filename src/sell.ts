// Selling tickets on ROUTE itself: stock, the buy form on the event page and the buyer's ticket page.
import qrcode from 'qrcode-generator';
import type { EventRow, TicketRow } from './platforms/types.ts';
import { allocate } from './platforms/types.ts';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const money = (p: number) => `£${(p / 100).toFixed(2).replace(/\.00$/, '')}`;
export const HOLD_MINUTES = 35;
export const MAX_PER_ORDER = 10;

// Ticket codes avoid letters that look alike (0 and O, 1 and I).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function ticketCode() {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return 'R' + [...b].map((x) => ALPHABET[x % 32]).join('');
}

export interface StockLine { id: string; name: string; price_pence: number; left: number }

// What is still available on ROUTE: its share of the tickets, less paid orders and unpaid orders still being held.
export async function stockFor(db: D1Database, eventId: string, tickets: TicketRow[], allocation: number | null): Promise<StockLine[]> {
  const used = (await db.prepare(`SELECT oi.ticket_type_id AS id, SUM(oi.qty) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.event_id = ? AND (o.status IN ('paid', 'free') OR (o.status = 'pending' AND o.expires_at > ?)) GROUP BY oi.ticket_type_id`)
    .bind(eventId, Math.floor(Date.now() / 1000)).all<{ id: string; n: number }>()).results;
  const byType = new Map(used.map((u) => [u.id, Number(u.n) || 0]));
  return allocate(tickets, allocation).map((t) => ({ id: t.id, name: t.name, price_pence: t.price_pence, left: Math.max(0, t.quantity - (byType.get(t.id) || 0)) }));
}

export interface BuyForm { qty: Record<string, number>; name: string; email: string; phone: string; marketing: boolean; age_ok: boolean; rep: string; trap: string }

export function parseBuyForm(f: Record<string, string | File | (string | File)[]>): BuyForm {
  const s = (k: string) => { const v = f[k]; return typeof v === 'string' ? v.trim() : ''; };
  const qty: Record<string, number> = {};
  for (const k of Object.keys(f)) if (k.startsWith('q_')) { const n = Math.floor(Number(s(k))); if (n > 0) qty[k.slice(2)] = Math.min(n, MAX_PER_ORDER); }
  return { qty, name: s('name').slice(0, 80), email: s('email').toLowerCase().slice(0, 120), phone: s('phone').slice(0, 30), marketing: s('marketing') === 'yes', age_ok: s('age_ok') === 'yes', rep: s('r').slice(0, 20), trap: s('website') };
}

// Returns a problem to show the buyer, or the lines to charge for.
export function checkOrder(form: BuyForm, stock: StockLine[], minAge: number | null): { error: string } | { lines: (StockLine & { qty: number })[]; total: number } {
  const lines = stock.filter((s) => form.qty[s.id]).map((s) => ({ ...s, qty: form.qty[s.id] }));
  const count = lines.reduce((n, l) => n + l.qty, 0);
  if (!count) return { error: 'Choose how many tickets you want.' };
  if (count > MAX_PER_ORDER) return { error: `You can buy up to ${MAX_PER_ORDER} tickets in one go.` };
  for (const l of lines) if (l.qty > l.left) return { error: l.left ? `Only ${l.left} ${l.name} left.` : `${l.name} has sold out.` };
  if (form.name.length < 2) return { error: 'Add your full name. It goes on the door list.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return { error: 'Enter a valid email address. Your tickets are sent there.' };
  if (minAge && !form.age_ok) return { error: `Confirm everyone on this order is ${minAge} or over.` };
  return { lines, total: lines.reduce((s, l) => s + l.qty * l.price_pence, 0) };
}

export function qrSvg(text: string) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 6, margin: 3, scalable: true }).replace('<svg ', `<svg role="img" aria-label="Ticket code ${text}" `);
}

// The buy form that sits on the public event page. Works without JavaScript.
export function renderBuy(opts: { slug: string; stock: StockLine[]; minAge: number | null; brand: string; rep?: string; testMode: boolean; error?: string; values?: Partial<BuyForm>; ended: boolean }) {
  const { stock, values: v = {} } = opts;
  if (opts.ended) return '<div class="card"><p>Ticket sales for this event have ended.</p></div>';
  const anyLeft = stock.some((s) => s.left > 0);
  if (!anyLeft) return '<div class="card"><h2>Sold out</h2><p class="muted">Every ticket on this page has gone.</p></div>';
  const paid = stock.some((s) => s.price_pence > 0 && s.left > 0);
  const row = (s: StockLine) => {
    const max = Math.min(s.left, MAX_PER_ORDER);
    const chosen = v.qty?.[s.id] || 0;
    const opts = Array.from({ length: max + 1 }, (_, i) => `<option value="${i}"${i === chosen ? ' selected' : ''}>${i}</option>`).join('');
    return `<div class="tt"><div><b>${esc(s.name)}</b><span class="muted">${s.price_pence ? money(s.price_pence) : 'Free'}${s.left && s.left <= 20 ? ` · ${s.left} left` : ''}</span></div>
${s.left ? `<label class="qty"><span class="sr">How many ${esc(s.name)}</span><select name="q_${esc(s.id)}">${opts}</select></label>` : '<span class="pill">Sold out</span>'}</div>`;
  };
  return `<form class="buy card" method="post" action="/e/${esc(opts.slug)}/buy" id="tickets">
<h2>Tickets</h2>
${opts.testMode && paid ? '<p class="test">Test mode. No real money is taken. Use a Stripe test card.</p>' : ''}
${opts.error ? `<p class="err" role="alert">${esc(opts.error)}</p>` : ''}
${stock.map(row).join('')}
<label>Full name<input name="name" autocomplete="name" required maxlength="80" value="${esc(v.name)}"></label>
<label>Email<span class="muted">Your tickets are sent here.</span><input name="email" type="email" autocomplete="email" required maxlength="120" value="${esc(v.email)}"></label>
<label>Mobile<span class="muted">Optional. Only used if there is a problem with your booking.</span><input name="phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(v.phone)}"></label>
${opts.minAge ? `<label class="tick"><input type="checkbox" name="age_ok" value="yes" required${v.age_ok ? ' checked' : ''}><span>Everyone on this order is ${opts.minAge} or over. Bring photo ID.</span></label>` : ''}
<label class="tick"><input type="checkbox" name="marketing" value="yes"${v.marketing ? ' checked' : ''}><span>Send me news about future events from ${esc(opts.brand)}. Optional. You can stop any time.</span></label>
<input type="hidden" name="r" value="${esc(opts.rep || '')}">
<div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
<button class="btn go" type="submit">${paid ? 'Continue to payment' : 'Get tickets'}</button>
<p class="muted small">${paid ? 'Card payment is handled securely by Stripe. ROUTE never sees your card details.' : 'Your tickets appear straight away and are emailed to you.'}</p>
</form>`;
}

export const BUY_CSS = `.buy{display:grid;gap:14px;margin-top:24px}.buy h2{margin:0}
.tt{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #2a2a31}.tt b{display:block}
.buy label{display:grid;gap:6px;font-weight:600;font-size:15px}.buy label .muted{font-weight:400}
.buy input,.buy select{min-height:48px;border-radius:14px;border:1px solid #3a3a43;background:#141418;color:#f4f4f6;padding:0 14px;font:inherit;font-size:16px}
.qty select{min-width:84px}.tick{display:flex!important;grid-template-columns:none;align-items:flex-start;gap:12px!important;font-weight:400!important}
.tick input{min-height:24px;width:24px;height:24px;margin:0;flex:none;accent-color:var(--accent)}
.buy input:focus-visible,.buy select:focus-visible,.btn:focus-visible{outline:3px solid #fff;outline-offset:2px}
.go{border:0;cursor:pointer;justify-content:center;background:var(--accent)!important;color:#fff!important;font:inherit;font-weight:700;font-size:17px}
.err{background:#3a1513;color:#ffb4ab;border-radius:14px;padding:12px 14px;margin:0;font-weight:600}
.test{background:#2e2a12;color:#f5e08a;border-radius:14px;padding:12px 14px;margin:0;font-weight:600}
.pill{border:1px solid #3a3a43;border-radius:99px;padding:6px 12px;font-size:13px;color:#a0a0ab}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.small{font-size:13px}`;

// The buyer's private ticket page.
export function renderOrderPage(o: { event: EventRow & { slug?: string | null }; brand: { name: string; accent: string }; status: string; buyer: string; total: number; tickets: { code: string; ticket_type: string; checked_in: number }[]; testMode: boolean }) {
  const e = o.event;
  const date = new Date(e.starts_at.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const ready = o.status === 'paid' || o.status === 'free';
  const body = ready
    ? `<p class="lead">You're in, ${esc(o.buyer.split(' ')[0])}. Show ${o.tickets.length > 1 ? 'each code' : 'this code'} at the door. A screenshot works too.</p>
${o.tickets.map((t, i) => `<section class="tix"><div class="qr">${qrSvg(t.code)}</div><div><div class="muted">Ticket ${i + 1} of ${o.tickets.length}</div><b>${esc(t.ticket_type)}</b><div class="code">${esc(t.code)}</div>${t.checked_in ? '<div class="used">Already scanned in</div>' : ''}</div></section>`).join('')}
<p class="muted">${o.total ? `Paid ${money(o.total)}${o.testMode ? ' (test mode, no real money taken)' : ''}.` : 'Free tickets.'} Keep this page private. Anyone with the link can use these tickets.</p>`
    : o.status === 'pending'
      ? `<p class="lead">Waiting for Stripe to confirm your payment. This page refreshes by itself.</p><p class="muted">If you closed the payment page without paying, no money has been taken and your tickets were not booked.</p>`
      : `<p class="lead">This order was not completed, so no tickets were booked.</p>${e.slug ? `<a class="btn" href="/e/${esc(e.slug)}">Back to the event</a>` : ''}`;
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">${o.status === 'pending' ? '<meta http-equiv="refresh" content="4">' : ''}
<title>Your tickets · ${esc(e.title)}</title>
<style>:root{--accent:${esc(o.brand.accent)};color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,Inter,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}body{margin:0;background:#0b0b0d;color:#f4f4f6;line-height:1.5}main{max-width:560px;margin:0 auto;padding:40px 20px 64px}
.bar{width:56px;height:5px;border-radius:9px;background:var(--accent);margin-bottom:16px}.brand{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#a0a0ab;font-weight:700}
h1{font-size:clamp(28px,7vw,40px);line-height:1.05;letter-spacing:-.02em;margin:8px 0}.meta{color:#d4d4da}.lead{font-size:18px;margin:24px 0 8px}
.tix{display:grid;grid-template-columns:minmax(0,190px) 1fr;gap:18px;align-items:center;border:1px solid #2a2a31;border-radius:22px;padding:16px;margin-top:16px}
.qr{background:#fff;border-radius:14px;padding:6px;line-height:0}.qr svg{width:100%;height:auto}.code{font-family:ui-monospace,Menlo,monospace;font-size:18px;letter-spacing:.06em;margin-top:6px}
.used{color:#f5e08a;font-weight:600;margin-top:6px}.muted{color:#a0a0ab;font-size:14px}
.btn{display:inline-flex;min-height:52px;align-items:center;padding:0 22px;border-radius:99px;background:#f4f4f6;color:#0b0b0d;text-decoration:none;font-weight:700}
@media (max-width:420px){.tix{grid-template-columns:1fr}.qr{max-width:260px}}</style></head>
<body><main><div class="bar"></div><div class="brand">${esc(o.brand.name)}</div><h1>${esc(e.title)}</h1>
<div class="meta">${esc(date)} · ${esc(e.starts_at.slice(11, 16))}<br>${esc([e.venue_name, e.city].filter(Boolean).join(', '))}</div>
${body}</main></body></html>`;
}
