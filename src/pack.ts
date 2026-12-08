// The "copy and paste pack": every field an organiser needs to post an event by hand,
// in the order most ticketing dashboards ask for it.
import type { EventRow, TicketRow, ListingRow } from './platforms/types.ts';
import { allocate } from './platforms/types.ts';

const fmtDate = (local: string) => {
  const d = new Date(local.slice(0, 10) + 'T12:00:00Z');
  const o = { timeZone: 'UTC' } as const;
  return `${d.toLocaleDateString('en-GB', { ...o, weekday: 'long' })} ${d.getUTCDate()} ${d.toLocaleDateString('en-GB', { ...o, month: 'long' })} ${d.getUTCFullYear()}`;
};
const time = (local: string | null) => (local ? local.slice(11, 16) : '');
const money = (p: number) => (p === 0 ? 'Free' : `£${(p / 100).toFixed(2).replace(/\.00$/, '')}`);

export interface PackField { label: string; value: string }

export function buildPack(platform: string, event: EventRow, tickets: TicketRow[], listing: ListingRow | null, liveLinks: { name: string; url: string }[]): { fields: PackField[]; checklist: string[] } {
  const own = allocate(tickets, listing?.allocation ?? null);
  const fields: PackField[] = [
    { label: 'Event name', value: event.title },
    { label: 'Date', value: fmtDate(event.starts_at) },
    { label: 'Start time', value: time(event.starts_at) },
    { label: 'End time', value: `${time(event.ends_at)}${event.ends_at.slice(0, 10) !== event.starts_at.slice(0, 10) ? ' (next day)' : ''}` },
  ];
  if (event.last_entry) fields.push({ label: 'Last entry', value: time(event.last_entry) });
  fields.push(
    { label: 'Venue', value: event.venue_name },
    { label: 'Address', value: [event.address, event.city].filter(Boolean).join(', ') },
    { label: 'Postcode', value: event.postcode },
  );
  if (event.min_age) fields.push({ label: 'Age limit', value: `${event.min_age}+` });
  if (event.genre) fields.push({ label: 'Genre', value: event.genre });

  let description = event.description;
  if (platform === 'facebook' && liveLinks.length) {
    description += '\n\nTickets:\n' + liveLinks.map((l) => `${l.name}: ${l.url}`).join('\n');
  }
  fields.push({ label: 'Description', value: description });

  if (platform !== 'facebook') {
    own.forEach((t, n) => fields.push({ label: `Ticket ${n + 1}`, value: `${t.name}, ${money(t.price_pence)}, ${t.quantity} tickets` }));
    if (listing?.allocation) fields.push({ label: 'Total tickets on this app', value: String(listing.allocation) });
  }

  const checklist = platform === 'facebook'
    ? ['Create the event on your Facebook Page', 'Paste the name, time, venue and description', 'Upload the cover image from the content pack', 'Add your main ticket link', 'Publish, then paste the event link back into ROUTE']
    : ['Open your dashboard and start a new event', 'Paste each field from this pack', 'Add each ticket type with the price and quantity shown', 'Upload the cover image from the content pack', 'Publish, then paste the event link back into ROUTE'];
  return { fields, checklist };
}
