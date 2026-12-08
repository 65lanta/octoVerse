// Tracked links (/b/<token>) for a beat or a song version, the public
// player API behind them, and the listening activity feed.
import { HttpError, ID_RE, body, json, now, number, randomToken, text } from './http.js';
import { streamAudio } from './sources.js';

const EVENT_KINDS = new Set(['open', 'play', 'progress', 'ended']);

export const SEND_STATS = `
  s.*,
  (SELECT COUNT(*) FROM events e WHERE e.send_id = s.id AND e.kind = 'open') AS opens,
  (SELECT COUNT(DISTINCT e.listen_id) FROM events e WHERE e.send_id = s.id AND e.kind = 'play') AS plays,
  (SELECT MAX(MIN(e.position / e.duration, 1.0)) FROM events e
     WHERE e.send_id = s.id AND e.duration > 0 AND e.position IS NOT NULL) AS max_progress,
  (SELECT COUNT(*) FROM events e WHERE e.send_id = s.id AND e.kind = 'ended') AS completions,
  (SELECT COUNT(*) FROM events e WHERE e.send_id = s.id AND e.kind = 'download') AS downloads,
  (SELECT MIN(e.at) FROM events e WHERE e.send_id = s.id AND e.kind = 'open') AS first_open,
  (SELECT MAX(e.at) FROM events e WHERE e.send_id = s.id) AS last_activity`;

// What a send points at, for lists that mix beats and versions.
export const SEND_ITEM = `
  COALESCE(b.title, so.title) AS item_title, so.id AS song_id, COALESCE(bv.label, v.label) AS version_label`;
export const SEND_ITEM_JOINS = `
  LEFT JOIN beats b ON b.id = s.beat_id
  LEFT JOIN beat_versions bv ON bv.id = s.beat_version_id
  LEFT JOIN versions v ON v.id = s.version_id
  LEFT JOIN songs so ON so.id = v.song_id`;

export function sendRow(r, origin) {
  return {
    id: r.id,
    beatId: r.beat_id,
    beatVersionId: r.beat_version_id ?? null,
    versionId: r.version_id,
    songId: r.song_id ?? undefined,
    itemTitle: r.item_title ?? undefined,
    versionLabel: r.version_label ?? undefined,
    personId: r.person_id,
    recipient: r.recipient,
    note: r.note,
    allowDownload: Boolean(r.allow_download),
    sentBy: r.sent_by,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
    link: `${origin}/b/${r.token}`,
    opens: r.opens ?? 0,
    plays: r.plays ?? 0,
    maxProgress: r.max_progress ?? null,
    completions: r.completions ?? 0,
    downloads: r.downloads ?? 0,
    firstOpen: r.first_open ?? null,
    lastActivity: r.last_activity ?? null,
  };
}

// onlyOriginal: for a beat, leave out the sends of its alternates.
export async function sendsFor(env, column, id, origin, { onlyOriginal = false } = {}) {
  const extra = onlyOriginal ? ' AND s.beat_version_id IS NULL' : '';
  const { results } = await env.DB.prepare(`SELECT ${SEND_STATS} FROM sends s WHERE s.${column} = ?${extra} ORDER BY s.created_at DESC`)
    .bind(id)
    .all();
  return results.map((s) => sendRow(s, origin));
}

// target: { beatId[, beatVersionId] } or { versionId }; the caller has checked it exists.
export async function createSend(request, env, member, target, origin) {
  const input = await body(request);
  let recipient = text(input.recipient, 120);
  let personId = null;
  if (input.personId) {
    if (typeof input.personId !== 'string' || !ID_RE.test(input.personId)) throw new HttpError(400, 'Unknown person.');
    const person = await env.DB.prepare("SELECT id, name FROM people WHERE id = ? AND status = 'active'").bind(input.personId).first();
    if (!person) throw new HttpError(400, 'Unknown person.');
    personId = person.id;
    recipient = recipient || person.name;
  }
  if (!recipient) throw new HttpError(400, 'Who are you sending it to?');
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO sends (id, token, beat_id, beat_version_id, version_id, person_id, recipient, note, allow_download, sent_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, randomToken(), target.beatId || null, target.beatVersionId || null, target.versionId || null, personId, recipient, text(input.note, 1000), input.allowDownload ? 1 : 0, member, now())
    .run();
  const row = await env.DB.prepare(`SELECT ${SEND_STATS} FROM sends s WHERE s.id = ?`).bind(id).first();
  return json({ send: sendRow(row, origin) }, 201);
}

export async function revokeSend(env, id) {
  const res = await env.DB.prepare('UPDATE sends SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now(), id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Link not found or already revoked.');
  return json({ revoked: true });
}

