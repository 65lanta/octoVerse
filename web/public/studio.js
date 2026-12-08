// STUDIO: what the studio Mac reports through the bridge — is it online,
// sessions (beats auditioned / used, key, readiness), deliveries, and
// (admins) delivery notices to review and send by hand.
// Loaded before app.js; uses its helpers (h, $, api, ago, short, goTo,
// toast, copy, state, isAdmin) only at call time.

const studio = { data: null, loading: false };
const STUDIO_ASKS = [['storage', 'STORAGE'], ['session', 'SESSION'], ['wav', 'NEW WAVS'], ['bounces', 'BOUNCES']];

// Poll a queued studio question until the Mac answers (or ~60 s pass).
async function studioAnswer(id) {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const { request } = await api(`/api/studio/requests/${id}`);
      if (request.answer) return request.answer;
    } catch {
      return null;
    }
  }
  return null;
}

const stEl = (sel) => document.querySelector(`#studio ${sel}`);

async function studioShow() {
  if (studio.loading) return;
  studio.loading = true;
  try {
    studio.data = await api('/api/studio');
  } catch (err) {
    stEl('.st-sessions').replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  } finally {
    studio.loading = false;
  }
  studioRender();
}

function studioBridge() {
  const b = (studio.data.bridges || [])[0];
  if (!b) {
    return h('div', { class: 'st-bridge' },
      h('span', { class: 'gv-live', dataset: { state: 'offline' } }, 'not connected'),
      h('span', {}, 'The studio Mac has not connected yet. Sessions, deliveries and studio answers show up here once 65’s local app has the bridge.'));
  }
  const pt = b.proTools || {};
  const st = b.storage || {};
  return h('div', { class: 'st-bridge' },
    h('span', { class: 'gv-live', dataset: { state: b.online ? 'live' : 'offline' } }, b.online ? 'online' : 'offline'),
    h('b', {}, b.name),
    h('span', {}, b.online ? 'now' : `last seen ${ago(b.lastSeen)}`),
    b.appVersion ? h('span', {}, `app ${b.appVersion}`) : null,
    pt.connected !== undefined ? h('span', {}, `Pro Tools ${pt.connected ? 'connected' : 'not connected'}`) : null,
    st.freeBytes ? h('span', {}, `pCloud ${gb(st.freeBytes)} free${st.totalBytes ? ` of ${gb(st.totalBytes)}` : ''}`) : null);
}

const gb = (n) => (n >= 1e12 ? `${+(n / 1e12).toFixed(1)} TB` : `${(n / 1e9).toFixed(n > 1e11 ? 0 : 1)} GB`);

function studioAskRow() {
  const out = h('div', { class: 'st-answer', role: 'status' });
  const online = (studio.data.bridges || []).some((b) => b.online);
  return h('div', { class: 'st-ask' },
    h('span', { class: 'hint' }, 'Ask the studio:'),
    STUDIO_ASKS.map(([command, label]) => h('button', {
      class: 'btn btn-small',
      type: 'button',
      disabled: !online,
      onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        out.textContent = 'Asking the studio Mac…';
        try {
          const r = await api('/api/studio/requests', { method: 'POST', body: { command } });
          if (r.offline) {
            out.textContent = 'The studio Mac is offline.';
            return;
          }
          const a = await studioAnswer(r.request.id);
          out.replaceChildren(...(a
            ? [h('span', {}, a.text), a.items && a.items.length ? h('ul', {}, a.items.map((t) => h('li', {}, t))) : null].filter(Boolean)
            : [h('span', { class: 'error' }, 'No answer in time. Try again in a minute.')]));
        } catch (err) {
          out.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      },
    }, label)),
    out);
}

const KEY_SOURCE = { producer: 'from producer', octo: 'Octo', 'mixed in key': 'Mixed In Key', engineer: 'engineer' };

function itemLink(label, type, id) {
  return id ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); goTo(type, id); } }, label) : h('span', {}, label);
}

