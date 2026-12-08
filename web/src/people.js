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
    primaryContact: r.primary_contact ?? null,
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
  return json({
    person: personRow(row, isAdmin(env, member)),
    relationships: await relationshipsFor(env, id),
    sends: results.map((s) => sendRow(s, origin)),
  });
}

// ---------- typed relationships ----------

export const RELATIONSHIP_TYPES = {
  signed_to: { label: 'signed to', inverse: 'has signed' },
  managed_by: { label: 'managed by', inverse: 'manages' },
  published_by: { label: 'published by', inverse: 'publishes' },
  works_at: { label: 'works at', inverse: 'team' },
  works_with: { label: 'works with', inverse: 'works with' },
  produces_for: { label: 'produces for', inverse: 'producer' },
  member_of: { label: 'member of', inverse: 'member' },
  other: { label: 'related to', inverse: 'related to' },
};

export function relationshipType(v) {
  const t = String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return RELATIONSHIP_TYPES[t] ? t : null;
}

async function relationshipsFor(env, id) {
  const { results } = await env.DB.prepare(
    `SELECT r.*, a.name AS from_name, a.status AS from_status, b.name AS to_name, b.status AS to_status
     FROM relationships r JOIN people a ON a.id = r.from_id JOIN people b ON b.id = r.to_id
     WHERE r.from_id = ?1 OR r.to_id = ?1 ORDER BY r.type, r.created_at`,
  )
    .bind(id)
    .all();
  return results
    .filter((r) => r.from_status === 'active' && r.to_status === 'active')
    .map((r) => {
      const outgoing = r.from_id === id;
      const t = RELATIONSHIP_TYPES[r.type] || RELATIONSHIP_TYPES.other;
      return {
        id: r.id,
        type: r.type,
        label: outgoing ? t.label : t.inverse,
        outgoing,
        personId: outgoing ? r.to_id : r.from_id,
        personName: outgoing ? r.to_name : r.from_name,
        note: r.note,
        createdAt: r.created_at,
        createdBy: r.created_by,
      };
    });
}

