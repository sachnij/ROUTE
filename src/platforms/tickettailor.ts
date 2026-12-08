// Ticket Tailor API v1 (https://developers.tickettailor.com, checked 8 Dec 2026).
// Basic auth with the API key as username. Request bodies are form encoded.
import { type Adapter, PlatformError, type PublishInput, allocate, capacityFor, readError } from './types.ts';

const BASE = 'https://api.tickettailor.com/v1';

type Form = Record<string, string | number | boolean | undefined | null>;

async function call(input: { secret: string; fetch: typeof fetch }, path: string, form?: Form) {
  const body = form ? new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])) : undefined;
  const res = await input.fetch(BASE + path, {
    method: form ? 'POST' : 'GET',
    headers: { Authorization: 'Basic ' + btoa(input.secret + ':'), Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body,
  });
  if (!res.ok) throw new PlatformError('tickettailor', `Ticket Tailor said: ${await readError(res)}`, res.status);
  return res.json<any>();
}

export function ttSeriesForm(i: PublishInput): Form {
  const tickets = allocate(i.tickets, i.listing.allocation);
  return {
    name: i.event.title, description: i.event.description, venue: i.event.venue_name,
    postal_code: i.event.postcode, country: 'GB', currency: 'gbp',
    max_tickets_sold_per_occurrence: capacityFor(i.event, i.listing, tickets),
  };
}

export function ttOccurrenceForm(i: PublishInput): Form {
  const [sd, st] = i.event.starts_at.split('T');
  const [ed, et] = i.event.ends_at.split('T');
  return { start_date: sd, start_time: `${st}:00`, end_date: ed, end_time: `${et}:00` };
}

export const tickettailor: Adapter = {
  async verify(secret, f) {
    const ov = await call({ secret, fetch: f }, '/overview');
    return { label: ov?.box_office_name || 'Ticket Tailor box office' };
  },

  async publish(i) {
    const series = await call(i, '/event_series', ttSeriesForm(i));
    const id = series.id;
    await call(i, `/event_series/${id}/events`, ttOccurrenceForm(i));
    const prices: Record<string, number> = {};
    for (const t of allocate(i.tickets, i.listing.allocation)) {
      const tt = await call(i, `/event_series/${id}/ticket_types`, { name: t.name, price: t.price_pence, quantity: t.quantity });
      if (tt?.id) prices[tt.id] = t.price_pence;
    }
    await call(i, `/event_series/${id}/status`, { status: 'PUBLISHED' });
    return { external_id: String(id), external_url: series.url || null, status: 'live', meta: { prices } };
  },

  async cancel(i) {
    await call(i, `/event_series/${i.listing.external_id}/status`, { status: 'CLOSE_SALES' });
  },

  async sales(i) {
    const prices: Record<string, number> = JSON.parse(i.listing.meta || '{}').prices || {};
    let sold = 0, gross = 0, after = '';
    for (let page = 0; page < 100; page++) {
      const q = `/issued_tickets?event_series_id=${encodeURIComponent(i.listing.external_id || '')}&status=valid&limit=100${after ? `&starting_after=${after}` : ''}`;
      const rows: any[] = (await call(i, q)).data || [];
      for (const t of rows) { sold += 1; gross += prices[t.ticket_type_id] || 0; }
      if (rows.length < 100) break;
      after = rows[rows.length - 1].id;
    }
    return { tickets_sold: sold, gross_pence: gross };
  },
};
