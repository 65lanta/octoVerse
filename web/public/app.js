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
  for (const c of children.flat(Infinity)) {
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

// Cloudflare Access sessions end after a day. A page left open then gets its
// calls redirected to the login host, which the browser reports only as
// "Failed to fetch". Spot that and reload, so the sign-in page shows.
async function signInExpired() {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin', redirect: 'manual' });
    return res.type === 'opaqueredirect' || res.status === 401;
  } catch {
    return false;
  }
}

async function safeFetch(path, init) {
  try {
    return await fetch(path, init);
  } catch {
    if (await signInExpired()) {
      location.reload();
      throw new Error('Your sign-in expired. Signing you in again…');
    }
    throw new Error('No connection to octoVerse. Try again in a moment.');
  }
}

async function api(path, opts = {}) {
  const res = await safeFetch(path, {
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

// Columns per section. `sort` is the key used by the column-head sort
// buttons (same sort fields as the local app).
const fmtCats = (item, type, k) => itemCategories(item, type)[k].join(', ') || '—';
const COLUMNS = {
  beats: [
    { label: 'PRODUCER', sort: 'producer', cls: 'cell', w: 'minmax(0, 1fr)', v: (b) => producerNames(b, 'beat').join(', ') || '—' },
    { label: 'ARTIST', sort: 'targetArtist', cls: 'cell hide-md', w: 'minmax(0, .9fr)', v: (b) => b.targetArtist || '—' },
    { label: 'BPM', sort: 'bpm', cls: 'num hide-sm', w: '44px', v: (b) => b.bpm ?? '—' },
    { label: 'KEY', sort: 'key', cls: 'num hide-sm', w: '62px', v: (b) => b.key || '—' },
    { label: 'MOOD', sort: 'mood', cls: 'cell hide-md', w: 'minmax(0, .8fr)', v: (b) => fmtCats(b, 'beat', 'mood') },
    { label: 'FORMAT', sort: 'format', cls: 'num hide-md', w: '52px', v: (b) => b.format || b.sourceKind },
    { label: 'LINKS', sort: 'sends', cls: 'num', w: '44px', v: (b) => (b.sends ? String(b.sends) : '—') },
    { label: 'MODIFIED', sort: 'updated', cls: 'num hide-sm', w: '78px', v: (b) => ago(b.updatedAt) },
  ],
  music: [
    { label: 'ARTIST', sort: 'artist', cls: 'cell', w: 'minmax(0, .9fr)', v: (s) => s.artist || '—' },
    { label: 'PROJECT', sort: 'project', cls: 'cell hide-md', w: 'minmax(0, .9fr)', v: (s) => s.project || '—' },
    { label: 'PRODUCER', sort: 'producer', cls: 'cell hide-md', w: 'minmax(0, .9fr)', v: (s) => producerNames(s, 'song').join(', ') || '—' },
    { label: 'BPM', sort: 'bpm', cls: 'num hide-sm', w: '44px', v: (s) => s.bpm ?? '—' },
    { label: 'KEY', sort: 'key', cls: 'num hide-sm', w: '62px', v: (s) => s.key || '—' },
    { label: 'GENRE', sort: 'genre', cls: 'cell hide-md', w: 'minmax(0, .8fr)', v: (s) => fmtCats(s, 'song', 'genre') },
    { label: 'VERSION', sort: 'version', cls: 'num hide-sm', w: '74px', v: (s) => (s.latestVersion ? s.latestVersion.label : '—') },
    { label: 'UPDATED', sort: 'updated', cls: 'num hide-sm', w: '78px', v: (s) => ago(s.updatedAt) },
  ],
  people: [
    { label: 'ROLE', cls: 'cell', w: 'minmax(0, 1fr)', v: (p) => (p.roles || []).join(', ') || '—' },
    { label: 'LABEL / CONTACT', cls: 'cell hide-sm', w: 'minmax(0, 1.3fr)', v: (p) => p.parentName || p.primaryContact || (p.emails || [])[0] || (p.phones || [])[0] || '—' },
    { label: 'SENT', cls: 'num', w: '50px', v: (p) => (p.sends ? String(p.sends) : '—') },
    { label: 'LAST SENT', cls: 'num hide-sm', w: '90px', v: (p) => (p.lastSentAt ? ago(p.lastSentAt) : '—') },
  ],
};

const VIEWS = {
  beats: {
    add: '+ ADD BEAT',
    type: 'beat',
    search: 'Search, or “play me melodic beats”',
    empty: 'No beats yet. Paste a Dropbox or pCloud link with + ADD BEAT. The file stays in your cloud.',
  },
  music: {
    add: '+ ADD SONG',
    type: 'song',
    search: 'Search, or “show me turnt records”',
    empty: 'No songs yet. Add one with + ADD SONG, then drop each new mix or master in as a version.',
  },
  people: {
    add: '+ ADD PERSON',
    type: 'person',
    search: 'Search name, role, label, email',
    empty: 'Nobody here yet. Add people with + ADD PERSON, or an admin can IMPORT the octoVerse People / ProducerVerse export.',
  },
};

const state = {
  view: 'beats',
  beats: [],
  songs: [],
  people: [],
  groups: [],
  projects: [],
  tagList: [],
  query: '',
  tags: new Set(),
  groupFilter: new Set(),
  filter: { beats: 'all', music: 'all' },
  sort: { beats: { field: 'manual', dir: 1 }, music: { field: 'manual', dir: 1 } },
  selected: null, // { type: 'beat' | 'song' | 'person', id }
  picked: new Set(),
  playing: null, // { key, title, sub, stream, events, item, type }
  queue: [],
  loggedPlay: new Set(),
  me: null,
  layout: { beats: localStorage.getItem('ov.layout.beats') || 'grid', music: localStorage.getItem('ov.layout.music') || 'grid' },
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
async function loadProjects() {
  state.projects = (await api('/api/projects')).projects;
  $('#project-options').replaceChildren(...state.projects.map((p) => h('option', { value: p.name }, p.artist || '')));
}
async function loadPeople() {
  const data = await api('/api/people');
  state.people = data.people;
  state.groups = data.groups;
  $('#people-options').replaceChildren(...state.people.map((p) => h('option', { value: p.name })));
}

async function refresh() {
  const jobs = [loadTags(), loadPeople(), loadProjects()];
  if (state.view === 'beats' || !state.beats.length) jobs.push(loadBeats());
  if (state.view === 'music') jobs.push(loadSongs());
  await Promise.all(jobs);
  if (!VIEWS[state.view]) return;
  const items = itemsOfView();
  for (const id of [...state.picked]) if (!items.some((x) => x.id === id)) state.picked.delete(id);
  renderFilters();
  renderHead();
  renderList();
  renderBulk();
}

function itemsOfView() {
  return state.view === 'beats' ? state.beats : state.view === 'music' ? state.songs : state.people;
}

// ---------- view switching ----------

function setView(view) {
  if (!VIEWS[view] && view !== 'gvng' && view !== 'studio') view = 'beats';
  const changed = state.view !== view;
  state.view = view;
  document.body.className = `view-${view}${isAdmin() ? ' is-admin' : ''}`;
  for (const a of document.querySelectorAll('.views a')) a.setAttribute('aria-current', a.dataset.view === view ? 'page' : 'false');
  $('#import-people').hidden = !(isAdmin() && view === 'people');
  $('#people-backups').hidden = !(isAdmin() && view === 'people');
  $('#import-beats').hidden = view !== 'beats';
  if (view === 'gvng') {
    $('#bulk').hidden = true;
    gvngShow();
    return;
  }
  if (view === 'studio') {
    $('#bulk').hidden = true;
    studioShow();
    return;
  }
  const v = VIEWS[view];
  $('#add-item').textContent = v.add;
  $('#search').placeholder = v.search;
  $('#import-people').hidden = !(isAdmin() && view === 'people');
  $('#people-backups').hidden = !(isAdmin() && view === 'people');
  $('#empty').textContent = v.empty;
  if (changed) {
    state.tags.clear();
    state.groupFilter.clear();
    state.picked.clear();
    state.query = '';
    $('#search').value = '';
  }
  renderFilters();
  renderHead();
  renderList();
  renderBulk();
  refresh().catch((err) => toast(err.message));
}

window.addEventListener('hashchange', () => setView(location.hash.slice(1)));

// ---------- list ----------

const typeOfView = () => VIEWS[state.view].type;

function peopleMatch(p) {
  const q = cleanSearch(state.query);
  if (q) {
    const hay = cleanSearch([p.name, ...(p.roles || []), p.parentName, p.producerGroup, ...(p.emails || []), p.notes].filter(Boolean).join(' '));
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return !state.groupFilter.size || state.groupFilter.has(p.group);
}

function sortValue(item, type, field) {
  const c = itemCategories(item, type);
  switch (field) {
    case 'producer': return producerNames(item, type).join(', ').toLowerCase();
    case 'mood': return c.mood.join(', ').toLowerCase();
    case 'genre': return c.genre.join(', ').toLowerCase();
    case 'updated': return item.updatedAt || '';
    case 'version': return item.latestVersion ? item.latestVersion.createdAt : '';
    case 'bpm': case 'sends': return Number(item[field]) || 0;
    default: return String(item[field] ?? '').toLowerCase();
  }
}

// What the list shows right now, in order: discovery intent, shortcut filter,
// tags, ranked search, then the chosen sort (or the shared manual order).
function visibleItems() {
  if (state.view === 'people') return state.people.filter(peopleMatch);
  const type = typeOfView();
  const items = itemsOfView();
  const intent = discoveryIntent(state.query, type);
  const query = intent ? '' : state.query;
  let list = items.filter((x) => filterMatches(x, state.filter[state.view], type));
  if (intent) list = list.filter((x) => itemCategories(x, type).classification === intent.classification);
  for (const t of state.tags) list = list.filter((x) => (x.tags || []).includes(t));
  if (cleanSearch(query)) {
    return list
      .map((x) => [x, searchScore(x, type, query)])
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([x]) => x);
  }
  const { field, dir } = state.sort[state.view];
  if (field === 'manual') return list;
  return [...list].sort((a, b) => {
    const x = sortValue(a, type, field);
    const y = sortValue(b, type, field);
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
}

function chip(label, pressed, onclick) {
  return h('button', { class: 'tag', type: 'button', 'aria-pressed': pressed ? 'true' : 'false', onclick }, label);
}

function renderFilters() {
  if (!VIEWS[state.view]) return;
  const nav = $('#tags');
  if (state.view === 'people') {
    const present = new Map();
    for (const p of state.people) present.set(p.group, (present.get(p.group) || 0) + 1);
    nav.replaceChildren(
      chip(`ALL ${state.people.length}`, !state.groupFilter.size, () => { state.groupFilter.clear(); renderFilters(); renderList(); }),
      ...state.groups.filter((g) => present.has(g.key)).map((g) =>
        chip(`${g.label} ${present.get(g.key)}`, state.groupFilter.has(g.key), () => {
          state.groupFilter.has(g.key) ? state.groupFilter.delete(g.key) : state.groupFilter.add(g.key);
          renderFilters();
          renderList();
        })),
    );
    $('#shortcuts').replaceChildren();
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
  renderShortcuts();
}

function renderShortcuts() {
  const type = typeOfView();
  const current = state.filter[state.view];
  const set = (f) => {
    state.filter[state.view] = f;
    renderShortcuts();
    renderList();
  };
  const btn = (f, label, n) =>
    h('button', { type: 'button', class: 'sc', 'aria-pressed': current === f ? 'true' : 'false', onclick: () => set(current === f ? 'all' : f) },
      h('span', {}, label), n !== undefined ? h('i', {}, String(n)) : null);
  const groups = shortcutGroups(itemsOfView(), type);
  $('#shortcuts').replaceChildren(
    btn('all', state.view === 'beats' ? 'All beats' : 'All records', itemsOfView().length),
    ...groups.map((g) => h('details', { open: !['MOOD', 'GENRE', 'VIBE'].includes(g.title) || g.items.some((i) => i.filter === current) },
      h('summary', {}, g.title),
      g.items.map((i) => btn(i.filter, i.label, i.n)))),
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

// Drag to reorder: the whole library order is shared by the GVNG.
let dragId = null;
function dragHandle(item) {
  return h('span', {
    class: 'drag',
    title: 'Drag to reorder',
    'aria-hidden': 'true',
    draggable: 'true',
    ondragstart: (e) => {
      dragId = item.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.id);
      e.target.closest('li').classList.add('dragging');
    },
    ondragend: (e) => { e.target.closest('li')?.classList.remove('dragging'); dragId = null; },
  }, '⋮⋮');
}

function dropTarget(li, item) {
  li.addEventListener('dragover', (e) => {
    if (!dragId || dragId === item.id) return;
    e.preventDefault();
    const after = e.offsetY > li.offsetHeight / 2;
    li.classList.toggle('drop-after', after);
    li.classList.toggle('drop-before', !after);
  });
  li.addEventListener('dragleave', () => li.classList.remove('drop-after', 'drop-before'));
  li.addEventListener('drop', async (e) => {
    e.preventDefault();
    const after = li.classList.contains('drop-after');
    li.classList.remove('drop-after', 'drop-before');
    if (!dragId || dragId === item.id) return;
    const items = itemsOfView();
    const shown = visibleItems().map((x) => x.id);
    const order = [...shown, ...items.map((x) => x.id).filter((id) => !shown.includes(id))].filter((id) => id !== dragId);
    order.splice(order.indexOf(item.id) + (after ? 1 : 0), 0, dragId);
    const byId = new Map(items.map((x) => [x.id, x]));
    const list = order.map((id) => byId.get(id));
    if (state.view === 'beats') state.beats = list; else state.songs = list;
    state.sort[state.view] = { field: 'manual', dir: 1 };
    renderHead();
    renderList();
    try {
      await api('/api/order', { method: 'PUT', body: { type: typeOfView(), ids: order } });
    } catch (err) {
      toast(err.message);
    }
  });
}

function itemRow(item, type, playEl, sub) {
  const li = h('li', { class: 'beat', 'aria-current': isSelected(type, item.id) ? 'true' : 'false', onclick: () => select(type, item.id) },
    dragHandle(item),
    pickBox(item, item.title),
    playEl,
    h('div', { class: 'title' }, item.title, h('small', {}, sub)),
    shownColumns().map((c) => h('div', { class: c.cls.replace(/hide-\w+/g, '') }, c.v(item))),
  );
  dropTarget(li, item);
  return li;
}

function beatRowEl(b) {
  const sub = [itemCategories(b, 'beat').classification, ...(b.tags || [])].join(' · ') + likeMark(b) + (b.comments ? ` · ✎ ${b.comments}` : '') + (b.alternates ? ` · +${b.alternates} alt` : '');
  return itemRow(b, 'beat', playButton(b.title, `beat:${b.id}`, () => playBeat(b, visibleItems())), sub);
}

function songRowEl(s) {
  const v = s.latestVersion;
  const sub = [v ? `${v.label} · ${v.kind}` : 'no version yet', h('span', { class: `st st-${s.status}` }, s.status), ...(s.tags || [])];
  const subEl = h('span', {}, ...sub.flatMap((x, i) => (i ? [' · ', x] : [x])), likeMark(s), s.comments ? ` · ✎ ${s.comments}` : '');
  return itemRow(s, 'song', v ? playButton(s.title, `version:${v.id}`, () => playSong(s, visibleItems())) : h('span', { class: 'play muted' }, '·'), subEl);
}

function personRowEl(p) {
  return h('li', { class: 'beat person', 'aria-current': isSelected('person', p.id) ? 'true' : 'false', onclick: () => select('person', p.id) },
    h('div', { class: 'title' }, p.name, h('small', {}, p.kind === 'organization' ? 'company' : (p.producerGroup || ''))),
    shownColumns().map((c) => h('div', { class: c.cls.replace(/hide-\w+/g, '') }, c.v(p))),
  );
}

// Columns that fit the window (the rest are dropped, not just hidden, so
// the grid stays aligned).
function shownColumns() {
  const w = window.innerWidth;
  return COLUMNS[state.view].filter((c) => !(w <= 1280 && /hide-md/.test(c.cls)) && !(w <= 900 && /hide-sm/.test(c.cls)));
}
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { renderHead(); renderList(); }, 120);
});

function gridTemplate() {
  const cols = shownColumns().map((c) => c.w).join(' ');
  if (state.view === 'people') return `minmax(0, 1.6fr) ${cols}`;
  return `14px 18px 30px minmax(0, 2fr) ${cols}`;
}

function renderHead() {
  if (!VIEWS[state.view]) return;
  const head = $('#lib-head');
  const library = $('.library');
  library.style.setProperty('--cols', gridTemplate());
  if (state.view === 'people') {
    head.replaceChildren(h('span', {}, 'NAME'), ...shownColumns().map((c) => h('span', {}, c.label)));
    return;
  }
  const s = state.sort[state.view];
  const sortBtn = (label, field, cls = '') =>
    h('button', {
      type: 'button',
      class: `sort ${cls}`,
      'aria-sort': s.field === field ? (s.dir > 0 ? 'ascending' : 'descending') : 'none',
      title: field === 'manual' ? 'Shared manual order (drag rows)' : `Sort by ${label.toLowerCase()}`,
      onclick: () => {
        state.sort[state.view] = s.field === field && field !== 'manual' ? { field, dir: -s.dir } : { field, dir: field === 'updated' || field === 'sends' ? -1 : 1 };
        renderHead();
        renderList();
      },
    }, label, s.field === field && field !== 'manual' ? (s.dir > 0 ? ' ↑' : ' ↓') : '');
  head.replaceChildren(
    sortBtn('≡', 'manual', 'manual'),
    h('span'),
    h('span'),
    sortBtn('TITLE', 'title'),
    ...shownColumns().map((c) => sortBtn(c.label, c.sort)),
  );
}

// ---------- covers (OCTOGVNG generated artwork) ----------

// Every beat / song gets its own cover: two colours from its name, the
// OCTOGVNG mark on top. Same name → same cover, everywhere.
function coverHue(seed) {
  let x = 2166136261;
  for (const c of String(seed || '')) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  return Math.abs(x);
}
// Colours go in through the CSSOM (the CSP forbids inline style attributes).
function paintCover(el, seed) {
  const n = coverHue(seed);
  const a = n % 360;
  const b = (a + 40 + ((n >> 9) % 80)) % 360;
  el.style.setProperty('--c1', `hsl(${a} 62% 46%)`);
  el.style.setProperty('--c2', `hsl(${b} 70% 22%)`);
  el.style.setProperty('--ca', `${(n >> 3) % 360}deg`);
  return el;
}
const coverSeed = (item) => item.project || item.title || item.name || '';
function coverEl(item, { size = '', label = '' } = {}) {
  return paintCover(h('div', { class: `cover ${size}`, 'aria-hidden': label ? null : 'true' },
    h('img', { src: '/p/octogvng-mark-white.png', alt: '', class: 'cover-mark' }),
    label ? h('span', { class: 'cover-label' }, label) : null), coverSeed(item));
}

function setLayout(layout) {
  state.layout[state.view] = layout;
  localStorage.setItem(`ov.layout.${state.view}`, layout);
  renderHead();
  renderList();
}

function renderPageHead() {
  const head = $('#page-head');
  if (!head) return;
  if (state.view === 'people') { head.replaceChildren(); return; }
  const title = state.view === 'beats' ? 'Beats' : 'Music';
  const n = visibleItems().length;
  const total = itemsOfView().length;
  const layout = state.layout[state.view];
  const toggle = (val, label, icon) => h('button', {
    type: 'button', class: 'seg', 'aria-pressed': layout === val ? 'true' : 'false', title: label, 'aria-label': label,
    onclick: () => setLayout(val),
  }, svg(icon));
  head.replaceChildren(
    h('div', {},
      h('h1', { class: 'page-title' }, title),
      h('p', { class: 'page-sub' }, n === total ? plural(total, state.view === 'beats' ? 'beat' : 'record') : `${n} of ${total}`)),
    h('div', { class: 'segs', role: 'group', 'aria-label': 'Layout' },
      toggle('grid', 'Covers', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
      toggle('list', 'List', 'M4 5h16v2H4zM4 11h16v2H4zM4 17h16v2H4z')),
  );
}

function cardEl(item, type, sub, playEl) {
  return h('li', { class: 'card', 'aria-current': isSelected(type, item.id) ? 'true' : 'false', onclick: () => select(type, item.id) },
    h('div', { class: 'card-art' }, coverEl(item), playEl),
    h('div', { class: 'card-title' }, item.title),
    h('div', { class: 'card-sub' }, sub));
}

function beatCardEl(b) {
  const sub = [producerNames(b, 'beat').join(', '), b.bpm ? `${b.bpm} BPM` : '', b.key || ''].filter(Boolean).join(' · ') || itemCategories(b, 'beat').classification;
  return cardEl(b, 'beat', sub, playButton(b.title, `beat:${b.id}`, () => playBeat(b, visibleItems())));
}

function songCardEl(s) {
  const v = s.latestVersion;
  const sub = [s.artist, v ? v.label : 'no version yet'].filter(Boolean).join(' · ');
  return cardEl(s, 'song', sub, v ? playButton(s.title, `version:${v.id}`, () => playSong(s, visibleItems())) : null);
}

function renderList() {
  if (!VIEWS[state.view]) return;
  renderPageHead();
  const grid = state.view !== 'people' && state.layout[state.view] === 'grid';
  $('#list').classList.toggle('grid', grid);
  $('.library').classList.toggle('as-grid', grid);
  if (grid) {
    const shownG = visibleItems();
    $('#empty').hidden = itemsOfView().length > 0;
    $('#list').replaceChildren(...shownG.map(state.view === 'beats' ? beatCardEl : songCardEl));
    if (itemsOfView().length && !shownG.length) $('#list').append(h('li', { class: 'empty' }, 'Nothing matches. Clear the search or the shortcut on the left.'));
    return;
  }
  const items = itemsOfView();
  const shown = visibleItems();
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
  if (items.length && !shown.length) $('#list').append(h('li', { class: 'empty' }, 'Nothing matches. Clear the search or the shortcut on the left.'));
}

// ---------- bulk tagging (admins, beats + songs) ----------

function renderBulk() {
  if (!VIEWS[state.view]) return;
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
  for (const x of visibleItems()) state.picked.add(x.id);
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

// On a phone the detail panel is a full-screen sheet (HIG: a modal sheet
// with a clear Done), not something you have to scroll down to find.
const isPhone = () => window.matchMedia('(max-width: 900px)').matches;
function openSheet() {
  if (!isPhone()) return;
  document.body.classList.add('sheet-open');
  $('#side').scrollTop = 0;
}
function closeSheet() { document.body.classList.remove('sheet-open'); }

function select(type, id, opts = {}) {
  state.selected = { type, id };
  renderList();
  openSheet();
  if (type === 'beat') return showBeat(id, opts);
  if (type === 'song') return showSong(id, opts);
  return showPerson(id);
}

function closeSide() {
  closeSheet();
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

// ---------- library pieces shared by beat and song panels ----------

const itemUrl = (type, id) => `/api/${type === 'beat' ? 'beats' : 'songs'}/${id}`;

// Notes / comments, on a song (optionally pinned to a version) or a beat.
function commentsBlock(item, type, versions, comments, reopen) {
  const byVersion = new Map(versions.map((v) => [v.id, v]));
  const list = h('ul', { class: 'comments' }, comments.map((c) =>
    h('li', {},
      h('div', { class: 'comment-top' },
        h('b', {}, short(c.member)),
        c.versionId && byVersion.get(c.versionId) ? h('span', { class: 'chip' }, byVersion.get(c.versionId).label) : null,
        c.atSeconds !== null && c.atSeconds !== undefined ? h('span', { class: 'chip' }, `@ ${clock(c.atSeconds)}`) : null,
        h('time', {}, ago(c.createdAt)),
        c.canDelete ? removeButton('×', 'Delete this note?', `/api/comments/${c.id}`, async () => { await refresh(); reopen(); }) : null),
      h('p', {}, c.body))));
  const playingHere = state.playing && state.playing.item.id === item.id;
  const f = h('form', { class: 'send-form' },
    h('textarea', { name: 'body', rows: '2', placeholder: 'Note for the GVNG…', maxlength: '2000', required: true }),
    h('div', { class: 'grid2' },
      type === 'song'
        ? h('select', { name: 'versionId', 'aria-label': 'Version' },
            h('option', { value: '' }, 'Whole song'),
            versions.map((v) => h('option', { value: v.id, selected: playingHere && state.playing.versionId === v.id }, v.label)))
        : h('span'),
      playingHere ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'atNow', checked: true }), `at ${clock(audio.currentTime)}`) : h('span')),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'ADD NOTE'),
    h('p', { class: 'error' }),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    try {
      await api(`${itemUrl(type, item.id)}/comments`, {
        method: 'POST',
        body: { body: fd.get('body'), versionId: fd.get('versionId') || undefined, atSeconds: fd.get('atNow') === 'on' ? audio.currentTime : undefined },
      });
      await refresh();
      reopen();
    } catch (err) {
      $('.error', f).textContent = err.message;
    }
  });
  return [h('h3', {}, `NOTES (${comments.length})`), comments.length ? list : null, f];
}

// Music type & mood: Octo automatic analysis unless someone overrides it.
function categoriesBlock(item, type, reopen) {
  const c = itemCategories(item, type);
  const row = (label, values) => (values.length ? h('div', { class: 'cat-row' }, h('span', {}, label), values.map((v) => h('span', { class: 'chip' }, v))) : null);
  return h('div', { class: 'cats' },
    h('div', { class: 'h3-row' },
      h('h3', {}, `MUSIC TYPE & MOOD · ${c.source === 'user-override' ? 'SET BY HAND' : 'OCTO AUTO'}`),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => openCategoryEditor(item, type, reopen) }, 'EDIT')),
    row('type', [c.classification]),
    row('genre', c.genre),
    row('mood', c.mood),
    row('vibe', c.vibe));
}

function openCategoryEditor(item, type, reopen) {
  const c = itemCategories(item, type);
  const form = h('form', { method: 'dialog' },
    h('h2', {}, 'MUSIC TYPE & MOOD'),
    h('p', { class: 'hint' }, `${item.title} — overrides Octo's automatic analysis for the whole GVNG.`),
    h('label', { class: 'field' }, h('span', {}, 'Primary classification'),
      h('select', { name: 'classification' }, ['Melodic', 'Turnt'].map((x) => h('option', { value: x, selected: c.classification === x }, x)))),
    ['genre', 'mood', 'vibe'].map((k) =>
      h('label', { class: 'field' }, h('span', {}, k), h('input', { name: k, value: c[k].join(', '), placeholder: 'comma separated', autocomplete: 'off' }))),
    h('p', { class: 'error' }),
    h('div', { class: 'actions' },
      h('button', {
        type: 'button',
        class: 'btn',
        onclick: async () => {
          await api(`${itemUrl(type, item.id)}/categories`, { method: 'DELETE' });
          modal.close();
          await refresh();
          reopen();
        },
      }, 'USE OCTO AUTO'),
      h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'CANCEL'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'SAVE')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`${itemUrl(type, item.id)}/categories`, { method: 'PUT', body: Object.fromEntries(new FormData(form)) });
      modal.close();
      toast('Categories saved');
      await refresh();
      reopen();
    } catch (err) {
      $('.error', form).textContent = err.message;
    }
  });
  openModal(form);
}

