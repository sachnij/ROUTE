export interface EventRow {
  id: string; title: string; description: string; starts_at: string; ends_at: string; last_entry: string | null;
  timezone: string; venue_name: string; address: string; city: string; postcode: string;
  capacity: number | null; min_age: number | null; genre: string; image_key: string | null; status: string;
}
export interface TicketRow { id: string; name: string; price_pence: number; quantity: number; position: number }
export interface ListingRow {
  id: string; event_id: string; platform: string; allocation: number | null; status: string;
  external_id: string | null; external_url: string | null; error: string | null; meta: string;
}

export interface PublishInput {
  event: EventRow;
  tickets: TicketRow[];
  listing: ListingRow;
  secret: string;
  connectionMeta: Record<string, unknown>;
  fetch: typeof fetch;
}

export interface PublishResult { external_id: string; external_url?: string | null; status: 'live' | 'draft'; meta?: Record<string, unknown> }
export interface SalesResult { tickets_sold: number; gross_pence: number; audience?: { gender: Record<string, number>; age: Record<string, number>; area: Record<string, number> } }

export interface Adapter {
  verify(secret: string, f: typeof fetch): Promise<{ label: string; meta?: Record<string, unknown> }>;
  publish(input: PublishInput): Promise<PublishResult>;
  update?(input: PublishInput): Promise<void>;
  cancel?(input: PublishInput): Promise<void>;
  sales(input: PublishInput): Promise<SalesResult>;
}

export class PlatformError extends Error {
  platform: string;
  status?: number;
  constructor(platform: string, message: string, status?: number) { super(message); this.platform = platform; this.status = status; }
}

// Caps each ticket type so the total on one app never exceeds its allocation.
export function allocate(tickets: TicketRow[], allocation: number | null): TicketRow[] {
  if (!allocation) return tickets;
  let left = allocation;
  return tickets.map((t) => {
    const q = Math.max(0, Math.min(t.quantity, left));
    left -= q;
    return { ...t, quantity: q };
  }).filter((t) => t.quantity > 0);
}

export function capacityFor(event: EventRow, listing: ListingRow, tickets: TicketRow[]): number {
  const total = tickets.reduce((s, t) => s + t.quantity, 0);
  return Math.min(...[listing.allocation, event.capacity, total].filter((x): x is number => !!x && x > 0));
}

// "2026-12-20T20:00" in Europe/London -> Date in UTC.
export function localToUtc(local: string, timeZone: string): Date {
  const [d, t = '00:00'] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, da, h, mi);
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ms)).reduce<Record<string, string>>((a, p) => { a[p.type] = p.value; return a; }, {});
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    return asUtc - ms;
  };
  let utc = wall - offsetAt(wall);
  utc = wall - offsetAt(utc);
  return new Date(utc);
}

export const isoNoMs = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
export const pence = (amount: string | number | null | undefined) => Math.round(Number(amount || 0) * 100);
export const pounds = (p: number) => (p / 100).toFixed(2);

export async function readError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    return j.error_description || j.message || j.detail || j.error || JSON.stringify(j).slice(0, 300);
  } catch { return text.slice(0, 300) || res.statusText; }
}
