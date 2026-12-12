// 65's feedback (2026-12-09): device sessions (studio vs my computer),
// boop voice notes with play limits and "in session" mute, and the
// two-step send after a studio session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker, { GvngRoom } from '../src/index.js';
import {
  FRESH_LOGIN_MS, SHARED_IDLE_MS, SHARED_MAX_MS, TRUSTED_MAX_MS, checkSession, readSession, signSession,
} from '../src/session.js';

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

function makeEnv(extra = {}) {
  const db = new DatabaseSync(':memory:');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  return {
    db, DB: d1(db), ASSETS: { fetch: async () => new Response('page', { headers: { 'content-type': 'text/html' } }) },
    DEV_USER_EMAIL: 'obi@octogvng.test', ADMIN_EMAILS: 'obi@octogvng.test', GVNG_EMAILS: 'obi@octogvng.test, slice@octogvng.test',
    DEV_BRIDGE_KEY: 'dev-key-123',
    ...extra,
  };
}

const call = (env, path, opts = {}, as = 'obi@octogvng.test') =>
  worker.fetch(
    new Request(`http://localhost:8787${path}`, {
      method: opts.method || 'GET',
      headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    { ...env, DEV_USER_EMAIL: as },
  );

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

// ---------- device sessions ----------

test('session: fresh login gets a shared session, old login is sent to log out', async () => {
  const key = 'k'.repeat(32);
  const t0 = Date.parse('2026-12-09T10:00:00Z');
  const req = (cookie) => new Request('https://verse.octogvng.com/', { headers: { accept: 'text/html', ...(cookie ? { cookie } : {}) } });
  const env = { SESSION_KEY: key, ACCESS_TEAM_DOMAIN: 'x', ACCESS_AUD: 'y' };

  // Fresh Access login (token from 1 minute ago): new shared session, browser-session cookie.
  let r = await checkSession(req(), env, { email: 'a@x.test', iat: (t0 - 60000) / 1000 }, t0);
  assert.equal(r.session.t, 0);
  assert.equal(r.session.a, 0, 'asks whether this is my computer');
  assert.doesNotMatch(r.setCookie, /Max-Age/, 'shared: cookie dies with the browser');
  assert.match(r.setCookie, /HttpOnly; Secure; SameSite=Lax/);
  const cookie = r.setCookie.split(';')[0];

  // An old Access login with no session (browser was closed): log out.
  r = await checkSession(req(), env, { email: 'a@x.test', iat: (t0 - FRESH_LOGIN_MS - 1000) / 1000 }, t0);
  assert.equal(r.relogin, true);

  // Active within the idle window: fine; the cookie is refreshed after 5 min.
  r = await checkSession(req(cookie), env, { email: 'a@x.test', iat: (t0 - 60000) / 1000 }, t0 + 30 * 60000);
  assert.ok(r.session && r.setCookie);
  // Idle for more than an hour: log out, even though Access is still valid.
  r = await checkSession(req(cookie), env, { email: 'a@x.test', iat: (t0 - 60000) / 1000 }, t0 + SHARED_IDLE_MS + 1000);
  assert.equal(r.relogin, true);
  // Silent Access re-issue (token older than the session) cannot make a new one.
  r = await checkSession(req(cookie), env, { email: 'a@x.test', iat: (t0 - 1000) / 1000 }, t0 + SHARED_IDLE_MS + 1000);
  assert.equal(r.relogin, true);
  // A real new login (code entered after the session started) does.
  r = await checkSession(req(cookie), env, { email: 'a@x.test', iat: (t0 + SHARED_IDLE_MS) / 1000 }, t0 + SHARED_IDLE_MS + 1000);
  assert.ok(r.session);

  // 12 hours at most even when active.
  const busy = await signSession({ e: 'a@x.test', t: 0, a: 1, i: t0, s: t0 + SHARED_MAX_MS - 1000 }, key);
  r = await checkSession(req(`ov_session=${busy}`), env, { email: 'a@x.test', iat: t0 / 1000 }, t0 + SHARED_MAX_MS + 1);
  assert.equal(r.relogin, true);

  // Trusted: 30 days, persistent cookie.
  const mine = await signSession({ e: 'a@x.test', t: 1, a: 1, i: t0, s: t0 }, key);
  r = await checkSession(req(`ov_session=${mine}`), env, { email: 'a@x.test', iat: t0 / 1000 }, t0 + 20 * 86400000);
  assert.ok(r.session);
  assert.match(r.setCookie, /Max-Age=2592000/);
  r = await checkSession(req(`ov_session=${mine}`), env, { email: 'a@x.test', iat: t0 / 1000 }, t0 + TRUSTED_MAX_MS + 1);
  assert.equal(r.relogin, true);

  // Tampered or someone else's cookie does not count.
  assert.equal(await readSession(`${mine.slice(0, -2)}xx`, key), null);
  r = await checkSession(req(`ov_session=${mine}`), env, { email: 'b@x.test', iat: (t0 - 9 * 86400000) / 1000 }, t0 + 1000);
  assert.equal(r.relogin, true);

  // Access configured but no key: fail closed.
  await assert.rejects(checkSession(req(), { ACCESS_TEAM_DOMAIN: 'x', ACCESS_AUD: 'y' }, { email: 'a@x.test', iat: t0 / 1000 }, t0));
});

test('session: worker sets the cookie, trust switch, logout, expired login', async () => {
  const env = makeEnv({ SESSION_KEY: 's'.repeat(32) });
  let res = await call(env, '/api/me');
  assert.equal(res.status, 200);
  const me = await res.json();
  assert.deepEqual([me.session.trusted, me.session.asked], [false, false]);
  const cookie = cookieOf(res);
  assert.match(cookie, /^ov_session=/);

  res = await call(env, '/api/session', { method: 'POST', body: { trusted: true }, headers: { cookie } });
  assert.equal((await res.json()).session.trusted, true);
  assert.match(res.headers.get('set-cookie'), /Max-Age=2592000/);

  res = await call(env, '/api/logout');
  assert.match(res.headers.get('set-cookie'), /ov_session=; .*Max-Age=0/);

  // An Access login older than 10 minutes with no session: API says sign in, pages log out.
  const old = { ...env, DEV_LOGIN_AT: new Date(Date.now() - 3600000).toISOString() };
  res = await call(old, '/api/me');
  assert.equal(res.status, 401);
  assert.match((await res.json()).error, /Session ended/);
  res = await call(old, '/');
  assert.match(await res.text(), /Signed out/);
  // ...but the session it already has keeps working.
  res = await call(old, '/api/me', { headers: { cookie } });
  assert.equal(res.status, 200);
});

// ---------- boop: voice notes, play limits, in session ----------

class FakeSocket {
  constructor() { this.readyState = 1; this.out = []; this.att = null; }
  send(d) { this.out.push(JSON.parse(d)); }
  close() { this.readyState = 3; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
  last(type) { return [...this.out].reverse().find((m) => m.type === type); }
}

function makeRoom(env) {
  const sockets = [];
  const room = new GvngRoom({ acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets, setWebSocketAutoResponse: () => {} }, env);
  room.join = async (email, name, busyUntil = '') => {
    const server = new FakeSocket();
    globalThis.WebSocketPair = function () { return { 0: {}, 1: server }; };
    const R = globalThis.Response;
    globalThis.Response = class extends R { constructor(b, init = {}) { super(b, { ...init, status: init.status === 101 ? 200 : init.status }); } };
    try {
      await room.fetch(new Request('https://gvng/connect', { headers: { 'x-member': email, 'x-name': name, 'x-gvng': '1', 'x-busy-until': busyUntil } }));
    } finally {
      globalThis.Response = R;
    }
    return server;
  };
  return room;
}

test('boop: kept as a voice note, muted for people in session, play limits', async () => {
  const env = makeEnv();
  const room = makeRoom(env);
  // The worker reaches the room through env.GVNG.
  env.GVNG = { idFromName: () => 'gvng', get: () => ({ fetch: (url, init) => room.fetch(new Request(url, init)) }) };
  await call(env, '/api/me');
  await call(env, '/api/me', {}, 'slice@octogvng.test');
  await call(env, '/api/me', {}, 'k@octogvng.test');

  const obi = await room.join('obi@octogvng.test', 'Obi');
  const slice = await room.join('slice@octogvng.test', 'slice');

  // slice goes in session: the room knows at once, and it's saved.
  let res = await call(env, '/api/gvng/busy', { method: 'POST', body: { on: true } }, 'slice@octogvng.test');
  assert.equal((await res.json()).busy, true);
  assert.equal(obi.last('presence').online.find((p) => p.name === 'slice').busy, true);
  assert.equal((await (await call(env, '/api/me', {}, 'slice@octogvng.test')).json()).busy, true);

  const audio = Buffer.from('fake-opus-audio').toString('base64');
  await room.webSocketMessage(obi, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'audio/webm;codecs=opus', seconds: 3, audio, plays: 1 }));
  const muted = slice.last('boop');
  assert.equal(muted.muted, true, 'in session: no live audio');
  assert.equal(muted.audio, undefined);
  assert.equal(muted.message.hasAudio, true);
  assert.equal(muted.message.maxPlays, 1);
  assert.equal(obi.last('boop').mine, true);
  const id = muted.message.id;

  // The voice note waits in the chat for slice.
  let list = await (await call(env, '/api/gvng/messages', {}, 'slice@octogvng.test')).json();
  const note = list.messages.find((m) => m.id === id);
  assert.deepEqual([note.hasAudio, note.maxPlays, note.myPlays], [true, 1, 0]);

  // Once: slice plays it, then it's gone for slice.
  res = await call(env, `/api/gvng/voice/${id}/audio`, {}, 'slice@octogvng.test');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/webm');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), 'fake-opus-audio');
  assert.equal(res.headers.get('x-plays-left'), '0');
  res = await call(env, `/api/gvng/voice/${id}/audio`, {}, 'slice@octogvng.test');
  assert.equal(res.status, 410);
  list = await (await call(env, '/api/gvng/messages', {}, 'slice@octogvng.test')).json();
  assert.equal(list.messages.find((m) => m.id === id).myPlays, 1);
  // The sender can always replay; a guest can't reach an OctoGVNG note.
  assert.equal((await call(env, `/api/gvng/voice/${id}/audio`)).status, 200);
  assert.equal((await call(env, `/api/gvng/voice/${id}/audio`)).status, 200);
  assert.equal((await call(env, `/api/gvng/voice/${id}/audio`, {}, 'guest@x.test')).status, 404);

  // Out of session: live audio; hearing it live counts as a play (twice here).
  await call(env, '/api/gvng/busy', { method: 'POST', body: { on: false } }, 'slice@octogvng.test');
  await room.webSocketMessage(obi, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'audio/webm', seconds: 2, audio, plays: 2 }));
  const live = slice.last('boop');
  assert.equal(live.audio, audio);
  const id2 = live.message.id;
  assert.equal((await (await call(env, `/api/gvng/voice/${id2}/played`, { method: 'POST' }, 'slice@octogvng.test')).json()).left, 1);
  assert.equal((await call(env, `/api/gvng/voice/${id2}/audio`, {}, 'slice@octogvng.test')).status, 200);
  assert.equal((await call(env, `/api/gvng/voice/${id2}/audio`, {}, 'slice@octogvng.test')).status, 410);

  // Forever (no limit), and a bad limit means forever.
  await room.webSocketMessage(obi, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'audio/webm', seconds: 2, audio, plays: 99 }));
  const id3 = slice.last('boop').message.id;
  assert.equal(slice.last('boop').message.maxPlays, null);
  for (let i = 0; i < 4; i++) assert.equal((await call(env, `/api/gvng/voice/${id3}/audio`, {}, 'slice@octogvng.test')).status, 200);

  // Deleting the boop deletes its audio.
  await call(env, `/api/gvng/messages/${id3}`, { method: 'DELETE' });
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM voice_notes WHERE message_id = ?').get(id3).n, 0);

  // Notes older than 30 days are dropped on the next boop.
  env.db.prepare("UPDATE voice_notes SET created_at = '2026-01-01T00:00:00.000Z' WHERE message_id = ?").run(id);
  await room.webSocketMessage(obi, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'audio/webm', seconds: 2, audio }));
  assert.equal((await call(env, `/api/gvng/voice/${id}/audio`)).status, 410);
});

