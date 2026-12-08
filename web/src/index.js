import { currentMember } from './auth.js';
import { SourceError, normalizeSource, probeSource, streamAudio } from './sources.js';

const PUBLIC_ASSET_PREFIX = '/p/';
const EVENT_KINDS = new Set(['open', 'play', 'progress', 'ended', 'download']);
const MAX_TEXT = 500;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const now = () => new Date().toISOString();

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

function randomToken(bytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function text(v, max = MAX_TEXT) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function number(v, min, max) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 100) / 100;
}

function tagsFrom(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(',');
  const seen = new Set();
  for (const t of list) {
    const tag = String(t).trim().toLowerCase().slice(0, 40);
    if (tag) seen.add(tag);
    if (seen.size >= 20) break;
  }
  return [...seen];
}

async function body(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 64 * 1024) throw new HttpError(413, 'Request too large.');
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

function beatRow(r) {
  return {
    id: r.id,
    title: r.title,
    producer: r.producer,
    bpm: r.bpm,
    key: r.musical_key,
    tags: JSON.parse(r.tags || '[]'),
    notes: r.notes,
    sourceKind: r.source_kind,
    filename: r.filename,
    addedBy: r.added_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    sends: r.sends ?? undefined,
    lastActivity: r.last_activity ?? undefined,
  };
}

async function getBeat(env, id, { includeArchived = false } = {}) {
  const row = await env.DB.prepare('SELECT * FROM beats WHERE id = ?').bind(id).first();
  if (!row || (!includeArchived && row.archived_at)) throw new HttpError(404, 'Beat not found.');
  return row;
}

// ---------- member API ----------

async function apiMe(env, member) {
  const t = now();
  await env.DB.prepare(
    'INSERT INTO members (email, first_seen, last_seen) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET last_seen = excluded.last_seen',
  )
    .bind(member, t, t)
    .run();
  const row = await env.DB.prepare('SELECT email, name FROM members WHERE email = ?').bind(member).first();
  return json({ email: row.email, name: row.name || row.email.split('@')[0] });
}

async function listBeats(env) {
  const { results } = await env.DB.prepare(
    `SELECT b.*,
       (SELECT COUNT(*) FROM sends s WHERE s.beat_id = b.id AND s.revoked_at IS NULL) AS sends,
       (SELECT MAX(e.at) FROM events e WHERE e.beat_id = b.id AND e.send_id IS NOT NULL AND e.kind <> 'progress') AS last_activity
     FROM beats b WHERE b.archived_at IS NULL ORDER BY b.created_at DESC LIMIT 2000`,
  ).all();
  return json({ beats: results.map(beatRow) });
}

function beatFields(input) {
  return {
    title: text(input.title, 200),
    producer: text(input.producer, 120),
    bpm: number(input.bpm, 20, 400),
    key: text(input.key, 20),
    tags: tagsFrom(input.tags),
    notes: text(input.notes, 2000),
  };
}

