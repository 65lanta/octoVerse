// GVNG: shared chat, live presence and boop (push-to-talk).
//
// Messages live in D1. Live delivery, the online roster and boop audio go
// through one Durable Object (GvngRoom) holding everyone's WebSocket. Chat
// still works without it: the thread reloads from D1.
//
// Every boop also leaves a voice note (audio in D1, deleted after 30 days).
// The sender picks how many times each listener may play it: once, twice or
// forever. Someone "in session" gets boops muted, as voice notes to play later.
import { HttpError, ID_RE, body, isAdmin, json, now, oneOf, text } from './http.js';

export const AUDIENCES = ['gvng', 'everyone'];
export const MAX_MESSAGE = 2000;
export const MAX_BOOP_SECONDS = 20;
export const PLAY_LIMITS = [1, 2];
export const VOICE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const BUSY_HOURS = 12;

// OctoGVNG members see and post to both audiences. Guests (anyone else let
// in by Cloudflare Access) only see "everyone online". With GVNG_EMAILS
// unset, every signed-in member is GVNG (Access already limits who gets in).
export function isGvng(env, member) {
  const list = String(env.GVNG_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return isAdmin(env, member) || list.length === 0 || list.includes(member);
}

export const displayName = (email, name) => name || String(email).split('@')[0];

const MESSAGE_SELECT = `SELECT m.*, mb.name AS member_name, b.title AS beat_title, s.title AS song_title,
  EXISTS (SELECT 1 FROM voice_notes vn WHERE vn.message_id = m.id) AS has_audio
  FROM messages m
  LEFT JOIN members mb ON mb.email = m.member
  LEFT JOIN beats b ON b.id = m.beat_id AND b.archived_at IS NULL
  LEFT JOIN songs s ON s.id = m.song_id AND s.archived_at IS NULL`;

export function messageRow(r) {
  const item = r.beat_title
    ? { type: 'beat', id: r.beat_id, title: r.beat_title }
    : r.song_title
      ? { type: 'song', id: r.song_id, title: r.song_title }
      : null;
  return {
    id: r.id,
    member: r.member,
    name: displayName(r.member, r.member_name),
    audience: r.audience,
    kind: r.kind,
    body: r.body,
    seconds: r.seconds,
    item,
    createdAt: r.created_at,
    ...(r.kind === 'boop' ? { maxPlays: r.max_plays ?? null, hasAudio: Boolean(r.has_audio), myPlays: r.my_plays ?? 0 } : {}),
  };
}

export async function insertMessage(env, { member, audience, kind = 'chat', body: text_ = '', beatId = null, songId = null, seconds = null, maxPlays = null }) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO messages (id, member, audience, kind, body, beat_id, song_id, seconds, max_plays, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, member, audience, kind, text_, beatId, songId, seconds, maxPlays, now())
    .run();
  return messageRow(await env.DB.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).bind(id).first());
}

function room(env) {
  return env.GVNG ? env.GVNG.get(env.GVNG.idFromName('gvng')) : null;
}

// Push to the sockets that may see this audience. Never fails the request:
// the message is already saved and shows up on the next reload.
export async function broadcast(env, audience, payload) {
  const stub = room(env);
  if (!stub) return;
  try {
    await stub.fetch('https://gvng/broadcast', { method: 'POST', body: JSON.stringify({ audience, payload }) });
  } catch (err) {
    console.error('gvng broadcast', err);
  }
}

export async function listMessages(request, env, member) {
  const url = new URL(request.url);
  const before = url.searchParams.get('before');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 60, 1), 200);
  const audiences = isGvng(env, member) ? AUDIENCES : ['everyone'];
  const where = [`m.deleted_at IS NULL`, `m.audience IN (${audiences.map(() => '?').join(', ')})`];
  const args = [...audiences];
  if (before) {
    where.push('m.created_at < ?');
    args.push(before);
  }
  const { results } = await env.DB.prepare(`${MESSAGE_SELECT} WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC LIMIT ?`)
    .bind(...args, limit)
    .all();
  results.reverse();
  // How many times I've played each boop on screen.
  const boops = results.filter((r) => r.kind === 'boop').map((r) => r.id);
  if (boops.length) {
    const { results: plays } = await env.DB.prepare(
      `SELECT message_id, plays FROM voice_plays WHERE member = ? AND message_id IN (${boops.map(() => '?').join(', ')})`,
    ).bind(member, ...boops).all();
    const byId = new Map(plays.map((p) => [p.message_id, p.plays]));
    for (const r of results) if (byId.has(r.id)) r.my_plays = byId.get(r.id);
  }
  return json({ messages: results.map(messageRow), gvng: isGvng(env, member) });
}

