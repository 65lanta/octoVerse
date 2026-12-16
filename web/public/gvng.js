'use strict';
// GVNG: shared chat, live roster, boop (hold to talk) and the Octo terminal.
//
// Loaded before app.js and only called after it, so it uses app.js helpers
// (h, $, api, toast, ago, state, goTo, setView, ...) at call time.

const gv = {
  messages: [],
  loaded: false,
  online: [],
  audience: localStorage.getItem('octoverse.gvng.audience') === 'everyone' ? 'everyone' : 'gvng',
  ws: null,
  wsState: 'offline',
  retry: 0,
  unread: 0,
  recorder: null,
  // How many times each listener may play my boops: 1, 2 or null (forever).
  plays: ({ 1: 1, 2: 2 })[localStorage.getItem('octoverse.gvng.plays')] || null,
  autoplay: localStorage.getItem('octoverse.gvng.autoplay') !== 'off',
};

const meEmail = () => (state.me ? state.me.email : '');
const iAmGvng = () => Boolean(state.me && state.me.gvng);
const gvEl = (sel) => document.querySelector(sel);

// ---------- live connection ----------

function gvngConnect() {
  if (gv.ws && gv.ws.readyState <= 1) return;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/gvng/live`;
  let ws;
  try {
    ws = new WebSocket(url);
  } catch {
    return gvSchedule();
  }
  gv.ws = ws;
  gvSetState('connecting');
  ws.addEventListener('open', () => {
    gv.retry = 0;
    gvSetState('live');
    gvngStatus();
    if (gv.loaded) gvLoad(); // catch up on anything missed while offline
  });
  ws.addEventListener('message', (e) => gvOnMessage(e.data));
  ws.addEventListener('close', () => {
    if (gv.ws === ws) {
      gv.ws = null;
      gvSetState('offline');
      gvSchedule();
    }
  });
}

function gvSchedule() {
  const wait = Math.min(30000, 1000 * 2 ** gv.retry++);
  setTimeout(() => {
    // After a few failures the Access session may have expired: check it.
    if (gv.retry > 3) api('/api/me').then(gvngConnect, gvSchedule); // expired: api() reloads the page; no network: keep trying
    else gvngConnect();
  }, wait);
}

setInterval(() => { if (gv.ws && gv.ws.readyState === 1) gv.ws.send('ping'); }, 25000);

function gvSend(payload) {
  if (!gv.ws || gv.ws.readyState !== 1) return false;
  gv.ws.send(JSON.stringify(payload));
  return true;
}

// Tell the room what I'm listening to (shown next to my name).
let statusTimer;
function gvngStatus() {
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    const t = state.playing;
    gvSend({ type: 'status', playing: t && !audio.paused ? t.title : null });
  }, 400);
}

function gvSetState(s) {
  gv.wsState = s;
  const el = gvEl('#gv-online-count');
  if (el) {
    el.textContent = s === 'live' ? `${gv.online.length} online` : s === 'connecting' ? 'connecting…' : 'offline';
    el.dataset.state = s;
  }
}

function gvOnMessage(raw) {
  if (raw === 'pong') return;
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  if (msg.type === 'hello' || msg.type === 'presence') {
    gv.online = msg.online || [];
    gvSetState(gv.wsState);
    gvRenderOnline();
  } else if (msg.type === 'message') {
    gvAdd(msg.message);
  } else if (msg.type === 'deleted') {
    gv.messages = gv.messages.filter((m) => m.id !== msg.id);
    gvRenderThread();
  } else if (msg.type === 'boop') {
    gvAdd(msg.message);
    gvHearBoop(msg);
  } else if (msg.type === 'signed-out') {
    location.href = '/api/logout';
  } else if (msg.type === 'error') {
    toast(msg.message);
  }
}

function gvAdd(m) {
  if (!m || gv.messages.some((x) => x.id === m.id)) return;
  gv.messages.push(m);
  if (gv.messages.length > 400) gv.messages.splice(0, gv.messages.length - 400);
  if (m.member !== meEmail() && state.view !== 'gvng') {
    gv.unread += 1;
    gvRenderBadge();
  }
  if (state.view === 'gvng') gvRenderThread(true);
}

function gvRenderBadge() {
  const b = gvEl('#gv-badge');
  if (!b) return;
  b.hidden = gv.unread === 0;
  b.textContent = gv.unread > 99 ? '99+' : String(gv.unread);
}

// ---------- view ----------

async function gvLoad() {
  try {
    const data = await api('/api/gvng/messages?limit=120');
    const live = gv.messages.filter((m) => !data.messages.some((x) => x.id === m.id));
    gv.messages = [...data.messages, ...live].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    gv.loaded = true;
    gvRenderThread(true);
  } catch (err) {
    toast(err.message);
  }
}

function gvngShow() {
  gv.unread = 0;
  gvRenderBadge();
  if (!iAmGvng()) gv.audience = 'everyone';
  gvRenderAudience();
  gvRenderOnline();
  gvRenderBoopSettings();
  gvSetState(gv.wsState);
  gvEl('#octo-who').textContent = state.me ? short(state.me.email) : '';
  gvRenderThread(true);
  if (!gv.loaded) gvLoad();
  gvngConnect();
  setTimeout(() => gvEl('#gv-form input').focus(), 0);
}

function gvRenderAudience() {
  for (const b of document.querySelectorAll('[data-audience]')) {
    b.setAttribute('aria-pressed', String(b.dataset.audience === gv.audience));
    b.disabled = !iAmGvng() && b.dataset.audience === 'gvng';
  }
  gvEl('#gv-audience-hint').textContent = gv.audience === 'everyone'
    ? 'Everyone online sees this, guests included. Check before you talk.'
    : 'Private to OctoGVNG.';
  gvEl('#boop-status').textContent = gv.audience === 'everyone' ? 'boop goes to everyone online' : 'boop goes to OctoGVNG only';
  gvEl('#gv-form input').placeholder = gv.audience === 'everyone' ? 'Message everyone online…' : 'Message OctoGVNG…';
}

function gvRenderOnline() {
  const ul = gvEl('#gv-online');
  if (!ul) return;
  ul.replaceChildren(...(gv.online.length
    ? gv.online.map((p) => h('li', { class: p.gvng ? '' : 'guest' },
        h('i', { 'aria-hidden': 'true' }),
        h('b', {}, p.name + (p.email === meEmail() ? ' (you)' : '')),
        p.gvng ? null : h('small', {}, 'guest'),
        p.busy ? h('small', { class: 'gv-busy-chip' }, 'in session') : null,
        p.playing ? h('small', { class: 'gv-playing' }, `♪ ${p.playing}`) : null))
    : [h('li', { class: 'sub' }, gv.wsState === 'live' ? 'Just you.' : 'Not connected.')]));
}

function gvDay(iso) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'TODAY';
  if (d.toDateString() === y.toDateString()) return 'YESTERDAY';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
}

function gvMessageEl(m) {
  const mine = m.member === meEmail();
  const canDelete = mine || isAdmin();
  const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  let content;
  if (m.kind === 'boop') {
    content = voiceNoteEl(m, mine);
  } else {
    content = [
      m.body ? h('p', {}, m.body) : null,
      m.item ? h('button', { class: 'gv-item', type: 'button', onclick: () => goTo(m.item.type, m.item.id) },
        h('small', {}, m.item.type === 'beat' ? 'BEAT' : 'SONG'), m.item.title) : null,
    ];
  }
  return h('li', { class: `gv-msg${mine ? ' mine' : ''}${m.audience === 'everyone' ? ' everyone' : ''}` },
    h('div', { class: 'gv-meta' },
      h('b', {}, m.name),
      m.audience === 'everyone' ? h('span', { class: 'chip' }, 'everyone') : null,
      h('time', { datetime: m.createdAt, title: new Date(m.createdAt).toLocaleString() }, time),
      canDelete ? h('button', { class: 'gv-del', type: 'button', 'aria-label': 'Delete message', onclick: async () => {
        if (!confirm('Delete this message for everyone?')) return;
        try {
          await api(`/api/gvng/messages/${m.id}`, { method: 'DELETE' });
          gv.messages = gv.messages.filter((x) => x.id !== m.id);
          gvRenderThread();
        } catch (err) {
          toast(err.message);
        }
      } }, '×') : null),
    content);
}

function gvRenderThread(stick) {
  const ol = gvEl('#gv-thread');
  if (!ol || state.view !== 'gvng') return;
  const atBottom = ol.scrollHeight - ol.scrollTop - ol.clientHeight < 80;
  const rows = [];
  let day = '';
  for (const m of gv.messages) {
    const d = gvDay(m.createdAt);
    if (d !== day) {
      day = d;
      rows.push(h('li', { class: 'gv-day' }, d));
    }
    rows.push(gvMessageEl(m));
  }
  if (!rows.length) rows.push(h('li', { class: 'gv-empty' }, gv.loaded ? 'No messages yet. Say something to the GVNG.' : 'Loading…'));
  ol.replaceChildren(...rows);
  if (stick || atBottom) ol.scrollTop = ol.scrollHeight;
}

// ---------- posting ----------

async function gvPost(payload) {
  const data = await api('/api/gvng/messages', { method: 'POST', body: { audience: gv.audience, ...payload } });
  gvAdd(data.message);
  return data.message;
}

// From a beat or song panel: drop it into the chat.
async function postToGvng(item, type) {
  const note = prompt(`Post “${item.title}” to ${gv.audience === 'everyone' ? 'everyone online' : 'OctoGVNG'}. Add a message (optional):`, '');
  if (note === null) return;
  try {
    await gvPost({ body: note, [type === 'beat' ? 'beatId' : 'songId']: item.id });
    toast('Posted to GVNG');
  } catch (err) {
    toast(err.message);
  }
}

// ---------- boop: hold to talk ----------

const BOOP_MAX_MS = 20000;

function boopMime() {
  for (const t of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

async function boopStart() {
  if (gv.recorder) return;
  if (!window.MediaRecorder || !navigator.mediaDevices) return toast('This browser cannot record audio.');
  if (gv.wsState !== 'live') return toast('Not connected to GVNG right now.');
  const btn = gvEl('#boop');
  btn.classList.add('arming');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    btn.classList.remove('arming');
    return toast('Microphone blocked. Allow it in the browser to boop.');
  }
  btn.classList.remove('arming');
  if (!gv.holding) {
    // Released before the mic was ready (first-time permission prompt).
    stream.getTracks().forEach((t) => t.stop());
    gvEl('#boop-status').textContent = 'mic ready — hold BOOP to talk';
    return;
  }
  const mime = boopMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
  const chunks = [];
  const started = performance.now();
  gv.recorder = rec;
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    gv.recorder = null;
    btn.classList.remove('transmitting');
    clearTimeout(gv.boopLimit);
    const seconds = (performance.now() - started) / 1000;
    if (seconds < 0.4) {
      gvRenderAudience();
      return;
    }
    const blob = new Blob(chunks, { type: (rec.mimeType || mime || 'audio/webm').split(';')[0] });
    const dataUrl = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(blob);
    });
    const ok = gvSend({ type: 'boop', audience: gv.audience, mime: blob.type, seconds, plays: gv.plays, audio: dataUrl.slice(dataUrl.indexOf(',') + 1) });
    gvEl('#boop-status').textContent = ok ? `booped ${Math.round(seconds)}s to ${gv.audience === 'everyone' ? 'everyone online' : 'OctoGVNG'}` : 'not sent — offline';
  };
  rec.start(250);
  btn.classList.add('transmitting');
  gvEl('#boop-status').textContent = gv.audience === 'everyone' ? 'live · everyone online' : 'live · OctoGVNG only';
  gv.boopLimit = setTimeout(() => boopStop(), BOOP_MAX_MS);
}

function boopStop() {
  gv.holding = false;
  if (gv.recorder && gv.recorder.state === 'recording') gv.recorder.stop();
}

const playsLabel = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : 'forever');

// A boop in the chat: a voice note with its play limit.
function voiceNoteEl(m, mine) {
  const left = m.maxPlays == null ? null : Math.max(m.maxPlays - (m.myPlays || 0), 0);
  let state_;
  if (m.hasAudio === false) state_ = 'gone';
  else if (!mine && left === 0) state_ = 'used';
  const btn = state_
    ? h('span', { class: 'sub' }, state_ === 'gone' ? 'expired' : 'played')
    : h('button', { class: 'btn btn-small', type: 'button', onclick: () => playVoiceNote(m, btn) }, mine || left == null ? '▶ PLAY' : `▶ PLAY (${left} left)`);
  return h('p', { class: 'gv-boop' },
    h('span', {}, `🔊 boop · ${m.seconds ? `${Math.round(m.seconds)}s` : ''}`),
    m.maxPlays ? h('small', { class: 'chip' }, playsLabel(m.maxPlays)) : null,
    btn);
}

// Music ducks while a boop plays.
function playBoopUrl(url, onEnd) {
  const a = new Audio(url);
  const wasPlaying = state.playing && !audio.paused;
  const vol = audio.volume;
  if (wasPlaying) audio.volume = Math.min(vol, 0.25);
  const restore = () => { audio.volume = vol; URL.revokeObjectURL(url); if (onEnd) onEnd(); };
  a.addEventListener('ended', restore);
  return a.play().catch((err) => { restore(); throw err; });
}

async function playVoiceNote(m, btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await safeFetch(`/api/gvng/voice/${m.id}/audio`, { credentials: 'same-origin' });
    if (res.status === 401) return location.reload();
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 410) {
        if (/expired/i.test(data.error || '')) m.hasAudio = false;
        else m.myPlays = m.maxPlays;
      }
      throw new Error(data.error || `Error ${res.status}`);
    }
    if (m.member !== meEmail()) m.myPlays = (m.myPlays || 0) + 1;
    await playBoopUrl(URL.createObjectURL(await res.blob()));
  } catch (err) {
    toast(err.message);
  } finally {
    gvRenderThread();
  }
}

function gvHearBoop(msg) {
  const m = msg.message;
  if (msg.mine) return;
  if (msg.muted) {
    toast(`🔇 ${m.name} booped — saved as a voice note (you're in session)`);
    return;
  }
  let url;
  try {
    const bin = atob(msg.audio);
    const bytes_ = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes_[i] = bin.charCodeAt(i);
    url = URL.createObjectURL(new Blob([bytes_], { type: msg.mime }));
  } catch {
    return;
  }
  toast(`🔊 ${m.name} booped${m.audience === 'everyone' ? ' everyone' : ''}`);
  if (!gv.autoplay) {
    URL.revokeObjectURL(url);
    return;
  }
  // Heard live = one play. If the browser blocks autoplay, nothing is
  // counted and the voice note waits in the chat.
  playBoopUrl(url)
    .then(() => {
      if (!m.hasAudio) return;
      m.myPlays = (m.myPlays || 0) + 1;
      gvRenderThread();
      api(`/api/gvng/voice/${m.id}/played`, { method: 'POST' }).catch(() => {});
    })
    .catch(() => toast(`${m.name} booped — press PLAY in GVNG to hear it`));
}

