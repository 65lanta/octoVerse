import { authConfigured, currentBridge, currentMemberAuth } from './auth.js';
import { checkSession, clearCookie, cookieDevice, sessionInfo, setTrust } from './session.js';
import { endDevice, endOnLogout, endOtherDevices, listDevices } from './devices.js';
import { SourceError } from './sources.js';
import { HttpError, body, isAdmin, json, now, setLike } from './http.js';
import {
  addBeatVersion, archiveBeat, archiveBeatVersion, beatDetail, beatStream, beatVersionStream, checkLink, createBeat, getBeat, getBeatVersion,
  listBeats, setBeatTags, updateBeat, updateBeatVersion,
} from './beats.js';
import {
  addVersion, archiveSong, archiveVersion, createSong, getSong, getVersion, listSongs,
  setSongTags, songDetail, updateSong, updateVersion, versionStream, SONG_STATUSES, VERSION_KINDS,
} from './music.js';
import {
  addRelationship, archivePerson, createBackup, createPerson, deleteRelationship, downloadBackup, exportPeople, importPeople, listBackups,
  listPeople, personDetail, restoreBackup, updatePerson,
} from './people.js';
import { activity, createSend, memberEvent, publicEvent, publicInfo, publicStream, revokeSend, sendByToken } from './sends.js';
import { createTag, deleteTag, listTags, renameTag, tagItems } from './tags.js';
import {
  addComment, appleMusicSearch, archiveProject, createProject, deleteComment, listProjects, setCategories, setOrder, updateProject,
} from './library.js';
import { connectLive, deleteMessage, isGvng, listMessages, postMessage, setBusy, setName, voiceAudio, voicePlayed } from './gvng.js';
import { octo } from './octo.js';
import {
  addBeat as bridgeBeat, addDelivery, answerRequest, confirmSend, getStudioRequest, heartbeat, postStudioRequest, sendReview, studioOverview, updateOutbox,
  upsertSession,
} from './studio.js';

import { copyDropboxFolder, expandLinks, importStatus, uploadToPcloud } from './import.js';
import { disconnectPcloud, finishConnect, pcloudStatus, savePcloudApp, startConnect, testPcloudLink } from './pcloud.js';

export { GvngRoom } from './gvng-room.js';

const PUBLIC_ASSET_PREFIX = '/p/';
const ID = '([0-9a-f-]{32,36})';

async function apiMe(env, member, session) {
  const t = now();
  await env.DB.prepare(
    'INSERT INTO members (email, first_seen, last_seen) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET last_seen = excluded.last_seen',
  )
    .bind(member, t, t)
    .run();
  const row = await env.DB.prepare('SELECT email, name, busy_until FROM members WHERE email = ?').bind(member).first();
  return json({
    email: row.email,
    name: row.name || row.email.split('@')[0],
    role: isAdmin(env, member) ? 'admin' : 'member',
    gvng: isGvng(env, member),
    session: sessionInfo(session),
    busy: Boolean(row.busy_until && row.busy_until > t),
    songStatuses: SONG_STATUSES,
    versionKinds: VERSION_KINDS,
  });
}

const notAllowed = () => {
  throw new HttpError(405, 'Method not allowed.');
};

// ---------- routing ----------

