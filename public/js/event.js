import { h, api, toast, modal, copy, money, num, fmtDate, fmtTime, statusPill, busy, bars, icon } from './ui.js';
import { state, go, platformName } from './app.js';
import { summariseCsv, doorRowsFromCsv, AGE_BANDS, GENDER_BUCKETS } from './audience.js';
import { contentPack } from './contentpack.js';

const P = (id) => state.platforms.find((p) => p.id === id) || { id, name: id, publish: 'assisted', sales: ['csv'] };

export async function eventView(id) {
  const d = await api(`/api/events/${id}`);
  const { event: e, listings } = d;
  const reload = () => go(`#/events/${id}`);
  const justCreated = sessionStorage.getItem('route.justCreated') === id;
  if (justCreated) sessionStorage.removeItem('route.justCreated');
  const unsent = listings.filter((l) => ['not_started', 'failed'].includes(l.status));
  const cancelled = e.status === 'cancelled';

  // ---- header
  const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'sr', 'aria-label': 'Upload cover image' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0]; if (!f) return;
    try { await api(`/api/events/${id}/image`, { method: 'PUT', body: f, type: f.type }); toast('Cover image saved'); reload(); } catch (err) { toast(err.message); }
  });
  const cover = e.image_key
    ? h('div', { class: 'hero-img', role: 'img', 'aria-label': 'Cover image', style: { backgroundImage: `url(/api/images/${e.image_key})` } })
    : h('button', { class: 'hero-img', type: 'button', onclick: () => fileInput.click() }, 'Add a cover image (JPG or PNG, square or landscape)');

  const publishAll = h('button', { class: 'accent' }, unsent.length === listings.length ? 'Publish to all apps' : `Publish to ${unsent.length} more ${unsent.length === 1 ? 'app' : 'apps'}`);
  publishAll.addEventListener('click', busy(publishAll, async () => {
    const r = await api(`/api/events/${id}/publish`, { method: 'POST', body: {} });
    const failed = r.results.filter((x) => x.status === 'failed');
    const toPost = r.results.filter((x) => x.status === 'to_post');
    toast(failed.length ? `${failed.length} ${failed.length === 1 ? 'app' : 'apps'} failed. See the details below.` : toPost.length ? `Live where possible. ${toPost.length} to post by hand.` : 'Live everywhere');
    reload();
  }));

  const header = h('div', { class: 'stack' },
    justCreated ? h('div', { class: 'notice ok stack', style: { gap: '6px' } }, h('b', {}, 'Event created'), h('span', {}, 'Next: publish it. Apps with a connection go live straight away. For the others ROUTE gives you a copy and paste pack.')) : null,
    cancelled ? h('div', { class: 'notice bad' }, 'This event is cancelled.') : null,
    cover, fileInput,
    h('div', { class: 'row between', style: { alignItems: 'end' } },
      h('div', { class: 'stack', style: { gap: '6px' } },
        h('h1', {}, e.title),
        h('p', { class: 'muted' }, `${fmtDate(e.starts_at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${fmtTime(e.starts_at)} to ${fmtTime(e.ends_at)}`),
        h('p', { class: 'muted' }, [e.venue_name, e.city].filter(Boolean).join(', '))),
      h('div', { class: 'row' },
        !cancelled && unsent.length ? publishAll : null,
        !cancelled ? h('a', { class: 'btn', href: `#/events/${id}/edit` }, 'Edit') : null,
        e.image_key ? h('button', { onclick: () => fileInput.click() }, 'Change image') : null)));

  // ---- where it is on sale
  const used = new Set(listings.map((l) => l.platform));
  const addable = state.platforms.filter((p) => !used.has(p.id));
  const addSel = h('select', { 'aria-label': 'Add another app' }, h('option', { value: '' }, 'Add another app…'), addable.map((p) => h('option', { value: p.id }, p.name)));
  addSel.addEventListener('change', async () => {
    if (!addSel.value) return;
    try { await api(`/api/events/${id}/listings`, { method: 'POST', body: { platform: addSel.value } }); reload(); } catch (err) { toast(err.message); }
  });

  const channels = h('section', { class: 'stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Where it is on sale'), !cancelled && addable.length ? h('div', { style: { minWidth: '220px' } }, addSel) : null),
    listings.length ? h('div', { class: 'grid-3' }, listings.map((l) => listingCard(l, d, reload)))
      : h('div', { class: 'card empty' }, h('p', { class: 'muted' }, 'Not on any app yet. Add one above.')));

  // ---- sales
  const withData = listings.filter((l) => l.sales_updated);
  const totalSold = withData.reduce((s, l) => s + (l.tickets_sold || 0), 0);
  const totalGross = withData.reduce((s, l) => s + (l.gross_pence || 0), 0);
  const capacity = e.capacity || d.tickets.reduce((s, t) => s + t.quantity, 0);
  const sourceLabel = (l) => ({ api: 'Live from the app', webhook: 'Live from the app', csv: 'From your sales file' }[l.sales_source] || '');
  const sales = h('section', { class: 'card stack' },
    h('h2', {}, 'Sales'),
    withData.length ? h('div', { class: 'stack' },
      h('div', { class: 'grid-3' },
        h('div', { class: 'tile' }, h('span', { class: 'muted small' }, 'Tickets sold'), h('span', { class: 'big' }, num(totalSold)), h('span', { class: 'src' }, `of ${num(capacity)}`)),
        h('div', { class: 'tile' }, h('span', { class: 'muted small' }, 'Money taken'), h('span', { class: 'big' }, money(totalGross)), h('span', { class: 'src' }, 'Face value, before app fees')),
        h('div', { class: 'tile' }, h('span', { class: 'muted small' }, 'Left to sell'), h('span', { class: 'big' }, num(Math.max(0, capacity - totalSold))), h('span', { class: 'src' }, `${Math.round((totalSold / (capacity || 1)) * 100)}% sold`))),
      h('div', { class: 'list' }, listings.map((l) => h('div', { class: 'row between' },
        h('span', {}, h('b', {}, platformName(l.platform)), h('span', { class: 'muted small' }, l.sales_updated ? ` · ${sourceLabel(l)}, updated ${new Date(l.sales_updated.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ` · ${P(l.platform).sales.includes('none') ? 'This app does not sell tickets' : 'No sales data yet'}`)),
        h('span', {}, l.sales_updated ? `${num(l.tickets_sold)} sold · ${money(l.gross_pence)}` : '')))))
      : h('p', { class: 'muted' }, 'No sales data yet. Sales appear here when a connected app reports them, or when you upload a sales file from an app.'));

  // ---- audience
  const hasAud = Object.values(d.audience).some((x) => Object.keys(x).length);
  const audience = h('section', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Audience'), hasAud ? h('span', { class: 'muted small' }, `From ${d.audience_from.map(platformName).join(', ')}`) : null),
    hasAud ? h('div', { class: 'grid-3' },
      h('div', { class: 'stack' }, h('h3', {}, 'Gender'), bars(d.audience.gender, GENDER_BUCKETS)),
      h('div', { class: 'stack' }, h('h3', {}, 'Age'), bars(d.audience.age, AGE_BANDS)),
      h('div', { class: 'stack' }, h('h3', {}, 'Top areas'), bars(d.audience.area)))
      : h('p', { class: 'muted' }, 'Gender, age and area appear here from Eventbrite, from the FIXR webhook, or from a sales file. ROUTE only keeps the totals, never names or emails.'));

  return h('div', { class: 'stack-l' }, header, channels, pageSection(d, reload), sales, audience, await doorSection(d, reload), await ordersSection(d), repsSection(d, reload), contentPack(d),
    !cancelled ? h('section', { class: 'row' }, cancelButton(id, reload)) : null);
}

function cancelButton(id, reload) {
  const b = h('button', { class: 'danger' }, 'Cancel this event');
  b.addEventListener('click', () => {
    const yes = h('button', { class: 'primary' }, 'Yes, cancel it');
    const m = modal('Cancel this event?', h('div', { class: 'stack' },
      h('p', {}, 'ROUTE cancels it on the apps that allow it and lists the ones you need to cancel yourself. This cannot be undone.'),
      h('div', { class: 'row' }, yes, h('button', { onclick: () => m.close() }, 'Keep it'))));
    yes.addEventListener('click', busy(yes, async () => {
      const r = await api(`/api/events/${id}/cancel`, { method: 'POST' });
      const manual = r.results.filter((x) => x.result !== 'cancelled').map((x) => platformName(x.platform));
      m.close(); toast(manual.length ? `Cancelled. Also cancel it on ${manual.join(', ')}.` : 'Cancelled everywhere.'); reload();
    }));
  });
  return b;
}

function listingCard(l, d, reload) {
  const p = P(l.platform);
  const own = l.platform === 'route';
  const connected = own || d.connections.some((c) => c.platform === l.platform);
  const auto = p.publish === 'api';
  const actions = h('div', { class: 'row' });
  const live = ['live', 'posted'].includes(l.status);

  if (auto && !live && l.status !== 'cancelled') {
    if (!connected) actions.append(h('a', { class: 'btn small', href: '#/connections' }, `Connect ${p.name}`));
    else {
      const b = h('button', { class: 'small primary' }, l.status === 'failed' ? 'Try again' : 'Publish');
      b.addEventListener('click', busy(b, async () => {
        const r = await api(`/api/events/${l.event_id}/publish`, { method: 'POST', body: { platforms: [l.platform] } });
        toast(r.results[0]?.status === 'failed' ? `${p.name} failed` : `Live on ${p.name}`); reload();
      }));
      actions.append(b);
    }
  }
  if (!auto || l.status === 'needs_update') actions.append(h('button', { class: 'small', onclick: () => openPack(l, p, reload) }, live || l.status === 'needs_update' ? 'Open pack' : 'Post it'));
  if (auto && live && l.external_id && !own) {
    const r = h('button', { class: 'small' }, 'Refresh sales');
    r.addEventListener('click', busy(r, async () => { await api(`/api/listings/${l.id}/refresh`, { method: 'POST' }); toast('Sales updated'); reload(); }));
    actions.append(r);
  }
  if (p.sales.includes('csv')) actions.append(h('button', { class: 'small', onclick: () => uploadSales(l, p, d.event, reload) }, 'Upload sales file'));
  if (l.status === 'needs_update' && !auto) {
    const done = h('button', { class: 'small' }, 'Updated it');
    done.addEventListener('click', busy(done, async () => { await api(`/api/listings/${l.id}`, { method: 'PATCH', body: { status: 'posted' } }); reload(); }));
    actions.append(done);
  }
  if (!live) {
    const rm = h('button', { class: 'small ghost' }, 'Remove');
    rm.addEventListener('click', busy(rm, async () => { await api(`/api/listings/${l.id}`, { method: 'DELETE' }); reload(); }));
    actions.append(rm);
  }

  return h('div', { class: 'card platform-card' },
    h('div', { class: 'head' }, h('h3', {}, p.name), statusPill(l.status)),
    h('p', { class: 'muted small' }, own ? 'Sold on your own event page. Sales land on the door list straight away.' : auto ? (connected ? 'Publishes automatically' : 'Not connected yet') : 'Copy and paste pack'),
    l.allocation ? h('p', { class: 'small' }, `${num(l.allocation)} tickets on this app`) : h('p', { class: 'small muted' }, 'All tickets offered'),
    l.error ? h('p', { class: 'notice bad small' }, l.error) : null,
    l.status === 'needs_update' && !l.error ? h('p', { class: 'notice warn small' }, 'You changed the event. Update it on this app too.') : null,
    l.external_url ? h('a', { class: 'small', href: l.external_url, target: '_blank', rel: 'noopener' }, icon('out'), own ? ' Open your ticket page' : ` View on ${p.name}`) : null,
    actions);
}

async function openPack(l, p, reload) {
  const pack = await api(`/api/events/${l.event_id}/pack/${l.platform}`);
  const url = h('input', { type: 'url', placeholder: 'https://', value: l.external_url || '', 'aria-label': `Link to the event on ${p.name}` });
  const err = h('p', { class: 'field-error', role: 'alert' });
  const save = h('button', { class: 'primary' }, 'Mark as posted');
  const m = modal(`Post on ${p.name}`, h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, p.getAccess),
    p.dashboardUrl ? h('a', { class: 'btn', href: p.dashboardUrl, target: '_blank', rel: 'noopener' }, icon('out'), `Open ${p.name}`) : null,
    h('div', {}, pack.fields.map((f) => h('div', { class: 'copyrow' },
      h('div', {}, h('div', { class: 'tiny muted' }, f.label), h('div', { class: 'v' }, f.value || '—')),
      h('button', { class: 'small', onclick: () => copy(f.value), 'aria-label': `Copy ${f.label}` }, icon('copy'), 'Copy')))),
    h('div', { class: 'stack', style: { gap: '4px' } }, h('h3', {}, 'Checklist'), pack.checklist.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox' }), c))),
    h('label', {}, 'Link to the live event', h('span', { class: 'hint' }, 'Paste it so the Facebook pack and your dashboard can link to it.'), url), err, save));
  save.addEventListener('click', busy(save, async () => {
    if (url.value && !/^https?:\/\//.test(url.value)) { err.textContent = 'Paste the full link, starting with https://'; return; }
    await api(`/api/listings/${l.id}`, { method: 'PATCH', body: { status: 'posted', ...(url.value ? { external_url: url.value } : {}) } });
    m.close(); toast(`Marked as live on ${p.name}`); reload();
  }));
}

function uploadSales(l, p, event, reload) {
  const file = h('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'Sales file' });
  const out = h('div', { class: 'stack' });
  const save = h('button', { class: 'primary', disabled: true }, 'Save totals');
  let summary = null;
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    summary = summariseCsv(await f.text(), event.starts_at.slice(0, 10));
    if (summary.error) { out.replaceChildren(h('p', { class: 'notice bad' }, summary.error)); save.disabled = true; return; }
    out.replaceChildren(
      h('p', { class: 'notice ok' }, `Read ${num(summary.rows)} rows: ${num(summary.tickets)} tickets${summary.gross_pence ? `, ${money(summary.gross_pence)}` : ''}.`),
      h('p', { class: 'small muted' }, `Found: ${summary.columns.length ? summary.columns.join(', ') : 'no gender, age or postcode columns'}. Names, emails and phone numbers stay on your device.`));
    save.disabled = false;
  });
  const m = modal(`Sales from ${p.name}`, h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, p.salesNote),
    h('p', { class: 'small' }, 'Pick the CSV file. ROUTE reads it on this device and saves only the totals: tickets, money, gender, age bands and postcode areas.'),
    file, out, save));
  save.addEventListener('click', busy(save, async () => {
    await api(`/api/listings/${l.id}/import`, { method: 'POST', body: { tickets: summary.tickets, gross_pence: summary.gross_pence, gender: summary.gender, age: summary.age, area: summary.area } });
    m.close(); toast('Sales saved'); reload();
  }));
}

function pageSection(d, reload) {
  const { page } = d;
  const url = page.slug ? `${location.origin}/e/${page.slug}` : '';
  const liveLinks = d.listings.filter((l) => l.external_url && ['live', 'posted', 'needs_update'].includes(l.status) && P(l.platform).kind === 'ticketing' && l.platform !== 'route');
  const toggle = h('button', { class: page.live ? 'small' : 'small primary' }, page.live ? 'Turn page off' : 'Turn on event page');
  toggle.addEventListener('click', busy(toggle, async () => { await api(`/api/events/${d.event.id}/page`, { method: 'POST', body: { live: !page.live } }); reload(); }));
  return h('section', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Event page'), h('span', { class: `pill ${page.live ? 'ok' : ''}` }, page.live ? 'Live' : 'Off')),
    h('p', { class: 'muted small' }, 'One link for your bio, posts and messages. It lists every app selling this event, so buyers pick the one they already use. It also helps the event show in Google search.'),
    page.live ? h('div', { class: 'stack' },
      h('div', { class: 'mono' }, url),
      h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => copy(url) }, icon('copy'), 'Copy link'), h('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener' }, icon('out'), 'Open page'), toggle),
      !liveLinks.length && !d.listings.some((l) => l.platform === 'route' && l.status === 'live') ? h('p', { class: 'notice warn small' }, 'No ticket links yet. Publish to an app, or paste the link when you mark an app as posted.') : null,
      h('div', { class: 'grid-3' },
        h('div', { class: 'tile' }, h('span', { class: 'muted small' }, 'Page views'), h('span', { class: 'big' }, num(page.views)), h('span', { class: 'src' }, 'Counted by ROUTE, no cookies')),
        ...liveLinks.map((l) => h('div', { class: 'tile' }, h('span', { class: 'muted small' }, `Clicks to ${platformName(l.platform)}`), h('span', { class: 'big' }, num(page.clicks[l.platform] || 0)), h('span', { class: 'src' }, 'From the event page')))))
      : h('div', { class: 'row' }, toggle));
}

function repsSection(d, reload) {
  const name = h('input', { placeholder: 'Rep name', 'aria-label': 'Rep name' });
  const code = h('input', { placeholder: 'Code, for example JAMES', 'aria-label': 'Rep code', style: { textTransform: 'uppercase' } });
  const err = h('p', { class: 'field-error', role: 'alert' });
  const add = h('button', { class: 'small primary' }, 'Add rep');
  add.addEventListener('click', busy(add, async () => {
    err.textContent = '';
    try { await api(`/api/brands/${d.event.brand_id}/reps`, { method: 'POST', body: { name: name.value, code: code.value } }); reload(); }
    catch (e) { err.textContent = e.message; }
  }));
  const base = d.page.slug ? `${location.origin}/e/${d.page.slug}` : '';
  return h('section', { class: 'card stack' },
    h('h2', {}, 'Reps'),
    h('p', { class: 'muted small' }, 'Each rep gets their own link and code. ROUTE counts views and ticket clicks from their link on every app. Ask FIXR to set up the same code as a promo code and ROUTE also counts the tickets sold with it.'),
    d.reps.length ? h('div', { class: 'list' }, d.reps.map((r) => h('div', { class: 'stack', style: { gap: '8px' } },
      h('div', { class: 'row between' },
        h('span', {}, h('b', {}, r.name), h('span', { class: 'muted small' }, ` · code ${r.code}`)),
        h('span', { class: 'small' }, `${num(r.views)} views · ${num(r.clicks)} ${r.clicks === 1 ? "click" : "clicks"} · ${num(r.tickets)} ${r.tickets === 1 ? "ticket" : "tickets"}${r.gross_pence ? ` · ${money(r.gross_pence)}` : ''}`)),
      d.page.live ? h('div', { class: 'row' }, h('span', { class: 'mono', style: { flex: 1 } }, `${base}?r=${r.code}`), h('button', { class: 'small', onclick: () => copy(`${base}?r=${r.code}`) }, icon('copy'), 'Copy link')) : null,
      h('div', { class: 'row' }, h('button', { class: 'small ghost danger', onclick: async () => { await api(`/api/reps/${r.id}`, { method: 'DELETE' }).catch((e) => toast(e.message)); reload(); } }, 'Remove rep')))))
      : h('p', { class: 'muted small' }, 'No reps yet.'),
    !d.page.live && d.reps.length ? h('p', { class: 'notice warn small' }, 'Turn on the event page to give reps their links.') : null,
    h('div', { class: 'grid-2' }, name, code), err, h('div', {}, add));
}

// Orders taken on ROUTE itself. Other apps keep their own order lists.
async function ordersSection(d) {
  if (!d.listings.some((l) => l.platform === 'route')) return null;
  const { orders } = await api(`/api/events/${d.event.id}/orders`);
  const tickets = orders.reduce((n, o) => n + (o.tickets || 0), 0);
  const takings = orders.reduce((n, o) => n + (o.total_pence || 0), 0);
  return h('section', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Orders on ROUTE'), orders.length ? h('span', { class: 'muted small' }, `${num(tickets)} ${tickets === 1 ? 'ticket' : 'tickets'} · ${money(takings)}`) : null),
    orders.length ? h('div', { class: 'stack', style: { gap: '0' } }, orders.slice(0, 50).map((o) => h('div', { class: 'row between order-row' },
      h('span', {}, h('b', {}, o.name || 'Name removed'), h('span', { class: 'muted small' }, ` · ${o.tickets} ${o.tickets === 1 ? 'ticket' : 'tickets'}${o.rep ? ` · rep ${o.rep}` : ''}`)),
      h('span', { class: 'small' }, o.total_pence ? money(o.total_pence) : 'Free'))))
      : h('p', { class: 'muted small' }, 'No orders yet. Share your event page link to start selling.'),
    orders.length > 50 ? h('p', { class: 'muted small' }, `Showing the latest 50 of ${num(orders.length)}.`) : null);
}

async function doorSection(d, reload) {
  const id = d.event.id;
  const [sum, links] = await Promise.all([api(`/api/events/${id}/door/summary`), api(`/api/events/${id}/door-links`)]);
  const appName = (p) => (p === 'guestlist' ? 'Guest list' : platformName(p));
  const totals = sum.by_app.reduce((t, r) => [t[0] + (r.tickets || 0), t[1] + (r.arrived || 0)], [0, 0]);
  const fixrLinked = d.listings.some((l) => l.platform === 'fixr' && l.external_id);

  const importBtn = h('button', { class: 'small', type: 'button' }, icon('copy'), 'Add a guest list file');
  importBtn.addEventListener('click', () => importDoorFile(d, reload));
  const guestBtn = h('button', { class: 'small', type: 'button' }, icon('plus'), 'Add to guest list');
  guestBtn.addEventListener('click', () => addGuest(d, reload));
  const linkBtn = h('button', { class: 'small', type: 'button' }, icon('link'), 'Door staff link');
  linkBtn.addEventListener('click', () => newDoorLink(d, reload));

  return h('section', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Door list'), totals[0] ? h('span', { class: 'muted small' }, `${num(totals[1])} of ${num(totals[0])} in`) : null),
    h('p', { class: 'muted small' }, 'Every ticket from every app and your guest list in one list, scanned on any phone. No separate scanner for each app.'),
    sum.by_app.length ? h('div', { class: 'apps-grid' }, sum.by_app.map((r) => h('div', { class: 'app-bal' },
      h('span', { class: 'muted small', style: { fontWeight: 600 } }, appName(r.platform)),
      h('span', { class: 'big' }, `${num(r.arrived)} / ${num(r.tickets)}`),
      h('span', { class: 'small' }, r.tickets ? `${Math.round(((r.arrived || 0) / r.tickets) * 100)}% came in` : 'No tickets yet'),
      h('div', { class: 'bar', role: 'presentation' }, h('i', { style: { width: `${r.tickets ? Math.max(2, ((r.arrived || 0) / r.tickets) * 100) : 0}%` } })))))
      : h('p', { class: 'muted small' }, 'No one on the door list yet.'),
    h('p', { class: 'muted small' }, fixrLinked ? 'FIXR tickets are added automatically as they sell. For other apps, download the guest list from the app and add the file here.'
      : 'For each app, download its guest list and add the file here. Once FIXR is connected, its tickets are added automatically.'),
    h('div', { class: 'row', style: { flexWrap: 'wrap' } },
      h('a', { class: 'btn primary', href: `#/events/${id}/door` }, icon('scan'), 'Open door scanner'), importBtn, guestBtn, linkBtn),
    links.links.length ? h('div', { class: 'stack', style: { gap: '8px' } }, h('h3', {}, 'Door staff links'),
      ...links.links.map((l) => {
        const off = h('button', { class: 'small ghost danger', type: 'button' }, 'Switch off');
        off.addEventListener('click', busy(off, async () => { await api(`/api/door-links/${l.id}`, { method: 'DELETE' }); reload(); }));
        return h('div', { class: 'row between' }, h('span', {}, h('b', {}, l.label), h('span', { class: 'muted small' }, ' · can scan this event only, no money shown')), off);
      })) : null);
}

function importDoorFile(d, reload) {
  const apps = [...new Set(d.listings.filter((l) => P(l.platform).kind !== 'social').map((l) => l.platform))];
  const which = h('select', { 'aria-label': 'Which app is this file from?' }, [...apps.map((a) => h('option', { value: a }, platformName(a))), h('option', { value: 'guestlist' }, 'Guest list (not an app)')]);
  const file = h('input', { type: 'file', accept: '.csv,text/csv' });
  const info = h('div', { class: 'stack small' });
  const go = h('button', { class: 'primary', type: 'button', disabled: true }, 'Add to door list');
  let parsed = null;
  file.addEventListener('change', async () => {
    parsed = null; go.disabled = true;
    const f = file.files[0];
    if (!f) return;
    const r = doorRowsFromCsv(await f.text());
    if (r.error) { info.replaceChildren(h('p', { class: 'notice bad' }, r.error)); return; }
    parsed = r;
    const label = { code: 'Ticket code', name: 'Name', first_name: 'First name', last_name: 'Last name', email: 'Email', phone: 'Phone', ticket_type: 'Ticket type', order_ref: 'Order', admits: 'Quantity', marketing: 'Marketing answer' };
    info.replaceChildren(
      h('p', { class: 'notice ok' }, `${num(r.rows.length)} ${r.rows.length === 1 ? 'ticket' : 'tickets'} found.`),
      h('p', { class: 'muted' }, 'Columns used: ' + r.columns.map(([k, col]) => `${label[k]} ("${col}")`).join(', ')),
      r.columns.some(([k]) => k === 'code') ? null : h('p', { class: 'notice warn' }, 'No ticket code column found, so the door will search by name only.'));
    go.disabled = false;
  });
  const m = modal('Add a guest list file', h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, 'Download the guest list or attendee list from the app as a CSV file, then add it here. Adding the same file again updates it, and anyone already let in stays let in.'),
    h('label', { class: 'stack', style: { gap: '6px' } }, h('span', {}, 'Which app is it from?'), which),
    h('label', { class: 'stack', style: { gap: '6px' } }, h('span', {}, 'File'), file),
    info, go));
  go.addEventListener('click', busy(go, async () => {
    const rows = parsed.rows;
    for (let i = 0; i < rows.length; i += 200) {
      go.textContent = `Adding ${Math.min(i + 200, rows.length)} of ${rows.length}…`;
      await api(`/api/events/${d.event.id}/door/import`, { method: 'POST', body: { platform: which.value, rows: rows.slice(i, i + 200) } });
    }
    m.close(); toast(`${num(rows.length)} added to the door list`); reload();
  }));
}

function addGuest(d, reload) {
  const name = h('input', { placeholder: 'Full name', 'aria-label': 'Guest name', autocomplete: 'off' });
  const email = h('input', { type: 'email', placeholder: 'Email (optional)', 'aria-label': 'Guest email' });
  const admits = h('input', { type: 'number', min: 1, max: 50, value: 1, 'aria-label': 'Number of people' });
  const type = h('select', { 'aria-label': 'Type' }, ['Guest list', 'Comp', 'Artist', 'Staff', 'Press'].map((t) => h('option', {}, t)));
  const err = h('p', { class: 'field-error', role: 'alert' });
  const save = h('button', { class: 'primary', type: 'button' }, 'Add');
  const m = modal('Add to guest list', h('div', { class: 'stack' }, name, email,
    h('div', { class: 'grid-2' }, h('label', { class: 'stack', style: { gap: '6px' } }, h('span', { class: 'small' }, 'People'), admits), h('label', { class: 'stack', style: { gap: '6px' } }, h('span', { class: 'small' }, 'Type'), type)),
    err, save));
  save.addEventListener('click', busy(save, async () => {
    err.textContent = '';
    try { await api(`/api/events/${d.event.id}/door/guests`, { method: 'POST', body: { name: name.value, email: email.value, admits: Number(admits.value), ticket_type: type.value } }); m.close(); toast('Added'); reload(); }
    catch (e) { err.textContent = e.message; }
  }));
  name.focus();
}

function newDoorLink(d, reload) {
  const label = h('input', { placeholder: 'For example Main door or Sam', 'aria-label': 'Who or which door', maxlength: 40 });
  const out = h('div', { class: 'stack' });
  const make = h('button', { class: 'primary', type: 'button' }, 'Make link');
  modal('Door staff link', h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, 'Anyone with this link can scan tickets for this event only. They cannot see money, other events or anyone\'s email. Switch it off at any time.'),
    label, make, out), { onClose: reload });
  make.addEventListener('click', busy(make, async () => {
    const r = await api(`/api/events/${d.event.id}/door-links`, { method: 'POST', body: { label: label.value } });
    make.hidden = true; label.disabled = true;
    out.replaceChildren(h('p', { class: 'notice ok small' }, 'Send this to them. It is only shown once.'), h('div', { class: 'mono' }, r.url),
      h('button', { class: 'small', type: 'button', onclick: () => copy(r.url) }, icon('copy'), 'Copy link'));
  }));
}
