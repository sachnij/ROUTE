import { h, icon, api, toast, money, num, fmtDate, fmtTime, statusPill, busy } from './ui.js';
import { wizardView } from './wizard.js';
import { eventView } from './event.js';
import { connectionsView } from './connections.js';
import { doorView } from './door.js';
import { peopleView } from './people.js';

export const state = { user: null, brands: [], brandId: localStorage.getItem('route.brand'), platforms: [] };
export const brand = () => state.brands.find((b) => b.id === state.brandId) || state.brands[0];
export const platformName = (id) => state.platforms.find((p) => p.id === id)?.name || id;

const root = document.getElementById('app');

function setAccent() {
  document.documentElement.style.setProperty('--accent', brand()?.accent || '#5b5bd6');
}

export async function loadMe() {
  const me = await api('/api/me');
  state.user = me.user; state.brands = me.brands;
  if (!state.brands.find((b) => b.id === state.brandId)) state.brandId = state.brands[0]?.id;
  setAccent();
}

// ---------------------------------------------------------------- router

const routes = [
  [/^#\/signin$/, signinView, { bare: true }],
  [/^#\/welcome$/, welcomeView, { bare: true }],
  [/^#\/$|^$|^#$/, homeView, { nav: 'home' }],
  [/^#\/events(\?.*)?$/, eventsView, { nav: 'events' }],
  [/^#\/new$/, () => wizardView(), { nav: 'new' }],
  [/^#\/events\/([\w-]+)\/edit$/, (m) => wizardView(m[1]), { nav: 'events' }],
  [/^#\/events\/([\w-]+)$/, (m) => eventView(m[1]), { nav: 'events' }],
  [/^#\/connections$/, connectionsView, { nav: 'connections' }],
  [/^#\/people$/, peopleView, { nav: 'people' }],
  [/^#\/events\/([\w-]+)\/door$/, (m) => doorView({ eventId: m[1] }), { bare: true, auth: true }],
  [/^#\/door\/([\w-]+)$/, (m) => doorView({ token: m[1] }), { bare: true }],
];

export function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

async function render() {
  const hash = location.hash || '#/';
  const [re, view, opts] = routes.find(([r]) => r.test(hash)) || routes[2];
  if ((!opts.bare || opts.auth) && !state.user) {
    try { await loadMe(); } catch { return; }
    if (!state.brands.length) return go('#/welcome');
  }
  if (!state.platforms.length) state.platforms = (await api('/api/platforms')).platforms;
  let content;
  try { content = await view(hash.match(re)); }
  catch (e) { content = h('div', { class: 'notice bad' }, e.message); }
  root.replaceChildren(opts.bare ? content : shell(opts.nav, content));
  window.scrollTo(0, 0);
  root.querySelector('h1')?.setAttribute('tabindex', '-1');
}
window.addEventListener('hashchange', render);
render();

// ---------------------------------------------------------------- shell

function shell(active, content) {
  const links = [['home', '#/', 'Home'], ['events', '#/events', 'Events'], ['new', '#/new', 'New event'], ['people', '#/people', 'People'], ['connections', '#/connections', 'Connections']];
  const iconFor = { home: 'home', events: 'events', new: 'plus', people: 'people', connections: 'link' };
  const nav = (cls) => h('nav', { class: cls, 'aria-label': 'Main' }, links.map(([k, href, label]) =>
    h('a', { href, 'aria-current': active === k ? 'page' : null }, icon(iconFor[k]), h('span', {}, label))));
  return h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'logo' }, 'ROUTE', h('span', {}, '.')),
      brandSwitcher(),
      nav('nav'),
      h('div', { class: 'side-foot' },
        h('p', { class: 'tiny muted', style: { padding: '0 12px' } }, state.user?.email),
        h('button', { class: 'ghost small', onclick: signOut }, 'Sign out'))),
    h('main', { id: 'main' },
      h('div', { class: 'mobile-top' }, h('div', { class: 'logo', style: { padding: 0 } }, 'ROUTE', h('span', {}, '.')), h('div', { style: { minWidth: '50%' } }, brandSwitcher())),
      content),
    nav('tabbar'));
}

function brandSwitcher() {
  const select = h('select', { class: 'brand-select', 'aria-label': 'Brand', onchange: (e) => {
    if (e.target.value === '__new') { e.target.value = state.brandId; return addBrand(); }
    state.brandId = e.target.value; localStorage.setItem('route.brand', state.brandId); setAccent(); render();
  } }, state.brands.map((b) => h('option', { value: b.id, selected: b.id === brand()?.id ? 'selected' : null }, b.name)), h('option', { value: '__new' }, '+ Add a brand'));
  return select;
}

async function signOut() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null; go('#/signin');
}

// ---------------------------------------------------------------- sign in

function signinView() {
  let email = '';
  const wrap = h('div', { class: 'auth' });
  const stepEmail = () => {
    const input = h('input', { type: 'email', autocomplete: 'email', required: true, placeholder: 'you@example.com', value: email });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const btn = h('button', { class: 'primary', type: 'submit' }, 'Send me a code');
    const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); busy(btn, async () => {
      email = input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = 'Enter a valid email address.'; input.setAttribute('aria-invalid', 'true'); return; }
      const r = await api('/api/auth/start', { method: 'POST', body: { email } });
      stepCode(r.dev_code);
    })(); } }, h('label', {}, 'Email', input), err, btn);
    wrap.replaceChildren(
      h('div', { class: 'logo', style: { padding: 0 } }, 'ROUTE', h('span', {}, '.')),
      h('div', { class: 'stack' }, h('h1', {}, 'Create once. Live everywhere.'), h('p', { class: 'muted' }, 'Sign in with your email. We send you a code, no password needed.')),
      h('div', { class: 'card' }, form));
    input.focus();
  };
  const stepCode = (devCode) => {
    const input = h('input', { class: 'code-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', 'aria-label': 'Six digit code' });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const btn = h('button', { class: 'primary', type: 'submit' }, 'Sign in');
    const submit = () => busy(btn, async () => {
      try {
        const r = await api('/api/auth/verify', { method: 'POST', body: { email, code: input.value } });
        await loadMe();
        go(state.brands.length ? '#/' : '#/welcome');
        if (r.new_user) toast('Welcome to ROUTE');
      } catch (e) { err.textContent = e.message; input.setAttribute('aria-invalid', 'true'); }
    })();
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, ''); if (input.value.length === 6) submit(); });
    wrap.replaceChildren(
      h('div', { class: 'stack' }, h('h1', {}, 'Check your email'), h('p', { class: 'muted' }, `We sent a six digit code to ${email}. It works for 10 minutes.`)),
      devCode ? h('div', { class: 'notice warn' }, `Test mode: your code is ${devCode}. Real emails are not set up yet.`) : null,
      h('div', { class: 'card' }, h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); submit(); } }, input, err, btn,
        h('button', { type: 'button', class: 'ghost small', onclick: stepEmail }, 'Use a different email'))));
    input.focus();
  };
  stepEmail();
  return h('div', { class: 'center-page' }, wrap);
}