export async function memberEvent(request, env, member, target) {
  const input = await body(request);
  if (input.kind !== 'play') throw new HttpError(400, 'Only play is recorded for members.');
  await env.DB.prepare('INSERT INTO events (beat_id, beat_version_id, version_id, member, kind, at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(target.beatId || null, target.beatVersionId || null, target.versionId || null, member, 'play', now())
    .run();
  return json({ ok: true });
}

export async function memberPlays(env, column, id, { onlyOriginal = false } = {}) {
  const { results } = await env.DB.prepare(
    `SELECT member, COUNT(*) AS plays, MAX(at) AS last_at FROM events
     WHERE ${column} = ?${onlyOriginal ? ' AND beat_version_id IS NULL' : ''} AND member IS NOT NULL AND kind = 'play' GROUP BY member ORDER BY last_at DESC`,
  )
    .bind(id)
    .all();
  return results.map((m) => ({ member: m.member, plays: m.plays, lastAt: m.last_at }));
}

export async function activity(env) {
  const { results } = await env.DB.prepare(
    `SELECT e.kind, e.at, e.member, s.recipient, s.id AS send_id, e.beat_id,
       COALESCE(b.title, so.title) AS title, so.id AS song_id, COALESCE(bv.label, v.label) AS version_label
     FROM events e
     LEFT JOIN beats b ON b.id = e.beat_id
     LEFT JOIN beat_versions bv ON bv.id = e.beat_version_id
     LEFT JOIN versions v ON v.id = e.version_id
     LEFT JOIN songs so ON so.id = v.song_id
     LEFT JOIN sends s ON s.id = e.send_id
     WHERE e.kind IN ('open', 'play', 'ended', 'download')
     ORDER BY e.at DESC LIMIT 60`,
  ).all();
  return json({
    events: results.map((r) => ({
      kind: r.kind,
      at: r.at,
      who: r.recipient || r.member,
      viaLink: Boolean(r.send_id),
      beatId: r.beat_id,
      songId: r.song_id,
      title: r.title,
      versionLabel: r.version_label,
    })),
  });
}

// ---------- public (link recipient) side ----------

export async function sendByToken(env, token) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw new HttpError(404, 'This link does not exist.');
  const row = await env.DB.prepare(
    `SELECT s.*,
       COALESCE(b.title, so.title) AS title,
       COALESCE(b.producer, so.artist) AS byline,
       b.bpm, b.musical_key, COALESCE(bv.label, v.label) AS version_label,
       CASE WHEN s.beat_version_id IS NOT NULL THEN bv.source_kind ELSE COALESCE(b.source_kind, v.source_kind) END AS source_kind,
       CASE WHEN s.beat_version_id IS NOT NULL THEN bv.source_url ELSE COALESCE(b.source_url, v.source_url) END AS source_url,
       CASE WHEN s.beat_version_id IS NOT NULL THEN bv.filename ELSE COALESCE(b.filename, v.filename) END AS filename,
       COALESCE(bv.archived_at, b.archived_at, v.archived_at, so.archived_at) AS archived_at
     FROM sends s
     LEFT JOIN beats b ON b.id = s.beat_id
     LEFT JOIN beat_versions bv ON bv.id = s.beat_version_id
     LEFT JOIN versions v ON v.id = s.version_id
     LEFT JOIN songs so ON so.id = v.song_id
     WHERE s.token = ?`,
  )
    .bind(token)
    .first();
  if (!row || row.revoked_at || row.archived_at || !row.source_url) throw new HttpError(404, 'This link is no longer active.');
  return row;
}

export async function publicInfo(env, token) {
  const r = await sendByToken(env, token);
  return json({
    type: r.beat_id ? 'beat' : 'song',
    title: r.title,
    producer: r.byline,
    version: r.version_label,
    bpm: r.bpm,
    key: r.musical_key,
    recipient: r.recipient,
    note: r.note,
    allowDownload: Boolean(r.allow_download),
  });
}

export async function publicStream(request, env, token, download) {
  const r = await sendByToken(env, token);
  if (download && !r.allow_download) throw new HttpError(403, 'Download is not enabled for this link.');
  if (download) {
    await env.DB.prepare('INSERT INTO events (beat_id, beat_version_id, version_id, send_id, kind, at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(r.beat_id, r.beat_version_id, r.version_id, r.id, 'download', now())
      .run();
  }
  const filename = r.filename || `${r.title}${r.version_label ? ` (${r.version_label})` : ''}.wav`;
  return streamAudio(request, { kind: r.source_kind, url: r.source_url, filename }, { download, filename });
}

export async function publicEvent(request, env, token) {
  const r = await sendByToken(env, token);
  const input = await body(request);
  if (!EVENT_KINDS.has(input.kind)) throw new HttpError(400, 'Unknown event.');
  const listenId = typeof input.listenId === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(input.listenId) ? input.listenId : null;
  await env.DB.prepare(
    'INSERT INTO events (beat_id, beat_version_id, version_id, send_id, listen_id, kind, position, duration, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(r.beat_id, r.beat_version_id, r.version_id, r.id, listenId, input.kind, number(input.position, 0, 86400), number(input.duration, 0, 86400), now())
    .run();
  return new Response(null, { status: 204 });
}
