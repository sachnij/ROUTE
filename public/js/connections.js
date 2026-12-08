import { h, api, toast, modal, copy, busy, icon } from './ui.js';
import { state, brand, go } from './app.js';

export async function connectionsView() {
  const b = brand();
  const { connections } = await api(`/api/brands/${b.id}/connections`);
  const reload = () => go('#/connections');
  const auto = state.platforms.filter((p) => p.publish === 'api' && p.kind !== 'payments' && p.id !== 'route');
  const payments = state.platforms.filter((p) => p.kind === 'payments');
  const assisted = state.platforms.filter((p) => p.publish !== 'api');

  const autoCard = (p) => {
    const c = connections.find((x) => x.platform === p.id);
    const body = h('div', { class: 'stack' });
    if (c) {
      body.append(h('p', {}, h('b', {}, c.account_label)));
      for (const f of p.connect.filter((f) => !f.secret)) {
        const inp = h('input', { value: c.meta[f.key] || '', placeholder: f.optional ? 'Optional' : '' });
        const save = h('button', { class: 'small' }, 'Save');
        save.addEventListener('click', busy(save, async () => { await api(`/api/brands/${b.id}/connections/${p.id}`, { method: 'PATCH', body: { [f.key]: inp.value } }); toast('Saved'); }));
        body.append(h('label', { class: 'small' }, f.label, h('span', { class: 'hint' }, f.help), h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, inp, save)));
      }
      if (p.id === 'stripe') body.append(stripeWebhook(b, c));
      if (p.sales.includes('webhook')) body.append(h('p', { class: 'small muted' }, c.has_webhook ? 'Live sales link set up. To see it again, reconnect.' : ''));
      const off = h('button', { class: 'small danger' }, 'Disconnect');
      off.addEventListener('click', busy(off, async () => { await api(`/api/brands/${b.id}/connections/${p.id}`, { method: 'DELETE' }); toast(`${p.name} disconnected`); reload(); }));
      body.append(h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => connect(p, reload) }, 'Reconnect'), off));
    } else {
      body.append(h('p', { class: 'small muted' }, p.getAccess), h('button', { class: 'primary small', onclick: () => connect(p, reload) }, `Connect ${p.name}`));
    }
    return h('div', { class: 'card platform-card' },
      h('div', { class: 'head' }, h('h3', {}, p.name), h('span', { class: `pill ${c ? 'ok' : ''}` }, c ? 'Connected' : 'Not connected')),
      h('p', { class: 'small muted' }, p.salesNote), body);
  };

  const assistedCard = (p) => h('div', { class: 'card platform-card' },
    h('div', { class: 'head' }, h('h3', {}, p.name), h('span', { class: 'pill warn' }, 'Copy and paste pack')),
    h('p', { class: 'small muted' }, p.getAccess),
    h('p', { class: 'small' }, p.salesNote));

  return h('div', { class: 'stack-l' },
    h('div', { class: 'stack', style: { gap: '6px' } }, h('h1', {}, 'Connections'), h('p', { class: 'muted' }, `Apps connected to ${b.name}. Keys are encrypted and never shown again after you save them. Disconnect any time.`)),
    h('section', { class: 'stack' }, h('h2', {}, 'Publish automatically'), h('div', { class: 'grid-3' }, auto.map(autoCard))),
    h('section', { class: 'stack' }, h('h2', {}, 'Take payments'),
      h('p', { class: 'muted small' }, 'To sell paid tickets on your own ROUTE event page, connect your Stripe account. Money goes straight to you. Free tickets need nothing.'),
      h('div', { class: 'grid-3' }, payments.map(autoCard))),
    h('section', { class: 'stack' }, h('h2', {}, 'Post with a copy and paste pack'),
      h('p', { class: 'muted small' }, 'These apps do not let other software create events yet. ROUTE fills in every field so posting takes about two minutes, then you upload their sales file to see your numbers here.'),
      h('div', { class: 'grid-3' }, assisted.map(assistedCard))));
}