// ---------- in session + play limit ----------

function gvRenderBoopSettings() {
  const busy = Boolean(state.me && state.me.busy);
  const b = gvEl('#gv-busy');
  if (b) {
    b.setAttribute('aria-pressed', String(busy));
    b.textContent = busy ? 'IN SESSION — BOOPS MUTED' : 'IN SESSION: OFF';
  }
  for (const x of document.querySelectorAll('[data-plays]')) {
    x.setAttribute('aria-pressed', String((x.dataset.plays === 'forever' ? null : Number(x.dataset.plays)) === gv.plays));
  }
}

async function gvToggleBusy() {
  try {
    const res = await api('/api/gvng/busy', { method: 'POST', body: { on: !state.me.busy } });
    state.me.busy = res.busy;
    gvRenderBoopSettings();
    toast(res.busy ? 'In session: boops wait as voice notes (12 h max)' : 'Boops play out loud again');
  } catch (err) {
    toast(err.message);
  }
}

// ---------- Octo terminal ----------

function octoLine(text_, kind, items) {
  const ol = gvEl('#octo-thread');
  ol.append(h('li', { class: `octo-line ${kind}` },
    kind === 'user' ? h('span', { class: 'octo-prompt' }, `${short(meEmail())}>`) : h('span', { class: 'octo-prompt' }, 'octo>'),
    h('span', {}, text_),
    items && items.length
      ? h('ul', { class: 'octo-items' }, items.map((it) => h('li', {},
          it.plain ? h('span', {}, it.title) : h('button', { type: 'button', class: 'gv-item', onclick: () => goTo(it.type, it.id) }, it.title),
          it.detail ? h('small', {}, it.detail) : null)))
      : null));
  ol.scrollTop = ol.scrollHeight;
}

