// MUSIC: songs, their versions (each a cloud link), likes and comments.
import { HttpError, ID_RE, body, isAdmin, json, likeFields, likedBy, now, number, oneOf, parseList, text } from './http.js';
import { normalizeSource, probeSource, streamAudio } from './sources.js';
import { memberPlays, sendsFor } from './sends.js';
import { resolveTags, setTagStatements, tagList } from './tags.js';

export const SONG_STATUSES = ['idea', 'demo', 'recording', 'mixing', 'mastering', 'done', 'released'];
export const VERSION_KINDS = ['demo', 'rough', 'mix', 'master', 'instrumental', 'acapella', 'stems', 'other'];

const LATEST_VERSION = `(SELECT json_object('id', v.id, 'label', v.label, 'kind', v.kind, 'createdAt', v.created_at)
   FROM versions v WHERE v.song_id = s.id AND v.archived_at IS NULL ORDER BY v.created_at DESC LIMIT 1) AS latest`;

const SONG_COLUMNS = `s.*, ${tagList('song', 's')}, ${likedBy('song', 's')}, ${LATEST_VERSION},
  (SELECT title FROM beats WHERE id = s.beat_id) AS beat_title,
  (SELECT COUNT(*) FROM versions v WHERE v.song_id = s.id AND v.archived_at IS NULL) AS version_count,
  (SELECT COUNT(*) FROM comments c WHERE c.song_id = s.id AND c.deleted_at IS NULL) AS comment_count,
  (SELECT COUNT(*) FROM sends x JOIN versions v ON v.id = x.version_id WHERE v.song_id = s.id AND x.revoked_at IS NULL) AS send_count,
  (SELECT MAX(e.at) FROM events e JOIN versions v ON v.id = e.version_id
     WHERE v.song_id = s.id AND e.send_id IS NOT NULL AND e.kind <> 'progress') AS last_activity`;

export function songRow(r, member) {
  return {
    id: r.id,
    title: r.title,
    artist: r.artist,
    project: r.project,
    status: r.status,
    beatId: r.beat_id,
    beatTitle: r.beat_title ?? null,
    notes: r.notes,
    tags: parseList(r.tag_list).sort(),
    versions: r.version_count ?? 0,
    latestVersion: r.latest ? JSON.parse(r.latest) : null,
    comments: r.comment_count ?? 0,
    sends: r.send_count ?? 0,
    lastActivity: r.last_activity ?? null,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...likeFields(r, member),
  };
}

export async function getSong(env, id) {
  const row = await env.DB.prepare(`SELECT ${SONG_COLUMNS} FROM songs s WHERE s.id = ?`).bind(id).first();
  if (!row || row.archived_at) throw new HttpError(404, 'Song not found.');
  return row;
}

export async function listSongs(env, member) {
  const { results } = await env.DB.prepare(
    `SELECT ${SONG_COLUMNS} FROM songs s WHERE s.archived_at IS NULL ORDER BY s.updated_at DESC LIMIT 2000`,
  ).all();
  return json({ songs: results.map((r) => songRow(r, member)) });
}

async function beatRef(env, v) {
  if (v === undefined) return undefined;
  if (!v) return null;
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new HttpError(400, 'Unknown beat.');
  const beat = await env.DB.prepare('SELECT id FROM beats WHERE id = ? AND archived_at IS NULL').bind(v).first();
  if (!beat) throw new HttpError(400, 'Unknown beat.');
  return beat.id;
}

function songFields(input, base = {}) {
  const pick = (k) => (input[k] === undefined ? base[k] : input[k]);
  return {
    title: text(pick('title'), 200),
    artist: text(pick('artist'), 120),
    project: text(pick('project'), 120),
    status: oneOf(pick('status'), SONG_STATUSES, base.status || 'demo'),
    notes: text(pick('notes'), 4000),
  };
}

