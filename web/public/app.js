'use strict';

// ---------- helpers ----------

const $ = (sel, root = document) => root.querySelector(sel);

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

const short = (email) => String(email || '').split('@')[0];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- state ----------

const VIEWS = {
  beats: {
    add: '+ ADD BEAT',
    search: 'Search title, producer, tag, key',
    head: ['TITLE', 'PRODUCER', 'BPM', 'KEY', 'LINKS', 'LAST HEARD'],
    empty: 'No beats yet. Paste a Dropbox or pCloud link with + ADD BEAT. The file stays in your cloud.',
  },
  music: {
    add: '+ ADD SONG',
    search: 'Search title, artist, project, tag',
    head: ['TITLE', 'ARTIST', 'VERS.', 'STATUS', 'LINKS', 'LAST HEARD'],
    empty: 'No songs yet. Add one with + ADD SONG, then drop each new mix or master in as a version.',
  },
  people: {
    add: '+ ADD PERSON',
    search: 'Search name, role, label, email',
    head: ['NAME', 'ROLE', 'LABEL / CONTACT', 'SENT', 'LAST SENT'],
    empty: 'Nobody here yet. Add people with + ADD PERSON, or an admin can IMPORT the octoVerse People / ProducerVerse export.',
  },
};

const state = {
  view: 'beats',
  beats: [],
  songs: [],
  people: [],
  groups: [],
  tagList: [],
  query: '',
  tags: new Set(),
  groupFilter: new Set(),
  selected: null, // { type: 'beat' | 'song' | 'person', id }
  picked: new Set(),
  playing: null, // { key, title, sub, stream, events }
  loggedPlay: new Set(),
  me: null,
};

const isAdmin = () => state.me && state.me.role === 'admin';
const audio = $('#audio');
const player = $('#player');

// ---------- data ----------

async function loadTags() {
  state.tagList = (await api('/api/tags')).tags;
  $('#tag-options').replaceChildren(...state.tagList.map((t) => h('option', { value: t.name })));
}
async function loadBeats() {
  state.beats = (await api('/api/beats')).beats;
}
async function loadSongs() {
  state.songs = (await api('/api/songs')).songs;
}
async function loadPeople() {
  const data = await api('/api/people');
  state.people = data.people;
  state.groups = data.groups;
  $('#people-options').replaceChildren(...state.people.map((p) => h('option', { value: p.name })));
}

async function refresh() {
  const jobs = [loadTags(), loadPeople()];
  if (state.view === 'beats' || !state.beats.length) jobs.push(loadBeats());
  if (state.view === 'music') jobs.push(loadSongs());
  await Promise.all(jobs);
  const items = itemsOfView();
  for (const id of [...state.picked]) if (!items.some((x) => x.id === id)) state.picked.delete(id);
  renderFilters();
  renderList();
  renderBulk();
}

function itemsOfView() {
  return state.view === 'beats' ? state.beats : state.view === 'music' ? state.songs : state.people;
}

// ---------- view switching ----------

function setView(view) {
  if (!VIEWS[view]) view = 'beats';
  const changed = state.view !== view;
  state.view = view;
  document.body.className = `view-${view}${isAdmin() ? ' is-admin' : ''}`;
  for (const a of document.querySelectorAll('.views a')) a.setAttribute('aria-current', a.dataset.view === view ? 'page' : 'false');
  const v = VIEWS[view];
  $('#add-item').textContent = v.add;
  $('#search').placeholder = v.search;
  $('#import-people').hidden = !(isAdmin() && view === 'people');
  $('#lib-head').replaceChildren(...v.head.map((x) => h('span', {}, x)));
  $('#empty').textContent = v.empty;
  if (changed) {
    state.tags.clear();
    state.groupFilter.clear();
    state.picked.clear();
    state.query = '';
    $('#search').value = '';
  }
  renderFilters();
  renderList();
  renderBulk();
  refresh().catch((err) => toast(err.message));
}

window.addEventListener('hashchange', () => setView(location.hash.slice(1)));

// ---------- list ----------

function haystack(item) {
  if (state.view === 'beats') return [item.title, item.producer, item.key, item.bpm, ...(item.tags || [])];
  if (state.view === 'music') return [item.title, item.artist, item.project, item.status, item.beatTitle, ...(item.tags || [])];
  return [item.name, ...(item.roles || []), item.parentName, item.producerGroup, ...(item.emails || []), item.notes];
}

