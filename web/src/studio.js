// STUDIO: the bridge from the local octoVerse app on the studio Mac.
//
// The Mac only ever calls out (Access service token, see auth.js):
//   POST /api/bridge/heartbeat          status + picks up Octo's questions
//   PUT  /api/bridge/sessions/:extId    session start / update / end
//   POST /api/bridge/deliveries         a delivered bounce -> MUSIC version
//   POST /api/bridge/beats              a preserved beat -> BEATS
//   POST /api/bridge/requests/:id/answer
// Members read it at /api/studio. Audio stays in pCloud: only links travel.
import { HttpError, ID_RE, body, isAdmin, json, now, number, oneOf, parseList, randomToken, text } from './http.js';
import { normalizeSource, probeSource } from './sources.js';
import { createBeat } from './beats.js';
import { broadcast, insertMessage } from './gvng.js';
import { pcloudLink } from './pcloud.js';

// Who the bridge's rows are "added by".
export const STUDIO = 'studio@octoverse';
export const STUDIO_COMMANDS = ['storage', 'session', 'wav', 'bounces'];
const DELIVERY_KINDS = ['master', 'mix', 'rough'];
const SESSION_STATUSES = ['open', 'ended', 'delivered'];
const KEY_SOURCES = ['producer', 'octo', 'mixed in key', 'engineer'];
const ONLINE_MS = 2 * 60 * 1000;
const REQUEST_TTL_MS = 10 * 60 * 1000;
const EXT_RE = /^[A-Za-z0-9._:-]{1,120}$/;

function extId(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!EXT_RE.test(s)) throw new HttpError(400, 'externalId: 1-120 letters, digits, . _ : -');
  return s;
}

// Small JSON blobs from the Mac, stored as text and size-capped.
function blob(v, max = 4096) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'Expected an object.');
  const s = JSON.stringify(v);
  if (s.length > max) throw new HttpError(413, 'Status too large.');
  return s;
}

const parse = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

function isoOrNull(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v) || Number.isNaN(Date.parse(v))) return null;
  return new Date(v).toISOString();
}

async function songByRef(env, songId, artist, title) {
  if (typeof songId === 'string' && ID_RE.test(songId)) {
    const r = await env.DB.prepare('SELECT id, title, artist FROM songs WHERE id = ? AND archived_at IS NULL').bind(songId).first();
    if (r) return r;
  }
  if (!title) return null;
  return env.DB.prepare(
    `SELECT id, title, artist FROM songs WHERE archived_at IS NULL AND title = ? COLLATE NOCASE
       AND (? IS NULL OR artist = ? COLLATE NOCASE) ORDER BY updated_at DESC LIMIT 1`,
  )
    .bind(title, artist, artist)
    .first();
}

async function beatByRef(env, beatId, title) {
  if (typeof beatId === 'string' && ID_RE.test(beatId)) {
    const r = await env.DB.prepare('SELECT id FROM beats WHERE id = ? AND archived_at IS NULL').bind(beatId).first();
    if (r) return r.id;
  }
  if (!title) return null;
  const r = await env.DB.prepare('SELECT id FROM beats WHERE archived_at IS NULL AND title = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1')
    .bind(title)
    .first();
  return r ? r.id : null;
}

// ---------- bridge side ----------

export async function heartbeat(request, env, bridge) {
  const input = await body(request, 16 * 1024);
  const t = now();
  await env.DB.prepare(
    `INSERT INTO bridge_status (bridge, name, app_version, pro_tools, storage, last_seen) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(bridge) DO UPDATE SET name = excluded.name, app_version = excluded.app_version,
       pro_tools = excluded.pro_tools, storage = excluded.storage, last_seen = excluded.last_seen`,
  )
    .bind(bridge, text(input.name, 80), text(input.appVersion, 40), blob(input.proTools), blob(input.storage), t)
    .run();
  const since = new Date(Date.now() - REQUEST_TTL_MS).toISOString();
  const { results } = await env.DB.prepare(
    'SELECT id, command, asked_at FROM studio_requests WHERE answered_at IS NULL AND asked_at >= ? ORDER BY asked_at LIMIT 20',
  )
    .bind(since)
    .all();
  return json({ ok: true, serverTime: t, requests: results.map((r) => ({ id: r.id, command: r.command, askedAt: r.asked_at })) });
}

