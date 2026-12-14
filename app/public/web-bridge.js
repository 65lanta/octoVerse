// octoVerse web bridge settings card (path setup drawer).
// Connects this studio Mac to the GVNG's web octoVerse: the key is saved on
// this Mac only and is never shown again after saving.
(() => {
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'class') n.className = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
    return n;
  };
  const call = async (path, body) => {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `request failed (${r.status})`);
    return d;
  };
  const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');

  const card = el('div', { class: 'portable-sync-card web-bridge-card', id: 'web-bridge-card' });

  function render(st, note) {
    const form = el('form', { class: 'web-bridge-form' },
      el('label', {}, el('input', { type: 'checkbox', name: 'enabled', checked: st.enabled }), ' send this Mac’s sessions, deliveries and preserved beats to the web'),
      el('label', {}, 'studio name', el('input', { name: 'studioName', value: st.studioName || '', placeholder: '65 studio', maxlength: '80', class: 'preserve-case' })),
      el('label', {}, 'bridge client id', el('input', { name: 'clientId', value: st.clientId || '', placeholder: 'xxxxxxxx.access', autocomplete: 'off', spellcheck: 'false', class: 'preserve-case' })),
      el('label', {}, 'bridge client secret', el('input', { name: 'clientSecret', type: 'password', placeholder: st.hasSecret ? 'saved on this Mac — leave empty to keep it' : 'paste the secret Antonio sent you', autocomplete: 'off', class: 'preserve-case' })),
      el('fieldset', { class: 'web-bridge-links' },
        el('legend', {}, 'pCloud share links for deliveries'),
        el('label', {}, el('input', { type: 'radio', name: 'linkMode', value: 'web', checked: st.linkMode === 'web' }),
          ' octoVerse web makes them (pCloud connected on the site — recommended)'),
        el('label', {}, el('input', { type: 'radio', name: 'linkMode', value: 'auto', checked: st.linkMode === 'auto' }),
          ` this Mac makes them (its own pCloud token${st.pcloudToken ? '' : ' — not set on this Mac'})`),
        el('label', {}, el('input', { type: 'radio', name: 'linkMode', value: 'manual', checked: st.linkMode === 'manual' }), ' I paste the share link myself')),
      el('div', { class: 'portable-sync-actions' },
        el('button', { class: 'outline-key', type: 'submit' }, 'Save'),
        el('button', { class: 'outline-key', type: 'button', onclick: test }, 'Test connection'),
        st.hasSecret ? el('button', { class: 'outline-key', type: 'button', onclick: forget }, 'Forget key') : null));
    form.addEventListener('submit', save);

    const state = st.lastError
      ? `⚠ ${st.lastError}`
      : st.ready
        ? `connected · last contact ${when(st.lastOkAt)}${st.queued ? ` · ${st.queued} waiting to send` : ''}`
        : st.enabled ? 'needs the client id and secret' : 'off';

    const linkRow = (i) => {
      const input = el('input', { placeholder: 'https://u.pcloud.link/publink/show?code=…', class: 'preserve-case' });
      return [input, el('button', {
        class: 'outline-key', type: 'button',
        onclick: async () => {
          try { render(await call('/api/web-bridge/link', { id: i.id, link: input.value }), 'link saved, sending on the next round'); }
          catch (e) { render(st, e.message); }
        },
      }, 'Use link')];
    };
    const needs = (st.needsLink || []).map((i) => {
      return el('li', {},
        el('span', {}, `${i.type}: ${i.title || i.filename || i.id}`),
        i.error ? el('small', {}, i.error) : null,
        linkRow(i));
    });
    const failed = (st.failed || []).map((i) => el('li', {},
      el('span', {}, `${i.type}: ${i.title || i.id}`), el('small', {}, i.error || ''),
      i.type === 'session' ? null : linkRow(i)));

    card.replaceChildren(...[
      el('b', {}, 'octoVerse web (GVNG)'),
      el('p', {}, 'Sends sessions, delivered bounces and preserved beats to verse.octogvng.com as links and metadata. Audio stays in pCloud. Octo on the web can ask this Mac about storage, the session, new wavs and bounces.'),
      form,
      needs.length ? el('div', {}, el('b', {}, 'Share link needed'), el('ul', { class: 'web-bridge-list' }, needs)) : null,
      failed.length ? el('div', {}, el('b', {}, 'Refused by the web'), el('ul', { class: 'web-bridge-list' }, failed),
        el('button', { class: 'outline-key', type: 'button', onclick: retry }, 'Retry')) : null,
      el('small', { id: 'web-bridge-status' }, note || state)].filter(Boolean));
  }

  async function refresh(note) {
    try { render(await call('/api/web-bridge/status'), note); }
    catch (e) { card.replaceChildren(el('b', {}, 'octoVerse web (GVNG)'), el('small', {}, e.message)); }
  }
  async function save(e) {
    e.preventDefault();
    const f = e.currentTarget;
    const fd = new FormData(f);
    try {
      render(await call('/api/web-bridge/config', {
        enabled: fd.get('enabled') === 'on', studioName: fd.get('studioName'), clientId: fd.get('clientId'),
        clientSecret: fd.get('clientSecret') || undefined, linkMode: fd.get('linkMode'),
      }), 'saved');
    } catch (err) { $('#web-bridge-status', card).textContent = err.message; }
  }
  async function test() {
    $('#web-bridge-status', card).textContent = 'talking to the web…';
    try {
      const st = await call('/api/web-bridge/test', {});
      render(st, st.result && st.result.ok ? `connected ✓ ${st.queued ? `· ${st.queued} still waiting` : '· nothing waiting'}` : `⚠ ${(st.result && st.result.error) || st.lastError || 'failed'}`);
    } catch (err) { $('#web-bridge-status', card).textContent = err.message; }
  }
  async function forget() {
    if (!confirm('Remove the bridge key from this Mac? The web stops getting updates.')) return;
    render(await call('/api/web-bridge/config', { forget: true }), 'key removed');
  }
  async function retry() { render(await call('/api/web-bridge/retry', {}), 'queued again'); }
  const $ = (s, root = document) => root.querySelector(s);

  function mount() {
    const panel = document.querySelector('#settings-drawer .drawer-panel');
    if (!panel) return;
    panel.insertBefore(card, document.getElementById('settings-status'));
    refresh();
    document.getElementById('settings-button')?.addEventListener('click', () => refresh());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
