// Library parity with the local app: credits, categories, projects, shared
// order, notes on beats, member downloads, Apple Music lookup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';

function d1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of ['0001_init.sql', '0002_tags.sql', '0003_music_people.sql', '0004_library_parity.sql', '0005_gvng.sql', '0006_people_parity.sql', '0007_beat_versions.sql', '0008_studio_bridge.sql', '0009_send_review_voice_notes.sql', '0010_pcloud.sql', '0011_devices.sql']) {
    db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const assets = { fetch: async () => new Response('asset', { headers: { 'content-type': 'text/html' } }) };
  return { DB: d1(db), ASSETS: assets, DEV_USER_EMAIL: 'obi@octogvng.test', ADMIN_EMAILS: 'obi@octogvng.test' };
}

let itunes = { results: [] };
globalThis.fetch = async (url) => {
  if (String(url).startsWith('https://itunes.apple.com/')) return Response.json(itunes);
  const res = new Response('RIFF', {
    status: 206,
    headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-3/40000000', 'content-length': '4' },
  });
  Object.defineProperty(res, 'url', { value: 'https://uc1.dl.dropboxusercontent.com/cd/0/get/x' });
  return res;
};

const link = (name) => `https://www.dropbox.com/scl/fi/${name}/${name}.wav?rlkey=k&dl=0`;
const call = async (env, path, opts = {}) => {
  const res = await worker.fetch(
    new Request(`http://localhost:8787${path}`, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    env,
  );
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : null };
};

test('credits: song inherits the linked beat until set by hand, and can go back', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/beats', { method: 'POST', body: { link: link('Hellcat'), producer: '65lanta', additionalProducers: 'Kiebii, Slice', targetArtist: 'Raq Baby' } });
  const beat = r.data.beat;
  assert.deepEqual(beat.additionalProducers, ['Kiebii', 'Slice']);
  assert.equal(beat.targetArtist, 'Raq Baby');
  assert.equal(beat.format, 'wav');

  r = await call(env, '/api/songs', { method: 'POST', body: { title: 'Night Drive', beatId: beat.id, bpm: 142, key: 'F# min' } });
  let song = r.data.song;
  assert.deepEqual(song.credits, { mainProducer: '65lanta', additionalProducers: ['Kiebii', 'Slice'], source: 'linked-beat' });
  assert.deepEqual([song.bpm, song.key], [142, 'F# min']);

  r = await call(env, `/api/songs/${song.id}`, { method: 'PATCH', body: { mainProducer: 'Procision', additionalProducers: ['Melo Mason'] } });
  song = r.data.song;
  assert.deepEqual(song.credits, { mainProducer: 'Procision', additionalProducers: ['Melo Mason'], source: 'manual' });
  r = await call(env, `/api/songs/${song.id}`, { method: 'PATCH', body: { status: 'done' } });
  assert.equal(r.data.song.credits.source, 'manual', 'other edits keep manual credits');
  r = await call(env, `/api/songs/${song.id}`, { method: 'PATCH', body: { credits: 'linked' } });
  assert.equal(r.data.song.credits.mainProducer, '65lanta');

  r = await call(env, '/api/songs', { method: 'POST', body: { title: 'Solo', mainProducer: 'Obi' } });
  assert.deepEqual(r.data.song.credits, { mainProducer: 'Obi', additionalProducers: [], source: 'manual' });
});

test('categories: override, validation, reset to automatic', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/beats', { method: 'POST', body: { link: link('Hellcat') } });
  const beat = r.data.beat;
  assert.equal(beat.categories, null, 'no override means automatic analysis');
  r = await call(env, `/api/beats/${beat.id}/categories`, { method: 'PUT', body: { classification: 'loud' } });
  assert.equal(r.status, 400);
  r = await call(env, `/api/beats/${beat.id}/categories`, { method: 'PUT', body: { classification: 'turnt', genre: 'Trap, Rage', mood: ['Dark'], vibe: [] } });
  assert.deepEqual(r.data.categories, { classification: 'Turnt', genre: ['Trap', 'Rage'], mood: ['Dark'], vibe: [], source: 'user-override' });
  r = await call(env, '/api/beats');
  assert.equal(r.data.beats[0].categories.classification, 'Turnt');
  r = await call(env, `/api/beats/${beat.id}/categories`, { method: 'DELETE' });
  assert.equal(r.data.categories, null);

  r = await call(env, '/api/songs', { method: 'POST', body: { title: 'Song' } });
  r = await call(env, `/api/songs/${r.data.song.id}/categories`, { method: 'PUT', body: { classification: 'Melodic' } });
  assert.equal(r.data.categories.classification, 'Melodic');
});

