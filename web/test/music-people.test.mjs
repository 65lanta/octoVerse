// MUSIC (songs, versions, likes, comments) and PEOPLE (directory, import,
// sends to a person), end to end through the Worker on a real SQLite DB.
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
  return { DB: d1(db), ASSETS: assets, DEV_USER_EMAIL: 'obi@octogvng.test', ADMIN_EMAILS: 'obi@octogvng.test', db };
}

globalThis.fetch = async () => {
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
  return { status: res.status, data: type.includes('json') ? await res.json() : null };
};

test('songs: versions, link to a beat, tracked send per version, likes, comments', async () => {
  const env = makeEnv();
  const member = { ...env, DEV_USER_EMAIL: 'raq@octogvng.test' };

  let r = await call(env, '/api/beats', { method: 'POST', body: { link: link('Hellcat') } });
  const beat = r.data.beat;

  r = await call(env, '/api/songs', {
    method: 'POST',
    body: { artist: 'Raq Baby', beatId: beat.id, status: 'mixing', link: link('Night_Drive_rough'), kind: 'rough', tags: 'single' },
  });
  assert.equal(r.status, 201);
  const song = r.data.song;
  assert.equal(song.title, 'Night_Drive_rough', 'title falls back to the file name');
  assert.equal(song.beatTitle, 'Hellcat');
  assert.equal(song.status, 'mixing');
  assert.equal(song.versions, 1);
  assert.deepEqual(song.tags, ['single']);
  assert.equal(song.latestVersion.label, 'v1');

  r = await call(env, `/api/songs/${song.id}`, { method: 'PATCH', body: { title: 'Night Drive', status: 'nonsense' } });
  assert.equal(r.data.song.title, 'Night Drive');
  assert.equal(r.data.song.status, 'mixing', 'unknown status keeps the old one');

  r = await call(member, `/api/songs/${song.id}/versions`, { method: 'POST', body: { link: link('Night_Drive_mix2'), kind: 'mix' } });
  assert.equal(r.status, 201);
  const v2 = r.data.version;
  assert.equal(v2.label, 'v2');
  assert.equal(v2.addedBy, 'raq@octogvng.test');
  r = await call(member, `/api/songs/${song.id}/versions`, { method: 'POST', body: { link: link('Night_Drive_mix2') } });
  assert.equal(r.status, 409);

  r = await call(env, `/api/versions/${v2.id}/sends`, { method: 'POST', body: { recipient: 'Label A&R', allowDownload: true } });
  assert.equal(r.status, 201);
  const token = r.data.send.link.split('/b/')[1];
  r = await call({ DB: env.DB, ASSETS: env.ASSETS }, `/api/public/sends/${token}`);
  assert.deepEqual(
    { type: r.data.type, title: r.data.title, producer: r.data.producer, version: r.data.version },
    { type: 'song', title: 'Night Drive', producer: 'Raq Baby', version: 'v2' },
  );
  for (const kind of ['open', 'play']) {
    r = await call({ DB: env.DB, ASSETS: env.ASSETS }, `/api/public/sends/${token}/events`, { method: 'POST', body: { kind, listenId: 'listen-xyz1' } });
    assert.equal(r.status, 204);
  }
  r = await call({ DB: env.DB, ASSETS: env.ASSETS }, `/api/public/sends/${token}/download`);
  assert.equal(r.status, 206);

  r = await call(member, `/api/songs/${song.id}/like`, { method: 'POST' });
  r = await call(env, `/api/songs/${song.id}/like`, { method: 'POST' });
  r = await call(env, `/api/songs/${song.id}/like`, { method: 'POST' });
  r = await call(member, `/api/songs/${song.id}/comments`, { method: 'POST', body: { body: 'hook hits at 0:45', versionId: v2.id, atSeconds: 45 } });
  assert.equal(r.status, 201);
  const comment = r.data.comment;
  r = await call(member, `/api/songs/${song.id}/comments`, { method: 'POST', body: { body: '  ' } });
  assert.equal(r.status, 400);

  r = await call(env, `/api/songs/${song.id}`);
  const d = r.data;
  assert.equal(d.song.likes, 2, 'one like per member');
  assert.equal(d.song.liked, true);
  assert.equal(d.versions.length, 2);
  assert.equal(d.versions[0].id, v2.id, 'newest version first');
  const s = d.versions[0].sends[0];
  assert.deepEqual([s.opens, s.plays, s.downloads], [1, 1, 1]);
  assert.equal(d.comments[0].body, 'hook hits at 0:45');
  assert.equal(d.comments[0].canDelete, true, 'admins can delete any comment');

  r = await call(env, '/api/activity');
  assert.ok(r.data.events.some((e) => e.songId === song.id && e.versionLabel === 'v2' && e.who === 'Label A&R'));

  r = await call(env, `/api/beats/${beat.id}`);
  assert.deepEqual(r.data.songs.map((x) => x.title), ['Night Drive'], 'beat shows the songs made on it');

  // Bulk tag songs and beats together.
  r = await call(env, '/api/tags', { method: 'POST', body: { name: 'q1 pitch' } });
  const tag = r.data.tag;
  r = await call(env, `/api/tags/${tag.id}/items`, { method: 'POST', body: { beatIds: [beat.id], songIds: [song.id], action: 'add' } });
  assert.equal(r.data.changed, 2);
  r = await call(env, '/api/tags');
  const t = r.data.tags.find((x) => x.name === 'q1 pitch');
  assert.deepEqual([t.beats, t.songs, t.count], [1, 1, 2]);

  // Comments: only the author or an admin deletes.
  const other = { ...env, DEV_USER_EMAIL: 'someone@octogvng.test' };
  r = await call(other, `/api/comments/${comment.id}`, { method: 'DELETE' });
  assert.equal(r.status, 403);
  r = await call(member, `/api/comments/${comment.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);

  // Archiving a version kills its links; archiving the song hides it.
  r = await call(env, `/api/versions/${v2.id}`, { method: 'DELETE' });
  r = await call({ DB: env.DB, ASSETS: env.ASSETS }, `/api/public/sends/${token}`);
  assert.equal(r.status, 404);
  r = await call(env, `/api/songs/${song.id}`, { method: 'DELETE' });
  r = await call(env, '/api/songs');
  assert.equal(r.data.songs.length, 0);
});

test('people: import octoVerse exports, private fields stay admin-only, send to a person', async () => {
  const env = makeEnv();
  const member = { ...env, DEV_USER_EMAIL: 'raq@octogvng.test' };
  const labelId = '11111111-1111-4111-8111-111111111111';
  const people = {
    format: 'OCTOVERSE_PEOPLE_V2',
    entities: [
      { id: labelId, entityType: 'organization', displayName: 'Test Label', roles: ['label'], contacts: { address: 'Somewhere 1' } },
      {
        id: '22222222-2222-4222-8222-222222222222', entityType: 'person', displayName: 'Test Artist', roles: ['artist'],
        relationships: [{ type: 'signed_to', targetId: labelId }], contacts: { emails: ['artist@example.test'] },
      },
      { id: '33333333-3333-4333-8333-333333333333', displayName: 'Old A&R', roles: ['a&r'], status: 'archived' },
      { displayName: '' },
    ],
  };
  const producers = {
    format: 'OCTOVERSE_PRODUCERVERSE_V2',
    entities: [
      { id: '44444444-4444-4444-8444-444444444444', displayName: 'Gvng Producer', roles: ['producer'], producerGroup: 'OctoGVNG', pro: 'SIAE', authorIpiNumber: '000' },
      { id: '55555555-5555-4555-8555-555555555555', displayName: 'Community Producer', roles: ['producer'], producerGroup: 'Community', legalName: 'Legal Name' },
    ],
  };
  let r = await call(member, '/api/people/import', { method: 'POST', body: { files: [people, producers] } });
  assert.equal(r.status, 403, 'import is admin-only');
  r = await call(env, '/api/people/import', { method: 'POST', body: { format: 'SOMETHING', entities: [] } });
  assert.equal(r.status, 400);
  r = await call(env, '/api/people/import', { method: 'POST', body: { files: [people, producers] } });
  assert.deepEqual([r.data.imported, r.data.created, r.data.skipped, r.data.mode], [5, 5, 1, 'merge']);
  r = await call(env, '/api/people/import', { method: 'POST', body: { files: [people, producers] } });
  assert.deepEqual([r.data.imported, r.data.created, r.data.updated], [5, 0, 5], 're-import updates instead of duplicating');

  r = await call(member, '/api/people');
  const byName = Object.fromEntries(r.data.people.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(byName).sort(), ['Community Producer', 'Gvng Producer', 'Test Artist', 'Test Label']);
  assert.equal(byName['Gvng Producer'].group, 'octogvng');
  assert.equal(byName['Community Producer'].group, 'producerverse');
  assert.equal(byName['Test Artist'].parentName, 'Test Label');
  assert.deepEqual(byName['Test Artist'].emails, ['artist@example.test']);
  assert.equal(byName['Gvng Producer'].extra, undefined, 'members do not see PRO / IPI');
  r = await call(env, '/api/people');
  const gvng = r.data.people.find((p) => p.name === 'Gvng Producer');
  assert.deepEqual([gvng.extra.pro, gvng.extra.authorIpiNumber], ['SIAE', '000']);

  // Members can add and edit, only admins archive.
  r = await call(member, '/api/people', { method: 'POST', body: { name: 'New Engineer', roles: 'engineer', emails: 'eng@example.test, eng@example.test' } });
  assert.equal(r.status, 201);
  const eng = r.data.person;
  assert.equal(eng.group, 'engineer');
  assert.deepEqual(eng.emails, ['eng@example.test']);
  r = await call(member, `/api/people/${eng.id}`, { method: 'PATCH', body: { notes: 'mixes fast' } });
  assert.equal(r.data.person.notes, 'mixes fast');
  r = await call(member, `/api/people/${eng.id}`, { method: 'DELETE' });
  assert.equal(r.status, 403);

  // Send a beat to a person from the directory, then see it on their page.
  r = await call(env, '/api/beats', { method: 'POST', body: { link: link('Hellcat'), title: 'Hellcat' } });
  const beat = r.data.beat;
  r = await call(env, `/api/beats/${beat.id}/sends`, { method: 'POST', body: { personId: byName['Test Artist'].id } });
  assert.equal(r.status, 201);
  assert.equal(r.data.send.recipient, 'Test Artist');
  r = await call(env, `/api/beats/${beat.id}/sends`, { method: 'POST', body: { personId: '33333333-3333-4333-8333-333333333333' } });
  assert.equal(r.status, 400, 'archived people cannot be picked');
  r = await call(member, `/api/people/${byName['Test Artist'].id}`);
  assert.equal(r.data.sends.length, 1);
  assert.equal(r.data.sends[0].itemTitle, 'Hellcat');

  r = await call(env, `/api/people/${eng.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  r = await call(env, '/api/people');
  assert.equal(r.data.people.some((p) => p.id === eng.id), false);
});

test('migration 0003 keeps existing sends and events', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../migrations/0002_tags.sql', import.meta.url), 'utf8'));
  db.exec("INSERT INTO beats (id, title, source_kind, source_url, added_by, created_at, updated_at) VALUES ('b1', 'One', 'dropbox', 'u', 'x', 't', 't')");
  db.exec("INSERT INTO sends (id, token, beat_id, recipient, sent_by, created_at) VALUES ('s1', 'tok', 'b1', 'R', 'x', 't')");
  db.exec("INSERT INTO events (beat_id, send_id, kind, at) VALUES ('b1', 's1', 'open', 't')");
  db.exec('BEGIN');
  db.exec(readFileSync(new URL('../migrations/0003_music_people.sql', import.meta.url), 'utf8'));
  db.exec('COMMIT');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sends WHERE beat_id = ?').get('b1').n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events WHERE send_id = ?').get('s1').n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.throws(() => db.exec("INSERT INTO sends (id, token, recipient, sent_by, created_at) VALUES ('s2', 'tok2', 'R', 'x', 't')"), /CHECK/);
});
