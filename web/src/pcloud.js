// pCloud, connected once by an admin with OAuth 2.0 (code flow).
//
//   1. An admin saves the pCloud app's client id + secret (STUDIO → pCloud).
//   2. CONNECT PCLOUD sends them to pCloud's own login page; pCloud comes
//      back to /api/pcloud/callback with a code; the server swaps it for an
//      access token (client secret used server to server only).
//   3. From then on the server makes share links itself (getfilepublink),
//      e.g. when the studio Mac only reports the path of a delivered file.
//
// Secret and token are encrypted at rest and never sent to a browser.
// Audio is never copied: only share links are made.
import { HttpError, body, json, now, randomToken, requireAdmin, text } from './http.js';
import { readSession, signSession } from './session.js';

export const PCLOUD_HOSTS = ['api.pcloud.com', 'eapi.pcloud.com'];
const AUTHORIZE = 'https://my.pcloud.com/oauth2/authorize';
const STATE_COOKIE = 'ov_pcloud_state';
const STATE_TTL_MS = 10 * 60 * 1000;
const CLIENT_ID_RE = /^[A-Za-z0-9]{4,64}$/;
const SECRET_RE = /^[A-Za-z0-9]{8,128}$/;

const enc = new TextEncoder();

async function aesKey(env) {
  if (!env.SESSION_KEY) throw new HttpError(500, 'SESSION_KEY is not set.');
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`octoverse-pcloud:${env.SESSION_KEY}`));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function seal(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toB64(out);
}

export async function unseal(env, sealed) {
  if (!sealed) return null;
  try {
    const all = fromB64(sealed);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await aesKey(env), all.slice(12));
    return new TextDecoder().decode(pt);
  } catch {
    return null; // SESSION_KEY changed: connect again
  }
}

const row = (env) => env.DB.prepare('SELECT * FROM pcloud_connection WHERE id = 1').first();
const redirectUri = (origin) => `${origin}/api/pcloud/callback`;

export async function pcloudStatus(env, member, origin) {
  requireAdmin(env, member);
  const r = await row(env);
  return json({
    redirectUri: redirectUri(origin),
    clientId: r?.client_id ?? null,
    appSaved: Boolean(r?.client_id && r?.client_secret),
    appSavedAt: r?.app_saved_at ?? null,
    connected: Boolean(r?.token),
    hostname: r?.hostname ?? null,
    connectedBy: r?.connected_by ?? null,
    connectedAt: r?.connected_at ?? null,
  });
}

export async function savePcloudApp(request, env, member) {
  requireAdmin(env, member);
  const input = await body(request, 2048);
  const clientId = text(input.clientId, 64);
  const secret = typeof input.clientSecret === 'string' ? input.clientSecret.trim() : '';
  if (!clientId || !CLIENT_ID_RE.test(clientId)) throw new HttpError(400, 'Client ID: letters and digits, as shown in pCloud.');
  if (!SECRET_RE.test(secret)) throw new HttpError(400, 'Client secret: letters and digits, as shown in pCloud.');
  const t = now();
  // A new app means the old connection no longer applies.
  await env.DB.prepare(
    `INSERT INTO pcloud_connection (id, client_id, client_secret, app_saved_by, app_saved_at) VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET client_id = excluded.client_id, client_secret = excluded.client_secret,
       app_saved_by = excluded.app_saved_by, app_saved_at = excluded.app_saved_at,
       token = NULL, hostname = NULL, uid = NULL, connected_by = NULL, connected_at = NULL`,
  ).bind(clientId, await seal(env, secret), member, t).run();
  return json({ ok: true, appSaved: true, connected: false });
}

export async function disconnectPcloud(env, member, { forgetApp = false } = {}) {
  requireAdmin(env, member);
  await env.DB.prepare(
    forgetApp
      ? 'DELETE FROM pcloud_connection WHERE id = 1'
      : 'UPDATE pcloud_connection SET token = NULL, hostname = NULL, uid = NULL, connected_by = NULL, connected_at = NULL WHERE id = 1',
  ).run();
  return json({ ok: true });
}

