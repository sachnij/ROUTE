-- Tickets sold on ROUTE itself. Buyer details are encrypted.
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,   -- the buyer's private link to their tickets
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  status TEXT NOT NULL,              -- pending, paid, free, expired
  name_enc TEXT, email_enc TEXT, phone_enc TEXT,
  marketing INTEGER NOT NULL DEFAULT 0,
  rep_code TEXT,
  total_pence INTEGER NOT NULL DEFAULT 0,
  stripe_session_id TEXT,
  stripe_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at INTEGER NOT NULL,       -- unix seconds; unpaid orders hold tickets until then
  paid_at TEXT
);
CREATE INDEX orders_event ON orders(event_id, status);

CREATE TABLE order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  ticket_type_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price_pence INTEGER NOT NULL,
  PRIMARY KEY (order_id, ticket_type_id)
);

-- The buyer's link, encrypted, so ROUTE can email it once a payment is confirmed.
ALTER TABLE orders ADD COLUMN token_enc TEXT;