// "play me melodic beats" / "play me turnt records" → drive the library.
async function octoPlay(q) {
  const type = /\b(song|songs|record|records|track|tracks|pezzi|canzoni)\b/i.test(q) ? 'song' : 'beat';
  const intent = discoveryIntent(q, type);
  if (!intent || !intent.play) return false;
  if (type === 'song' && !state.songs.length) await loadSongs();
  const items = (type === 'beat' ? state.beats : state.songs)
    .filter((x) => itemCategories(x, type).classification === intent.classification)
    .filter((x) => type === 'beat' || x.latestVersion);
  if (!items.length) {
    octoLine(`No ${intent.classification.toLowerCase()} ${type === 'beat' ? 'beats' : 'records'} yet.`, 'assistant');
    return true;
  }
  if (type === 'beat') playBeat(items[0], items);
  else playSong(items[0], items);
  octoLine(`Playing ${items.length} ${intent.classification.toLowerCase()} ${type === 'beat' ? 'beat' : 'record'}${items.length === 1 ? '' : 's'}, starting with ${items[0].title}.`, 'assistant');
  return true;
}

async function runOcto(command) {
  const q = command.trim();
  if (!q) return;
  octoLine(q, 'user');
  try {
    if (await octoPlay(q)) return;
    const res = await api('/api/octo', { method: 'POST', body: { command: q } });
    octoLine(res.reply, 'assistant', res.items);
    if (res.studioRequest) {
      const answer = await studioAnswer(res.studioRequest);
      if (!answer) octoLine('The studio Mac did not answer in time. Try again in a minute.', 'error');
      else octoLine(answer.text, 'assistant', (answer.items || []).map((t) => ({ title: t, plain: true })));
    }
  } catch (err) {
    octoLine(err.message, 'error');
  }
}