// Step 2a: off to pCloud's login page, with a one-time state in a cookie.
export async function startConnect(env, member, origin) {
  requireAdmin(env, member);
  const r = await row(env);
  if (!r?.client_id || !r?.client_secret) throw new HttpError(400, 'Save the pCloud app (client id + secret) first.');
  const nonce = randomToken(16);
  const t = Date.now();
  const state = await signSession({ e: member, n: nonce, i: t, s: t }, env.SESSION_KEY);
  const url = new URL(AUTHORIZE);
  url.searchParams.set('client_id', r.client_id);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri(origin));
  url.searchParams.set('state', nonce);
  return new Response(null, {
    status: 302,
    headers: {
      location: url.toString(),
      'set-cookie': `${STATE_COOKIE}=${state}; Path=/api/pcloud; HttpOnly; Secure; SameSite=Lax; Max-Age=${STATE_TTL_MS / 1000}`,
      'cache-control': 'no-store',
    },
  });
}

const back = (status) =>
  new Response(null, {
    status: 302,
    headers: {
      location: `/?pcloud=${status}#studio`,
      'set-cookie': `${STATE_COOKIE}=; Path=/api/pcloud; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      'cache-control': 'no-store',
    },
  });

// Step 2b: pCloud sends the browser back here with ?code&state&hostname.
export async function finishConnect(request, env, member, fetchImpl = fetch) {
  requireAdmin(env, member);
  const url = new URL(request.url);
  const cookie = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([^;]+)`));
  const saved = cookie ? await readSession(cookie[1], env.SESSION_KEY) : null;
  const state = url.searchParams.get('state');
  if (!saved || saved.e !== member || !state || saved.n !== state || Date.now() - saved.i > STATE_TTL_MS) return back('expired');
  if (url.searchParams.get('error')) return back('refused');
  const code = url.searchParams.get('code');
  const hostname = url.searchParams.get('hostname') || 'api.pcloud.com';
  if (!code || !/^[A-Za-z0-9_-]{4,200}$/.test(code) || !PCLOUD_HOSTS.includes(hostname)) return back('failed');

  const r = await row(env);
  const secret = await unseal(env, r?.client_secret);
  if (!r?.client_id || !secret) return back('failed');
  let data;
  try {
    const res = await fetchImpl(`https://${hostname}/oauth2_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: r.client_id, client_secret: secret, code }).toString(),
    });
    data = await res.json();
  } catch (err) {
    console.error('pcloud token', err);
    return back('failed');
  }
  if (!data || data.result !== 0 || typeof data.access_token !== 'string') {
    console.error('pcloud token refused', data && data.result, data && data.error);
    return back('failed');
  }
  await env.DB.prepare('UPDATE pcloud_connection SET token = ?, hostname = ?, uid = ?, connected_by = ?, connected_at = ? WHERE id = 1')
    .bind(await seal(env, data.access_token), hostname, data.uid != null ? String(data.uid) : null, member, now())
    .run();
  return back('connected');
}

// pCloud paths as the studio Mac reports them: "/MASTERS/Night Drive.wav".
export function cleanPath(p) {
  const s = typeof p === 'string' ? p.trim().replace(/\\/g, '/') : '';
  if (!s.startsWith('/') || s.length > 1000 || s.split('/').some((part) => part === '..' || part === '.')) {
    throw new HttpError(400, 'pcloudPath: an absolute pCloud path like /MASTERS/Song.wav');
  }
  return s.replace(/\/+/g, '/');
}

// Make (or reuse: pCloud returns the same one) a share link for a file.
export async function pcloudLink(env, path, fetchImpl = fetch) {
  const p = cleanPath(path);
  const r = await row(env);
  const token = await unseal(env, r?.token);
  if (!token || !PCLOUD_HOSTS.includes(r.hostname)) throw new HttpError(409, 'pCloud is not connected. An admin connects it on the STUDIO page.');
  let data;
  try {
    const res = await fetchImpl(`https://${r.hostname}/getfilepublink?path=${encodeURIComponent(p)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    data = await res.json();
  } catch (err) {
    console.error('pcloud publink', err);
    throw new HttpError(502, 'pCloud did not answer.');
  }
  if (!data || data.result !== 0) {
    const why = data && data.error ? `: ${String(data.error).slice(0, 200)}` : '';
    // 2009/2002: no such file / folder — the Mac's problem, not a retry.
    throw new HttpError(data && [2002, 2009].includes(data.result) ? 404 : 502, `pCloud could not share ${p}${why}`);
  }
  if (typeof data.link === 'string' && /^https:\/\/[a-z]\.pcloud\.link\/publink\/show\?code=/.test(data.link)) return data.link;
  if (typeof data.code === 'string') return `https://${r.hostname === 'eapi.pcloud.com' ? 'e' : 'u'}.pcloud.link/publink/show?code=${encodeURIComponent(data.code)}`;
  throw new HttpError(502, 'pCloud returned no link.');
}

// Admin check from the STUDIO page: make a link for a path.
export async function testPcloudLink(request, env, member) {
  requireAdmin(env, member);
  const input = await body(request, 2048);
  return json({ link: await pcloudLink(env, input.path) });
}

// ---------- calls made with the connection (beat import) ----------

export async function pcloudConnection(env) {
  const r = await row(env);
  const token = await unseal(env, r?.token);
  if (!token || !PCLOUD_HOSTS.includes(r?.hostname)) {
    throw new HttpError(409, 'pCloud is not connected yet. An admin connects it once on STUDIO → PCLOUD.');
  }
  return { token, host: r.hostname };
}

// One pCloud API method; throws a readable error unless result is 0.
export async function pcloudCall(conn, method, params = {}, init = {}, fetchImpl = fetch, host = conn.host) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) qs.set(k, String(v));
  let data;
  try {
    const res = await fetchImpl(`https://${host}/${method}?${qs}`, {
      ...init,
      headers: { ...(init.headers || {}), authorization: `Bearer ${conn.token}` },
    });
    data = await res.json();
  } catch (err) {
    console.error('pcloud', method, err);
    throw new HttpError(502, 'pCloud did not answer. Try again.');
  }
  if (!data || data.result !== 0) {
    const why = data && data.error ? String(data.error).slice(0, 200) : 'unknown error';
    const status = data && [2008].includes(data.result) ? 507 : data && [2002, 2005, 2009].includes(data.result) ? 404 : 502;
    throw new HttpError(status, data && data.result === 2008 ? 'pCloud is full.' : `pCloud ${method}: ${why}`);
  }
  return data;
}

// Make each folder of an absolute path if missing; returns the last folder id.
export async function ensureFolder(conn, path, fetchImpl = fetch) {
  let folderid = 0;
  for (const name of cleanPath(path).split('/').filter(Boolean)) {
    const d = await pcloudCall(conn, 'createfolderifnotexists', { folderid, name }, {}, fetchImpl);
    folderid = d.metadata.folderid;
  }
  return folderid;
}

export const linkFromCode = (conn, code) => `https://${conn.host === 'eapi.pcloud.com' ? 'e' : 'u'}.pcloud.link/publink/show?code=${encodeURIComponent(code)}`;

export async function fileLink(conn, fileid, fetchImpl = fetch) {
  const d = await pcloudCall(conn, 'getfilepublink', { fileid }, {}, fetchImpl);
  if (typeof d.link === 'string' && /^https:\/\/[a-z]\.pcloud\.link\/publink\/show\?code=/.test(d.link)) return d.link;
  if (typeof d.code === 'string') return linkFromCode(conn, d.code);
  throw new HttpError(502, 'pCloud returned no link.');
}
