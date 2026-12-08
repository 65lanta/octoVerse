// Small shared helpers: errors, JSON responses, input cleaning, roles.

export const MAX_TEXT = 500;
export const ID_RE = /^[0-9a-f-]{32,36}$/;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const now = () => new Date().toISOString();

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

export function randomToken(bytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function text(v, max = MAX_TEXT) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

export function number(v, min, max) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 100) / 100;
}

export function oneOf(v, allowed, fallback) {
  const s = String(v ?? '').trim().toLowerCase();
  return allowed.includes(s) ? s : fallback;
}

export function tagsFrom(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(',');
  const seen = new Set();
  for (const t of list) {
    const tag = String(t).trim().toLowerCase().slice(0, 40);
    if (tag) seen.add(tag);
    if (seen.size >= 20) break;
  }
  return [...seen];
}

export function idList(v, max = 500) {
  const ids = Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && ID_RE.test(x)))] : [];
  if (ids.length > max) throw new HttpError(400, `At most ${max} at a time.`);
  return ids;
}

export function stringList(v, max = 10, len = 200) {
  const list = Array.isArray(v) ? v : String(v || '').split(/[,;\n]/);
  return [...new Set(list.map((x) => text(x, len)).filter(Boolean))].slice(0, max);
}

export async function body(request, maxBytes = 64 * 1024) {
  const raw = await request.text();
  if (raw.length > maxBytes) throw new HttpError(413, 'Request too large.');
  try {
    return JSON.parse(raw || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

export function parseList(v) {
  try {
    const list = JSON.parse(v || '[]');
    return Array.isArray(list) ? list.filter((x) => x !== null) : [];
  } catch {
    return [];
  }
}

export function isAdmin(env, member) {
  return String(env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(member);
}

export function requireAdmin(env, member) {
  if (!isAdmin(env, member)) throw new HttpError(403, 'Only admins can do this.');
}

// Likes on beats and songs: who liked it, as a JSON list in one column.
export const likedBy = (type, alias) =>
  `(SELECT json_group_array(l.member) FROM likes l WHERE l.item_type = '${type}' AND l.item_id = ${alias}.id) AS liked_by`;

export function likeFields(r, member) {
  const who = parseList(r.liked_by);
  return { likes: who.length, liked: who.includes(member), likedBy: who };
}

export async function setLike(env, member, type, id, on) {
  if (on) {
    await env.DB.prepare('INSERT OR IGNORE INTO likes (item_type, item_id, member, created_at) VALUES (?, ?, ?, ?)')
      .bind(type, id, member, now())
      .run();
  } else {
    await env.DB.prepare('DELETE FROM likes WHERE item_type = ? AND item_id = ? AND member = ?').bind(type, id, member).run();
  }
}