function matches(item) {
  const q = state.query.trim().toLowerCase();
  if (q) {
    const hay = haystack(item).filter((x) => x !== null && x !== undefined).join(' ').toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (state.view === 'people') return !state.groupFilter.size || state.groupFilter.has(item.group);
  for (const t of state.tags) if (!(item.tags || []).includes(t)) return false;
  return true;
}

function chip(label, pressed, onclick) {
  return h('button', { class: 'tag', type: 'button', 'aria-pressed': pressed ? 'true' : 'false', onclick }, label);
}

function renderFilters() {
  const nav = $('#tags');
  if (state.view === 'people') {
    const present = new Set(state.people.map((p) => p.group));
    nav.replaceChildren(
      ...state.groups.filter((g) => present.has(g.key)).map((g) =>
        chip(g.label, state.groupFilter.has(g.key), () => {
          state.groupFilter.has(g.key) ? state.groupFilter.delete(g.key) : state.groupFilter.add(g.key);
          renderFilters();
          renderList();
        })),
    );
    return;
  }
  const key = state.view === 'beats' ? 'beats' : 'songs';
  const used = state.tagList.filter((t) => t[key] > 0 || state.tags.has(t.name));
  nav.replaceChildren(
    ...used.map(({ name }) =>
      chip(name, state.tags.has(name), () => {
        state.tags.has(name) ? state.tags.delete(name) : state.tags.add(name);
        renderFilters();
        renderList();
      })),
  );
}

const isPlayingKey = (key) => state.playing && state.playing.key === key && !audio.paused;

function pickBox(item, label) {
  return h('input', {
    type: 'checkbox',
    class: 'pick',
    'aria-label': `Select ${label}`,
    checked: state.picked.has(item.id),
    onclick: (e) => e.stopPropagation(),
    onchange: (e) => {
      e.target.checked ? state.picked.add(item.id) : state.picked.delete(item.id);
      renderBulk();
    },
  });
}

function playButton(label, key, onplay) {
  const on = isPlayingKey(key);
  return h('button', {
    class: 'play',
    type: 'button',
    'aria-label': on ? `Pause ${label}` : `Play ${label}`,
    dataset: { key },
    onclick: (e) => { e.stopPropagation(); onplay(); },
  }, svg(on ? PAUSE_ICON : PLAY_ICON));
}

const likeMark = (item) => (item.likes ? ` · ♥ ${item.likes}` : '');

function beatRowEl(b) {
  return h('li', { class: 'beat', 'aria-current': isSelected('beat', b.id) ? 'true' : 'false', onclick: () => select('beat', b.id) },
    pickBox(b, b.title),
    playButton(b.title, `beat:${b.id}`, () => playBeat(b)),
    h('div', { class: 'title' }, b.title, h('small', {}, ((b.tags || []).join(' · ') || b.sourceKind) + likeMark(b))),
    h('div', { class: 'cell hide-sm' }, b.producer || '—'),
    h('div', { class: 'num hide-sm' }, b.bpm ?? '—'),
    h('div', { class: 'num hide-sm' }, b.key || '—'),
    h('div', { class: 'num' }, b.sends ? String(b.sends) : '—'),
    h('div', { class: 'num hide-sm' }, b.lastActivity ? ago(b.lastActivity) : '—'),
  );
}

function songRowEl(s) {
  const v = s.latestVersion;
  const sub = [v ? `${v.label} · ${v.kind}` : 'no version yet', ...(s.tags || [])].join(' · ') + likeMark(s) + (s.comments ? ` · ✎ ${s.comments}` : '');
  return h('li', { class: 'beat', 'aria-current': isSelected('song', s.id) ? 'true' : 'false', onclick: () => select('song', s.id) },
    pickBox(s, s.title),
    v ? playButton(s.title, `version:${v.id}`, () => playVersion(s, v)) : h('span', { class: 'play muted' }, '·'),
    h('div', { class: 'title' }, s.title, h('small', {}, sub)),
    h('div', { class: 'cell hide-sm' }, s.artist || '—'),
    h('div', { class: 'num hide-sm' }, String(s.versions)),
    h('div', { class: 'num hide-sm' }, h('span', { class: `st st-${s.status}` }, s.status)),
    h('div', { class: 'num' }, s.sends ? String(s.sends) : '—'),
    h('div', { class: 'num hide-sm' }, s.lastActivity ? ago(s.lastActivity) : '—'),
  );
}

function personRowEl(p) {
  const contact = p.parentName || (p.emails || [])[0] || (p.phones || [])[0] || '—';
  return h('li', { class: 'beat person', 'aria-current': isSelected('person', p.id) ? 'true' : 'false', onclick: () => select('person', p.id) },
    h('div', { class: 'title' }, p.name, h('small', {}, p.kind === 'organization' ? 'company' : (p.producerGroup || ''))),
    h('div', { class: 'cell' }, (p.roles || []).join(', ') || '—'),
    h('div', { class: 'cell hide-sm' }, contact),
    h('div', { class: 'num' }, p.sends ? String(p.sends) : '—'),
    h('div', { class: 'num hide-sm' }, p.lastSentAt ? ago(p.lastSentAt) : '—'),
  );
}

function renderList() {
  const items = itemsOfView();
  const shown = items.filter(matches);
  $('#empty').hidden = items.length > 0;
  let rows;
  if (state.view === 'beats') rows = shown.map(beatRowEl);
  else if (state.view === 'music') rows = shown.map(songRowEl);
  else {
    rows = [];
    for (const g of state.groups) {
      const members = shown.filter((p) => p.group === g.key);
      if (!members.length) continue;
      rows.push(h('li', { class: 'group-head' }, `${g.label} · ${members.length}`));
      rows.push(...members.map(personRowEl));
    }
  }
  $('#list').replaceChildren(...rows);
}

// ---------- bulk tagging (admins, beats + songs) ----------

function renderBulk() {
  const n = state.picked.size;
  $('#bulk').hidden = !isAdmin() || n === 0 || state.view === 'people';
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
    const ids = [...state.picked];
    const payload = state.view === 'music' ? { songIds: ids } : { beatIds: ids };
    const { changed } = await api(`/api/tags/${tag.id}/items`, { method: 'POST', body: { ...payload, action } });
    toast(`${action === 'add' ? 'Tagged' : 'Untagged'} ${changed} "${tag.name}"`);
    await refresh();
    if (state.selected) select(state.selected.type, state.selected.id);
  } catch (err) {
    toast(err.message);
  }
}

