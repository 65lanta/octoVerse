// BEATS → IMPORT: links (files + folders), Dropbox folders copied into
// pCloud, files from the computer streamed to pCloud, names → BPM / key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import worker from '../src/index.js';
import { seal } from '../src/pcloud.js';
import { audioFiles, folderName } from '../src/import.js';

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
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  return { db, DB: d1(db), ASSETS: { fetch: async () => new Response('') }, DEV_USER_EMAIL: 'obi@octogvng.test', ADMIN_EMAILS: 'obi@octogvng.test', SESSION_KEY: 'k'.repeat(64) };
}
async function connectPcloud(env) {
  env.db.prepare("INSERT INTO pcloud_connection (id, client_id, token, hostname) VALUES (1, 'app', ?, 'eapi.pcloud.com')").run(await seal(env, 'TOKEN-1'));
}
const call = (env, path, opts = {}) =>
  worker.fetch(new Request(`http://localhost:8787${path}`, {
    method: opts.method || 'GET',
    headers: { ...(opts.body && !opts.raw ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
    body: opts.raw ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  }), env);

// Fake pCloud (public + authed API) and fake audio hosts.
const FOLDER = {
  name: 'Pack Dec', isfolder: true,
  contents: [
    { name: 'Hellcat 150bpm F#min.wav', fileid: 11, size: 900 },
    { name: 'cover.jpg', fileid: 12 },
    { name: '._Hellcat 150bpm F#min.wav', fileid: 13 },
    { name: 'Alts', isfolder: true, contents: [{ name: 'Hellcat alt.mp3', fileid: 14, size: 500 }] },
  ],
};
let calls = [];
let folders = new Map();
let nextFolder = 100;
let extractPolls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  calls.push({ url: u, init });
  const p = u.searchParams;
  const authed = init.headers?.authorization === 'Bearer TOKEN-1';
  switch (u.pathname) {
    case '/showpublink':
      if (p.get('code') === 'FOLDERcode1') return Response.json({ result: 0, metadata: FOLDER });
      if (p.get('code') === 'EMPTYcode11') return Response.json({ result: 0, metadata: { name: 'x', isfolder: true, contents: [{ name: 'a.txt', fileid: 1 }] } });
      return Response.json({ result: 0, metadata: { name: 'Solo 140 Amin.wav', isfolder: false, fileid: 9, size: 10 } });
    case '/getpublinkdownload':
      return Response.json({ result: 0, hosts: ['c9.pcloud.com'], path: `/dl/${p.get('fileid') || 'one'}/beat.wav` });
    case '/createfolderifnotexists': {
      assert.ok(authed);
      const key = `${p.get('folderid')}/${p.get('name')}`;
      if (!folders.has(key)) folders.set(key, nextFolder++);
      return Response.json({ result: 0, metadata: { folderid: folders.get(key), name: p.get('name'), isfolder: true } });
    }
    case '/uploadfile': {
      assert.ok(authed);
      assert.equal(init.method, 'PUT');
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      return Response.json({ result: 0, fileids: [501], metadata: [{ fileid: 501, name: p.get('filename'), size: bytes.length }] });
    }
    case '/downloadfile':
      assert.ok(authed);
      assert.match(p.get('url'), /dl=1/);
      return Response.json({ result: 0, metadata: [{ fileid: 700, name: p.get('target'), isfolder: false }] });
    case '/extractarchive':
      return Response.json({ result: 0, finished: false, progresshash: 'ph1', hostname: 'eapi3.pcloud.com' });
    case '/extractarchiveprogress':
      assert.equal(u.host, 'eapi3.pcloud.com', 'progress asked on the extracting server');
      extractPolls++;
      return Response.json({ result: 0, finished: extractPolls >= 2, lines: 0 });
    case '/deletefile':
      return Response.json({ result: 0 });
    case '/listfolder':
      return Response.json({ result: 0, metadata: { isfolder: true, contents: [
        { name: '__MACOSX', isfolder: true, contents: [{ name: '._a.wav', fileid: 1 }] },
        { name: 'Night 96 Cmaj.wav', fileid: 801, size: 300 },
        { name: 'Sub', isfolder: true, contents: [{ name: 'Day.aiff', fileid: 802, size: 200 }] },
      ] } });
    case '/getfilepublink':
      assert.ok(authed);
      return Response.json({ result: 0, code: `XZ${p.get("fileid")}abcdef`, link: `https://e.pcloud.link/publink/show?code=XZ${p.get("fileid")}abcdef` });
    default: {
      const res = new Response('RIFF', { status: 206, headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-3/1000' } });
      Object.defineProperty(res, 'url', { value: String(url) });
      return res;
    }
  }
};
test.after(() => { globalThis.fetch = realFetch; });

test('import: helpers', () => {
  assert.equal(folderName(' 65/lanta: "x" '), '65 lanta x');
  assert.equal(folderName(''), 'IMPORTS');
  assert.equal(folderName('..hidden'), 'hidden');
  assert.deepEqual(audioFiles(FOLDER).map((f) => [f.fileid, f.folder]), [[11, null], [14, 'Alts']]);
});

test('import: expand links — Dropbox files, pCloud folders, Dropbox folders, errors', async () => {
  const env = makeEnv();
  const links = [
    'https://www.dropbox.com/scl/fi/aaa/Drill%20140bpm.wav?rlkey=k&dl=0',
    'https://u.pcloud.link/publink/show?code=FOLDERcode1',
    'https://u.pcloud.link/publink/show?code=SOLOcode111',
    'https://www.dropbox.com/scl/fo/fff/ggg?rlkey=z&dl=0',
    'https://u.pcloud.link/publink/show?code=EMPTYcode11',
    'https://example.com/x.wav',
    'https://www.dropbox.com/scl/fi/bbb/notes.pdf?rlkey=k&dl=0',
  ].join('\n');
  const r = await (await call(env, '/api/beats/import/expand', { method: 'POST', body: { links } })).json();
  assert.deepEqual(r.items.map((i) => i.filename), ['Drill 140bpm.wav', 'Hellcat 150bpm F#min.wav', 'Hellcat alt.mp3', 'Solo 140 Amin.wav']);
  assert.equal(r.items[1].link, 'https://u.pcloud.link/publink/show?code=FOLDERcode1&fileid=11');
  assert.equal(r.items[2].folder, 'Pack Dec/Alts');
  assert.match(r.items[0].link, /dl=1/);
  assert.equal(r.folders.length, 1);
  assert.equal(r.errors.length, 3, JSON.stringify(r.errors));

  // A file inside a pCloud folder becomes a beat that streams that file.
  calls = [];
  const res = await call(env, '/api/beats', { method: 'POST', body: { link: r.items[1].link, producer: '65lanta' } });
  assert.equal(res.status, 201);
  const { beat } = await res.json();
  const dl = calls.find((c) => c.url.pathname === '/getpublinkdownload');
  assert.equal(dl.url.searchParams.get('fileid'), '11');
  assert.equal((await call(env, '/api/beats', { method: 'POST', body: { link: r.items[1].link } })).status, 409, 'same file twice is refused');
  const other = await call(env, '/api/beats', { method: 'POST', body: { link: r.items[2].link } });
  assert.equal(other.status, 201, 'another file of the same folder is a different beat');
  assert.equal((await call(env, '/api/beats', { method: 'POST', body: { link: 'https://u.pcloud.link/publink/show?code=FOLDERcode1&fileid=1x' } })).status, 400);
});

test('import: files and Dropbox folders need pCloud connected', async () => {
  const env = makeEnv();
  assert.equal((await (await call(env, '/api/beats/import/status')).json()).pcloud, false);
  let res = await call(env, '/api/beats/import/upload?filename=a.wav&producer=x', { method: 'PUT', raw: 'RIFF', headers: { 'content-length': '4' } });
  assert.equal(res.status, 409);
  res = await call(env, '/api/beats/import/dropbox-folder', { method: 'POST', body: { link: 'https://www.dropbox.com/scl/fo/fff/ggg?rlkey=z&dl=0' } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /STUDIO/);
});

test('import: a file from the computer goes to pCloud BEAT-LIBRARY/<producer>', async () => {
  const env = makeEnv();
  await connectPcloud(env);
  folders = new Map();
  calls = [];
  assert.equal((await call(env, '/api/beats/import/upload?filename=notes.pdf', { method: 'PUT', raw: 'x', headers: { 'content-length': '1' } })).status, 400);
  assert.equal((await call(env, '/api/beats/import/upload?filename=a.wav', { method: 'PUT', raw: 'x', headers: { 'content-length': String(200 * 1024 * 1024) } })).status, 413);
  const res = await call(env, '/api/beats/import/upload?filename=Hellcat%20150%20Amin.wav&producer=65lanta', { method: 'PUT', raw: 'RIFFDATA', headers: { 'content-length': '8' } });
  assert.equal(res.status, 201);
  const up = await res.json();
  assert.equal(up.link, 'https://e.pcloud.link/publink/show?code=XZ501abcdef');
  assert.equal(up.folder, '/OCTOVERSE/BEAT-LIBRARY/65lanta');
  assert.deepEqual([...folders.keys()], ['0/OCTOVERSE', '100/BEAT-LIBRARY', '101/65lanta']);
  const upCall = calls.find((c) => c.url.pathname === '/uploadfile');
  assert.equal(upCall.url.host, 'eapi.pcloud.com');
  assert.equal(upCall.url.searchParams.get('renameifexists'), '1', 'never overwrites');
  assert.equal(upCall.url.searchParams.get('folderid'), '102');
  assert.equal(upCall.url.search.includes('TOKEN'), false, 'token in the header only');
  const beat = await call(env, '/api/beats', { method: 'POST', body: { link: up.link, title: 'Hellcat', bpm: 150, key: 'A min' } });
  assert.equal(beat.status, 201, await beat.clone().text());
});

test('import: a Dropbox folder is copied and unpacked by pCloud, then shared file by file', async () => {
  const env = makeEnv();
  await connectPcloud(env);
  folders = new Map();
  calls = [];
  extractPolls = 0;
  const res = await call(env, '/api/beats/import/dropbox-folder', { method: 'POST', body: { link: 'https://www.dropbox.com/scl/fo/fff/ggg?rlkey=z&dl=0', producer: 'Kid', folder: 'Winter pack' } });
  const r = await res.json();
  assert.equal(res.status, 200, JSON.stringify(r));
  assert.equal(r.path, '/OCTOVERSE/BEAT-LIBRARY/Kid/Winter pack');
  assert.deepEqual(r.items.map((i) => [i.filename, i.folder, i.link]), [
    ['Night 96 Cmaj.wav', 'Winter pack', 'https://e.pcloud.link/publink/show?code=XZ801abcdef'],
    ['Day.aiff', 'Winter pack/Sub', 'https://e.pcloud.link/publink/show?code=XZ802abcdef'],
  ]);
  assert.ok(calls.some((c) => c.url.pathname === '/deletefile' && c.url.searchParams.get('fileid') === '700'), 'zip removed');
  assert.equal((await call(env, '/api/beats/import/dropbox-folder', { method: 'POST', body: { link: 'https://www.dropbox.com/scl/fi/x/a.wav?dl=0' } })).status, 400);
});

test('import: BPM, key and title read from file names', () => {
  const src = readFileSync(new URL('../public/beat-import.js', import.meta.url), 'utf8');
  const ctx = { module: { exports: {} }, console };
  vm.runInNewContext(src, ctx);
  const { parseName } = ctx.module.exports;
  const p = (n) => { const r = parseName(n); return [r.title, r.bpm, r.key]; };
  assert.deepEqual(p('Hellcat_150bpm_F#min.wav'), ['Hellcat 150bpm F#min', 150, 'F# min']);
  assert.deepEqual(p('Night Drive 96 Cmaj.aiff'), ['Night Drive 96 Cmaj', 96, 'C maj']);
  assert.deepEqual(p('ozone (Am) 142.wav'), ['ozone (Am) 142', 142, 'A min']);
  assert.deepEqual(p('Beat 2.wav'), ['Beat 2', null, null]);
  assert.deepEqual(p('Free @ BPM 128 - Gb minor.mp3'), ['Free @ BPM 128 - Gb minor', 128, 'Gb min']);
  assert.deepEqual(p('2024 vibes.wav').slice(1), [null, null]);
});