// ---------- your name ----------

function openNameDialog() {
  const f = h('form', { class: 'send-form' },
    h('h2', {}, 'YOUR NAME'),
    h('p', { class: 'hint' }, 'How the GVNG sees you in chat and on boop.radio.'),
    h('input', { name: 'name', maxlength: '40', value: state.me.name || '', placeholder: short(state.me.email), required: true }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'autoplay', checked: gv.autoplay }), 'Play boops out loud as they arrive'),
    state.me.session ? h('div', { class: 'device-line' },
      h('p', { class: 'hint small' }, deviceText(state.me.session)),
      h('button', { class: 'btn btn-small', type: 'button', onclick: async (e) => {
        const btn = e.currentTarget;
        const s = await setDevice(!state.me.session.trusted);
        btn.previousSibling.textContent = deviceText(s);
        btn.textContent = s.trusted ? 'MAKE IT SHARED' : 'THIS IS MY COMPUTER';
      } }, state.me.session.trusted ? 'MAKE IT SHARED' : 'THIS IS MY COMPUTER'),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => openDevices() }, 'DEVICES…')) : null,
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'CANCEL'),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'SAVE')),
    h('p', { class: 'error' }));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    gv.autoplay = fd.get('autoplay') === 'on';
    localStorage.setItem('octoverse.gvng.autoplay', gv.autoplay ? 'on' : 'off');
    try {
      const res = await api('/api/me', { method: 'PATCH', body: { name: fd.get('name') } });
      state.me.name = res.name;
      modal.close();
      toast('Saved — reconnecting GVNG');
      if (gv.ws) gv.ws.close();
    } catch (err) {
      $('.error', f).textContent = err.message;
    }
  });
  openModal(f);
}