// "Add to project": project browser grouped by artist, preferred artist first.
function openProjectBrowser(item, type, reopen) {
  const preferred = (type === 'song' ? item.artist : item.targetArtist) || '';
  const search = h('input', { type: 'search', placeholder: 'Search projects or type a new name', autocomplete: 'off' });
  const artistIn = h('input', { placeholder: 'Artist (optional)', value: preferred, list: 'people-options', autocomplete: 'off' });
  const list = h('div', { class: 'project-list' });
  const assign = async (projectId) => {
    try {
      await api(itemUrl(type, item.id), { method: 'PATCH', body: { projectId } });
      modal.close();
      toast(projectId ? 'Added to project' : 'Removed from project');
      await refresh();
      reopen();
    } catch (err) {
      toast(err.message);
    }
  };
  const render = () => {
    const q = cleanSearch(search.value);
    const found = state.projects
      .filter((p) => !q || cleanSearch(`${p.name} ${p.artist || ''}`).includes(q))
      .sort((a, b) => ((b.artist || '') === preferred) - ((a.artist || '') === preferred) || (a.artist || '').localeCompare(b.artist || ''));
    const groups = new Map();
    for (const p of found) {
      const g = p.artist ? `Artist · ${p.artist}` : 'No artist';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(p);
    }
    list.replaceChildren(
      ...[...groups].map(([g, ps]) => h('section', {}, h('h3', {}, g), ps.map((p) =>
        h('button', { type: 'button', class: `project-pick${item.projectId === p.id ? ' on' : ''}`, onclick: () => assign(p.id) },
          h('b', {}, p.name), h('small', {}, `${p.songs} songs · ${p.beats} beats`))))),
      found.length ? '' : h('p', { class: 'sub' }, 'No project with that name yet.'),
    );
  };
  search.addEventListener('input', render);
  render();
  openModal(h('div', {},
    h('h2', {}, 'CHOOSE A TAPE OR PROJECT'),
    h('p', { class: 'hint' }, `${item.title}${preferred ? ` · ${preferred} first` : ''}`),
    search,
    list,
    h('div', { class: 'new-project' },
      artistIn,
      h('button', {
        type: 'button',
        class: 'btn btn-small btn-primary',
        onclick: async () => {
          const name = search.value.trim();
          if (!name) return toast('Type the new project name in the search box');
          try {
            const { project } = await api('/api/projects', { method: 'POST', body: { name, artist: artistIn.value } });
            await assign(project.id);
          } catch (err) {
            toast(err.message);
          }
        },
      }, '+ NEW PROJECT')),
    h('div', { class: 'actions' },
      item.projectId ? h('button', { type: 'button', class: 'btn btn-danger', onclick: () => assign(null) }, 'REMOVE FROM PROJECT') : null,
      h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'CLOSE'))));
  search.focus();
}

