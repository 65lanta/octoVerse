// Studio bridge: the studio Mac's service token, sessions, deliveries into
// MUSIC, beat intake, Octo's studio questions and delivery notices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { currentBridge, currentMember } from '../src/auth.js';
import { answer } from '../src/octo.js';

function d1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); return []; } };
}

const MIGRATIONS = ['0001_init.sql', '0002_tags.sql', '0003_music_people.sql', '0004_library_parity.sql', '0005_gvng.sql', '0006_people_parity.sql', '0007_beat_versions.sql', '0008_studio_bridge.sql', '0009_send_review_voice_notes.sql', '0010_pcloud.sql', '0011_devices.sql'];

function makeEnv(email = 'obi@octogvng.test') {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  return {
    db, DB: d1(db), ASSETS: { fetch: async () => new Response('') },
    DEV_USER_EMAIL: email, ADMIN_EMAILS: 'obi@octogvng.test', DEV_BRIDGE_KEY: 'dev-key-123',
  };
}

let upstream = [];
const realFetch = globalThis.fetch;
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
      headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    env,
  );
const bridge = (env, path, opts = {}) => call(env, path, { ...opts, headers: { 'x-bridge-dev': 'dev-key-123' } });

const MASTER = 'https://www.dropbox.com/scl/fi/mmm111/Night%20Drive%20MASTER.wav?rlkey=k1&dl=0';
const MIX = 'https://www.dropbox.com/scl/fi/xxx222/Night%20Drive%20MIX.wav?rlkey=k2&dl=0';
const BEAT = 'https://www.dropbox.com/scl/fi/bbb333/Hellcat.wav?rlkey=k3&dl=0';

test('bridge routes need the bridge key, and the key does not open member routes', async () => {
  const env = makeEnv();
  assert.equal((await call(env, '/api/bridge/heartbeat', { method: 'POST', body: {} })).status, 401, 'a member login is not the bridge');
  assert.equal((await call(env, '/api/bridge/heartbeat', { method: 'POST', body: {}, headers: { 'x-bridge-dev': 'wrong' } })).status, 401);
  assert.equal((await bridge(env, '/api/bridge/heartbeat', { method: 'POST', body: {} })).status, 200);
  const noMember = { ...env, DEV_USER_EMAIL: '' };
  assert.equal((await bridge(noMember, '/api/studio')).status, 401, 'the bridge key is not a member login');
  assert.equal((await bridge(noMember, '/api/beats')).status, 401);
});

test('Access: only a listed service token is the bridge; member JWTs are not', async () => {
  const team = 'https://bridge-test.cloudflareaccess.com';
  const aud = 'aud-bridge';
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'],
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'b1' };
  const fetchImpl = async () => Response.json({ keys: [jwk] });
  const b64 = (x) => Buffer.from(x).toString('base64url');
  const sign = async (payload) => {
    const hp = `${b64(JSON.stringify({ alg: 'RS256', kid: 'b1' }))}.${b64(JSON.stringify(payload))}`;
    return `${hp}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(hp)))}`;
  };
  const exp = Math.floor(Date.now() / 1000) + 300;
  const env = { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, BRIDGE_CLIENT_IDS: 'studio-mac.access, other.access' };
  const req = (tok) => new Request('https://verse.octogvng.com/api/bridge/heartbeat', { headers: { 'cf-access-jwt-assertion': tok } });
  const service = await sign({ aud: [aud], iss: team, exp, common_name: 'studio-mac.access', type: 'app' });
  assert.equal(await currentBridge(req(service), env, fetchImpl), 'studio-mac.access');
  assert.equal(await currentMember(req(service), env), null, 'service token is never a member');
  const unlisted = await sign({ aud: [aud], iss: team, exp, common_name: 'stolen.access' });
  assert.equal(await currentBridge(req(unlisted), env, fetchImpl), null);
  const memberTok = await sign({ aud: [aud], iss: team, exp, email: 'obi@octogvng.test', common_name: 'studio-mac.access' });
  assert.equal(await currentBridge(req(memberTok), env, fetchImpl), null, 'a member JWT is never the bridge');
  assert.equal(await currentBridge(req(service), { ...env, BRIDGE_CLIENT_IDS: '' }, fetchImpl), null, 'no list, no bridge');
  const devReq = new Request('https://verse.octogvng.com/api/bridge/heartbeat', { headers: { 'x-bridge-dev': 'k' } });
  assert.equal(await currentBridge(devReq, { DEV_BRIDGE_KEY: 'k' }), null, 'dev key only on localhost');
});

