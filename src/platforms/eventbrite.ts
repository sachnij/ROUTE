// Eventbrite API v3 (https://www.eventbrite.com/platform/api). Bearer token auth.
// Flow: find organisation -> create venue -> create draft event -> ticket classes -> publish.
import { type Adapter, PlatformError, type PublishInput, allocate, capacityFor, isoNoMs, localToUtc, readError } from './types.ts';
import { aggregate } from '../../public/js/audience.js';

const BASE = 'https://www.eventbriteapi.com/v3';

async function call(input: { secret: string; fetch: typeof fetch }, path: string, body?: unknown) {
  const res = await input.fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${input.secret}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new PlatformError('eventbrite', `Eventbrite said: ${await readError(res)}`, res.status);
  return res.json<any>();
}

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function eventbriteEventBody(i: PublishInput, venueId?: string) {
  const tz = i.event.timezone || 'Europe/London';
  const tickets = allocate(i.tickets, i.listing.allocation);
  return {
    event: {
      name: { html: html(i.event.title) },
      description: { html: html(i.event.description).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('') },
      start: { timezone: tz, utc: isoNoMs(localToUtc(i.event.starts_at, tz)) },
      end: { timezone: tz, utc: isoNoMs(localToUtc(i.event.ends_at, tz)) },
      currency: 'GBP',
      online_event: false,
      listed: true,
      capacity: capacityFor(i.event, i.listing, tickets),
      ...(venueId ? { venue_id: venueId } : {}),
    },
  };
}

export function eventbriteTicketBodies(i: PublishInput) {
  return allocate(i.tickets, i.listing.allocation).map((t) => ({
    ticket_class: t.price_pence > 0
      ? { name: t.name, quantity_total: t.quantity, cost: `GBP,${t.price_pence}` }
      : { name: t.name, quantity_total: t.quantity, free: true },
  }));
}

export const eventbrite: Adapter = {
  async verify(secret, f) {
    const me = await call({ secret, fetch: f }, '/users/me/');
    const orgs = await call({ secret, fetch: f }, '/users/me/organizations/');
    const org = orgs.organizations?.[0];
    if (!org) throw new PlatformError('eventbrite', 'This Eventbrite login has no organisation.');
    return { label: org.name || me.name || 'Eventbrite', meta: { organization_id: org.id } };
  },

  async publish(i) {
    const org = String(i.connectionMeta.organization_id || '');
    if (!org) throw new PlatformError('eventbrite', 'Reconnect Eventbrite so ROUTE can find your organisation.');
    let venueId: string | undefined;
    if (i.event.venue_name) {
      const v = await call(i, `/organizations/${org}/venues/`, {
        venue: { name: i.event.venue_name, address: { address_1: i.event.address, city: i.event.city, postal_code: i.event.postcode, country: 'GB' } },
      });
      venueId = v.id;
    }
    const ev = await call(i, `/organizations/${org}/events/`, eventbriteEventBody(i, venueId));
    for (const body of eventbriteTicketBodies(i)) await call(i, `/events/${ev.id}/ticket_classes/`, body);
    await call(i, `/events/${ev.id}/publish/`, {});
    return { external_id: String(ev.id), external_url: ev.url || null, status: 'live', meta: { venue_id: venueId } };
  },

  async update(i) {
    const meta = JSON.parse(i.listing.meta || '{}');
    const { event } = eventbriteEventBody(i, meta.venue_id);
    // Capacity and venue changes on a live event are managed in Eventbrite itself.
    const { capacity, venue_id, ...safe } = event as Record<string, unknown>;
    await call(i, `/events/${i.listing.external_id}/`, { event: safe });
  },

  async cancel(i) {
    await call(i, `/events/${i.listing.external_id}/cancel/`, {});
  },

  async sales(i) {
    const id = i.listing.external_id;
    const classes = await call(i, `/events/${id}/ticket_classes/`);
    let sold = 0, gross = 0;
    for (const c of classes.ticket_classes || []) {
      sold += c.quantity_sold || 0;
      gross += (c.quantity_sold || 0) * Number(c.cost?.value || 0);
    }
    // Audience: only counts leave this function, never names or emails.
    const people: { gender?: string; age?: number; postcode?: string }[] = [];
    let continuation = '';
    for (let page = 0; page < 20; page++) {
      const q = `/events/${id}/attendees/?status=attending${continuation ? `&continuation=${encodeURIComponent(continuation)}` : ''}`;
      const res = await call(i, q);
      for (const a of res.attendees || []) {
        people.push({ gender: a.profile?.gender, age: a.profile?.age, postcode: a.profile?.addresses?.home?.postal_code });
      }
      if (!res.pagination?.has_more_items) break;
      continuation = res.pagination.continuation;
    }
    const agg = aggregate(people, i.event.starts_at.slice(0, 10));
    return { tickets_sold: sold, gross_pence: gross, audience: { gender: agg.gender, age: agg.age, area: agg.area } };
  },
};
