// Buyers and door list entries. Personal details are encrypted at rest and kept per brand only.
import { encrypt, decrypt, sha256, randomToken, newId } from './security.ts';

export interface DoorRow {
  code: string; name: string; email: string; phone: string; ticket_type: string;
  admits: number; order_ref: string; marketing: boolean | null;
}

const clean = (v: unknown, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

// Reads a yes or no answer to marketing from an app's export or webhook. Anything unclear stays unknown.
export function marketingAnswer(v: unknown): boolean | null {
  if (v === true || v === 1) return true;
  if (v === false || v === 0) return false;
  if (v && typeof v === 'object') {
    const vals = Object.values(v as Record<string, unknown>);
    if (vals.some((x) => marketingAnswer(x) === true)) return true;
    if (vals.length && vals.every((x) => marketingAnswer(x) === false)) return false;
    return null;
  }
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^(y|yes|true|1|opted in|opt in|opted_in|subscribed|accepted|agreed)$/.test(s)) return true;
  if (/^(n|no|false|0|opted out|opt out|opted_out|unsubscribed|declined)$/.test(s)) return false;
  return null;
}

export function normaliseRow(r: any): DoorRow | null {
  const name = clean(r?.name || [r?.first_name, r?.last_name].filter(Boolean).join(' '), 120);
  const email = clean(r?.email, 200).toLowerCase();
  const code = clean(r?.code, 120);
  if (!code && !name) return null;
  return {
    code, name, email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : '',
    phone: clean(r?.phone, 40).replace(/[^\d+]/g, ''),
    ticket_type: clean(r?.ticket_type, 80),
    admits: Math.min(50, Math.max(1, Math.floor(Number(r?.admits) || 1))),
    order_ref: clean(r?.order_ref, 80),
    marketing: marketingAnswer(r?.marketing),
  };
}

export const guestCode = () => 'G' + randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6).padEnd(6, '7');

export async function emailHash(email: string, key: string) {
  return sha256(`${email.trim().toLowerCase()}|${key}`);
}

// Adds or updates a person for a brand, matched by email. Returns their id, or null without an email.
export async function upsertPerson(db: D1Database, key: string, brandId: string, row: DoorRow, source: string): Promise<string | null> {
  if (!row.email) return null;
  const h = await emailHash(row.email, key);
  const existing = await db.prepare('SELECT id FROM people WHERE brand_id = ? AND email_hash = ?').bind(brandId, h).first<{ id: string }>();
  const nameEnc = row.name ? await encrypt(row.name, key) : null;
  const phoneEnc = row.phone ? await encrypt(row.phone, key) : null;
  const m = row.marketing === null ? null : row.marketing ? 1 : 0;
  if (existing) {
    await db.prepare(`UPDATE people SET name_enc = COALESCE(?, name_enc), phone_enc = COALESCE(?, phone_enc), last_seen = datetime('now'),
        marketing_ok = COALESCE(?, marketing_ok), consent_source = CASE WHEN ? IS NULL THEN consent_source ELSE ? END,
        consent_at = CASE WHEN ? IS NULL THEN consent_at ELSE datetime('now') END WHERE id = ?`)
      .bind(nameEnc, phoneEnc, m, m, source, m, existing.id).run();
    return existing.id;
  }
  const id = newId('per');
  await db.prepare(`INSERT INTO people (id, brand_id, email_hash, name_enc, email_enc, phone_enc, marketing_ok, consent_source, consent_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, brandId, h, nameEnc, await encrypt(row.email, key), phoneEnc, m,
      m === null ? null : source, m === null ? null : new Date().toISOString().slice(0, 19).replace('T', ' ')).run();
  return id;
}

// Adds a door list entry, or refreshes it if the same ticket arrives again. Check ins are never undone by a re-import.
export async function upsertAttendee(db: D1Database, key: string, brandId: string, eventId: string, platform: string, row: DoorRow, source: string) {
  const personId = await upsertPerson(db, key, brandId, row, `${platform} ${source}`);
  const code = row.code || guestCode();
  await db.prepare(`INSERT INTO attendees (id, event_id, platform, code, order_ref, person_id, name_enc, ticket_type, admits, source, updated_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id, platform, code) DO UPDATE SET order_ref = COALESCE(excluded.order_ref, order_ref), person_id = COALESCE(excluded.person_id, person_id),
        name_enc = COALESCE(excluded.name_enc, name_enc), ticket_type = COALESCE(excluded.ticket_type, ticket_type), admits = excluded.admits, updated_ms = excluded.updated_ms`)
    .bind(newId('att'), eventId, platform, code, row.order_ref || null, personId, row.name ? await encrypt(row.name, key) : null,
      row.ticket_type || null, row.admits, source, Date.now()).run();
  return code;
}

export async function openName(enc: string | null, key: string) {
  if (!enc) return '';
  try { return await decrypt(enc, key); } catch { return ''; }
}
