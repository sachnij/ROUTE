import { h, api, toast, money, fmtDate, fmtTime, busy } from './ui.js';
import { state, brand, go } from './app.js';

const GENRES = ['House', 'Techno', 'Drum and bass', 'R&B and hip hop', 'Afrobeats', 'Garage', 'Pop and chart', 'Live music', 'Comedy', 'Sport screening', 'Social', 'Other'];
const AGES = [['No limit', null], ['16+', 16], ['18+', 18], ['21+', 21]];

function blankDraft() {
  return {
    event: { title: '', genre: '', min_age: 18, description: '', starts_at: '', ends_at: '', last_entry: '', venue_name: '', address: '', city: '', postcode: '', capacity: '' },
    tickets: [{ name: 'General admission', price: '', quantity: '' }],
    platforms: {},
  };
}

export async function wizardView(editId) {
  const draft = blankDraft();
  let connected = [];
  if (editId) {
    const d = await api(`/api/events/${editId}`);
    Object.assign(draft.event, d.event, { last_entry: d.event.last_entry || '', capacity: d.event.capacity || '' });
    draft.tickets = d.tickets.map((t) => ({ name: t.name, price: (t.price_pence / 100).toFixed(2), quantity: String(t.quantity) }));
  } else {
    connected = (await api(`/api/brands/${brand().id}/connections`)).connections.map((c) => c.platform);
  }
  const steps = editId ? ['basics', 'when', 'tickets', 'review'] : ['basics', 'when', 'tickets', 'sell', 'review'];
  let step = 0;
  const wrap = h('div', { class: 'stack' });

  const draw = () => {
    const name = steps[step];
    const body = { basics, when, tickets, sell, review }[name]();
    const errors = h('div', { role: 'alert', class: 'field-error' });
    const next = h('button', { class: 'primary', type: 'button' }, step === steps.length - 1 ? (editId ? 'Save changes' : 'Create event') : 'Continue');
    next.addEventListener('click', busy(next, async () => {
      const problem = check(name);
      if (problem) { errors.textContent = problem; return; }
      if (step < steps.length - 1) { step++; draw(); return; }
      await save();
    }));
    wrap.replaceChildren(
      h('div', { class: 'stack', style: { gap: '4px' } },
        h('p', { class: 'muted small' }, `Step ${step + 1} of ${steps.length}`),
        h('h1', {}, editId ? 'Edit event' : 'New event')),
      h('div', { class: 'steps', 'aria-hidden': 'true' }, steps.map((_, i) => h('i', { class: i <= step ? 'done' : '' }))),
      body, errors,
      h('div', { class: 'wizard-foot' },
        step ? h('button', { type: 'button', onclick: () => { step--; draw(); } }, 'Back') : h('a', { class: 'btn', href: editId ? `#/events/${editId}` : '#/' }, 'Cancel'),
        next));
    wrap.querySelector('input, textarea')?.focus();
  };

  // --- steps ---------------------------------------------------------
  const e = draft.event;
  const bind = (key, attrs = {}) => {
    const el = h(attrs.multiline ? 'textarea' : 'input', { ...attrs, multiline: null, value: e[key] ?? '' });
    el.addEventListener('input', () => { e[key] = el.value; el.removeAttribute('aria-invalid'); });
    return el;
  };
  const chips = (list, key) => h('div', { class: 'chips', role: 'group' }, list.map(([label, value]) =>
    h('button', { type: 'button', class: 'chip', 'aria-pressed': String(e[key] === value), onclick: (ev) => {
      e[key] = value; ev.currentTarget.parentElement.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === ev.currentTarget)));
    } }, label)));

  function basics() {
    return h('div', { class: 'card stack' },
      h('label', {}, 'Event name', bind('title', { placeholder: 'For example Saturday Sessions', maxlength: 200 })),
      h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { style: { fontWeight: 600 } }, 'What kind of event'), chips(GENRES.map((g) => [g, g]), 'genre')),
      h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { style: { fontWeight: 600 } }, 'Age limit'), chips(AGES, 'min_age')),
      h('label', {}, 'Description', h('span', { class: 'hint' }, 'What happens, who is playing, dress code, anything buyers should know. Blank lines start a new paragraph.'), bind('description', { multiline: true })));
  }

  function when() {
    return h('div', { class: 'stack' },
      h('div', { class: 'card stack' }, h('h2', {}, 'When'),
        h('div', { class: 'grid-2' },
          h('label', {}, 'Starts', bind('starts_at', { type: 'datetime-local' })),
          h('label', {}, 'Ends', h('span', { class: 'hint' }, 'Past midnight? Pick the next day.'), bind('ends_at', { type: 'datetime-local' }))),
        h('label', {}, 'Last entry (optional)', bind('last_entry', { type: 'datetime-local' }))),
      h('div', { class: 'card stack' }, h('h2', {}, 'Where'),
        h('label', {}, 'Venue name', bind('venue_name', { autocomplete: 'off' })),
        h('label', {}, 'Address', bind('address', { autocomplete: 'street-address' })),
        h('div', { class: 'grid-2' }, h('label', {}, 'Town or city', bind('city')), h('label', {}, 'Postcode', bind('postcode', { autocomplete: 'postal-code' }))),
        h('label', {}, 'Venue capacity (optional)', h('span', { class: 'hint' }, 'ROUTE never sells more than this across all apps.'), bind('capacity', { type: 'number', min: 1, inputmode: 'numeric' }))));
  }

  function tickets() {
    const list = h('div', { class: 'stack' });
    const total = h('p', { class: 'muted small' });
    const recount = () => { total.textContent = `Total: ${draft.tickets.reduce((s, t) => s + (Number(t.quantity) || 0), 0)} tickets`; };
    const drawRows = () => {
      list.replaceChildren(...draft.tickets.map((t, i) => {
        const inp = (key, attrs) => { const el = h('input', { ...attrs, value: t[key] }); el.addEventListener('input', () => { t[key] = el.value; recount(); }); return el; };
        return h('div', { class: 'ticket-row' },
          h('label', {}, 'Ticket name', inp('name', { placeholder: 'Early bird' })),
          h('label', {}, 'Price (£)', inp('price', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: '0 for free' })),
          h('label', {}, 'How many', inp('quantity', { type: 'number', min: 1, inputmode: 'numeric' })),
          h('button', { type: 'button', class: 'ghost small', 'aria-label': `Remove ${t.name || 'ticket'}`, disabled: draft.tickets.length === 1, onclick: () => { draft.tickets.splice(i, 1); drawRows(); } }, 'Remove'));
      }));
      recount();
    };
    drawRows();
    return h('div', { class: 'card stack' }, h('h2', {}, 'Tickets'), h('p', { class: 'muted small' }, 'Prices are face value. Each app adds its own booking fee.'), list, total,
      h('button', { type: 'button', onclick: () => { draft.tickets.push({ name: '', price: '', quantity: '' }); drawRows(); } }, '+ Add ticket type'));
  }

  function sell() {
    const total = draft.tickets.reduce((s, t) => s + (Number(t.quantity) || 0), 0);
    const ticketing = state.platforms.filter((p) => p.kind === 'ticketing');
    const card = (p) => {
      const isConnected = p.id === 'route' || connected.includes(p.id);
      const auto = p.publish === 'api';
      const selected = !!draft.platforms[p.id];
      const alloc = h('input', { type: 'number', min: 1, max: total, inputmode: 'numeric', placeholder: `All ${total}`, value: draft.platforms[p.id]?.allocation || '', 'aria-label': `Tickets on ${p.name}` });
      alloc.addEventListener('input', () => { if (draft.platforms[p.id]) draft.platforms[p.id].allocation = alloc.value; });
      const btn = h('button', { type: 'button', class: 'choice', 'aria-pressed': String(selected), disabled: auto && !isConnected },
        h('span', { class: 't' }, p.name),
        h('span', { class: `pill ${auto ? (isConnected ? 'ok' : '') : 'warn'}` }, auto ? (isConnected ? 'Publishes automatically' : 'Connect first') : 'Copy and paste pack'),
        h('span', { class: 'd' }, p.salesNote));
      btn.addEventListener('click', () => {
        if (draft.platforms[p.id]) delete draft.platforms[p.id]; else draft.platforms[p.id] = { allocation: alloc.value };
        btn.setAttribute('aria-pressed', String(!!draft.platforms[p.id]));
        allocWrap.hidden = !draft.platforms[p.id] || p.kind !== 'ticketing';
      });
      const allocWrap = h('label', { class: 'small', hidden: !selected || p.kind !== 'ticketing' }, 'Tickets on this app', alloc);
      return h('div', { class: 'stack', style: { gap: '8px' } }, btn, allocWrap,
        auto && !isConnected ? h('a', { class: 'small', href: '#/connections' }, `Connect ${p.name}`) : null);
    };
    const fb = state.platforms.find((p) => p.id === 'facebook');
    return h('div', { class: 'stack' },
      h('div', { class: 'card stack' }, h('h2', {}, 'Where to sell'),
        h('p', { class: 'muted small' }, 'Pick every app this event should go on. You can split your tickets between apps, for example 200 on FIXR and 100 on Fatsoma. Leave the number blank to offer all tickets on that app.'),
        h('div', { class: 'choices' }, ticketing.map(card))),
      fb ? h('div', { class: 'card stack' }, h('h2', {}, 'Promote'), h('div', { class: 'choices' }, card(fb))) : null);
  }

  function review() {
    const rows = [
      ['Name', e.title], ['Type', [e.genre, e.min_age ? `${e.min_age}+` : 'No age limit'].filter(Boolean).join(', ')],
      ['When', `${fmtDate(e.starts_at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${fmtTime(e.starts_at)} to ${fmtTime(e.ends_at)}${e.last_entry ? `, last entry ${fmtTime(e.last_entry)}` : ''}`],
      ['Where', [e.venue_name, e.address, e.city, e.postcode].filter(Boolean).join(', ') || 'Not set'],
      ['Tickets', draft.tickets.map((t) => `${t.name}: ${Number(t.price) ? money(Math.round(Number(t.price) * 100)) : 'Free'} × ${t.quantity}`).join('\n')],
    ];
    if (!editId) rows.push(['Apps', Object.entries(draft.platforms).map(([id, v]) => `${state.platforms.find((p) => p.id === id).name}${v.allocation ? ` (${v.allocation} tickets)` : ''}`).join('\n') || 'None yet']);
    return h('div', { class: 'card stack' }, h('h2', {}, 'Check everything'),
      h('div', { class: 'list' }, rows.map(([k, v]) => h('div', { class: 'row', style: { alignItems: 'start' } }, h('span', { class: 'muted', style: { width: '110px', flex: 'none' } }, k), h('span', { style: { whiteSpace: 'pre-line', flex: 1 } }, v)))),
      editId ? h('p', { class: 'notice' }, 'When you save, ROUTE updates the apps that allow it and tells you which ones to update by hand.')
        : h('p', { class: 'notice' }, 'Creating the event does not put it live yet. You choose when to publish on the next screen.'));
  }

  // --- validation and save ------------------------------------------
  function check(name) {
    const mark = (sel) => wrap.querySelector(sel)?.setAttribute('aria-invalid', 'true');
    if (name === 'basics' && !e.title.trim()) { mark('input'); return 'Give the event a name.'; }
    if (name === 'when') {
      if (!e.starts_at) return 'Pick when the event starts.';
      if (!e.ends_at) return 'Pick when the event ends.';
      if (e.ends_at <= e.starts_at) return 'The end must be after the start. If it finishes after midnight, pick the next day.';
      if (e.last_entry && (e.last_entry < e.starts_at || e.last_entry > e.ends_at)) return 'Last entry must be between the start and the end.';
      if (!e.venue_name.trim()) return 'Add the venue name.';
    }
    if (name === 'tickets') {
      for (const t of draft.tickets) {
        if (!t.name.trim()) return 'Every ticket type needs a name.';
        if (t.price === '' || Number(t.price) < 0) return `Set a price for ${t.name}. Use 0 for free tickets.`;
        if (!(Number(t.quantity) > 0)) return `Set how many ${t.name} tickets there are.`;
      }
      const total = draft.tickets.reduce((s, t) => s + Number(t.quantity), 0);
      if (e.capacity && total > Number(e.capacity)) return `You have ${total} tickets but the venue holds ${e.capacity}.`;
    }
    if (name === 'sell') {
      const total = draft.tickets.reduce((s, t) => s + Number(t.quantity), 0);
      for (const [id, v] of Object.entries(draft.platforms)) if (v.allocation && (Number(v.allocation) < 1 || Number(v.allocation) > total)) return `Tickets on ${id} must be between 1 and ${total}.`;
    }
    return null;
  }

  async function save() {
    const body = {
      event: { ...e, min_age: e.min_age || null, capacity: e.capacity || null, last_entry: e.last_entry || null },
      tickets: draft.tickets.map((t) => ({ name: t.name, price_pence: Math.round(Number(t.price) * 100), quantity: Number(t.quantity) })),
      platforms: Object.entries(draft.platforms).map(([platform, v]) => ({ platform, allocation: v.allocation ? Number(v.allocation) : null })),
    };
    if (editId) {
      const r = await api(`/api/events/${editId}`, { method: 'PUT', body });
      const manual = r.results.filter((x) => x.result !== 'updated').length;
      toast(manual ? `Saved. ${manual} ${manual === 1 ? 'app needs' : 'apps need'} updating by hand.` : 'Saved and updated everywhere.');
      go(`#/events/${editId}`);
    } else {
      const r = await api(`/api/brands/${brand().id}/events`, { method: 'POST', body });
      sessionStorage.setItem('route.justCreated', r.id);
      go(`#/events/${r.id}`);
    }
  }

  draw();
  return wrap;
}