$('#bulk-add').addEventListener('click', () => bulk('add'));
$('#bulk-remove').addEventListener('click', () => bulk('remove'));
$('#bulk-clear').addEventListener('click', () => { state.picked.clear(); renderList(); renderBulk(); });
$('#bulk-all').addEventListener('click', () => {
  for (const x of itemsOfView().filter(matches)) state.picked.add(x.id);
  renderList();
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
          await refresh();
          renderTagAdmin();
        } catch (err) {
          $('#tags-error').textContent = err.message;
          input.value = t.name;
        }
      };
      input.addEventListener('change', rename);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      const usage = [t.beats ? plural(t.beats, 'beat') : null, t.songs ? plural(t.songs, 'song') : null].filter(Boolean).join(' · ') || 'unused';
      return h('li', {},
        input,
        h('span', { class: 'n' }, usage),
        h('button', {
          class: 'btn btn-small btn-danger',
          type: 'button',
          onclick: async () => {
            if (!confirm(`Delete tag "${t.name}"? It is removed from ${usage}.`)) return;
            try {
              await api(`/api/tags/${t.id}`, { method: 'DELETE' });
              await refresh();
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
$('#new-tag-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  $('#tags-error').textContent = '';
  try {
    await api('/api/tags', { method: 'POST', body: { name: form.name.value } });
    form.reset();
    await refresh();
    renderTagAdmin();
  } catch (err) {
    $('#tags-error').textContent = err.message;
  }
});

// ---------- shared side-panel pieces ----------

const isSelected = (type, id) => Boolean(state.selected && state.selected.type === type && state.selected.id === id);

function select(type, id, opts = {}) {
  state.selected = { type, id };
  renderList();
  if (window.innerWidth < 900) $('#side').scrollIntoView({ behavior: 'smooth' });
  if (type === 'beat') return showBeat(id, opts);
  if (type === 'song') return showSong(id, opts);
  return showPerson(id);
}

function closeSide() {
  state.selected = null;
  renderList();
  showActivity();
}

// Jump to another section and open an item there.
function goTo(type, id) {
  const view = type === 'beat' ? 'beats' : type === 'song' ? 'music' : 'people';
  if (state.view !== view) {
    history.replaceState(null, '', `#${view}`);
    setView(view);
  }
  select(type, id);
}

function sendStatus(s) {
  if (s.revokedAt) return { cls: 'none', label: 'REVOKED' };
  if (!s.opens && !s.plays) return { cls: 'none', label: 'NOT OPENED' };
  if (s.completions) return { cls: 'heard', label: 'LISTENED IN FULL' };
  if (s.plays) return { cls: 'heard', label: `LISTENED ${Math.round((s.maxProgress || 0) * 100)}%` };
  return { cls: 'opened', label: 'OPENED, NOT PLAYED' };
}

function sendItem(s, onChange, { showItem = false } = {}) {
  const st = sendStatus(s);
  const pct = Math.round((s.maxProgress || 0) * 100);
  const details = [
    s.opens ? plural(s.opens, 'open') : null,
    s.plays ? plural(s.plays, 'play') : null,
    s.downloads ? `downloaded ${s.downloads}×` : null,
    s.lastActivity ? `last ${ago(s.lastActivity)}` : null,
  ].filter(Boolean).join(' · ');
  const who = showItem
    ? h('a', {
        href: '#',
        class: 'send-who',
        onclick: (e) => { e.preventDefault(); s.beatId ? goTo('beat', s.beatId) : goTo('song', s.songId); },
      }, s.itemTitle + (s.versionLabel ? ` (${s.versionLabel})` : ''))
    : h('span', { class: 'send-who' }, s.recipient);
  return h('li', { class: `send${s.revokedAt ? ' revoked' : ''}` },
    h('div', { class: 'send-top' }, who, h('span', { class: 'send-when' }, `sent ${ago(s.createdAt)} by ${short(s.sentBy)}`)),
    h('span', { class: `status ${st.cls}` }, st.label),
    h('div', { class: 'bar' }, h('i', { dataset: { pct: String(pct) } })),
    s.note ? h('div', { class: 'sub' }, s.note) : null,
    h('div', { class: 'send-bottom' },
      h('span', { class: 'sub' }, details || (s.allowDownload ? 'download allowed' : 'stream only')),
      s.revokedAt ? null : h('span', {},
        h('button', { class: 'btn btn-small', type: 'button', onclick: () => copy(s.link) }, 'COPY'),
        h('button', {
          class: 'btn btn-small btn-danger',
          type: 'button',
          onclick: async () => {
            if (!confirm(`Revoke the link for ${s.recipient}? It will stop working.`)) return;
            await api(`/api/sends/${s.id}`, { method: 'DELETE' });
            onChange();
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
    t = h('div', { id: 'toast', class: 'new-link toast', role: 'status' });
    document.body.append(t);
  }
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

function freshLinkBox(link) {
  return h('div', { class: 'new-link' },
    h('input', { class: 'link-field', readonly: true, value: link, onfocus: (e) => e.target.select() }),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => copy(link) }, 'COPY'));
}

// Recipient field doubles as a picker over PEOPLE: an exact name match
// links the send to that person, anything else is a free-text recipient.
function sendForm(url, onSent) {
  const result = h('div');
  const form = h('form', { class: 'send-form' },
    h('input', { type: 'text', name: 'recipient', list: 'people-options', placeholder: 'Send to (pick from PEOPLE or type a name)', required: true, maxlength: '120', autocomplete: 'off' }),
    h('textarea', { name: 'note', rows: '2', placeholder: 'Note (optional)', maxlength: '1000' }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'allowDownload' }), 'Allow download'),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'CREATE LINK'),
    result,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const recipient = String(fd.get('recipient') || '').trim();
    const person = state.people.find((p) => p.name.toLowerCase() === recipient.toLowerCase());
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { send } = await api(url, {
        method: 'POST',
        body: { recipient, personId: person ? person.id : undefined, note: fd.get('note'), allowDownload: fd.get('allowDownload') === 'on' },
      });
      await onSent(send.link);
      copy(send.link);
      refresh();
    } catch (err) {
      result.replaceChildren(h('p', { class: 'error' }, err.message));
      btn.disabled = false;
    }
  });
  return form;
}

function tagEditor(item, type, reopen) {
  const save = async (tags) => {
    try {
      await api(`/api/${type === 'beat' ? 'beats' : 'songs'}/${item.id}/tags`, { method: 'PUT', body: { tags } });
      await refresh();
      reopen();
    } catch (err) {
      toast(err.message);
    }
  };
  const tags = item.tags || [];
  const add = (v) => { if (v && !tags.includes(v)) save([...tags, v]); };
  const input = h('input', {
    list: 'tag-options',
    placeholder: isAdmin() ? '+ tag (new ok)' : '+ tag',
    'aria-label': 'Add tag',
    maxlength: '40',
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      add(e.target.value.trim().toLowerCase());
    },
    onchange: (e) => {
      const v = e.target.value.trim().toLowerCase();
      if (state.tagList.some((t) => t.name === v)) add(v);
    },
  });
  return h('div', { class: 'tag-edit' },
    tags.map((t) =>
      h('span', { class: 'chip' }, t,
        h('button', { class: 'x', type: 'button', 'aria-label': `Remove tag ${t}`, onclick: () => save(tags.filter((x) => x !== t)) }, '×'))),
    input,
  );
}

function likeButton(item, type, reopen) {
  const others = (item.likedBy || []).filter((m) => m !== (state.me && state.me.email)).map(short);
  return h('button', {
    class: `btn btn-small like${item.liked ? ' on' : ''}`,
    type: 'button',
    title: (item.likedBy || []).map(short).join(', ') || 'No likes yet',
    'aria-pressed': item.liked ? 'true' : 'false',
    onclick: async () => {
      await api(`/api/${type === 'beat' ? 'beats' : 'songs'}/${item.id}/like`, { method: item.liked ? 'DELETE' : 'POST' });
      await refresh();
      reopen();
    },
  }, `♥ ${item.likes || 0}${others.length ? ` · ${others.slice(0, 3).join(', ')}${others.length > 3 ? '…' : ''}` : ''}`);
}

function gvngPlays(memberPlays) {
  if (!memberPlays.length) return [];
  return [
    h('h3', {}, 'GVNG PLAYS'),
    h('ul', { class: 'feed' }, memberPlays.map((m) =>
      h('li', {}, h('span', { class: 'dot play' }), h('span', { class: 'what' }, h('b', {}, short(m.member)), ` · ${m.plays}×`), h('time', {}, ago(m.lastAt))))),
  ];
}

function removeButton(label, confirmText, url, after) {
  return h('button', {
    class: 'btn btn-small btn-danger',
    type: 'button',
    onclick: async () => {
      if (!confirm(confirmText)) return;
      try {
        await api(url, { method: 'DELETE' });
        await after();
      } catch (err) {
        toast(err.message);
      }
    },
  }, label);
}

// ---------- beat panel ----------

function beatEditForm(beat) {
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
      h('button', { class: 'btn', type: 'button', onclick: () => showBeat(beat.id) }, 'CANCEL'),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'SAVE')),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`/api/beats/${beat.id}`, { method: 'PATCH', body: Object.fromEntries(new FormData(f)) });
      await refresh();
      showBeat(beat.id);
    } catch (err) {
      $('.error', f).textContent = err.message;
    }
  });
  return f;
}

