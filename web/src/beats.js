// BEATS: the shared beat library.
import { HttpError, body, json, likeFields, likedBy, now, number, parseList, stringList, text } from './http.js';
import { PROJECT_NAME, categoriesOut, commentsFor, projectRef } from './library.js';
import { normalizeSource, probeSource, streamAudio } from './sources.js';
import { memberPlays, sendsFor } from './sends.js';
import { resolveTags, setTagStatements, tagList } from './tags.js';

export function beatRow(r, member) {
  return {
    id: r.id,
    title: r.title,
    producer: r.producer,
    additionalProducers: parseList(r.additional_producers),
    targetArtist: r.target_artist,
    projectId: r.project_id,
    project: r.project_name ?? null,
    categories: categoriesOut(r.categories),
    sortOrder: r.sort_order,
    format: (r.filename || '').match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() || null,
    bpm: r.bpm,
    key: r.musical_key,
    tags: parseList(r.tag_list).sort(),
    notes: r.notes,
    sourceKind: r.source_kind,
    filename: r.filename,
    addedBy: r.added_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    sends: r.sends ?? undefined,
    lastActivity: r.last_activity ?? undefined,
    comments: r.comment_count ?? undefined,
    ...likeFields(r, member),
  };
}

export async function getBeat(env, id, { includeArchived = false } = {}) {
  const row = await env.DB.prepare(`SELECT b.*, ${tagList('beat', 'b')}, ${likedBy('beat', 'b')}, ${PROJECT_NAME('b')} FROM beats b WHERE b.id = ?`)
    .bind(id)
    .first();
  if (!row || (!includeArchived && row.archived_at)) throw new HttpError(404, 'Beat not found.');
  return row;
}

export async function listBeats(env, member) {
  const { results } = await env.DB.prepare(
    `SELECT b.*, ${tagList('beat', 'b')}, ${likedBy('beat', 'b')}, ${PROJECT_NAME('b')},
       (SELECT COUNT(*) FROM comments c WHERE c.beat_id = b.id AND c.deleted_at IS NULL) AS comment_count,
       (SELECT COUNT(*) FROM sends s WHERE s.beat_id = b.id AND s.revoked_at IS NULL) AS sends,
       (SELECT MAX(e.at) FROM events e WHERE e.beat_id = b.id AND e.send_id IS NOT NULL AND e.kind <> 'progress') AS last_activity
     FROM beats b WHERE b.archived_at IS NULL ORDER BY b.sort_order IS NULL, b.sort_order, b.created_at DESC LIMIT 2000`,
  ).all();
  return json({ beats: results.map((r) => beatRow(r, member)) });
}

function beatFields(input) {
  return {
    title: text(input.title, 200),
    producer: text(input.producer, 120),
    additionalProducers: stringList(input.additionalProducers, 8, 120),
    targetArtist: text(input.targetArtist, 120),
    bpm: number(input.bpm, 20, 400),
    key: text(input.key, 20),
    notes: text(input.notes, 2000),
  };
}

export async function createBeat(request, env, member) {
  const input = await body(request);
  const source = normalizeSource(input.link);
  const f = beatFields(input);
  const existing = await env.DB.prepare('SELECT id FROM beats WHERE source_url = ? AND archived_at IS NULL').bind(source.url).first();
  if (existing) throw new HttpError(409, 'This link is already in the library.');
  const probe = await probeSource(source);
  const filename = probe.filename || source.filename;
  const title = f.title || (filename ? filename.replace(/\.[^.]+$/, '') : null);
  if (!title) throw new HttpError(400, 'Give the beat a title.');
  const tagIds = await resolveTags(env, input.tags, member);
  const projectId = (await projectRef(env, input.projectId)) ?? null;
  const id = crypto.randomUUID();
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO beats (id, title, producer, additional_producers, target_artist, project_id, bpm, musical_key, notes, source_kind, source_url, filename, added_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, title, f.producer, JSON.stringify(f.additionalProducers), f.targetArtist, projectId, f.bpm, f.key, f.notes, source.kind, source.url, filename, member, t, t),
    ...setTagStatements(env, 'beat', id, tagIds, member, { replace: false }),
  ]);
  return json({ beat: beatRow(await getBeat(env, id), member) }, 201);
}

export async function checkLink(request) {
  const input = await body(request);
  const source = normalizeSource(input.link);
  const probe = await probeSource(source);
  return json({ kind: source.kind, ...probe });
}

export async function updateBeat(request, env, member, id) {
  const row = await getBeat(env, id);
  const input = await body(request);
  const f = beatFields({ ...beatRow(row, member), ...input });
  if (!f.title) throw new HttpError(400, 'Title is required.');
  const tagIds = input.tags === undefined ? null : await resolveTags(env, input.tags, member);
  const projectId = await projectRef(env, input.projectId);
  // Putting a beat in an artist's project also targets it at that artist.
  const project = projectId ? await env.DB.prepare('SELECT artist FROM projects WHERE id = ?').bind(projectId).first() : null;
  const targetArtist = input.targetArtist === undefined && project?.artist ? project.artist : f.targetArtist;
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE beats SET title = ?, producer = ?, additional_producers = ?, target_artist = ?, project_id = ?, bpm = ?, musical_key = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      f.title, f.producer, JSON.stringify(f.additionalProducers), targetArtist, projectId === undefined ? row.project_id : projectId, f.bpm, f.key, f.notes, now(), id,
    ),
    ...(tagIds ? setTagStatements(env, 'beat', id, tagIds, member) : []),
  ]);
  return json({ beat: beatRow(await getBeat(env, id), member) });
}

export async function setBeatTags(request, env, member, id) {
  await getBeat(env, id);
  const input = await body(request);
  const tagIds = await resolveTags(env, input.tags, member);
  await env.DB.batch(setTagStatements(env, 'beat', id, tagIds, member));
  return json({ beat: beatRow(await getBeat(env, id), member) });
}

export async function archiveBeat(env, id) {
  await getBeat(env, id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE beats SET archived_at = ?, updated_at = ? WHERE id = ?').bind(t, t, id),
    env.DB.prepare('UPDATE sends SET revoked_at = ? WHERE beat_id = ? AND revoked_at IS NULL').bind(t, id),
  ]);
  return json({ archived: true });
}

export async function beatDetail(env, member, id, origin) {
  const row = await getBeat(env, id);
  const { results: songs } = await env.DB.prepare('SELECT id, title, artist FROM songs WHERE beat_id = ? AND archived_at IS NULL').bind(id).all();
  return json({
    beat: beatRow(row, member),
    sends: await sendsFor(env, 'beat_id', id, origin),
    memberPlays: await memberPlays(env, 'beat_id', id),
    comments: await commentsFor(env, member, 'beat_id', id),
    songs,
  });
}

export async function beatStream(request, env, id) {
  const row = await getBeat(env, id);
  const download = new URL(request.url).searchParams.get('download') === '1';
  const filename = row.filename || `${row.title}.wav`;
  return streamAudio(request, { kind: row.source_kind, url: row.source_url, filename }, { download, filename });
}