async function shareItem(item, type) {
  const bits = type === 'song'
    ? [item.artist, item.project, item.bpm ? `${item.bpm} BPM` : null, item.key]
    : [producerNames(item, 'beat').join(', '), item.bpm ? `${item.bpm} BPM` : null, item.key];
  const textOut = `${item.title} — ${bits.filter(Boolean).join(' · ')}`;
  try {
    if (navigator.share) await navigator.share({ title: item.title, text: textOut });
    else {
      await navigator.clipboard.writeText(textOut);
      toast('Details copied — use SEND for a tracked listening link');
    }
  } catch (err) {
    if (err.name !== 'AbortError') toast('Share was not completed');
  }
}

function libraryActions(item, type, reopen) {
  return [
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => openProjectBrowser(item, type, reopen) }, item.project ? `PROJECT · ${item.project}` : '+ PROJECT'),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => shareItem(item, type) }, 'SHARE'),
    h('button', { class: 'btn btn-small', type: 'button', title: 'Post to the GVNG chat', onclick: () => postToGvng(item, type) }, '→ GVNG'),
  ];
}

// Producer credits on a song: main + additional, or the linked beat's.
function openCreditsEditor(song, reopen) {
  const c = song.credits;
  const form = h('form', { method: 'dialog' },
    h('h2', {}, 'PRODUCER CREDITS'),
    h('p', { class: 'hint' }, `${song.title} — ${c.source === 'linked-beat' ? 'now taken from the linked beat' : 'set on the song'}.`),
    h('label', { class: 'field' }, h('span', {}, 'Main producer'), h('input', { name: 'mainProducer', value: c.mainProducer === 'Unassigned' ? '' : c.mainProducer, list: 'people-options', autocomplete: 'off' })),
    h('label', { class: 'field' }, h('span', {}, 'Additional producers'), h('input', { name: 'additionalProducers', value: c.additionalProducers.join(', '), placeholder: 'comma separated', autocomplete: 'off' })),
    h('p', { class: 'error' }),
    h('div', { class: 'actions' },
      song.beatId
        ? h('button', {
            type: 'button',
            class: 'btn',
            onclick: async () => {
              await api(`/api/songs/${song.id}`, { method: 'PATCH', body: { credits: 'linked' } });
              modal.close();
              await refresh();
              reopen();
            },
          }, 'USE LINKED BEAT CREDITS')
        : null,
      h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'CANCEL'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'SAVE')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`/api/songs/${song.id}`, { method: 'PATCH', body: Object.fromEntries(new FormData(form)) });
      modal.close();
      await refresh();
      reopen();
    } catch (err) {
      $('.error', form).textContent = err.message;
    }
  });
  openModal(form);
}

