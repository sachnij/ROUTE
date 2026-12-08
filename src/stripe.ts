// Stripe Checkout for tickets sold on ROUTE. Each brand uses its own Stripe account and key,
// so money goes straight to the brand. Card details are entered on Stripe's page, never on ROUTE.
import type { Adapter } from './platforms/types.ts';
import { PlatformError } from './platforms/types.ts';

let API = 'https://api.stripe.com/v1';
// Local testing only: points ROUTE at a pretend Stripe so nothing real is touched.
export function useStripeBase(url?: string) { if (url) API = url; }

export function keyMode(key: string): 'test' | 'live' | null {
  if (/^(sk|rk)_test_/.test(key)) return 'test';
  if (/^(sk|rk)_live_/.test(key)) return 'live';
  return null;
}

function form(obj: Record<string, string | number | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== '') p.append(k, String(v));
  return p;
}

async function call(key: string, path: string, init: { method?: string; body?: URLSearchParams; idem?: string } = {}, f: typeof fetch = fetch) {
  const res = await f(API + path, {
    method: init.method || 'GET',
    headers: { Authorization: `Bearer ${key}`, ...(init.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(init.idem ? { 'Idempotency-Key': init.idem } : {}) },
    body: init.body,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new PlatformError('stripe', data?.error?.message || `Stripe said ${res.status}`, res.status);
  return data;
}

// Only used to check a key when connecting.
export const stripe = {
  async verify(secret: string, f: typeof fetch) {
    const acct = await call(secret, '/account', {}, f);
    const name = acct?.settings?.dashboard?.display_name || acct?.business_profile?.name || acct?.email || 'Stripe account';
    return { label: `${name}${keyMode(secret) === 'test' ? ' (test mode)' : ''}`, meta: { mode: keyMode(secret) } };
  },
  async publish() { throw new Error('Stripe is for payments only.'); },
  async sales() { return { tickets: 0, gross_pence: 0 }; },
} as unknown as Adapter;

export interface CheckoutLine { name: string; unit_pence: number; qty: number }

export async function createCheckout(key: string, o: { orderId: string; lines: CheckoutLine[]; email: string; successUrl: string; cancelUrl: string; expiresAt: number; description: string }) {
  const body: Record<string, string | number> = {
    mode: 'payment',
    client_reference_id: o.orderId,
    'metadata[order_id]': o.orderId,
    'payment_intent_data[metadata][order_id]': o.orderId,
    'payment_intent_data[description]': o.description.slice(0, 200),
    customer_email: o.email,
    success_url: o.successUrl,
    cancel_url: o.cancelUrl,
    expires_at: o.expiresAt,
    locale: 'en-GB',
  };
  o.lines.forEach((l, i) => {
    body[`line_items[${i}][quantity]`] = l.qty;
    body[`line_items[${i}][price_data][currency]`] = 'gbp';
    body[`line_items[${i}][price_data][unit_amount]`] = l.unit_pence;
    body[`line_items[${i}][price_data][product_data][name]`] = l.name.slice(0, 250);
  });
  const s = await call(key, '/checkout/sessions', { method: 'POST', body: form(body), idem: `route-${o.orderId}` });
  return { id: String(s.id), url: String(s.url) };
}

export async function getCheckout(key: string, id: string) {
  const s = await call(key, `/checkout/sessions/${encodeURIComponent(id)}`);
  return { paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required', status: String(s.status), orderId: s.metadata?.order_id || s.client_reference_id, amount: Number(s.amount_total) || 0 };
}

// Checks the Stripe-Signature header: t=timestamp,v1=hex HMAC-SHA256 of "t.body". Rejects anything older than 5 minutes.
export async function verifyStripeSignature(body: string, header: string, secret: string, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2));
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length || Math.abs(nowSec - t) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return sigs.some((s) => s.length === hex.length && [...s].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ hex.charCodeAt(i)), 0) === 0);
}
