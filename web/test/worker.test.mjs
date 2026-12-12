// End-to-end through the Worker's fetch handler, on a real SQLite database
// built from the D1 migration, with the cloud (Dropbox) mocked.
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

const MIGRATIONS = ['0001_init.sql', '0002_tags.sql', '0003_music_people.sql', '0004_library_parity.sql', '0005_gvng.sql', '0006_people_parity.sql', '0007_beat_versions.sql', '0008_studio_bridge.sql', '0009_send_review_voice_notes.sql', '0010_pcloud.sql', '0011_devices.sql'];

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  const assets = {
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      return new Response(`asset:${p}`, { headers: { 'content-type': p.endsWith('.html') || !/\.[a-z0-9]+$/.test(p) ? 'text/html' : 'text/plain' } });
    },
  };
  return { DB: d1(db), ASSETS: assets, DEV_USER_EMAIL: 'obi@octogvng.test', ADMIN_EMAILS: 'Obi@octogvng.test, 65@octogvng.test' };
}

const LINK = 'https://www.dropbox.com/scl/fi/abc123/Hellcat.wav?rlkey=k1&dl=0';
let upstreamCalls = [];
globalThis.fetch = async (url, init = {}) => {
  upstreamCalls.push({ url: String(url), range: init.headers && new Headers(init.headers).get('range') });
  const res = new Response('RIFF', {
    status: 206,
    headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-3/50000000', 'content-length': '4' },
  });
  Object.defineProperty(res, 'url', { value: 'https://uc9.dl.dropboxusercontent.com/cd/0/get/x' });
  return res;
};