export async function postMessage(request, env, member) {
  const input = await body(request, 16 * 1024);
  const msg = text(input.body, MAX_MESSAGE);
  const audience = oneOf(input.audience, AUDIENCES, 'gvng');
  if (audience === 'gvng' && !isGvng(env, member)) throw new HttpError(403, 'Only OctoGVNG can post to OctoGVNG only.');
  let beatId = null;
  let songId = null;
  if (input.beatId) {
    if (!ID_RE.test(input.beatId) || !(await env.DB.prepare('SELECT 1 FROM beats WHERE id = ? AND archived_at IS NULL').bind(input.beatId).first())) {
      throw new HttpError(404, 'Beat not found.');
    }
    beatId = input.beatId;
  } else if (input.songId) {
    if (!ID_RE.test(input.songId) || !(await env.DB.prepare('SELECT 1 FROM songs WHERE id = ? AND archived_at IS NULL').bind(input.songId).first())) {
      throw new HttpError(404, 'Song not found.');
    }
    songId = input.songId;
  }
  if (!msg && !beatId && !songId) throw new HttpError(400, 'Write something first.');
  const row = await insertMessage(env, { member, audience, body: msg || '', beatId, songId });
  await broadcast(env, audience, { type: 'message', message: row });
  return json({ message: row }, 201);
}

export async function deleteMessage(env, member, id) {
  const row = await env.DB.prepare('SELECT member, audience FROM messages WHERE id = ? AND deleted_at IS NULL').bind(id).first();
  if (!row) throw new HttpError(404, 'Message not found.');
  if (row.member !== member && !isAdmin(env, member)) throw new HttpError(403, 'You can only delete your own messages.');
  await env.DB.batch([
    env.DB.prepare('UPDATE messages SET deleted_at = ? WHERE id = ?').bind(now(), id),
    env.DB.prepare('DELETE FROM voice_notes WHERE message_id = ?').bind(id),
    env.DB.prepare('DELETE FROM voice_plays WHERE message_id = ?').bind(id),
  ]);
  await broadcast(env, row.audience, { type: 'deleted', id });
  return json({ ok: true });
}

export async function setName(request, env, member) {
  const input = await body(request);
  const name = text(input.name, 40);
  await env.DB.prepare('UPDATE members SET name = ? WHERE email = ?').bind(name, member).run();
  return json({ name: displayName(member, name) });
}

// Who is connected right now (from the room), or recently seen as a fallback.
export async function onlineNow(env) {
  const stub = room(env);
  if (stub) {
    try {
      const res = await stub.fetch('https://gvng/presence');
      if (res.ok) return (await res.json()).online;
    } catch (err) {
      console.error('gvng presence', err);
    }
  }
  const since = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { results } = await env.DB.prepare('SELECT email, name FROM members WHERE last_seen >= ? ORDER BY last_seen DESC').bind(since).all();
  return results.map((r) => ({ email: r.email, name: displayName(r.email, r.name), gvng: isGvng(env, r.email), playing: null }));
}

// WebSocket upgrade: the Worker has already checked the Access login, so the
// room trusts the identity headers it sets here (the room is not reachable
// from outside the Worker).
export async function connectLive(request, env, member, device = null) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') throw new HttpError(426, 'Expected a WebSocket.');
  const stub = room(env);
  if (!stub) throw new HttpError(503, 'Live GVNG is not available.');
  const row = await env.DB.prepare('SELECT name, busy_until FROM members WHERE email = ?').bind(member).first();
  const headers = new Headers({ upgrade: 'websocket' });
  headers.set('x-member', member);
  if (device) headers.set('x-device', device);
  headers.set('x-busy-until', row && row.busy_until ? row.busy_until : '');
  headers.set('x-name', displayName(member, row && row.name));
  headers.set('x-gvng', isGvng(env, member) ? '1' : '0');
  return stub.fetch('https://gvng/connect', { headers });
}

