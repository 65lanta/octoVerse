'use strict';
// Pure library logic ported from the local octoVerse 2.1.0 app (app/public/app.js):
// Octo automatic categories, producer names, ranked search, discovery intent,
// shortcut filters. Same rules, adapted to the web data shapes.

function uniqueNames(list) {
  const seen = new Set();
  const out = [];
  for (const x of list || []) {
    const v = String(x || '').trim();
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase());
      out.push(v);
    }
  }
  return out;
}

// type: 'beat' | 'song'
function autoAnalyzeCategories(item, type) {
  const text = `${item.title || ''} ${(item.tags || []).join(' ')} ${item.project || ''}`.toLowerCase();
  const bpm = Number(item.bpm) || 0;
  const key = String(item.key || '').toLowerCase();
  const melodicSignal = /melod|pain|soul|rain|reflect|acoustic/.test(text) || (bpm && bpm < 140);
  const turntSignal = /turnt|energy|hellcat|outside|street|rage/.test(text) || bpm >= 150;
  const classification = turntSignal && !melodicSignal ? 'Turnt' : 'Melodic';
  const genre = [];
  if (/trap|street|turnt|dark/.test(text) || bpm >= 140) genre.push('Trap');
  if (melodicSignal) genre.push('Melodic hip-hop');
  if (/demo|interface/.test(text)) genre.push('Demo');
  if (!genre.length) genre.push('Hip-hop');
  const mood = [];
  if (/dark|night|pain|minor|min\b/.test(`${text} ${key}`)) mood.push('Dark');
  if (/focus|drive|session/.test(text)) mood.push('Focused');
  if (turntSignal) mood.push('High energy');
  if (/melod|pain|rain/.test(text)) mood.push('Reflective');
  if (!mood.length) mood.push(classification === 'Turnt' ? 'High energy' : 'Focused');
  const vibe = [];
  if (/night|after hours|chrome|drive/.test(text)) vibe.push('Night drive');
  if (/street|outside|hellcat/.test(text)) vibe.push('Street');
  if (/tape|session|stack/.test(text)) vibe.push('Studio session');
  if (bpm >= 150) vibe.push('High energy');
  if (type === 'song' && /master|ready|done|released/.test(`${item.latestVersion?.kind || ''} ${item.status || ''}`.toLowerCase())) vibe.push('Release ready');
  if (!vibe.length) vibe.push('Focused playback');
  return { classification, genre: uniqueNames(genre), mood: uniqueNames(mood), vibe: uniqueNames(vibe), source: 'octo-auto' };
}

function itemCategories(item, type) {
  return item.categories || autoAnalyzeCategories(item, type);
}

function producerNames(item, type) {
  if (type === 'song') return uniqueNames([item.credits?.mainProducer, ...(item.credits?.additionalProducers || [])]).filter((x) => x !== 'Unassigned');
  return uniqueNames([item.producer, ...(item.additionalProducers || [])]);
}