// Probe a cloud link and build a version row (not yet inserted).
async function versionFromLink(env, songId, input, member) {
  const source = normalizeSource(input.link);
  const dupe = await env.DB.prepare('SELECT id FROM versions WHERE song_id = ? AND source_url = ? AND archived_at IS NULL')
    .bind(songId, source.url)
    .first();
  if (dupe) throw new HttpError(409, 'This link is already a version of this song.');
  const probe = await probeSource(source);
  const filename = probe.filename || source.filename;
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE song_id = ?').bind(songId).first();
  return {
    id: crypto.randomUUID(),
    songId,
    label: text(input.label, 80) || `v${(count?.n ?? 0) + 1}`,
    kind: oneOf(input.kind, VERSION_KINDS, 'mix'),
    source,
    filename,
    notes: text(input.versionNotes ?? input.notes, 2000),
    member,
  };
}

const insertVersion = (env, v, t) =>
  env.DB.prepare(
    `INSERT INTO versions (id, song_id, label, kind, source_kind, source_url, filename, notes, added_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(v.id, v.songId, v.label, v.kind, v.source.kind, v.source.url, v.filename, v.notes, v.member, t);

export async function createSong(request, env, member) {
  const input = await body(request);
  const f = songFields(input);
  const beatId = (await beatRef(env, input.beatId)) ?? null;
  const id = crypto.randomUUID();
  const version = input.link ? await versionFromLink(env, id, { ...input, notes: input.versionNotes }, member) : null;
  const title = f.title || (version?.filename ? version.filename.replace(/\.[^.]+$/, '') : null);
  if (!title) throw new HttpError(400, 'Give the song a title.');
  const tagIds = await resolveTags(env, input.tags, member);
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO songs (id, title, artist, project, status, beat_id, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, title, f.artist, f.project, f.status, beatId, f.notes, member, t, t),
    ...(version ? [insertVersion(env, version, t)] : []),
    ...setTagStatements(env, 'song', id, tagIds, member, { replace: false }),
  ]);
  return json({ song: songRow(await getSong(env, id), member) }, 201);
}

export async function updateSong(request, env, member, id) {
  const row = await getSong(env, id);
  const input = await body(request);
  const f = songFields(input, row);
  if (!f.title) throw new HttpError(400, 'Title is required.');
  const beatId = await beatRef(env, input.beatId);
  const tagIds = input.tags === undefined ? null : await resolveTags(env, input.tags, member);
  await env.DB.batch([
    env.DB.prepare('UPDATE songs SET title = ?, artist = ?, project = ?, status = ?, beat_id = ?, notes = ?, updated_at = ? WHERE id = ?').bind(
      f.title, f.artist, f.project, f.status, beatId === undefined ? row.beat_id : beatId, f.notes, now(), id,
    ),
    ...(tagIds ? setTagStatements(env, 'song', id, tagIds, member) : []),
  ]);
  return json({ song: songRow(await getSong(env, id), member) });
}

export async function setSongTags(request, env, member, id) {
  await getSong(env, id);
  const tagIds = await resolveTags(env, (await body(request)).tags, member);
  await env.DB.batch(setTagStatements(env, 'song', id, tagIds, member));
  return json({ song: songRow(await getSong(env, id), member) });
}

export async function archiveSong(env, id) {
  await getSong(env, id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE songs SET archived_at = ?, updated_at = ? WHERE id = ?').bind(t, t, id),
    env.DB.prepare(
      'UPDATE sends SET revoked_at = ? WHERE revoked_at IS NULL AND version_id IN (SELECT id FROM versions WHERE song_id = ?)',
    ).bind(t, id),
  ]);
  return json({ archived: true });
}

function versionRow(r) {
  return {
    id: r.id,
    songId: r.song_id,
    label: r.label,
    kind: r.kind,
    sourceKind: r.source_kind,
    filename: r.filename,
    notes: r.notes,
    addedBy: r.added_by,
    createdAt: r.created_at,
  };
}

function commentRow(r, member, admin) {
  return {
    id: r.id,
    versionId: r.version_id,
    member: r.member,
    body: r.body,
    atSeconds: r.at_seconds,
    createdAt: r.created_at,
    canDelete: admin || r.member === member,
  };
}

export async function songDetail(env, member, id, origin) {
  const row = await getSong(env, id);
  const { results: versions } = await env.DB.prepare(
    'SELECT * FROM versions WHERE song_id = ? AND archived_at IS NULL ORDER BY created_at DESC',
  )
    .bind(id)
    .all();
  const { results: comments } = await env.DB.prepare(
    'SELECT * FROM comments WHERE song_id = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 500',
  )
    .bind(id)
    .all();
  const admin = isAdmin(env, member);
  return json({
    song: songRow(row, member),
    versions: await Promise.all(
      versions.map(async (v) => ({
        ...versionRow(v),
        sends: await sendsFor(env, 'version_id', v.id, origin),
        memberPlays: await memberPlays(env, 'version_id', v.id),
      })),
    ),
    comments: comments.map((c) => commentRow(c, member, admin)),
  });
}

export async function getVersion(env, id) {
  const row = await env.DB.prepare(
    `SELECT v.* FROM versions v JOIN songs s ON s.id = v.song_id
     WHERE v.id = ? AND v.archived_at IS NULL AND s.archived_at IS NULL`,
  )
    .bind(id)
    .first();
  if (!row) throw new HttpError(404, 'Version not found.');
  return row;
}

const touchSong = (env, songId) => env.DB.prepare('UPDATE songs SET updated_at = ? WHERE id = ?').bind(now(), songId);

export async function addVersion(request, env, member, songId) {
  await getSong(env, songId);
  const input = await body(request);
  const v = await versionFromLink(env, songId, input, member);
  await env.DB.batch([insertVersion(env, v, now()), touchSong(env, songId)]);
  return json({ version: versionRow(await getVersion(env, v.id)) }, 201);
}

export async function updateVersion(request, env, id) {
  const row = await getVersion(env, id);
  const input = await body(request);
  const label = input.label === undefined ? row.label : text(input.label, 80);
  if (!label) throw new HttpError(400, 'Label is required.');
  const kind = input.kind === undefined ? row.kind : oneOf(input.kind, VERSION_KINDS, row.kind);
  const notes = input.notes === undefined ? row.notes : text(input.notes, 2000);
  await env.DB.prepare('UPDATE versions SET label = ?, kind = ?, notes = ? WHERE id = ?').bind(label, kind, notes, id).run();
  return json({ version: versionRow(await getVersion(env, id)) });
}

export async function archiveVersion(env, id) {
  const row = await getVersion(env, id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE versions SET archived_at = ? WHERE id = ?').bind(t, id),
    env.DB.prepare('UPDATE sends SET revoked_at = ? WHERE version_id = ? AND revoked_at IS NULL').bind(t, id),
    touchSong(env, row.song_id),
  ]);
  return json({ archived: true });
}

export async function versionStream(request, env, id) {
  const row = await getVersion(env, id);
  return streamAudio(request, { kind: row.source_kind, url: row.source_url, filename: row.filename });
}

export async function addComment(request, env, member, songId) {
  await getSong(env, songId);
  const input = await body(request);
  const text_ = text(input.body, 2000);
  if (!text_) throw new HttpError(400, 'Write something first.');
  let versionId = null;
  if (input.versionId) {
    const v = await env.DB.prepare('SELECT id FROM versions WHERE id = ? AND song_id = ?').bind(String(input.versionId), songId).first();
    if (!v) throw new HttpError(400, 'Unknown version.');
    versionId = v.id;
  }
  const id = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO comments (id, song_id, version_id, member, body, at_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, songId, versionId, member, text_, number(input.atSeconds, 0, 86400), now())
    .run();
  const row = await env.DB.prepare('SELECT * FROM comments WHERE id = ?').bind(id).first();
  return json({ comment: commentRow(row, member, isAdmin(env, member)) }, 201);
}

export async function deleteComment(env, member, id) {
  const row = await env.DB.prepare('SELECT member FROM comments WHERE id = ? AND deleted_at IS NULL').bind(id).first();
  if (!row) throw new HttpError(404, 'Comment not found.');
  if (row.member !== member && !isAdmin(env, member)) throw new HttpError(403, 'You can only delete your own comments.');
  await env.DB.prepare('UPDATE comments SET deleted_at = ? WHERE id = ?').bind(now(), id).run();
  return json({ deleted: true });
}
