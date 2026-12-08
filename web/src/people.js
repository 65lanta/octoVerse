// PEOPLE: the shared GVNG directory (artists, producers / ProducerVerse,
// labels, A&Rs, engineers, sync, music supervisors).
// Members see names, roles and contacts; the rest of an imported record
// (legal name, PRO, IPI, publisher...) is admin-only.
import { HttpError, ID_RE, body, isAdmin, json, now, parseList, requireAdmin, stringList, text } from './http.js';
import { SEND_ITEM, SEND_ITEM_JOINS, SEND_STATS, sendRow } from './sends.js';
import { appleMusicIn, instagramIn } from './library.js';

export const GROUPS = [
  { key: 'octogvng', label: 'OctoGVNG' },
  { key: 'ar', label: 'A&Rs' },
  { key: 'artist', label: 'Artists' },
  { key: 'producerverse', label: 'ProducerVerse' },
  { key: 'label', label: 'Labels' },
  { key: 'engineer', label: 'Engineers' },
  { key: 'sync', label: 'Sync' },
  { key: 'music_supervisor', label: 'Music supervisors' },
  { key: 'other', label: 'Other' },
];
const GROUP_KEYS = GROUPS.map((g) => g.key);
const GVNG_RE = /octo\s*gvng|octogvng|gvng/i;

// Same rules as the local app's people-domain: first role decides the group,
// producers split into OctoGVNG and ProducerVerse.
export function groupFor(roles, producerGroup) {
  const role = String(roles[0] || '').toLowerCase();
  if (role === 'producer') return GVNG_RE.test(producerGroup || '') ? 'octogvng' : 'producerverse';
  if (role === 'a&r' || role === 'ar') return 'ar';
  if (role === 'music supervisor' || role === 'music_supervisor') return 'music_supervisor';
  return GROUP_KEYS.includes(role) ? role : 'other';
}

function personRow(r, admin) {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    roles: parseList(r.roles),
    group: r.group_key,
    producerGroup: r.producer_group,
    parentId: r.parent_id,
    parentName: r.parent_name ?? null,
    emails: parseList(r.emails),
    phones: parseList(r.phones),
    notes: r.notes,
    instagram: r.instagram ?? null,
    appleMusic: r.apple_music ? JSON.parse(r.apple_music) : null,
    source: r.source,
    status: r.status,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by,
    sends: r.send_count ?? undefined,
    lastSentAt: r.last_sent_at ?? undefined,
    ...(admin ? { extra: JSON.parse(r.extra || '{}') } : {}),
  };
}

const PERSON_COLUMNS = `p.*, (SELECT name FROM people x WHERE x.id = p.parent_id) AS parent_name,
  (SELECT COUNT(*) FROM sends s WHERE s.person_id = p.id) AS send_count,
  (SELECT MAX(created_at) FROM sends s WHERE s.person_id = p.id) AS last_sent_at`;

async function getPerson(env, id) {
  const row = await env.DB.prepare(`SELECT ${PERSON_COLUMNS} FROM people p WHERE p.id = ?`).bind(id).first();
  if (!row || row.status !== 'active') throw new HttpError(404, 'Person not found.');
  return row;
}

export async function listPeople(env, member) {
  const { results } = await env.DB.prepare(
    `SELECT ${PERSON_COLUMNS} FROM people p WHERE p.status = 'active' ORDER BY p.name COLLATE NOCASE LIMIT 5000`,
  ).all();
  const admin = isAdmin(env, member);
  return json({ groups: GROUPS, people: results.map((r) => personRow(r, admin)) });
}

export async function personDetail(env, member, id, origin) {
  const row = await getPerson(env, id);
  const { results } = await env.DB.prepare(
    `SELECT ${SEND_STATS}, ${SEND_ITEM} FROM sends s ${SEND_ITEM_JOINS} WHERE s.person_id = ? ORDER BY s.created_at DESC LIMIT 200`,
  )
    .bind(id)
    .all();
  return json({ person: personRow(row, isAdmin(env, member)), sends: results.map((s) => sendRow(s, origin)) });
}