function connect(p, reload) {
  const b = brand();
  const inputs = {};
  const err = h('p', { class: 'field-error', role: 'alert' });
  const save = h('button', { class: 'primary' }, 'Connect');
  const form = h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, p.getAccess),
    p.connect.map((f) => {
      inputs[f.key] = h('input', { type: f.secret ? 'password' : 'text', autocomplete: 'off', spellcheck: 'false', placeholder: f.optional ? 'Optional' : '' });
      return h('label', {}, f.label, h('span', { class: 'hint' }, f.help), inputs[f.key]);
    }),
    err, save);
  const m = modal(`Connect ${p.name}`, form);
  save.addEventListener('click', busy(save, async () => {
    err.textContent = '';
    const body = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value.trim()]));
    try {
      const r = await api(`/api/brands/${b.id}/connections/${p.id}`, { method: 'POST', body });
      if (r.webhook) {
        form.replaceChildren(
          h('p', { class: 'notice ok' }, `Connected to ${r.connection.account_label}.`),
          h('h3', {}, 'One more step for live sales and audience'),
          h('p', { class: 'small' }, `In ${p.dashboardUrl ? new URL(p.dashboardUrl).host : p.name}, add a webhook with this address and token. Tick Ticket sold and Event ended. This is the only time ROUTE shows the token.`),
          h('div', { class: 'stack', style: { gap: '6px' } }, h('span', { class: 'tiny muted' }, 'Webhook address'), h('div', { class: 'mono' }, r.webhook.url), h('button', { class: 'small', onclick: () => copy(r.webhook.url) }, icon('copy'), 'Copy address')),
          h('div', { class: 'stack', style: { gap: '6px' } }, h('span', { class: 'tiny muted' }, 'Bearer token'), h('div', { class: 'mono' }, r.webhook.token), h('button', { class: 'small', onclick: () => copy(r.webhook.token) }, icon('copy'), 'Copy token')),
          p.dashboardUrl ? h('a', { class: 'btn', href: p.dashboardUrl, target: '_blank', rel: 'noopener' }, icon('out'), `Open ${p.name}`) : null,
          !r.connection.meta.venue_id ? h('p', { class: 'notice warn small' }, 'ROUTE could not find a venue on your FIXR account. Add your FIXR venue ID on the Connections page before publishing.') : null,
          h('button', { class: 'primary', onclick: () => { m.close(); reload(); } }, 'Done'));
      } else { m.close(); toast(`${p.name} connected`); reload(); }
    } catch (e) { err.textContent = e.message; }
  }));
}

// Optional: lets Stripe confirm payments even if a buyer closes the page before coming back.
function stripeWebhook(b, c) {
  const secret = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: c.has?.webhook_secret ? 'Saved. Paste a new one to replace it' : 'whsec_' });
  const save = h('button', { class: 'small' }, 'Save');
  save.addEventListener('click', busy(save, async () => {
    if (!secret.value.trim()) return;
    await api(`/api/brands/${b.id}/connections/stripe`, { method: 'PATCH', body: { webhook_secret: secret.value.trim() } });
    secret.value = ''; secret.placeholder = 'Saved. Paste a new one to replace it'; toast('Signing secret saved');
  }));
  return h('details', { class: 'stack small' },
    h('summary', {}, c.has?.webhook_secret ? 'Payment confirmations: on' : 'Turn on payment confirmations (recommended)'),
    h('p', { class: 'small muted' }, 'In Stripe open Developers, then Webhooks, and add an endpoint with this address. Choose the events checkout.session.completed and checkout.session.expired. Then paste the signing secret here.'),
    h('div', { class: 'mono' }, c.stripe_webhook_url),
    h('button', { class: 'small', onclick: () => copy(c.stripe_webhook_url) }, icon('copy'), 'Copy address'),
    h('label', { class: 'small' }, 'Signing secret', h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, secret, save)));
}
