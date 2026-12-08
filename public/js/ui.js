// Small shared helpers. h() builds DOM nodes without innerHTML, so text is always safe.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  events: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  plus: 'M12 5v14M5 12h14',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  calendar: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8 12h2M14 12h2M8 16h2',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10',
  people: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1a4 4 0 0 0-3-3.9M15.5 4.1a3 3 0 0 1 0 5.8',
  door: 'M5 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M3 21h18M13.5 12h.01',
  bolt: 'M13 3 5 14h6l-1 7 8-11h-6z',
  out: 'M15 3h6v6M10 14 21 3M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5',
};
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); svg.append(p);
  return svg;
}

export async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body instanceof Blob || opts.body instanceof ArrayBuffer) { init.body = opts.body; init.headers['Content-Type'] = opts.type; }
  else if (opts.body !== undefined) { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth')) { location.hash = '#/signin'; throw new Error(data.error || 'Please sign in.'); }
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

let toastTimer;
export function toast(message) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, message);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3200);
}

export function modal(title, body, { onClose } = {}) {
  const d = h('dialog', { 'aria-label': title },
    h('div', { class: 'modal-body' },
      h('div', { class: 'row between' }, h('h2', {}, title), h('button', { class: 'ghost small', onclick: () => d.close(), 'aria-label': 'Close' }, 'Close')),
      body));
  d.addEventListener('close', () => { d.remove(); onClose?.(); });
  document.body.append(d);
  d.showModal();
  return d;
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { toast('Could not copy. Select the text and copy it by hand.'); }
}

export const money = (p) => '£' + (Number(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const num = (n) => Number(n || 0).toLocaleString('en-GB');

export function fmtDate(local, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  if (!local) return '';
  return new Date(local.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
}
export const fmtTime = (local) => (local ? local.slice(11, 16) : '');

const STATUS = {
  not_started: ['Not sent', ''], draft: ['Draft', 'info'], live: ['Live', 'ok'], posted: ['Live, posted by hand', 'ok'],
  failed: ['Failed', 'bad'], to_post: ['To post', 'warn'], needs_update: ['Needs updating', 'warn'], cancelled: ['Cancelled', ''],
};
export function statusPill(status, prefix) {
  const [label, cls] = STATUS[status] || [status, ''];
  return h('span', { class: `pill ${cls}` }, prefix ? `${prefix}: ${label}` : label);
}

export function busy(button, fn) {
  return async (...args) => {
    const was = button.textContent;
    button.disabled = true; button.textContent = 'Working…';
    try { return await fn(...args); }
    catch (e) { toast(e.message); }
    finally { button.disabled = false; button.textContent = was; }
  };
}

export function bars(counts, order) {
  const entries = (order ? order.filter((k) => counts[k]).map((k) => [k, counts[k]]) : Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8));
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  if (!entries.length) return h('p', { class: 'muted small' }, 'No data yet.');
  return h('div', { class: 'bars' }, entries.map(([k, v]) => h('div', { class: 'bar' },
    h('span', {}, k), h('div', { class: 'track', role: 'img', 'aria-label': `${k}: ${Math.round((v / total) * 100)}%` }, h('div', { class: 'fill', style: { width: `${(v / total) * 100}%` } })),
    h('span', { class: 'v' }, `${Math.round((v / total) * 100)}%`))));
}
