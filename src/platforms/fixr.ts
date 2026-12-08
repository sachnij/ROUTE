// FIXR public API. Schema: https://public-api.fixr.co/schema (OpenAPI 3, checked 8 Dec 2026).
// Auth: X-api-token header. Venues cannot be created through the API, so a venue ID is required.
import { type Adapter, PlatformError, type PublishInput, allocate, capacityFor, pence, pounds, readError } from './types.ts';

const BASE = 'https://public-api.fixr.co';

async function call(input: { secret: string; fetch: typeof fetch }, path: string, init: RequestInit = {}) {
  const res = await input.fetch(BASE + path, {
    ...init,
    headers: { 'X-api-token': input.secret, 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new PlatformError('fixr', `FIXR said: ${await readError(res)}`, res.status);
  return res.status === 204 ? null : res.json<any>();
}

const sec = (local: string) => (local.length === 16 ? local + ':00' : local);

export function fixrEventBody(i: PublishInput, venueId: string) {
  const tickets = allocate(i.tickets, i.listing.allocation);
  return {
    name: i.event.title.slice(0, 255),
    description: i.event.description,
    open_time_local: sec(i.event.starts_at),
    close_time_local: sec(i.event.ends_at),
    ...(i.event.last_entry ? { last_entry_local: sec(i.event.last_entry) } : {}),
    venue_id: venueId,
    is_private: false,
    capacity: capacityFor(i.event, i.listing, tickets),
    currency: 'GBP',
    external_reference: `route-${i.event.id}`.slice(0, 100),
  };
}

export function fixrTicketBodies(i: PublishInput) {
  // Tickets go on sale now and stop at the event's last entry or end.
  const now = new Date();
  const saleStart = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  const end = sec(i.event.last_entry || i.event.ends_at);
  return allocate(i.tickets, i.listing.allocation).map((t) => ({
    name: t.name.slice(0, 100),
    target_price: pounds(t.price_pence),
    absorb_booking_fee: false,
    target_quantity: t.quantity,
    is_live: true,
    sale_start_local: saleStart,
    sale_end_local: end,
  }));
}

export const fixr: Adapter = {
  async verify(secret, f) {
    const acc = await call({ secret, fetch: f }, '/accounts/this');
    // Find a venue from past events so the organiser does not have to look it up.
    let venueId: string | undefined;
    try {
      const list = await call({ secret, fetch: f }, '/accounts/events?limit=5');
      const withVenue = (list?.data || []).find((e: any) => e.venue?.venue_id);
      venueId = withVenue?.venue?.venue_id;
    } catch { /* not fatal */ }
    return { label: acc?.name || 'FIXR account', meta: { account_id: acc?.account_id, ...(venueId ? { venue_id: venueId } : {}) } };
  },

  async publish(i) {
    const venueId = String(i.connectionMeta.venue_id || '');
    if (!venueId) throw new PlatformError('fixr', 'Add your FIXR venue ID in Connections first. FIXR does not let other apps create venues.');
    const created = await call(i, '/accounts/events', { method: 'POST', body: JSON.stringify(fixrEventBody(i, venueId)) });
    const id = created.event_id;
    const ticketIds: Record<string, string> = {};
    const tickets = allocate(i.tickets, i.listing.allocation);
    const bodies = fixrTicketBodies(i);
    for (let n = 0; n < bodies.length; n++) {
      const tt = await call(i, `/accounts/events/${id}/ticket-types`, { method: 'POST', body: JSON.stringify(bodies[n]) });
      ticketIds[tickets[n].id] = tt.ticket_type_id;
    }
    const live = await call(i, `/accounts/events/${id}/publish`, { method: 'POST' });
    return { external_id: String(id), external_url: live?.event_url || null, status: 'live', meta: { ticket_ids: ticketIds } };
  },

  async update(i) {
    const venueId = String(i.connectionMeta.venue_id || '');
    const { venue_id, ...body } = fixrEventBody(i, venueId);
    await call(i, `/accounts/events/${i.listing.external_id}`, { method: 'PATCH', body: JSON.stringify(venueId ? { ...body, venue_id } : body) });
  },

  async sales(i) {
    const data = await call(i, `/accounts/events/${i.listing.external_id}/ticket-types?limit=100`);
    let sold = 0, gross = 0;
    for (const t of data?.data || []) { sold += t.quantity_sold || 0; gross += pence(t.revenue?.amount); }
    return { tickets_sold: sold, gross_pence: gross };
  },
};
