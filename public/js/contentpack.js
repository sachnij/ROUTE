// Content pack: images sized for each social app, plus ready captions. Made in the browser.
import { h, copy, fmtDate, fmtTime, money } from './ui.js';
import { state } from './app.js';

const SIZES = [
  { id: 'square', label: 'Instagram and Facebook post', w: 1080, h: 1080 },
  { id: 'portrait', label: 'Instagram feed portrait', w: 1080, h: 1350 },
  { id: 'story', label: 'Story, TikTok and Snapchat', w: 1080, h: 1920 },
  { id: 'landscape', label: 'Facebook event and X', w: 1920, h: 1005 },
];

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img); img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapText(ctx, text, maxWidth) {
  const words = text.split(/\s+/); const lines = []; let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function draw(canvas, size, e, img, accent) {
  canvas.width = size.w; canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b0b0d'; ctx.fillRect(0, 0, size.w, size.h);
  if (img) {
    const scale = Math.max(size.w / img.width, size.h / img.height);
    const w = img.width * scale, hh = img.height * scale;
    ctx.drawImage(img, (size.w - w) / 2, (size.h - hh) / 2, w, hh);
  }
  const g = ctx.createLinearGradient(0, size.h * 0.35, 0, size.h);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.85)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size.w, size.h);
  const pad = Math.round(size.w * 0.07);
  const titleSize = Math.round(Math.min(size.w, size.h) * 0.095);
  const font = '-apple-system, BlinkMacSystemFont, Inter, "Segoe UI", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.font = `800 ${titleSize}px ${font}`;
  const lines = wrapText(ctx, e.title, size.w - pad * 2).slice(0, 3);
  const meta = `${fmtDate(e.starts_at, { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(e.starts_at)}`;
  const venue = [e.venue_name, e.city].filter(Boolean).join(', ');
  const metaSize = Math.round(titleSize * 0.42);
  let y = size.h - pad - metaSize * 2.6 - (lines.length - 1) * titleSize * 1.05;
  ctx.fillStyle = accent; ctx.fillRect(pad, y - titleSize * 1.25, Math.round(titleSize * 1.1), Math.max(6, Math.round(titleSize * 0.09)));
  ctx.fillStyle = '#fff';
  for (const l of lines) { ctx.fillText(l, pad, y); y += titleSize * 1.05; }
  ctx.font = `600 ${metaSize}px ${font}`;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText(meta, pad, y + metaSize * 0.4);
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText(venue, pad, y + metaSize * 1.75);
}

export function captions(d) {
  const e = d.event;
  const links = d.listings.filter((l) => l.external_url && ['live', 'posted', 'needs_update'].includes(l.status) && state.platforms.find((p) => p.id === l.platform)?.kind !== 'social');
  const page = d.page?.live && d.page.slug ? `${location.origin}/e/${d.page.slug}` : '';
  const from = d.tickets.length ? Math.min(...d.tickets.map((t) => t.price_pence)) : 0;
  const when = `${fmtDate(e.starts_at, { weekday: 'long', day: 'numeric', month: 'long' })}, ${fmtTime(e.starts_at)} to ${fmtTime(e.ends_at)}`;
  const where = [e.venue_name, e.city].filter(Boolean).join(', ');
  const tag = (s) => '#' + s.replace(/[^a-z0-9]/gi, '');
  const tags = [e.genre && tag(e.genre), e.city && tag(e.city)].filter(Boolean).join(' ');
  const price = from ? `Tickets from ${money(from)}` : 'Free entry';
  const name = (l) => state.platforms.find((p) => p.id === l.platform)?.name || l.platform;
  const fbLinks = page ? `\nAll ticket options: ${page}` : links.length ? '\n' + links.map((l) => `${name(l)}: ${l.external_url}`).join('\n') : '';
  const short = page || links[0]?.external_url || '';
  return [
    { label: 'Instagram and TikTok', text: `${e.title}\n${when}\n${where}\n\n${price}. Tickets via the link in bio.${e.min_age ? `\n${e.min_age}+` : ''}\n\n${tags}`.trim() },
    { label: 'Facebook', text: `${e.title}\n\n${when} at ${where}.\n\n${e.description.split('\n\n')[0] || ''}\n\n${price}.${fbLinks}`.trim() },
    { label: 'X and short text', text: `${e.title}, ${fmtDate(e.starts_at)} at ${where}. ${price}.${short ? ` ${short}` : ''}`.slice(0, 270) },
  ];
}

export function contentPack(d) {
  const e = d.event;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#5b5bd6';
  const grid = h('div', { class: 'preview-grid' });
  const section = h('section', { class: 'card stack' },
    h('h2', {}, 'Content pack'),
    h('p', { class: 'muted small' }, e.image_key ? 'Images sized for each app, made from your cover image. Download and post them with the captions below.' : 'Add a cover image above for better looking posts. These use a plain background until then.'),
    grid,
    h('div', { class: 'stack' }, captions(d).map((c) => h('div', { class: 'stack', style: { gap: '6px' } },
      h('div', { class: 'row between' }, h('h3', {}, c.label), h('button', { class: 'small', onclick: () => copy(c.text) }, 'Copy caption')),
      h('p', { class: 'small', style: { whiteSpace: 'pre-wrap', background: 'var(--surface-2)', padding: '12px 14px', borderRadius: '12px' } }, c.text)))));

  loadImage(e.image_key ? `/api/images/${e.image_key}` : null).then((img) => {
    for (const s of SIZES) {
      const canvas = h('canvas', { 'aria-label': `${s.label} preview` });
      draw(canvas, s, e, img, accent);
      const name = `${e.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${s.id}.jpg`;
      const dl = h('button', { class: 'small', onclick: () => canvas.toBlob((b) => {
        const a = h('a', { href: URL.createObjectURL(b), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, 'image/jpeg', 0.92) }, 'Download');
      grid.append(h('div', { class: 'stack', style: { gap: '8px' } }, canvas, h('span', { class: 'tiny muted' }, `${s.label}, ${s.w} × ${s.h}`), dl));
    }
  });
  return section;
}