// ---------- beat panel ----------

function beatEditForm(beat) {
  const f = h('form', { class: 'send-form' },
    h('label', { class: 'field' }, h('span', {}, 'Title'), h('input', { name: 'title', value: beat.title, maxlength: '200' })),
    h('label', { class: 'field' }, h('span', {}, 'Producer'), h('input', { name: 'producer', value: beat.producer || '', maxlength: '120' })),
    h('label', { class: 'field' }, h('span', {}, 'Additional producers'), h('input', { name: 'additionalProducers', value: (beat.additionalProducers || []).join(', ') })),
    h('label', { class: 'field' }, h('span', {}, 'For artist'), h('input', { name: 'targetArtist', value: beat.targetArtist || '', list: 'people-options', autocomplete: 'off' })),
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

async function showBeat(id, { freshLink, openVersion } = {}) {
  const side = $('#side');
  let data;
  try {
    data = await api(`/api/beats/${id}`);
  } catch (err) {
    side.replaceChildren(h('p', { class: 'error' }, err.message));
    return;
  }
  if (!isSelected('beat', id)) return;
  const { beat, sends, memberPlays, songs, comments, alternates = [] } = data;
  const reopen = () => showBeat(id, { openVersion });
  const addAlt = addBeatVersionForm(beat, alternates.length);
  const info = h('div', {},
    coverEl(beat, { size: 'cover-xl' }),
    h('h2', {}, beat.title),
    h('div', { class: 'meta' },
      producerNames(beat, 'beat').length ? h('span', {}, `prod. ${producerNames(beat, 'beat').join(', ')}`) : null,
      beat.targetArtist ? h('span', {}, `for ${beat.targetArtist}`) : null,
      beat.bpm ? h('span', {}, `${beat.bpm} BPM`) : null,
      beat.key ? h('span', {}, beat.key) : null,
      h('span', {}, `${beat.sourceKind}${beat.filename ? ` · ${beat.filename}` : ''}`),
      h('span', {}, `added by ${short(beat.addedBy)} ${ago(beat.createdAt)}`)),
    tagEditor(beat, 'beat', reopen),
    beat.notes ? h('p', { class: 'notes' }, beat.notes) : null,
  );
  const actions = h('div', { class: 'row-actions wrap' },
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => playBeat(beat, visibleItems()) }, 'PLAY'),
    likeButton(beat, 'beat', reopen),
    ...libraryActions(beat, 'beat', reopen),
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
    h('div', { class: 'h3-row' },
      h('h3', {}, `VERSIONS (${alternates.length + 1})`),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => { addAlt.hidden = !addAlt.hidden; if (!addAlt.hidden) $('input', addAlt).focus(); } }, '+ VERSION')),
    addAlt,
    h('details', { class: 'version-group', open: true },
      h('summary', {}, h('b', {}, 'ORIGINAL'), h('small', {}, '1 revision')),
      h('ul', { class: 'versions' },
        h('li', { class: 'version' },
          h('div', { class: 'version-top' },
            playButton(beat.title, `beat:${beat.id}`, () => playBeat(beat)),
            h('div', { class: 'version-name' }, h('b', {}, 'Original'), h('span', { class: 'chip' }, [beat.format, beat.sourceKind].filter(Boolean).join(' · '))),
            h('span', { class: 'send-when' }, `${short(beat.addedBy)} · ${ago(beat.createdAt)}`)),
          beat.filename ? h('div', { class: 'sub' }, beat.filename) : null))),
    alternates.length
      ? h('details', { class: 'version-group', open: true },
          h('summary', {}, h('b', {}, 'ALTERNATE'), h('small', {}, `${alternates.length} revision${alternates.length === 1 ? '' : 's'}`)),
          h('ul', { class: 'versions' }, alternates.map((v) =>
            beatVersionCard(beat, v, { open: openVersion === v.id, freshLink: openVersion === v.id ? freshLink : null }, reopen))))
      : null,
    h('h3', {}, alternates.length ? 'SEND THE ORIGINAL' : 'SEND'),
    sendForm(`/api/beats/${beat.id}/sends`, (link) => showBeat(id, { freshLink: link })),
    freshLink && !openVersion ? freshLinkBox(freshLink) : null,
    h('h3', {}, `LINKS (${sends.length})`),
    sends.length ? h('ul', { class: 'sends' }, sends.map((s) => sendItem(s, reopen))) : h('p', { class: 'sub' }, 'Not sent to anyone yet.'),
    categoriesBlock(beat, 'beat', reopen),
    ...commentsBlock(beat, 'beat', [], comments, reopen),
    ...gvngPlays(memberPlays),
  ].flat(Infinity).filter(Boolean));
  paintBars($('#side'));
}