test('session, delivery into MUSIC, notice draft, chat message, idempotent', async () => {
  const env = makeEnv();
  // A known artist in PEOPLE gets the draft notice.
  env.db.exec(`INSERT INTO people (id, name, roles, group_key, status, created_at, updated_at) VALUES ('11111111-1111-4111-8111-111111111111', 'Raq Baby', '["artist"]', 'artists', 'active', '2026-01-01', '2026-01-01')`);

  let res = await bridge(env, '/api/bridge/sessions/S-2026-12-08-01', {
    method: 'PUT',
    body: {
      artist: 'Raq Baby', song: 'Night Drive', beat: 'Hellcat', producer: '65lanta', engineer: 'Obi', bpm: 142, key: 'F# min', keySource: 'mixed in key',
      readiness: { ready: false, sampleRate: 44100, bitDepth: 24, issues: ['beat is 44.1 kHz'] },
      beats: [{ title: 'Hellcat', action: 'used' }, { title: 'Ghost', action: 'auditioned' }, { title: 'bad', action: 'stolen' }],
    },
  });
  assert.equal(res.status, 201);
  const { session } = await res.json();
  assert.equal(session.status, 'open');
  res = await bridge(env, '/api/bridge/sessions/S-2026-12-08-01', { method: 'PUT', body: { readiness: { ready: true, sampleRate: 48000, bitDepth: 32 } } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).session.id, session.id, 'same session updated');
  assert.equal((await bridge(env, '/api/bridge/sessions/bad id!', { method: 'PUT', body: {} })).status, 400);

  res = await bridge(env, '/api/bridge/deliveries', {
    method: 'POST',
    body: { externalId: 'D-1', sessionExternalId: 'S-2026-12-08-01', kind: 'master', link: MASTER },
  });
  assert.equal(res.status, 201);
  const { delivery } = await res.json();
  assert.equal(delivery.kind, 'master');
  assert.equal(delivery.label, 'Master 1');

  // The song was created from the session, with the master as a version.
  res = await call(env, `/api/songs/${delivery.songId}`);
  const song = await res.json();
  assert.equal(song.song.title, 'Night Drive');
  assert.equal(song.song.artist, 'Raq Baby');
  assert.equal(song.versions.length, 1);
  assert.equal(song.versions[0].kind, 'master');
  assert.equal(song.versions[0].addedBy, 'studio@octoverse');

  // Same delivery again: nothing new.
  res = await bridge(env, '/api/bridge/deliveries', { method: 'POST', body: { externalId: 'D-1', kind: 'master', link: MASTER } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).duplicate, true);
  // A mix of the same song, by title + artist.
  res = await bridge(env, '/api/bridge/deliveries', { method: 'POST', body: { externalId: 'D-2', song: 'night drive', artist: 'raq baby', kind: 'mix', link: MIX, label: 'Mix 3 (vox up)' } });
  assert.equal((await res.json()).delivery.songId, delivery.songId);
  assert.equal((await bridge(env, '/api/bridge/deliveries', { method: 'POST', body: { externalId: 'D-3', kind: 'stems', link: MIX } })).status, 400);

  // The STUDIO page.
  res = await call(env, '/api/studio');
  const st = await res.json();
  assert.equal(st.bridges.length, 0, 'no heartbeat yet');
  const s = st.sessions[0];
  assert.equal(s.status, 'delivered');
  assert.equal(s.songId, delivery.songId);
  assert.equal(s.keySource, 'mixed in key');
  assert.equal(s.readiness.ready, true);
  assert.deepEqual(s.beats.map((b) => `${b.action}:${b.title}`), ['used:Hellcat', 'auditioned:Ghost']);
  assert.deepEqual(s.deliveries.map((d) => d.label), ['Master 1']);

  // Notices: drafts only, admin only, addressed to the artist from PEOPLE.
  // The session's master goes out through the session review instead.
  assert.equal(st.outbox.length, 1);
  const notice = st.outbox.find((o) => o.kind === 'mix');
  assert.equal(notice.personId, '11111111-1111-4111-8111-111111111111');
  assert.match(notice.body, /\{link\}/);
  const guest = makeEnv('guest@x.test');
  guest.DB = env.DB;
  assert.equal((await (await call(guest, '/api/studio')).json()).outbox, undefined);
  assert.equal((await call(guest, `/api/outbox/${notice.id}`, { method: 'PATCH', body: { status: 'sent' } })).status, 403);
  res = await call(env, `/api/outbox/${notice.id}`, { method: 'PATCH', body: { status: 'sent', subject: 'Night Drive master' } });
  assert.equal(res.status, 200);
  assert.equal((await (await call(env, '/api/studio')).json()).outbox.length, 0);

  // The GVNG chat got a studio message (OctoGVNG only).
  const msgs = env.db.prepare('SELECT member, audience, body FROM messages').all();
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].member, 'studio@octoverse');
  assert.equal(msgs[0].audience, 'gvng');
});

