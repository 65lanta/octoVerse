'use strict';

// ---------- helpers ----------

const $ = (sel) => document.querySelector(sel);

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function svg(path) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  s.append(p);
  return s;
}
const PLAY_ICON = 'M7 4.5v15l12.5-7.5z';
const PAUSE_ICON = 'M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z';

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    location.reload();
    throw new Error('Signed out');
  }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function ago(iso) {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

function clock(sec) {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  return `${m}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

function bytes(n) {
  if (!n) return '';
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
}

// ---------- state ----------

const state = {
  beats: [],
  query: '',
  tags: new Set(),
  selected: null,
  playing: null,
  loggedPlay: new Set(),
  me: null,
  tagList: [],
  picked: new Set(),
};

const isAdmin = () => state.me && state.me.role === 'admin';

// ---------- library ----------

function matches(b) {
  const q = state.query.trim().toLowerCase();
  if (q) {
    const hay = [b.title, b.producer, b.key, b.bpm, ...(b.tags || [])].join(' ').toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  for (const t of state.tags) if (!(b.tags || []).includes(t)) return false;
  return true;
}

function renderTags() {
  $('#tag-options').replaceChildren(...state.tagList.map((t) => h('option', { value: t.name })));
  const used = state.tagList.filter((t) => t.count > 0 || state.tags.has(t.name));
  $('#tags').replaceChildren(
    ...used.map(({ name: t }) =>
      h('button', {
        class: 'tag',
        type: 'button',
        'aria-pressed': state.tags.has(t) ? 'true' : 'false',
        onclick: () => {
          state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t);
          renderTags();
          renderBeats();
        },
      }, t),
    ),
  );
}

function renderBeats() {
  const list = state.beats.filter(matches);
  $('#empty').hidden = state.beats.length > 0;
  $('#beats').replaceChildren(
    ...list.map((b) => {
      const isPlaying = state.playing && state.playing.id === b.id && !audio.paused;
      return h('li', {
        class: 'beat',
        'aria-current': state.selected === b.id ? 'true' : 'false',
        onclick: () => selectBeat(b.id),
      },
        h('input', {
          type: 'checkbox',
          class: 'pick',
          'aria-label': `Select ${b.title}`,
          checked: state.picked.has(b.id),
          onclick: (e) => e.stopPropagation(),
          onchange: (e) => {
            e.target.checked ? state.picked.add(b.id) : state.picked.delete(b.id);
            renderBulk();
          },
        }),
        h('button', {
          class: 'play',
          type: 'button',
          'aria-label': isPlaying ? `Pause ${b.title}` : `Play ${b.title}`,
          onclick: (e) => { e.stopPropagation(); togglePlay(b); },
        }, svg(isPlaying ? PAUSE_ICON : PLAY_ICON)),
        h('div', { class: 'title' }, b.title, h('small', {}, (b.tags || []).join(' · ') || b.sourceKind)),
        h('div', { class: 'cell hide-sm' }, b.producer || '—'),
        h('div', { class: 'num hide-sm' }, b.bpm ?? '—'),
        h('div', { class: 'num hide-sm' }, b.key || '—'),
        h('div', { class: 'num' }, b.sends ? String(b.sends) : '—'),
        h('div', { class: 'num hide-sm' }, b.lastActivity ? ago(b.lastActivity) : '—'),
      );
    }),
  );
}

async function loadBeats() {
  const [{ beats }, { tags }] = await Promise.all([api('/api/beats'), api('/api/tags')]);
  state.beats = beats;
  state.tagList = tags;
  for (const t of [...state.tags]) if (!beats.some((b) => (b.tags || []).includes(t))) state.tags.delete(t);
  for (const id of [...state.picked]) if (!beats.some((b) => b.id === id)) state.picked.delete(id);
  renderTags();
  renderBeats();
  renderBulk();
}

// ---------- tags on one beat ----------

function tagEditor(beat) {
  const save = async (tags) => {
    try {
      await api(`/api/beats/${beat.id}/tags`, { method: 'PUT', body: { tags } });
      await loadBeats();
      selectBeat(beat.id);
    } catch (err) {
      toast(err.message);
    }
  };
  const input = h('input', {
    list: 'tag-options',
    placeholder: isAdmin() ? '+ tag (new ok)' : '+ tag',
    'aria-label': 'Add tag',
    maxlength: '40',
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const v = e.target.value.trim().toLowerCase();
      if (v && !(beat.tags || []).includes(v)) save([...(beat.tags || []), v]);
    },
    onchange: (e) => {
      const v = e.target.value.trim().toLowerCase();
      if (v && state.tagList.some((t) => t.name === v) && !(beat.tags || []).includes(v)) save([...(beat.tags || []), v]);
    },
  });
  return h('div', { class: 'tag-edit' },
    (beat.tags || []).map((t) =>
      h('span', { class: 'chip' }, t,
        h('button', { class: 'x', type: 'button', 'aria-label': `Remove tag ${t}`, onclick: () => save(beat.tags.filter((x) => x !== t)) }, '×'))),
    input,
  );
}

// ---------- bulk tagging (admins) ----------

function renderBulk() {
  const bar = $('#bulk');
  const n = state.picked.size;
  bar.hidden = !isAdmin() || n === 0;
  $('#bulk-count').textContent = `${n} selected`;
}

async function bulk(action) {
  const name = $('#bulk-tag').value.trim().toLowerCase();
  if (!name) return toast('Type or pick a tag');
  try {
    let tag = state.tagList.find((t) => t.name === name);
    if (!tag) {
      if (action === 'remove') return toast(`No tag called "${name}"`);
      ({ tag } = await api('/api/tags', { method: 'POST', body: { name } }));
    }
    const { changed } = await api(`/api/tags/${tag.id}/beats`, { method: 'POST', body: { beatIds: [...state.picked], action } });
    toast(`${action === 'add' ? 'Tagged' : 'Untagged'} ${changed} beat${changed === 1 ? '' : 's'} "${tag.name}"`);
    await loadBeats();
    if (state.selected) selectBeat(state.selected);
  } catch (err) {
    toast(err.message);
  }
}

$('#bulk-add').addEventListener('click', () => bulk('add'));
$('#bulk-remove').addEventListener('click', () => bulk('remove'));
$('#bulk-clear').addEventListener('click', () => { state.picked.clear(); renderBeats(); renderBulk(); });
$('#bulk-all').addEventListener('click', () => {
  for (const b of state.beats.filter(matches)) state.picked.add(b.id);
  renderBeats();
  renderBulk();
});

// ---------- tag manager (admins) ----------

const tagsDialog = $('#tags-dialog');

function renderTagAdmin() {
  $('#tag-admin-list').replaceChildren(
    ...state.tagList.map((t) => {
      const input = h('input', { value: t.name, maxlength: '40', 'aria-label': `Rename ${t.name}` });
      const rename = async () => {
        const name = input.value.trim().toLowerCase();
        if (!name || name === t.name) { input.value = t.name; return; }
        try {
          await api(`/api/tags/${t.id}`, { method: 'PATCH', body: { name } });
          await loadBeats();
          renderTagAdmin();
        } catch (err) {
          $('#tags-error').textContent = err.message;
          input.value = t.name;
        }
      };
      input.addEventListener('change', rename);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      return h('li', {},
        input,
        h('span', { class: 'n' }, `${t.count} beat${t.count === 1 ? '' : 's'}`),
        h('button', {
          class: 'btn btn-small btn-danger',
          type: 'button',
          onclick: async () => {
            if (!confirm(`Delete tag "${t.name}"? It is removed from ${t.count} beat${t.count === 1 ? '' : 's'}.`)) return;
            try {
              await api(`/api/tags/${t.id}`, { method: 'DELETE' });
              await loadBeats();
              renderTagAdmin();
            } catch (err) {
              $('#tags-error').textContent = err.message;
            }
          },
        }, 'DELETE'));
    }),
  );
}

$('#manage-tags').addEventListener('click', () => {
  $('#tags-error').textContent = '';
  renderTagAdmin();
  tagsDialog.showModal();
});
tagsDialog.querySelector('[data-close]').addEventListener('click', () => tagsDialog.close());
$('#new-tag-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  $('#tags-error').textContent = '';
  try {
    await api('/api/tags', { method: 'POST', body: { name: form.name.value } });
    form.reset();
    await loadBeats();
    renderTagAdmin();
  } catch (err) {
    $('#tags-error').textContent = err.message;
  }
});

// ---------- side panel ----------

function sendStatus(s) {
  if (s.revokedAt) return { cls: 'none', label: 'REVOKED' };
  if (!s.opens && !s.plays) return { cls: 'none', label: 'NOT OPENED' };
  if (s.completions) return { cls: 'heard', label: 'LISTENED IN FULL' };
  if (s.plays) return { cls: 'heard', label: `LISTENED ${Math.round((s.maxProgress || 0) * 100)}%` };
  return { cls: 'opened', label: 'OPENED, NOT PLAYED' };
}

function sendItem(s, beatId) {
  const st = sendStatus(s);
  const pct = Math.round((s.maxProgress || 0) * 100);
  const details = [
    s.opens ? `${s.opens} open${s.opens > 1 ? 's' : ''}` : null,
    s.plays ? `${s.plays} play${s.plays > 1 ? 's' : ''}` : null,
    s.downloads ? `downloaded ${s.downloads}×` : null,
    s.lastActivity ? `last ${ago(s.lastActivity)}` : null,
  ].filter(Boolean).join(' · ');
  return h('li', { class: `send${s.revokedAt ? ' revoked' : ''}` },
    h('div', { class: 'send-top' },
      h('span', { class: 'send-who' }, s.recipient),
      h('span', { class: 'send-when' }, `sent ${ago(s.createdAt)}`)),
    h('span', { class: `status ${st.cls}` }, st.label),
    h('div', { class: 'bar' }, h('i', { style: null, dataset: { pct: String(pct) } })),
    s.note ? h('div', { class: 'sub' }, s.note) : null,
    h('div', { class: 'send-bottom' },
      h('span', { class: 'sub' }, details || (s.allowDownload ? 'download allowed' : 'stream only')),
      s.revokedAt ? null : h('span', {},
        h('button', { class: 'btn btn-small', type: 'button', onclick: () => copy(s.link) }, 'COPY'),
        ' ',
        h('button', {
          class: 'btn btn-small btn-danger',
          type: 'button',
          onclick: async () => {
            if (!confirm(`Revoke the link for ${s.recipient}? It will stop working.`)) return;
            await api(`/api/sends/${s.id}`, { method: 'DELETE' });
            selectBeat(beatId);
          },
        }, 'REVOKE'))),
  );
}

function paintBars(root) {
  for (const i of root.querySelectorAll('.bar > i')) i.style.width = `${i.dataset.pct}%`;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Link copied');
  } catch {
    toast('Copy blocked by the browser — select the link and copy it');
  }
}

let toastTimer;
function toast(msg) {
  let t = $('#toast');
  if (!t) {
    t = h('div', { id: 'toast', class: 'new-link', role: 'status' });
    t.classList.add('toast');
    document.body.append(t);
  }
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
}

function sendForm(beat) {
  const result = h('div');
  const form = h('form', { class: 'send-form' },
    h('input', { type: 'text', name: 'recipient', placeholder: 'Send to (artist, A&R, engineer…)', required: true, maxlength: '120' }),
    h('textarea', { name: 'note', rows: '2', placeholder: 'Note (optional)', maxlength: '1000' }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'allowDownload' }), 'Allow download'),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'CREATE LINK'),
    result,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { send } = await api(`/api/beats/${beat.id}/sends`, {
        method: 'POST',
        body: { recipient: fd.get('recipient'), note: fd.get('note'), allowDownload: fd.get('allowDownload') === 'on' },
      });
      await selectBeat(beat.id, send.link);
      loadBeats();
      copy(send.link);
    } catch (err) {
      result.replaceChildren(h('p', { class: 'error' }, err.message));
      btn.disabled = false;
    }
  });
  return form;
}

function editForm(beat) {
  const f = h('form', { class: 'send-form' },
    h('label', { class: 'field' }, h('span', {}, 'Title'), h('input', { name: 'title', value: beat.title, maxlength: '200' })),
    h('label', { class: 'field' }, h('span', {}, 'Producer'), h('input', { name: 'producer', value: beat.producer || '', maxlength: '120' })),
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, 'BPM'), h('input', { name: 'bpm', value: beat.bpm ?? '', inputmode: 'decimal' })),
      h('label', { class: 'field' }, h('span', {}, 'Key'), h('input', { name: 'key', value: beat.key || '', maxlength: '20' }))),
    h('label', { class: 'field' }, h('span', {}, 'Tags'), h('input', { name: 'tags', value: (beat.tags || []).join(', ') })),
    h('label', { class: 'field' }, h('span', {}, 'Notes'), h('textarea', { name: 'notes', rows: '2' }, beat.notes || '')),
    h('p', { class: 'error' }),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => selectBeat(beat.id) }, 'CANCEL'),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'SAVE')),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    try {
      await api(`/api/beats/${beat.id}`, { method: 'PATCH', body: fd });
      await loadBeats();
      selectBeat(beat.id);
    } catch (err) {
      f.querySelector('.error').textContent = err.message;
    }
  });
  return f;
}

async function selectBeat(id, freshLink) {
  state.selected = id;
  renderBeats();
  const side = $('#side');
  let data;
  try {
    data = await api(`/api/beats/${id}`);
  } catch (err) {
    side.replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  }
  if (state.selected !== id) return;
  const { beat, sends, memberPlays } = data;
  const info = h('div', {},
    h('h2', {}, beat.title),
    h('div', { class: 'meta' },
      beat.producer ? h('span', {}, `prod. ${beat.producer}`) : null,
      beat.bpm ? h('span', {}, `${beat.bpm} BPM`) : null,
      beat.key ? h('span', {}, beat.key) : null,
      h('span', {}, `${beat.sourceKind}${beat.filename ? ` · ${beat.filename}` : ''}`),
      h('span', {}, `added by ${beat.addedBy.split('@')[0]} ${ago(beat.createdAt)}`)),
    tagEditor(beat),
    beat.notes ? h('p', { class: 'notes' }, beat.notes) : null,
  );
  const actions = h('div', { class: 'row-actions' },
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => togglePlay(beat) }, 'PLAY'),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => info.replaceChildren(editForm(beat)) }, 'EDIT'),
    h('button', {
      class: 'btn btn-small btn-danger',
      type: 'button',
      onclick: async () => {
        if (!confirm(`Remove "${beat.title}" from octoVerse? Its links stop working. The file in your cloud is not touched.`)) return;
        await api(`/api/beats/${beat.id}`, { method: 'DELETE' });
        state.selected = null;
        await loadBeats();
        showActivity();
      },
    }, 'REMOVE'),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => { state.selected = null; renderBeats(); showActivity(); } }, 'CLOSE'),
  );
  const fresh = freshLink
    ? h('div', { class: 'new-link' }, h('input', { class: 'link-field', readonly: true, value: freshLink, onfocus: (e) => e.target.select() }), h('button', { class: 'btn btn-small', type: 'button', onclick: () => copy(freshLink) }, 'COPY'))
    : null;
  const sendList = h('ul', { class: 'sends' }, sends.map((s) => sendItem(s, beat.id)));
  side.replaceChildren(...[
    info,
    actions,
    h('h3', {}, 'SEND'),
    sendForm(beat),
    fresh,
    h('h3', {}, `LINKS (${sends.length})`),
    sends.length ? sendList : h('p', { class: 'sub' }, 'Not sent to anyone yet.'),
    memberPlays.length ? h('h3', {}, 'GVNG PLAYS') : null,
    memberPlays.length
      ? h('ul', { class: 'feed' }, memberPlays.map((m) =>
          h('li', {}, h('span', { class: 'dot play' }), h('span', { class: 'what' }, h('b', {}, m.member.split('@')[0]), ` · ${m.plays}×`), h('time', {}, ago(m.lastAt)))))
      : null,
  ].filter(Boolean));
  paintBars(side);
}

const VERB = { open: 'opened', play: 'played', ended: 'finished', download: 'downloaded' };

async function showActivity() {
  const side = $('#side');
  let events = [];
  try {
    ({ events } = await api('/api/activity'));
  } catch (err) {
    side.replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  }
  if (state.selected) return;
  side.replaceChildren(
    h('h2', {}, 'ACTIVITY'),
    h('p', { class: 'hint' }, 'Who opened, played and downloaded the beats you sent.'),
    events.length
      ? h('ul', { class: 'feed' }, events.map((e) =>
          h('li', {},
            h('span', { class: `dot ${e.kind}` }),
            h('span', { class: 'what' },
              h('b', {}, e.viaLink ? e.who : `${(e.who || '').split('@')[0]} (GVNG)`),
              ` ${VERB[e.kind] || e.kind} `,
              h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); selectBeat(e.beatId); } }, e.title)),
            h('time', { datetime: e.at }, ago(e.at)))))
      : h('p', { class: 'sub' }, 'Nothing yet. Send a beat and its plays show up here.'),
  );
}

// ---------- player ----------

const audio = $('#audio');
const player = $('#player');

function togglePlay(beat) {
  if (state.playing && state.playing.id === beat.id) {
    audio.paused ? audio.play() : audio.pause();
    return;
  }
  state.playing = beat;
  audio.src = `/api/beats/${beat.id}/stream`;
  $('#pl-title').textContent = beat.title;
  $('#pl-sub').textContent = [beat.producer, beat.bpm ? `${beat.bpm} BPM` : null, beat.key].filter(Boolean).join(' · ') || beat.sourceKind;
  $('#pl-toggle').disabled = false;
  $('#pl-seek').disabled = false;
  audio.play().catch((err) => toast(`Cannot play: ${err.message}`));
}

audio.addEventListener('play', () => {
  player.classList.add('playing');
  renderBeats();
  const id = state.playing && state.playing.id;
  if (id && !state.loggedPlay.has(id)) {
    state.loggedPlay.add(id);
    api(`/api/beats/${id}/events`, { method: 'POST', body: { kind: 'play' } }).catch(() => {});
  }
});
audio.addEventListener('pause', () => { player.classList.remove('playing'); renderBeats(); });
audio.addEventListener('ended', () => { player.classList.remove('playing'); renderBeats(); });
audio.addEventListener('error', () => {
  player.classList.remove('playing');
  toast('Could not load the audio. Is the cloud link still shared?');
});
audio.addEventListener('timeupdate', () => {
  $('#pl-time').textContent = clock(audio.currentTime);
  if (audio.duration) $('#pl-seek').value = String(Math.round((audio.currentTime / audio.duration) * 1000));
});
audio.addEventListener('loadedmetadata', () => { $('#pl-dur').textContent = clock(audio.duration); });
$('#pl-toggle').addEventListener('click', () => { if (state.playing) togglePlay(state.playing); });
$('#pl-seek').addEventListener('input', (e) => {
  if (audio.duration) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
});

// ---------- add beat ----------

const dialog = $('#add-dialog');
const addForm = $('#add-form');
const linkStatus = $('#link-status');
let lastChecked = '';

async function checkLink() {
  const link = addForm.link.value.trim();
  if (!link || link === lastChecked) return;
  lastChecked = link;
  linkStatus.className = 'link-status';
  linkStatus.textContent = 'Checking link…';
  try {
    const r = await api('/api/links/check', { method: 'POST', body: { link } });
    if (addForm.link.value.trim() !== link) return;
    linkStatus.className = 'link-status ok';
    linkStatus.textContent = `✓ ${r.kind} · ${r.filename || 'audio'} ${bytes(r.size)}`.trim();
    if (!addForm.title.value && r.filename) addForm.title.value = r.filename.replace(/\.[^.]+$/, '');
  } catch (err) {
    linkStatus.className = 'link-status bad';
    linkStatus.textContent = err.message;
  }
}

$('#add-beat').addEventListener('click', () => {
  addForm.reset();
  lastChecked = '';
  linkStatus.textContent = '';
  $('#add-error').textContent = '';
  dialog.showModal();
  addForm.link.focus();
});
dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
addForm.link.addEventListener('change', checkLink);
addForm.link.addEventListener('paste', () => setTimeout(checkLink, 0));
addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const save = $('#add-save');
  save.disabled = true;
  $('#add-error').textContent = '';
  try {
    const { beat } = await api('/api/beats', { method: 'POST', body: Object.fromEntries(new FormData(addForm)) });
    dialog.close();
    await loadBeats();
    selectBeat(beat.id);
  } catch (err) {
    $('#add-error').textContent = err.message;
  } finally {
    save.disabled = false;
  }
});

// ---------- boot ----------

$('#search').addEventListener('input', (e) => { state.query = e.target.value; renderBeats(); });

(async function boot() {
  try {
    const me = await api('/api/me');
    state.me = me;
    $('#me').textContent = me.role === 'admin' ? `${me.email} · admin` : me.email;
    document.body.classList.toggle('is-admin', me.role === 'admin');
    $('#manage-tags').hidden = me.role !== 'admin';
    $('#tags-hint').textContent = me.role === 'admin'
      ? 'New tag names are created automatically.'
      : 'Use existing tags. Ask an admin to create new ones.';
  } catch {
    /* api() reloads on 401 */
  }
  await loadBeats();
  showActivity();
  setInterval(() => { if (!state.selected) showActivity(); loadBeats(); }, 60000);
})();
