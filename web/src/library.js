// Library features shared by BEATS and MUSIC, ported from the local 2.1.0 app:
// projects / tapes, shared manual order, category overrides, notes
// (comments) on beats and songs, and the Apple Music artist lookup.
import { HttpError, ID_RE, body, idList, isAdmin, json, now, number, parseList, requireAdmin, stringList, text } from './http.js';

export const PROJECT_NAME = (alias) => `(SELECT name FROM projects WHERE id = ${alias}.project_id) AS project_name`;

export const CLASSIFICATIONS = ['Melodic', 'Turnt'];

// Stored value is the user's override; null means "use Octo automatic analysis"
// (computed in the browser, like the local app).
export function categoriesOut(raw) {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    return { classification: c.classification, genre: c.genre || [], mood: c.mood || [], vibe: c.vibe || [], source: 'user-override' };
  } catch {
    return null;
  }
}

function categoriesIn(input) {
  const classification = CLASSIFICATIONS.find((c) => c.toLowerCase() === String(input.classification || '').trim().toLowerCase());
  if (!classification) throw new HttpError(400, 'Classification must be Melodic or Turnt.');
  return JSON.stringify({
    classification,
    genre: stringList(input.genre, 8, 40),
    mood: stringList(input.mood, 8, 40),
    vibe: stringList(input.vibe, 8, 40),
  });
}

const ITEM_TABLE = { beat: 'beats', song: 'songs' };

async function liveItem(env, type, id) {
  const table = ITEM_TABLE[type];
  const row = await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ? AND archived_at IS NULL`).bind(id).first();
  if (!row) throw new HttpError(404, `${type === 'beat' ? 'Beat' : 'Song'} not found.`);
}

export async function setCategories(request, env, type, id, reset) {
  await liveItem(env, type, id);
  const value = reset ? null : categoriesIn(await body(request));
  await env.DB.prepare(`UPDATE ${ITEM_TABLE[type]} SET categories = ?, updated_at = ? WHERE id = ?`).bind(value, now(), id).run();
  return json({ categories: categoriesOut(value) });
}

// Shared manual order: the client sends the whole list in its new order.
export async function setOrder(request, env) {
  const input = await body(request, 512 * 1024);
  const table = ITEM_TABLE[input.type];
  if (!table) throw new HttpError(400, 'Type must be beat or song.');
  const ids = idList(input.ids, 5000);
  if (!ids.length) throw new HttpError(400, 'Nothing to order.');
  const list = JSON.stringify(ids);
  const res = await env.DB.prepare(
    `UPDATE ${table} SET sort_order = (SELECT CAST(j.key AS REAL) FROM json_each(?) j WHERE j.value = ${table}.id)
     WHERE id IN (SELECT value FROM json_each(?))`,
  )
    .bind(list, list)
    .run();
  return json({ ordered: res.meta.changes });
}

// ---------- projects / tapes ----------

export async function projectRef(env, v) {
  if (v === undefined) return undefined;
  if (!v) return null;
  if (typeof v !== 'string' || !ID_RE.test(v)) throw new HttpError(400, 'Unknown project.');
  const p = await env.DB.prepare('SELECT id FROM projects WHERE id = ? AND archived_at IS NULL').bind(v).first();
  if (!p) throw new HttpError(400, 'Unknown project.');
  return p.id;
}

export async function listProjects(env) {
  const { results } = await env.DB.prepare(
    `SELECT p.*,
       (SELECT COUNT(*) FROM songs s WHERE s.project_id = p.id AND s.archived_at IS NULL) AS songs,
       (SELECT COUNT(*) FROM beats b WHERE b.project_id = p.id AND b.archived_at IS NULL) AS beats
     FROM projects p WHERE p.archived_at IS NULL ORDER BY lower(coalesce(p.artist, '')), lower(p.name)`,
  ).all();
  return json({
    projects: results.map((r) => ({ id: r.id, name: r.name, artist: r.artist, songs: r.songs, beats: r.beats, createdBy: r.created_by, createdAt: r.created_at })),
  });
}

export async function createProject(request, env, member) {
  const input = await body(request);
  const name = text(input.name, 120);
  if (!name) throw new HttpError(400, 'Project name is required.');
  const artist = text(input.artist, 120);
  const clash = await env.DB.prepare(
    "SELECT id FROM projects WHERE archived_at IS NULL AND lower(name) = lower(?) AND lower(coalesce(artist, '')) = lower(coalesce(?, ''))",
  )
    .bind(name, artist)
    .first();
  if (clash) return json({ project: { id: clash.id, name, artist, existing: true } });
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO projects (id, name, artist, created_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, name, artist, member, now()).run();
  return json({ project: { id, name, artist, songs: 0, beats: 0, createdBy: member } }, 201);
}

export async function updateProject(request, env, id) {
  const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ? AND archived_at IS NULL').bind(id).first();
  if (!row) throw new HttpError(404, 'Project not found.');
  const input = await body(request);
  const name = input.name === undefined ? row.name : text(input.name, 120);
  if (!name) throw new HttpError(400, 'Project name is required.');
  const artist = input.artist === undefined ? row.artist : text(input.artist, 120);
  await env.DB.prepare('UPDATE projects SET name = ?, artist = ? WHERE id = ?').bind(name, artist, id).run();
  return json({ project: { id, name, artist } });
}

export async function archiveProject(env, member, id) {
  requireAdmin(env, member);
  const t = now();
  const res = await env.DB.batch([
    env.DB.prepare('UPDATE projects SET archived_at = ? WHERE id = ? AND archived_at IS NULL').bind(t, id),
    env.DB.prepare('UPDATE songs SET project_id = NULL WHERE project_id = ?').bind(id),
    env.DB.prepare('UPDATE beats SET project_id = NULL WHERE project_id = ?').bind(id),
  ]);
  if (!res[0].meta.changes) throw new HttpError(404, 'Project not found.');
  return json({ archived: true });
}

// ---------- notes / comments on songs and beats ----------

function commentRow(r, member, admin) {
  return {
    id: r.id,
    songId: r.song_id,
    beatId: r.beat_id,
    versionId: r.version_id,
    member: r.member,
    body: r.body,
    atSeconds: r.at_seconds,
    createdAt: r.created_at,
    canDelete: admin || r.member === member,
  };
}

export async function commentsFor(env, member, column, id) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM comments WHERE ${column} = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 500`,
  )
    .bind(id)
    .all();
  const admin = isAdmin(env, member);
  return results.map((c) => commentRow(c, member, admin));
}

