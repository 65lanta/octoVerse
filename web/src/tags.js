// Curated tags shared by beats and songs. Admins create, rename and delete
// them and can bulk-tag; members only apply tags that already exist.
import { HttpError, body, idList, isAdmin, json, now, requireAdmin, tagsFrom } from './http.js';

const KINDS = {
  beat: { link: 'beat_tags', col: 'beat_id', items: 'beats' },
  song: { link: 'song_tags', col: 'song_id', items: 'songs' },
};

export const tagList = (type, alias) => {
  const k = KINDS[type];
  return `(SELECT json_group_array(t.name) FROM ${k.link} x JOIN tags t ON t.id = x.tag_id WHERE x.${k.col} = ${alias}.id) AS tag_list`;
};

// Turn tag names into ids. Admins create missing tags on the fly.
// Each step is a single statement, so the query count stays flat.
export async function resolveTags(env, names, member) {
  const wanted = tagsFrom(names);
  if (!wanted.length) return [];
  const find = () =>
    env.DB.prepare('SELECT id, name FROM tags WHERE lower(name) IN (SELECT value FROM json_each(?))').bind(JSON.stringify(wanted)).all();
  let { results } = await find();
  const known = new Set(results.map((r) => r.name.toLowerCase()));
  const missing = wanted.filter((n) => !known.has(n));
  if (missing.length) {
    if (!isAdmin(env, member)) throw new HttpError(403, `Only admins can create new tags: ${missing.join(', ')}`);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO tags (id, name, created_by, created_at)
       SELECT lower(hex(randomblob(16))), value, ?, ? FROM json_each(?)`,
    )
      .bind(member, now(), JSON.stringify(missing))
      .run();
    ({ results } = await find());
  }
  const byName = new Map(results.map((r) => [r.name.toLowerCase(), r.id]));
  return wanted.map((n) => byName.get(n)).filter(Boolean);
}

export function setTagStatements(env, type, itemId, tagIds, member, { replace = true } = {}) {
  const k = KINDS[type];
  return [
    ...(replace ? [env.DB.prepare(`DELETE FROM ${k.link} WHERE ${k.col} = ?`).bind(itemId)] : []),
    env.DB.prepare(
      `INSERT OR IGNORE INTO ${k.link} (${k.col}, tag_id, added_by, added_at) SELECT ?, value, ?, ? FROM json_each(?)`,
    ).bind(itemId, member, now(), JSON.stringify(tagIds)),
  ];
}

export async function listTags(env) {
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.name, t.created_by,
       (SELECT COUNT(*) FROM beat_tags x JOIN beats b ON b.id = x.beat_id WHERE x.tag_id = t.id AND b.archived_at IS NULL) AS beats,
       (SELECT COUNT(*) FROM song_tags x JOIN songs s ON s.id = x.song_id WHERE x.tag_id = t.id AND s.archived_at IS NULL) AS songs
     FROM tags t ORDER BY t.name COLLATE NOCASE`,
  ).all();
  return json({
    tags: results.map((r) => ({ id: r.id, name: r.name, beats: r.beats, songs: r.songs, count: r.beats + r.songs, createdBy: r.created_by })),
  });
}

function tagName(v) {
  const [name] = tagsFrom([v]);
  if (!name) throw new HttpError(400, 'Tag name is required.');
  return name;
}

export async function createTag(request, env, member) {
  requireAdmin(env, member);
  const name = tagName((await body(request)).name);
  const clash = await env.DB.prepare('SELECT id FROM tags WHERE name = ?').bind(name).first();
  if (clash) throw new HttpError(409, `Tag "${name}" already exists.`);
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO tags (id, name, created_by, created_at) VALUES (?, ?, ?, ?)').bind(id, name, member, now()).run();
  return json({ tag: { id, name, beats: 0, songs: 0, count: 0, createdBy: member } }, 201);
}

export async function renameTag(request, env, member, id) {
  requireAdmin(env, member);
  const name = tagName((await body(request)).name);
  const tag = await env.DB.prepare('SELECT id FROM tags WHERE id = ?').bind(id).first();
  if (!tag) throw new HttpError(404, 'Tag not found.');
  const clash = await env.DB.prepare('SELECT id FROM tags WHERE name = ? AND id <> ?').bind(name, id).first();
  if (clash) throw new HttpError(409, `Tag "${name}" already exists.`);
  await env.DB.prepare('UPDATE tags SET name = ? WHERE id = ?').bind(name, id).run();
  return json({ tag: { id, name } });
}

export async function deleteTag(env, member, id) {
  requireAdmin(env, member);
  const res = await env.DB.batch([
    env.DB.prepare('DELETE FROM beat_tags WHERE tag_id = ?').bind(id),
    env.DB.prepare('DELETE FROM song_tags WHERE tag_id = ?').bind(id),
    env.DB.prepare('DELETE FROM tags WHERE id = ?').bind(id),
  ]);
  if (!res[2].meta.changes) throw new HttpError(404, 'Tag not found.');
  return json({ deleted: true });
}

// Bulk: put one tag on (or take it off) many beats and songs at once.
export async function tagItems(request, env, member, id) {
  requireAdmin(env, member);
  const input = await body(request);
  const tag = await env.DB.prepare('SELECT id FROM tags WHERE id = ?').bind(id).first();
  if (!tag) throw new HttpError(404, 'Tag not found.');
  if (input.action !== 'add' && input.action !== 'remove') throw new HttpError(400, 'Action must be add or remove.');
  const groups = { beat: idList(input.beatIds), song: idList(input.songIds) };
  const total = groups.beat.length + groups.song.length;
  if (!total || total > 500) throw new HttpError(400, 'Pick between 1 and 500 items.');
  const t = now();
  const stmts = [];
  for (const [type, ids] of Object.entries(groups)) {
    if (!ids.length) continue;
    const k = KINDS[type];
    stmts.push(
      input.action === 'add'
        ? env.DB.prepare(
            `INSERT OR IGNORE INTO ${k.link} (${k.col}, tag_id, added_by, added_at)
             SELECT i.id, ?, ?, ? FROM ${k.items} i WHERE i.archived_at IS NULL AND i.id IN (SELECT value FROM json_each(?))`,
          ).bind(id, member, t, JSON.stringify(ids))
        : env.DB.prepare(`DELETE FROM ${k.link} WHERE tag_id = ? AND ${k.col} IN (SELECT value FROM json_each(?))`).bind(id, JSON.stringify(ids)),
    );
  }
  const res = await env.DB.batch(stmts);
  return json({ changed: res.reduce((n, r) => n + (r.meta.changes || 0), 0) });
}