function sessionCard(s) {
  const r = s.readiness;
  const used = s.beats.filter((b) => b.action === 'used');
  const heard = s.beats.filter((b) => b.action === 'auditioned');
  const beatList = (list) => list.flatMap((b, i) => [i ? ', ' : '', itemLink(b.title, 'beat', b.beatId)]);
  return h('li', { class: `st-session st-${s.status}` },
    h('div', { class: 'st-top' },
      h('b', {}, s.artist || 'Unknown artist', ' — ', s.song ? itemLink(s.song, 'song', s.songId) : 'untitled'),
      h('span', { class: `chip st-status` }, s.status),
      h('span', { class: 'send-when' }, `${new Date(s.startedAt).toLocaleString()}${s.endedAt ? ` · ${ago(s.endedAt)}` : ''}`)),
    h('div', { class: 'meta' },
      s.beat ? h('span', {}, 'beat: ', itemLink(s.beat, 'beat', s.beatId)) : null,
      s.producer ? h('span', {}, `prod. ${s.producer}`) : null,
      s.engineer ? h('span', {}, `eng. ${s.engineer}`) : null,
      s.bpm ? h('span', {}, `${s.bpm} BPM`) : null,
      s.key ? h('span', {}, `${s.key}${s.keySource ? ` (${KEY_SOURCE[s.keySource] || s.keySource})` : ''}`) : null),
    r ? h('div', { class: `st-ready ${r.ready ? 'ok' : 'bad'}` },
      r.ready ? 'Sources ready' : 'Sources not ready',
      r.sampleRate ? ` · ${r.sampleRate / 1000} kHz` : '',
      r.bitDepth ? ` · ${r.bitDepth}-bit` : '',
      Array.isArray(r.issues) && r.issues.length ? ` · ${r.issues.join('; ')}` : '') : null,
    used.length ? h('div', { class: 'sub' }, 'Used: ', ...beatList(used)) : null,
    heard.length ? h('div', { class: 'sub' }, 'Auditioned: ', ...beatList(heard)) : null,
    s.deliveries.length
      ? h('ul', { class: 'st-deliveries' }, s.deliveries.map((d) => h('li', {},
          h('span', { class: 'chip' }, d.kind), ' ', itemLink(`${d.song} — ${d.label}`, 'song', d.songId), h('small', {}, ` ${ago(d.at)}`))))
      : null,
    s.notes ? h('p', { class: 'notes' }, s.notes) : null);
}

// Delivery notices: Antonio reviews the text, picks who gets it, and the
// button makes the tracked link, puts it in the text and copies it. Sending
// is done by hand (mail, WhatsApp…); nothing is sent from octoVerse.
function outboxCard(o) {
  const f = h('form', { class: 'send-form st-draft' },
    h('div', { class: 'st-top' }, h('b', {}, o.song || 'Delivery'), o.kind ? h('span', { class: 'chip' }, o.kind) : null, h('span', { class: 'send-when' }, ago(o.createdAt))),
    h('input', { name: 'recipient', list: 'people-options', value: o.recipient || '', placeholder: 'Who gets it (from PEOPLE)', required: true, maxlength: '120', autocomplete: 'off' }),
    h('input', { name: 'subject', value: o.subject, required: true, maxlength: '300' }),
    h('textarea', { name: 'body', rows: '7', required: true, maxlength: '5000' }, o.body),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'allowDownload' }), 'Allow download'),
    h('p', { class: 'hint' }, '{link} becomes the tracked link. Nothing is sent from here: copy it and send it yourself.'),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'MAKE LINK + COPY'),
      h('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          if (!confirm('Discard this notice?')) return;
          await api(`/api/outbox/${o.id}`, { method: 'PATCH', body: { status: 'discarded' } });
          studioShow();
        },
      }, 'DISCARD')),
    h('p', { class: 'error' }));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const recipient = String(fd.get('recipient')).trim();
    const person = state.people.find((p) => p.name.toLowerCase() === recipient.toLowerCase());
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    try {
      if (!o.versionId) throw new Error('This notice has no version to link.');
      const { send } = await api(`/api/versions/${o.versionId}/sends`, {
        method: 'POST',
        body: { recipient, personId: person ? person.id : undefined, note: fd.get('subject'), allowDownload: fd.get('allowDownload') === 'on' },
      });
      const bodyText = String(fd.get('body'));
      const full = `${fd.get('subject')}\n\n${bodyText.includes('{link}') ? bodyText.replace('{link}', send.link) : `${bodyText}\n\n${send.link}`}`;
      await copy(full);
      await api(`/api/outbox/${o.id}`, {
        method: 'PATCH',
        body: { recipient, personId: person ? person.id : null, subject: fd.get('subject'), body: bodyText, status: 'sent' },
      });
      toast('Link made and text copied — paste it in your mail or WhatsApp');
      studioShow();
    } catch (err) {
      $('.error', f).textContent = err.message;
      btn.disabled = false;
    }
  });
  return h('li', {}, f);
}

function studioRender() {
  const d = studio.data;
  if (!d) return;
  stEl('.st-head-status').replaceChildren(studioBridge(), studioAskRow());
  stEl('.st-sessions').replaceChildren(
    d.sessions.length
      ? h('ol', { class: 'st-list' }, d.sessions.map(sessionCard))
      : h('p', { class: 'sub' }, 'No sessions yet. They appear here when a session starts on the studio Mac.'));
  const ob = stEl('.st-outbox');
  ob.hidden = !d.outbox;
  if (d.outbox) {
    ob.replaceChildren(
      h('h3', {}, `DELIVERY NOTICES (${d.outbox.length})`),
      d.outbox.length ? h('ol', { class: 'st-list' }, d.outbox.map(outboxCard)) : h('p', { class: 'sub' }, 'No notices waiting.'));
  }
}
