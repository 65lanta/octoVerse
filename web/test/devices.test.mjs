// Devices: every session is a device row; list them, sign one out remotely
// (it is refused on its next request and kicked off live GVNG).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker, { GvngRoom } from '../src/index.js';
import { deviceLabel, signSession } from '../src/session.js';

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
const KEY = 'd'.repeat(64);
function makeEnv() {
  const db = new DatabaseSync(':memory:');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  return { db, DB: d1(db), ASSETS: { fetch: async () => new Response('page', { headers: { 'content-type': 'text/html' } }) }, ADMIN_EMAILS: 'obi@octogvng.test', SESSION_KEY: KEY };
}
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0';
const call = (env, path, { as = 'sixfive@octogvng.test', cookie, ua = MAC, method = 'GET', body } = {}) =>
  worker.fetch(new Request(`http://localhost:8787${path}`, {
    method,
    headers: { 'user-agent': ua, ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), { ...env, DEV_USER_EMAIL: as });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

test('device labels', () => {
  assert.equal(deviceLabel(MAC), 'Chrome on Mac');
  assert.equal(deviceLabel(WIN), 'Edge on Windows');
  assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
  assert.equal(deviceLabel(''), 'Browser on unknown');
});

test('devices: list, sign out a studio computer remotely, admins, logout', async () => {
  const env = makeEnv();
  // 65 signs in at home (Mac) and at a studio (Windows).
  const home = cookieOf(await call(env, '/api/me'));
  await call(env, '/api/session', { cookie: home, method: 'POST', body: { trusted: true } });
  const studio = cookieOf(await call(env, '/api/me', { ua: WIN }));
  assert.ok(home && studio && home !== studio);

  let list = await (await call(env, '/api/devices', { cookie: home })).json();
  assert.deepEqual(list.devices.map((d) => [d.label, d.trusted, d.current]).sort(), [['Chrome on Mac', true, true], ['Edge on Windows', false, false]]);
  const studioId = list.devices.find((d) => !d.current).id;
  const homeId = list.devices.find((d) => d.current).id;

  // This device: use LOG OUT instead.
  assert.equal((await call(env, `/api/devices/${homeId}`, { cookie: home, method: 'DELETE' })).status, 400);
  // Someone else can't see or end 65's devices; not even know they exist.
  const other = cookieOf(await call(env, '/api/me', { as: 'raq@octogvng.test' }));
  assert.equal((await call(env, `/api/devices/${studioId}`, { as: 'raq@octogvng.test', cookie: other, method: 'DELETE' })).status, 404);
  assert.equal((await (await call(env, '/api/devices?all=1', { as: 'raq@octogvng.test', cookie: other })).json()).all, false);

  // 65 signs the studio computer out from home: refused on its next request.
  assert.equal((await call(env, `/api/devices/${studioId}`, { cookie: home, method: 'DELETE' })).status, 200);
  let res = await call(env, '/api/me', { ua: WIN, cookie: studio });
  assert.equal(res.status, 401);
  assert.match((await res.json()).error, /Session ended/);
  assert.equal((await call(env, '/', { ua: WIN, cookie: studio })).status, 200, 'page goes to the logout');
  assert.equal(env.db.prepare('SELECT end_reason FROM devices WHERE id = ?').get(studioId).end_reason, 'signed out remotely');
  assert.equal((await call(env, '/api/me', { cookie: home })).status, 200, 'home still fine');

  // Admin sees everyone's devices and can end one.
  const obi = cookieOf(await call(env, '/api/me', { as: 'obi@octogvng.test' }));
  list = await (await call(env, '/api/devices?all=1', { as: 'obi@octogvng.test', cookie: obi })).json();
  assert.equal(list.all, true);
  assert.ok(list.devices.some((d) => d.member === 'raq@octogvng.test'));
  const raqId = list.devices.find((d) => d.member === 'raq@octogvng.test').id;
  assert.equal((await call(env, `/api/devices/${raqId}`, { as: 'obi@octogvng.test', cookie: obi, method: 'DELETE' })).status, 200);
  assert.equal((await call(env, '/api/me', { as: 'raq@octogvng.test', cookie: other })).status, 401);
  assert.equal(env.db.prepare('SELECT end_reason FROM devices WHERE id = ?').get(raqId).end_reason, 'signed out by an admin');

  // Sign out everywhere else.
  const laptop = cookieOf(await call(env, '/api/me', { ua: WIN }));
  res = await call(env, '/api/devices/others', { cookie: home, method: 'DELETE' });
  assert.equal((await res.json()).ended, 1);
  assert.equal((await call(env, '/api/me', { ua: WIN, cookie: laptop })).status, 401);

  // LOG OUT ends this device's row.
  await call(env, '/api/logout', { cookie: home });
  assert.equal(env.db.prepare('SELECT end_reason FROM devices WHERE id = ?').get(homeId).end_reason, 'logged out');
});

test('devices: a session from before device tracking gets its row', async () => {
  const env = makeEnv();
  const t = Date.now();
  const old = await signSession({ e: 'sixfive@octogvng.test', t: 1, a: 1, i: t - 86400000, s: t - 60000 }, KEY);
  const res = await call(env, '/api/me', { cookie: `ov_session=${old}` });
  assert.equal(res.status, 200);
  assert.ok(cookieOf(res));
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 1);
});

test('devices: signing out closes that device’s live GVNG connection', async () => {
  const env = makeEnv();
  const sockets = [];
  const room = new GvngRoom({ acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets, setWebSocketAutoResponse: () => {} }, env);
  env.GVNG = { idFromName: () => 'gvng', get: () => ({ fetch: (url, init) => room.fetch(new Request(url, init)) }) };
  class FakeSocket {
    constructor() { this.readyState = 1; this.out = []; this.att = null; }
    send(d) { this.out.push(JSON.parse(d)); }
    close(code) { this.readyState = 3; this.code = code; }
    serializeAttachment(a) { this.att = structuredClone(a); }
    deserializeAttachment() { return this.att; }
  }
  const join = async (device) => {
    const server = new FakeSocket();
    globalThis.WebSocketPair = function () { return { 0: {}, 1: server }; };
    const R = globalThis.Response;
    globalThis.Response = class extends R { constructor(b, init = {}) { super(b, { ...init, status: init.status === 101 ? 200 : init.status }); } };
    try {
      await room.fetch(new Request('https://gvng/connect', { headers: { 'x-member': 'sixfive@octogvng.test', 'x-name': '65', 'x-gvng': '1', 'x-device': device } }));
    } finally {
      globalThis.Response = R;
    }
    return server;
  };
  const home = cookieOf(await call(env, '/api/me'));
  const studio = cookieOf(await call(env, '/api/me', { ua: WIN }));
  const ids = (await (await call(env, '/api/devices', { cookie: home })).json()).devices;
  const studioWs = await join(ids.find((d) => !d.current).id);
  const homeWs = await join(ids.find((d) => d.current).id);
  await call(env, `/api/devices/${ids.find((d) => !d.current).id}`, { cookie: home, method: 'DELETE' });
  assert.equal(studioWs.readyState, 3);
  assert.equal(studioWs.code, 4001);
  assert.equal(studioWs.out.at(-1).type, 'signed-out');
  assert.equal(homeWs.readyState, 1, 'other devices stay connected');
  assert.ok(studio);
});

test('devices: stray requests without the cookie leave no device row', async () => {
  const env = makeEnv();
  assert.equal((await call(env, '/api/beats')).status, 200, 'served');
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 0);
  const res = await worker.fetch(new Request('http://localhost:8787/', { headers: { accept: 'text/html', 'user-agent': MAC } }), { ...env, DEV_USER_EMAIL: 'sixfive@octogvng.test' });
  assert.ok(cookieOf(res), 'a page load starts the session');
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 1);
});
