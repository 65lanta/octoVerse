// Beat versions: the beat's link is the Original, alternates are extra links
// with their own sends, plays and public player.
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

function makeEnv(email = 'obi@octogvng.test') {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  return { db, DB: d1(db), ASSETS: { fetch: async () => new Response('') }, DEV_USER_EMAIL: email, ADMIN_EMAILS: 'obi@octogvng.test' };
}

let upstream = [];
globalThis.fetch = async (url) => {
  upstream.push(String(url));
  const name = decodeURIComponent(String(url).match(/\/([^/?]+\.wav)/)?.[1] || 'x.wav');
  const res = new Response('RIFF', { status: 206, headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-3/1000', 'content-length': '4', 'content-disposition': `attachment; filename="${name}"` } });
  Object.defineProperty(res, 'url', { value: String(url) });
  return res;
};

const call = (env, path, opts = {}) =>
  worker.fetch(
    new Request(`http://localhost:8787${path}`, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    env,
  );

const ORIGINAL = 'https://www.dropbox.com/scl/fi/aaa111/Hellcat.wav?rlkey=k1&dl=0';
const ALT = 'https://www.dropbox.com/scl/fi/bbb222/Hellcat%20alt.wav?rlkey=k2&dl=0';

test('alternates: add, list, send, public player, plays, rename, remove', async () => {
  const env = makeEnv();
  let res = await call(env, '/api/beats', { method: 'POST', body: { link: ORIGINAL, producer: '65lanta' } });
  const { beat } = await res.json();

  res = await call(env, `/api/beats/${beat.id}/versions`, { method: 'POST', body: { link: ORIGINAL } });
  assert.equal(res.status, 409, 'the Original link is not an alternate');

  res = await call(env, `/api/beats/${beat.id}/versions`, { method: 'POST', body: { link: ALT, notes: 'no 808' } });
  assert.equal(res.status, 201);
  const { version } = await res.json();
  assert.equal(version.label, 'Alt 1');
  assert.equal(version.kind, 'alternate');
  assert.equal(version.notes, 'no 808');
  assert.equal(version.sourceUrl, undefined, 'source link never reaches the browser');

  res = await call(env, `/api/beats/${beat.id}/versions`, { method: 'POST', body: { link: ALT } });
  assert.equal(res.status, 409, 'same alternate twice is refused');

  res = await call(env, '/api/beats');
  assert.equal((await res.json()).beats[0].alternates, 1);

  // Sends: one for the Original, one for the alternate.
  res = await call(env, `/api/beats/${beat.id}/sends`, { method: 'POST', body: { recipient: 'Raq' } });
  const orig = (await res.json()).send;
  res = await call(env, `/api/beat-versions/${version.id}/sends`, { method: 'POST', body: { recipient: 'Lil Top', allowDownload: true } });
  assert.equal(res.status, 201);
  const alt = (await res.json()).send;
  assert.equal(alt.beatId, beat.id);
  assert.equal(alt.beatVersionId, version.id);

  // The public player plays the alternate's file, labelled with its name.
  const token = alt.link.split('/b/')[1];
  res = await call(env, `/api/public/sends/${token}`);
  const info = await res.json();
  assert.equal(info.type, 'beat');
  assert.equal(info.version, 'Alt 1');
  upstream = [];
  res = await call(env, `/api/public/sends/${token}/stream`);
  assert.ok(upstream.some((u) => u.includes('bbb222')), 'streams the alternate, not the Original');
  res = await call(env, `/api/public/sends/${orig.link.split('/b/')[1]}/stream`);
  assert.ok(upstream.some((u) => u.includes('aaa111')));
  res = await call(env, `/api/public/sends/${token}/events`, { method: 'POST', body: { kind: 'play', listenId: 'listen-123' } });
  assert.equal(res.status, 204);
  assert.equal(env.db.prepare('SELECT beat_version_id FROM events WHERE send_id = ?').get(alt.id).beat_version_id, version.id);

  // Member play on the alternate, then the detail splits Original and Alt.
  res = await call(env, `/api/beat-versions/${version.id}/events`, { method: 'POST', body: { kind: 'play' } });
  assert.equal(res.status, 200);
  res = await call(env, `/api/beats/${beat.id}`);
  const detail = await res.json();
  assert.deepEqual(detail.sends.map((s) => s.recipient), ['Raq']);
  assert.equal(detail.memberPlays.length, 0);
  assert.equal(detail.alternates.length, 1);
  assert.deepEqual(detail.alternates[0].sends.map((s) => s.recipient), ['Lil Top']);
  assert.equal(detail.alternates[0].sends[0].plays, 1);
  assert.equal(detail.alternates[0].memberPlays[0].plays, 1);

  // Activity shows the alternate's name.
  res = await call(env, '/api/activity');
  assert.ok((await res.json()).events.some((e) => e.versionLabel === 'Alt 1'));

  // Member stream of the alternate.
  upstream = [];
  res = await call(env, `/api/beat-versions/${version.id}/stream`);
  assert.ok(upstream.some((u) => u.includes('bbb222')));

  res = await call(env, `/api/beat-versions/${version.id}`, { method: 'PATCH', body: { label: 'No 808' } });
  assert.equal((await res.json()).version.label, 'No 808');
  res = await call(env, `/api/beat-versions/${version.id}`, { method: 'PATCH', body: { label: '' } });
  assert.equal(res.status, 400);

  // Removing the alternate kills its links but not the Original's.
  res = await call(env, `/api/beat-versions/${version.id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  res = await call(env, `/api/public/sends/${token}`);
  assert.equal(res.status, 404);
  res = await call(env, `/api/public/sends/${orig.link.split('/b/')[1]}`);
  assert.equal(res.status, 200);
  res = await call(env, `/api/beats/${beat.id}`);
  assert.equal((await res.json()).alternates.length, 0);
  res = await call(env, `/api/beat-versions/${version.id}/stream`);
  assert.equal(res.status, 404);
});

test('archiving a beat retires its alternates and their links', async () => {
  const env = makeEnv();
  const { beat } = await (await call(env, '/api/beats', { method: 'POST', body: { link: ORIGINAL } })).json();
  const { version } = await (await call(env, `/api/beats/${beat.id}/versions`, { method: 'POST', body: { link: ALT, label: 'Clean' } })).json();
  assert.equal(version.label, 'Clean');
  const { send } = await (await call(env, `/api/beat-versions/${version.id}/sends`, { method: 'POST', body: { recipient: 'X' } })).json();
  await call(env, `/api/beats/${beat.id}`, { method: 'DELETE' });
  assert.equal((await call(env, `/api/public/sends/${send.link.split('/b/')[1]}`)).status, 404);
  assert.equal((await call(env, `/api/beat-versions/${version.id}/sends`, { method: 'POST', body: { recipient: 'Y' } })).status, 404);
});