// ---------------------------------------------------------------- brands

const SWATCHES = ['#5b5bd6', '#e5484d', '#12a594', '#f76b15', '#d6409f', '#0090ff', '#30a46c', '#111114'];

function brandForm(onDone, firstTime) {
  let accent = SWATCHES[0];
  const name = h('input', { required: true, placeholder: 'For example FANPARK', autocomplete: 'organization' });
  const err = h('p', { class: 'field-error', role: 'alert' });
  const sw = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Brand colour' }, SWATCHES.map((c) =>
    h('button', { type: 'button', class: 'swatch', style: { background: c }, 'aria-label': c, 'aria-pressed': String(c === accent), onclick: (e) => {
      accent = c; sw.querySelectorAll('.swatch').forEach((s) => s.setAttribute('aria-pressed', String(s === e.currentTarget)));
    } })));
  const btn = h('button', { class: 'primary', type: 'submit' }, firstTime ? 'Continue' : 'Add brand');
  return h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); busy(btn, async () => {
    if (!name.value.trim()) { err.textContent = 'Give the brand a name.'; name.setAttribute('aria-invalid', 'true'); return; }
    const r = await api('/api/brands', { method: 'POST', body: { name: name.value, accent } });
    state.brands.push(r.brand); state.brandId = r.brand.id; localStorage.setItem('route.brand', r.brand.id); setAccent();
    onDone();
  })(); } },
  h('label', {}, 'Brand or organiser name', h('span', { class: 'hint' }, 'Each brand keeps its own events, connections and sales.'), name), err,
  h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { style: { fontWeight: 600 } }, 'Accent colour'), sw), btn);
}