async function showBeat(id, { freshLink } = {}) {
  const side = $('#side');
  let data;
  try {
    data = await api(`/api/beats/${id}`);
  } catch (err) {
    side.replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  }
  if (!isSelected('beat', id)) return;
  const { beat, sends, memberPlays, songs } = data;
  const reopen = () => showBeat(id);
  const info = h('div', {},
    h('h2', {}, beat.title),
    h('div', { class: 'meta' },
      beat.producer ? h('span', {}, `prod. ${beat.producer}`) : null,
      beat.bpm ? h('span', {}, `${beat.bpm} BPM`) : null,
      beat.key ? h('span', {}, beat.key) : null,
      h('span', {}, `${beat.sourceKind}${beat.filename ? ` · ${beat.filename}` : ''}`),
      h('span', {}, `added by ${short(beat.addedBy)} ${ago(beat.createdAt)}`)),
    tagEditor(beat, 'beat', reopen),
    beat.notes ? h('p', { class: 'notes' }, beat.notes) : null,
  );
  const actions = h('div', { class: 'row-actions' },
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => playBeat(beat) }, 'PLAY'),
    likeButton(beat, 'beat', reopen),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => info.replaceChildren(beatEditForm(beat)) }, 'EDIT'),
    removeButton('REMOVE', `Remove "${beat.title}" from octoVerse? Its links stop working. The file in your cloud is not touched.`, `/api/beats/${beat.id}`, async () => {
      await refresh();
      closeSide();
    }),
    h('button', { class: 'btn btn-small', type: 'button', onclick: closeSide }, 'CLOSE'),
  );
  $('#side').replaceChildren(...[
    info,
    actions,
    songs.length ? h('h3', {}, 'SONGS ON THIS BEAT') : null,
    songs.length ? h('ul', { class: 'feed' }, songs.map((s) => h('li', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); goTo('song', s.id); } }, s.title), s.artist ? ` · ${s.artist}` : ''))) : null,
    h('h3', {}, 'SEND'),
    sendForm(`/api/beats/${beat.id}/sends`, (link) => showBeat(id, { freshLink: link })),
    freshLink ? freshLinkBox(freshLink) : null,
    h('h3', {}, `LINKS (${sends.length})`),
    sends.length ? h('ul', { class: 'sends' }, sends.map((s) => sendItem(s, reopen))) : h('p', { class: 'sub' }, 'Not sent to anyone yet.'),
    ...gvngPlays(memberPlays),
  ].filter(Boolean));
  paintBars($('#side'));
}