export async function answerRequest(request, env, bridge, id) {
  const input = await body(request, 16 * 1024);
  const answer = typeof input.answer === 'string' ? { text: input.answer } : input.answer;
  const textAnswer = text(answer && answer.text, 2000);
  if (!textAnswer) throw new HttpError(400, 'answer.text is required.');
  const items = Array.isArray(answer.items) ? answer.items.slice(0, 30).map((x) => text(x, 200)).filter(Boolean) : undefined;
  const res = await env.DB.prepare('UPDATE studio_requests SET answer = ?, answered_at = ?, bridge = ? WHERE id = ? AND answered_at IS NULL')
    .bind(JSON.stringify({ text: textAnswer, items }), now(), bridge, id)
    .run();
  if (!res.meta.changes) throw new HttpError(404, 'No open request with that id.');
  return json({ ok: true });
}

export async function upsertSession(request, env, bridge, externalId) {
  const ext = extId(externalId);
  const input = await body(request, 32 * 1024);
  const existing = await env.DB.prepare('SELECT * FROM studio_sessions WHERE bridge = ? AND external_id = ?').bind(bridge, ext).first();
  const pick = (k, max = 200) => (input[k] === undefined ? undefined : text(input[k], max));
  const artist = pick('artist') ?? existing?.artist ?? null;
  const songTitle = pick('song') ?? existing?.song_title ?? null;
  const beatTitle = pick('beat') ?? existing?.beat_title ?? null;
  const song = await songByRef(env, input.songId, artist, songTitle);
  const beatId = (await beatByRef(env, input.beatId, beatTitle)) ?? existing?.beat_id ?? null;
  const status = input.status === undefined ? existing?.status || 'open' : oneOf(input.status, SESSION_STATUSES, existing?.status || 'open');
  const t = now();
  const row = {
    id: existing?.id || crypto.randomUUID(),
    song_id: song?.id ?? existing?.song_id ?? null,
    beat_id: beatId,
    artist,
    song_title: songTitle,
    beat_title: beatTitle,
    producer: pick('producer', 120) ?? existing?.producer ?? null,
    engineer: pick('engineer', 120) ?? existing?.engineer ?? null,
    bpm: input.bpm === undefined ? existing?.bpm ?? null : number(input.bpm, 20, 400),
    musical_key: pick('key', 20) ?? existing?.musical_key ?? null,
    key_source: input.keySource === undefined ? existing?.key_source ?? null : oneOf(input.keySource, KEY_SOURCES, null),
    readiness: input.readiness === undefined ? existing?.readiness ?? null : blob(input.readiness),
    status,
    notes: pick('notes', 2000) ?? existing?.notes ?? null,
    started_at: existing?.started_at || isoOrNull(input.startedAt) || t,
    ended_at: isoOrNull(input.endedAt) || existing?.ended_at || (status !== 'open' ? t : null),
  };
  const stmts = [
    env.DB.prepare(
      `INSERT INTO studio_sessions (id, bridge, external_id, song_id, beat_id, artist, song_title, beat_title, producer, engineer, bpm,
         musical_key, key_source, readiness, status, notes, started_at, ended_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(bridge, external_id) DO UPDATE SET song_id = excluded.song_id, beat_id = excluded.beat_id, artist = excluded.artist,
         song_title = excluded.song_title, beat_title = excluded.beat_title, producer = excluded.producer, engineer = excluded.engineer,
         bpm = excluded.bpm, musical_key = excluded.musical_key, key_source = excluded.key_source, readiness = excluded.readiness,
         status = excluded.status, notes = excluded.notes, ended_at = excluded.ended_at, updated_at = excluded.updated_at`,
    ).bind(
      row.id, bridge, ext, row.song_id, row.beat_id, row.artist, row.song_title, row.beat_title, row.producer, row.engineer, row.bpm,
      row.musical_key, row.key_source, row.readiness, row.status, row.notes, row.started_at, row.ended_at, t,
    ),
  ];
  // Beats auditioned / used: the Mac sends the full list each time.
  if (Array.isArray(input.beats)) {
    stmts.push(env.DB.prepare('DELETE FROM studio_session_beats WHERE session_id = ?').bind(row.id));
    for (const b of input.beats.slice(0, 100)) {
      const title = text(b && b.title, 200);
      const action = oneOf(b && b.action, ['auditioned', 'used'], null);
      if (!title || !action) continue;
      stmts.push(
        env.DB.prepare('INSERT OR IGNORE INTO studio_session_beats (session_id, title, beat_id, action, at) VALUES (?, ?, ?, ?, ?)').bind(
          row.id, title, await beatByRef(env, b.beatId, title), action, isoOrNull(b.at) || t,
        ),
      );
    }
  }
  await env.DB.batch(stmts);
  return json({ session: { id: row.id, externalId: ext, songId: row.song_id, beatId: row.beat_id, status: row.status } }, existing ? 200 : 201);
}