export async function addRelationship(request, env, member, id) {
  await getPerson(env, id);
  const input = await body(request);
  const type = relationshipType(input.type);
  if (!type) throw new HttpError(400, `Pick a relationship: ${Object.values(RELATIONSHIP_TYPES).map((t) => t.label).join(', ')}.`);
  if (typeof input.toId !== 'string' || !ID_RE.test(input.toId) || input.toId === id) throw new HttpError(400, 'Pick someone else in PEOPLE.');
  await getPerson(env, input.toId);
  const rid = crypto.randomUUID();
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO relationships (id, from_id, to_id, type, note, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(rid, id, input.toId, type, text(input.note, 300), now(), member)
    .run();
  if (!res.meta.changes) throw new HttpError(409, 'That relationship is already there.');
  return json({ relationships: await relationshipsFor(env, id) }, 201);
}

export async function deleteRelationship(env, member, rid) {
  const row = await env.DB.prepare('SELECT from_id FROM relationships WHERE id = ?').bind(rid).first();
  if (!row) throw new HttpError(404, 'Relationship not found.');
  await env.DB.prepare('DELETE FROM relationships WHERE id = ?').bind(rid).run();
  return json({ ok: true });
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
    primaryContact: text(pick('primaryContact'), 200),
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
    `INSERT INTO people (id, kind, name, roles, group_key, producer_group, parent_id, emails, phones, primary_contact, notes, instagram, apple_music, source, created_at, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'octoverse-web', ?, ?, ?)`,
  )
    .bind(
      id, f.kind, f.name, JSON.stringify(f.roles), f.group, f.producerGroup, parentId, JSON.stringify(f.emails), JSON.stringify(f.phones), f.primaryContact, f.notes,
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
    `UPDATE people SET kind = ?, name = ?, roles = ?, group_key = ?, producer_group = ?, parent_id = ?, emails = ?, phones = ?, primary_contact = ?, notes = ?,
       instagram = ?, apple_music = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
  )
    .bind(
      f.kind, f.name, JSON.stringify(f.roles), f.group, f.producerGroup, parentId, JSON.stringify(f.emails), JSON.stringify(f.phones), f.primaryContact, f.notes,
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
//
// The browser turns XLSX / CSV ProducerVerse sheets and Octobill snapshots
// into these same formats first (public/people-import.js), so this is the
// only import path. Modes:
//   merge   (default) insert new ids, update existing ones
//   seed    insert new ids only, never touch existing ones (Octobill seed)
//   replace the directory becomes exactly this file (used by restore)
// A backup of the directory is taken before every import.

export const IMPORT_FORMATS = new Set(['OCTOVERSE_PEOPLE_V2', 'OCTOVERSE_PRODUCERVERSE_V2']);
const MAPPED_KEYS = new Set([
  'id', 'entityType', 'displayName', 'roles', 'producerGroup', 'contacts', 'relationships', 'notes', 'status', 'source',
  'createdAt', 'updatedAt', 'lastModifiedBy', 'instagram', 'appleMusic', 'sourceFields',
]);

function safeInstagram(v) {
  try {
    return instagramIn(v) ?? null;
  } catch {
    return null;
  }
}

function safeApple(v) {
  if (!v || typeof v !== 'object') return null;
  try {
    return appleMusicIn({ ...v, confirmed: true }) ?? null;
  } catch {
    return null;
  }
}

export function personFromEntity(e, t, member) {
  if (!e || typeof e !== 'object') return null;
  const name = text(e.displayName, 160);
  if (!name) return null;
  const roles = stringList(e.roles, 6, 40).map((r) => r.toLowerCase());
  const producerGroup = text(e.producerGroup, 40);
  const contacts = e.contacts && typeof e.contacts === 'object' ? e.contacts : {};
  const { emails, phones, primaryContact, ...otherContacts } = contacts;
  const extra = Object.fromEntries(Object.entries(e).filter(([k]) => !MAPPED_KEYS.has(k)));
  if (Object.values(otherContacts).some((v) => v)) extra.contacts = otherContacts;
  const id = typeof e.id === 'string' && ID_RE.test(e.id) ? e.id.toLowerCase() : crypto.randomUUID();
  const links = (Array.isArray(e.relationships) ? e.relationships : [])
    .filter((r) => r && typeof r.targetId === 'string' && ID_RE.test(r.targetId) && r.targetId.toLowerCase() !== id)
    .map((r) => {
      const type = relationshipType(r.type);
      return { type: type || 'other', to: r.targetId.toLowerCase(), note: type ? text(r.note, 300) : text(r.type, 60) };
    });
  const signed = links.find((r) => r.type === 'signed_to');
  return {
    row: {
      id,
      kind: e.entityType === 'organization' ? 'organization' : 'person',
      name,
      roles: JSON.stringify(roles),
      group_key: groupFor(roles, producerGroup),
      producer_group: producerGroup,
      parent_id: signed ? signed.to : null,
      emails: JSON.stringify(stringList(emails, 5, 200)),
      phones: JSON.stringify(stringList(phones, 5, 60)),
      primary_contact: text(primaryContact, 200),
      notes: text(e.notes, 4000),
      instagram: safeInstagram(e.instagram),
      apple_music: safeApple(e.appleMusic),
      extra: JSON.stringify(extra),
      source: text(e.source, 60) || 'octoverse-import',
      status: e.status === 'archived' ? 'archived' : 'active',
      created_at: text(e.createdAt, 40) || t,
      updated_at: t,
      updated_by: member,
    },
    // The first signed_to is the parent; every other link is a relationship.
    links: links.filter((r) => r !== signed).map((r) => ({ from_id: id, to_id: r.to, type: r.type, note: r.note })),
  };
}

const COLS = [
  'id', 'kind', 'name', 'roles', 'group_key', 'producer_group', 'parent_id', 'emails', 'phones', 'primary_contact', 'notes',
  'instagram', 'apple_music', 'extra', 'source', 'status', 'created_at', 'updated_at', 'updated_by',
];
// Fields the local app doesn't know about: a merge keeps the web's value.
const KEEP_ON_MERGE = new Set(['primary_contact', 'instagram', 'apple_music']);

function upsertSql(mode) {
  const select = `INSERT INTO people (${COLS.join(', ')})
    SELECT ${COLS.map((c) => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?) WHERE true`;
  if (mode === 'seed') return `${select} ON CONFLICT(id) DO NOTHING`;
  const set = COLS.filter((c) => c !== 'id' && c !== 'created_at')
    .map((c) => (mode === 'merge' && KEEP_ON_MERGE.has(c) ? `${c} = COALESCE(excluded.${c}, people.${c})` : `${c} = excluded.${c}`))
    .join(', ');
  return `${select} ON CONFLICT(id) DO UPDATE SET ${set}`;
}

const LINK_SQL = `INSERT OR IGNORE INTO relationships (id, from_id, to_id, type, note, created_at, created_by)
  SELECT lower(hex(randomblob(16))), json_extract(value, '$.from_id'), json_extract(value, '$.to_id'), json_extract(value, '$.type'),
    json_extract(value, '$.note'), ?2, ?3
  FROM json_each(?1)
  WHERE json_extract(value, '$.from_id') IN (SELECT id FROM people) AND json_extract(value, '$.to_id') IN (SELECT id FROM people)`;

export function entitiesFromFiles(input) {
  const files = Array.isArray(input.files) ? input.files : [input];
  const entities = [];
  for (const file of files) {
    if (!file || !IMPORT_FORMATS.has(file.format) || !Array.isArray(file.entities)) {
      throw new HttpError(400, 'Expected an octoVerse People or ProducerVerse export (format OCTOVERSE_PEOPLE_V2 / OCTOVERSE_PRODUCERVERSE_V2).');
    }
    entities.push(...file.entities);
  }
  return entities;
}

export async function writeDirectory(env, member, entities, mode) {
  const t = now();
  const rows = [];
  const links = [];
  let skipped = 0;
  const seen = new Set();
  for (const e of entities) {
    const out = personFromEntity(e, t, member);
    if (!out || seen.has(out.row.id)) {
      skipped += 1;
      continue;
    }
    seen.add(out.row.id);
    rows.push(out.row);
    links.push(...out.links);
  }
  if (rows.length > 5000) throw new HttpError(400, 'At most 5000 people per import.');
  // Parents may not exist (or not yet): drop dangling links.
  const ids = new Set(rows.map((r) => r.id));
  const { results: existing } = await env.DB.prepare('SELECT id FROM people').all();
  for (const r of existing) ids.add(r.id);
  for (const r of rows) if (r.parent_id && !ids.has(r.parent_id)) r.parent_id = null;

  const before = new Set(existing.map((r) => r.id));
  const stmts = [];
  // Rows referencing parents go after the parents they point to.
  rows.sort((a, b) => Number(Boolean(a.parent_id)) - Number(Boolean(b.parent_id)));
  for (let i = 0; i < rows.length; i += 400) stmts.push(env.DB.prepare(upsertSql(mode)).bind(JSON.stringify(rows.slice(i, i + 400))));
  if (mode === 'replace') {
    // Not in the file: archived (sends keep pointing at them), and their links go.
    stmts.push(
      env.DB.prepare(`UPDATE people SET status = 'archived', updated_at = ?2, updated_by = ?3
        WHERE status = 'active' AND id NOT IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify([...seen]), t, member),
      env.DB.prepare('DELETE FROM relationships'),
    );
  }
  for (let i = 0; i < links.length; i += 400) stmts.push(env.DB.prepare(LINK_SQL).bind(JSON.stringify(links.slice(i, i + 400)), t, member));
  if (stmts.length) await env.DB.batch(stmts);
  const created = rows.filter((r) => !before.has(r.id)).length;
  return {
    imported: mode === 'seed' ? created : rows.length,
    created,
    updated: mode === 'seed' ? 0 : rows.length - created,
    unchanged: mode === 'seed' ? rows.length - created : 0,
    relationships: links.length,
    skipped,
  };
}