const call = (env, path, opts = {}) =>
  worker.fetch(
    new Request(`http://localhost:8787${path}`, {
      method: opts.method || 'GET',
      headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    env,
  );

test('full flow: add beat, send link, recipient listens, stats, revoke', async () => {
  const env = makeEnv();

  let res = await call(env, '/api/links/check', { method: 'POST', body: { link: LINK } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { kind: 'dropbox', filename: 'Hellcat.wav', size: 50000000, type: 'audio/wav' });

  res = await call(env, '/api/beats', { method: 'POST', body: { link: LINK, producer: '65lanta', bpm: '142', key: 'F# min', tags: 'Dark, drill, dark' } });
  assert.equal(res.status, 201);
  const { beat } = await res.json();
  assert.equal(beat.title, 'Hellcat');
  assert.deepEqual(beat.tags, ['dark', 'drill']);
  assert.equal(beat.bpm, 142);
  assert.equal(beat.addedBy, 'obi@octogvng.test');
  assert.equal(beat.sourceUrl, undefined, 'source link is never sent to the browser');

  res = await call(env, '/api/beats', { method: 'POST', body: { link: LINK } });
  assert.equal(res.status, 409, 'same link twice is refused');

  res = await call(env, `/api/beats/${beat.id}/sends`, { method: 'POST', body: { recipient: 'Raq Baby', note: 'for the tape', allowDownload: false } });
  assert.equal(res.status, 201);
  const { send } = await res.json();
  const token = send.link.split('/b/')[1];
  assert.match(token, /^[A-Za-z0-9_-]{22}$/);

  // Recipient side: no login.
  const pub = { DB: env.DB, ASSETS: env.ASSETS };
  res = await call(pub, `/b/${token}`);
  assert.equal(await res.text(), 'asset:/p/player');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);

  res = await call(pub, `/api/public/sends/${token}`);
  const info = await res.json();
  assert.equal(info.title, 'Hellcat');
  assert.equal(info.allowDownload, false);
  assert.equal(JSON.stringify(info).includes('dropbox'), false, 'recipient never sees the cloud link');

  upstreamCalls = [];
  res = await call(pub, `/api/public/sends/${token}/stream`, { headers: { range: 'bytes=0-3' } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.match(res.headers.get('content-disposition'), /^inline/);
  assert.equal(upstreamCalls[0].range, 'bytes=0-3');

  res = await call(pub, `/api/public/sends/${token}/download`);
  assert.equal(res.status, 403, 'download blocked unless allowed');

  for (const ev of [
    { kind: 'open', listenId: 'listen-aaaa1' },
    { kind: 'play', listenId: 'listen-aaaa1', position: 0, duration: 180 },
    { kind: 'progress', listenId: 'listen-aaaa1', position: 90, duration: 180 },
    { kind: 'progress', listenId: 'listen-aaaa1', position: 135, duration: 180 },
  ]) {
    res = await call(pub, `/api/public/sends/${token}/events`, { method: 'POST', body: ev });
    assert.equal(res.status, 204);
  }
  res = await call(pub, `/api/public/sends/${token}/events`, { method: 'POST', body: { kind: 'download' } });
  assert.equal(res.status, 400, 'download cannot be faked through events');
  res = await call(pub, `/api/public/sends/${token}/events`, { method: 'POST', body: { kind: 'hack' } });
  assert.equal(res.status, 400);

  res = await call(env, `/api/beats/${beat.id}`);
  const detail = await res.json();
  const s = detail.sends[0];
  assert.equal(s.recipient, 'Raq Baby');
  assert.equal(s.opens, 1);
  assert.equal(s.plays, 1);
  assert.equal(s.maxProgress, 0.75);
  assert.equal(s.completions, 0);
  assert.ok(s.firstOpen && s.lastActivity);

  res = await call(env, '/api/activity');
  const { events } = await res.json();
  assert.deepEqual(events.map((e) => e.kind).sort(), ['open', 'play']);
  assert.equal(events[0].who, 'Raq Baby');

  res = await call(env, '/api/beats');
  const list = (await res.json()).beats;
  assert.equal(list[0].sends, 1);
  assert.ok(list[0].lastActivity);

  res = await call(env, `/api/sends/${s.id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  res = await call(pub, `/api/public/sends/${token}`);
  assert.equal(res.status, 404);
  res = await call(pub, `/b/${token}`);
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /text\/html/);
});

test('member routes need a login; public routes do not leak member data', async () => {
  const env = makeEnv();
  const anon = { DB: env.DB, ASSETS: env.ASSETS };
  for (const p of ['/api/beats', '/api/activity', '/api/me']) {
    const res = await call(anon, p);
    assert.equal(res.status, 401, p);
  }
  let res = await call(anon, '/');
  assert.equal(res.status, 401, 'app page needs login');
  res = await call(anon, '/p/player.js');
  assert.equal(res.status, 200, 'player assets are public');
  res = await call(anon, '/api/public/sends/short');
  assert.equal(res.status, 404);
  res = await call(anon, '/api/public/sends/aaaaaaaaaaaaaaaaaaaaaa/stream');
  assert.equal(res.status, 404);
});

test('edit and archive a beat; archived beats disappear and their links die', async () => {
  const env = makeEnv();
  let res = await call(env, '/api/beats', { method: 'POST', body: { link: LINK, title: 'Old name' } });
  const { beat } = await res.json();
  res = await call(env, `/api/beats/${beat.id}`, { method: 'PATCH', body: { title: 'New name', tags: ['melodic'] } });
  const updated = (await res.json()).beat;
  assert.equal(updated.title, 'New name');
  assert.deepEqual(updated.tags, ['melodic']);
  res = await call(env, `/api/beats/${beat.id}/sends`, { method: 'POST', body: { recipient: 'A&R' } });
  const token = (await res.json()).send.link.split('/b/')[1];
  res = await call(env, `/api/beats/${beat.id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  res = await call(env, '/api/beats');
  assert.equal((await res.json()).beats.length, 0);
  res = await call({ DB: env.DB, ASSETS: env.ASSETS }, `/api/public/sends/${token}`);
  assert.equal(res.status, 404);
  res = await call(env, '/api/beats', { method: 'POST', body: { link: LINK } });
  assert.equal(res.status, 201, 'an archived link can be added again');
});

test('tags: admins curate, members only apply existing ones', async () => {
  const admin = makeEnv();
  const member = { ...admin, DEV_USER_EMAIL: 'engineer@octogvng.test' };

  let res = await call(member, '/api/me');
  assert.equal((await res.json()).role, 'member');
  res = await call(admin, '/api/me');
  assert.equal((await res.json()).role, 'admin');

  res = await call(member, '/api/tags', { method: 'POST', body: { name: 'dark' } });
  assert.equal(res.status, 403, 'members cannot create tags');
  res = await call(admin, '/api/tags', { method: 'POST', body: { name: '  Dark ' } });
  assert.equal(res.status, 201);
  const dark = (await res.json()).tag;
  assert.equal(dark.name, 'dark');
  res = await call(admin, '/api/tags', { method: 'POST', body: { name: 'DARK' } });
  assert.equal(res.status, 409, 'tag names are unique, case-insensitive');

  res = await call(member, '/api/beats', { method: 'POST', body: { link: LINK, tags: 'dark, brand new' } });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /brand new/);
  res = await call(member, '/api/beats', { method: 'POST', body: { link: LINK, tags: 'dark' } });
  assert.equal(res.status, 201, 'members can apply existing tags');
  const b1 = (await res.json()).beat;
  assert.deepEqual(b1.tags, ['dark']);

  res = await call(admin, '/api/beats', { method: 'POST', body: { link: LINK.replace('abc123', 'def456'), tags: ['vault', 'Dark'] } });
  assert.equal(res.status, 201, 'admins create tags while tagging');
  const b2 = (await res.json()).beat;
  assert.deepEqual(b2.tags, ['dark', 'vault']);

  res = await call(member, `/api/beats/${b1.id}/tags`, { method: 'PUT', body: { tags: ['dark', 'vault'] } });
  assert.deepEqual((await res.json()).beat.tags, ['dark', 'vault']);
  res = await call(member, `/api/beats/${b1.id}`, { method: 'PATCH', body: { tags: [] } });
  assert.deepEqual((await res.json()).beat.tags, []);

  // Bulk: one tag on many beats.
  res = await call(admin, '/api/tags', { method: 'POST', body: { name: 'for raq' } });
  const forRaq = (await res.json()).tag;
  res = await call(member, `/api/tags/${forRaq.id}/beats`, { method: 'POST', body: { beatIds: [b1.id, b2.id], action: 'add' } });
  assert.equal(res.status, 403, 'bulk tagging is admin-only');
  res = await call(admin, `/api/tags/${forRaq.id}/beats`, { method: 'POST', body: { beatIds: [b1.id, b2.id, b2.id], action: 'add' } });
  assert.equal((await res.json()).changed, 2);
  res = await call(admin, '/api/beats');
  for (const b of (await res.json()).beats) assert.ok(b.tags.includes('for raq'), b.title);

  res = await call(admin, '/api/tags');
  const counts = Object.fromEntries((await res.json()).tags.map((t) => [t.name, t.count]));
  assert.deepEqual(counts, { dark: 1, 'for raq': 2, vault: 1 });

  res = await call(member, `/api/tags/${forRaq.id}`, { method: 'PATCH', body: { name: 'raq tape' } });
  assert.equal(res.status, 403);
  res = await call(admin, `/api/tags/${forRaq.id}`, { method: 'PATCH', body: { name: 'vault' } });
  assert.equal(res.status, 409);
  res = await call(admin, `/api/tags/${forRaq.id}`, { method: 'PATCH', body: { name: 'Raq Tape' } });
  assert.equal(res.status, 200);
  res = await call(admin, `/api/beats/${b2.id}`);
  assert.deepEqual((await res.json()).beat.tags, ['dark', 'raq tape', 'vault'], 'rename shows on every beat');

  res = await call(admin, `/api/tags/${forRaq.id}/beats`, { method: 'POST', body: { beatIds: [b2.id], action: 'remove' } });
  assert.equal((await res.json()).changed, 1);

  res = await call(member, `/api/tags/${dark.id}`, { method: 'DELETE' });
  assert.equal(res.status, 403);
  res = await call(admin, `/api/tags/${dark.id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  res = await call(admin, `/api/beats/${b2.id}`);
  assert.deepEqual((await res.json()).beat.tags, ['vault'], 'deleted tag disappears from beats');
});

test('migration 0002 moves free-text tags into the tag tables', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  const ins = db.prepare(
    "INSERT INTO beats (id, title, tags, source_kind, source_url, added_by, created_at, updated_at) VALUES (?, ?, ?, 'dropbox', ?, 'x', 't', 't')",
  );
  ins.run('b1', 'One', '["dark","Drill"]', 'u1');
  ins.run('b2', 'Two', '["dark"," "]', 'u2');
  ins.run('b3', 'Three', '[]', 'u3');
  db.exec(readFileSync(new URL('../migrations/0002_tags.sql', import.meta.url), 'utf8'));
  const rows = db.prepare('SELECT bt.beat_id, t.name FROM beat_tags bt JOIN tags t ON t.id = bt.tag_id ORDER BY 1, 2').all();
  assert.deepEqual(rows.map((r) => `${r.beat_id}:${r.name}`), ['b1:dark', 'b1:drill', 'b2:dark']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tags').get().n, 2);
  assert.throws(() => db.prepare('SELECT tags FROM beats').all(), /no such column/);
});