// Alternate bounces of a beat (the beat's own link is the Original).
function beatVersionCard(beat, v, { open, freshLink }, reopen) {
  const sendBox = h('div', { class: 'version-send', hidden: !open });
  if (open) sendBox.append(sendForm(`/api/beat-versions/${v.id}/sends`, (link) => showBeat(beat.id, { openVersion: v.id, freshLink: link })));
  if (freshLink) sendBox.append(freshLinkBox(freshLink));
  return h('li', { class: 'version' },
    h('div', { class: 'version-top' },
      playButton(`${beat.title} ${v.label}`, `beat-version:${v.id}`, () => playBeatVersion(beat, v)),
      h('div', { class: 'version-name' }, h('b', {}, v.label), h('span', { class: 'chip' }, [v.format, v.sourceKind].filter(Boolean).join(' · '))),
      h('span', { class: 'send-when' }, `${short(v.addedBy)} · ${ago(v.createdAt)}`)),
    v.notes ? h('div', { class: 'sub' }, v.notes) : null,
    h('div', { class: 'version-actions' },
      h('button', {
        class: 'btn btn-small',
        type: 'button',
        onclick: () => showBeat(beat.id, { openVersion: open ? null : v.id }),
      }, open ? 'HIDE SEND' : `SEND${v.sends.length ? ` · ${v.sends.length}` : ''}`),
      h('button', {
        class: 'btn btn-small',
        type: 'button',
        onclick: async () => {
          const label = prompt('Version name', v.label);
          if (!label || label.trim() === v.label) return;
          try {
            await api(`/api/beat-versions/${v.id}`, { method: 'PATCH', body: { label } });
            reopen();
          } catch (err) {
            toast(err.message);
          }
        },
      }, 'RENAME'),
      removeButton('REMOVE', `Remove version "${v.label}"? Its links stop working. The file in your cloud is not touched.`, `/api/beat-versions/${v.id}`, async () => {
        await refresh();
        showBeat(beat.id);
      })),
    sendBox,
    open && v.sends.length ? h('ul', { class: 'sends' }, v.sends.map((s) => sendItem(s, reopen))) : null,
    open ? gvngPlays(v.memberPlays) : null,
  );
}

function addBeatVersionForm(beat, count) {
  const status = h('div', { class: 'link-status', role: 'status' });
  const f = h('form', { class: 'send-form', hidden: true },
    h('input', { type: 'text', name: 'link', placeholder: 'Dropbox or pCloud link of the alternate bounce', required: true }),
    status,
    h('input', { type: 'text', name: 'label', placeholder: `Alt ${count + 1}`, maxlength: '80' }),
    h('textarea', { name: 'notes', rows: '2', placeholder: 'What is different (optional)', maxlength: '2000' }),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'ADD VERSION'),
  );
  linkChecker(f, status);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    try {
      await api(`/api/beats/${beat.id}/versions`, { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      await refresh();
      showBeat(beat.id);
    } catch (err) {
      status.className = 'link-status bad';
      status.textContent = err.message;
      btn.disabled = false;
    }
  });
  return f;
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

// Versions grouped by type (master, mix, rough…), newest revision first,
// groups ordered like the local app's catalog.
const KIND_ORDER = ['master', 'mix', 'rough', 'demo', 'instrumental', 'acapella', 'stems', 'other'];
function versionGroups(versions) {
  const m = new Map();
  for (const v of versions) {
    if (!m.has(v.kind)) m.set(v.kind, []);
    m.get(v.kind).push(v);
  }
  return [...m].sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]));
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
    coverEl(song, { size: 'cover-xl' }),
    h('h2', {}, song.title),
    h('div', { class: 'meta' },
      song.artist ? h('span', {}, song.artist) : null,
      song.project ? h('span', {}, song.project) : null,
      h('span', { class: `st st-${song.status}` }, song.status),
      song.bpm ? h('span', {}, `${song.bpm} BPM`) : null,
      song.key ? h('span', {}, song.key) : null,
      song.beatId ? h('span', {}, 'beat: ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); goTo('beat', song.beatId); } }, song.beatTitle)) : null,
      h('span', {}, `by ${short(song.createdBy)} ${ago(song.createdAt)}`)),
    h('div', { class: 'credits' },
      h('span', {}, 'prod. ', h('b', {}, song.credits.mainProducer), song.credits.additionalProducers.length ? ` + ${song.credits.additionalProducers.join(', ')}` : ''),
      h('small', {}, song.credits.source === 'linked-beat' ? 'from linked beat' : 'set on song'),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => openCreditsEditor(song, reopen) }, 'CREDITS')),
    tagEditor(song, 'song', reopen),
    song.notes ? h('p', { class: 'notes' }, song.notes) : null,
    h('div', { class: 'row-actions wrap' },
      likeButton(song, 'song', reopen),
      ...libraryActions(song, 'song', reopen),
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
    ...(versions.length
      ? versionGroups(versions).map(([kind, list]) => h('details', { class: 'version-group', open: true },
          h('summary', {}, h('b', {}, kind.toUpperCase()), h('small', {}, `${list.length} revision${list.length === 1 ? '' : 's'}`)),
          h('ul', { class: 'versions' }, list.map((v) => versionCard(song, v, { open: openVersion === v.id, freshLink: openVersion === v.id ? freshLink : null }, reopen)))))
      : [h('p', { class: 'sub' }, 'No versions yet. Add the first mix with + VERSION.')]),
    categoriesBlock(song, 'song', reopen),
    ...commentsBlock(song, 'song', versions, comments, reopen),
  ].flat(Infinity).filter(Boolean));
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
  const { person: p, sends, relationships = [] } = data;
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
    p.instagram || p.appleMusic
      ? h('div', { class: 'row-actions wrap' },
          p.appleMusic ? h('a', { class: 'btn btn-small', href: p.appleMusic.url, target: '_blank', rel: 'noopener noreferrer' }, `APPLE MUSIC · ${p.appleMusic.name}`) : null,
          p.instagram ? h('a', { class: 'btn btn-small', href: `https://www.instagram.com/${p.instagram.slice(1)}/`, target: '_blank', rel: 'noopener noreferrer' }, `INSTAGRAM ${p.instagram}`) : null)
      : null,
    (p.emails || []).length || (p.phones || []).length
      ? h('ul', { class: 'contacts' },
          (p.emails || []).map((e) => h('li', {}, h('a', { href: `mailto:${e}` }, e))),
          (p.phones || []).map((t) => h('li', {}, h('a', { href: `tel:${t.replace(/[^+\d]/g, '')}` }, t))))
      : null,
    p.primaryContact ? h('p', { class: 'primary-contact' }, h('small', {}, 'PRIMARY CONTACT'), p.primaryContact) : null,
    p.notes ? h('p', { class: 'notes' }, p.notes) : null,
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => openPersonDialog(p) }, 'EDIT'),
      isAdmin() ? removeButton('REMOVE', `Remove ${p.name} from PEOPLE? Links already sent keep working.`, `/api/people/${p.id}`, async () => { await refresh(); closeSide(); }) : null,
      h('button', { class: 'btn btn-small', type: 'button', onclick: closeSide }, 'CLOSE')),
    relationshipsBlock(p, relationships, reopen),
    extra.length ? h('h3', {}, 'PRIVATE (ADMINS ONLY)') : null,
    extra.length ? h('dl', { class: 'extra' }, extra.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) : null,
    h('h3', {}, `SENT TO ${p.name.toUpperCase()} (${sends.length})`),
    sends.length
      ? h('ul', { class: 'sends' }, sends.map((s) => sendItem(s, reopen, { showItem: true })))
      : h('p', { class: 'sub' }, 'Nothing sent yet. Pick this name in the SEND box of any beat or song version.'),
    p.updatedBy ? h('p', { class: 'sub' }, `updated by ${short(p.updatedBy)} ${ago(p.updatedAt)} · ${p.source || ''}`) : null,
  ].flat(Infinity).filter(Boolean));
  paintBars(side);
}