async function createBeat(request, env, member) {
  const input = await body(request);
  const source = normalizeSource(input.link);
  const probe = await probeSource(source);
  const f = beatFields(input);
  const filename = probe.filename || source.filename;
  const title = f.title || (filename ? filename.replace(/\.[^.]+$/, '') : null);
  if (!title) throw new HttpError(400, 'Give the beat a title.');
  const existing = await env.DB.prepare('SELECT id FROM beats WHERE source_url = ? AND archived_at IS NULL')
    .bind(source.url)
    .first();
  if (existing) throw new HttpError(409, 'This link is already in the library.');
  const id = crypto.randomUUID();
  const t = now();
  await env.DB.prepare(
    `INSERT INTO beats (id, title, producer, bpm, musical_key, tags, notes, source_kind, source_url, filename, added_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, title, f.producer, f.bpm, f.key, JSON.stringify(f.tags), f.notes, source.kind, source.url, filename, member, t, t)
    .run();
  return json({ beat: beatRow(await getBeat(env, id)) }, 201);
}

async function checkLink(request) {
  const input = await body(request);
  const source = normalizeSource(input.link);
  const probe = await probeSource(source);
  return json({ kind: source.kind, ...probe });
}

async function updateBeat(request, env, id) {
  const row = await getBeat(env, id);
  const input = await body(request);
  const f = beatFields({ ...beatRow(row), ...input });
  if (!f.title) throw new HttpError(400, 'Title is required.');
  await env.DB.prepare(
    'UPDATE beats SET title = ?, producer = ?, bpm = ?, musical_key = ?, tags = ?, notes = ?, updated_at = ? WHERE id = ?',
  )
    .bind(f.title, f.producer, f.bpm, f.key, JSON.stringify(f.tags), f.notes, now(), id)
    .run();
  return json({ beat: beatRow(await getBeat(env, id)) });
}

async function archiveBeat(env, id) {
  await getBeat(env, id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE beats SET archived_at = ?, updated_at = ? WHERE id = ?').bind(t, t, id),
    env.DB.prepare('UPDATE sends SET revoked_at = ? WHERE beat_id = ? AND revoked_at IS NULL').bind(t, id),
  ]);
  return json({ archived: true });
}

const SEND_STATS = `
  s.*,
  (SELECT COUNT(*) FROM events e WHERE e.send_id = s.id AND e.kind = 'open') AS opens,
  (SELECT COUNT(DISTINCT e.listen_id) FROM events e WHERE e.send_id = s.id AND e.kind = 'play') AS plays,
  (SELECT MAX(MIN(e.position / e.duration, 1.0)) FROM events e
     WHERE e.send_id = s.id AND e.duration > 0 AND e.position IS NOT NULL) AS max_progress,
  (SELECT COUNT(*) FROM events e WHERE e.send_id = s.id AND e.kind = 'ended') AS completions,
  (SELECT COUNT(*) FROM events e WHERE e.send_id = s.id AND e.kind = 'download') AS downloads,
  (SELECT MIN(e.at) FROM events e WHERE e.send_id = s.id AND e.kind = 'open') AS first_open,
  (SELECT MAX(e.at) FROM events e WHERE e.send_id = s.id) AS last_activity`;

function sendRow(r, origin) {
  return {
    id: r.id,
    beatId: r.beat_id,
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

async function beatDetail(env, id, origin) {
  const row = await getBeat(env, id);
  const { results: sends } = await env.DB.prepare(
    `SELECT ${SEND_STATS} FROM sends s WHERE s.beat_id = ? ORDER BY s.created_at DESC`,
  )
    .bind(id)
    .all();
  const { results: memberPlays } = await env.DB.prepare(
    `SELECT member, COUNT(*) AS plays, MAX(at) AS last_at FROM events
     WHERE beat_id = ? AND member IS NOT NULL AND kind = 'play' GROUP BY member ORDER BY last_at DESC`,
  )
    .bind(id)
    .all();
  return json({
    beat: beatRow(row),
    sends: sends.map((s) => sendRow(s, origin)),
    memberPlays: memberPlays.map((m) => ({ member: m.member, plays: m.plays, lastAt: m.last_at })),
  });
}

async function createSend(request, env, member, beatId, origin) {
  await getBeat(env, beatId);
  const input = await body(request);
  const recipient = text(input.recipient, 120);
  if (!recipient) throw new HttpError(400, 'Who are you sending it to?');
  const id = crypto.randomUUID();
  const token = randomToken();
  await env.DB.prepare(
    `INSERT INTO sends (id, token, beat_id, recipient, note, allow_download, sent_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, token, beatId, recipient, text(input.note, 1000), input.allowDownload ? 1 : 0, member, now())
    .run();
  const row = await env.DB.prepare(`SELECT ${SEND_STATS} FROM sends s WHERE s.id = ?`).bind(id).first();
  return json({ send: sendRow(row, origin) }, 201);
}

async function revokeSend(env, id) {
  const res = await env.DB.prepare('UPDATE sends SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now(), id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Link not found or already revoked.');
  return json({ revoked: true });
}

async function activity(env) {
  const { results } = await env.DB.prepare(
    `SELECT e.kind, e.at, e.position, e.duration, e.member, s.recipient, s.id AS send_id, b.id AS beat_id, b.title
     FROM events e JOIN beats b ON b.id = e.beat_id LEFT JOIN sends s ON s.id = e.send_id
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
      title: r.title,
    })),
  });
}

async function memberStream(request, env, id) {
  const row = await getBeat(env, id);
  return streamAudio(request, { kind: row.source_kind, url: row.source_url, filename: row.filename });
}

async function memberEvent(request, env, member, id) {
  await getBeat(env, id);
  const input = await body(request);
  if (input.kind !== 'play') throw new HttpError(400, 'Only play is recorded for members.');
  await env.DB.prepare('INSERT INTO events (beat_id, member, kind, at) VALUES (?, ?, ?, ?)').bind(id, member, 'play', now()).run();
  return json({ ok: true });
}

// ---------- public (link recipient) API ----------

async function sendByToken(env, token) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw new HttpError(404, 'This link does not exist.');
  const row = await env.DB.prepare(
    `SELECT s.*, b.title, b.producer, b.bpm, b.musical_key, b.source_kind, b.source_url, b.filename, b.archived_at
     FROM sends s JOIN beats b ON b.id = s.beat_id WHERE s.token = ?`,
  )
    .bind(token)
    .first();
  if (!row || row.revoked_at || row.archived_at) throw new HttpError(404, 'This link is no longer active.');
  return row;
}

async function publicInfo(env, token) {
  const r = await sendByToken(env, token);
  return json({
    title: r.title,
    producer: r.producer,
    bpm: r.bpm,
    key: r.musical_key,
    recipient: r.recipient,
    note: r.note,
    allowDownload: Boolean(r.allow_download),
  });
}

async function publicStream(request, env, token, download) {
  const r = await sendByToken(env, token);
  if (download && !r.allow_download) throw new HttpError(403, 'Download is not enabled for this link.');
  if (download) {
    await env.DB.prepare('INSERT INTO events (beat_id, send_id, kind, at) VALUES (?, ?, ?, ?)')
      .bind(r.beat_id, r.id, 'download', now())
      .run();
  }
  const filename = r.filename || `${r.title}.wav`;
  return streamAudio(request, { kind: r.source_kind, url: r.source_url, filename }, { download, filename });
}

async function publicEvent(request, env, token) {
  const r = await sendByToken(env, token);
  const input = await body(request);
  if (!EVENT_KINDS.has(input.kind) || input.kind === 'download') throw new HttpError(400, 'Unknown event.');
  const listenId = typeof input.listenId === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(input.listenId) ? input.listenId : null;
  await env.DB.prepare(
    'INSERT INTO events (beat_id, send_id, listen_id, kind, position, duration, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(r.beat_id, r.id, listenId, input.kind, number(input.position, 0, 86400), number(input.duration, 0, 86400), now())
    .run();
  return new Response(null, { status: 204 });
}

// ---------- routing ----------

function securityHeaders(res) {
  const h = new Headers(res.headers);
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'no-referrer');
  h.set('x-frame-options', 'DENY');
  if ((h.get('content-type') || '').includes('text/html')) {
    h.set(
      'content-security-policy',
      "default-src 'self'; media-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

function asset(env, request, path) {
  const url = new URL(request.url);
  url.pathname = path;
  return env.ASSETS.fetch(new Request(url.toString(), request));
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const origin = url.origin;

  // Public: player page, its static files, and the link API.
  if (path.startsWith(PUBLIC_ASSET_PREFIX) && (method === 'GET' || method === 'HEAD')) return env.ASSETS.fetch(request);
  let m = path.match(/^\/b\/([A-Za-z0-9_-]+)$/);
  if (m && method === 'GET') {
    await sendByToken(env, m[1]);
    return asset(env, request, '/p/player');
  }
  m = path.match(/^\/api\/public\/sends\/([A-Za-z0-9_-]+)(\/stream|\/download|\/events)?$/);
  if (m) {
    const [, token, sub] = m;
    if (!sub && method === 'GET') return publicInfo(env, token);
    if (sub === '/stream' && method === 'GET') return publicStream(request, env, token, false);
    if (sub === '/download' && method === 'GET') return publicStream(request, env, token, true);
    if (sub === '/events' && method === 'POST') return publicEvent(request, env, token);
    throw new HttpError(405, 'Method not allowed.');
  }

  // Everything else is for invited GVNG members only.
  const member = await currentMember(request, env);
  if (!member) {
    if (path.startsWith('/api/')) throw new HttpError(401, 'Sign in required.');
    return new Response('Sign in required. Ask 65 for an invite.', {
      status: 401,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  if (path === '/api/me' && method === 'GET') return apiMe(env, member);
  if (path === '/api/beats' && method === 'GET') return listBeats(env);
  if (path === '/api/beats' && method === 'POST') return createBeat(request, env, member);
  if (path === '/api/links/check' && method === 'POST') return checkLink(request);
  if (path === '/api/activity' && method === 'GET') return activity(env);
  m = path.match(/^\/api\/beats\/([0-9a-f-]{36})(\/stream|\/sends|\/events)?$/);
  if (m) {
    const [, id, sub] = m;
    if (!sub && method === 'GET') return beatDetail(env, id, origin);
    if (!sub && method === 'PATCH') return updateBeat(request, env, id);
    if (!sub && method === 'DELETE') return archiveBeat(env, id);
    if (sub === '/stream' && method === 'GET') return memberStream(request, env, id);
    if (sub === '/sends' && method === 'POST') return createSend(request, env, member, id, origin);
    if (sub === '/events' && method === 'POST') return memberEvent(request, env, member, id);
    throw new HttpError(405, 'Method not allowed.');
  }
  m = path.match(/^\/api\/sends\/([0-9a-f-]{36})$/);
  if (m && method === 'DELETE') return revokeSend(env, m[1]);
  if (path.startsWith('/api/')) throw new HttpError(404, 'Not found.');

  if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    try {
      return securityHeaders(await route(request, env));
    } catch (err) {
      const status = err instanceof HttpError || err instanceof SourceError ? err.status : 500;
      if (status === 500) console.error(err);
      const message = status === 500 ? 'Something went wrong.' : err.message;
      const path = new URL(request.url).pathname;
      if (path.startsWith('/b/')) {
        return securityHeaders(
          new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>octoVerse</title><link rel="stylesheet" href="/p/player.css"><main class="gone"><img src="/p/octogvng-mark-white.png" alt="" class="mark"><p>${message.replace(/[<>&]/g, '')}</p></main>`, {
            status,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
        );
      }
      return securityHeaders(json({ error: message }, status));
    }
  },
};