test('projects: create, dedupe, assign songs and beats, archive (admin)', async () => {
  const env = makeEnv();
  const member = { ...env, DEV_USER_EMAIL: 'raq@octogvng.test' };
  let r = await call(member, '/api/projects', { method: 'POST', body: { name: 'Street Files', artist: 'Raq Baby' } });
  assert.equal(r.status, 201);
  const project = r.data.project;
  r = await call(member, '/api/projects', { method: 'POST', body: { name: 'street files', artist: 'raq baby' } });
  assert.equal(r.data.project.id, project.id, 'same name + artist reuses the project');

  r = await call(env, '/api/songs', { method: 'POST', body: { title: 'Back Outside', artist: 'Raq Baby', projectId: project.id } });
  const song = r.data.song;
  assert.equal(song.project, 'Street Files');
  r = await call(env, '/api/beats', { method: 'POST', body: { link: link('Hellcat') } });
  const beat = r.data.beat;
  r = await call(env, `/api/beats/${beat.id}`, { method: 'PATCH', body: { projectId: project.id } });
  assert.equal(r.data.beat.project, 'Street Files');
  assert.equal(r.data.beat.targetArtist, 'Raq Baby', "an artist's project targets the beat at that artist");
  r = await call(env, `/api/songs/${song.id}`, { method: 'PATCH', body: { projectId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' } });
  assert.equal(r.status, 400);

  r = await call(env, '/api/projects');
  assert.deepEqual(r.data.projects.map((p) => [p.name, p.songs, p.beats]), [['Street Files', 1, 1]]);

  r = await call(member, `/api/projects/${project.id}`, { method: 'DELETE' });
  assert.equal(r.status, 403);
  r = await call(env, `/api/projects/${project.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  r = await call(env, `/api/songs/${song.id}`);
  assert.equal(r.data.song.project, null);
});

test('shared manual order for beats and songs', async () => {
  const env = makeEnv();
  const ids = [];
  for (const n of ['A', 'B', 'C']) ids.push((await call(env, '/api/beats', { method: 'POST', body: { link: link(n) } })).data.beat.id);
  let r = await call(env, '/api/order', { method: 'PUT', body: { type: 'beat', ids: [ids[2], ids[0], ids[1]] } });
  assert.equal(r.data.ordered, 3);
  r = await call(env, '/api/beats');
  assert.deepEqual(r.data.beats.map((b) => b.title), ['C', 'A', 'B']);
  r = await call(env, '/api/order', { method: 'PUT', body: { type: 'people', ids } });
  assert.equal(r.status, 400);
});

test('notes on beats, member download, Apple Music lookup, artist links', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/beats', { method: 'POST', body: { link: link('Hellcat') } });
  const beat = r.data.beat;
  r = await call(env, `/api/beats/${beat.id}/comments`, { method: 'POST', body: { body: 'save for Raq', atSeconds: 30 } });
  assert.equal(r.status, 201);
  r = await call(env, `/api/beats/${beat.id}`);
  assert.deepEqual(r.data.comments.map((c) => c.body), ['save for Raq']);
  r = await call(env, '/api/beats');
  assert.equal(r.data.beats[0].comments, 1);

  r = await call(env, `/api/beats/${beat.id}/stream?download=1`);
  assert.match(r.headers.get('content-disposition'), /^attachment/);

  itunes = {
    results: [
      { artistId: 123, artistName: 'Raq Baby', artistLinkUrl: 'https://music.apple.com/us/artist/raq-baby/123', primaryGenreName: 'Hip-Hop/Rap' },
      { artistId: 9, artistName: 'Evil', artistLinkUrl: 'https://evil.example/x' },
    ],
  };
  r = await call(env, '/api/apple-music/search?term=raq');
  assert.deepEqual(r.data.results.map((x) => x.name), ['Raq Baby'], 'only Apple URLs pass');
  const pick = r.data.results[0];

  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Raq Baby', roles: 'artist', instagram: 'instagram.com/raqbaby', appleMusic: pick } });
  assert.equal(r.status, 400, 'Apple Music result must be confirmed');
  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Raq Baby', roles: 'artist', instagram: 'https://www.instagram.com/raqbaby/', appleMusic: { ...pick, confirmed: true } } });
  assert.equal(r.status, 201);
  assert.equal(r.data.person.instagram, '@raqbaby');
  assert.equal(r.data.person.appleMusic.url, 'https://music.apple.com/us/artist/raq-baby/123');
  r = await call(env, `/api/people/${r.data.person.id}`, { method: 'PATCH', body: { instagram: 'not a handle!' } });
  assert.equal(r.status, 400);
});

test('migration 0004 turns free-text song projects into project rows', () => {
  const db = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_tags.sql', '0003_music_people.sql']) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  const ins = db.prepare("INSERT INTO songs (id, title, artist, project, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'x', 't', 't')");
  ins.run('s1', 'One', 'Raq', 'Tape');
  ins.run('s2', 'Two', 'raq', 'tape');
  ins.run('s3', 'Three', 'Bally', 'Tape');
  ins.run('s4', 'Four', 'Bally', null);
  db.exec("INSERT INTO comments (id, song_id, member, body, created_at) VALUES ('c1', 's1', 'm', 'hi', 't')");
  db.exec(readFileSync(new URL('../migrations/0004_library_parity.sql', import.meta.url), 'utf8'));
  const rows = db.prepare('SELECT s.id, p.name, p.artist FROM songs s LEFT JOIN projects p ON p.id = s.project_id ORDER BY s.id').all();
  assert.equal(rows[0].name, 'Tape');
  assert.equal(rows[1].name, 'Tape', 'case-insensitive match lands on the same project');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projects').get().n, 2, 'one per (name, artist)');
  assert.equal(rows[3].name, null);
  assert.equal(db.prepare('SELECT body FROM comments').get().body, 'hi');
});