async function welcomeView() {
  if (!state.user) await loadMe().catch(() => go('#/signin'));
  return h('div', { class: 'center-page' }, h('div', { class: 'auth' },
    h('div', { class: 'stack' }, h('h1', {}, 'Add your first brand'), h('p', { class: 'muted' }, 'A brand is a promoter name, venue or night. You can add more any time with the plus option.')),
    h('div', { class: 'card' }, brandForm(() => go('#/'), true))));
}

function addBrand() {
  import('./ui.js').then(({ modal }) => {
    const d = modal('Add a brand', brandForm(() => { d.close(); render(); }));
  });
}

// ---------------------------------------------------------------- home

function greeting() {
  const hr = new Date().getHours();
  return hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
}

export function eventRow(e) {
  const d = new Date(e.starts_at.slice(0, 10) + 'T12:00:00Z');
  const total = e.total_tickets || 0;
  return h('a', { class: 'item', href: `#/events/${e.id}` },
    e.image_key ? h('div', { class: 'thumb', style: { backgroundImage: `url(/api/images/${e.image_key})` }, role: 'img', 'aria-label': '' })
      : h('div', { class: 'datebox' }, h('b', {}, d.getUTCDate()), h('span', {}, d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }))),
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('h3', {}, e.title),
      h('p', { class: 'muted small' }, `${fmtDate(e.starts_at)}, ${fmtTime(e.starts_at)}${e.venue_name ? ` · ${e.venue_name}` : ''}`),
      h('div', { class: 'pills', style: { marginTop: '8px' } },
        e.status === 'cancelled' ? statusPill('cancelled', 'Event') : e.listings.map((l) => statusPill(l.status, platformName(l.platform))))),
    h('div', { style: { textAlign: 'right' } },
      e.has_sales_data ? h('div', {}, h('b', {}, num(e.sold)), h('span', { class: 'muted small' }, ` / ${num(total)}`)) : h('span', { class: 'muted small' }, 'No sales data yet'),
      e.has_sales_data ? h('div', { class: 'muted small' }, money(e.gross_pence)) : null));
}

