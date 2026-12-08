// Public event page: one link for bios and posts, listing every app the event is on.
// Server rendered with schema.org Event markup so it can appear in Google's event results.
import type { EventRow, TicketRow } from './platforms/types.ts';
import { localToUtc } from './platforms/types.ts';
import { BUY_CSS } from './sell.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export interface PageLink { platform: string; name: string; url: string }

function isoWithOffset(local: string, tz: string) {
  return localToUtc(local, tz).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function renderEventPage(opts: { event: EventRow & { slug: string }; tickets: TicketRow[]; links: PageLink[]; brand: { name: string; accent: string }; origin: string; rep?: string; sell?: string }): string {
  const { event: e, tickets, links, brand, origin, rep, sell } = opts;
  const image = e.image_key ? `${origin}/api/images/${e.image_key}` : '';
  const date = new Date(e.starts_at.slice(0, 10) + 'T12:00:00Z');
  const dateText = `${date.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} ${date.getUTCDate()} ${date.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })}`;
  const timeText = `${e.starts_at.slice(11, 16)} to ${e.ends_at.slice(11, 16)}`;
  const place = [e.venue_name, e.city].filter(Boolean).join(', ');
  const from = tickets.length ? Math.min(...tickets.map((t) => t.price_pence)) : 0;
  const priceText = from ? `From £${(from / 100).toFixed(2).replace(/\.00$/, '')}` : 'Free';
  const cancelled = e.status === 'cancelled';
  const repQ = rep ? `?r=${encodeURIComponent(rep)}` : '';
  const url = `${origin}/e/${e.slug}`;

  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Event', name: e.title,
    startDate: isoWithOffset(e.starts_at, e.timezone), endDate: isoWithOffset(e.ends_at, e.timezone),
    eventStatus: cancelled ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: { '@type': 'Place', name: e.venue_name, address: { '@type': 'PostalAddress', streetAddress: e.address, addressLocality: e.city, postalCode: e.postcode, addressCountry: 'GB' } },
    ...(image ? { image: [image] } : {}),
    description: e.description.slice(0, 500),
    organizer: { '@type': 'Organization', name: brand.name },
    ...(e.min_age ? { typicalAgeRange: `${e.min_age}-` } : {}),
    offers: [...(sell ? [{ '@type': 'Offer', url, price: (from / 100).toFixed(2), priceCurrency: 'GBP', availability: 'https://schema.org/InStock', seller: { '@type': 'Organization', name: brand.name } }] : []), ...links.map((l) => ({ '@type': 'Offer', url: l.url, price: (from / 100).toFixed(2), priceCurrency: 'GBP', availability: 'https://schema.org/InStock', seller: { '@type': 'Organization', name: l.name } }))],
  };

  const paragraphs = e.description.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(e.title)} · ${esc(dateText)}</title>
<meta name="description" content="${esc(`${dateText}, ${timeText} at ${place}. ${priceText}.`)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(e.title)}">
<meta property="og:description" content="${esc(`${dateText} · ${place}`)}">
<meta property="og:url" content="${esc(url)}">
${image ? `<meta property="og:image" content="${esc(image)}">\n<meta name="twitter:card" content="summary_large_image">` : ''}
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
:root{--accent:${esc(brand.accent)};color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,Inter,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}body{margin:0;background:#0b0b0d;color:#f4f4f6;line-height:1.5;-webkit-font-smoothing:antialiased}
.hero{min-height:${image ? "62vh" : "auto"};padding-top:${image ? "28px" : "64px"};display:grid;align-items:end;padding-left:20px;padding-right:20px;padding-bottom:28px;background:linear-gradient(180deg,rgba(11,11,13,.1),#0b0b0d 92%)${image ? `,url("${esc(image)}") center/cover` : ''}}
.wrap{max-width:640px;margin:0 auto;width:100%}
.brand{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#a0a0ab;font-weight:700}
h1{font-size:clamp(34px,8vw,56px);line-height:1.02;letter-spacing:-.03em;margin:10px 0 14px;font-weight:850}
.meta{color:#d4d4da;font-size:17px}.meta b{color:#fff}
.bar{width:56px;height:5px;border-radius:9px;background:var(--accent);margin-bottom:16px}
main{padding:8px 20px 64px}
.tickets{display:grid;gap:12px;margin:24px 0 8px}
.btn{display:flex;justify-content:space-between;align-items:center;min-height:60px;padding:0 20px;border-radius:18px;background:#f4f4f6;color:#0b0b0d;text-decoration:none;font-weight:700;font-size:17px}
.tickets .btn:first-child{background:var(--accent);color:#fff}.also{font-size:15px;color:#a0a0ab;margin:28px 0 0;font-weight:600}.btn span{font-weight:500;opacity:.75;font-size:15px}
.btn:focus-visible{outline:3px solid #fff;outline-offset:3px}
.ticks{display:flex;flex-wrap:wrap;gap:8px 18px;color:#a0a0ab;font-size:14px;margin:6px 0 28px;padding:0;list-style:none}.ticks li::before{content:"✓ ";color:var(--accent)}
.card{border:1px solid #2a2a31;border-radius:20px;padding:20px;margin-top:16px}.card h2{font-size:17px;margin:0 0 8px}
.card p{margin:0 0 10px;color:#d4d4da}.muted{color:#a0a0ab;font-size:14px}
.notice{background:#3a1513;color:#ffb4ab;border-radius:16px;padding:14px 16px;margin-top:16px;font-weight:600}
footer{color:#6b6b76;font-size:12.5px;text-align:center;padding:24px}
${sell ? BUY_CSS : ''}
</style>
</head>
<body>
<header class="hero"><div class="wrap">
<div class="bar"></div>
<div class="brand">${esc(brand.name)} presents</div>
<h1>${esc(e.title)}</h1>
<div class="meta"><b>${esc(dateText)}</b> · ${esc(timeText)}<br>${esc(place)}${e.min_age ? ` · ${e.min_age}+` : ''}</div>
</div></header>
<main><div class="wrap">
${cancelled ? '<div class="notice">This event has been cancelled.</div>' : sell || links.length ? `${sell || ''}
${sell && links.length ? '<h2 class="also">Also on sale on</h2>' : ''}${links.length ? `<div class="tickets">${links.map((l) => `<a class="btn" href="/go/${esc(e.slug)}/${esc(l.platform)}${repQ}" rel="nofollow">Get tickets on ${esc(l.name)}<span>${esc(priceText)}</span></a>`).join('')}</div>
<ul class="ticks"><li>Official ticket links</li><li>Pick the app you already use</li></ul>` : ''}` : '<div class="card"><p>Tickets are not on sale yet. Check back soon.</p></div>'}
<section class="card"><h2>About</h2>${paragraphs || '<p class="muted">More details soon.</p>'}</section>
<section class="card"><h2>Venue</h2><p>${esc([e.venue_name, e.address, e.city, e.postcode].filter(Boolean).join(', '))}</p>
${e.postcode ? `<a class="muted" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.venue_name, e.postcode].filter(Boolean).join(' '))}" rel="noopener">Open in maps</a>` : ''}</section>
</div></main>
<footer>${sell ? `Tickets on this page are sold by ${esc(brand.name)} using ROUTE.${links.length ? ' Tickets on other apps are sold under their own terms.' : ''}` : 'Tickets are sold by each app shown, under its own terms.'}</footer>
</body>
</html>`;
}