// Typed links between people ("signed to", "managed by"…), both directions.
const REL_TYPES = [
  ['signed_to', 'signed to'], ['managed_by', 'managed by'], ['published_by', 'published by'], ['works_at', 'works at'],
  ['works_with', 'works with'], ['produces_for', 'produces for'], ['member_of', 'member of'], ['other', 'related to'],
];

function relationshipsBlock(p, rels, reopen) {
  const list = h('ul', { class: 'rels' }, rels.map((r) => h('li', {},
    h('span', { class: 'rel-type' }, r.label),
    h('a', { href: '#', onclick: (e) => { e.preventDefault(); select('person', r.personId); } }, r.personName),
    r.note ? h('small', {}, r.note) : null,
    h('button', { class: 'gv-del rel-del', type: 'button', 'aria-label': `Remove ${r.label} ${r.personName}`, onclick: async () => {
      if (!confirm(`Remove “${p.name} ${r.label} ${r.personName}”?`)) return;
      try {
        await api(`/api/relationships/${r.id}`, { method: 'DELETE' });
        reopen();
      } catch (err) {
        toast(err.message);
      }
    } }, '×'))));
  const f = h('form', { class: 'rel-form', hidden: true },
    h('select', { name: 'type', 'aria-label': 'Relationship' }, REL_TYPES.map(([v, l]) => h('option', { value: v }, l))),
    h('input', { name: 'to', list: 'people-options', placeholder: 'Name in PEOPLE', autocomplete: 'off', required: true, 'aria-label': 'Who' }),
    h('input', { name: 'note', maxlength: '300', placeholder: 'Note (optional)', autocomplete: 'off', 'aria-label': 'Note' }),
    h('button', { class: 'btn btn-small btn-primary', type: 'submit' }, 'ADD'),
    h('p', { class: 'error' }));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const name = String(fd.get('to')).trim().toLowerCase();
    const matches = state.people.filter((x) => x.name.toLowerCase() === name && x.id !== p.id);
    if (matches.length !== 1) {
      $('.error', f).textContent = matches.length ? 'Several people have that name — pick from the list.' : 'Pick someone already in PEOPLE (add them first).';
      return;
    }
    try {
      await api(`/api/people/${p.id}/relationships`, { method: 'POST', body: { type: fd.get('type'), toId: matches[0].id, note: fd.get('note') } });
      reopen();
    } catch (err) {
      $('.error', f).textContent = err.message;
    }
  });
  return [
    h('div', { class: 'h3-row' },
      h('h3', {}, `RELATIONSHIPS (${rels.length})`),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => { f.hidden = !f.hidden; if (!f.hidden) f.to.focus(); } }, '+ LINK')),
    rels.length ? list : h('p', { class: 'sub' }, 'No links yet: signed to, managed by, published by, works with…'),
    f,
  ];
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
// Global player as in the local app: previous / play / next over the list the
// track was started from, plus Download, Like and Add note on the same strip.

function play(track, queue) {
  if (queue) state.queue = queue;
  if (state.playing && state.playing.key === track.key) {
    audio.paused ? audio.play() : audio.pause();
    return;
  }
  state.playing = track;
  audio.src = track.stream;
  $('#pl-title').textContent = track.title;
  $('#pl-sub').textContent = track.sub;
  const plCover = $('#pl-cover');
  paintCover(plCover, track.item ? coverSeed(track.item) : track.title);
  plCover.replaceChildren(h('img', { src: '/p/octogvng-mark-white.png', alt: '', class: 'cover-mark' }));
  for (const id of ['#pl-toggle', '#pl-seek', '#pl-download', '#pl-like', '#pl-note']) $(id).disabled = false;
  renderPlayerActions();
  audio.play().catch((err) => toast(`Cannot play: ${err.message}`));
}

function beatTrack(b) {
  return {
    key: `beat:${b.id}`,
    type: 'beat',
    item: b,
    title: b.title,
    sub: [producerNames(b, 'beat').join(', '), b.bpm ? `${b.bpm} BPM` : null, b.key].filter(Boolean).join(' · ') || b.sourceKind,
    stream: `/api/beats/${b.id}/stream`,
    events: `/api/beats/${b.id}/events`,
  };
}

function beatVersionTrack(b, v) {
  return {
    ...beatTrack(b),
    key: `beat-version:${v.id}`,
    title: `${b.title} — ${v.label}`,
    stream: `/api/beat-versions/${v.id}/stream`,
    events: `/api/beat-versions/${v.id}/events`,
    beatVersionId: v.id,
  };
}

function playBeatVersion(b, v) {
  play(beatVersionTrack(b, v));
}

function versionTrack(song, v) {
  return {
    key: `version:${v.id}`,
    type: 'song',
    item: song,
    title: `${song.title} — ${v.label}`,
    sub: [song.artist, v.kind].filter(Boolean).join(' · '),
    stream: `/api/versions/${v.id}/stream`,
    events: `/api/versions/${v.id}/events`,
    songId: song.id,
    versionId: v.id,
  };
}

function playBeat(b, list) {
  play(beatTrack(b), list ? list.map(beatTrack) : undefined);
}

function playSong(song, list) {
  const tracks = list ? list.filter((s) => s.latestVersion).map((s) => versionTrack(s, s.latestVersion)) : undefined;
  play(versionTrack(song, song.latestVersion), tracks);
}

function playVersion(song, v) {
  play(versionTrack(song, v));
}

function step(dir) {
  const q = state.queue;
  if (!state.playing || !q.length) return;
  if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
  const i = q.findIndex((t) => t.key === state.playing.key);
  const next = q[(i + dir + q.length) % q.length];
  if (next) play(next);
}

function currentItem() {
  const t = state.playing;
  if (!t) return null;
  const list = t.type === 'beat' ? state.beats : state.songs;
  return list.find((x) => x.id === t.item.id) || t.item;
}

function renderPlayerActions() {
  const item = currentItem();
  const liked = Boolean(item && item.liked);
  $('#pl-like').setAttribute('aria-pressed', liked ? 'true' : 'false');
  $('#pl-like').classList.toggle('on', liked);
  $('#pl-prev').disabled = $('#pl-next').disabled = state.queue.length < 2;
}

const rerenderPlaying = () => {
  renderList();
  for (const btn of document.querySelectorAll('#side .play[data-key]')) {
    btn.replaceChildren(svg(isPlayingKey(btn.dataset.key) ? PAUSE_ICON : PLAY_ICON));
  }
};

audio.addEventListener('play', () => {
  player.classList.add('playing');
  gvngStatus();
  rerenderPlaying();
  const t = state.playing;
  if (t && !state.loggedPlay.has(t.key)) {
    state.loggedPlay.add(t.key);
    api(t.events, { method: 'POST', body: { kind: 'play' } }).catch(() => {});
  }
});
audio.addEventListener('pause', () => { player.classList.remove('playing'); rerenderPlaying(); gvngStatus(); });
audio.addEventListener('ended', () => {
  player.classList.remove('playing');
  rerenderPlaying();
  if (state.queue.length > 1) step(1);
});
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
$('#pl-prev').addEventListener('click', () => step(-1));
$('#pl-next').addEventListener('click', () => step(1));
$('#pl-seek').addEventListener('input', (e) => {
  if (audio.duration) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
});

$('#pl-download').addEventListener('click', () => {
  const t = state.playing;
  if (!t) return;
  const a = h('a', { href: `${t.stream}?download=1`, download: '' });
  document.body.append(a);
  a.click();
  a.remove();
  toast(`${t.title}: download started`);
});

$('#pl-like').addEventListener('click', async () => {
  const item = currentItem();
  if (!item) return;
  const t = state.playing;
  try {
    await api(`/api/${t.type === 'beat' ? 'beats' : 'songs'}/${item.id}/like`, { method: item.liked ? 'DELETE' : 'POST' });
    toast(item.liked ? `${item.title} removed from likes` : `${item.title} liked`);
    await refresh();
    renderPlayerActions();
    if (isSelected(t.type, item.id)) select(t.type, item.id);
  } catch (err) {
    toast(err.message);
  }
});

