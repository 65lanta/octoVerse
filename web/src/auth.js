// Member authentication via Cloudflare Access.
//
// Access sits in front of the whole hostname and only lets invited GVNG emails
// through. The Worker still verifies the Access JWT itself on every member
// route, so a misconfigured Access policy fails closed instead of open.

let certCache = { at: 0, team: null, keys: [] };
const CERT_TTL_MS = 10 * 60 * 1000;

function b64urlToBytes(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

async function accessKeys(team, fetchImpl) {
  const now = Date.now();
  if (certCache.team === team && now - certCache.at < CERT_TTL_MS && certCache.keys.length) return certCache.keys;
  const res = await fetchImpl(`${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs ${res.status}`);
  const { keys } = await res.json();
  certCache = { at: now, team, keys: Array.isArray(keys) ? keys : [] };
  return certCache.keys;
}

function readToken(request) {
  const header = request.headers.get('cf-access-jwt-assertion');
  if (header) return header;
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

// Verified Access JWT payload, or null. Members carry an email; the studio
// Mac's service token carries common_name (its client id) and no email.
export async function accessPayload(token, { team, aud }, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = decodePart(parts[0]);
    payload = decodePart(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const jwk = (await accessKeys(team, fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) return null;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;
  if (payload.iss !== team) return null;
  if (typeof payload.exp !== 'number' || payload.exp < nowSec) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) return null;
  return payload;
}

export async function verifyAccessJwt(token, cfg, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  const payload = await accessPayload(token, cfg, fetchImpl, nowSec);
  if (!payload || !payload.email) return null;
  return String(payload.email).toLowerCase();
}

const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

// The studio bridge: an Access service token whose client id is listed in
// BRIDGE_CLIENT_IDS. Member logins are never accepted here, and the service
// token is never accepted on member routes (it has no email).
// Returns the bridge id (the client id), or null.
export async function currentBridge(request, env, fetchImpl = fetch) {
  const allowed = list(env.BRIDGE_CLIENT_IDS);
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/\/+$/, '');
  const aud = env.ACCESS_AUD || '';
  if (team && aud) {
    const token = request.headers.get('cf-access-jwt-assertion');
    if (!token || !allowed.length) return null;
    try {
      const payload = await accessPayload(token, { team, aud }, fetchImpl);
      if (!payload || payload.email || !payload.common_name) return null;
      return allowed.includes(payload.common_name) ? payload.common_name : null;
    } catch {
      return null;
    }
  }
  // Local development only: localhost with DEV_BRIDGE_KEY sent as x-bridge-dev.
  const host = new URL(request.url).hostname;
  const key = request.headers.get('x-bridge-dev');
  if (env.DEV_BRIDGE_KEY && key && key === env.DEV_BRIDGE_KEY && (host === 'localhost' || host === '127.0.0.1')) return 'dev-bridge';
  return null;
}

// Returns { email, iat } for a signed-in member, or null. iat is when Access
// issued its token (null in local development).
export async function currentMemberAuth(request, env) {
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/\/+$/, '');
  const aud = env.ACCESS_AUD || '';
  if (team && aud) {
    const token = readToken(request);
    if (!token) return null;
    try {
      const payload = await accessPayload(token, { team, aud });
      if (!payload || !payload.email) return null;
      return { email: String(payload.email).toLowerCase(), iat: typeof payload.iat === 'number' ? payload.iat : typeof payload.nbf === 'number' ? payload.nbf : 0 };
    } catch {
      return null;
    }
  }
  // Local development only: wrangler dev on localhost with DEV_USER_EMAIL set.
  const host = new URL(request.url).hostname;
  if (env.DEV_USER_EMAIL && (host === 'localhost' || host === '127.0.0.1')) {
    const at = env.DEV_LOGIN_AT ? Date.parse(env.DEV_LOGIN_AT) / 1000 : null;
    return { email: String(env.DEV_USER_EMAIL).toLowerCase(), iat: at };
  }
  return null;
}

// Returns the member's email, or null when the request is not authenticated.
export async function currentMember(request, env) {
  const auth = await currentMemberAuth(request, env);
  return auth ? auth.email : null;
}

export function authConfigured(env) {
  return Boolean(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
}
