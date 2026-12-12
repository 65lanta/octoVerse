// PEOPLE parity: primary contact, typed relationships, Octobill seed mode,
// ProducerVerse rows from CSV, export, versioned backups and restore.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import worker from '../src/index.js';

function d1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  // D1 runs a batch as one transaction.
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of list) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

const MIGRATIONS = ['0001_init.sql', '0002_tags.sql', '0003_music_people.sql', '0004_library_parity.sql', '0005_gvng.sql', '0006_people_parity.sql', '0007_beat_versions.sql', '0008_studio_bridge.sql', '0009_send_review_voice_notes.sql', '0010_pcloud.sql', '0011_devices.sql'];

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of MIGRATIONS) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  const assets = { fetch: async () => new Response('asset', { headers: { 'content-type': 'text/html' } }) };
  return { db, DB: d1(db), ASSETS: assets, ADMIN_EMAILS: 'obi@octogvng.test' };
}

async function call(env, path, opts = {}, as = 'obi@octogvng.test') {
  const res = await worker.fetch(
    new Request(`http://localhost:8787${path}`, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    { ...env, DEV_USER_EMAIL: as },
  );
  const textOut = await res.text();
  let data = null;
  try {
    data = JSON.parse(textOut);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data, text: textOut, headers: res.headers };
}

// The browser-side importer, loaded the way the page loads it.
function browserImporter() {
  const ctx = vm.createContext({ console, TextDecoder, Blob, Response, window: {} });
  vm.runInContext(readFileSync(new URL('../public/people-import.js', import.meta.url), 'utf8'), ctx);
  return ctx;
}

test('primary contact and typed relationships', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/people', { method: 'POST', body: { name: 'Demo Records', kind: 'organization', roles: 'label', primaryContact: 'Jane (A&R)' } });
  const label = r.data.person;
  assert.equal(label.primaryContact, 'Jane (A&R)');
  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Raq Baby', roles: 'artist' } }, 'slice@octogvng.test');
  const raq = r.data.person;
  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Big Mgmt', kind: 'organization', roles: 'other' } });
  const mgmt = r.data.person;

  // Members can link people.
  r = await call(env, `/api/people/${raq.id}/relationships`, { method: 'POST', body: { type: 'managed by', toId: mgmt.id, note: 'since 2025' } }, 'slice@octogvng.test');
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.relationships.map((x) => [x.label, x.personName, x.note]), [['managed by', 'Big Mgmt', 'since 2025']]);
  r = await call(env, `/api/people/${raq.id}/relationships`, { method: 'POST', body: { type: 'managed_by', toId: mgmt.id } });
  assert.equal(r.status, 409, 'no duplicates');
  r = await call(env, `/api/people/${raq.id}/relationships`, { method: 'POST', body: { type: 'best friends', toId: mgmt.id } });
  assert.equal(r.status, 400);
  r = await call(env, `/api/people/${raq.id}/relationships`, { method: 'POST', body: { type: 'signed_to', toId: raq.id } });
  assert.equal(r.status, 400, 'not with yourself');

  // Seen from the other side, with the inverse wording.
  r = await call(env, `/api/people/${mgmt.id}`);
  assert.deepEqual(r.data.relationships.map((x) => [x.label, x.personName, x.outgoing]), [['manages', 'Raq Baby', false]]);

  r = await call(env, `/api/relationships/${r.data.relationships[0].id}`, { method: 'DELETE' }, 'slice@octogvng.test');
  assert.equal(r.status, 200);
  r = await call(env, `/api/people/${raq.id}`);
  assert.equal(r.data.relationships.length, 0);
});

test('Octobill snapshot seeds once and never overwrites; billing data stays out', async () => {
  const env = makeEnv();
  const imp = browserImporter();
  const snapshot = {
    clients: [{ id: 7, name: 'Demo Records', address: '1 Main St', attn: 'Jane', rate: 999, iban: 'IT00X' }],
    artists: [{ id: 3, name: 'Raq Baby', clientId: 7, fee: 1234 }, { id: 4, name: 'Solo Artist' }],
    invoices: [{ id: 1, total: 5000 }],
  };
  const file = imp.octobillPeopleFile(snapshot);
  assert.equal(JSON.stringify(file).includes('IT00X'), false);
  assert.equal(JSON.stringify(file).includes('5000'), false);

  let r = await call(env, '/api/people/import', { method: 'POST', body: { files: [file], mode: 'seed' } });
  assert.deepEqual([r.data.created, r.data.unchanged, r.data.mode], [3, 0, 'seed']);
  r = await call(env, '/api/people');
  const byName = Object.fromEntries(r.data.people.map((p) => [p.name, p]));
  assert.equal(byName['Raq Baby'].parentName, 'Demo Records');
  assert.equal(byName['Demo Records'].group, 'label');
  assert.equal(byName['Demo Records'].primaryContact, 'Jane');
  assert.deepEqual(byName['Demo Records'].extra.contacts, { address: '1 Main St' }, 'address is admin-only');

  // Edit in octoVerse, re-seed: the edit survives.
  await call(env, `/api/people/${byName['Raq Baby'].id}`, { method: 'PATCH', body: { notes: 'edited on the web' } });
  r = await call(env, '/api/people/import', { method: 'POST', body: { files: [imp.octobillPeopleFile(snapshot)], mode: 'seed' } });
  assert.deepEqual([r.data.created, r.data.unchanged], [0, 3]);
  r = await call(env, `/api/people/${byName['Raq Baby'].id}`);
  assert.equal(r.data.person.notes, 'edited on the web');
});

