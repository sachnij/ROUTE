// Door scanner: one list for every app's tickets and the guest list. Works on any phone.
// Keeps a copy on the device and queues check ins when the signal drops, then syncs.
import { h, icon } from './ui.js';
import { platformName } from './app.js';

const POLL_MS = 5000;

const FORMATS = ['qr_code', 'code_128', 'code_39', 'ean_13', 'pdf417', 'aztec', 'data_matrix'];

// Uses the phone's own barcode reader where it has one (Chrome on Android). Otherwise, for example on
// iPhone, loads ROUTE's own copy of the open source ZXing reader from /vendor/barcode. Nothing loads from
// another website.
async function makeDetector() {
  if ('BarcodeDetector' in window) {
    try {
      const have = await window.BarcodeDetector.getSupportedFormats();
      const want = FORMATS.filter((f) => have.includes(f));
      if (want.includes('qr_code')) return new window.BarcodeDetector({ formats: want });
    } catch { /* fall through to ROUTE's own reader */ }
  }
  if (!window.BarcodeDetectionAPI) {
    await new Promise((ok, fail) => {
      const el = document.createElement('script');
      el.src = '/vendor/barcode/barcode-detector.js';
      el.onload = ok; el.onerror = () => fail(new Error('Scanner could not load'));
      document.head.append(el);
    });
  }
  const api = window.BarcodeDetectionAPI;
  api.setZXingModuleOverrides({ locateFile: (path, prefix) => (path.endsWith('.wasm') ? `/vendor/barcode/${path}` : prefix + path) });
  await api.prepareZXingModule({ fireImmediately: true });
  return new api.BarcodeDetector({ formats: FORMATS });
}

