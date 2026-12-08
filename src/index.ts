import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { PLATFORMS, byId } from './platforms/registry.ts';
import { fixr } from './platforms/fixr.ts';
import { eventbrite } from './platforms/eventbrite.ts';
import { tickettailor } from './platforms/tickettailor.ts';
import type { Adapter, EventRow, ListingRow, TicketRow } from './platforms/types.ts';
import { PlatformError, pence } from './platforms/types.ts';
import { buildPack } from './pack.ts';
import { renderEventPage } from './page.ts';
import { encrypt, decrypt, sha256, randomToken, sixDigitCode, newId, safeEqual } from './security.ts';
import { aggregate } from '../public/js/audience.js';
import { stripe, useStripeBase, keyMode, createCheckout, getCheckout, verifyStripeSignature } from './stripe.ts';
import { stockFor, parseBuyForm, checkOrder, renderBuy, renderOrderPage, ticketCode, HOLD_MINUTES, money, type BuyForm } from './sell.ts';
import { localToUtc } from './platforms/types.ts';
import { normaliseRow, upsertAttendee, upsertPerson, openName, guestCode, marketingAnswer, type DoorRow } from './people.ts';

export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
  ENCRYPTION_KEY: string;
  DEV_SHOW_CODES?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  APP_NAME?: string;
  // Only set to "yes" once Sach has approved taking real payments. Until then only Stripe test keys are accepted.
  PAYMENTS_LIVE?: string;
  STRIPE_API_BASE?: string;
}
type Vars = { userId: string };
type C = Context<{ Bindings: Env; Variables: Vars }>;

export const ADAPTERS: Record<string, Adapter> = { fixr, eventbrite, tickettailor, stripe };

const app = new Hono<{ Bindings: Env; Variables: Vars }>();
const SESSION_COOKIE = 'route_session';
const now = () => Math.floor(Date.now() / 1000);
const bad = (c: C, message: string, status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 = 400) => c.json({ error: message }, status);

app.onError((err, c) => {
  if (err instanceof PlatformError) return c.json({ error: err.message }, 502);
  console.error(err);
  return c.json({ error: 'Something went wrong on our side. Please try again.' }, 500);
});

// ---------------------------------------------------------------- auth

