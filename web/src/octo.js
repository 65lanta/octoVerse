// Octo: the GVNG assistant's web commands. Plain keyword matching, like the
// local app's terminal. Answers go only to whoever asked.
//
// "play me melodic beats" is handled in the browser (it drives the player).
// Storage, session, wav and bounce questions go to the studio Mac through the
// bridge queue; the browser polls for the answer.
import { HttpError, body, json, text } from './http.js';
import { displayName, onlineNow } from './gvng.js';
import { askStudio } from './studio.js';

const HELP =
  'Try: “what’s new”, “who’s online”, “not opened”, “who played Night Drive”, “most liked”, “play me melodic beats”, or ask the studio: “storage”, “session”, “wav”, “bounces”.';

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 129600) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

const VERB = { open: 'opened', play: 'played', ended: 'finished', download: 'downloaded' };

async function whatsNew(env) {
  const since = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT * FROM (
       SELECT 'beat' AS type, b.id, b.title, NULL AS label, b.added_by AS who, b.created_at AS at FROM beats b
         WHERE b.archived_at IS NULL AND b.created_at >= ?1
       UNION ALL
       SELECT 'song', s.id, s.title, NULL, s.created_by, s.created_at FROM songs s
         WHERE s.archived_at IS NULL AND s.created_at >= ?1
       UNION ALL
       SELECT 'song', s.id, s.title, v.label, v.added_by, v.created_at FROM versions v JOIN songs s ON s.id = v.song_id
         WHERE v.archived_at IS NULL AND s.archived_at IS NULL AND v.created_at >= ?1
     ) ORDER BY at DESC LIMIT 10`,
  )
    .bind(since)
    .all();
  if (!results.length) return { reply: 'Nothing new in the last 7 days.' };
  return {
    reply: `New this week (${results.length}):`,
    items: results.map((r) => ({
      type: r.type,
      id: r.id,
      title: r.label ? `${r.title} (${r.label})` : r.title,
      detail: `${r.label ? 'new version' : r.type === 'beat' ? 'new beat' : 'new song'} · ${displayName(r.who)} · ${ago(r.at)}`,
    })),
  };
}

async function unopened(env) {
  const { results } = await env.DB.prepare(
    `SELECT s.recipient, s.created_at, s.beat_id, v.song_id, COALESCE(b.title, so.title) AS title, v.label
     FROM sends s
     LEFT JOIN beats b ON b.id = s.beat_id
     LEFT JOIN versions v ON v.id = s.version_id
     LEFT JOIN songs so ON so.id = v.song_id
     WHERE s.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM events e WHERE e.send_id = s.id)
     ORDER BY s.created_at DESC LIMIT 12`,
  ).all();
  if (!results.length) return { reply: 'Every link you sent has been opened.' };
  return {
    reply: `${results.length} link${results.length === 1 ? '' : 's'} not opened yet:`,
    items: results.map((r) => ({
      type: r.beat_id ? 'beat' : 'song',
      id: r.beat_id || r.song_id,
      title: r.label ? `${r.title} (${r.label})` : r.title,
      detail: `${r.recipient} · sent ${ago(r.created_at)}`,
    })),
  };
}

async function whoPlayed(env, query) {
  const q = query.replace(/[%_]/g, '').slice(0, 80);
  if (!q) return { reply: 'Who played what? Add a title, like “who played Night Drive”.' };
  const { results } = await env.DB.prepare(
    `SELECT e.kind, e.at, e.member, s.recipient, COALESCE(b.title, so.title) AS title, v.label,
       e.beat_id, so.id AS song_id
     FROM events e
     LEFT JOIN beats b ON b.id = e.beat_id
     LEFT JOIN versions v ON v.id = e.version_id
     LEFT JOIN songs so ON so.id = v.song_id
     LEFT JOIN sends s ON s.id = e.send_id
     WHERE e.kind IN ('open', 'play', 'ended', 'download')
       AND COALESCE(b.title, so.title) LIKE ? COLLATE NOCASE
     ORDER BY e.at DESC LIMIT 12`,
  )
    .bind(`%${q}%`)
    .all();
  if (!results.length) return { reply: `Nobody has listened to “${q}” yet.` };
  return {
    reply: `Latest listens for “${q}”:`,
    items: results.map((r) => ({
      type: r.beat_id ? 'beat' : 'song',
      id: r.beat_id || r.song_id,
      title: r.label ? `${r.title} (${r.label})` : r.title,
      detail: `${r.recipient || `${displayName(r.member)} (GVNG)`} ${VERB[r.kind]} · ${ago(r.at)}`,
    })),
  };
}

async function mostLiked(env) {
  const { results } = await env.DB.prepare(
    `SELECT l.item_type AS type, l.item_id AS id, COUNT(*) AS n, COALESCE(b.title, s.title) AS title
     FROM likes l
     LEFT JOIN beats b ON l.item_type = 'beat' AND b.id = l.item_id AND b.archived_at IS NULL
     LEFT JOIN songs s ON l.item_type = 'song' AND s.id = l.item_id AND s.archived_at IS NULL
     WHERE COALESCE(b.title, s.title) IS NOT NULL
     GROUP BY l.item_type, l.item_id ORDER BY n DESC, title LIMIT 8`,
  ).all();
  if (!results.length) return { reply: 'No likes yet.' };
  return {
    reply: 'Most liked:',
    items: results.map((r) => ({ type: r.type, id: r.id, title: r.title, detail: `♥ ${r.n}` })),
  };
}

async function online(env) {
  const list = await onlineNow(env);
  if (!list.length) return { reply: 'Nobody else is online right now.' };
  return {
    reply: `${list.length} online: ${list
      .map((p) => `${p.name}${p.gvng ? '' : ' (guest)'}${p.playing ? ` — listening to ${p.playing}` : ''}`)
      .join(', ')}.`,
  };
}

const STUDIO_ASK = [
  [/(storage|pcloud|space|spazio|disk|disco)/, 'storage', 'pCloud storage'],
  [/(session|sessione)/, 'session', 'the current session'],
  [/\bwavs?\b/, 'wav', 'new wav files'],
  [/(bounce)/, 'bounces', 'bounces'],
];

async function studio(env, member, command, what) {
  const r = await askStudio(env, member, command);
  if (r.offline) {
    return {
      reply: `The studio Mac is offline${r.lastSeen ? ` (last seen ${ago(r.lastSeen)})` : ' (the bridge has not connected yet)'}, so I can’t check ${what} right now.`,
    };
  }
  return { reply: `Asking the studio Mac about ${what}…`, studioRequest: r.request.id };
}

export async function answer(env, command, member) {
  const said = command.replace(/^octo[,:]?\s*/i, '').replace(/[?!.]+$/, '').trim();
  const q = said.toLowerCase();
  if (!q || /^(help|aiuto|\?|commands)$/.test(q)) return { reply: HELP };
  const played = said.match(/^(?:who (?:played|heard|listened to|opened)|chi ha (?:sentito|ascoltato|aperto)|plays?(?: of)?|stats(?: for)?)\s+(.+)$/i);
  if (played) return whoPlayed(env, played[1].replace(/^["“”']|["“”']$/g, '').trim());
  for (const [re, command, what] of STUDIO_ASK) if (re.test(q)) return studio(env, member, command, what);
  if (/(online|who'?s here|who is here|chi c'?è|chi ce)/.test(q)) return online(env);
  if (/(new|latest|novit|nuov|recent)/.test(q)) return whatsNew(env);
  if (/(not opened|unopened|non apert|pending|waiting)/.test(q)) return unopened(env);
  if (/(most liked|top|liked|piaciut)/.test(q)) return mostLiked(env);
  return { reply: `I didn’t get that. ${HELP}` };
}

export async function octo(request, env, member) {
  const input = await body(request, 4096);
  const command = text(input.command, 300);
  if (!command) throw new HttpError(400, 'Ask Octo something.');
  return json(await answer(env, command, member));
}