// ---------- song panel ----------

function versionCard(song, v, { open, freshLink }, reopen) {
  const key = `version:${v.id}`;
  const sendBox = h('div', { class: 'version-send', hidden: !open });
  if (open) sendBox.append(sendForm(`/api/versions/${v.id}/sends`, (link) => showSong(song.id, { openVersion: v.id, freshLink: link })));
  if (freshLink) sendBox.append(freshLinkBox(freshLink));
  return h('li', { class: 'version' },
    h('div', { class: 'version-top' },
      playButton(`${song.title} ${v.label}`, key, () => playVersion(song, v)),
      h('div', { class: 'version-name' }, h('b', {}, v.label), h('span', { class: 'chip' }, v.kind)),
      h('span', { class: 'send-when' }, `${short(v.addedBy)} · ${ago(v.createdAt)}`)),
    v.notes ? h('div', { class: 'sub' }, v.notes) : null,
    h('div', { class: 'version-actions' },
      h('button', {
        class: 'btn btn-small',
        type: 'button',
        onclick: () => showSong(song.id, { openVersion: open ? null : v.id }),
      }, open ? 'HIDE SEND' : `SEND${v.sends.length ? ` · ${v.sends.length}` : ''}`),
      removeButton('REMOVE', `Remove version "${v.label}"? Its links stop working. The file in your cloud is not touched.`, `/api/versions/${v.id}`, async () => {
        await refresh();
        reopen();
      })),
    sendBox,
    open && v.sends.length ? h('ul', { class: 'sends' }, v.sends.map((s) => sendItem(s, reopen))) : null,
    open ? gvngPlays(v.memberPlays) : null,
  );
}

function addVersionForm(song, kinds) {
  const status = h('div', { class: 'link-status', role: 'status' });
  const f = h('form', { class: 'send-form', hidden: true },
    h('input', { type: 'text', name: 'link', placeholder: 'Dropbox or pCloud link of the new mix / master', required: true }),
    status,
    h('div', { class: 'grid2' },
      h('input', { type: 'text', name: 'label', placeholder: `v${song.versions + 1}`, maxlength: '80' }),
      h('select', { name: 'kind' }, kinds.map((k) => h('option', { value: k, selected: k === 'mix' }, k)))),
    h('textarea', { name: 'notes', rows: '2', placeholder: 'What changed (optional)', maxlength: '2000' }),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'ADD VERSION'),
  );
  linkChecker(f, status);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    try {
      await api(`/api/songs/${song.id}/versions`, { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      await refresh();
      showSong(song.id);
    } catch (err) {
      status.className = 'link-status bad';
      status.textContent = err.message;
      btn.disabled = false;
    }
  });
  return f;
}

function commentsBlock(song, versions, comments, reopen) {
  const byVersion = new Map(versions.map((v) => [v.id, v]));
  const list = h('ul', { class: 'comments' }, comments.map((c) =>
    h('li', {},
      h('div', { class: 'comment-top' },
        h('b', {}, short(c.member)),
        c.versionId && byVersion.get(c.versionId) ? h('span', { class: 'chip' }, byVersion.get(c.versionId).label) : null,
        c.atSeconds !== null && c.atSeconds !== undefined ? h('span', { class: 'chip' }, `@ ${clock(c.atSeconds)}`) : null,
        h('time', {}, ago(c.createdAt)),
        c.canDelete ? removeButton('×', 'Delete this comment?', `/api/comments/${c.id}`, async () => { await refresh(); reopen(); }) : null),
      h('p', {}, c.body))));
  const playingHere = state.playing && state.playing.songId === song.id;
  const f = h('form', { class: 'send-form' },
    h('textarea', { name: 'body', rows: '2', placeholder: 'Comment for the GVNG…', maxlength: '2000', required: true }),
    h('div', { class: 'grid2' },
      h('select', { name: 'versionId', 'aria-label': 'Version' },
        h('option', { value: '' }, 'Whole song'),
        versions.map((v) => h('option', { value: v.id, selected: playingHere && state.playing.versionId === v.id }, v.label))),
      playingHere ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'atNow', checked: true }), `at ${clock(audio.currentTime)}`) : h('span')),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'COMMENT'),
    h('p', { class: 'error' }),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    try {
      await api(`/api/songs/${song.id}/comments`, {
        method: 'POST',
        body: { body: fd.get('body'), versionId: fd.get('versionId') || undefined, atSeconds: fd.get('atNow') === 'on' ? audio.currentTime : undefined },
      });
      await refresh();
      reopen();
    } catch (err) {
      $('.error', f).textContent = err.message;
    }
  });
  return [h('h3', {}, `COMMENTS (${comments.length})`), comments.length ? list : null, f];
}