// The Mac sends a share link, or only the pCloud path and the web makes the
// link itself (pCloud connected on the STUDIO page).
async function sourceFrom(env, input) {
  if (input.link || !input.pcloudPath) return normalizeSource(input.link);
  input.link = await pcloudLink(env, input.pcloudPath);
  return normalizeSource(input.link);
}

function deliveryNotice(song, kind, label) {
  const what = kind === 'master' ? 'the master' : kind === 'mix' ? 'a new mix' : 'a rough';
  return {
    subject: `${song.title}${song.artist ? ` — ${song.artist}` : ''}: ${what} is ready`,
    body: `Hey,\n\n${what[0].toUpperCase()}${what.slice(1)} of "${song.title}" (${label}) is ready. Listen here:\n\n{link}\n\nLet me know what you think.\n\nOctoGVNG`,
  };
}

export async function addDelivery(request, env, bridge) {
  const input = await body(request);
  const ext = extId(input.externalId);
  const done = await env.DB.prepare('SELECT * FROM studio_deliveries WHERE bridge = ? AND external_id = ?').bind(bridge, ext).first();
  if (done) return json({ delivery: { id: done.id, songId: done.song_id, versionId: done.version_id, kind: done.kind }, duplicate: true });

  const kind = oneOf(input.kind, DELIVERY_KINDS, null);
  if (!kind) throw new HttpError(400, `kind: one of ${DELIVERY_KINDS.join(', ')}.`);
  const source = await sourceFrom(env, input);
  const session = typeof input.sessionExternalId === 'string'
    ? await env.DB.prepare('SELECT * FROM studio_sessions WHERE bridge = ? AND external_id = ?').bind(bridge, input.sessionExternalId.trim()).first()
    : null;
  const artist = text(input.artist, 200) ?? session?.artist ?? null;
  const title = text(input.song, 200) ?? session?.song_title ?? null;
  const t = now();
  const stmts = [];

  let song = await songByRef(env, input.songId ?? session?.song_id, artist, title);
  if (!song) {
    if (!title) throw new HttpError(400, 'Which song? Send songId or song (+ artist).');
    song = { id: crypto.randomUUID(), title, artist };
    stmts.push(
      env.DB.prepare(
        `INSERT INTO songs (id, title, artist, status, bpm, musical_key, beat_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(song.id, title, artist, kind === 'master' ? 'mastering' : 'mixing', session?.bpm ?? null, session?.musical_key ?? null, session?.beat_id ?? null, STUDIO, t, t),
    );
  }

  let version = await env.DB.prepare('SELECT id, label FROM versions WHERE song_id = ? AND source_url = ? AND archived_at IS NULL')
    .bind(song.id, source.url)
    .first();
  if (!version) {
    const probe = await probeSource(source);
    const filename = probe.filename || source.filename || text(input.filename, 200);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE song_id = ? AND kind = ?').bind(song.id, kind).first();
    version = { id: crypto.randomUUID(), label: text(input.label, 80) || `${kind[0].toUpperCase()}${kind.slice(1)} ${(count?.n ?? 0) + 1}` };
    stmts.push(
      env.DB.prepare(
        `INSERT INTO versions (id, song_id, label, kind, source_kind, source_url, filename, notes, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(version.id, song.id, version.label, kind, source.kind, source.url, filename, text(input.notes, 2000), STUDIO, t),
    );
  }

  const id = crypto.randomUUID();
  stmts.push(
    env.DB.prepare(
      `INSERT INTO studio_deliveries (id, bridge, external_id, session_id, song_id, version_id, kind, filename, delivered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, bridge, ext, session?.id ?? null, song.id, version.id, kind, text(input.filename, 200), isoOrNull(input.deliveredAt) || t),
    env.DB.prepare('UPDATE songs SET updated_at = ? WHERE id = ?').bind(t, song.id),
  );
  if (session) {
    stmts.push(env.DB.prepare("UPDATE studio_sessions SET status = 'delivered', song_id = COALESCE(song_id, ?), updated_at = ? WHERE id = ?").bind(song.id, t, session.id));
  }
  // A draft notice for the artist, if PEOPLE knows them. Never sent from here.
  const person = song.artist
    ? await env.DB.prepare("SELECT id, name FROM people WHERE status = 'active' AND name = ? COLLATE NOCASE LIMIT 1").bind(song.artist).first()
    : null;
  const notice = deliveryNotice(song, kind, version.label);
  // Deliveries from a session are sent together from the session review.
  if (!session) stmts.push(
    env.DB.prepare(
      `INSERT INTO outbox (id, delivery_id, person_id, recipient, subject, body, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    ).bind(crypto.randomUUID(), id, person?.id ?? null, person?.name ?? song.artist ?? null, notice.subject, notice.body, t, t),
  );
  await env.DB.batch(stmts);

  // Tell the GVNG in the chat (OctoGVNG only).
  try {
    const message = await insertMessage(env, { member: STUDIO, audience: 'gvng', body: `Delivered ${kind}: ${song.title} (${version.label})`, songId: song.id });
    await broadcast(env, 'gvng', { type: 'message', message });
  } catch (err) {
    console.error('studio chat notice', err);
  }
  return json({ delivery: { id, songId: song.id, versionId: version.id, kind, label: version.label } }, 201);
}

// A beat preserved into the pCloud BEAT-LIBRARY shows up in BEATS.
export async function addBeat(request, env) {
  const input = await body(request);
  const source = await sourceFrom(env, input);
  const existing = await env.DB.prepare('SELECT id FROM beats WHERE source_url = ? AND archived_at IS NULL').bind(source.url).first();
  if (existing) return json({ beat: { id: existing.id }, duplicate: true });
  const res = await createBeat(
    new Request('https://bridge/beats', { method: 'POST', body: JSON.stringify({ ...input, tags: undefined, projectId: undefined }) }),
    env,
    STUDIO,
  );
  const { beat } = await res.json();
  return json({ beat: { id: beat.id, title: beat.title } }, 201);
}

// ---------- member side ----------

async function bridges(env) {
  const { results } = await env.DB.prepare('SELECT * FROM bridge_status ORDER BY last_seen DESC').all();
  return results.map((b) => ({
    name: b.name || 'Studio Mac',
    appVersion: b.app_version,
    lastSeen: b.last_seen,
    online: Date.now() - Date.parse(b.last_seen) < ONLINE_MS,
    proTools: parse(b.pro_tools),
    storage: parse(b.storage),
  }));
}

export async function studioOverview(env, member) {
  const { results: sessions } = await env.DB.prepare(
    `SELECT ss.*, so.title AS linked_song, b.title AS linked_beat FROM studio_sessions ss
     LEFT JOIN songs so ON so.id = ss.song_id AND so.archived_at IS NULL
     LEFT JOIN beats b ON b.id = ss.beat_id AND b.archived_at IS NULL
     ORDER BY ss.started_at DESC LIMIT 50`,
  ).all();
  const ids = sessions.map((s) => s.id);
  const inList = ids.map(() => '?').join(',');
  const beats = ids.length
    ? (await env.DB.prepare(`SELECT * FROM studio_session_beats WHERE session_id IN (${inList}) ORDER BY at, rowid`).bind(...ids).all()).results
    : [];
  const deliveries = ids.length
    ? (await env.DB.prepare(
        `SELECT d.*, v.label, so.title AS song_title FROM studio_deliveries d
         JOIN versions v ON v.id = d.version_id JOIN songs so ON so.id = d.song_id
         WHERE d.session_id IN (${inList}) ORDER BY d.delivered_at`,
      ).bind(...ids).all()).results
    : [];
  const out = {
    bridges: await bridges(env),
    sessions: sessions.map((s) => ({
      id: s.id,
      status: s.status,
      artist: s.artist,
      song: s.song_title,
      songId: s.linked_song ? s.song_id : null,
      beat: s.beat_title,
      beatId: s.linked_beat ? s.beat_id : null,
      producer: s.producer,
      engineer: s.engineer,
      bpm: s.bpm,
      key: s.musical_key,
      keySource: s.key_source,
      readiness: parse(s.readiness),
      notes: s.notes,
      startedAt: s.started_at,
      endedAt: s.ended_at,
      sentAt: s.sent_at ?? null,
      beats: beats.filter((b) => b.session_id === s.id).map((b) => ({ title: b.title, beatId: b.beat_id, action: b.action })),
      deliveries: deliveries
        .filter((d) => d.session_id === s.id)
        .map((d) => ({ kind: d.kind, label: d.label, songId: d.song_id, song: d.song_title, versionId: d.version_id, at: d.delivered_at })),
    })),
  };
  if (isAdmin(env, member)) {
    const { results } = await env.DB.prepare(
      `SELECT o.*, d.version_id, d.kind, so.title AS song_title FROM outbox o
       LEFT JOIN studio_deliveries d ON d.id = o.delivery_id
       LEFT JOIN songs so ON so.id = d.song_id
       WHERE o.status = 'draft' ORDER BY o.created_at DESC LIMIT 50`,
    ).all();
    out.outbox = results.map((o) => ({
      id: o.id,
      personId: o.person_id,
      recipient: o.recipient,
      subject: o.subject,
      body: o.body,
      versionId: o.version_id,
      song: o.song_title,
      kind: o.kind,
      createdAt: o.created_at,
    }));
  }
  return json(out);
}

function requestRow(r) {
  return { id: r.id, command: r.command, askedAt: r.asked_at, answeredAt: r.answered_at, answer: parse(r.answer) };
}

// Queue a studio question for the Mac. Returns { request } or { offline }.
export async function askStudio(env, member, command) {
  if (!STUDIO_COMMANDS.includes(command)) throw new HttpError(400, `Ask one of: ${STUDIO_COMMANDS.join(', ')}.`);
  const list = await bridges(env);
  if (!list.some((b) => b.online)) return { offline: true, lastSeen: list[0]?.lastSeen ?? null };
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO studio_requests (id, command, asked_by, asked_at) VALUES (?, ?, ?, ?)').bind(id, command, member, now()).run();
  return { request: requestRow(await env.DB.prepare('SELECT * FROM studio_requests WHERE id = ?').bind(id).first()) };
}

export async function postStudioRequest(request, env, member) {
  const input = await body(request, 1024);
  return json(await askStudio(env, member, String(input.command || '')), 201);
}

export async function getStudioRequest(env, member, id) {
  const r = await env.DB.prepare('SELECT * FROM studio_requests WHERE id = ? AND asked_by = ?').bind(id, member).first();
  if (!r) throw new HttpError(404, 'Request not found.');
  return json({ request: requestRow(r) });
}

export async function updateOutbox(request, env, member, id) {
  if (!isAdmin(env, member)) throw new HttpError(403, 'Admins only.');
  const row = await env.DB.prepare("SELECT * FROM outbox WHERE id = ? AND status = 'draft'").bind(id).first();
  if (!row) throw new HttpError(404, 'Draft not found.');
  const input = await body(request);
  let personId = row.person_id;
  if (input.personId !== undefined) {
    personId = null;
    if (input.personId) {
      const p = typeof input.personId === 'string' && ID_RE.test(input.personId)
        ? await env.DB.prepare("SELECT id FROM people WHERE id = ? AND status = 'active'").bind(input.personId).first()
        : null;
      if (!p) throw new HttpError(400, 'Unknown person.');
      personId = p.id;
    }
  }
  const subject = input.subject === undefined ? row.subject : text(input.subject, 300);
  const bodyText = input.body === undefined ? row.body : text(input.body, 5000);
  if (!subject || !bodyText) throw new HttpError(400, 'Subject and text are required.');
  const status = input.status === undefined ? 'draft' : oneOf(input.status, ['draft', 'sent', 'discarded'], 'draft');
  await env.DB.prepare('UPDATE outbox SET person_id = ?, recipient = ?, subject = ?, body = ?, status = ?, updated_at = ?, handled_by = ? WHERE id = ?')
    .bind(personId, input.recipient === undefined ? row.recipient : text(input.recipient, 120), subject, bodyText, status, now(), member, id)
    .run();
  return json({ ok: true, status });
}

// ---------- after a session: review, then send ----------
//
// Step 1 (GET): octoVerse prepares what goes out — the session's delivered
// files and everyone on it (artist, producer, engineer, matched in PEOPLE)
// with one message. Nothing is sent.
// Step 2 (POST): Antonio unchecks what should not go out and confirms. Each
// recipient gets their own tracked links; the messages come back ready to
// send by mail or WhatsApp (octoVerse has no mail server of its own).

const NAME_SPLIT = /\s*(?:,|&|\+|\/|\bx\b|\band\b|\bfeat\.?|\bft\.?)\s*/i;
const MAX_RECIPIENTS = 30;

async function sessionForSend(env, member, id) {
  if (!isAdmin(env, member)) throw new HttpError(403, 'Admins only.');
  const s = await env.DB.prepare('SELECT * FROM studio_sessions WHERE id = ?').bind(id).first();
  if (!s) throw new HttpError(404, 'Session not found.');
  return s;
}

async function sessionFiles(env, sessionId) {
  const { results } = await env.DB.prepare(
    `SELECT d.version_id, d.kind, d.delivered_at, v.label, so.id AS song_id, so.title AS song_title
     FROM studio_deliveries d
     JOIN versions v ON v.id = d.version_id AND v.archived_at IS NULL
     JOIN songs so ON so.id = d.song_id
     WHERE d.session_id = ? ORDER BY d.delivered_at`,
  ).bind(sessionId).all();
  return results.map((d) => ({ versionId: d.version_id, kind: d.kind, label: d.label, songId: d.song_id, song: d.song_title, at: d.delivered_at }));
}

function contactOf(p) {
  const emails = parseList(p.emails);
  const phones = parseList(p.phones);
  return { email: emails[0] || null, phone: phones[0] || null };
}

function sendTemplate(s, files) {
  const song = s.song_title || (files[0] && files[0].song) || 'the record';
  return {
    subject: `${song}${s.artist ? ` — ${s.artist}` : ''}: files from the session`,
    body: `Hey {name},\n\nHere is what we did on "${song}":\n\n{links}\n\nLet me know what you think.\n\nOctoGVNG`,
  };
}

export async function sendReview(env, member, id) {
  const s = await sessionForSend(env, member, id);
  const files = await sessionFiles(env, id);
  const recipients = [];
  const seen = new Set();
  for (const [role, value] of [['artist', s.artist], ['producer', s.producer], ['engineer', s.engineer]]) {
    for (const name of String(value || '').split(NAME_SPLIT).map((x) => x.trim()).filter(Boolean)) {
      const p = await env.DB.prepare("SELECT id, name, emails, phones FROM people WHERE status = 'active' AND name = ? COLLATE NOCASE LIMIT 1")
        .bind(name)
        .first();
      const key = p ? p.id : name.toLowerCase();
      if (seen.has(key)) {
        recipients.find((r) => (r.personId || r.name.toLowerCase()) === key).roles.push(role);
        continue;
      }
      seen.add(key);
      const c = p ? contactOf(p) : { email: null, phone: null };
      recipients.push({ personId: p ? p.id : null, name: p ? p.name : name, roles: [role], ...c, inPeople: Boolean(p), checked: Boolean(c.email || c.phone) });
    }
  }
  const { results: sent } = await env.DB.prepare(
    "SELECT recipient, channel, updated_at FROM outbox WHERE session_id = ? AND status = 'sent' ORDER BY updated_at",
  ).bind(id).all();
  return json({
    session: { id: s.id, artist: s.artist, song: s.song_title, sentAt: s.sent_at, sentBy: s.sent_by },
    files: files.map((f) => ({ ...f, checked: true })),
    recipients,
    ...sendTemplate(s, files),
    sent: sent.map((o) => ({ recipient: o.recipient, channel: o.channel, at: o.updated_at })),
  });
}

const firstName = (n) => String(n).trim().split(/\s+/)[0];

export async function confirmSend(request, env, member, id, origin) {
  const s = await sessionForSend(env, member, id);
  const input = await body(request, 64 * 1024);
  const files = await sessionFiles(env, id);
  const wanted = Array.isArray(input.versionIds) ? input.versionIds : [];
  const chosen = files.filter((f) => wanted.includes(f.versionId));
  if (!chosen.length) throw new HttpError(400, 'Pick at least one file.');
  const list = Array.isArray(input.recipients) ? input.recipients.slice(0, MAX_RECIPIENTS + 1) : [];
  if (!list.length) throw new HttpError(400, 'Pick at least one person.');
  if (list.length > MAX_RECIPIENTS) throw new HttpError(400, `At most ${MAX_RECIPIENTS} people at once.`);
  const subject = text(input.subject, 300);
  const template = text(input.body, 5000);
  if (!subject || !template) throw new HttpError(400, 'Subject and text are required.');
  const allowDownload = input.allowDownload ? 1 : 0;
  const t = now();
  const stmts = [];
  const messages = [];
  for (const r of list) {
    let person = null;
    if (r && r.personId) {
      if (typeof r.personId !== 'string' || !ID_RE.test(r.personId)) throw new HttpError(400, 'Unknown person.');
      person = await env.DB.prepare("SELECT id, name, emails, phones FROM people WHERE id = ? AND status = 'active'").bind(r.personId).first();
      if (!person) throw new HttpError(400, 'Unknown person.');
    }
    const name = person ? person.name : text(r && r.name, 120);
    if (!name) throw new HttpError(400, 'Every recipient needs a name.');
    const contact = person ? contactOf(person) : { email: null, phone: null };
    const channel = oneOf(r.channel, ['email', 'whatsapp', 'copy'], contact.email ? 'email' : contact.phone ? 'whatsapp' : 'copy');
    const links = [];
    for (const f of chosen) {
      const token = randomToken();
      stmts.push(
        env.DB.prepare(
          `INSERT INTO sends (id, token, beat_id, beat_version_id, version_id, person_id, recipient, note, allow_download, sent_by, created_at)
           VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(crypto.randomUUID(), token, f.versionId, person ? person.id : null, name, subject, allowDownload, member, t),
      );
      links.push({ label: `${f.song} — ${f.label}`, link: `${origin}/b/${token}` });
    }
    const linkText = links.map((l) => `${l.label}\n${l.link}`).join('\n\n');
    let text_ = template.replace(/\{name\}/g, firstName(name));
    text_ = text_.includes('{links}') ? text_.replace('{links}', linkText) : `${text_}\n\n${linkText}`;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO outbox (id, delivery_id, person_id, recipient, subject, body, status, created_at, updated_at, handled_by, session_id, channel, links)
         VALUES (?, NULL, ?, ?, ?, ?, 'sent', ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), person ? person.id : null, name, subject, text_, t, t, member, id, channel, JSON.stringify(links)),
    );
    messages.push({ name, email: contact.email, phone: contact.phone, channel, subject, body: text_ });
  }
  stmts.push(env.DB.prepare('UPDATE studio_sessions SET sent_at = ?, sent_by = ?, updated_at = ? WHERE id = ?').bind(t, member, t, id));
  await env.DB.batch(stmts);
  return json({ messages, sentAt: t }, 201);
}