// ---------- after a session: review, then send ----------

const MASTER = 'https://www.dropbox.com/scl/fi/mmm111/Night%20Drive%20MASTER.wav?rlkey=k1&dl=0';
const ROUGH = 'https://www.dropbox.com/scl/fi/rrr222/Night%20Drive%20ROUGH.wav?rlkey=k2&dl=0';

test('send after a session: step 1 prepares, step 2 sends only what is checked', async () => {
  const env = makeEnv();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const name = decodeURIComponent(String(url).match(/\/([^/?]+\.wav)/)?.[1] || 'x.wav');
    const res = new Response('RIFF', { status: 206, headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-3/1000', 'content-disposition': `attachment; filename="${name}"` } });
    Object.defineProperty(res, 'url', { value: String(url) });
    return res;
  };
  try {
    const person = (id, name, emails, phones) => env.db.prepare(
      "INSERT INTO people (id, name, roles, group_key, emails, phones, status, created_at, updated_at) VALUES (?, ?, '[]', 'artists', ?, ?, 'active', '2026-01-01', '2026-01-01')",
    ).run(id, name, JSON.stringify(emails), JSON.stringify(phones));
    person('11111111-1111-4111-8111-111111111111', 'Raq Baby', ['raq@example.test'], []);
    person('22222222-2222-4222-8222-222222222222', '65lanta', [], ['+1 (404) 555-0100']);
    const bridge = (path, opts) => call(env, path, { ...opts, headers: { 'x-bridge-dev': 'dev-key-123' } });
    await bridge('/api/bridge/sessions/S-1', { method: 'PUT', body: { artist: 'Raq Baby', song: 'Night Drive', producer: '65lanta & Nobody Known', engineer: 'Obi' } });
    await bridge('/api/bridge/deliveries', { method: 'POST', body: { externalId: 'D-1', sessionExternalId: 'S-1', kind: 'master', link: MASTER } });
    await bridge('/api/bridge/deliveries', { method: 'POST', body: { externalId: 'D-2', sessionExternalId: 'S-1', kind: 'rough', link: ROUGH } });
    const sessionId = (await (await call(env, '/api/studio')).json()).sessions[0].id;

    // Step 1: prepared, nothing sent.
    let res = await call(env, `/api/studio/sessions/${sessionId}/send`);
    const review = await res.json();
    assert.deepEqual(review.files.map((f) => f.label), ['Master 1', 'Rough 1']);
    assert.deepEqual(review.recipients.map((r) => [r.name, r.roles.join('+'), r.checked]), [
      ['Raq Baby', 'artist', true],
      ['65lanta', 'producer', true],
      ['Nobody Known', 'producer', false],
      ['Obi', 'engineer', false],
    ]);
    assert.equal(review.recipients[0].email, 'raq@example.test');
    assert.match(review.body, /\{links\}/);
    assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM sends').get().n, 0, 'step 1 sends nothing');
    // Members who aren't admins can't see it.
    assert.equal((await call(env, `/api/studio/sessions/${sessionId}/send`, {}, 'slice@octogvng.test')).status, 403);

    // Step 2: only the master, to Raq and 65.
    const master = review.files.find((f) => f.kind === 'master').versionId;
    res = await call(env, `/api/studio/sessions/${sessionId}/send`, {
      method: 'POST',
      body: {
        versionIds: [master],
        recipients: [{ personId: '11111111-1111-4111-8111-111111111111' }, { personId: '22222222-2222-4222-8222-222222222222', channel: 'whatsapp' }],
        subject: review.subject,
        body: review.body,
        allowDownload: true,
      },
    });
    assert.equal(res.status, 201);
    const { messages } = await res.json();
    assert.deepEqual(messages.map((m) => [m.name, m.channel]), [['Raq Baby', 'email'], ['65lanta', 'whatsapp']]);
    assert.match(messages[0].body, /^Hey Raq,/);
    assert.match(messages[0].body, /Night Drive — Master 1\nhttp:\/\/localhost:8787\/b\/[A-Za-z0-9_-]+/);
    assert.doesNotMatch(messages[0].body, /Rough/);
    assert.equal(messages[1].phone, '+1 (404) 555-0100');
    const sends = env.db.prepare('SELECT recipient, allow_download, version_id, token FROM sends').all();
    assert.equal(sends.length, 2, 'one tracked link per person per file');
    assert.ok(sends.every((s) => s.allow_download === 1 && s.version_id === master));
    assert.notEqual(sends[0].token, sends[1].token);

    const after = await (await call(env, `/api/studio/sessions/${sessionId}/send`)).json();
    assert.ok(after.session.sentAt);
    assert.deepEqual(after.sent.map((x) => x.recipient), ['Raq Baby', '65lanta']);
    assert.ok((await (await call(env, '/api/studio')).json()).sessions[0].sentAt);

    // Guard rails.
    const post = (b) => call(env, `/api/studio/sessions/${sessionId}/send`, { method: 'POST', body: { subject: 's', body: 'b', ...b } });
    assert.equal((await post({ versionIds: [], recipients: [{ name: 'x' }] })).status, 400);
    assert.equal((await post({ versionIds: [master], recipients: [] })).status, 400);
    assert.equal((await post({ versionIds: ['00000000-0000-4000-8000-000000000000'], recipients: [{ name: 'x' }] })).status, 400, 'files from another session are ignored');
    assert.equal((await post({ versionIds: [master], recipients: [{ personId: '33333333-3333-4333-8333-333333333333' }] })).status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});