async function parentRef(env, v, selfId) {
  if (!v) return null;
  if (typeof v !== 'string' || !ID_RE.test(v) || v === selfId) throw new HttpError(400, 'Unknown label / company.');
  const p = await env.DB.prepare("SELECT id FROM people WHERE id = ? AND status = 'active'").bind(v).first();
  if (!p) throw new HttpError(400, 'Unknown label / company.');
  return p.id;
}

function personFields(input, base = {}) {
  const pick = (k) => (input[k] === undefined ? base[k] : input[k]);
  const roles = stringList(pick('roles'), 6, 40).map((r) => r.toLowerCase());
  const producerGroup = text(pick('producerGroup'), 40);
  return {
    kind: pick('kind') === 'organization' ? 'organization' : 'person',
    name: text(pick('name'), 160),
    roles,
    group: groupFor(roles, producerGroup),
    producerGroup,
    emails: stringList(pick('emails'), 5, 200),
    phones: stringList(pick('phones'), 5, 60),
    notes: text(pick('notes'), 4000),
  };
}

export async function createPerson(request, env, member) {
  const input = await body(request);
  const f = personFields(input);
  if (!f.name) throw new HttpError(400, 'Name is required.');
  const id = crypto.randomUUID();
  const parentId = await parentRef(env, input.parentId, id);
  const t = now();
  await env.DB.prepare(
    `INSERT INTO people (id, kind, name, roles, group_key, producer_group, parent_id, emails, phones, notes, instagram, apple_music, source, created_at, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'octoverse-web', ?, ?, ?)`,
  )
    .bind(
      id, f.kind, f.name, JSON.stringify(f.roles), f.group, f.producerGroup, parentId, JSON.stringify(f.emails), JSON.stringify(f.phones), f.notes,
      instagramIn(input.instagram) ?? null, appleMusicIn(input.appleMusic) ?? null, t, t, member,
    )
    .run();
  return json({ person: personRow(await getPerson(env, id), isAdmin(env, member)) }, 201);
}