function securityHeaders(res) {
  const h = new Headers(res.headers);
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'no-referrer');
  h.set('x-frame-options', 'DENY');
  if ((h.get('content-type') || '').includes('text/html')) {
    h.set(
      'content-security-policy',
      "default-src 'self'; media-src 'self' blob:; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

function asset(env, request, path) {
  const url = new URL(request.url);
  url.pathname = path;
  return env.ASSETS.fetch(new Request(url.toString(), request));
}

async function route(request, env, ctx = {}) {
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
    notAllowed();
  }

  // The studio bridge (Access service token only, never a member login).
  if (path.startsWith('/api/bridge/')) {
    const bridge = await currentBridge(request, env);
    if (!bridge) throw new HttpError(401, 'Studio bridge not authorized.');
    if (path === '/api/bridge/heartbeat' && method === 'POST') return heartbeat(request, env, bridge);
    if (path === '/api/bridge/deliveries' && method === 'POST') return addDelivery(request, env, bridge);
    if (path === '/api/bridge/beats' && method === 'POST') return bridgeBeat(request, env);
    m = path.match(/^\/api\/bridge\/sessions\/([^/]+)$/);
    if (m && method === 'PUT') return upsertSession(request, env, bridge, decodeURIComponent(m[1]));
    m = path.match(new RegExp(`^/api/bridge/requests/${ID}/answer$`));
    if (m && method === 'POST') return answerRequest(request, env, bridge, m[1]);
    throw new HttpError(404, 'Unknown bridge route.');
  }

  // Log out: end this device session and the Access login (everywhere).
  if (path === '/api/logout' && method === 'GET') {
    await endOnLogout(env, await cookieDevice(request, env));
    return logout(env);
  }

  // Everything else is for invited GVNG members only.
  const auth = await currentMemberAuth(request, env);
  if (!auth) {
    if (path.startsWith('/api/')) throw new HttpError(401, 'Sign in required.');
    return new Response('Sign in required. Ask 65 for an invite.', {
      status: 401,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const member = auth.email;
  // Device session: shared computers time out, trusted ones last 30 days.
  const sess = await checkSession(request, env, auth);
  if (sess.relogin) {
    if (path.startsWith('/api/')) throw new HttpError(401, 'Session ended. Sign in again.');
    return logout(env);
  }
  ctx.cookie = sess.setCookie || null;

  if (path === '/api/me' && method === 'GET') return apiMe(env, member, sess.session);
  if (path === '/api/me' && method === 'PATCH') return setName(request, env, member);
  // Devices: where I'm signed in; sign one out remotely.
  if (path === '/api/devices' && method === 'GET') return listDevices(request, env, member, sess.session.d);
  if (path === '/api/devices/others' && method === 'DELETE') return endOtherDevices(env, member, sess.session.d);
  m = path.match(new RegExp(`^/api/devices/${ID}$`));
  if (m && method === 'DELETE') {
    if (m[1] === sess.session.d) throw new HttpError(400, 'Use LOG OUT for this device.');
    return endDevice(env, member, m[1]);
  }
  if (path === '/api/session' && method === 'POST') {
    const input = await body(request, 1024);
    const next = await setTrust(env, sess.session, input.trusted === true);
    ctx.cookie = next.setCookie;
    return json({ session: sessionInfo(next.session) });
  }

  // GVNG
  if (path === '/api/gvng/live' && method === 'GET') return connectLive(request, env, member, sess.session.d || null);
  if (path === '/api/gvng/messages' && method === 'GET') return listMessages(request, env, member);
  if (path === '/api/gvng/messages' && method === 'POST') return postMessage(request, env, member);
  m = path.match(new RegExp(`^/api/gvng/messages/${ID}$`));
  if (m && method === 'DELETE') return deleteMessage(env, member, m[1]);
  m = path.match(new RegExp(`^/api/gvng/voice/${ID}/(audio|played)$`));
  if (m && m[2] === 'audio' && method === 'GET') return voiceAudio(env, member, m[1]);
  if (m && m[2] === 'played' && method === 'POST') return voicePlayed(env, member, m[1]);
  if (path === '/api/gvng/busy' && method === 'POST') return setBusy(request, env, member);
  if (path === '/api/octo' && method === 'POST') return octo(request, env, member);

  // STUDIO (read side of the bridge)
  if (path === '/api/studio' && method === 'GET') return studioOverview(env, member);
  if (path === '/api/studio/requests' && method === 'POST') return postStudioRequest(request, env, member);
  m = path.match(new RegExp(`^/api/studio/requests/${ID}$`));
  if (m && method === 'GET') return getStudioRequest(env, member, m[1]);
  // pCloud (admins): app credentials, OAuth connect, test a link.
  if (path === '/api/pcloud' && method === 'GET') return pcloudStatus(env, member, origin);
  if (path === '/api/pcloud' && method === 'DELETE') return disconnectPcloud(env, member, { forgetApp: url.searchParams.get('app') === '1' });
  if (path === '/api/pcloud/app' && method === 'PUT') return savePcloudApp(request, env, member);
  if (path === '/api/pcloud/connect' && method === 'GET') return startConnect(env, member, origin);
  if (path === '/api/pcloud/callback' && method === 'GET') return finishConnect(request, env, member);
  if (path === '/api/pcloud/test' && method === 'POST') return testPcloudLink(request, env, member);
  m = path.match(new RegExp(`^/api/studio/sessions/${ID}/send$`));
  if (m && method === 'GET') return sendReview(env, member, m[1]);
  if (m && method === 'POST') return confirmSend(request, env, member, m[1], origin);
  m = path.match(new RegExp(`^/api/outbox/${ID}$`));
  if (m && method === 'PATCH') return updateOutbox(request, env, member, m[1]);
  if (path === '/api/links/check' && method === 'POST') return checkLink(request);
  if (path === '/api/activity' && method === 'GET') return activity(env);

  // BEATS
  if (path === '/api/beats/import/status' && method === 'GET') return importStatus(env);
  if (path === '/api/beats/import/expand' && method === 'POST') return expandLinks(request, env);
  if (path === '/api/beats/import/dropbox-folder' && method === 'POST') return copyDropboxFolder(request, env, member);
  if (path === '/api/beats/import/upload' && method === 'PUT') return uploadToPcloud(request, env, member);
  if (path === '/api/beats' && method === 'GET') return listBeats(env, member);
  if (path === '/api/beats' && method === 'POST') return createBeat(request, env, member);
  m = path.match(new RegExp(`^/api/beats/${ID}(/stream|/sends|/events|/tags|/like|/categories|/comments|/versions)?$`));
  if (m) {
    const [, id, sub] = m;
    if (sub === '/versions' && method === 'POST') return addBeatVersion(request, env, member, id);
    if (!sub && method === 'GET') return beatDetail(env, member, id, origin);
    if (!sub && method === 'PATCH') return updateBeat(request, env, member, id);
    if (!sub && method === 'DELETE') return archiveBeat(env, id);
    if (sub === '/tags' && method === 'PUT') return setBeatTags(request, env, member, id);
    if (sub === '/categories' && (method === 'PUT' || method === 'DELETE')) return setCategories(request, env, 'beat', id, method === 'DELETE');
    if (sub === '/comments' && method === 'POST') return addComment(request, env, member, 'beat', id);
    if (sub === '/stream' && method === 'GET') return beatStream(request, env, id);
    if (sub === '/like' && (method === 'POST' || method === 'DELETE')) {
      await getBeat(env, id);
      await setLike(env, member, 'beat', id, method === 'POST');
      return json({ ok: true });
    }
    await getBeat(env, id);
    if (sub === '/sends' && method === 'POST') return createSend(request, env, member, { beatId: id }, origin);
    if (sub === '/events' && method === 'POST') return memberEvent(request, env, member, { beatId: id });
    notAllowed();
  }
  m = path.match(new RegExp(`^/api/beat-versions/${ID}(/stream|/sends|/events)?$`));
  if (m) {
    const [, id, sub] = m;
    if (!sub && method === 'PATCH') return updateBeatVersion(request, env, id);
    if (!sub && method === 'DELETE') return archiveBeatVersion(env, id);
    if (sub === '/stream' && method === 'GET') return beatVersionStream(request, env, id);
    const v = await getBeatVersion(env, id);
    const target = { beatId: v.beat_id, beatVersionId: id };
    if (sub === '/sends' && method === 'POST') return createSend(request, env, member, target, origin);
    if (sub === '/events' && method === 'POST') return memberEvent(request, env, member, target);
    notAllowed();
  }

  // MUSIC
  if (path === '/api/songs' && method === 'GET') return listSongs(env, member);
  if (path === '/api/songs' && method === 'POST') return createSong(request, env, member);
  m = path.match(new RegExp(`^/api/songs/${ID}(/tags|/like|/comments|/versions|/categories)?$`));
  if (m) {
    const [, id, sub] = m;
    if (!sub && method === 'GET') return songDetail(env, member, id, origin);
    if (!sub && method === 'PATCH') return updateSong(request, env, member, id);
    if (!sub && method === 'DELETE') return archiveSong(env, id);
    if (sub === '/tags' && method === 'PUT') return setSongTags(request, env, member, id);
    if (sub === '/like' && (method === 'POST' || method === 'DELETE')) {
      await getSong(env, id);
      await setLike(env, member, 'song', id, method === 'POST');
      return json({ ok: true });
    }
    if (sub === '/comments' && method === 'POST') return addComment(request, env, member, 'song', id);
    if (sub === '/categories' && (method === 'PUT' || method === 'DELETE')) return setCategories(request, env, 'song', id, method === 'DELETE');
    if (sub === '/versions' && method === 'POST') return addVersion(request, env, member, id);
    notAllowed();
  }
  m = path.match(new RegExp(`^/api/versions/${ID}(/stream|/sends|/events)?$`));
  if (m) {
    const [, id, sub] = m;
    if (!sub && method === 'PATCH') return updateVersion(request, env, id);
    if (!sub && method === 'DELETE') return archiveVersion(env, id);
    if (sub === '/stream' && method === 'GET') return versionStream(request, env, id);
    await getVersion(env, id);
    if (sub === '/sends' && method === 'POST') return createSend(request, env, member, { versionId: id }, origin);
    if (sub === '/events' && method === 'POST') return memberEvent(request, env, member, { versionId: id });
    notAllowed();
  }
  m = path.match(new RegExp(`^/api/comments/${ID}$`));
  if (m && method === 'DELETE') return deleteComment(env, member, m[1]);

  // LIBRARY
  if (path === '/api/order' && method === 'PUT') return setOrder(request, env);
  if (path === '/api/projects' && method === 'GET') return listProjects(env);
  if (path === '/api/projects' && method === 'POST') return createProject(request, env, member);
  m = path.match(new RegExp(`^/api/projects/${ID}$`));
  if (m) {
    if (method === 'PATCH') return updateProject(request, env, m[1]);
    if (method === 'DELETE') return archiveProject(env, member, m[1]);
    notAllowed();
  }
  if (path === '/api/apple-music/search' && method === 'GET') return appleMusicSearch(request);

  // PEOPLE
  if (path === '/api/people' && method === 'GET') return listPeople(env, member);
  if (path === '/api/people' && method === 'POST') return createPerson(request, env, member);
  if (path === '/api/people/import' && method === 'POST') return importPeople(request, env, member);
  if (path === '/api/people/export' && method === 'GET') return exportPeople(env, member);
  if (path === '/api/people/backups' && method === 'GET') return listBackups(env, member);
  if (path === '/api/people/backups' && method === 'POST') return createBackup(env, member);
  m = path.match(new RegExp(`^/api/people/backups/${ID}(/restore)?$`));
  if (m) {
    if (!m[2] && method === 'GET') return downloadBackup(env, member, m[1]);
    if (m[2] && method === 'POST') return restoreBackup(env, member, m[1]);
    notAllowed();
  }
  m = path.match(new RegExp(`^/api/people/${ID}/relationships$`));
  if (m && method === 'POST') return addRelationship(request, env, member, m[1]);
  m = path.match(new RegExp(`^/api/relationships/${ID}$`));
  if (m && method === 'DELETE') return deleteRelationship(env, member, m[1]);
  m = path.match(new RegExp(`^/api/people/${ID}$`));
  if (m) {
    if (method === 'GET') return personDetail(env, member, m[1], origin);
    if (method === 'PATCH') return updatePerson(request, env, member, m[1]);
    if (method === 'DELETE') return archivePerson(env, member, m[1]);
    notAllowed();
  }

  // TAGS
  if (path === '/api/tags' && method === 'GET') return listTags(env);
  if (path === '/api/tags' && method === 'POST') return createTag(request, env, member);
  m = path.match(new RegExp(`^/api/tags/${ID}(/beats|/items)?$`));
  if (m) {
    const [, id, sub] = m;
    if (!sub && method === 'PATCH') return renameTag(request, env, member, id);
    if (!sub && method === 'DELETE') return deleteTag(env, member, id);
    if (sub && method === 'POST') return tagItems(request, env, member, id);
    notAllowed();
  }

  m = path.match(new RegExp(`^/api/sends/${ID}$`));
  if (m && method === 'DELETE') return revokeSend(env, m[1]);
  if (path.startsWith('/api/')) throw new HttpError(404, 'Not found.');

  if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
  return env.ASSETS.fetch(request);
}

function logout(env) {
  const headers = new Headers({ 'set-cookie': clearCookie(), 'cache-control': 'no-store' });
  if (authConfigured(env)) {
    // The Access logout ends the login on every app, so a new email code is needed.
    headers.set('location', '/cdn-cgi/access/logout');
    return new Response(null, { status: 302, headers });
  }
  headers.set('content-type', 'text/plain; charset=utf-8');
  return new Response('Signed out (local development).', { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const ctx = {};
    try {
      const res = await route(request, env, ctx);
      // A WebSocket upgrade (101) can't be re-wrapped.
      if (res.status === 101) return res;
      const out = securityHeaders(res);
      if (ctx.cookie) out.headers.append('set-cookie', ctx.cookie);
      return out;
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
