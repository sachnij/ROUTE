-- Door list and people. Personal fields are encrypted with ENCRYPTION_KEY.
-- Each brand's people are its own and are never shared with another brand.

ALTER TABLE brands ADD COLUMN retention_years INTEGER NOT NULL DEFAULT 3;

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  email_hash TEXT NOT NULL,       -- keyed hash of the lower case email, to match the same person
  name_enc TEXT,
  email_enc TEXT,
  phone_enc TEXT,
  marketing_ok INTEGER,           -- 1 yes, 0 no, NULL not known
  consent_source TEXT,
  consent_at TEXT,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (brand_id, email_hash)
);

CREATE TABLE attendees (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,         -- app id, or 'guestlist'
  code TEXT NOT NULL,             -- ticket reference or barcode from the app
  order_ref TEXT,
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  name_enc TEXT,
  ticket_type TEXT,
  admits INTEGER NOT NULL DEFAULT 1,
  checked_in INTEGER NOT NULL DEFAULT 0,
  checked_in_at TEXT,
  checked_in_by TEXT,
  source TEXT NOT NULL,           -- webhook, file, manual
  note TEXT,
  updated_ms INTEGER NOT NULL,
  UNIQUE (event_id, platform, code)
);
CREATE INDEX attendees_event ON attendees(event_id, updated_ms);
CREATE INDEX attendees_person ON attendees(person_id);

CREATE TABLE door_links (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