export async function doorView(scope) {
  // scope is { eventId } for the organiser or { token } for door staff.
  const base = scope.token ? `/api/door/${scope.token}` : `/api/events/${scope.eventId}/door`;
  const store = `route.door.${scope.token || scope.eventId}`;
  const device = localStorage.getItem('route.door.device') || '';

  let rows = new Map();
  let since = 0;
  let event = null;
  let online = navigator.onLine;
  let queue = JSON.parse(localStorage.getItem(`${store}.queue`) || '[]');
  let lastOk = null;

  try {
    const cached = JSON.parse(localStorage.getItem(`${store}.list`) || 'null');
    if (cached) { rows = new Map(cached.rows.map((r) => [r.id, r])); since = cached.since; event = cached.event; }
  } catch { /* ignore a damaged copy */ }

  const save = () => {
    localStorage.setItem(`${store}.list`, JSON.stringify({ rows: [...rows.values()], since, event }));
    localStorage.setItem(`${store}.queue`, JSON.stringify(queue));
  };

  const call = async (path, body) => {
    const res = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' } : { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; throw e; }
    return data;
  };

  // ------------------------------------------------------------ elements
  const title = h('h1', { class: 'door-title' }, event?.title || 'Door list');
  const countBig = h('b', {}, '0');
  const countOf = h('span', {}, ' in');
  const bar = h('i');
  const status = h('span', { class: 'door-status', role: 'status' });
  const banner = h('div', { class: 'door-banner', role: 'alert', 'aria-live': 'assertive', hidden: true });
  const search = h('input', { type: 'search', class: 'door-search', placeholder: 'Search name or ticket code', 'aria-label': 'Search name or ticket code', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const results = h('div', { class: 'door-results' });
  const video = h('video', { playsinline: '', muted: '', class: 'door-video' });
  const camWrap = h('div', { class: 'door-cam', hidden: true }, video, h('div', { class: 'door-frame', 'aria-hidden': 'true' }));
  const canScan = !!navigator.mediaDevices?.getUserMedia;
  const scanBtn = h('button', { class: 'door-scan', type: 'button', disabled: !canScan }, icon('scan'), h('span', {}, 'Scan tickets'));
  const undoBtn = h('button', { class: 'door-undo', type: 'button', hidden: true }, 'Undo last');

  // ------------------------------------------------------------ helpers
  const total = () => { let t = 0, i = 0; for (const r of rows.values()) { t += r.admits; i += Math.min(r.checked_in, r.admits); } return [i, t]; };
  const left = (r) => r.admits - r.checked_in;
  const appName = (p) => (p === 'guestlist' ? 'Guest list' : platformName(p));
  const time = (s) => (s ? String(s).slice(11, 16) : '');

  function paintCount() {
    const [i, t] = total();
    countBig.textContent = i.toLocaleString('en-GB');
    countOf.textContent = ` in of ${t.toLocaleString('en-GB')}`;
    bar.style.width = t ? `${Math.min(100, (i / t) * 100)}%` : '0';
    status.textContent = online ? (queue.length ? `Syncing ${queue.length}…` : 'Live') : `Offline${queue.length ? `, ${queue.length} to sync` : ''}`;
    status.className = `door-status ${online && !queue.length ? 'ok' : 'warn'}`;
  }

  let bannerTimer;
  function flash(kind, head, sub) {
    banner.className = `door-banner ${kind}`;
    banner.replaceChildren(h('b', {}, head), sub ? h('span', {}, sub) : null);
    banner.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { banner.hidden = true; }, kind === 'ok' ? 2200 : 4000);
    if (navigator.vibrate) navigator.vibrate(kind === 'ok' ? 60 : [80, 60, 80]);
  }

  function letIn(r) {
    if (left(r) <= 0) {
      flash('warn', `Already in: ${r.name || 'ticket ' + r.code.slice(-5)}`, `${time(r.checked_in_at)}${r.checked_in_by ? ` · ${r.checked_in_by}` : ''}`);
      return;
    }
    r.checked_in += 1;
    r.checked_in_at = r.checked_in_at || new Date().toISOString().slice(0, 19).replace('T', ' ');
    queue.push({ id: r.id, at: new Date().toISOString().slice(0, 19).replace('T', ' '), device });
    lastOk = r;
    undoBtn.hidden = false;
    save();
    flash('ok', `Let in: ${r.name || 'ticket ' + r.code.slice(-5)}`, `${r.ticket_type || appName(r.platform)}${left(r) > 0 ? ` · ${left(r)} more on this ticket` : ''}`);
    paintCount(); paintResults(); flush();
  }

  async function undo() {
    if (!lastOk) return;
    const r = lastOk; lastOk = null; undoBtn.hidden = true;
    const i = queue.findIndex((q) => q.id === r.id);
    if (i >= 0) queue.splice(i, 1); else queue.push({ id: r.id, undo: true });
    r.checked_in = Math.max(0, r.checked_in - 1);
    if (!r.checked_in) r.checked_in_at = null;
    save(); paintCount(); paintResults(); flush();
    flash('info', 'Undone', r.name || r.code);
  }

  function match(value) {
    const v = String(value).trim();
    if (!v) return null;
    for (const r of rows.values()) if (r.code === v) return r;
    for (const r of rows.values()) if (r.code.length >= 6 && v.includes(r.code)) return r;
    return null;
  }

  function paintResults() {
    const q = search.value.trim().toLowerCase();
    if (!q) { results.replaceChildren(h('p', { class: 'muted small door-hint' }, rows.size ? 'Scan a ticket, or search by name or code.' : 'No one on the door list yet. Add guest list files from the event screen.')); return; }
    const found = [...rows.values()].filter((r) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)).slice(0, 30);
    if (!found.length) { results.replaceChildren(h('p', { class: 'muted door-hint' }, 'No match on the door list.')); return; }
    results.replaceChildren(...found.map((r) => {
      const done = left(r) <= 0;
      const btn = h('button', { class: `door-row${done ? ' done' : ''}`, type: 'button' },
        h('span', { class: 'door-row-main' }, h('b', {}, r.name || 'No name'), h('span', { class: 'muted small' }, `${r.ticket_type || 'Ticket'} · ${appName(r.platform)} · …${r.code.slice(-5)}`)),
        h('span', { class: `pill ${done ? '' : 'ok'}` }, done ? `In ${time(r.checked_in_at)}` : r.admits > 1 ? `Let in (${left(r)} left)` : 'Let in'));
      btn.addEventListener('click', () => { letIn(r); });
      return btn;
    }));
  }

  // ------------------------------------------------------------ sync
  async function pull() {
    const d = await call(`?since=${since}`);
    event = d.event;
    if (event?.accent) document.documentElement.style.setProperty('--accent', event.accent);
    title.textContent = event?.title || 'Door list';
    for (const r of d.rows) {
      // Keep local check ins that have not reached the server yet.
      const pending = queue.filter((q) => q.id === r.id && !q.undo).length;
      rows.set(r.id, { ...r, checked_in: Math.min(r.admits, r.checked_in + pending) });
    }
    since = d.server_ms;
  }

  let flushing = false;
  async function flush() {
    if (flushing || !queue.length) return;
    flushing = true;
    try {
      while (queue.length) {
        const q = queue[0];
        const res = await call('/checkin', q);
        queue.shift();
        if (res.result === 'already') {
          const r = rows.get(q.id);
          if (r) flash('warn', `Already in: ${r.name || r.code}`, `${time(res.checked_in_at)}${res.checked_in_by ? ` · ${res.checked_in_by}` : ''}. Scanned at another door first.`);
        }
        save();
      }
      online = true;
    } catch (e) {
      if (e.status === 404 && /door link/.test(e.message)) { flash('bad', 'This door link has been switched off', 'Ask the organiser for a new one.'); queue = []; }
      else online = false;
    } finally { flushing = false; paintCount(); }
  }

  async function tick() {
    try { await flush(); await pull(); online = true; save(); }
    catch (e) {
      if (e.status === 404) { flash('bad', 'This door link has been switched off', 'Ask the organiser for a new one.'); clearInterval(timer); }
      online = false;
    }
    paintCount(); if (search.value) paintResults();
  }

  // ------------------------------------------------------------ camera
  let stream = null, detector = null, lastCode = '', lastAt = 0, scanning = false;
  async function startCam() {
    try {
      scanBtn.querySelector('span').textContent = 'Starting camera…';
      detector = detector || await makeDetector();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream; await video.play();
      camWrap.hidden = false; scanning = true;
      scanBtn.querySelector('span').textContent = 'Stop scanning';
      loop();
    } catch (e) {
      scanBtn.querySelector('span').textContent = 'Scan tickets';
      stream?.getTracks().forEach((t) => t.stop()); stream = null;
      if (/scanner could not load|wasm|fetch/i.test(String(e?.message))) flash('bad', 'Scanner could not start', 'Check the signal, then try again. You can still search by name.');
      else flash('bad', 'Camera not available', 'Allow camera access in your browser settings, or search by name.');
    }
  }
  function stopCam() {
    scanning = false; camWrap.hidden = true;
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
    scanBtn.querySelector('span').textContent = 'Scan tickets';
  }
  async function loop() {
    if (!scanning) return;
    try {
      const codes = await detector.detect(video);
      const v = codes[0]?.rawValue;
      if (v && !(v === lastCode && Date.now() - lastAt < 2500)) {
        lastCode = v; lastAt = Date.now();
        const r = match(v);
        if (r) letIn(r); else flash('bad', 'Not on the door list', `Code …${v.slice(-6)}. Check the name, or the app it was bought on.`);
      }
    } catch { /* a frame that could not be read */ }
    setTimeout(loop, 220);
  }
  scanBtn.addEventListener('click', () => (scanning ? stopCam() : startCam()));
  undoBtn.addEventListener('click', undo);
  search.addEventListener('input', paintResults);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const r = match(search.value);
    if (r) { letIn(r); search.value = ''; paintResults(); }
  });
  window.addEventListener('online', tick);
  window.addEventListener('offline', () => { online = false; paintCount(); });

  const timer = setInterval(() => { if (!document.querySelector('.door')) { clearInterval(timer); stopCam(); return; } tick(); }, POLL_MS);
  await tick();
  paintCount(); paintResults();

  return h('div', { class: 'door' },
    h('header', { class: 'door-head' },
      scope.token ? h('div', { class: 'logo', style: { padding: 0 } }, 'ROUTE', h('span', {}, '.')) : h('a', { class: 'btn small', href: `#/events/${scope.eventId}` }, '‹ Back'),
      status),
    title,
    h('div', { class: 'door-count' }, h('div', {}, countBig, countOf), h('div', { class: 'door-bar' }, bar)),
    banner,
    h('div', { class: 'door-actions' }, canScan ? scanBtn : null, undoBtn),
    canScan ? null : h('p', { class: 'door-note' }, 'This browser cannot use the camera. Search by name or type the ticket code instead.'),
    camWrap,
    search,
    results);
}