app.post('/api/auth/start', async (c) => {
  const { email } = await c.req.json<{ email?: string }>();
  const e = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return bad(c, 'Enter a valid email address.');
  const existing = await c.env.DB.prepare('SELECT sent_at FROM login_codes WHERE email = ?').bind(e).first<{ sent_at: number }>();
  if (existing && now() - existing.sent_at < 30) return bad(c, 'Please wait a few seconds before asking for another code.', 429);
  const code = sixDigitCode();
  await c.env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`,
  ).bind(e, await sha256(code + c.env.ENCRYPTION_KEY), now() + 600, now()).run();

  if (c.env.RESEND_API_KEY && c.env.EMAIL_FROM) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: c.env.EMAIL_FROM, to: e, subject: `Your ${c.env.APP_NAME || 'ROUTE'} code: ${code}`, text: `Your sign in code is ${code}. It works for 10 minutes. If you did not ask for it, ignore this email.` }),
    });
    if (!res.ok) return bad(c, 'We could not send the email. Please try again.', 502);
    return c.json({ sent: true });
  }
  if (c.env.DEV_SHOW_CODES === 'true') return c.json({ sent: true, dev_code: code });
  return bad(c, 'Email sending is not set up yet.', 500);
});

app.post('/api/auth/verify', async (c) => {
  const { email, code } = await c.req.json<{ email?: string; code?: string }>();
  const e = String(email || '').trim().toLowerCase();
  const row = await c.env.DB.prepare('SELECT * FROM login_codes WHERE email = ?').bind(e).first<{ code_hash: string; expires_at: number; attempts: number }>();
  if (!row || row.expires_at < now()) return bad(c, 'That code has expired. Ask for a new one.');
  if (row.attempts >= 5) return bad(c, 'Too many tries. Ask for a new code.', 429);
  if (!safeEqual(row.code_hash, await sha256(String(code || '').trim() + c.env.ENCRYPTION_KEY))) {
    await c.env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?').bind(e).run();
    return bad(c, 'That code is not right. Check the email and try again.');
  }
  await c.env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(e).run();
  let user = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(e).first<{ id: string }>();
  const isNew = !user;
  if (!user) {
    user = { id: newId('usr') };
    await c.env.DB.prepare('INSERT INTO users (id, email) VALUES (?, ?)').bind(user.id, e).run();
  }
  const token = randomToken();
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), user.id, now() + 60 * 60 * 24 * 30).run();
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
  return c.json({ ok: true, new_user: isNew });
});

app.post('/api/auth/logout', async (c) => {
  const t = getCookie(c, SESSION_COOKIE);
  if (t) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(t)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

// Everything below needs a signed in user, except webhooks and images.
app.use('*', async (c, next) => { useStripeBase(c.env.STRIPE_API_BASE); await next(); });

app.use('/api/*', async (c, next) => {
  const p = new URL(c.req.url).pathname;
  if (p.startsWith('/api/auth/') || p.startsWith('/api/webhooks/') || p.startsWith('/api/images/') || p.startsWith('/api/door/') || p === '/api/platforms') return next();
  const t = getCookie(c, SESSION_COOKIE);
  if (!t) return bad(c, 'Please sign in.', 401);
  const s = await c.env.DB.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').bind(await sha256(t), now()).first<{ user_id: string }>();
  if (!s) return bad(c, 'Please sign in again.', 401);
  c.set('userId', s.user_id);
  return next();
});

// ---------------------------------------------------------------- helpers

async function ownBrand(c: C, brandId: string) {
  return c.env.DB.prepare('SELECT * FROM brands WHERE id = ? AND user_id = ?').bind(brandId, c.get('userId')).first<{ id: string; name: string }>();
}
async function ownEvent(c: C, eventId: string) {
  return c.env.DB.prepare('SELECT e.* FROM events e JOIN brands b ON b.id = e.brand_id WHERE e.id = ? AND b.user_id = ?').bind(eventId, c.get('userId')).first<EventRow & { brand_id: string }>();
}
async function ownListing(c: C, listingId: string) {
  return c.env.DB.prepare('SELECT l.* FROM listings l JOIN events e ON e.id = l.event_id JOIN brands b ON b.id = e.brand_id WHERE l.id = ? AND b.user_id = ?').bind(listingId, c.get('userId')).first<ListingRow>();
}
async function ticketsFor(db: D1Database, eventId: string) {
  return (await db.prepare('SELECT * FROM ticket_types WHERE event_id = ? ORDER BY position').bind(eventId).all<TicketRow>()).results;
}
async function connectionFor(db: D1Database, brandId: string, platform: string) {
  return db.prepare('SELECT * FROM connections WHERE brand_id = ? AND platform = ?').bind(brandId, platform).first<{ id: string; secret_enc: string | null; meta: string; account_label: string; webhook_token_hash: string | null }>();
}
async function adapterInput(c: C, event: EventRow & { brand_id: string }, listing: ListingRow) {
  const conn = await connectionFor(c.env.DB, event.brand_id, listing.platform);
  if (!conn?.secret_enc) throw new PlatformError(listing.platform, `Connect ${byId(listing.platform)?.name} first.`);
  return {
    event, listing, tickets: await ticketsFor(c.env.DB, event.id),
    secret: await decrypt(conn.secret_enc, c.env.ENCRYPTION_KEY),
    connectionMeta: JSON.parse(conn.meta || '{}'), fetch: fetch.bind(globalThis),
  };
}

async function writeAudience(db: D1Database, listingId: string, aud: { gender: Record<string, number>; age: Record<string, number>; area: Record<string, number> }, mode: 'replace' | 'add') {
  const stmts: D1PreparedStatement[] = [];
  if (mode === 'replace') stmts.push(db.prepare('DELETE FROM audience WHERE listing_id = ?').bind(listingId));
  for (const dim of ['gender', 'age', 'area'] as const) {
    for (const [bucket, n] of Object.entries(aud[dim] || {})) {
      if (!n) continue;
      stmts.push(db.prepare(`INSERT INTO audience (listing_id, dimension, bucket, count) VALUES (?, ?, ?, ?)
        ON CONFLICT(listing_id, dimension, bucket) DO UPDATE SET count = ${mode === 'add' ? 'count + excluded.count' : 'excluded.count'}`).bind(listingId, dim, bucket.slice(0, 40), Math.round(n)));
    }
  }
  if (stmts.length) await db.batch(stmts);
}

async function setTotals(db: D1Database, listingId: string, sold: number, gross: number, source: string, mode: 'replace' | 'add') {
  await db.prepare(`INSERT INTO sales_totals (listing_id, tickets_sold, gross_pence, source, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(listing_id) DO UPDATE SET tickets_sold = ${mode === 'add' ? 'tickets_sold + excluded.tickets_sold' : 'excluded.tickets_sold'},
    gross_pence = ${mode === 'add' ? 'gross_pence + excluded.gross_pence' : 'excluded.gross_pence'}, source = excluded.source, updated_at = excluded.updated_at`)
    .bind(listingId, sold, gross, source).run();
}

// Webhook sales that arrived before ROUTE knew which event they belonged to.
async function applyPending(db: D1Database, listing: ListingRow, connectionId: string, key: string) {
  if (!listing.external_id) return;
  const pending = (await db.prepare(`SELECT * FROM webhook_messages WHERE platform = ? AND connection_id = ? AND external_event_id = ? AND applied = 0
      AND kind IN ('ticket_sold', 'ticket_scanned') ORDER BY received_at, rowid`)
    .bind(listing.platform, connectionId, listing.external_id).all<{ message_id: string; kind: string; summary: string }>()).results;
  if (!pending.length) return;
  const ev = await db.prepare('SELECT brand_id FROM events WHERE id = ?').bind(listing.event_id).first<{ brand_id: string }>();
  for (const m of pending) {
    const s = JSON.parse(m.summary);
    if (m.kind === 'ticket_sold') {
      await setTotals(db, listing.id, s.tickets, s.gross_pence, 'webhook', 'add');
      await writeAudience(db, listing.id, s, 'add');
      if (s.promo_code) await creditRep(db, listing, s.promo_code, s.tickets, s.gross_pence);
      if (s.holders_enc && ev) {
        const d = JSON.parse(await decrypt(s.holders_enc, key));
        const [first, ...others] = d.holders as any[];
        await upsertAttendee(db, key, ev.brand_id, listing.event_id, listing.platform,
          normaliseRow({ ...(first || {}), code: d.code, order_ref: d.order_ref, ticket_type: d.ticket_type, admits: d.quantity })!, 'webhook');
        for (const o of others) { const r = normaliseRow(o); if (r) await upsertPerson(db, key, ev.brand_id, r, `${listing.platform} webhook`); }
      }
    } else if (m.kind === 'ticket_scanned' && s.code && s.admitted) {
      await db.prepare(`UPDATE attendees SET checked_in = MAX(checked_in, ?), checked_in_at = COALESCE(checked_in_at, ?), checked_in_by = COALESCE(checked_in_by, ?), updated_ms = ?
        WHERE event_id = ? AND platform = ? AND code = ?`).bind(Math.max(1, s.people_in || 1), clockTime(s.time_in), `${byId(listing.platform)?.name || listing.platform} scanner`, Date.now(), listing.event_id, listing.platform, s.code).run();
    }
    await db.prepare('UPDATE webhook_messages SET applied = 1 WHERE platform = ? AND message_id = ?').bind(listing.platform, m.message_id).run();
  }
}

// A sale made with a rep's code counts towards that rep, whichever app it came from.
async function creditRep(db: D1Database, listing: ListingRow, code: string, tickets: number, gross: number) {
  const rep = await db.prepare('SELECT r.id FROM reps r JOIN events e ON e.brand_id = r.brand_id WHERE e.id = ? AND r.code = ?')
    .bind(listing.event_id, String(code).trim().toUpperCase()).first<{ id: string }>();
  if (!rep) return;
  await db.prepare(`INSERT INTO rep_sales (rep_id, listing_id, tickets, gross_pence) VALUES (?, ?, ?, ?)
    ON CONFLICT(rep_id, listing_id) DO UPDATE SET tickets = tickets + excluded.tickets, gross_pence = gross_pence + excluded.gross_pence`).bind(rep.id, listing.id, tickets, gross).run();
}

const today = () => new Date().toISOString().slice(0, 10);
async function countClick(db: D1Database, eventId: string, target: string, repId: string) {
  await db.prepare(`INSERT INTO clicks (event_id, target, rep_id, day, count) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT(event_id, target, rep_id, day) DO UPDATE SET count = count + 1`).bind(eventId, target, repId, today()).run();
}

function slugify(title: string) {
  const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'event';
  return `${base}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4) || 'x1'}`;
}

function validEvent(body: any): string | null {
  const e = body?.event || {};
  if (!String(e.title || '').trim()) return 'Give the event a name.';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.starts_at || '')) return 'Pick a start date and time.';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.ends_at || '')) return 'Pick an end date and time.';
  if (e.ends_at <= e.starts_at) return 'The event must end after it starts.';
  if (e.last_entry && (e.last_entry < e.starts_at || e.last_entry > e.ends_at)) return 'Last entry must be between the start and end.';
  const t = body?.tickets || [];
  if (!Array.isArray(t) || !t.length) return 'Add at least one ticket type.';
  for (const x of t) {
    if (!String(x.name || '').trim()) return 'Every ticket type needs a name.';
    if (!(Number(x.quantity) > 0)) return `Set how many "${x.name}" tickets there are.`;
    if (!(Number(x.price_pence) >= 0)) return `Set a price for "${x.name}".`;
  }
  return null;
}

function eventValues(e: any) {
  return [String(e.title).trim().slice(0, 200), String(e.description || ''), e.starts_at, e.ends_at, e.last_entry || null, e.timezone || 'Europe/London',
    String(e.venue_name || ''), String(e.address || ''), String(e.city || ''), String(e.postcode || '').toUpperCase(),
    e.capacity ? Number(e.capacity) : null, e.min_age ? Number(e.min_age) : null, String(e.genre || '')];
}

async function saveTickets(db: D1Database, eventId: string, tickets: any[]) {
  await db.batch([
    db.prepare('DELETE FROM ticket_types WHERE event_id = ?').bind(eventId),
    ...tickets.map((t, n) => db.prepare('INSERT INTO ticket_types (id, event_id, name, price_pence, quantity, position) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(newId('tkt'), eventId, String(t.name).trim().slice(0, 100), Math.round(Number(t.price_pence)), Math.round(Number(t.quantity)), n)),
  ]);
}

// ---------------------------------------------------------------- brands and platforms

app.get('/api/platforms', (c) => c.json({ platforms: PLATFORMS }));

app.get('/api/me', async (c) => {
  const user = await c.env.DB.prepare('SELECT id, email, name FROM users WHERE id = ?').bind(c.get('userId')).first();
  const brands = (await c.env.DB.prepare('SELECT id, name, accent FROM brands WHERE user_id = ? ORDER BY created_at').bind(c.get('userId')).all()).results;
  return c.json({ user, brands });
});

app.patch('/api/me', async (c) => {
  const { name } = await c.req.json<{ name?: string }>();
  await c.env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(String(name || '').trim().slice(0, 60) || null, c.get('userId')).run();
  return c.json({ ok: true });
});

app.post('/api/brands', async (c) => {
  const { name, accent } = await c.req.json<{ name?: string; accent?: string }>();
  const n = String(name || '').trim();
  if (!n) return bad(c, 'Give the brand a name.');
  const id = newId('brd');
  const colour = /^#[0-9a-f]{6}$/i.test(accent || '') ? accent : '#5b5bd6';
  await c.env.DB.prepare('INSERT INTO brands (id, user_id, name, accent) VALUES (?, ?, ?, ?)').bind(id, c.get('userId'), n.slice(0, 60), colour).run();
  return c.json({ brand: { id, name: n, accent: colour } });
});

// ---------------------------------------------------------------- connections

app.get('/api/brands/:bid/connections', async (c) => {
  if (!(await ownBrand(c, c.req.param('bid')))) return bad(c, 'Brand not found.', 404);
  const rows = (await c.env.DB.prepare('SELECT id, platform, account_label, meta, webhook_token_hash IS NOT NULL AS has_webhook, created_at FROM connections WHERE brand_id = ?').bind(c.req.param('bid')).all<any>()).results;
  return c.json({ connections: rows.map((r) => {
    const meta = JSON.parse(r.meta || '{}');
    const has: Record<string, boolean> = {};
    for (const k of Object.keys(meta)) if (k.endsWith('_enc')) { has[k.slice(0, -4)] = true; delete meta[k]; }
    return { ...r, meta, has, ...(r.platform === 'stripe' ? { stripe_webhook_url: `${new URL(c.req.url).origin}/api/webhooks/stripe/${r.id}` } : {}) };
  }) });
});

app.post('/api/brands/:bid/connections/:platform', async (c) => {
  const brandId = c.req.param('bid');
  const platform = byId(c.req.param('platform'));
  if (!(await ownBrand(c, brandId))) return bad(c, 'Brand not found.', 404);
  const adapter = platform && ADAPTERS[platform.id];
  if (!platform || !adapter) return bad(c, 'This app does not connect automatically.');
  const fields = await c.req.json<Record<string, string>>();
  const secretField = platform.connect.find((f) => f.secret)!;
  const secret = String(fields[secretField.key] || '').trim();
  if (!secret) return bad(c, `Paste your ${secretField.label}.`);
  if (platform.id === 'stripe') {
    const mode = keyMode(secret);
    if (!mode) return bad(c, 'That does not look like a Stripe secret key. It starts sk_test_ or rk_test_.');
    if (mode === 'live' && c.env.PAYMENTS_LIVE !== 'yes') return bad(c, 'Live Stripe keys are switched off for now. Use a test key (sk_test_) until real payments are approved.');
  }
  let verified;
  try { verified = await adapter.verify(secret, fetch.bind(globalThis)); }
  catch (err) {
    const status = err instanceof PlatformError ? err.status : undefined;
    return bad(c, status === 401 || status === 403 ? `${platform.name} did not accept that key. Check it and try again.` : (err as Error).message);
  }
  const meta: Record<string, unknown> = { ...(verified.meta || {}) };
  for (const f of platform.connect.filter((f) => !f.secret)) if (fields[f.key]) meta[f.key] = String(fields[f.key]).trim();
  for (const f of platform.connect.filter((f) => f.secret && f !== secretField)) if (fields[f.key]) meta[`${f.key}_enc`] = await encrypt(String(fields[f.key]).trim(), c.env.ENCRYPTION_KEY);
  let webhookToken: string | undefined;
  if (platform.sales.includes('webhook')) webhookToken = randomToken(24);
  const id = newId('con');
  await c.env.DB.prepare(`INSERT INTO connections (id, brand_id, platform, account_label, secret_enc, webhook_token_hash, meta) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(brand_id, platform) DO UPDATE SET account_label = excluded.account_label, secret_enc = excluded.secret_enc,
    webhook_token_hash = COALESCE(excluded.webhook_token_hash, connections.webhook_token_hash), meta = excluded.meta`)
    .bind(id, brandId, platform.id, verified.label, await encrypt(secret, c.env.ENCRYPTION_KEY), webhookToken ? await sha256(webhookToken) : null, JSON.stringify(meta)).run();
  const saved = await connectionFor(c.env.DB, brandId, platform.id);
  const origin = new URL(c.req.url).origin;
  return c.json({
    connection: { platform: platform.id, account_label: verified.label, meta },
    // Shown once. ROUTE only keeps a hash of it.
    ...(platform.id === 'stripe' ? { stripe_webhook_url: `${origin}/api/webhooks/stripe/${saved!.id}` } : {}),
    ...(webhookToken ? { webhook: { url: `${origin}/api/webhooks/${platform.id}/${saved!.id}`, token: webhookToken } } : {}),
  });
});

app.patch('/api/brands/:bid/connections/:platform', async (c) => {
  if (!(await ownBrand(c, c.req.param('bid')))) return bad(c, 'Brand not found.', 404);
  const conn = await connectionFor(c.env.DB, c.req.param('bid'), c.req.param('platform'));
  if (!conn) return bad(c, 'Not connected.', 404);
  const platform = byId(c.req.param('platform'))!;
  const body = await c.req.json<Record<string, string>>();
  const meta = JSON.parse(conn.meta || '{}');
  for (const f of platform.connect.filter((f) => !f.secret)) if (f.key in body) meta[f.key] = String(body[f.key]).trim();
  const primary = platform.connect.find((f) => f.secret);
  for (const f of platform.connect.filter((f) => f.secret && f !== primary)) {
    if (!(f.key in body)) continue;
    const v = String(body[f.key]).trim();
    if (v) meta[`${f.key}_enc`] = await encrypt(v, c.env.ENCRYPTION_KEY); else delete meta[`${f.key}_enc`];
  }
  await c.env.DB.prepare('UPDATE connections SET meta = ? WHERE id = ?').bind(JSON.stringify(meta), conn.id).run();
  for (const k of Object.keys(meta)) if (k.endsWith('_enc')) delete meta[k];
  return c.json({ ok: true, meta });
});

app.delete('/api/brands/:bid/connections/:platform', async (c) => {
  if (!(await ownBrand(c, c.req.param('bid')))) return bad(c, 'Brand not found.', 404);
  await c.env.DB.prepare('DELETE FROM connections WHERE brand_id = ? AND platform = ?').bind(c.req.param('bid'), c.req.param('platform')).run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- events

app.get('/api/brands/:bid/dashboard', async (c) => {
  const bid = c.req.param('bid');
  if (!(await ownBrand(c, bid))) return bad(c, 'Brand not found.', 404);
  const events = (await c.env.DB.prepare(`SELECT e.id, e.title, e.starts_at, e.venue_name, e.city, e.status, e.image_key,
      (SELECT COALESCE(SUM(quantity), 0) FROM ticket_types t WHERE t.event_id = e.id) AS total_tickets
    FROM events e WHERE e.brand_id = ? ORDER BY e.starts_at`).bind(bid).all<any>()).results;
  const listings = (await c.env.DB.prepare(`SELECT l.event_id, l.platform, l.status, s.tickets_sold, s.gross_pence, s.updated_at AS sales_updated
    FROM listings l JOIN events e ON e.id = l.event_id LEFT JOIN sales_totals s ON s.listing_id = l.id WHERE e.brand_id = ?`).bind(bid).all<any>()).results;
  const conns = (await c.env.DB.prepare('SELECT platform FROM connections WHERE brand_id = ?').bind(bid).all<{ platform: string }>()).results;
  for (const e of events) {
    e.listings = listings.filter((l) => l.event_id === e.id);
    e.sold = e.listings.reduce((s: number, l: any) => s + (l.tickets_sold || 0), 0);
    e.gross_pence = e.listings.reduce((s: number, l: any) => s + (l.gross_pence || 0), 0);
    e.has_sales_data = e.listings.some((l: any) => l.sales_updated);
  }
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = events.filter((e) => e.starts_at.slice(0, 10) >= today && e.status !== 'cancelled');
  const isLive = (l: any) => ['live', 'posted', 'needs_update'].includes(l.status);
  return c.json({
    stats: {
      events_live: upcoming.filter((e) => e.listings.some(isLive)).length,
      apps_connected: conns.length,
      tickets_sold: upcoming.reduce((s, e) => s + e.sold, 0),
      gross_pence: upcoming.reduce((s, e) => s + e.gross_pence, 0),
      sales_sources: [...new Set(listings.filter((l) => l.sales_updated).map((l) => l.platform))],
      to_post: listings.filter((l) => ['to_post', 'needs_update', 'failed'].includes(l.status)).length,
    },
    events,
  });
});

app.post('/api/brands/:bid/events', async (c) => {
  const bid = c.req.param('bid');
  if (!(await ownBrand(c, bid))) return bad(c, 'Brand not found.', 404);
  const body = await c.req.json<any>();
  const problem = validEvent(body);
  if (problem) return bad(c, problem);
  const id = newId('evt');
  await c.env.DB.prepare(`INSERT INTO events (id, brand_id, title, description, starts_at, ends_at, last_entry, timezone, venue_name, address, city, postcode, capacity, min_age, genre, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')`).bind(id, bid, ...eventValues(body.event)).run();
  await saveTickets(c.env.DB, id, body.tickets);
  for (const p of body.platforms || []) {
    if (!byId(p.platform)) continue;
    await c.env.DB.prepare('INSERT INTO listings (id, event_id, platform, allocation) VALUES (?, ?, ?, ?)')
      .bind(newId('lst'), id, p.platform, p.allocation ? Number(p.allocation) : null).run();
  }
  return c.json({ id });
});