export async function updatePerson(request, env, member, id) {
  const row = await getPerson(env, id);
  const input = await body(request);
  const base = { ...personRow(row, true) };
  const f = personFields(input, base);
  if (!f.name) throw new HttpError(400, 'Name is required.');
  const parentId = input.parentId === undefined ? row.parent_id : await parentRef(env, input.parentId, id);
  const instagram = instagramIn(input.instagram);
  const apple = appleMusicIn(input.appleMusic);
  await env.DB.prepare(
    `UPDATE people SET kind = ?, name = ?, roles = ?, group_key = ?, producer_group = ?, parent_id = ?, emails = ?, phones = ?, notes = ?,
       instagram = ?, apple_music = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
  )
    .bind(
      f.kind, f.name, JSON.stringify(f.roles), f.group, f.producerGroup, parentId, JSON.stringify(f.emails), JSON.stringify(f.phones), f.notes,
      instagram === undefined ? row.instagram : instagram, apple === undefined ? row.apple_music : apple, now(), member, id,
    )
    .run();
  return json({ person: personRow(await getPerson(env, id), isAdmin(env, member)) });
}

export async function archivePerson(env, member, id) {
  requireAdmin(env, member);
  await getPerson(env, id);
  await env.DB.prepare("UPDATE people SET status = 'archived', updated_at = ?, updated_by = ? WHERE id = ?").bind(now(), member, id).run();
  return json({ archived: true });
}

// ---------- import from the local app (OCTOVERSE_PEOPLE_V2 / OCTOVERSE_PRODUCERVERSE_V2) ----------

const IMPORT_FORMATS = new Set(['OCTOVERSE_PEOPLE_V2', 'OCTOVERSE_PRODUCERVERSE_V2']);
const MAPPED_KEYS = new Set([
  'id', 'entityType', 'displayName', 'roles', 'producerGroup', 'contacts', 'relationships', 'notes', 'status', 'source',
  'createdAt', 'updatedAt', 'lastModifiedBy',
]);

export function personFromEntity(e, t, member) {
  if (!e || typeof e !== 'object') return null;
  const name = text(e.displayName, 160);
  if (!name) return null;
  const roles = stringList(e.roles, 6, 40).map((r) => r.toLowerCase());
  const producerGroup = text(e.producerGroup, 40);
  const contacts = e.contacts && typeof e.contacts === 'object' ? e.contacts : {};
  const { emails, phones, ...otherContacts } = contacts;
  const extra = Object.fromEntries(Object.entries(e).filter(([k]) => !MAPPED_KEYS.has(k)));
  if (Object.values(otherContacts).some((v) => v)) extra.contacts = otherContacts;
  const signed = Array.isArray(e.relationships) ? e.relationships.find((r) => r && r.type === 'signed_to') : null;
  return {
    id: typeof e.id === 'string' && ID_RE.test(e.id) ? e.id : crypto.randomUUID(),
    kind: e.entityType === 'organization' ? 'organization' : 'person',
    name,
    roles: JSON.stringify(roles),
    group_key: groupFor(roles, producerGroup),
    producer_group: producerGroup,
    parent_id: signed && typeof signed.targetId === 'string' && ID_RE.test(signed.targetId) ? signed.targetId : null,
    emails: JSON.stringify(stringList(emails, 5, 200)),
    phones: JSON.stringify(stringList(phones, 5, 60)),
    notes: text(e.notes, 4000),
    extra: JSON.stringify(extra),
    source: text(e.source, 60) || 'octoverse-import',
    status: e.status === 'archived' ? 'archived' : 'active',
    created_at: text(e.createdAt, 40) || t,
    updated_at: t,
    updated_by: member,
  };
}

const COLS = ['id', 'kind', 'name', 'roles', 'group_key', 'producer_group', 'parent_id', 'emails', 'phones', 'notes', 'extra', 'source', 'status', 'created_at', 'updated_at', 'updated_by'];

export async function importPeople(request, env, member) {
  requireAdmin(env, member);
  const input = await body(request, 4 * 1024 * 1024);
  const files = Array.isArray(input.files) ? input.files : [input];
  const t = now();
  const rows = [];
  let skipped = 0;
  for (const file of files) {
    if (!file || !IMPORT_FORMATS.has(file.format) || !Array.isArray(file.entities)) {
      throw new HttpError(400, 'Expected an octoVerse People or ProducerVerse export (format OCTOVERSE_PEOPLE_V2 / OCTOVERSE_PRODUCERVERSE_V2).');
    }
    for (const e of file.entities) {
      const row = personFromEntity(e, t, member);
      if (row) rows.push(row);
      else skipped += 1;
    }
  }
  if (rows.length > 5000) throw new HttpError(400, 'At most 5000 people per import.');
  // Parents may not exist (or not yet): drop dangling links after the upsert.
  const ids = new Set(rows.map((r) => r.id));
  const { results: existing } = await env.DB.prepare('SELECT id FROM people').all();
  for (const r of existing) ids.add(r.id);
  for (const r of rows) if (r.parent_id && !ids.has(r.parent_id)) r.parent_id = null;

  // One upsert statement per chunk keeps the D1 query count low.
  const upsert = `INSERT INTO people (${COLS.join(', ')})
    SELECT ${COLS.map((c) => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?) WHERE true
    ON CONFLICT(id) DO UPDATE SET ${COLS.filter((c) => c !== 'id' && c !== 'created_at').map((c) => `${c} = excluded.${c}`).join(', ')}`;
  const stmts = [];
  for (let i = 0; i < rows.length; i += 400) stmts.push(env.DB.prepare(upsert).bind(JSON.stringify(rows.slice(i, i + 400))));
  if (stmts.length) await env.DB.batch(stmts);
  return json({ imported: rows.length, skipped });
}