test('ProducerVerse CSV rows: stable ids, extra columns kept, admin-only', async () => {
  const env = makeEnv();
  const imp = browserImporter();
  const csv = 'Producer;Name;PRO;Author IPI Number;email;producerGroup;Instagram Followers\n"Kiebii";"Kie Bii";SIAE;111;kie@x.test;OctoGVNG;12000\nCommunity Kid;;;;;;\n';
  const rows = imp.parseCsvRows(csv);
  assert.equal(rows.length, 2);
  const file = imp.producerverseFile(rows, 'Database.csv');
  const again = imp.producerverseFile(imp.parseCsvRows(csv), 'Database.csv');
  assert.equal(file.entities[0].id, again.entities[0].id, 'same sheet → same ids');
  assert.match(file.entities[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(file.entities[1].incomplete, true);

  let r = await call(env, '/api/people/import', { method: 'POST', body: { files: [file] } });
  assert.equal(r.data.created, 2);
  r = await call(env, '/api/people/import', { method: 'POST', body: { files: [again] } });
  assert.deepEqual([r.data.created, r.data.updated], [0, 2]);

  r = await call(env, '/api/people');
  const kie = r.data.people.find((p) => p.name === 'Kiebii');
  assert.equal(kie.group, 'octogvng');
  assert.equal(kie.extra.legalName, 'Kie Bii');
  assert.equal(kie.extra.pro, 'SIAE');
  assert.deepEqual(kie.extra.extraSourceFields, { 'Instagram Followers': '12000' });
  r = await call(env, '/api/people', {}, 'slice@octogvng.test');
  assert.equal(r.data.people.find((p) => p.name === 'Kiebii').extra, undefined);
  assert.equal(r.data.people.find((p) => p.name === 'Community Kid').group, 'producerverse');
});

test('export, backups and restore', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/people', { method: 'POST', body: { name: 'Demo Records', kind: 'organization', roles: 'label' } });
  const label = r.data.person;
  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Raq Baby', roles: 'artist', parentId: label.id, instagram: '@raqbaby', primaryContact: 'mgmt@x.test' } });
  const raq = r.data.person;
  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Big Mgmt', kind: 'organization' } });
  const mgmt = r.data.person;
  await call(env, `/api/people/${raq.id}/relationships`, { method: 'POST', body: { type: 'managed_by', toId: mgmt.id } });

  // Admin-only.
  for (const [path, method] of [['/api/people/export', 'GET'], ['/api/people/backups', 'GET'], ['/api/people/backups', 'POST']]) {
    r = await call(env, path, { method }, 'slice@octogvng.test');
    assert.equal(r.status, 403, `${method} ${path}`);
  }

  r = await call(env, '/api/people/export');
  assert.match(r.headers.get('content-disposition'), /attachment; filename="octoverse-people-/);
  const exported = r.data;
  assert.equal(exported.format, 'OCTOVERSE_PEOPLE_V2');
  const raqOut = exported.entities.find((e) => e.displayName === 'Raq Baby');
  assert.deepEqual(raqOut.relationships, [{ type: 'signed_to', targetId: label.id }, { type: 'managed_by', targetId: mgmt.id }]);
  assert.equal(raqOut.contacts.primaryContact, 'mgmt@x.test');
  assert.equal(raqOut.instagram, '@raqbaby');

  r = await call(env, '/api/people/backups', { method: 'POST' });
  assert.equal(r.status, 201);
  const snap = r.data.backup;
  assert.equal(snap.people, 3);

  // Change things after the backup.
  await call(env, `/api/people/${raq.id}`, { method: 'PATCH', body: { notes: 'later edit', parentId: null } });
  r = await call(env, '/api/people', { method: 'POST', body: { name: 'Added Later' } });
  const later = r.data.person;
  r = await call(env, `/api/people/${raq.id}`);
  await call(env, `/api/relationships/${r.data.relationships[0].id}`, { method: 'DELETE' });
  await call(env, `/api/people/${label.id}`, { method: 'DELETE' });

  r = await call(env, `/api/people/backups/${snap.id}/restore`, { method: 'POST' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.imported, 3);
  const safety = r.data.backupId;

  r = await call(env, '/api/people');
  assert.deepEqual(r.data.people.map((p) => p.name).sort(), ['Big Mgmt', 'Demo Records', 'Raq Baby']);
  const back = r.data.people.find((p) => p.name === 'Raq Baby');
  assert.equal(back.notes, null);
  assert.equal(back.parentName, 'Demo Records');
  assert.equal(back.instagram, '@raqbaby');
  r = await call(env, `/api/people/${raq.id}`);
  assert.deepEqual(r.data.relationships.map((x) => x.label), ['managed by']);
  assert.equal(env.db.prepare('SELECT status FROM people WHERE id = ?').get(later.id).status, 'archived', 'added later → archived, not deleted');

  // The restore took a safety backup first, and it can be downloaded.
  r = await call(env, '/api/people/backups');
  assert.deepEqual(r.data.backups.map((b) => b.reason), [`before restoring ${snap.createdAt.slice(0, 16).replace('T', ' ')}`, 'by hand']);
  r = await call(env, `/api/people/backups/${safety}`);
  assert.equal(r.data.entities.some((e) => e.displayName === 'Added Later'), true);

  // Imports also back up first.
  r = await call(env, '/api/people/import', { method: 'POST', body: { files: [exported], label: 'test' } });
  assert.ok(r.data.backupId);
  r = await call(env, '/api/people/backups');
  assert.equal(r.data.backups[0].reason, 'before import · test');
});