app.get('/api/events/:id', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const tickets = await ticketsFor(c.env.DB, event.id);
  const listings = (await c.env.DB.prepare(`SELECT l.*, s.tickets_sold, s.gross_pence, s.source AS sales_source, s.updated_at AS sales_updated
    FROM listings l LEFT JOIN sales_totals s ON s.listing_id = l.id WHERE l.event_id = ? ORDER BY l.platform`).bind(event.id).all<any>()).results;
  const aud = (await c.env.DB.prepare('SELECT a.listing_id, a.dimension, a.bucket, a.count FROM audience a JOIN listings l ON l.id = a.listing_id WHERE l.event_id = ?').bind(event.id).all<any>()).results;
  const combined: Record<string, Record<string, number>> = { gender: {}, age: {}, area: {} };
  for (const a of aud) combined[a.dimension][a.bucket] = (combined[a.dimension][a.bucket] || 0) + a.count;
  const conns = (await c.env.DB.prepare('SELECT platform, account_label FROM connections WHERE brand_id = ?').bind(event.brand_id).all<any>()).results;
  const clicks = (await c.env.DB.prepare('SELECT target, rep_id, SUM(count) AS n FROM clicks WHERE event_id = ? GROUP BY target, rep_id').bind(event.id).all<{ target: string; rep_id: string; n: number }>()).results;
  const reps = (await c.env.DB.prepare(`SELECT r.id, r.name, r.code,
      COALESCE((SELECT SUM(tickets) FROM rep_sales s JOIN listings l ON l.id = s.listing_id WHERE s.rep_id = r.id AND l.event_id = ?), 0) AS tickets,
      COALESCE((SELECT SUM(gross_pence) FROM rep_sales s JOIN listings l ON l.id = s.listing_id WHERE s.rep_id = r.id AND l.event_id = ?), 0) AS gross_pence
    FROM reps r WHERE r.brand_id = ? ORDER BY r.name`).bind(event.id, event.id, event.brand_id).all<any>()).results;
  for (const r of reps) {
    r.views = clicks.filter((k) => k.rep_id === r.id && k.target === 'page').reduce((a, k) => a + k.n, 0);
    r.clicks = clicks.filter((k) => k.rep_id === r.id && k.target !== 'page').reduce((a, k) => a + k.n, 0);
  }
  const byTarget: Record<string, number> = {};
  for (const k of clicks) byTarget[k.target] = (byTarget[k.target] || 0) + k.n;
  return c.json({
    event, tickets,
    page: { slug: (event as any).slug, live: !!(event as any).page_live, views: byTarget.page || 0, clicks: Object.fromEntries(Object.entries(byTarget).filter(([k]) => k !== 'page')) },
    reps,
    listings: listings.map((l) => ({ ...l, meta: undefined, audience_sources: [...new Set(aud.filter((a) => a.listing_id === l.id).map((a) => a.dimension))] })),
    audience: combined,
    audience_from: [...new Set(aud.map((a) => listings.find((l) => l.id === a.listing_id)?.platform))],
    connections: conns,
  });
});

