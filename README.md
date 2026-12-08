# ROUTE (working name)

Create an event once, put it live on every ticketing app, and see sales and audience from all of them in one place.

## What works today

- **Sign in with an email code**, no password. Codes last 10 minutes, 5 tries, one new code every 30 seconds.
- **Brands:** one person can run several brands (dropdown plus "Add a brand"). Each brand has its own events, connections and sales.
- **Guided "new event" flow:** name, type, age limit, description, times, venue, ticket types, which apps, how many tickets on each app, then review.
- **Automatic publishing** to the apps whose official API allows it:
  - FIXR: create, publish, edit. Live sales, gender and age come through the FIXR webhook.
  - Eventbrite: create venue, event and tickets, publish, edit, cancel, read sales, gender and age.
  - Ticket Tailor: create, publish, close sales, read tickets sold.
- **Copy and paste pack** for apps that block other software (Fatsoma, Skiddle, DICE, TIXR, See Tickets, RA, Facebook events): every field with a copy button, a checklist, a link to the app, then "mark as posted".
- **Sales file upload** for those apps. The file is read on the organiser's own device and only totals are sent to ROUTE (tickets, money, gender, age bands, postcode areas). Names, emails and phone numbers never leave the device.
- **Edit once, update everywhere:** saving an edit updates FIXR and Eventbrite automatically and marks every other app "Needs updating".
- **Dashboard:** greeting, four stat tiles with sources, a week strip, and upcoming events with a status per app.
- **Content pack:** images sized for Instagram post, portrait, story and TikTok, Facebook and X, plus three captions.
- **Public event page:** one link per event for bios, posts and messages. It lists every app selling the event and includes Google's event data. Off until the organiser turns it on. Views and clicks to each app are counted with no cookies.
- **Reps:** each rep gets a code and their own link. ROUTE shows their views, clicks and, when FIXR has the same promo code set up, the tickets sold with it.
- **One door list:** every ticket from every app plus your guest list, scanned on any phone. Works offline and syncs between doors. Door staff get a link for one event with no login. Shows how many people came in from each app.
- **People:** everyone who bought from your brand on any app, with their marketing answer and how many events they came to. Encrypted, kept per brand, removed automatically after a set time.
- **Sell tickets on ROUTE itself:** pick "ROUTE" as one of the apps. Buyers choose tickets on the event page, give their name and email, and get a page of QR code tickets (also emailed when email is set up). Free tickets need nothing. Paid tickets go through the brand's own Stripe account, so the money goes straight to the brand and card details are only ever typed on Stripe's page. Every sale lands on the door list, in People and in the sales figures at once, and rep links count too. Tickets are held for 35 minutes while someone pays, and the last ticket can never be sold twice.
- **Test mode only for payments:** ROUTE refuses live Stripe keys until `PAYMENTS_LIVE=yes` is set, which needs Sach's written yes.
- **Link an existing event:** a FIXR sale that arrives before the event is linked is stored and added once it is.

## What ROUTE deliberately does not do

- It never shares one brand's buyers with another brand. Buyer details are encrypted and removed after the brand's chosen time.
- It does not resell tickets.
- It does not post to apps whose terms ban automation. Those get the copy and paste pack, and the organiser presses publish.

## Run it on a computer

```
npm install
cp .dev.vars.example .dev.vars        # then put a random key in ENCRYPTION_KEY (openssl rand -base64 32)
npm run db                            # creates the local database
npm run dev                           # opens on http://localhost:8787
npm test                              # checks the app payloads, CSV reading and audience maths
```

With `DEV_SHOW_CODES=true` the sign in code shows on screen instead of being emailed.

## Before it goes live (needs Sach's written yes)

1. Choose the final name and domain.
2. Create the Cloudflare D1 database and R2 bucket, put the database ID in `wrangler.jsonc`.
3. Set secrets with `wrangler secret put`: `ENCRYPTION_KEY`, `RESEND_API_KEY`, `EMAIL_FROM` (or another email provider).
   Only after a written yes for real payments: set `PAYMENTS_LIVE` to `yes`. Never set `STRIPE_API_BASE` on the live site; it is only for testing with a pretend Stripe.
4. Deploy with `wrangler deploy`.
5. Privacy notice, terms, and a data processing agreement for organisers.

## How it is built

- Cloudflare Workers (free tier), Hono for the API, D1 (SQLite) database, R2 for cover images.
- Plain HTML, CSS and JavaScript in `public/`, no framework and no third party scripts.
- `src/platforms/` holds one file per ticketing app, written against each app's official docs (checked 8 December 2026).
- API keys are encrypted with AES-GCM before they are stored.

## Open source parts

- `qrcode-generator` 2.0.4 (MIT): draws the QR codes on ROUTE tickets, on ROUTE's own server.

- `public/vendor/barcode/`: barcode-detector 3.2.5 and zxing-wasm 3.1.8 (MIT licence, see the licence files there), built on ZXing-C++ (Apache 2.0). Used for camera scanning on phones without a built in barcode reader, such as iPhones. Loaded only when someone presses Scan.
