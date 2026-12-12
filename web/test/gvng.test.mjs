// GVNG: chat with audiences, guests, deletes, Octo commands, and the live
// room (presence + boop relay) with fake WebSockets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker, { GvngRoom } from '../src/index.js';
import { answer } from '../src/octo.js';

function d1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

function makeEnv(extra = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of ['0001_init.sql', '0002_tags.sql', '0003_music_people.sql', '0004_library_parity.sql', '0005_gvng.sql', '0006_people_parity.sql', '0007_beat_versions.sql', '0008_studio_bridge.sql', '0009_send_review_voice_notes.sql', '0010_pcloud.sql', '0011_devices.sql']) {
    db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const assets = { fetch: async () => new Response('asset', { headers: { 'content-type': 'text/html' } }) };
  return {
    db,
    DB: d1(db),
    ASSETS: assets,
    DEV_USER_EMAIL: 'obi@octogvng.test',
    ADMIN_EMAILS: 'obi@octogvng.test',
    GVNG_EMAILS: 'obi@octogvng.test, slice@octogvng.test',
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

test('chat: audiences, guests, items, deletes', async () => {
  const env = makeEnv();
  await call(env, '/api/me');
  await call(env, '/api/me', {}, 'raq@guest.test');

  let res = await call(env, '/api/me');
  assert.equal((await res.json()).gvng, true);
  res = await call(env, '/api/me', {}, 'raq@guest.test');
  assert.equal((await res.json()).gvng, false);

  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { body: 'gvng only', audience: 'gvng' } });
  assert.equal(res.status, 201);
  const { message } = await res.json();
  assert.equal(message.name, 'obi');
  assert.equal(message.audience, 'gvng');

  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { body: 'hi all', audience: 'everyone' } });
  assert.equal(res.status, 201);

  // Guests can't post to OctoGVNG, and don't see its messages.
  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { body: 'sneaky', audience: 'gvng' } }, 'raq@guest.test');
  assert.equal(res.status, 403);
  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { body: 'hey from raq', audience: 'everyone' } }, 'raq@guest.test');
  assert.equal(res.status, 201);
  const raqMsg = (await res.json()).message;

  res = await call(env, '/api/gvng/messages', {}, 'raq@guest.test');
  let data = await res.json();
  assert.deepEqual(data.messages.map((m) => m.body), ['hi all', 'hey from raq']);
  res = await call(env, '/api/gvng/messages');
  data = await res.json();
  assert.deepEqual(data.messages.map((m) => m.body), ['gvng only', 'hi all', 'hey from raq']);

  // Empty messages are refused.
  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { body: '   ' } });
  assert.equal(res.status, 400);

  // Posting a beat into the chat.
  res = await call(env, '/api/beats', { method: 'POST', body: { link: 'https://www.dropbox.com/scl/fi/a/Hellcat.wav?rlkey=k&dl=0', title: 'Hellcat' } });
  const { beat } = await res.json();
  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { beatId: beat.id } });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).message.item, { type: 'beat', id: beat.id, title: 'Hellcat' });
  res = await call(env, '/api/gvng/messages', { method: 'POST', body: { songId: '00000000-0000-4000-8000-000000000000' } });
  assert.equal(res.status, 404);

  // Only the author or an admin deletes.
  res = await call(env, `/api/gvng/messages/${message.id}`, { method: 'DELETE' }, 'slice@octogvng.test');
  assert.equal(res.status, 403);
  res = await call(env, `/api/gvng/messages/${raqMsg.id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  res = await call(env, '/api/gvng/messages', {}, 'raq@guest.test');
  assert.deepEqual((await res.json()).messages.map((m) => m.body), ['hi all']);

  // Display names.
  res = await call(env, '/api/me', { method: 'PATCH', body: { name: 'Obi' } });
  assert.equal((await res.json()).name, 'Obi');
  res = await call(env, '/api/gvng/messages');
  assert.equal((await res.json()).messages[0].name, 'Obi');
});

test('without GVNG_EMAILS every member is OctoGVNG', async () => {
  const env = makeEnv({ GVNG_EMAILS: '' });
  const res = await call(env, '/api/gvng/messages', { method: 'POST', body: { body: 'yo', audience: 'gvng' } }, 'anyone@x.test');
  assert.equal(res.status, 201);
});

test('posting fans out through the room with the right audience', async () => {
  const sent = [];
  const stub = { fetch: async (url, init) => { sent.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null }); return new Response('ok'); } };
  const env = makeEnv({ GVNG: { idFromName: (n) => n, get: () => stub } });
  await call(env, '/api/gvng/messages', { method: 'POST', body: { body: 'secret', audience: 'gvng' } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://gvng/broadcast');
  assert.equal(sent[0].body.audience, 'gvng');
  assert.equal(sent[0].body.payload.type, 'message');
  assert.equal(sent[0].body.payload.message.body, 'secret');

  // The live endpoint needs a WebSocket upgrade, and sets identity headers.
  let res = await call(env, '/api/gvng/live');
  assert.equal(res.status, 426);
  let seen;
  stub.fetch = async (url, init) => { seen = { url: String(url), headers: init.headers }; return new Response('fake-upgrade'); };
  res = await call(env, '/api/gvng/live', { headers: { upgrade: 'websocket' } }, 'raq@guest.test');
  assert.equal(seen.url, 'https://gvng/connect');
  assert.equal(seen.headers.get('x-member'), 'raq@guest.test');
  assert.equal(seen.headers.get('x-gvng'), '0');
});

// ---------- the room ----------

class FakeSocket {
  constructor() {
    this.readyState = 1;
    this.out = [];
    this.att = null;
  }
  send(d) { this.out.push(JSON.parse(d)); }
  close() { this.readyState = 3; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
  last(type) { return [...this.out].reverse().find((m) => m.type === type); }
}

function makeRoom(env) {
  const sockets = [];
  const ctx = {
    acceptWebSocket: (ws) => sockets.push(ws),
    getWebSockets: () => sockets,
    setWebSocketAutoResponse: () => {},
  };
  const room = new GvngRoom(ctx, env);
  // Stand in for WebSocketPair / 101 responses, which only exist in Workers.
  room.join = async (email, name, gvng) => {
    const server = new FakeSocket();
    globalThis.WebSocketPair = function () { return { 0: {}, 1: server }; };
    const R = globalThis.Response;
    globalThis.Response = class extends R { constructor(b, init = {}) { super(b, { ...init, status: init.status === 101 ? 200 : init.status }); } };
    try {
      await room.fetch(new Request('https://gvng/connect', { headers: { 'x-member': email, 'x-name': name, 'x-gvng': gvng ? '1' : '0' } }));
    } finally {
      globalThis.Response = R;
    }
    return server;
  };
  return { room, sockets };
}

test('room: presence, playing status, boop relay respects the audience', async () => {
  const env = makeEnv();
  const { room } = makeRoom(env);
  const obi = await room.join('obi@octogvng.test', 'Obi', true);
  const slice = await room.join('slice@octogvng.test', 'slice', true);
  const raq = await room.join('raq@guest.test', 'raq', false);

  assert.deepEqual(obi.last('presence').online.map((p) => p.name), ['Obi', 'raq', 'slice']);
  assert.equal(raq.out[0].type, 'hello');

  await room.webSocketMessage(slice, JSON.stringify({ type: 'status', playing: 'Night Drive' }));
  assert.equal(obi.last('presence').online.find((p) => p.name === 'slice').playing, 'Night Drive');

  const audio = Buffer.from('fake-opus-audio').toString('base64');
  await room.webSocketMessage(obi, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'audio/webm', seconds: 2.4, audio }));
  assert.equal(slice.last('boop').audio, audio);
  assert.equal(slice.last('boop').message.kind, 'boop');
  assert.equal(slice.last('boop').message.seconds, 2.4);
  assert.equal(raq.last('boop'), undefined, 'guest does not hear an OctoGVNG boop');

  // A guest can only boop everyone.
  await room.webSocketMessage(raq, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'audio/webm', seconds: 2, audio }));
  assert.equal(raq.last('error').message, 'Guests can only boop everyone online.');
  await room.webSocketMessage(raq, JSON.stringify({ type: 'boop', audience: 'everyone', mime: 'audio/webm', seconds: 1, audio }));
  assert.equal(obi.last('boop').message.member, 'raq@guest.test');

  // Bad audio is refused and nothing is stored.
  await room.webSocketMessage(obi, JSON.stringify({ type: 'boop', audience: 'gvng', mime: 'text/html', seconds: 2, audio }));
  assert.equal(obi.last('error').message, 'That boop could not be sent.');

  // History rows only, no audio stored.
  const rows = env.db.prepare("SELECT member, audience, kind, body, seconds FROM messages ORDER BY created_at").all();
  assert.deepEqual(rows.map((r) => [r.member, r.audience, r.kind, r.body]), [
    ['obi@octogvng.test', 'gvng', 'boop', ''],
    ['raq@guest.test', 'everyone', 'boop', ''],
  ]);

  // Leaving updates everyone's roster.
  raq.readyState = 3;
  await room.webSocketClose(raq, 1001);
  assert.deepEqual(obi.last('presence').online.map((p) => p.name), ['Obi', 'slice']);

  // Broadcasts from the Worker honour the audience.
  const before = raq.out.length;
  await room.fetch(new Request('https://gvng/broadcast', { method: 'POST', body: JSON.stringify({ audience: 'gvng', payload: { type: 'message', message: { id: 'x' } } }) }));
  assert.equal(slice.last('message').message.id, 'x');
  assert.equal(raq.out.length, before);
  const p = await (await room.fetch(new Request('https://gvng/presence'))).json();
  assert.equal(p.online.length, 2);
});

test('octo answers', async () => {
  const env = makeEnv();
  await call(env, '/api/me');
  let r = await answer(env, 'help');
  assert.match(r.reply, /what’s new/);
  r = await answer(env, 'octo show storage');
  assert.match(r.reply, /studio Mac/);
  r = await answer(env, 'what’s new?');
  assert.equal(r.reply, 'Nothing new in the last 7 days.');

  await call(env, '/api/beats', { method: 'POST', body: { link: 'https://www.dropbox.com/scl/fi/a/Hellcat.wav?rlkey=k&dl=0', title: 'Hellcat' } });
  const beat = (await (await call(env, '/api/beats')).json()).beats[0];
  r = await answer(env, 'what’s new');
  assert.equal(r.items[0].title, 'Hellcat');
  assert.match(r.items[0].detail, /new beat · obi/);

  const send = await (await call(env, `/api/beats/${beat.id}/sends`, { method: 'POST', body: { recipient: 'Jane A&R' } })).json();
  r = await answer(env, 'not opened');
  assert.equal(r.items[0].detail.split(' · ')[0], 'Jane A&R');

  const token = String(send.send.url || send.send.link || '').split('/b/')[1];
  assert.ok(token, 'send link has a token');
  await call(env, `/api/public/sends/${token}/events`, { method: 'POST', body: { kind: 'play' } });
  r = await answer(env, 'not opened');
  assert.equal(r.reply, 'Every link you sent has been opened.');
  r = await answer(env, 'who played hellcat');
  assert.equal(r.items[0].detail.split(' · ')[0], 'Jane A&R played');
  r = await answer(env, 'chi ha sentito New Song');
  assert.match(r.reply, /Nobody has listened to “New Song”/);

  await call(env, `/api/beats/${beat.id}/like`, { method: 'POST' });
  r = await answer(env, 'most liked');
  assert.deepEqual(r.items.map((i) => [i.title, i.detail]), [['Hellcat', '♥ 1']]);

  r = await answer(env, 'who’s online');
  assert.match(r.reply, /obi/);

  const res = await call(env, '/api/octo', { method: 'POST', body: { command: 'blah' } });
  assert.match((await res.json()).reply, /didn’t get that/);
});