async function showSong(id, { openVersion, freshLink } = {}) {
  const side = $('#side');
  let data;
  try {
    data = await api(`/api/songs/${id}`);
  } catch (err) {
    side.replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  }
  if (!isSelected('song', id)) return;
  const { song, versions, comments } = data;
  const reopen = () => showSong(id, { openVersion });
  const kinds = (state.me && state.me.versionKinds) || ['mix'];
  const addForm = addVersionForm(song, kinds);
  side.replaceChildren(...[
    h('h2', {}, song.title),
    h('div', { class: 'meta' },
      song.artist ? h('span', {}, song.artist) : null,
      song.project ? h('span', {}, song.project) : null,
      h('span', { class: `st st-${song.status}` }, song.status),
      song.beatId ? h('span', {}, 'beat: ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); goTo('beat', song.beatId); } }, song.beatTitle)) : null,
      h('span', {}, `by ${short(song.createdBy)} ${ago(song.createdAt)}`)),
    tagEditor(song, 'song', reopen),
    song.notes ? h('p', { class: 'notes' }, song.notes) : null,
    h('div', { class: 'row-actions' },
      likeButton(song, 'song', reopen),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => openSongDialog(song) }, 'EDIT'),
      removeButton('REMOVE', `Remove "${song.title}" and all its versions from octoVerse? Their links stop working. Files in your cloud are not touched.`, `/api/songs/${song.id}`, async () => {
        await refresh();
        closeSide();
      }),
      h('button', { class: 'btn btn-small', type: 'button', onclick: closeSide }, 'CLOSE')),
    h('div', { class: 'h3-row' },
      h('h3', {}, `VERSIONS (${versions.length})`),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => { addForm.hidden = !addForm.hidden; if (!addForm.hidden) $('input', addForm).focus(); } }, '+ VERSION')),
    addForm,
    versions.length
      ? h('ul', { class: 'versions' }, versions.map((v) => versionCard(song, v, { open: openVersion === v.id, freshLink: openVersion === v.id ? freshLink : null }, reopen)))
      : h('p', { class: 'sub' }, 'No versions yet. Add the first mix with + VERSION.'),
    ...commentsBlock(song, versions, comments, reopen),
  ].filter(Boolean));
  if (!versions.length) addForm.hidden = false;
  paintBars(side);
}

// ---------- person panel ----------