$('#pl-note').addEventListener('click', () => {
  const t = state.playing;
  if (!t) return;
  const at = audio.currentTime;
  const form = h('form', { method: 'dialog', class: 'note-form' },
    h('h2', {}, 'ADD NOTE'),
    h('p', { class: 'hint' }, `${t.title} — the GVNG sees it on the ${t.type === 'beat' ? 'beat' : 'song'}.`),
    h('label', { class: 'field' }, h('span', {}, 'Note'), h('textarea', { name: 'body', rows: '3', maxlength: '2000', required: true })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'atNow', checked: true }), `at ${clock(at)}`),
    h('p', { class: 'error' }),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, 'CANCEL'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'SAVE NOTE')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await api(`/api/${t.type === 'beat' ? 'beats' : 'songs'}/${t.item.id}/comments`, {
        method: 'POST',
        body: { body: fd.get('body'), versionId: t.versionId, atSeconds: fd.get('atNow') === 'on' ? at : undefined },
      });
      modal.close();
      toast('Note saved');
      await refresh();
      if (isSelected(t.type, t.item.id)) select(t.type, t.item.id);
    } catch (err) {
      $('.error', form).textContent = err.message;
    }
  });
  openModal(form);
  $('textarea', form).focus();
});

// Keyboard shortcuts, mapped per computer like the local app.
const SHORTCUT_DEFAULTS = { toggle: ' ', next: 'n', previous: 'p' };
let shortcuts = { ...SHORTCUT_DEFAULTS, ...JSON.parse(localStorage.getItem('octoverse.shortcuts') || '{}') };
const keyName = (k) => (k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k);

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable], dialog[open], #boop')) return;
  const action = Object.keys(shortcuts).find((a) => shortcuts[a].toLowerCase() === e.key.toLowerCase());
  if (!action) return;
  e.preventDefault();
  if (action === 'toggle') { if (state.playing) play(state.playing); }
  else step(action === 'next' ? 1 : -1);
});

$('#pl-shortcuts').addEventListener('click', () => {
  const rows = ['toggle', 'next', 'previous'].map((action) => {
    const btn = h('button', { type: 'button', class: 'btn btn-small key-cap' }, keyName(shortcuts[action]));
    btn.addEventListener('click', () => {
      btn.textContent = 'press a key…';
      const capture = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.key !== 'Escape') shortcuts[action] = ev.key;
        localStorage.setItem('octoverse.shortcuts', JSON.stringify(shortcuts));
        btn.textContent = keyName(shortcuts[action]);
        window.removeEventListener('keydown', capture, true);
      };
      window.addEventListener('keydown', capture, true);
    });
    return h('div', { class: 'key-row' }, h('span', {}, { toggle: 'Play / pause', next: 'Next', previous: 'Previous' }[action]), btn);
  });
  openModal(h('div', {},
    h('h2', {}, 'KEYS'),
    h('p', { class: 'hint' }, 'Click a key, then press the one you want. Saved on this computer.'),
    rows,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => { shortcuts = { ...SHORTCUT_DEFAULTS }; localStorage.removeItem('octoverse.shortcuts'); modal.close(); } }, 'RESET'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => modal.close() }, 'DONE'))));
});

// ---------- dialogs ----------

const modal = $('#modal');
function openModal(content) {
  modal.replaceChildren(content);
  if (!modal.open) modal.showModal();
}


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
    for (const k of ['title', 'artist', 'project', 'notes', 'bpm', 'key']) songForm[k].value = song[k] ?? '';
    songForm.tags.value = (song.tags || []).join(', ');
  }
  songDialog.showModal();
  (song ? songForm.title : songForm.link).focus();
}

// Typed project name → existing project (same artist first) or a new one.
async function projectIdFor(name, artist) {
  const n = String(name || '').trim();
  if (!n) return null;
  const same = (p) => p.name.toLowerCase() === n.toLowerCase();
  const hit = state.projects.find((p) => same(p) && (p.artist || '').toLowerCase() === String(artist || '').trim().toLowerCase()) || state.projects.find(same);
  if (hit) return hit.id;
  const { project } = await api('/api/projects', { method: 'POST', body: { name: n, artist } });
  return project.id;
}

submitWith(songForm, async (raw) => {
  const { project, ...body } = raw;
  body.projectId = await projectIdFor(project, body.artist);
  if (editingSong) {
    const { link, label, kind, ...fields } = body;
    await api(`/api/songs/${editingSong.id}`, { method: 'PATCH', body: { ...fields, beatId: fields.beatId || null } });
    songDialog.close();
    await refresh();
    select('song', editingSong.id);
    return;
  }
  const { song } = await api('/api/songs', { method: 'POST', body: { ...body, projectId: body.projectId || undefined, beatId: body.beatId || undefined, link: body.link || undefined } });
  songDialog.close();
  await refresh();
  select('song', song.id);
});

// person (create + edit)
const personDialog = $('#person-dialog');
const personForm = $('#person-form');
let editingPerson = null;
let appleChoice; // undefined = unchanged, null = cleared, object = confirmed result

function renderAppleChoice() {
  const box = $('.apple-results', personForm);
  if (appleChoice) {
    box.replaceChildren(h('div', { class: 'apple-pick on' },
      h('span', {}, h('b', {}, appleChoice.name), h('small', {}, ` ${appleChoice.genre || 'artist'} · confirmed`)),
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => { appleChoice = null; renderAppleChoice(); } }, 'CLEAR')));
  } else box.replaceChildren();
}

$('.apple-search', personForm).addEventListener('click', async () => {
  const term = personForm.appleTerm.value.trim() || personForm.name.value.trim();
  const box = $('.apple-results', personForm);
  if (!term) return toast('Enter an artist name first');
  box.replaceChildren(h('p', { class: 'sub' }, 'Searching Apple Music…'));
  try {
    const { results } = await api(`/api/apple-music/search?term=${encodeURIComponent(term)}`);
    box.replaceChildren(...(results.length
      ? results.map((r) => h('div', { class: 'apple-pick', role: 'listitem' },
          h('span', {}, h('b', {}, r.name), h('small', {}, ` ${r.genre || 'artist'}`)),
          h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'open'),
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => { appleChoice = { ...r, confirmed: true }; renderAppleChoice(); } }, 'CONFIRM')))
      : [h('p', { class: 'sub' }, 'No Apple Music artist found.')]));
  } catch (err) {
    box.replaceChildren(h('p', { class: 'error' }, err.message));
  }
});

function openPersonDialog(p) {
  editingPerson = p || null;
  appleChoice = undefined;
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
    personForm.primaryContact.value = p.primaryContact || '';
    personForm.instagram.value = p.instagram || '';
  }
  $('.apple-results', personForm).replaceChildren(
    p && p.appleMusic ? h('div', { class: 'apple-pick on' }, h('span', {}, h('b', {}, p.appleMusic.name), h('small', {}, ' current Apple Music link'))) : '',
  );
  personDialog.showModal();
  personForm.name.focus();
}

submitWith(personForm, async (body) => {
  const { appleTerm, ...rest } = body;
  const payload = { ...rest, parentId: rest.parentId || null, ...(appleChoice !== undefined ? { appleMusic: appleChoice } : {}) };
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
  importReads = [];
  $('.import-preview', importForm).replaceChildren();
  $('.import-status', importForm).textContent = '';
  $('.error', importForm).textContent = '';
  importDialog.showModal();
});
let importReads = [];
importForm.files.addEventListener('change', async () => {
  const preview = $('.import-preview', importForm);
  const err = $('.error', importForm);
  err.textContent = '';
  $('.import-status', importForm).textContent = '';
  importReads = [];
  preview.replaceChildren();
  for (const f of importForm.files.files) {
    try {
      const r = await readPeopleFile(f);
      importReads.push(r);
      preview.append(h('li', {}, h('b', {}, f.name), h('span', { class: 'chip' }, r.kind), h('small', {}, r.summary)));
    } catch (ex) {
      preview.append(h('li', { class: 'bad' }, h('b', {}, f.name), h('small', {}, ex.message)));
    }
  }
});

importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('.error', importForm);
  const status = $('.import-status', importForm);
  err.textContent = '';
  if (!importReads.length) { err.textContent = 'Pick a file that can be imported.'; return; }
  try {
    const done = [];
    for (const r of importReads) {
      status.className = 'import-status link-status';
      status.textContent = `Importing ${r.kind}…`;
      const res = await api('/api/people/import', { method: 'POST', body: { files: [r.file], mode: r.mode, label: r.kind } });
      done.push(res.mode === 'seed'
        ? `${r.kind}: ${res.created} new, ${res.unchanged} already there (left as they are)`
        : `${r.kind}: ${res.created} new, ${res.updated} updated${res.skipped ? `, ${res.skipped} skipped (no name)` : ''}`);
    }
    status.className = 'import-status link-status ok';
    status.textContent = `✓ ${done.join(' · ')} — backup saved first (BACKUPS)`;
    importReads = [];
    await refresh();
  } catch (ex) {
    status.textContent = '';
    err.textContent = ex.message;
  }
});

