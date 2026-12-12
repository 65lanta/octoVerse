// Device sessions on top of the Cloudflare Access login.
//
// Access proves who you are (email code). This layer decides how long that
// lasts on this browser:
//   - shared / studio computer (the default): ends after 1 hour without
//     activity, after 12 hours at most, and when the browser closes;
//   - "my computer" (trusted): lasts 30 days.
// When a session ends the browser is sent to the Access logout, which ends
// the Access login everywhere, so the next person needs a new email code.
//
// The session is an HMAC-signed cookie (key: SESSION_KEY Worker secret).
// A new session is only handed out right after a fresh Access login (the
// Access token was issued in the last few minutes), never to an old login.
//
// Each session is also a row in `devices` (cookie field d), so a member can
// see where they are signed in and sign a computer out from elsewhere; a
// signed-out device is refused on its very next request.
import { HttpError } from './http.js';

export const COOKIE = 'ov_session';
export const SHARED_IDLE_MS = 60 * 60 * 1000;
export const SHARED_MAX_MS = 12 * 60 * 60 * 1000;
export const TRUSTED_MAX_MS = 30 * 24 * 60 * 60 * 1000;
export const FRESH_LOGIN_MS = 10 * 60 * 1000;
const REFRESH_MS = 5 * 60 * 1000;

const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const keyCache = new Map();
async function hmacKey(secret) {
  if (!keyCache.has(secret)) {
    keyCache.set(secret, crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']));
  }
  return keyCache.get(secret);
}

export async function signSession(payload, secret) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function readSession(value, secret) {
  const [body, sig] = String(value || '').split('.');
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return p && typeof p.e === 'string' && typeof p.i === 'number' && typeof p.s === 'number' ? p : null;
  } catch {
    return null;
  }
}

function cookieValue(request) {
  const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? m[1] : null;
}

export function sessionAlive(p, nowMs) {
  if (p.t) return nowMs - p.i < TRUSTED_MAX_MS;
  return nowMs - p.s < SHARED_IDLE_MS && nowMs - p.i < SHARED_MAX_MS;
}

export function sessionCookie(value, trusted) {
  // Shared computers get a browser-session cookie: closing the browser ends it.
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax${trusted ? `; Max-Age=${TRUSTED_MAX_MS / 1000}` : ''}`;
}

// The device id in this request's cookie (for logout), if the cookie is genuine.
export async function cookieDevice(request, env) {
  if (!env.SESSION_KEY) return null;
  const p = await readSession(cookieValue(request), env.SESSION_KEY);
  return p && p.d ? { id: p.d, member: p.e } : null;
}

export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function sessionInfo(p) {
  return {
    trusted: Boolean(p.t),
    asked: Boolean(p.a),
    idleMinutes: SHARED_IDLE_MS / 60000,
    trustedDays: TRUSTED_MAX_MS / 86400000,
    startedAt: new Date(p.i).toISOString(),
  };
}

// ---------- devices ----------

// "Chrome on Mac" from the User-Agent; never stored in full.
export function deviceLabel(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown';
  return `${browser} on ${os}`;
}

function devicePlace(request) {
  const cf = request.cf || {};
  return [cf.city, cf.country].filter((x) => typeof x === 'string' && x).join(', ').slice(0, 80) || null;
}

async function addDevice(env, request, p) {
  const id = crypto.randomUUID();
  const t = new Date(p.s).toISOString();
  await env.DB.prepare('INSERT INTO devices (id, member, trusted, label, place, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, p.e, p.t ? 1 : 0, deviceLabel(request.headers.get('user-agent') || ''), devicePlace(request), new Date(p.i).toISOString(), t)
    .run();
  return id;
}

// auth: { email, iat } — iat is when Access issued its token (seconds), or
// null in local development (every visit counts as a fresh login there).
// Returns { session, setCookie? } or { relogin: true }.
export async function checkSession(request, env, auth, nowMs = Date.now()) {
  const secret = env.SESSION_KEY;
  if (!secret) {
    // Local development without a key: no device sessions.
    if (!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD)) return { session: { e: auth.email, t: 1, a: 1, i: nowMs, s: nowMs } };
    throw new HttpError(500, 'SESSION_KEY is not set.');
  }
  const db = env.DB;
  const cur = await readSession(cookieValue(request), secret);
  if (cur && cur.e === auth.email && sessionAlive(cur, nowMs)) {
    if (db && cur.d) {
      const dev = await db.prepare('SELECT ended_at FROM devices WHERE id = ? AND member = ?').bind(cur.d, cur.e).first();
      if (!dev || dev.ended_at) return { relogin: true }; // signed out from another device
    }
    if (db && !cur.d) {
      // Sessions from before device tracking get their row now.
      const next = { ...cur, s: nowMs };
      next.d = await addDevice(env, request, next);
      return { session: next, setCookie: sessionCookie(await signSession(next, secret), next.t) };
    }
    if (nowMs - cur.s < REFRESH_MS) return { session: cur };
    const next = { ...cur, s: nowMs };
    if (db) await db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(new Date(nowMs).toISOString(), cur.d).run();
    return { session: next, setCookie: sessionCookie(await signSession(next, secret), next.t) };
  }
  const loginMs = auth.iat == null ? nowMs : auth.iat * 1000;
  const fresh = nowMs - loginMs < FRESH_LOGIN_MS && (!cur || loginMs > cur.i);
  if (!fresh) return { relogin: true };
  const next = { e: auth.email, t: 0, a: 0, i: nowMs, s: nowMs };
  // Only a page load (or /api/me) starts a device session; stray requests
  // without the cookie (probes, parallel fetches) are served but leave no row.
  const url = new URL(request.url);
  const pageLoad = request.method === 'GET'
    && (url.pathname === '/api/me' || (!url.pathname.startsWith('/api/') && (request.headers.get('accept') || '').includes('text/html')));
  if (!pageLoad) return { session: next };
  if (db) next.d = await addDevice(env, request, next);
  return { session: next, setCookie: sessionCookie(await signSession(next, secret), false) };
}

// "This is my computer" / "shared computer".
export async function setTrust(env, session, trusted, nowMs = Date.now()) {
  if (!env.SESSION_KEY) return { session, setCookie: null };
  const next = { ...session, t: trusted ? 1 : 0, a: 1, i: trusted ? nowMs : session.i, s: nowMs };
  if (env.DB && next.d) {
    await env.DB.prepare('UPDATE devices SET trusted = ?, last_seen = ?, created_at = ? WHERE id = ?')
      .bind(next.t, new Date(nowMs).toISOString(), new Date(next.i).toISOString(), next.d)
      .run();
  }
  return { session: next, setCookie: sessionCookie(await signSession(next, env.SESSION_KEY), next.t) };
}
