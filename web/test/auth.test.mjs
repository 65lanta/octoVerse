import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccessJwt, currentMember } from '../src/auth.js';

const team = 'https://octogvng.cloudflareaccess.com';
const aud = 'aud-tag-123';

const b64url = (buf) => Buffer.from(buf).toString('base64url');

async function setup() {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
  const fetchImpl = async (url) => {
    assert.equal(url, `${team}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  };
  async function sign(payload, header = { alg: 'RS256', kid: 'k1' }) {
    const h = b64url(JSON.stringify(header));
    const p = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(sig)}`;
  }
  return { fetchImpl, sign };
}

test('valid Access JWT returns the email', async () => {
  const { fetchImpl, sign } = await setup();
  const now = 1_800_000_000;
  const token = await sign({ aud: [aud], iss: team, exp: now + 60, email: 'Obi@OctoGVNG.com' });
  assert.equal(await verifyAccessJwt(token, { team, aud }, fetchImpl, now), 'obi@octogvng.com');
});

test('wrong audience, issuer, expiry or signature is rejected', async () => {
  const { fetchImpl, sign } = await setup();
  const now = 1_800_000_000;
  const base = { aud: [aud], iss: team, exp: now + 60, email: 'a@b.c' };
  assert.equal(await verifyAccessJwt(await sign({ ...base, aud: ['other'] }), { team, aud }, fetchImpl, now), null);
  assert.equal(await verifyAccessJwt(await sign({ ...base, iss: 'https://evil' }), { team, aud }, fetchImpl, now), null);
  assert.equal(await verifyAccessJwt(await sign({ ...base, exp: now - 1 }), { team, aud }, fetchImpl, now), null);
  assert.equal(await verifyAccessJwt(await sign(base, { alg: 'none', kid: 'k1' }), { team, aud }, fetchImpl, now), null);
  const good = await sign(base);
  const [hh, , ss] = good.split('.');
  const forged = `${hh}.${b64url(JSON.stringify({ ...base, email: 'evil@x.y' }))}.${ss}`;
  assert.equal(await verifyAccessJwt(forged, { team, aud }, fetchImpl, now), null);
});

test('dev login only works on localhost without Access configured', async () => {
  const env = { DEV_USER_EMAIL: 'dev@octogvng.test' };
  assert.equal(await currentMember(new Request('http://localhost:8787/'), env), 'dev@octogvng.test');
  assert.equal(await currentMember(new Request('https://verse.octogvng.com/'), env), null);
  assert.equal(await currentMember(new Request('http://localhost:8787/'), { ...env, ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud }), null);
  assert.equal(await currentMember(new Request('http://localhost:8787/'), {}), null);
});