export async function addComment(request, env, member, type, id) {
  await liveItem(env, type, id);
  const input = await body(request);
  const msg = text(input.body, 2000);
  if (!msg) throw new HttpError(400, 'Write something first.');
  let versionId = null;
  if (input.versionId && type === 'song') {
    const v = await env.DB.prepare('SELECT id FROM versions WHERE id = ? AND song_id = ?').bind(String(input.versionId), id).first();
    if (!v) throw new HttpError(400, 'Unknown version.');
    versionId = v.id;
  }
  const cid = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO comments (id, song_id, beat_id, version_id, member, body, at_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(cid, type === 'song' ? id : null, type === 'beat' ? id : null, versionId, member, msg, number(input.atSeconds, 0, 86400), now())
    .run();
  const row = await env.DB.prepare('SELECT * FROM comments WHERE id = ?').bind(cid).first();
  return json({ comment: commentRow(row, member, isAdmin(env, member)) }, 201);
}

export async function deleteComment(env, member, id) {
  const row = await env.DB.prepare('SELECT member FROM comments WHERE id = ? AND deleted_at IS NULL').bind(id).first();
  if (!row) throw new HttpError(404, 'Comment not found.');
  if (row.member !== member && !isAdmin(env, member)) throw new HttpError(403, 'You can only delete your own comments.');
  await env.DB.prepare('UPDATE comments SET deleted_at = ? WHERE id = ?').bind(now(), id).run();
  return json({ deleted: true });
}

// ---------- Apple Music artist lookup (results must be confirmed by a person) ----------

export async function appleMusicSearch(request, fetchImpl = fetch) {
  const term = text(new URL(request.url).searchParams.get('term'), 100);
  if (!term) throw new HttpError(400, 'Enter an artist name first.');
  const url = `https://itunes.apple.com/search?entity=musicArtist&limit=8&term=${encodeURIComponent(term)}`;
  let data;
  try {
    const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    throw new HttpError(502, 'Apple Music search is not answering right now.');
  }
  const results = (data.results || [])
    .filter((a) => a.artistId && a.artistName && /^https:\/\/(music|itunes)\.apple\.com\//.test(a.artistLinkUrl || ''))
    .map((a) => ({ id: String(a.artistId), name: a.artistName, url: a.artistLinkUrl, genre: a.primaryGenreName || null, source: 'apple-search-api' }));
  return json({ term, results, requiresConfirmation: true });
}

export function appleMusicIn(v) {
  if (v === undefined) return undefined;
  if (!v) return null;
  if (typeof v !== 'object' || !v.confirmed) throw new HttpError(400, 'Confirm the Apple Music artist first.');
  const url = String(v.url || '');
  if (!v.id || !v.name || !/^https:\/\/(music|itunes)\.apple\.com\//i.test(url)) throw new HttpError(400, 'Unsupported Apple Music result.');
  return JSON.stringify({ id: String(v.id).slice(0, 40), name: text(v.name, 120), url: url.slice(0, 300), genre: text(v.genre, 60) });
}

export function instagramIn(v) {
  if (v === undefined) return undefined;
  const s = String(v || '').trim();
  if (!s) return null;
  const m = s.match(/^@?([A-Za-z0-9._]{1,30})$/) || s.match(/^https:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9._]{1,30})\/?/i);
  if (!m) throw new HttpError(400, 'Instagram must be a handle like @name or an instagram.com link.');
  return `@${m[1]}`;
}

export { parseList };
