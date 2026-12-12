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
    s.notes ? h('p', { class: 'notes' }, s.notes) : null,
    isAdmin() && s.deliveries.length
      ? h('div', { class: 'row-actions st-send-row' },
          s.sentAt ? h('span', { class: 'sub' }, `Sent ${ago(s.sentAt)}`) : h('span', { class: 'sub' }, 'Files ready to go out'),
          h('button', { class: `btn btn-small${s.sentAt ? '' : ' btn-primary'}`, type: 'button', onclick: () => openSendReview(s.id) },
            s.sentAt ? 'SEND AGAIN…' : 'REVIEW & SEND…'))
      : null);
}

// ---------- after a session: 1) review what goes out, 2) confirm ----------

const waDigits = (phone) => String(phone || '').replace(/[^0-9]/g, '');

async function openSendReview(sessionId) {
  let r;
  try {
    r = await api(`/api/studio/sessions/${sessionId}/send`);
  } catch (err) {
    return toast(err.message);
  }
  if (!state.people.length) await loadPeople().catch(() => {});
  const files = r.files.map((f) => ({ ...f }));
  const people = r.recipients.map((p) => ({ ...p, channel: p.email ? 'email' : p.phone ? 'whatsapp' : 'copy' }));
  const subject = h('input', { value: r.subject, maxlength: '300', required: true, 'aria-label': 'Subject' });
  const bodyIn = h('textarea', { rows: '7', maxlength: '5000', 'aria-label': 'Message' }, r.body);
  const allowDl = h('input', { type: 'checkbox', checked: true });
  const err = h('p', { class: 'error' });
  const fileList = h('ul', { class: 'sr-list' });
  const peopleList = h('ul', { class: 'sr-list' });
  const next = h('button', { class: 'btn btn-primary', type: 'button' });

  const counts = () => [files.filter((f) => f.checked).length, people.filter((p) => p.checked).length];
  const refreshNext = () => {
    const [nf, np] = counts();
    next.textContent = `NEXT: CONFIRM (${np} ${np === 1 ? 'person' : 'people'}, ${nf} ${nf === 1 ? 'file' : 'files'})`;
    next.disabled = !nf || !np;
  };
  const renderFiles = () => fileList.replaceChildren(...(files.length ? files.map((f) => h('li', {},
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: f.checked, onchange: (e) => { f.checked = e.target.checked; refreshNext(); } }),
      h('span', { class: 'chip' }, f.kind), ` ${f.song} — ${f.label}`))) : [h('li', { class: 'sub' }, 'No delivered files in this session.')]));
  const contactText = (p) => [p.email, p.phone].filter(Boolean).join(' · ') || (p.inPeople ? 'no email or phone in PEOPLE' : 'not in PEOPLE');
  const renderPeople = () => peopleList.replaceChildren(...people.map((p) => h('li', {},
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: p.checked, onchange: (e) => { p.checked = e.target.checked; refreshNext(); } }),
      h('b', {}, p.name), ...(p.roles || []).map((x) => h('span', { class: 'chip' }, x))),
    h('small', { class: 'sub' }, contactText(p)),
    h('select', { 'aria-label': `How to send to ${p.name}`, onchange: (e) => { p.channel = e.target.value; } },
      [['email', 'Email', p.email], ['whatsapp', 'WhatsApp', p.phone], ['copy', 'Copy text', true]]
        .filter(([, , ok]) => ok)
        .map(([v, label]) => h('option', { value: v, selected: p.channel === v }, label))))));
  const addIn = h('input', { list: 'people-options', placeholder: 'Add someone from PEOPLE', autocomplete: 'off', 'aria-label': 'Add someone' });
  const addBtn = h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
    const name = addIn.value.trim();
    if (!name) return;
    const found = state.people.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (people.some((x) => (found && x.personId === found.id) || x.name.toLowerCase() === name.toLowerCase())) return toast('Already in the list');
    const email = found && found.emails[0] ? found.emails[0] : null;
    const phone = found && found.phones[0] ? found.phones[0] : null;
    people.push({ personId: found ? found.id : null, name: found ? found.name : name, roles: [], email, phone, inPeople: Boolean(found), checked: true, channel: email ? 'email' : phone ? 'whatsapp' : 'copy' });
    addIn.value = '';
    renderPeople();
    refreshNext();
  } }, '+ ADD');

  const step1 = h('div', { class: 'send-form send-review' },
    h('h2', {}, 'SEND AFTER THE SESSION'),
    h('p', { class: 'hint' }, `Step 1 of 2 — check what goes out${r.session.song ? ` for “${r.session.song}”` : ''}. Uncheck anything that should not be sent. Nothing is sent yet.`),
    r.sent.length ? h('p', { class: 'hint small' }, `Already sent to ${r.sent.map((x) => x.recipient).join(', ')}.`) : null,
    h('h3', {}, 'FILES'), fileList,
    h('h3', {}, 'PEOPLE'), peopleList,
    h('div', { class: 'sr-add' }, addIn, addBtn),
    h('h3', {}, 'MESSAGE'), subject, bodyIn,
    h('p', { class: 'hint small' }, '{name} becomes each first name, {links} their own tracked links.'),
    h('label', { class: 'check' }, allowDl, 'Allow download'),
    h('div', { class: 'row-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'CANCEL'), next),
    err);

  next.addEventListener('click', () => {
    if (!subject.value.trim() || !bodyIn.value.trim()) {
      err.textContent = 'Subject and message are required.';
      return;
    }
    err.textContent = '';
    const chosenFiles = files.filter((f) => f.checked);
    const chosenPeople = people.filter((p) => p.checked);
    const sendBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'SEND NOW');
    const err2 = h('p', { class: 'error' });
    const step2 = h('div', { class: 'send-form send-review' },
      h('h2', {}, 'CONFIRM'),
      h('p', { class: 'hint' }, 'Step 2 of 2 — this makes everyone’s tracked links and gets the messages ready.'),
      h('h3', {}, `${chosenFiles.length} ${chosenFiles.length === 1 ? 'FILE' : 'FILES'}`),
      h('ul', { class: 'sr-list' }, chosenFiles.map((f) => h('li', {}, `${f.song} — ${f.label}`))),
      h('h3', {}, `TO ${chosenPeople.length}`),
      h('ul', { class: 'sr-list' }, chosenPeople.map((p) => h('li', {}, h('b', {}, p.name), h('small', { class: 'sub' }, ` by ${p.channel === 'copy' ? 'copied text' : p.channel}`)))),
      h('div', { class: 'row-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => openModal(step1) }, 'BACK'), sendBtn),
      err2);
    sendBtn.addEventListener('click', async () => {
      sendBtn.disabled = true;
      try {
        const res = await api(`/api/studio/sessions/${sessionId}/send`, {
          method: 'POST',
          body: {
            versionIds: chosenFiles.map((f) => f.versionId),
            recipients: chosenPeople.map((p) => ({ personId: p.personId || undefined, name: p.name, channel: p.channel })),
            subject: subject.value,
            body: bodyIn.value,
            allowDownload: allowDl.checked,
          },
        });
        openModal(sentList(res.messages));
        studioShow();
      } catch (e) {
        err2.textContent = e.message;
        sendBtn.disabled = false;
      }
    });
    openModal(step2);
  });

  renderFiles();
  renderPeople();
  refreshNext();
  openModal(step1);
}

// The links exist now; each message opens in Mail or WhatsApp with one tap.
function sentList(messages) {
  const row = (m) => {
    const li = h('li', {});
    const done = () => li.classList.add('done');
    const full = `${m.subject}\n\n${m.body}`;
    li.append(
      h('b', {}, m.name),
      h('div', { class: 'row-actions' },
        m.email ? h('a', { class: `btn btn-small${m.channel === 'email' ? ' btn-primary' : ''}`, href: `mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`, onclick: done }, 'EMAIL') : null,
        m.phone ? h('a', { class: `btn btn-small${m.channel === 'whatsapp' ? ' btn-primary' : ''}`, href: `https://wa.me/${waDigits(m.phone)}?text=${encodeURIComponent(full)}`, target: '_blank', rel: 'noopener', onclick: done }, 'WHATSAPP') : null,
        h('button', { class: 'btn btn-small', type: 'button', onclick: async () => { await copy(full); done(); } }, 'COPY')));
    return li;
  };
  return h('div', { class: 'send-form send-review' },
    h('h2', {}, 'READY TO GO'),
    h('p', { class: 'hint' }, 'Links made for everyone. Tap to send each message from your Mail or WhatsApp.'),
    h('ul', { class: 'sr-list sr-sent' }, messages.map(row)),
    h('div', { class: 'row-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => modal.close() }, 'DONE')));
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
      pcloudCard(),
      h('h3', {}, `DELIVERY NOTICES (${d.outbox.length})`),
      d.outbox.length ? h('ol', { class: 'st-list' }, d.outbox.map(outboxCard)) : h('p', { class: 'sub' }, 'No notices waiting.'));
  }
}

// ---------- pCloud (admins): connect once, then the web makes share links ----------

const PCLOUD_RESULT = {
  connected: 'pCloud connected',
  failed: 'pCloud did not connect — check the client id / secret and the redirect URI',
  expired: 'That pCloud login took too long — press CONNECT PCLOUD again',
  refused: 'pCloud access was not allowed',
};

function pcloudCard() {
  const box = h('section', { class: 'st-pcloud' }, h('h3', {}, 'PCLOUD'), h('p', { class: 'sub' }, 'Loading…'));
  pcloudFill(box);
  return box;
}

async function pcloudFill(box) {
  let st;
  try {
    st = await api('/api/pcloud');
  } catch (err) {
    box.replaceChildren(h('h3', {}, 'PCLOUD'), h('p', { class: 'error' }, err.message));
    return;
  }
  const status = st.connected
    ? h('p', { class: 'st-ready ok' }, `Connected (${st.hostname === 'eapi.pcloud.com' ? 'EU' : 'US'}) by ${short(st.connectedBy)} ${ago(st.connectedAt)}. Share links are made here, from the file's pCloud path.`)
    : st.appSaved
      ? h('p', { class: 'st-ready bad' }, 'App saved, not connected yet. Press CONNECT PCLOUD and log into pCloud.')
      : h('p', { class: 'sub' }, 'Not set up. Save the pCloud app’s client id and secret, then connect.');

  const appForm = h('form', { class: 'send-form st-pcloud-app', hidden: st.appSaved },
    h('input', { name: 'clientId', placeholder: 'Client ID', value: st.clientId || '', required: true, maxlength: '64', autocomplete: 'off', spellcheck: 'false' }),
    h('input', { name: 'clientSecret', type: 'password', placeholder: 'Client secret', required: true, maxlength: '128', autocomplete: 'new-password', spellcheck: 'false' }),
    h('p', { class: 'hint small' }, 'Paste them straight from pCloud → My Apps. The secret is stored encrypted and never shown again.'),
    h('div', { class: 'row-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'SAVE APP')),
    h('p', { class: 'error' }));
  appForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(appForm);
    try {
      await api('/api/pcloud/app', { method: 'PUT', body: { clientId: String(fd.get('clientId')).trim(), clientSecret: String(fd.get('clientSecret')).trim() } });
      toast('pCloud app saved');
      pcloudFill(box);
    } catch (err) {
      $('.error', appForm).textContent = err.message;
    }
  });

  const testOut = h('p', { class: 'hint small' });
  const testForm = h('form', { class: 'sr-add', hidden: !st.connected },
    h('input', { name: 'path', placeholder: '/MASTERS/Song.wav', 'aria-label': 'pCloud path to test', autocomplete: 'off' }),
    h('button', { class: 'btn btn-small', type: 'submit' }, 'TEST LINK'));
  testForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    testOut.textContent = 'Asking pCloud…';
    try {
      const { link } = await api('/api/pcloud/test', { method: 'POST', body: { path: testForm.path.value } });
      testOut.replaceChildren(h('a', { href: link, target: '_blank', rel: 'noopener' }, link));
    } catch (err) {
      testOut.textContent = err.message;
    }
  });

  box.replaceChildren(
    h('h3', {}, 'PCLOUD'),
    status,
    h('div', { class: 'st-pcloud-uri' },
      h('small', { class: 'sub' }, 'Redirect URI for the pCloud app:'),
      h('code', {}, st.redirectUri),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => copy(st.redirectUri) }, 'COPY')),
    appForm,
    h('div', { class: 'row-actions' },
      st.appSaved ? h('a', { class: `btn btn-small${st.connected ? '' : ' btn-primary'}`, href: '/api/pcloud/connect' }, st.connected ? 'RECONNECT' : 'CONNECT PCLOUD') : null,
      st.appSaved ? h('button', { class: 'btn btn-small', type: 'button', onclick: () => { appForm.hidden = !appForm.hidden; } }, 'CHANGE APP') : null,
      st.connected ? h('button', { class: 'btn btn-small', type: 'button', onclick: async () => {
        if (!confirm('Disconnect pCloud? Share links already made keep working.')) return;
        await api('/api/pcloud', { method: 'DELETE' });
        pcloudFill(box);
      } }, 'DISCONNECT') : null),
    testForm,
    testOut);
}

// Back from pCloud's login page.
(function pcloudReturn() {
  const p = new URLSearchParams(location.search).get('pcloud');
  if (!p) return;
  history.replaceState(null, '', `/${location.hash || '#studio'}`);
  window.addEventListener('DOMContentLoaded', () => setTimeout(() => toast(PCLOUD_RESULT[p] || 'pCloud: something went wrong'), 800));
})();