// ---------- wiring (runs after app.js has loaded) ----------

window.addEventListener('DOMContentLoaded', () => {
  for (const b of document.querySelectorAll('[data-audience]')) {
    b.addEventListener('click', () => {
      if (b.disabled) return;
      gv.audience = b.dataset.audience;
      localStorage.setItem('octoverse.gvng.audience', gv.audience);
      gvRenderAudience();
    });
  }
  gvEl('#gv-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = gvEl('#gv-form input');
    const value = input.value.trim();
    if (!value) return;
    // "octo …" or "/…" asks Octo instead of posting to the chat.
    if (/^(octo\b|\/)/i.test(value)) {
      input.value = '';
      return runOcto(value.replace(/^\//, ''));
    }
    input.disabled = true;
    try {
      await gvPost({ body: value });
      input.value = '';
    } catch (err) {
      toast(err.message);
    } finally {
      input.disabled = false;
      input.focus();
    }
  });
  gvEl('#octo-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = gvEl('#octo-form input');
    const v = input.value;
    input.value = '';
    runOcto(v);
  });
  gvEl('#gv-busy').addEventListener('click', () => { if (state.me) gvToggleBusy(); });
  for (const x of document.querySelectorAll('[data-plays]')) {
    x.addEventListener('click', () => {
      gv.plays = x.dataset.plays === 'forever' ? null : Number(x.dataset.plays);
      localStorage.setItem('octoverse.gvng.plays', x.dataset.plays);
      gvRenderBoopSettings();
    });
  }
  const boop = gvEl('#boop');
  boop.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    gv.holding = true;
    boop.setPointerCapture(e.pointerId);
    boopStart();
  });
  for (const ev of ['pointerup', 'pointercancel']) boop.addEventListener(ev, boopStop);
  boop.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      gv.holding = true;
      boopStart();
    }
  });
  boop.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') boopStop(); });
  gvEl('#me').addEventListener('click', () => { if (state.me) openNameDialog(); });
});
