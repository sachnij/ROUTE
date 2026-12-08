import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixrEventBody, fixrTicketBodies } from '../src/platforms/fixr.ts';
import { eventbriteEventBody, eventbriteTicketBodies } from '../src/platforms/eventbrite.ts';
import { ttSeriesForm, ttOccurrenceForm } from '../src/platforms/tickettailor.ts';
import { allocate, localToUtc } from '../src/platforms/types.ts';
import { buildPack } from '../src/pack.ts';
import { renderEventPage } from '../src/page.ts';
import { summariseCsv, ageFrom, genderBucket, postcodeDistrict } from '../public/js/audience.js';

const event: any = {
  id: 'evt_1', title: 'Saturday Sessions', description: 'Line one\n\nLine two', starts_at: '2026-07-18T22:00', ends_at: '2026-07-19T04:00',
  last_entry: '2026-07-19T01:00', timezone: 'Europe/London', venue_name: 'The Lacehouse', address: '1 High St', city: 'London', postcode: 'SE10 0DX',
  capacity: 400, min_age: 18, genre: 'House', image_key: null, status: 'ready',
};
const tickets: any[] = [
  { id: 't1', name: 'Early bird', price_pence: 800, quantity: 100, position: 0 },
  { id: 't2', name: 'General', price_pence: 1500, quantity: 300, position: 1 },
];
const listing: any = { id: 'l1', event_id: 'evt_1', platform: 'fixr', allocation: 150, status: 'not_started', external_id: null, external_url: null, error: null, meta: '{}' };
const input: any = { event, tickets, listing, secret: 'x', connectionMeta: {}, fetch };

test('allocation caps ticket quantities in order', () => {
  assert.deepEqual(allocate(tickets, 150).map((t) => t.quantity), [100, 50]);
  assert.deepEqual(allocate(tickets, null).map((t) => t.quantity), [100, 300]);
});

test('London time converts to UTC across summer time', () => {
  assert.equal(localToUtc('2026-07-18T22:00', 'Europe/London').toISOString(), '2026-07-18T21:00:00.000Z');
  assert.equal(localToUtc('2026-12-18T22:00', 'Europe/London').toISOString(), '2026-12-18T22:00:00.000Z');
});

test('FIXR event and ticket payloads match the schema', () => {
  const b = fixrEventBody(input, 'v_9');
  assert.equal(b.open_time_local, '2026-07-18T22:00:00');
  assert.equal(b.close_time_local, '2026-07-19T04:00:00');
  assert.equal(b.capacity, 150);
  assert.equal(b.currency, 'GBP');
  const t = fixrTicketBodies(input);
  assert.equal(t.length, 2);
  assert.equal(t[1].target_price, '15.00');
  assert.equal(t[1].target_quantity, 50);
  assert.match(t[0].sale_end_local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
});

test('Eventbrite payloads use UTC and pence cost strings', () => {
  const b = eventbriteEventBody({ ...input, listing: { ...listing, allocation: null } }, 'ven_1');
  assert.equal(b.event.start.utc, '2026-07-18T21:00:00Z');
  assert.equal(b.event.capacity, 400);
  assert.equal(b.event.description.html, '<p>Line one</p><p>Line two</p>');
  assert.deepEqual(eventbriteTicketBodies({ ...input, listing: { ...listing, allocation: null } })[1], { ticket_class: { name: 'General', quantity_total: 300, cost: 'GBP,1500' } });
});

test('Ticket Tailor forms', () => {
  assert.equal(ttSeriesForm(input).max_tickets_sold_per_occurrence, 150);
  assert.deepEqual(ttOccurrenceForm(input), { start_date: '2026-07-18', start_time: '22:00:00', end_date: '2026-07-19', end_time: '04:00:00' });
});

test('copy and paste pack', () => {
  const pack = buildPack('fatsoma', event, tickets, listing, []);
  const f = Object.fromEntries(pack.fields.map((x) => [x.label, x.value]));
  assert.equal(f['Date'], 'Saturday 18 July 2026');
  assert.equal(f['End time'], '04:00 (next day)');
  assert.equal(f['Ticket 2'], 'General, £15, 50 tickets');
  const fb = buildPack('facebook', event, tickets, null, [{ name: 'FIXR', url: 'https://fixr.co/e/1' }]);
  assert.match(fb.fields.find((x) => x.label === 'Description')!.value, /FIXR: https:\/\/fixr.co\/e\/1/);
});

test('audience buckets', () => {
  assert.equal(genderBucket('f'), 'Women');
  assert.equal(genderBucket('M'), 'Men');
  assert.equal(genderBucket('o'), 'Prefer not to say');
  assert.equal(genderBucket(''), 'Not asked');
  assert.equal(ageFrom('2000-07-19', '2026-07-18'), 25);
  assert.equal(ageFrom('19/07/2000', '2026-07-19'), 26);
  assert.equal(postcodeDistrict('se10 0dx'), 'SE10');
  assert.equal(postcodeDistrict('not a postcode'), null);
});

test('CSV export becomes anonymous totals', () => {
  const csv = 'First Name,Email,Gender,Date of Birth,Postcode,Quantity,Total Paid\n"Sam, Jr",a@b.c,Female,2001-01-02,E1 6AN,2,£20.00\nAlex,x@y.z,male,1990-05-05,SE10 0DX,1,10\n';
  const s: any = summariseCsv(csv, '2026-07-18');
  assert.equal(s.tickets, 3);
  assert.equal(s.gross_pence, 3000);
  assert.deepEqual(s.gender, { Women: 2, Men: 1 });
  assert.deepEqual(s.area, { E1: 2, SE10: 1 });
  assert.equal(JSON.stringify(s).includes('@'), false);
});

test('public event page escapes text and carries Google event data', () => {
  const html = renderEventPage({
    event: { ...event, slug: 'saturday-sessions-ab12', title: 'Night <script>alert(1)</script>' },
    tickets, brand: { name: 'Lace & Co', accent: '#ff3366' }, origin: 'https://example.test', rep: 'JAMES',
    links: [{ platform: 'fixr', name: 'FIXR', url: 'https://fixr.co/event/1' }],
  });
  assert.ok(!html.includes('<script>alert(1)'), 'title must be escaped');
  assert.ok(html.includes('Lace &amp; Co'));
  assert.ok(html.includes('/go/saturday-sessions-ab12/fixr?r=JAMES'));
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]);
  assert.equal(ld['@type'], 'Event');
  assert.equal(ld.startDate, '2026-07-18T21:00:00Z');
  assert.equal(ld.offers[0].price, '8.00');
  assert.equal(ld.offers[0].url, 'https://fixr.co/event/1');
});

test('every browser script parses', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  for (const f of readdirSync(new URL('../public/js/', import.meta.url))) {
    if (!f.endsWith('.js')) continue;
    const src = readFileSync(new URL(`../public/js/${f}`, import.meta.url), 'utf8');
    assert.doesNotThrow(() => new vm.SourceTextModule(src), `${f} has a syntax error`);
  }
});
