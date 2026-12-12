// pCloud connected on the web: app saved encrypted, OAuth code flow with a
// one-time state, share links made from a path (also for the studio bridge).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { cleanPath, seal, unseal } from '../src/pcloud.js';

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
function makeEnv() {
  const db = new DatabaseSync(':memory:');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  return {
    db, DB: d1(db), ASSETS: { fetch: async () => new Response('') },
    DEV_USER_EMAIL: 'obi@octogvng.test', ADMIN_EMAILS: 'obi@octogvng.test', DEV_BRIDGE_KEY: 'dev-key-123', SESSION_KEY: 'p'.repeat(64),
  };
}
const call = (env, path, opts = {}, as = 'obi@octogvng.test') =>
  worker.fetch(new Request(`http://localhost:8787${path}`, {
    method: opts.method || 'GET',
    headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    redirect: 'manual',
  }), { ...env, DEV_USER_EMAIL: as });

// Fake pCloud + fake Dropbox/pCloud link probing.
let calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  calls.push({ url: u, init });
  if (u.pathname === '/oauth2_token') {
    const p = new URLSearchParams(init.body);
    if (p.get('client_secret') !== 'Sekret123abc' || p.get('code') !== 'good-code') return Response.json({ result: 2012, error: 'Invalid code.' });
    return Response.json({ result: 0, access_token: 'TOKEN-xyz', token_type: 'bearer', uid: 42, locationid: 2 });
  }
  if (u.pathname === '/getfilepublink') {
    if (init.headers?.authorization !== 'Bearer TOKEN-xyz') return Response.json({ result: 1000, error: 'Log in required.' });
    if (u.searchParams.get('path') === '/MASTERS/missing.wav') return Response.json({ result: 2009, error: 'File not found.' });
    return Response.json({ result: 0, code: 'XZabc123', linkid: 7, link: 'https://e.pcloud.link/publink/show?code=XZabc123' });
  }
  if (u.pathname === '/getpublinkdownload' || u.pathname === '/showpublink') {
    return Response.json({ result: 0, metadata: { name: 'Night Drive MASTER.wav', size: 1000, contenttype: 'audio/wav' }, hosts: ['c1.pcloud.com'], path: '/x/Night%20Drive%20MASTER.wav' });
  }
  const res = new Response('RIFF', { status: 206, headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-3/1000', 'content-disposition': 'attachment; filename="Night Drive MASTER.wav"' } });
  Object.defineProperty(res, 'url', { value: String(url) });
  return res;
};
test.after(() => { globalThis.fetch = realFetch; });

test('pcloud: secrets are sealed; paths are checked', async () => {
  const env = makeEnv();
  const s = await seal(env, 'hello');
  assert.notEqual(s, 'hello');
  assert.equal(await unseal(env, s), 'hello');
  assert.equal(await unseal({ SESSION_KEY: 'other'.repeat(10) }, s), null, 'another key cannot read it');
  assert.equal(cleanPath('/MASTERS//Night Drive.wav'), '/MASTERS/Night Drive.wav');
  for (const bad of ['MASTERS/x.wav', '/a/../b.wav', '', 5]) assert.throws(() => cleanPath(bad));
});

test('pcloud: save app, connect with OAuth, make links, bridge uses paths', async () => {
  const env = makeEnv();
  let st = await (await call(env, '/api/pcloud')).json();
  assert.equal(st.redirectUri, 'http://localhost:8787/api/pcloud/callback');
  assert.equal(st.appSaved, false);
  assert.equal((await call(env, '/api/pcloud', {}, 'guest@x.test')).status, 403, 'admins only');
  assert.equal((await call(env, '/api/pcloud/connect')).status, 400, 'no app yet');

  assert.equal((await call(env, '/api/pcloud/app', { method: 'PUT', body: { clientId: 'ab cd', clientSecret: 'Sekret123abc' } })).status, 400);
  let res = await call(env, '/api/pcloud/app', { method: 'PUT', body: { clientId: 'I0OLqTest', clientSecret: 'Sekret123abc' } });
  assert.equal(res.status, 200);
  const stored = env.db.prepare('SELECT client_secret FROM pcloud_connection').get();
  assert.doesNotMatch(stored.client_secret, /Sekret/, 'secret stored encrypted');
  st = await (await call(env, '/api/pcloud')).json();
  assert.equal(st.appSaved, true);
  assert.equal(JSON.stringify(st).includes('Sekret'), false, 'secret never sent back');

  // Off to pCloud with a one-time state.
  res = await call(env, '/api/pcloud/connect');
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('location'));
  assert.equal(to.origin + to.pathname, 'https://my.pcloud.com/oauth2/authorize');
  assert.equal(to.searchParams.get('client_id'), 'I0OLqTest');
  assert.equal(to.searchParams.get('response_type'), 'code');
  assert.equal(to.searchParams.get('redirect_uri'), 'http://localhost:8787/api/pcloud/callback');
  const state = to.searchParams.get('state');
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.match(res.headers.get('set-cookie'), /Path=\/api\/pcloud; HttpOnly; Secure/);

  // Wrong state / no cookie / foreign host / bad code: refused, nothing saved.
  const cb = (q, c = cookie) => call(env, `/api/pcloud/callback?${q}`, { headers: c ? { cookie: c } : {} });
  assert.match((await cb(`code=good-code&state=nope&hostname=eapi.pcloud.com`)).headers.get('location'), /pcloud=expired/);
  assert.match((await cb(`code=good-code&state=${state}&hostname=eapi.pcloud.com`, null)).headers.get('location'), /pcloud=expired/);
  assert.match((await cb(`code=good-code&state=${state}&hostname=evil.example.com`)).headers.get('location'), /pcloud=failed/);
  assert.match((await cb(`code=bad-code&state=${state}&hostname=eapi.pcloud.com`)).headers.get('location'), /pcloud=failed/);
  assert.equal((await (await call(env, '/api/pcloud')).json()).connected, false);

  // The real way back.
  calls = [];
  res = await cb(`code=good-code&state=${state}&locationid=2&hostname=eapi.pcloud.com`);
  assert.match(res.headers.get('location'), /pcloud=connected/);
  const tokenCall = calls.find((c) => c.url.pathname === '/oauth2_token');
  assert.equal(tokenCall.url.host, 'eapi.pcloud.com');
  assert.equal(tokenCall.init.method, 'POST', 'secret goes in the body, not the URL');
  assert.equal(tokenCall.url.search, '');
  assert.doesNotMatch(env.db.prepare('SELECT token FROM pcloud_connection').get().token, /TOKEN/);
  st = await (await call(env, '/api/pcloud')).json();
  assert.deepEqual([st.connected, st.hostname, st.connectedBy], [true, 'eapi.pcloud.com', 'obi@octogvng.test']);

  // Test link from the STUDIO card.
  res = await call(env, '/api/pcloud/test', { method: 'POST', body: { path: '/MASTERS/Night Drive MASTER.wav' } });
  assert.equal((await res.json()).link, 'https://e.pcloud.link/publink/show?code=XZabc123');
  assert.equal((await call(env, '/api/pcloud/test', { method: 'POST', body: { path: '/MASTERS/missing.wav' } })).status, 404);

  // The studio Mac sends only the path: the delivery gets a pCloud link.
  const bridge = (path, body) => call(env, path, { method: 'POST', body, headers: { 'x-bridge-dev': 'dev-key-123' } });
  res = await bridge('/api/bridge/deliveries', { externalId: 'D-1', song: 'Night Drive', artist: 'Raq Baby', kind: 'master', pcloudPath: '/MASTERS/Night Drive MASTER.wav' });
  assert.equal(res.status, 201);
  const v = env.db.prepare('SELECT source_kind, source_url FROM versions').get();
  assert.deepEqual([v.source_kind, v.source_url], ['pcloud', 'https://e.pcloud.link/publink/show?code=XZabc123']);
  res = await bridge('/api/bridge/deliveries', { externalId: 'D-2', song: 'Night Drive', kind: 'mix', pcloudPath: '/MIXES/missing.wav'.replace('MIXES', 'MASTERS') });
  assert.equal(res.status, 404, 'missing file: the Mac parks it');
  res = await bridge('/api/bridge/beats', { pcloudPath: '/BEAT-LIBRARY/Hellcat.wav', title: 'Hellcat' });
  assert.equal(res.status, 201);

  // Disconnect: the bridge is told pCloud is not connected.
  assert.equal((await call(env, '/api/pcloud', { method: 'DELETE' })).status, 200);
  res = await bridge('/api/bridge/deliveries', { externalId: 'D-3', song: 'Night Drive', kind: 'mix', pcloudPath: '/MIXES/x.wav' });
  assert.equal(res.status, 409);
  assert.equal((await (await call(env, '/api/pcloud')).json()).appSaved, true, 'app kept, only the login dropped');
});