export async function importPeople(request, env, member) {
  requireAdmin(env, member);
  const input = await body(request, 4 * 1024 * 1024);
  const entities = entitiesFromFiles(input);
  const mode = input.mode === 'seed' ? 'seed' : 'merge';
  const backup = await backupPeople(env, member, `before import${input.label ? ` · ${String(input.label).slice(0, 80)}` : ''}`);
  const result = await writeDirectory(env, member, entities, mode);
  return json({ ...result, mode, backupId: backup.id });
}

// ---------- export + versioned backups (admins: they include private fields) ----------

const KEEP_BACKUPS = 30;
const PART_BYTES = 900 * 1024;

function entityFromRow(r, links) {
  const extra = JSON.parse(r.extra || '{}');
  const { contacts: extraContacts, ...rest } = extra;
  return {
    ...rest,
    id: r.id,
    entityType: r.kind,
    displayName: r.name,
    roles: parseList(r.roles),
    producerGroup: r.producer_group || undefined,
    contacts: {
      ...(extraContacts || {}),
      emails: parseList(r.emails),
      phones: parseList(r.phones),
      primaryContact: r.primary_contact || '',
    },
    relationships: [
      ...(r.parent_id ? [{ type: 'signed_to', targetId: r.parent_id }] : []),
      ...links.map((l) => ({ type: l.type, targetId: l.to_id, ...(l.note ? { note: l.note } : {}) })),
    ],
    instagram: r.instagram || undefined,
    appleMusic: r.apple_music ? JSON.parse(r.apple_music) : undefined,
    notes: r.notes || '',
    status: r.status,
    source: r.source || 'octoverse-web',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastModifiedBy: r.updated_by || '',
  };
}