app.put('/api/events/:id', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const body = await c.req.json<any>();
  const problem = validEvent(body);
  if (problem) return bad(c, problem);
  await c.env.DB.prepare(`UPDATE events SET title = ?, description = ?, starts_at = ?, ends_at = ?, last_entry = ?, timezone = ?, venue_name = ?, address = ?, city = ?, postcode = ?,
    capacity = ?, min_age = ?, genre = ?, updated_at = datetime('now') WHERE id = ?`).bind(...eventValues(body.event), event.id).run();
  await saveTickets(c.env.DB, event.id, body.tickets);

  // Edit once, update everywhere.
  const fresh = (await ownEvent(c, event.id))!;
  const listings = (await c.env.DB.prepare('SELECT * FROM listings WHERE event_id = ?').bind(event.id).all<ListingRow>()).results;
  const results: { platform: string; result: string }[] = [];
  for (const l of listings) {
    if (!['live', 'posted'].includes(l.status)) continue;
    if (l.platform === 'route') { results.push({ platform: 'route', result: 'updated' }); continue; }
    const adapter = ADAPTERS[l.platform];
    if (adapter?.update && l.external_id) {
      try {
        await adapter.update(await adapterInput(c, fresh, l));
        results.push({ platform: l.platform, result: 'updated' });
      } catch (err) {
        await c.env.DB.prepare("UPDATE listings SET status = 'needs_update', error = ?, updated_at = datetime('now') WHERE id = ?").bind((err as Error).message, l.id).run();
        results.push({ platform: l.platform, result: 'failed' });
      }
    } else {
      await c.env.DB.prepare("UPDATE listings SET status = 'needs_update', updated_at = datetime('now') WHERE id = ?").bind(l.id).run();
      results.push({ platform: l.platform, result: 'needs_update' });
    }
  }
  return c.json({ ok: true, results });
});

app.post('/api/events/:id/listings', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const { platform, allocation } = await c.req.json<{ platform: string; allocation?: number }>();
  if (!byId(platform)) return bad(c, 'Unknown app.');
  await c.env.DB.prepare('INSERT INTO listings (id, event_id, platform, allocation) VALUES (?, ?, ?, ?) ON CONFLICT(event_id, platform) DO NOTHING')
    .bind(newId('lst'), event.id, platform, allocation || null).run();
  return c.json({ ok: true });
});

app.post('/api/events/:id/publish', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const { platforms } = await c.req.json<{ platforms?: string[] }>().catch(() => ({ platforms: undefined }));
  const listings = (await c.env.DB.prepare('SELECT * FROM listings WHERE event_id = ?').bind(event.id).all<ListingRow>()).results
    .filter((l) => !platforms || platforms.includes(l.platform));
  const results: { platform: string; status: string; error?: string; url?: string | null }[] = [];
  for (const l of listings) {
    if (['live', 'posted', 'cancelled'].includes(l.status)) { results.push({ platform: l.platform, status: l.status }); continue; }
    if (l.platform === 'route') { results.push(await publishOnRoute(c, event, l)); continue; }
    const adapter = ADAPTERS[l.platform];
    if (!adapter) {
      await c.env.DB.prepare("UPDATE listings SET status = 'to_post', updated_at = datetime('now') WHERE id = ?").bind(l.id).run();
      results.push({ platform: l.platform, status: 'to_post' });
      continue;
    }
    try {
      const input = await adapterInput(c, event, l);
      const r = await adapter.publish(input);
      await c.env.DB.prepare("UPDATE listings SET status = ?, external_id = ?, external_url = ?, error = NULL, meta = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(r.status, r.external_id, r.external_url || null, JSON.stringify(r.meta || {}), l.id).run();
      const conn = await connectionFor(c.env.DB, event.brand_id, l.platform);
      if (conn) await applyPending(c.env.DB, { ...l, external_id: r.external_id }, conn.id, c.env.ENCRYPTION_KEY);
      results.push({ platform: l.platform, status: r.status, url: r.external_url });
    } catch (err) {
      const msg = (err as Error).message;
      await c.env.DB.prepare("UPDATE listings SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?").bind(msg, l.id).run();
      results.push({ platform: l.platform, status: 'failed', error: msg });
    }
  }
  return c.json({ results });
});

app.post('/api/events/:id/cancel', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const listings = (await c.env.DB.prepare('SELECT * FROM listings WHERE event_id = ?').bind(event.id).all<ListingRow>()).results;
  const results: { platform: string; result: string }[] = [];
  for (const l of listings) {
    const adapter = ADAPTERS[l.platform];
    if (l.platform === 'route') { await c.env.DB.prepare("UPDATE listings SET status = 'cancelled' WHERE id = ?").bind(l.id).run(); results.push({ platform: 'route', result: 'cancelled' }); continue; }
    if (l.status === 'live' && adapter?.cancel && l.external_id) {
      try { await adapter.cancel(await adapterInput(c, event, l)); await c.env.DB.prepare("UPDATE listings SET status = 'cancelled' WHERE id = ?").bind(l.id).run(); results.push({ platform: l.platform, result: 'cancelled' }); }
      catch (err) { await c.env.DB.prepare("UPDATE listings SET status = 'needs_update', error = ? WHERE id = ?").bind((err as Error).message, l.id).run(); results.push({ platform: l.platform, result: 'failed' }); }
    } else if (['live', 'posted'].includes(l.status)) {
      await c.env.DB.prepare("UPDATE listings SET status = 'needs_update', error = 'Cancel this event on the app itself.' WHERE id = ?").bind(l.id).run();
      results.push({ platform: l.platform, result: 'needs_update' });
    } else {
      await c.env.DB.prepare("UPDATE listings SET status = 'cancelled' WHERE id = ?").bind(l.id).run();
    }
  }
  await c.env.DB.prepare("UPDATE events SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").bind(event.id).run();
  return c.json({ ok: true, results });
});

// Mark a hand posted listing as done, link an existing event, or change allocation.
app.patch('/api/listings/:id', async (c) => {
  const l = await ownListing(c, c.req.param('id'));
  if (!l) return bad(c, 'Not found.', 404);
  const b = await c.req.json<{ status?: string; external_url?: string; external_id?: string; allocation?: number | null }>();
  const allowed = ['posted', 'to_post', 'not_started', 'live'];
  if (b.status && !allowed.includes(b.status)) return bad(c, 'Unknown status.');
  if (b.external_url && !/^https?:\/\//.test(b.external_url)) return bad(c, 'Paste the full link, starting with https://');
  await c.env.DB.prepare(`UPDATE listings SET status = COALESCE(?, status), external_url = COALESCE(?, external_url), external_id = COALESCE(?, external_id),
    allocation = CASE WHEN ? THEN ? ELSE allocation END, error = CASE WHEN ? IS NOT NULL THEN NULL ELSE error END, updated_at = datetime('now') WHERE id = ?`)
    .bind(b.status || null, b.external_url || null, b.external_id || null, 'allocation' in b ? 1 : 0, b.allocation ?? null, b.status || null, l.id).run();
  if (b.external_id) {
    const ev = (await c.env.DB.prepare('SELECT brand_id FROM events WHERE id = ?').bind(l.event_id).first<{ brand_id: string }>())!;
    const conn = await connectionFor(c.env.DB, ev.brand_id, l.platform);
    if (conn) await applyPending(c.env.DB, { ...l, external_id: b.external_id }, conn.id, c.env.ENCRYPTION_KEY);
  }
  return c.json({ ok: true });
});

app.delete('/api/listings/:id', async (c) => {
  const l = await ownListing(c, c.req.param('id'));
  if (!l) return bad(c, 'Not found.', 404);
  if (l.status === 'live') return bad(c, 'This event is live on the app. Cancel it there first.', 409);
  await c.env.DB.prepare('DELETE FROM listings WHERE id = ?').bind(l.id).run();
  return c.json({ ok: true });
});

app.post('/api/listings/:id/refresh', async (c) => {
  const l = await ownListing(c, c.req.param('id'));
  if (!l) return bad(c, 'Not found.', 404);
  const adapter = ADAPTERS[l.platform];
  if (!adapter || !l.external_id) return bad(c, 'Sales for this app come from a file upload.');
  const event = (await ownEvent(c, l.event_id))!;
  const r = await adapter.sales(await adapterInput(c, event, l));
  await setTotals(c.env.DB, l.id, r.tickets_sold, r.gross_pence, 'api', 'replace');
  if (r.audience) await writeAudience(c.env.DB, l.id, r.audience, 'replace');
  return c.json({ ok: true, ...r });
});

// The browser reads the CSV and sends only totals, so buyer details never reach ROUTE.
app.post('/api/listings/:id/import', async (c) => {
  const l = await ownListing(c, c.req.param('id'));
  if (!l) return bad(c, 'Not found.', 404);
  const b = await c.req.json<{ tickets: number; gross_pence: number; gender?: Record<string, number>; age?: Record<string, number>; area?: Record<string, number> }>();
  if (!(b.tickets >= 0)) return bad(c, 'That file had no ticket rows.');
  await setTotals(c.env.DB, l.id, Math.round(b.tickets), Math.round(b.gross_pence || 0), 'csv', 'replace');
  await writeAudience(c.env.DB, l.id, { gender: b.gender || {}, age: b.age || {}, area: b.area || {} }, 'replace');
  if (l.status === 'to_post' || l.status === 'not_started') await c.env.DB.prepare("UPDATE listings SET status = 'posted' WHERE id = ?").bind(l.id).run();
  return c.json({ ok: true });
});

app.get('/api/events/:id/pack/:platform', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const listings = (await c.env.DB.prepare('SELECT * FROM listings WHERE event_id = ?').bind(event.id).all<ListingRow>()).results;
  const listing = listings.find((l) => l.platform === c.req.param('platform')) || null;
  const links = listings.filter((l) => l.external_url && ['live', 'posted'].includes(l.status) && byId(l.platform)?.kind === 'ticketing' && l.platform !== 'route')
    .map((l) => ({ name: byId(l.platform)!.name, url: l.external_url! }));
  const ev = event as any;
  if (ev.page_live && ev.slug) links.unshift({ name: listings.some((l) => l.platform === 'route' && l.status === 'live') ? 'Tickets' : 'All ticket options', url: `${new URL(c.req.url).origin}/e/${ev.slug}` });
  return c.json(buildPack(c.req.param('platform'), event, await ticketsFor(c.env.DB, event.id), listing, links));
});