test('beat intake: preserved beats land in BEATS once', async () => {
  const env = makeEnv();
  let res = await bridge(env, '/api/bridge/beats', { method: 'POST', body: { link: BEAT, producer: '65lanta', bpm: 150, key: 'A min' } });
  assert.equal(res.status, 201);
  const { beat } = await res.json();
  assert.equal(beat.title, 'Hellcat');
  res = await bridge(env, '/api/bridge/beats', { method: 'POST', body: { link: BEAT } });
  assert.equal((await res.json()).duplicate, true);
  const list = (await (await call(env, '/api/beats')).json()).beats;
  assert.equal(list.length, 1);
  assert.equal(list[0].addedBy, 'studio@octoverse');
  assert.equal(list[0].bpm, 150);
});

test('Octo studio questions go through the Mac, which answers on its heartbeat', async () => {
  const env = makeEnv();
  let r = await answer(env, 'octo how much storage', 'obi@octogvng.test');
  assert.match(r.reply, /offline.*not connected yet/);
  assert.equal(r.studioRequest, undefined);

  let res = await bridge(env, '/api/bridge/heartbeat', { method: 'POST', body: { name: '65 studio', appVersion: '2.2.0', proTools: { connected: true }, storage: { freeBytes: 812e9, totalBytes: 2e12 } } });
  assert.deepEqual((await res.json()).requests, []);

  r = await answer(env, 'octo how much storage', 'obi@octogvng.test');
  assert.ok(r.studioRequest);
  const r2 = await answer(env, 'any new wavs?', 'obi@octogvng.test');
  assert.match(r2.reply, /new wav files/);

  res = await bridge(env, '/api/bridge/heartbeat', { method: 'POST', body: { name: '65 studio' } });
  const { requests } = await res.json();
  assert.deepEqual(requests.map((q) => q.command), ['storage', 'wav']);

  res = await call(env, `/api/studio/requests/${r.studioRequest}`);
  assert.equal((await res.json()).request.answer, null);
  const other = makeEnv('65@octogvng.test');
  other.DB = env.DB;
  assert.equal((await call(other, `/api/studio/requests/${r.studioRequest}`)).status, 404, 'only the asker reads the answer');

  res = await bridge(env, `/api/bridge/requests/${r.studioRequest}/answer`, { method: 'POST', body: { answer: { text: 'pCloud: 812 GB free of 2 TB', items: ['MASTERS 120 GB'] } } });
  assert.equal(res.status, 200);
  assert.equal((await bridge(env, `/api/bridge/requests/${r.studioRequest}/answer`, { method: 'POST', body: { answer: 'again' } })).status, 404, 'answered once');
  res = await call(env, `/api/studio/requests/${r.studioRequest}`);
  assert.deepEqual((await res.json()).request.answer, { text: 'pCloud: 812 GB free of 2 TB', items: ['MASTERS 120 GB'] });

  res = await bridge(env, '/api/bridge/heartbeat', { method: 'POST', body: {} });
  assert.deepEqual((await res.json()).requests.map((q) => q.command), ['wav'], 'answered ones drop off the queue');

  const st = await (await call(env, '/api/studio')).json();
  assert.equal(st.bridges[0].online, true);
  assert.equal(st.bridges[0].proTools, null, 'latest heartbeat wins');
});