function cleanSearch(value) {
  return String(value || '').toLowerCase().replace(/[“”"']/g, '').replace(/[^a-z0-9#]+/g, ' ').trim();
}

// "play me melodic beats", "show me turnt records"… → classification filter.
function discoveryIntent(query, type) {
  const q = cleanSearch(query);
  const classification = q.includes('melodic') ? 'Melodic' : q.includes('turnt') ? 'Turnt' : null;
  const noun = type === 'beat' ? 'beats' : 'records';
  const intent = classification && (/play me|show me|start with|give me|feed/.test(q) || q === `${classification.toLowerCase()} ${noun}` || q === `${classification.toLowerCase()} songs`);
  return intent ? { classification, play: /play me|start with|feed/.test(q) } : null;
}

function searchScore(item, type, query) {
  const q = cleanSearch(query);
  if (!q) return 1;
  const title = cleanSearch(item.title);
  const tokens = q.split(/\s+/).filter(Boolean);
  let score = 0;
  if (title === q) score = 10000;
  else if (title.startsWith(q)) score = 7500;
  else if (title.includes(q)) score = 6000;
  else if (tokens.length > 1 && tokens.every((t) => title.includes(t))) score = 5000;
  else if (tokens.some((t) => title.includes(t))) score = 3200;
  const identity = cleanSearch(type === 'song' ? `${item.title} ${item.artist || ''}` : `${item.title} ${producerNames(item, type).join(' ')}`);
  if (identity.includes(q)) score = Math.max(score, 1800);
  else if (tokens.every((t) => identity.includes(t))) score = Math.max(score, 1300);
  const c = itemCategories(item, type);
  const metadata = cleanSearch([
    ...producerNames(item, type), c.classification, ...c.genre, ...c.mood, ...c.vibe, item.bpm, item.key, item.project,
    item.targetArtist, item.sourceKind, item.format, item.status, item.latestVersion?.label, ...(item.tags || []),
  ].filter((x) => x !== null && x !== undefined).join(' '));
  if (metadata.includes(q)) score = Math.max(score, 700);
  else if (tokens.every((t) => metadata.includes(t))) score = Math.max(score, 450);
  return score;
}

// Shortcut filters, same grammar as the local app: "kind:value",
// "exclude-kind:value", "all".
function filterMatches(item, filter, type) {
  if (!filter || filter === 'all') return true;
  let [kind, ...rest] = filter.split(':');
  const value = rest.join(':').toLowerCase();
  const exclude = kind.startsWith('exclude-');
  if (exclude) kind = kind.slice(8);
  let matched;
  if (kind === 'producer') matched = producerNames(item, type).some((x) => x.toLowerCase() === value);
  else if (kind === 'classification') matched = itemCategories(item, type).classification.toLowerCase() === value;
  else if (['genre', 'mood', 'vibe'].includes(kind)) matched = itemCategories(item, type)[kind].some((x) => x.toLowerCase() === value);
  else matched = String(item[kind] || '').toLowerCase() === value;
  return exclude ? !matched : matched;
}

// Sidebar groups built from the data actually in the library.
function shortcutGroups(items, type) {
  const count = (values) => {
    const m = new Map();
    for (const v of values) if (v) m.set(v, (m.get(v) || 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }));
  };
  const cats = items.map((x) => itemCategories(x, type));
  const groups = [];
  if (type === 'song') {
    groups.push({ title: 'PROJECTS', items: count(items.map((x) => x.project)).map(([v, n]) => ({ filter: `project:${v}`, label: v, n })) });
    groups.push({ title: 'ARTISTS', items: count(items.map((x) => x.artist)).map(([v, n]) => ({ filter: `artist:${v}`, label: v, n })) });
  } else {
    groups.push({ title: 'FOR ARTIST', items: count(items.map((x) => x.targetArtist)).map(([v, n]) => ({ filter: `targetArtist:${v}`, label: `${v} beats`, n })) });
    groups.push({ title: 'PROJECTS', items: count(items.map((x) => x.project)).map(([v, n]) => ({ filter: `project:${v}`, label: v, n })) });
  }
  groups.push({ title: 'PRODUCERS', items: count(items.flatMap((x) => producerNames(x, type))).map(([v, n]) => ({ filter: `producer:${v}`, label: v, n })) });
  groups.push({
    title: 'TYPE',
    items: ['Melodic', 'Turnt'].flatMap((c) => [
      { filter: `classification:${c}`, label: `${c} · only`, n: cats.filter((x) => x.classification === c).length },
      { filter: `exclude-classification:${c}`, label: `${c} · exclude`, n: cats.filter((x) => x.classification !== c).length },
    ]),
  });
  for (const k of ['mood', 'genre', 'vibe']) {
    groups.push({ title: k.toUpperCase(), items: count(cats.flatMap((x) => x[k])).map(([v, n]) => ({ filter: `${k}:${v}`, label: v, n })) });
  }
  return groups.filter((g) => g.items.length);
}