// ---------------------------------------------------------------- public page and reps

app.post('/api/events/:id/page', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const { live } = await c.req.json<{ live: boolean }>();
  let slug = (event as any).slug as string | null;
  if (!slug) slug = slugify(event.title);
  await c.env.DB.prepare('UPDATE events SET slug = ?, page_live = ? WHERE id = ?').bind(slug, live ? 1 : 0, event.id).run();
  return c.json({ slug, live: !!live });
});

app.get('/api/brands/:bid/reps', async (c) => {
  if (!(await ownBrand(c, c.req.param('bid')))) return bad(c, 'Brand not found.', 404);
  return c.json({ reps: (await c.env.DB.prepare('SELECT id, name, code FROM reps WHERE brand_id = ? ORDER BY name').bind(c.req.param('bid')).all()).results });
});

app.post('/api/brands/:bid/reps', async (c) => {
  if (!(await ownBrand(c, c.req.param('bid')))) return bad(c, 'Brand not found.', 404);
  const { name, code } = await c.req.json<{ name?: string; code?: string }>();
  const n = String(name || '').trim();
  const cd = String(code || n.split(/\s+/)[0] || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  if (!n) return bad(c, 'Add the rep\'s name.');
  if (cd.length < 3) return bad(c, 'The code needs at least 3 letters or numbers.');
  const id = newId('rep');
  const res = await c.env.DB.prepare('INSERT INTO reps (id, brand_id, name, code) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(id, c.req.param('bid'), n.slice(0, 60), cd).run();
  if (!res.meta.changes) return bad(c, `The code ${cd} is already used by another rep.`, 409);
  return c.json({ rep: { id, name: n, code: cd } });
});

app.delete('/api/reps/:id', async (c) => {
  const rep = await c.env.DB.prepare('SELECT r.id FROM reps r JOIN brands b ON b.id = r.brand_id WHERE r.id = ? AND b.user_id = ?').bind(c.req.param('id'), c.get('userId')).first();
  if (!rep) return bad(c, 'Not found.', 404);
  await c.env.DB.prepare('DELETE FROM reps WHERE id = ?').bind(c.req.param('id')).run();
  return c.json({ ok: true });
});

type PublicEvent = EventRow & { slug: string; brand_id: string; brand_name: string; brand_accent: string };
async function publicEvent(db: D1Database, slug: string) {
  return db.prepare(`SELECT e.*, b.name AS brand_name, b.accent AS brand_accent FROM events e JOIN brands b ON b.id = e.brand_id WHERE e.slug = ? AND e.page_live = 1`)
    .bind(slug).first<EventRow & { slug: string; brand_id: string; brand_name: string; brand_accent: string }>();
}
async function repFor(db: D1Database, brandId: string, code: string | undefined) {
  if (!code) return null;
  return db.prepare('SELECT id, code FROM reps WHERE brand_id = ? AND code = ?').bind(brandId, code.toUpperCase().replace(/[^A-Z0-9]/g, '')).first<{ id: string; code: string }>();
}

app.get('/e/:slug', async (c) => {
  const e = await publicEvent(c.env.DB, c.req.param('slug'));
  if (!e) return c.html('<!doctype html><meta name="viewport" content="width=device-width"><title>Not found</title><body style="font-family:system-ui;padding:40px">This event page is not available.</body>', 404);
  const rep = await repFor(c.env.DB, e.brand_id, c.req.query('r'));
  const listings = (await c.env.DB.prepare("SELECT platform, external_url FROM listings WHERE event_id = ? AND status IN ('live', 'posted', 'needs_update') AND external_url IS NOT NULL").bind(e.id).all<{ platform: string; external_url: string }>()).results;
  c.executionCtx.waitUntil(countClick(c.env.DB, e.id, 'page', rep?.id || ''));
  const sells = await c.env.DB.prepare("SELECT 1 FROM listings WHERE event_id = ? AND platform = 'route' AND status = 'live'").bind(e.id).first();
  return c.html(await eventPage(c, e, listings, rep?.code), 200, { 'Cache-Control': sells ? 'no-store' : 'public, max-age=60' });
});

async function eventPage(c: C, e: PublicEvent, listings: { platform: string; external_url: string }[], rep?: string, form?: { error: string; values: Partial<BuyForm> }) {
  const links = listings.filter((l) => byId(l.platform)?.kind === 'ticketing' && l.platform !== 'route').map((l) => ({ platform: l.platform, name: byId(l.platform)!.name, url: l.external_url }));
  const tickets = await ticketsFor(c.env.DB, e.id);
  const route = await c.env.DB.prepare("SELECT * FROM listings WHERE event_id = ? AND platform = 'route' AND status = 'live'").bind(e.id).first<ListingRow>();
  let sell: string | undefined;
  if (route) {
    const conn = await connectionFor(c.env.DB, e.brand_id, 'stripe');
    sell = renderBuy({ slug: e.slug, stock: await stockFor(c.env.DB, e.id, tickets, route.allocation), minAge: e.min_age, brand: e.brand_name, rep,
      testMode: !conn || JSON.parse(conn.meta || '{}').mode !== 'live', ended: salesEnded(e), error: form?.error, values: form?.values });
  }
  return renderEventPage({ event: e, tickets, links, brand: { name: e.brand_name, accent: e.brand_accent }, origin: new URL(c.req.url).origin, rep, sell });
}

const salesEnded = (e: EventRow) => localToUtc(e.ends_at, e.timezone).getTime() < Date.now();

// ---------------------------------------------------------------- selling on ROUTE

async function publishOnRoute(c: C, event: EventRow & { brand_id: string }, l: ListingRow) {
  const db = c.env.DB;
  const tickets = await ticketsFor(db, event.id);
  const paid = tickets.some((t) => t.price_pence > 0);
  const stripeConn = paid ? await connectionFor(db, event.brand_id, 'stripe') : null;
  if (paid && !stripeConn) {
    const msg = 'Connect Stripe on the Connections page to sell paid tickets on ROUTE. Free tickets work without it.';
    await db.prepare("UPDATE listings SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?").bind(msg, l.id).run();
    return { platform: 'route', status: 'failed', error: msg };
  }
  let slug = (event as any).slug as string | null;
  if (!slug) slug = slugify(event.title);
  await db.prepare('UPDATE events SET slug = ?, page_live = 1 WHERE id = ?').bind(slug, event.id).run();
  const url = `${new URL(c.req.url).origin}/e/${slug}`;
  await db.prepare("UPDATE listings SET status = 'live', external_id = ?, external_url = ?, error = NULL, updated_at = datetime('now') WHERE id = ?").bind(event.id, url, l.id).run();
  return { platform: 'route', status: 'live', url };
}

async function stripeKey(c: C, brandId: string) {
  const conn = await connectionFor(c.env.DB, brandId, 'stripe');
  if (!conn?.secret_enc) return null;
  const key = await decrypt(conn.secret_enc, c.env.ENCRYPTION_KEY);
  if (keyMode(key) === 'live' && c.env.PAYMENTS_LIVE !== 'yes') return null;
  return { key, conn };
}

app.post('/e/:slug/buy', async (c) => {
  const e = await publicEvent(c.env.DB, c.req.param('slug'));
  if (!e) return c.redirect('/', 303);
  const db = c.env.DB;
  const route = await db.prepare("SELECT * FROM listings WHERE event_id = ? AND platform = 'route' AND status = 'live'").bind(e.id).first<ListingRow>();
  const listings = (await db.prepare("SELECT platform, external_url FROM listings WHERE event_id = ? AND status IN ('live', 'posted', 'needs_update') AND external_url IS NOT NULL").bind(e.id).all<{ platform: string; external_url: string }>()).results;
  const form = parseBuyForm(await c.req.parseBody());
  const again = async (error: string, status = 400) => c.html(await eventPage(c, e, listings, form.rep, { error, values: form }), status as 400, { 'Cache-Control': 'no-store' });
  if (!route || e.status === 'cancelled') return again('Tickets are not on sale here.');
  if (form.trap) return c.redirect(`/e/${e.slug}`, 303);
  if (salesEnded(e)) return again('Ticket sales for this event have ended.');
  const tickets = await ticketsFor(db, e.id);
  const checked = checkOrder(form, await stockFor(db, e.id, tickets, route.allocation), e.min_age);
  if ('error' in checked) return again(checked.error);

  const paying = checked.total > 0 ? await stripeKey(c, e.brand_id) : null;
  if (checked.total > 0 && !paying) return again('Card payments are not set up for this event yet. Please try again later.', 503);

  const orderId = newId('ord');
  const token = randomToken(24);
  const key = c.env.ENCRYPTION_KEY;
  const rep = await repFor(db, e.brand_id, form.rep);
  const expires = now() + HOLD_MINUTES * 60;
  await db.batch([
    db.prepare(`INSERT INTO orders (id, token_hash, token_enc, event_id, brand_id, status, name_enc, email_enc, phone_enc, marketing, rep_code, total_pence, expires_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`)
      .bind(orderId, await sha256(token), await encrypt(token, key), e.id, e.brand_id, await encrypt(form.name, key), await encrypt(form.email, key),
        form.phone ? await encrypt(form.phone, key) : null, form.marketing ? 1 : 0, rep?.code || null, checked.total, expires),
    ...checked.lines.map((l) => db.prepare('INSERT INTO order_items (order_id, ticket_type_id, name, qty, price_pence) VALUES (?, ?, ?, ?, ?)').bind(orderId, l.id, l.name, l.qty, l.price_pence)),
  ]);
  // Two people can press buy for the last tickets at the same moment. Check again now this order is holding its tickets.
  const after = await stockFor(db, e.id, tickets, route.allocation);
  const short = checked.lines.find((l) => (after.find((s) => s.id === l.id)?.left ?? 0) < 0);
  if (short) {
    await db.prepare("UPDATE orders SET status = 'rejected' WHERE id = ?").bind(orderId).run();
    return again(`Sorry, ${short.name} sold out while you were booking.`, 409);
  }

  const origin = new URL(c.req.url).origin;
  if (!paying) {
    await finaliseOrder(c.env, orderId, 'free', origin);
    return c.redirect(`/o/${token}`, 303);
  }
  try {
    const session = await createCheckout(paying.key, {
      orderId, email: form.email, lines: checked.lines.map((l) => ({ name: `${l.name} · ${e.title}`, unit_pence: l.price_pence, qty: l.qty })),
      successUrl: `${origin}/o/${token}`, cancelUrl: `${origin}/e/${e.slug}${rep ? `?r=${rep.code}` : ''}`,
      expiresAt: now() + 31 * 60, description: `${e.title} tickets`,
    });
    await db.prepare('UPDATE orders SET stripe_session_id = ?, stripe_url = ? WHERE id = ?').bind(session.id, session.url, orderId).run();
    return c.redirect(session.url, 303);
  } catch (err) {
    await db.prepare("UPDATE orders SET status = 'rejected' WHERE id = ?").bind(orderId).run();
    console.error('stripe checkout failed', (err as Error).message);
    return again('We could not start the payment. Nothing has been charged. Please try again.', 502);
  }
});

// Turns a paid or free order into tickets: door list, People, sales figures and rep credit. Safe to run twice.
async function finaliseOrder(env: Env, orderId: string, status: 'paid' | 'free', origin: string) {
  const db = env.DB;
  const key = env.ENCRYPTION_KEY;
  const claimed = await db.prepare("UPDATE orders SET status = ?, paid_at = datetime('now') WHERE id = ? AND status = 'pending'").bind(status, orderId).run();
  if (!claimed.meta.changes) return false;
  const o = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<any>();
  const items = (await db.prepare('SELECT * FROM order_items WHERE order_id = ?').bind(orderId).all<{ name: string; qty: number; price_pence: number }>()).results;
  const listing = await db.prepare("SELECT * FROM listings WHERE event_id = ? AND platform = 'route'").bind(o.event_id).first<ListingRow>();
  const name = await openName(o.name_enc, key);
  const email = await openName(o.email_enc, key);
  const phone = await openName(o.phone_enc, key);
  let count = 0;
  for (const it of items) for (let i = 0; i < it.qty; i++) {
    await upsertAttendee(db, key, o.brand_id, o.event_id, 'route', { code: ticketCode(), name, email, phone, ticket_type: it.name, admits: 1, order_ref: orderId, marketing: o.marketing ? true : false }, 'sale');
    count++;
  }
  if (listing) {
    await setTotals(db, listing.id, count, o.total_pence, 'api', 'add');
    if (o.rep_code) await creditRep(db, listing, o.rep_code, count, o.total_pence);
  }
  if (env.RESEND_API_KEY && env.EMAIL_FROM && email) {
    const ev = await db.prepare('SELECT e.title, e.starts_at, e.venue_name, b.name AS brand FROM events e JOIN brands b ON b.id = e.brand_id WHERE e.id = ?').bind(o.event_id).first<any>();
    const link = `${origin}/o/${await decrypt(o.token_enc, key)}`;
    await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: email, subject: `Your tickets: ${ev.title}`,
        text: `Hi ${name.split(' ')[0]},\n\nYou're in for ${ev.title} on ${ev.starts_at.slice(0, 10)} at ${ev.venue_name}.\n\nYour ${count === 1 ? 'ticket' : `${count} tickets`}: ${link}\n\nShow the code at the door. Keep this link private.\n\n${ev.brand}` }),
    }).catch((err) => console.error('ticket email failed', err));
  }
  return true;
}