export async function directorySnapshot(env, { includeArchived = false } = {}) {
  const { results: people } = await env.DB.prepare(
    `SELECT * FROM people ${includeArchived ? '' : "WHERE status = 'active'"} ORDER BY name COLLATE NOCASE`,
  ).all();
  const { results: links } = await env.DB.prepare('SELECT from_id, to_id, type, note FROM relationships ORDER BY created_at').all();
  const byFrom = new Map();
  for (const l of links) {
    if (!byFrom.has(l.from_id)) byFrom.set(l.from_id, []);
    byFrom.get(l.from_id).push(l);
  }
  return {
    format: 'OCTOVERSE_PEOPLE_V2',
    schemaVersion: 2,
    updatedAt: now(),
    source: 'octoverse-web',
    entities: people.map((r) => entityFromRow(r, byFrom.get(r.id) || [])),
  };
}

export async function exportPeople(env, member) {
  requireAdmin(env, member);
  const snap = await directorySnapshot(env);
  return new Response(JSON.stringify(snap, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-disposition': `attachment; filename="octoverse-people-${snap.updatedAt.slice(0, 10)}.json"`,
    },
  });
}

export async function backupPeople(env, member, reason) {
  const snap = await directorySnapshot(env);
  const data = JSON.stringify(snap);
  const id = crypto.randomUUID();
  const t = now();
  const stmts = [
    env.DB.prepare('INSERT INTO people_backups (id, reason, people, bytes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, reason, snap.entities.length, data.length, member, t),
  ];
  for (let i = 0, part = 0; i < data.length || part === 0; i += PART_BYTES, part += 1) {
    stmts.push(env.DB.prepare('INSERT INTO people_backup_parts (backup_id, part, data) VALUES (?, ?, ?)').bind(id, part, data.slice(i, i + PART_BYTES)));
  }
  // Keep the newest KEEP_BACKUPS.
  const old = `SELECT id FROM people_backups ORDER BY created_at DESC LIMIT -1 OFFSET ${KEEP_BACKUPS}`;
  stmts.push(env.DB.prepare(`DELETE FROM people_backup_parts WHERE backup_id IN (${old})`), env.DB.prepare(`DELETE FROM people_backups WHERE id IN (${old})`));
  await env.DB.batch(stmts);
  return { id, reason, people: snap.entities.length, bytes: data.length, createdBy: member, createdAt: t };
}

export async function listBackups(env, member) {
  requireAdmin(env, member);
  const { results } = await env.DB.prepare('SELECT * FROM people_backups ORDER BY created_at DESC').all();
  return json({
    backups: results.map((r) => ({ id: r.id, reason: r.reason, people: r.people, bytes: r.bytes, createdBy: r.created_by, createdAt: r.created_at })),
  });
}

export async function createBackup(env, member) {
  requireAdmin(env, member);
  return json({ backup: await backupPeople(env, member, 'by hand') }, 201);
}

async function readBackup(env, id) {
  const meta = await env.DB.prepare('SELECT * FROM people_backups WHERE id = ?').bind(id).first();
  if (!meta) throw new HttpError(404, 'Backup not found.');
  const { results } = await env.DB.prepare('SELECT data FROM people_backup_parts WHERE backup_id = ? ORDER BY part').bind(id).all();
  return { meta, data: results.map((r) => r.data).join('') };
}

export async function downloadBackup(env, member, id) {
  requireAdmin(env, member);
  const { meta, data } = await readBackup(env, id);
  return new Response(data, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-disposition': `attachment; filename="octoverse-people-backup-${meta.created_at.slice(0, 19).replace(/[:T]/g, '-')}.json"`,
    },
  });
}

export async function restoreBackup(env, member, id) {
  requireAdmin(env, member);
  const { meta, data } = await readBackup(env, id);
  let snap;
  try {
    snap = JSON.parse(data);
  } catch {
    throw new HttpError(409, 'This backup is unreadable.');
  }
  const safety = await backupPeople(env, member, `before restoring ${meta.created_at.slice(0, 16).replace('T', ' ')}`);
  const result = await writeDirectory(env, member, entitiesFromFiles(snap), 'replace');
  return json({ ...result, restored: id, backupId: safety.id });
}
