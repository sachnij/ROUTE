-- Public event page, link clicks and reps. No IP addresses or personal data are stored.

ALTER TABLE events ADD COLUMN slug TEXT;
ALTER TABLE events ADD COLUMN page_live INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX events_slug ON events(slug);

CREATE TABLE reps (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,             -- upper case, also used as the promo code on ticketing apps
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (brand_id, code)
);

-- Daily click counts per event, app and rep (rep_id '' when no rep).
CREATE TABLE clicks (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  target TEXT NOT NULL,           -- 'page' for a page view, or a platform id
  rep_id TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, target, rep_id, day)
);

-- Tickets sold with a rep's code, from apps that report promo codes (FIXR webhook).
CREATE TABLE rep_sales (
  rep_id TEXT NOT NULL REFERENCES reps(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  tickets INTEGER NOT NULL DEFAULT 0,
  gross_pence INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (rep_id, listing_id)
);