app.get('/o/:token', async (c) => {
  const db = c.env.DB;
  const o = await db.prepare('SELECT * FROM orders WHERE token_hash = ?').bind(await sha256(c.req.param('token'))).first<any>();
  const head = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' };
  if (!o) return c.html('<!doctype html><meta name="viewport" content="width=device-width"><title>Not found</title><body style="font-family:system-ui;padding:40px">We could not find these tickets. Check the link in your email.</body>', 404, head);
  // Stripe sends people back here after paying. Ask Stripe directly rather than wait for its webhook.
  if (o.status === 'pending' && o.stripe_session_id) {
    const s = await stripeKey(c, o.brand_id);
    if (s) {
      try {
        const st = await getCheckout(s.key, o.stripe_session_id);
        if (st.paid && st.orderId === o.id) await finaliseOrder(c.env, o.id, 'paid', new URL(c.req.url).origin);
        else if (st.status === 'expired') await db.prepare("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'pending'").bind(o.id).run();
      } catch (err) { console.error('stripe check failed', (err as Error).message); }
    }
  }
  const fresh = await db.prepare('SELECT status, total_pence, name_enc FROM orders WHERE id = ?').bind(o.id).first<any>();
  const event = await db.prepare('SELECT e.*, b.name AS brand_name, b.accent AS brand_accent FROM events e JOIN brands b ON b.id = e.brand_id WHERE e.id = ?').bind(o.event_id).first<any>();
  const tickets = (await db.prepare("SELECT code, ticket_type, checked_in FROM attendees WHERE event_id = ? AND platform = 'route' AND order_ref = ? ORDER BY rowid").bind(o.event_id, o.id).all<any>()).results;
  const conn = await connectionFor(db, o.brand_id, 'stripe');
  return c.html(renderOrderPage({ event, brand: { name: event.brand_name, accent: event.brand_accent }, status: fresh.status, buyer: await openName(fresh.name_enc, c.env.ENCRYPTION_KEY),
    total: fresh.total_pence, tickets, testMode: !conn || JSON.parse(conn.meta || '{}').mode !== 'live' }), 200, head);
});

// Stripe tells ROUTE a payment went through, even if the buyer closed the page. Signed with the brand's own signing secret.
app.post('/api/webhooks/stripe/:connectionId', async (c) => {
  const conn = await c.env.DB.prepare("SELECT * FROM connections WHERE id = ? AND platform = 'stripe'").bind(c.req.param('connectionId')).first<any>();
  if (!conn) return c.json({ error: 'unknown' }, 404);
  const secretEnc = JSON.parse(conn.meta || '{}').webhook_secret_enc;
  if (!secretEnc) return c.json({ error: 'Add the signing secret in ROUTE first.' }, 400);
  const body = await c.req.text();
  if (!(await verifyStripeSignature(body, c.req.header('stripe-signature') || '', await decrypt(secretEnc, c.env.ENCRYPTION_KEY)))) return c.json({ error: 'bad signature' }, 400);
  const evt = JSON.parse(body);
  if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(evt.type)) {
    const s = evt.data?.object || {};
    const orderId = s.metadata?.order_id || s.client_reference_id;
    const o = orderId && await c.env.DB.prepare('SELECT id, brand_id, stripe_session_id FROM orders WHERE id = ?').bind(orderId).first<any>();
    if (o && o.brand_id === conn.brand_id && o.stripe_session_id === s.id && (s.payment_status === 'paid' || s.payment_status === 'no_payment_required')) {
      await finaliseOrder(c.env, o.id, 'paid', new URL(c.req.url).origin);
    }
  } else if (evt.type === 'checkout.session.expired') {
    const orderId = evt.data?.object?.metadata?.order_id;
    if (orderId) await c.env.DB.prepare("UPDATE orders SET status = 'expired' WHERE id = ? AND brand_id = ? AND status = 'pending'").bind(orderId, conn.brand_id).run();
  }
  return c.json({ received: true });
});