// versioned PEOPLE backups (admins)
async function openBackups() {
  const box = h('div', { class: 'backups' }, h('p', { class: 'sub' }, 'Loading…'));
  const render = async () => {
    let data;
    try {
      data = await api('/api/people/backups');
    } catch (err) {
      box.replaceChildren(h('p', { class: 'error' }, err.message));
      return;
    }
    box.replaceChildren(
      data.backups.length
        ? h('ul', { class: 'backup-list' }, data.backups.map((b) => h('li', {},
            h('div', {}, h('b', {}, new Date(b.createdAt).toLocaleString()), h('small', {}, `${b.reason} · ${`${b.people} ${b.people === 1 ? 'person' : 'people'}`} · ${bytes(b.bytes)} · ${short(b.createdBy)}`)),
            h('a', { class: 'btn btn-small', href: `/api/people/backups/${b.id}`, download: '' }, 'DOWNLOAD'),
            h('button', { class: 'btn btn-small', type: 'button', onclick: async () => {
              if (!confirm(`Restore PEOPLE to ${new Date(b.createdAt).toLocaleString()} (${`${b.people} ${b.people === 1 ? 'person' : 'people'}`})?\n\nPeople added since then are archived, edits since then are undone, relationships are replaced. A backup of the current state is taken first, so you can undo this.`)) return;
              try {
                const r = await api(`/api/people/backups/${b.id}/restore`, { method: 'POST' });
                toast(`Restored: ${`${r.imported} ${r.imported === 1 ? 'person' : 'people'}`}`);
                await refresh();
                render();
              } catch (err) {
                toast(err.message);
              }
            } }, 'RESTORE'))))
        : h('p', { class: 'sub' }, 'No backups yet. One is taken automatically before every import and restore.'),
    );
  };
  openModal(h('div', {},
    h('h2', {}, 'PEOPLE BACKUPS'),
    h('p', { class: 'hint' }, 'Full copies of PEOPLE, including the private fields — admins only. The newest 30 are kept. Cloudflare also keeps a point-in-time copy of the whole database (D1 Time Travel).'),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-small btn-primary', type: 'button', onclick: async () => {
        try {
          await api('/api/people/backups', { method: 'POST' });
          toast('Backup saved');
          render();
        } catch (err) {
          toast(err.message);
        }
      } }, 'BACK UP NOW'),
      h('a', { class: 'btn btn-small', href: '/api/people/export', download: '' }, 'EXPORT JSON')),
    box,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'CLOSE'))));
  render();
}
$('#people-backups').addEventListener('click', openBackups);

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
$('#search').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || state.view === 'people') return;
  const intent = discoveryIntent(state.query, typeOfView());
  const first = visibleItems()[0];
  if (!first || (intent && !intent.play && !e.metaKey)) return;
  e.preventDefault();
  if (state.view === 'beats') playBeat(first, visibleItems());
  else if (first.latestVersion) playSong(first, visibleItems().filter((x) => x.latestVersion));
});

// ---------- this device: shared (studio) or my computer ----------

const logoutNow = () => { location.href = '/api/logout'; };

function deviceText(sess) {
  return sess.trusted
    ? `My computer — you stay signed in for ${sess.trustedDays} days.`
    : `Shared / studio computer — you are signed out after ${sess.idleMinutes} min without activity, or when the browser closes.`;
}

async function setDevice(trusted) {
  const res = await api('/api/session', { method: 'POST', body: { trusted } });
  state.me.session = res.session;
  deviceIdle();
  toast(trusted ? 'This computer stays signed in' : 'Shared computer: short session');
  return res.session;
}

function askDevice() {
  const box = h('div', { class: 'send-form device-ask' },
    h('h2', {}, 'IS THIS YOUR COMPUTER?'),
    h('p', { class: 'hint' }, 'On a studio or shared computer octoVerse signs you out by itself, so nobody gets in after you leave.'),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn', type: 'button', onclick: async () => { await setDevice(false); modal.close(); } }, 'SHARED / STUDIO'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => { await setDevice(true); modal.close(); } }, 'MY COMPUTER')),
    h('p', { class: 'hint small' }, 'Shared: signed out after 1 hour idle or when the browser closes. My computer: signed in for 30 days. You can change it under your name.'));
  openModal(box);
  // Closing the question without answering keeps the safe choice.
  modal.addEventListener('close', () => { if (!state.me.session.asked) setDevice(false).catch(() => {}); }, { once: true });
}

// Where I'm signed in, with remote sign-out (admins: everyone's devices).
async function openDevices(all = false) {
  let data;
  try {
    data = await api(`/api/devices${all ? '?all=1' : ''}`);
  } catch (err) {
    return toast(err.message);
  }
  const row = (d) => h('li', { class: d.current ? 'current' : '' },
    h('div', { class: 'dev-main' },
      h('b', {}, d.label || 'Browser'),
      d.current ? h('span', { class: 'chip' }, 'this one') : null,
      h('span', { class: 'chip' }, d.trusted ? 'my computer' : 'shared'),
      all ? h('span', { class: 'sub' }, ` ${d.name}`) : null),
    h('small', { class: 'sub' }, [d.place, `signed in ${ago(d.since)}`, `active ${ago(d.lastSeen)}`].filter(Boolean).join(' · ')),
    d.current
      ? h('a', { class: 'btn btn-small', href: '/api/logout' }, 'LOG OUT')
      : h('button', { class: 'btn btn-small', type: 'button', onclick: async () => {
          if (!confirm(`Sign out ${d.label}${all ? ` (${d.name})` : ''}? It will need a new email code.`)) return;
          try {
            await api(`/api/devices/${d.id}`, { method: 'DELETE' });
            toast('Signed out');
            openDevices(all);
          } catch (err) {
            toast(err.message);
          }
        } }, 'SIGN OUT'));
  const others = data.devices.filter((d) => !d.current && d.member === state.me.email);
  openModal(h('div', { class: 'send-form devices' },
    h('h2', {}, all ? 'EVERYONE’S DEVICES' : 'YOUR DEVICES'),
    h('p', { class: 'hint' }, 'Where octoVerse is signed in right now. Forgot to log out at a studio? Sign that computer out from here.'),
    h('ul', { class: 'sr-list' }, data.devices.length ? data.devices.map(row) : [h('li', { class: 'sub' }, 'No devices.')]),
    h('div', { class: 'row-actions' },
      isAdmin() ? h('button', { class: 'btn', type: 'button', onclick: () => openDevices(!all) }, all ? 'ONLY MINE' : 'EVERYONE') : null,
      !all && others.length ? h('button', { class: 'btn', type: 'button', onclick: async () => {
        if (!confirm(`Sign out your ${others.length} other device${others.length === 1 ? '' : 's'}?`)) return;
        await api('/api/devices/others', { method: 'DELETE' });
        toast('Signed out everywhere else');
        openDevices(false);
      } }, 'SIGN OUT EVERYWHERE ELSE') : null,
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => modal.close() }, 'DONE'))));
}

// On a shared computer, an open page left alone signs itself out too.
let idleTimer = null;
let lastActive = Date.now();
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  window.addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true, capture: true });
}
function deviceIdle() {
  clearInterval(idleTimer);
  const sess = state.me && state.me.session;
  if (!sess || sess.trusted) return;
  idleTimer = setInterval(() => {
    // Music playing counts as being here.
    if (state.playing && !audio.paused) lastActive = Date.now();
    if (Date.now() - lastActive > sess.idleMinutes * 60000) logoutNow();
  }, 30000);
}

(async function boot() {
  try {
    const me = await api('/api/me');
    state.me = me;
    $('#me').textContent = `${me.name}${me.role === 'admin' ? ' · admin' : me.gvng ? '' : ' · guest'}`;
    $('#me').title = `${me.email} — click to change your name`;
    $('#manage-tags').hidden = me.role !== 'admin';
    $('#devices').addEventListener('click', () => { closeAccountMenu(); openDevices(); });
    $('#avatar').textContent = (me.name || me.email || '?').trim().charAt(0).toUpperCase();
    if (me.session) {
      deviceIdle();
      if (!me.session.asked) askDevice();
    }
    for (const el of document.querySelectorAll('.tags-hint')) {
      el.textContent = me.role === 'admin' ? 'New tag names are created automatically.' : 'Use existing tags. Ask an admin to create new ones.';
    }
  } catch {
    /* api() reloads on 401 */
  }
  setView(location.hash.slice(1) || 'beats');
  showActivity();
  gvngConnect();
  setInterval(() => {
    if (!state.selected) showActivity();
    refresh().catch(() => {});
  }, 60000);
})();

// ---------- account menu ----------

function closeAccountMenu() {
  $('#account-menu').hidden = true;
  $('#avatar').setAttribute('aria-expanded', 'false');
}
$('#avatar').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = $('#account-menu').hidden;
  $('#account-menu').hidden = !open;
  $('#avatar').setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (e) => { if (!e.target.closest('.account')) closeAccountMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAccountMenu(); });
$('#me').addEventListener('click', closeAccountMenu);

// Sheet "Done" bar (phones). Inserted once, outside #side's content.
(() => {
  const bar = h('div', { class: 'sheet-bar' },
    h('span', { class: 'sheet-grip', 'aria-hidden': 'true' }),
    h('button', { type: 'button', class: 'sheet-done', onclick: () => closeSide() }, 'Done'));
  $('#side').before(bar);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('sheet-open')) closeSide(); });
  window.addEventListener('hashchange', closeSheet);
})();
