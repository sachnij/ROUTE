// People: everyone who has bought from this brand, kept per brand and encrypted on the server.
import { h, api, toast, modal, num, fmtDate, busy } from './ui.js';
import { brand, platformName } from './app.js';

export async function peopleView() {
  const b = brand();
  const data = await api(`/api/brands/${b.id}/people`);
  let filter = 'all';
  const q = h('input', { type: 'search', placeholder: 'Search name, email or phone', 'aria-label': 'Search people' });
  const list = h('div', { class: 'list' });
  const count = h('span', { class: 'muted small' });

  const yes = data.people.filter((p) => p.marketing === true);
  const repeat = data.people.filter((p) => p.events > 1);

  const appName = (p) => (p === 'guestlist' ? 'Guest list' : platformName(p));
  function paint() {
    const s = q.value.trim().toLowerCase();
    const rows = data.people.filter((p) => (filter === 'all' || (filter === 'yes' && p.marketing === true) || (filter === 'repeat' && p.events > 1))
      && (!s || p.name.toLowerCase().includes(s) || p.email.includes(s) || p.phone.includes(s)));
    count.textContent = `${num(rows.length)} ${rows.length === 1 ? 'person' : 'people'}`;
    list.replaceChildren(...(rows.length ? rows.slice(0, 300).map(row) : [h('p', { class: 'muted' }, data.people.length ? 'No one matches.' : 'No one yet. People appear here from FIXR sales and guest list files you add on an event.')]));
  }

  function row(p) {
    const del = h('button', { class: 'small ghost danger', type: 'button' }, 'Delete');
    del.addEventListener('click', () => {
      const yesBtn = h('button', { class: 'danger', type: 'button' }, 'Delete for good');
      const noBtn = h('button', { class: 'ghost', type: 'button' }, 'Keep');
      const d = modal('Delete this person?', h('div', { class: 'stack' },
        h('p', {}, `${p.name || p.email} will be removed from ROUTE for good, including their name on past door lists. Your sales totals stay the same.`),
        h('div', { class: 'row' }, yesBtn, noBtn)));
      noBtn.addEventListener('click', () => d.close());
      yesBtn.addEventListener('click', busy(yesBtn, async () => {
        await api(`/api/people/${p.id}`, { method: 'DELETE' });
        data.people = data.people.filter((x) => x.id !== p.id); d.close(); paint(); toast('Deleted');
      }));
    });
    return h('div', { class: 'item person' },
      h('div', { class: 'avatar', 'aria-hidden': 'true' }, (p.name || p.email || '?').trim().charAt(0).toUpperCase()),
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('h3', {}, p.name || 'No name given'),
        h('p', { class: 'muted small', style: { overflowWrap: 'anywhere' } }, [p.email, p.phone].filter(Boolean).join(' · ')),
        h('div', { class: 'pills', style: { marginTop: '6px' } },
          h('span', { class: `pill ${p.marketing === true ? 'ok' : p.marketing === false ? 'bad' : ''}` }, p.marketing === true ? 'Marketing: yes' : p.marketing === false ? 'Marketing: no' : 'Marketing: not asked'),
          ...p.apps.map((a) => h('span', { class: 'pill' }, appName(a))))),
      h('div', { style: { textAlign: 'right' } },
        h('div', {}, h('b', {}, num(p.events)), h('span', { class: 'muted small' }, p.events === 1 ? ' event' : ' events')),
        h('div', { class: 'muted small' }, `${num(p.attended)} came in`),
        h('div', { class: 'muted small' }, `Last ${fmtDate(p.last_seen.replace(' ', 'T'))}`),
        del));
  }

  const seg = (v, label) => {
    const el = h('button', { class: `seg${filter === v ? ' on' : ''}`, type: 'button', 'aria-pressed': String(filter === v) }, label);
    el.addEventListener('click', () => { filter = v; segs.querySelectorAll('.seg').forEach((x) => { x.classList.toggle('on', x === el); x.setAttribute('aria-pressed', String(x === el)); }); paint(); });
    return el;
  };
  const segs = h('div', { class: 'segs' }, seg('all', 'Everyone'), seg('yes', 'Said yes to marketing'), seg('repeat', 'Came more than once'));

  const download = h('button', { class: 'small', type: 'button', disabled: !yes.length }, 'Download marketing list');
  download.addEventListener('click', () => {
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['Name,Email,Phone,Events,Last seen', ...yes.map((p) => [p.name, p.email, p.phone, p.events, p.last_seen.slice(0, 10)].map(cell).join(','))].join('\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `${b.name} marketing list.csv` });
    document.body.append(a); a.click(); a.remove();
  });

  const years = h('select', { 'aria-label': 'Keep people for' }, [1, 2, 3, 4, 5, 6].map((y) => h('option', { value: y, selected: y === data.retention_years }, `${y} ${y === 1 ? 'year' : 'years'}`)));
  years.addEventListener('change', async () => { await api(`/api/brands/${b.id}/retention`, { method: 'PATCH', body: { years: Number(years.value) } }); toast('Saved'); });

  q.addEventListener('input', paint);
  paint();

  return h('div', { class: 'stack-l' },
    h('div', { class: 'stack', style: { gap: '6px' } }, h('h1', {}, 'People'), h('p', { class: 'muted' }, `Everyone who has bought a ticket for ${b.name}, from every app, in one list.`)),
    h('div', { class: 'grid-4' },
      tile('People', num(data.people.length), 'From sales and guest lists'),
      tile('Said yes to marketing', num(yes.length), 'Only these can get newsletters and texts'),
      tile('Came more than once', num(repeat.length), data.people.length ? `${Math.round((repeat.length / data.people.length) * 100)}% of people` : 'Not enough data yet'),
      tile('Kept for', `${data.retention_years}y`, 'After their last event, then removed')),
    h('section', { class: 'card stack' },
      h('div', { class: 'row between' }, segs, h('div', { class: 'row' }, count, download)),
      q, list),
    h('section', { class: 'card stack' },
      h('h2', {}, 'Privacy'),
      h('p', { class: 'muted small' }, `These people belong to ${b.name} and are never shared with another brand. Names, emails and phone numbers are stored encrypted. Each person is removed automatically once this many years pass after their last event. Delete anyone straight away if they ask.`),
      h('label', { class: 'row', style: { gap: '12px' } }, h('span', {}, 'Keep people for'), years)));
}

function tile(label, big, src) {
  return h('div', { class: 'card tile' }, h('span', { class: 'muted small', style: { fontWeight: 600 } }, label), h('span', { class: 'big' }, big), h('span', { class: 'src' }, src));
}