app.get('/api/events/:id/orders', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const rows = (await c.env.DB.prepare(`SELECT o.id, o.status, o.name_enc, o.total_pence, o.rep_code, o.created_at, o.paid_at, (SELECT SUM(qty) FROM order_items i WHERE i.order_id = o.id) AS tickets
    FROM orders o WHERE o.event_id = ? AND o.status IN ('paid', 'free') ORDER BY o.rowid DESC LIMIT 500`).bind(event.id).all<any>()).results;
  const orders = [];
  for (const r of rows) orders.push({ id: r.id, status: r.status, name: await openName(r.name_enc, c.env.ENCRYPTION_KEY), tickets: r.tickets, total_pence: r.total_pence, rep: r.rep_code, at: r.paid_at || r.created_at });
  return c.json({ orders });
});

app.get('/go/:slug/:platform', async (c) => {
  const e = await publicEvent(c.env.DB, c.req.param('slug'));
  if (!e) return c.redirect('/', 302);
  const l = await c.env.DB.prepare('SELECT external_url FROM listings WHERE event_id = ? AND platform = ?').bind(e.id, c.req.param('platform')).first<{ external_url: string | null }>();
  if (!l?.external_url || !/^https?:\/\//.test(l.external_url)) return c.redirect(`/e/${e.slug}`, 302);
  const rep = await repFor(c.env.DB, e.brand_id, c.req.query('r'));
  c.executionCtx.waitUntil(countClick(c.env.DB, e.id, c.req.param('platform'), rep?.id || ''));
  return c.redirect(l.external_url, 302);
});

// ---------------------------------------------------------------- images

app.put('/api/events/:id/image', async (c) => {
  const event = await ownEvent(c, c.req.param('id'));
  if (!event) return bad(c, 'Event not found.', 404);
  const type = c.req.header('content-type') || '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return bad(c, 'Use a JPG, PNG or WebP image.');
  const body = await c.req.arrayBuffer();
  if (body.byteLength > 8 * 1024 * 1024) return bad(c, 'Keep the image under 8 MB.');
  const key = `${event.id}/${randomToken(8)}`;
  await c.env.IMAGES.put(key, body, { httpMetadata: { contentType: type } });
  if (event.image_key) await c.env.IMAGES.delete(event.image_key);
  await c.env.DB.prepare('UPDATE events SET image_key = ? WHERE id = ?').bind(key, event.id).run();
  return c.json({ image_key: key });
});

app.get('/api/images/*', async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.replace('/api/images/', ''));
  const obj = await c.env.IMAGES.get(key);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { 'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' } });
});

// ---------------------------------------------------------------- webhooks

// FIXR sends each message once, so it is stored before anything else happens.
// Docs: https://docs.fixr.co/webhooks
export function summariseFixrSale(payload: any) {
  const qty = Math.max(1, Number(payload?.quantity) || 1);
  const holders = Array.isArray(payload?.ticket_holders) ? payload.ticket_holders : [];
  const people = holders.slice(0, qty).map((h: any) => ({ gender: h.gender, dob: h.date_of_birth, postcode: '' }));
  while (people.length < qty) people.push({ gender: '', dob: undefined, postcode: '' });
  const agg = aggregate(people, String(payload?.sold_at || '').slice(0, 10) || undefined);
  return { tickets: agg.tickets, gross_pence: pence(payload?.price?.amount) * qty, gender: agg.gender, age: agg.age, area: {}, promo_code: payload?.promo_code ? String(payload.promo_code).slice(0, 40) : null };
}