function weekStrip(events) {
  const start = new Date(); start.setHours(12, 0, 0, 0);
  const days = [...Array(7)].map((_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  return h('div', { class: 'week', role: 'list', 'aria-label': 'Next seven days' }, days.map((d, i) => {
    const key = d.toISOString().slice(0, 10);
    const todays = events.filter((e) => e.starts_at.slice(0, 10) === key && e.status !== 'cancelled');
    return h('div', { class: `day${i === 0 ? ' today' : ''}`, role: 'listitem', 'aria-label': `${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}: ${todays.length} events` },
      h('div', { class: 'w' }, d.toLocaleDateString('en-GB', { weekday: 'short' })),
      h('div', { class: 'n' }, d.getDate()),
      h('div', { class: 'dots' }, todays.slice(0, 4).map(() => h('i'))));
  }));
}

async function homeView() {
  const b = brand();
  const data = await api(`/api/brands/${b.id}/dashboard`);
  const s = data.stats;
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = data.events.filter((e) => e.starts_at.slice(0, 10) >= today);
  const name = state.user?.name ? `, ${state.user.name}` : '';
  const context = !data.events.length ? 'Create your first event and ROUTE will put it on every app you choose.'
    : s.to_post ? `${s.to_post} ${s.to_post === 1 ? 'app needs' : 'apps need'} you to post or update an event.`
    : `${upcoming.length} upcoming ${upcoming.length === 1 ? 'event' : 'events'} for ${b.name}.`;
  const salesSrc = s.sales_sources.length ? `From ${s.sales_sources.map(platformName).join(', ')}` : 'Connect an app or upload a sales file';
  return h('div', { class: 'stack-l' },
    h('div', { class: 'stack', style: { gap: '6px' } }, h('h1', {}, `${greeting()}${name}`), h('p', { class: 'muted' }, context)),
    h('div', { class: 'grid-4' },
      tile('Events live', num(s.events_live), 'Upcoming events live on at least one app'),
      tile('Tickets sold', num(s.tickets_sold), salesSrc),
      tile('Money taken', money(s.gross_pence), s.sales_sources.length ? 'Face value, before app fees' : salesSrc),
      tile('Apps connected', num(s.apps_connected), h('a', { href: '#/connections' }, 'Manage connections'))),
    quickActions(data),
    h('section', { class: 'stack' }, h('h2', {}, 'This week'), weekStrip(data.events)),
    byApp(upcoming),
    h('section', { class: 'card stack' },
      h('div', { class: 'row between' }, h('h2', {}, 'Upcoming events'), h('a', { class: 'btn small', href: '#/new' }, icon('plus'), 'New event')),
      upcoming.length ? h('div', { class: 'list' }, upcoming.slice(0, 8).map(eventRow))
        : h('div', { class: 'empty' }, h('p', { class: 'muted' }, 'No upcoming events yet.'), h('a', { class: 'btn primary', href: '#/new' }, 'Create an event'))));
}

function quickActions(data) {
  const needs = data.events.find((e) => e.listings.some((l) => ['to_post', 'needs_update', 'failed'].includes(l.status)));
  const next = data.events.find((e) => e.starts_at.slice(0, 10) >= new Date().toISOString().slice(0, 10) && e.status !== 'cancelled');
  const a = (href, ic, label, primary) => h('a', { class: `quick${primary ? ' primary' : ''}`, href }, h('span', { class: 'qi' }, icon(ic)), h('span', {}, label));
  return h('nav', { class: 'quicks', 'aria-label': 'Quick actions' },
    a('#/new', 'plus', 'New event', true),
    needs ? a(`#/events/${needs.id}`, 'bolt', 'Post or update') : null,
    next ? a(`#/events/${next.id}`, 'events', 'Next event') : null,
    a('#/events?view=calendar', 'calendar', 'Calendar'),
    a('#/connections', 'link', 'Connect an app'));
}

// Sales by app for upcoming events, like balances per account.
function byApp(upcoming) {
  const totals = {};
  for (const e of upcoming) for (const l of e.listings) {
    if (!l.sales_updated) continue;
    const t = (totals[l.platform] ||= { sold: 0, gross: 0 });
    t.sold += l.tickets_sold || 0; t.gross += l.gross_pence || 0;
  }
  const rows = Object.entries(totals).sort((a, b) => b[1].sold - a[1].sold);
  if (!rows.length) return null;
  const all = rows.reduce((n, [, t]) => n + t.sold, 0) || 1;
  return h('section', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, 'Sales by app'), h('span', { class: 'muted small' }, 'Upcoming events')),
    h('div', { class: 'apps-grid' }, rows.map(([p, t]) => h('div', { class: 'app-bal' },
      h('span', { class: 'muted small', style: { fontWeight: 600 } }, platformName(p)),
      h('span', { class: 'big' }, money(t.gross)),
      h('span', { class: 'small' }, `${num(t.sold)} ${t.sold === 1 ? 'ticket' : 'tickets'} · ${Math.round((t.sold / all) * 100)}% of sales`),
      h('div', { class: 'bar', role: 'presentation' }, h('i', { style: { width: `${Math.max(2, (t.sold / all) * 100)}%` } }))))));
}

