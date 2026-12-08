-- ROUTE schema v1. Buyer personal data is never stored: only counts and buckets.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE login_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  accent TEXT NOT NULL DEFAULT '#5b5bd6',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX brands_user ON brands(user_id);

-- One connected ticketing account per brand and platform.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  account_label TEXT,
  secret_enc TEXT,              -- AES-GCM encrypted API key or token
  webhook_token_hash TEXT,      -- for platforms that push sales to us (FIXR)
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (brand_id, platform)
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,      -- local time, YYYY-MM-DDTHH:MM
  ends_at TEXT NOT NULL,
  last_entry TEXT,
  timezone TEXT NOT NULL DEFAULT 'Europe/London',
  venue_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  postcode TEXT NOT NULL DEFAULT '',
  capacity INTEGER,
  min_age INTEGER,
  genre TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  status TEXT NOT NULL DEFAULT 'draft',   -- draft | ready | cancelled
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX events_brand ON events(brand_id, starts_at);

CREATE TABLE ticket_types (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_pence INTEGER NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

-- Where an event is (or will be) on sale.
CREATE TABLE listings (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  allocation INTEGER,
  status TEXT NOT NULL DEFAULT 'not_started', -- not_started | draft | live | failed | to_post | posted | needs_update | cancelled
  external_id TEXT,
  external_url TEXT,
  error TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (event_id, platform)
);
CREATE INDEX listings_external ON listings(platform, external_id);

-- Latest totals per listing, from an API pull, a webhook or a CSV.
CREATE TABLE sales_totals (
  listing_id TEXT PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
  tickets_sold INTEGER NOT NULL DEFAULT 0,
  gross_pence INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,          -- api | webhook | csv
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Audience buckets per listing. dimension: gender | age | area
CREATE TABLE audience (
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  dimension TEXT NOT NULL,
  bucket TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (listing_id, dimension, bucket)
);

-- Webhook sales that arrive before the event is linked in ROUTE, plus dedupe.
CREATE TABLE webhook_messages (
  platform TEXT NOT NULL,
  message_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  external_event_id TEXT,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,          -- JSON without personal data
  applied INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (platform, message_id)
);