function extraList(extra) {
  const rows = [];
  const walk = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj || {})) {
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${prefix}${k}.`);
      else rows.push([`${prefix}${k}`, Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)).join(', ') : String(v)]);
    }
  };
  walk(extra, '');
  return rows;
}

async function showPerson(id) {
  const side = $('#side');
  let data;
  try {
    data = await api(`/api/people/${id}`);
  } catch (err) {
    side.replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  }
  if (!isSelected('person', id)) return;
  const { person: p, sends } = data;
  const reopen = () => showPerson(id);
  const group = state.groups.find((g) => g.key === p.group);
  const extra = p.extra ? extraList(p.extra) : [];
  side.replaceChildren(...[
    h('h2', {}, p.name),
    h('div', { class: 'meta' },
      h('span', {}, group ? group.label : p.group),
      (p.roles || []).length ? h('span', {}, p.roles.join(', ')) : null,
      p.kind === 'organization' ? h('span', {}, 'company') : null,
      p.parentId ? h('span', {}, 'with ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); select('person', p.parentId); } }, p.parentName)) : null),
    (p.emails || []).length || (p.phones || []).length
      ? h('ul', { class: 'contacts' },
          (p.emails || []).map((e) => h('li', {}, h('a', { href: `mailto:${e}` }, e))),
          (p.phones || []).map((t) => h('li', {}, h('a', { href: `tel:${t.replace(/[^+\d]/g, '')}` }, t))))
      : null,
    p.notes ? h('p', { class: 'notes' }, p.notes) : null,
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => openPersonDialog(p) }, 'EDIT'),
      isAdmin() ? removeButton('REMOVE', `Remove ${p.name} from PEOPLE? Links already sent keep working.`, `/api/people/${p.id}`, async () => { await refresh(); closeSide(); }) : null,
      h('button', { class: 'btn btn-small', type: 'button', onclick: closeSide }, 'CLOSE')),
    extra.length ? h('h3', {}, 'PRIVATE (ADMINS ONLY)') : null,
    extra.length ? h('dl', { class: 'extra' }, extra.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) : null,
    h('h3', {}, `SENT TO ${p.name.toUpperCase()} (${sends.length})`),
    sends.length
      ? h('ul', { class: 'sends' }, sends.map((s) => sendItem(s, reopen, { showItem: true })))
      : h('p', { class: 'sub' }, 'Nothing sent yet. Pick this name in the SEND box of any beat or song version.'),
    p.updatedBy ? h('p', { class: 'sub' }, `updated by ${short(p.updatedBy)} ${ago(p.updatedAt)} · ${p.source || ''}`) : null,
  ].filter(Boolean));
  paintBars(side);
}

// ---------- activity ----------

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
    h('p', { class: 'hint' }, 'Who opened, played and downloaded what you sent.'),
    events.length
      ? h('ul', { class: 'feed' }, events.map((e) =>
          h('li', {},
            h('span', { class: `dot ${e.kind}` }),
            h('span', { class: 'what' },
              h('b', {}, e.viaLink ? e.who : `${short(e.who)} (GVNG)`),
              ` ${VERB[e.kind] || e.kind} `,
              h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); e.beatId ? goTo('beat', e.beatId) : goTo('song', e.songId); } },
                e.title + (e.versionLabel ? ` (${e.versionLabel})` : ''))),
            h('time', { datetime: e.at }, ago(e.at)))))
      : h('p', { class: 'sub' }, 'Nothing yet. Send a beat or a song and its plays show up here.'),
  );
}

// ---------- player ----------

function play(track) {
  if (state.playing && state.playing.key === track.key) {
    audio.paused ? audio.play() : audio.pause();
    return;
  }
  state.playing = track;
  audio.src = track.stream;
  $('#pl-title').textContent = track.title;
  $('#pl-sub').textContent = track.sub;
  $('#pl-toggle').disabled = false;
  $('#pl-seek').disabled = false;
  audio.play().catch((err) => toast(`Cannot play: ${err.message}`));
}

function playBeat(b) {
  play({
    key: `beat:${b.id}`,
    title: b.title,
    sub: [b.producer, b.bpm ? `${b.bpm} BPM` : null, b.key].filter(Boolean).join(' · ') || b.sourceKind,
    stream: `/api/beats/${b.id}/stream`,
    events: `/api/beats/${b.id}/events`,
  });
}

function playVersion(song, v) {
  play({
    key: `version:${v.id}`,
    title: `${song.title} — ${v.label}`,
    sub: [song.artist, v.kind].filter(Boolean).join(' · '),
    stream: `/api/versions/${v.id}/stream`,
    events: `/api/versions/${v.id}/events`,
    songId: song.id,
    versionId: v.id,
  });
}

const rerenderPlaying = () => {
  renderList();
  for (const btn of document.querySelectorAll('#side .play[data-key]')) {
    btn.replaceChildren(svg(isPlayingKey(btn.dataset.key) ? PAUSE_ICON : PLAY_ICON));
  }
};

audio.addEventListener('play', () => {
  player.classList.add('playing');
  rerenderPlaying();
  const t = state.playing;
  if (t && !state.loggedPlay.has(t.key)) {
    state.loggedPlay.add(t.key);
    api(t.events, { method: 'POST', body: { kind: 'play' } }).catch(() => {});
  }
});
audio.addEventListener('pause', () => { player.classList.remove('playing'); rerenderPlaying(); });
audio.addEventListener('ended', () => { player.classList.remove('playing'); rerenderPlaying(); });
audio.addEventListener('error', () => {
  if (!state.playing) return;
  player.classList.remove('playing');
  toast('Could not load the audio. Is the cloud link still shared?');
});
audio.addEventListener('timeupdate', () => {
  $('#pl-time').textContent = clock(audio.currentTime);
  if (audio.duration) $('#pl-seek').value = String(Math.round((audio.currentTime / audio.duration) * 1000));
});
audio.addEventListener('loadedmetadata', () => { $('#pl-dur').textContent = clock(audio.duration); });
$('#pl-toggle').addEventListener('click', () => { if (state.playing) play(state.playing); });
$('#pl-seek').addEventListener('input', (e) => {
  if (audio.duration) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
});

// ---------- dialogs ----------

for (const d of document.querySelectorAll('dialog')) {
  for (const b of d.querySelectorAll('[data-close]')) b.addEventListener('click', () => d.close());
}

// Check a cloud link as soon as it is pasted; fill the title from the file name.
function linkChecker(form, status, titleInput) {
  let last = '';
  const check = async () => {
    const link = form.link.value.trim();
    if (!link || link === last) return;
    last = link;
    status.className = 'link-status';
    status.textContent = 'Checking link…';
    try {
      const r = await api('/api/links/check', { method: 'POST', body: { link } });
      if (form.link.value.trim() !== link) return;
      status.className = 'link-status ok';
      status.textContent = `✓ ${r.kind} · ${r.filename || 'audio'} ${bytes(r.size)}`.trim();
      if (titleInput && !titleInput.value && r.filename) titleInput.value = r.filename.replace(/\.[^.]+$/, '');
    } catch (err) {
      status.className = 'link-status bad';
      status.textContent = err.message;
    }
  };
  form.link.addEventListener('change', check);
  form.link.addEventListener('paste', () => setTimeout(check, 0));
  return () => { last = ''; status.textContent = ''; status.className = 'link-status'; };
}

function submitWith(form, handler) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    const err = $('.error', form);
    btn.disabled = true;
    err.textContent = '';
    try {
      await handler(Object.fromEntries(new FormData(form)));
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  });
}

// beat
const beatDialog = $('#add-dialog');
const beatForm = $('#add-form');
const resetBeatLink = linkChecker(beatForm, $('.link-status', beatForm), beatForm.title);
submitWith(beatForm, async (body) => {
  const { beat } = await api('/api/beats', { method: 'POST', body });
  beatDialog.close();
  await refresh();
  select('beat', beat.id);
});

// song (create + edit)
const songDialog = $('#song-dialog');
const songForm = $('#song-form');
const resetSongLink = linkChecker(songForm, $('.link-status', songForm), songForm.title);
let editingSong = null;

function openSongDialog(song) {
  editingSong = song || null;
  songForm.reset();
  resetSongLink();
  $('.error', songForm).textContent = '';
  $('.dlg-title', songForm).textContent = song ? 'EDIT SONG' : 'ADD SONG';
  $('.first-version', songForm).hidden = Boolean(song);
  const kinds = (state.me && state.me.versionKinds) || [];
  const statuses = (state.me && state.me.songStatuses) || [];
  $('.kind-select', songForm).replaceChildren(...kinds.map((k) => h('option', { value: k, selected: k === 'mix' }, k)));
  $('.status-select', songForm).replaceChildren(...statuses.map((s) => h('option', { value: s, selected: s === (song ? song.status : 'demo') }, s)));
  $('.beat-select', songForm).replaceChildren(
    h('option', { value: '' }, '— none —'),
    ...state.beats.map((b) => h('option', { value: b.id, selected: song && song.beatId === b.id }, `${b.title}${b.producer ? ` · ${b.producer}` : ''}`)),
  );
  if (song) {
    for (const k of ['title', 'artist', 'project', 'notes']) songForm[k].value = song[k] || '';
    songForm.tags.value = (song.tags || []).join(', ');
  }
  songDialog.showModal();
  (song ? songForm.title : songForm.link).focus();
}

submitWith(songForm, async (body) => {
  if (editingSong) {
    const { link, label, kind, ...fields } = body;
    await api(`/api/songs/${editingSong.id}`, { method: 'PATCH', body: { ...fields, beatId: fields.beatId || null } });
    songDialog.close();
    await refresh();
    select('song', editingSong.id);
    return;
  }
  const { song } = await api('/api/songs', { method: 'POST', body: { ...body, beatId: body.beatId || undefined, link: body.link || undefined } });
  songDialog.close();
  await refresh();
  select('song', song.id);
});

// person (create + edit)
const personDialog = $('#person-dialog');
const personForm = $('#person-form');
let editingPerson = null;

function openPersonDialog(p) {
  editingPerson = p || null;
  personForm.reset();
  $('.error', personForm).textContent = '';
  $('.dlg-title', personForm).textContent = p ? 'EDIT PERSON' : 'ADD PERSON';
  $('.parent-select', personForm).replaceChildren(
    h('option', { value: '' }, '— none —'),
    ...state.people.filter((x) => x.kind === 'organization' && (!p || x.id !== p.id)).map((x) => h('option', { value: x.id, selected: p && p.parentId === x.id }, x.name)),
  );
  if (p) {
    personForm.name.value = p.name;
    personForm.kind.value = p.kind;
    personForm.roles.value = (p.roles || []).join(', ');
    personForm.producerGroup.value = /gvng/i.test(p.producerGroup || '') ? 'OctoGVNG' : p.producerGroup ? 'Community' : '';
    personForm.emails.value = (p.emails || []).join(', ');
    personForm.phones.value = (p.phones || []).join(', ');
    personForm.notes.value = p.notes || '';
  }
  personDialog.showModal();
  personForm.name.focus();
}

submitWith(personForm, async (body) => {
  const payload = { ...body, parentId: body.parentId || null };
  const { person } = editingPerson
    ? await api(`/api/people/${editingPerson.id}`, { method: 'PATCH', body: payload })
    : await api('/api/people', { method: 'POST', body: payload });
  personDialog.close();
  await refresh();
  select('person', person.id);
});

// import (admins)
const importDialog = $('#import-dialog');
const importForm = $('#import-form');
$('#import-people').addEventListener('click', () => {
  importForm.reset();
  $('.import-status', importForm).textContent = '';
  $('.error', importForm).textContent = '';
  importDialog.showModal();
});
importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('.error', importForm);
  const status = $('.import-status', importForm);
  err.textContent = '';
  const files = [...importForm.files.files];
  if (!files.length) { err.textContent = 'Pick at least one JSON file.'; return; }
  try {
    const parsed = [];
    for (const f of files) {
      try {
        parsed.push(JSON.parse(await f.text()));
      } catch {
        throw new Error(`${f.name} is not valid JSON.`);
      }
    }
    status.className = 'link-status';
    status.textContent = 'Importing…';
    const r = await api('/api/people/import', { method: 'POST', body: { files: parsed } });
    status.className = 'link-status ok';
    status.textContent = `✓ ${plural(r.imported, 'person')} imported${r.skipped ? `, ${r.skipped} skipped (no name)` : ''}`;
    await refresh();
  } catch (ex) {
    status.textContent = '';
    err.textContent = ex.message;
  }
});

$('#add-item').addEventListener('click', () => {
  if (state.view === 'music') return openSongDialog();
  if (state.view === 'people') return openPersonDialog();
  beatForm.reset();
  resetBeatLink();
  $('.error', beatForm).textContent = '';
  beatDialog.showModal();
  beatForm.link.focus();
});

// ---------- boot ----------

$('#search').addEventListener('input', (e) => { state.query = e.target.value; renderList(); });

(async function boot() {
  try {
    const me = await api('/api/me');
    state.me = me;
    $('#me').textContent = me.role === 'admin' ? `${me.email} · admin` : me.email;
    $('#manage-tags').hidden = me.role !== 'admin';
    for (const el of document.querySelectorAll('.tags-hint')) {
      el.textContent = me.role === 'admin' ? 'New tag names are created automatically.' : 'Use existing tags. Ask an admin to create new ones.';
    }
  } catch {
    /* api() reloads on 401 */
  }
  setView(location.hash.slice(1) || 'beats');
  showActivity();
  setInterval(() => {
    if (!state.selected) showActivity();
    refresh().catch(() => {});
  }, 60000);
})();