function tile(label, big, src) {
  return h('div', { class: 'card tile' }, h('span', { class: 'muted small', style: { fontWeight: 600 } }, label), h('span', { class: 'big' }, big), h('span', { class: 'src' }, src));
}

async function eventsView() {
  const data = await api(`/api/brands/${brand().id}/dashboard`);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = data.events.filter((e) => e.starts_at.slice(0, 10) >= today);
  const past = data.events.filter((e) => e.starts_at.slice(0, 10) < today).reverse();
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const view = params.get('view') === 'calendar' ? 'calendar' : 'list';
  const tab = (v, label) => h('a', { class: `seg${view === v ? ' on' : ''}`, href: v === 'list' ? '#/events' : '#/events?view=calendar', 'aria-current': view === v ? 'page' : null }, label);
  return h('div', { class: 'stack-l' },
    h('div', { class: 'row between' }, h('h1', {}, 'Events'), h('a', { class: 'btn primary', href: '#/new' }, icon('plus'), 'New event')),
    h('div', { class: 'segs', role: 'tablist' }, tab('list', 'List'), tab('calendar', 'Calendar')),
    view === 'calendar' ? calendar(data.events, params.get('m')) : [
      h('section', { class: 'card stack' }, h('h2', {}, 'Upcoming'), upcoming.length ? h('div', { class: 'list' }, upcoming.map(eventRow)) : h('p', { class: 'muted' }, 'Nothing coming up.')),
      past.length ? h('section', { class: 'card stack' }, h('h2', {}, 'Past'), h('div', { class: 'list' }, past.map(eventRow))) : null]);
}

function calendar(events, m) {
  const now = new Date();
  const [y, mo] = /^\d{4}-\d{2}$/.test(m || '') ? m.split('-').map(Number) : [now.getFullYear(), now.getMonth() + 1];
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const key = (d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const shift = (n) => { const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `#/events?view=calendar&m=${d.toISOString().slice(0, 7)}`; };
  const todayKey = new Date().toISOString().slice(0, 10);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('div', { class: 'cal-cell empty', 'aria-hidden': 'true' }));
  for (let d = 1; d <= days; d++) {
    const list = events.filter((e) => e.starts_at.slice(0, 10) === key(d));
    cells.push(h('div', { class: `cal-cell${key(d) === todayKey ? ' today' : ''}${list.length ? ' has' : ''}` },
      h('span', { class: 'cal-n' }, d),
      list.map((e) => h('a', { class: `cal-ev${e.status === 'cancelled' ? ' cancelled' : ''}`, href: `#/events/${e.id}` },
        h('b', {}, e.title),
        h('span', {}, e.status === 'cancelled' ? 'Cancelled' : e.has_sales_data ? `${num(e.sold)} / ${num(e.total_tickets)} sold` : fmtTime(e.starts_at))))));
  }
  return h('section', { class: 'card stack' },
    h('div', { class: 'row between' },
      h('a', { class: 'btn small', href: shift(-1), 'aria-label': 'Previous month' }, '‹'),
      h('h2', {}, first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })),
      h('a', { class: 'btn small', href: shift(1), 'aria-label': 'Next month' }, '›')),
    h('div', { class: 'cal-head', 'aria-hidden': 'true' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', {}, d))),
    h('div', { class: 'cal' }, cells),
    (() => {
      const inMonth = events.filter((e) => e.starts_at.slice(0, 7) === key(1).slice(0, 7));
      return inMonth.length ? h('div', { class: 'stack', style: { marginTop: '8px' } }, h('h3', {}, `${inMonth.length} ${inMonth.length === 1 ? 'event' : 'events'} this month`), h('div', { class: 'list' }, inMonth.map(eventRow)))
        : h('p', { class: 'muted small' }, 'No events this month.');
    })());
}