// ---------- voice notes ----------

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Keep the boop's audio; drop notes older than 30 days while we're here.
export async function saveVoiceNote(env, messageId, mime, bytes) {
  const cutoff = new Date(Date.now() - VOICE_KEEP_MS).toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO voice_notes (message_id, mime, audio, created_at) VALUES (?, ?, ?, ?)').bind(messageId, mime, bytes, now()),
    env.DB.prepare('DELETE FROM voice_plays WHERE message_id IN (SELECT message_id FROM voice_notes WHERE created_at < ?)').bind(cutoff),
    env.DB.prepare('DELETE FROM voice_notes WHERE created_at < ?').bind(cutoff),
  ]);
}

async function voiceMessage(env, member, id) {
  const m = await env.DB.prepare("SELECT id, member, audience, max_plays FROM messages WHERE id = ? AND kind = 'boop' AND deleted_at IS NULL").bind(id).first();
  if (!m || (m.audience === 'gvng' && !isGvng(env, member))) throw new HttpError(404, 'Voice note not found.');
  return m;
}

// Count one play; refuse once the sender's limit is used up (the sender
// can always replay their own).
async function countPlay(env, member, m) {
  if (m.member === member) return { plays: 0, left: null };
  const row = await env.DB.prepare('SELECT plays FROM voice_plays WHERE message_id = ? AND member = ?').bind(m.id, member).first();
  const plays = row ? row.plays : 0;
  if (m.max_plays != null && plays >= m.max_plays) throw new HttpError(410, m.max_plays === 1 ? 'Already played — it was a one-time boop.' : 'No plays left on this boop.');
  await env.DB.prepare(
    'INSERT INTO voice_plays (message_id, member, plays) VALUES (?, ?, 1) ON CONFLICT(message_id, member) DO UPDATE SET plays = plays + 1',
  ).bind(m.id, member).run();
  return { plays: plays + 1, left: m.max_plays == null ? null : m.max_plays - plays - 1 };
}

export async function voiceAudio(env, member, id) {
  const m = await voiceMessage(env, member, id);
  const note = await env.DB.prepare('SELECT mime, audio FROM voice_notes WHERE message_id = ?').bind(id).first();
  if (!note) throw new HttpError(410, 'This voice note has expired.');
  const count = await countPlay(env, member, m);
  return new Response(new Uint8Array(note.audio), {
    headers: {
      'content-type': note.mime,
      'cache-control': 'no-store',
      'x-plays-left': count.left == null ? 'unlimited' : String(count.left),
    },
  });
}

// A boop heard live counts as a play too.
export async function voicePlayed(env, member, id) {
  const m = await voiceMessage(env, member, id);
  return json(await countPlay(env, member, m));
}

// "In session": boops to me arrive muted, as voice notes.
export async function setBusy(request, env, member) {
  const input = await body(request, 1024);
  const on = input.on === true;
  const until = on ? new Date(Date.now() + BUSY_HOURS * 3600 * 1000).toISOString() : null;
  await env.DB.prepare('UPDATE members SET busy_until = ? WHERE email = ?').bind(until, member).run();
  const stub = room(env);
  if (stub) {
    try {
      await stub.fetch('https://gvng/busy', { method: 'POST', body: JSON.stringify({ email: member, until }) });
    } catch (err) {
      console.error('gvng busy', err);
    }
  }
  return json({ busy: on, until });
}

// A device was signed out: close its live connections now.
export async function kickDevices(env, ids) {
  const stub = room(env);
  if (!stub || !ids.length) return;
  try {
    await stub.fetch('https://gvng/kick', { method: 'POST', body: JSON.stringify({ devices: ids }) });
  } catch (err) {
    console.error('gvng kick', err);
  }
}