app.post('/api/webhooks/fixr/:connectionId', async (c) => {
  const conn = await c.env.DB.prepare("SELECT * FROM connections WHERE id = ? AND platform = 'fixr'").bind(c.req.param('connectionId')).first<any>();
  const auth = c.req.header('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!conn || !conn.webhook_token_hash || !token || !safeEqual(await sha256(token), conn.webhook_token_hash)) return c.json({ error: 'unauthorised' }, 401);
  const msg = await c.req.json<any>().catch(() => null);
  if (!msg?.message_id || !msg?.event) return c.json({ error: 'bad message' }, 400);

  const eventId = msg.payload?.event_id ? String(msg.payload.event_id) : null;
  let summary: any = { kind: msg.event };
  if (msg.event === 'ticket_sold') {
    summary = summariseFixrSale(msg.payload);
    // Buyer details for the door list are stored encrypted, never in plain text.
    const p = msg.payload || {};
    const holders = (Array.isArray(p.ticket_holders) ? p.ticket_holders : []).map((h: any) => ({
      first_name: h.first_name, last_name: h.last_name, email: h.email, phone: h.mobile_number, marketing: marketingAnswer(h.contact_preferences_user_response) }));
    if (p.ticket_reference) summary.holders_enc = await encrypt(JSON.stringify({ code: String(p.ticket_reference), order_ref: p.order_reference, ticket_type: p.ticket_type, quantity: p.quantity, holders }), c.env.ENCRYPTION_KEY);
  } else if (msg.event === 'ticket_scanned') {
    const p = msg.payload || {};
    summary = { code: p.ticket_reference ? String(p.ticket_reference) : null, admitted: p.entry_status === 'Confirmed', people_in: Number(p.people_in) || 1, time_in: p.time_in ? String(p.time_in).replace('UTC', '').replace('T', ' ').slice(0, 19) : null };
  }
  else if (msg.event === 'event_ended') summary = { tickets: Number(msg.payload?.tickets_sold) || 0, gross_pence: (msg.payload?.total_revenue || []).filter((r: any) => r.currency === 'GBP').reduce((s: number, r: any) => s + pence(r.amount), 0) };

  const inserted = await c.env.DB.prepare('INSERT INTO webhook_messages (platform, message_id, connection_id, external_event_id, kind, summary) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .bind('fixr', String(msg.message_id), conn.id, eventId, msg.event, JSON.stringify(summary)).run();
  if (!inserted.meta.changes) return c.json({ ok: true, duplicate: true });

  if (eventId) {
    const listing = await c.env.DB.prepare(`SELECT l.* FROM listings l JOIN events e ON e.id = l.event_id WHERE l.platform = 'fixr' AND l.external_id = ? AND e.brand_id = ?`)
      .bind(eventId, conn.brand_id).first<ListingRow>();
    if (listing && (msg.event === 'ticket_sold' || msg.event === 'ticket_scanned')) await applyPending(c.env.DB, listing, conn.id, c.env.ENCRYPTION_KEY);
    if (listing && msg.event === 'event_ended') {
      await setTotals(c.env.DB, listing.id, summary.tickets, summary.gross_pence, 'webhook', 'replace');
      await c.env.DB.prepare('UPDATE webhook_messages SET applied = 1 WHERE platform = ? AND message_id = ?').bind('fixr', String(msg.message_id)).run();
    }
  }
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- door list

// A readable time for check ins, 'YYYY-MM-DD HH:MM:SS' in UTC.
function clockTime(v?: unknown) {
  const s = String(v || '');
  return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s) ? s.replace('T', ' ').slice(0, 19) : new Date().toISOString().replace('T', ' ').slice(0, 19);
}

// Who is working the door: the signed in owner, or door staff with a link for one event.
async function doorAccess(c: C): Promise<{ eventId: string; by: string } | null> {
  const token = c.req.param('token');
  if (token) {
    const link = await c.env.DB.prepare('SELECT event_id, label FROM door_links WHERE token_hash = ? AND revoked = 0').bind(await sha256(token)).first<{ event_id: string; label: string }>();
    return link ? { eventId: link.event_id, by: link.label } : null;
  }
  const e = await ownEvent(c, c.req.param('id')!);
  return e ? { eventId: e.id, by: 'Organiser' } : null;
}

async function doorRows(c: C, eventId: string, since = 0) {
  const rows = (await c.env.DB.prepare(`SELECT id, platform, code, ticket_type, admits, checked_in, checked_in_at, checked_in_by, name_enc, note, updated_ms
    FROM attendees WHERE event_id = ? AND updated_ms > ? ORDER BY updated_ms`).bind(eventId, since).all<any>()).results;
  const key = c.env.ENCRYPTION_KEY;
  return Promise.all(rows.map(async (r) => ({ ...r, name_enc: undefined, name: await openName(r.name_enc, key) })));
}

const doorGet = async (c: C) => {
  const a = await doorAccess(c);
  if (!a) return bad(c, 'This door link is not valid any more.', 404);
  const since = Number(c.req.query('since')) || 0;
  const ev = await c.env.DB.prepare('SELECT e.title, e.starts_at, e.venue_name, b.accent FROM events e JOIN brands b ON b.id = e.brand_id WHERE e.id = ?').bind(a.eventId).first<any>();
  return c.json({ event: ev, rows: await doorRows(c, a.eventId, since), server_ms: Date.now() });
};

const doorCheckin = async (c: C) => {
  const a = await doorAccess(c);
  if (!a) return bad(c, 'This door link is not valid any more.', 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const undo = !!b.undo;
  const row = await c.env.DB.prepare('SELECT id, admits, checked_in, checked_in_at, checked_in_by FROM attendees WHERE id = ? AND event_id = ?').bind(String(b.id || ''), a.eventId).first<any>();
  if (!row) return bad(c, 'Not on the door list.', 404);
  const by = String(b.device || a.by).slice(0, 40);
  if (undo) {
    if (row.checked_in < 1) return c.json({ result: 'not_in', row });
    await c.env.DB.prepare('UPDATE attendees SET checked_in = checked_in - 1, checked_in_at = CASE WHEN checked_in = 1 THEN NULL ELSE checked_in_at END, updated_ms = ? WHERE id = ?').bind(Date.now(), row.id).run();
    return c.json({ result: 'undone' });
  }
  // The update only succeeds while there is room left on the ticket, so two doors cannot both let the same person in.
  const res = await c.env.DB.prepare(`UPDATE attendees SET checked_in = checked_in + 1, checked_in_at = COALESCE(checked_in_at, ?), checked_in_by = ?, updated_ms = ?
    WHERE id = ? AND checked_in < admits`).bind(clockTime(b.at), by, Date.now(), row.id).run();
  if (!res.meta.changes) return c.json({ result: 'already', checked_in_at: row.checked_in_at, checked_in_by: row.checked_in_by });
  return c.json({ result: 'ok', left: row.admits - row.checked_in - 1 });
};

app.get('/api/events/:id/door', doorGet);
app.post('/api/events/:id/door/checkin', doorCheckin);
app.get('/api/door/:token', doorGet);
app.post('/api/door/:token/checkin', doorCheckin);

// Guest list files from any app, read in the browser and sent in batches.
app.post('/api/events/:id/door/import', async (c) => {
  const e = await ownEvent(c, c.req.param('id'));
  if (!e) return bad(c, 'Event not found.', 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const platform = String(b.platform || '');
  if (platform !== 'guestlist' && !byId(platform)) return bad(c, 'Pick which app this file came from.');
  const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 300).map(normaliseRow).filter(Boolean) as DoorRow[];
  if (!rows.length) return bad(c, 'No names or ticket codes found in this file.');
  for (const r of rows) await upsertAttendee(c.env.DB, c.env.ENCRYPTION_KEY, e.brand_id, e.id, platform, r, 'file');
  return c.json({ ok: true, added: rows.length });
});

app.post('/api/events/:id/door/guests', async (c) => {
  const e = await ownEvent(c, c.req.param('id'));
  if (!e) return bad(c, 'Event not found.', 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const r = normaliseRow({ ...b, code: guestCode() });
  if (!r?.name) return bad(c, 'Add the guest\'s name.');
  await upsertAttendee(c.env.DB, c.env.ENCRYPTION_KEY, e.brand_id, e.id, 'guestlist', { ...r, ticket_type: r.ticket_type || 'Guest list' }, 'manual');
  return c.json({ ok: true });
});

app.delete('/api/events/:id/door/:attId', async (c) => {
  const e = await ownEvent(c, c.req.param('id'));
  if (!e) return bad(c, 'Event not found.', 404);
  await c.env.DB.prepare("DELETE FROM attendees WHERE id = ? AND event_id = ? AND platform = 'guestlist'").bind(c.req.param('attId'), e.id).run();
  return c.json({ ok: true });
});

// Door staff links: one per person or door, for one event, no access to money or other events.
app.get('/api/events/:id/door-links', async (c) => {
  const e = await ownEvent(c, c.req.param('id'));
  if (!e) return bad(c, 'Event not found.', 404);
  return c.json({ links: (await c.env.DB.prepare('SELECT id, label, created_at FROM door_links WHERE event_id = ? AND revoked = 0 ORDER BY created_at').bind(e.id).all()).results });
});
app.post('/api/events/:id/door-links', async (c) => {
  const e = await ownEvent(c, c.req.param('id'));
  if (!e) return bad(c, 'Event not found.', 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const label = String(b.label || '').trim().slice(0, 40) || 'Door';
  const token = randomToken(24);
  await c.env.DB.prepare('INSERT INTO door_links (id, event_id, label, token_hash) VALUES (?, ?, ?, ?)').bind(newId('dl'), e.id, label, await sha256(token)).run();
  return c.json({ url: `${new URL(c.req.url).origin}/#/door/${token}`, label });
});
app.delete('/api/door-links/:lid', async (c) => {
  const l = await c.env.DB.prepare('SELECT d.id, d.event_id FROM door_links d WHERE d.id = ?').bind(c.req.param('lid')).first<{ id: string; event_id: string }>();
  if (!l || !(await ownEvent(c, l.event_id))) return bad(c, 'Link not found.', 404);
  await c.env.DB.prepare('UPDATE door_links SET revoked = 1 WHERE id = ?').bind(l.id).run();
  return c.json({ ok: true });
});

// Turnout by app for the event screen. Counts only.
app.get('/api/events/:id/door/summary', async (c) => {
  const e = await ownEvent(c, c.req.param('id'));
  if (!e) return bad(c, 'Event not found.', 404);
  const rows = (await c.env.DB.prepare('SELECT platform, SUM(admits) AS tickets, SUM(MIN(checked_in, admits)) AS arrived, COUNT(*) AS entries FROM attendees WHERE event_id = ? GROUP BY platform').bind(e.id).all<any>()).results;
  return c.json({ by_app: rows });
});

// ---------------------------------------------------------------- people

app.get('/api/brands/:bid/people', async (c) => {
  const b = await ownBrand(c, c.req.param('bid'));
  if (!b) return bad(c, 'Brand not found.', 404);
  const rows = (await c.env.DB.prepare(`SELECT p.id, p.name_enc, p.email_enc, p.phone_enc, p.marketing_ok, p.first_seen, p.last_seen,
      COUNT(DISTINCT a.event_id) AS events, SUM(CASE WHEN a.checked_in > 0 THEN 1 ELSE 0 END) AS attended, GROUP_CONCAT(DISTINCT a.platform) AS apps
    FROM people p LEFT JOIN attendees a ON a.person_id = p.id WHERE p.brand_id = ? GROUP BY p.id ORDER BY p.last_seen DESC LIMIT 2000`).bind(b.id).all<any>()).results;
  const key = c.env.ENCRYPTION_KEY;
  const people = await Promise.all(rows.map(async (r) => ({
    id: r.id, name: await openName(r.name_enc, key), email: await openName(r.email_enc, key), phone: await openName(r.phone_enc, key),
    marketing: r.marketing_ok === null ? null : !!r.marketing_ok, events: r.events, attended: r.attended || 0,
    apps: r.apps ? String(r.apps).split(',') : [], first_seen: r.first_seen, last_seen: r.last_seen })));
  const retention = await c.env.DB.prepare('SELECT retention_years FROM brands WHERE id = ?').bind(b.id).first<{ retention_years: number }>();
  return c.json({ people, retention_years: retention?.retention_years ?? 3 });
});

app.patch('/api/brands/:bid/retention', async (c) => {
  const b = await ownBrand(c, c.req.param('bid'));
  if (!b) return bad(c, 'Brand not found.', 404);
  const years = Math.floor(Number((await c.req.json<any>().catch(() => ({}))).years));
  if (!(years >= 1 && years <= 6)) return bad(c, 'Choose between 1 and 6 years.');
  await c.env.DB.prepare('UPDATE brands SET retention_years = ? WHERE id = ?').bind(years, b.id).run();
  return c.json({ ok: true });
});

// Removes a person completely, for example when they ask to be forgotten.
app.delete('/api/people/:pid', async (c) => {
  const p = await c.env.DB.prepare('SELECT p.id FROM people p JOIN brands b ON b.id = p.brand_id WHERE p.id = ? AND b.user_id = ?').bind(c.req.param('pid'), c.get('userId')).first<{ id: string }>();
  if (!p) return bad(c, 'Person not found.', 404);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE attendees SET name_enc = NULL, person_id = NULL WHERE person_id = ?').bind(p.id),
    c.env.DB.prepare('DELETE FROM people WHERE id = ?').bind(p.id),
  ]);
  return c.json({ ok: true });
});

// Daily clear out: people not seen within the brand's chosen number of years are removed.
export async function clearOld(db: D1Database) {
  await db.batch([
    db.prepare(`UPDATE attendees SET name_enc = NULL, person_id = NULL WHERE person_id IN (SELECT p.id FROM people p JOIN brands b ON b.id = p.brand_id
      WHERE p.last_seen < datetime('now', '-' || b.retention_years || ' years'))`),
    db.prepare(`DELETE FROM people WHERE id IN (SELECT p.id FROM people p JOIN brands b ON b.id = p.brand_id
      WHERE p.last_seen < datetime('now', '-' || b.retention_years || ' years'))`),
    db.prepare(`UPDATE attendees SET name_enc = NULL WHERE name_enc IS NOT NULL AND event_id IN (SELECT e.id FROM events e JOIN brands b ON b.id = e.brand_id
      WHERE e.ends_at < strftime('%Y-%m-%dT%H:%M', 'now', '-' || b.retention_years || ' years'))`),
    // Unpaid orders stop holding tickets after HOLD_MINUTES. After a day their buyer details are removed.
    db.prepare(`UPDATE orders SET status = 'expired' WHERE status = 'pending' AND expires_at < ?`).bind(now() - 3600),
    db.prepare(`UPDATE orders SET name_enc = NULL, email_enc = NULL, phone_enc = NULL, token_enc = NULL WHERE status IN ('expired', 'rejected') AND created_at < datetime('now', '-1 day')`),
  ]);
}

export default {
  fetch: app.fetch,
  scheduled: (_e: ScheduledController, env: Env, ctx: ExecutionContext) => { ctx.waitUntil(clearOld(env.DB)); },
} satisfies ExportedHandler<Env>;
