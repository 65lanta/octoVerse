import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSource, resolveStream, streamAudio, probeSource, SourceError } from '../src/sources.js';

test('dropbox file link is normalized to a direct download', () => {
  const s = normalizeSource('https://www.dropbox.com/scl/fi/abc123/Night%20Drive.wav?rlkey=xyz&e=1&dl=0');
  assert.equal(s.kind, 'dropbox');
  assert.equal(new URL(s.url).searchParams.get('dl'), '1');
  assert.equal(new URL(s.url).searchParams.get('rlkey'), 'xyz');
  assert.equal(s.filename, 'Night Drive.wav');
});

test('dropbox folder links and other hosts are rejected', () => {
  assert.throws(() => normalizeSource('https://www.dropbox.com/scl/fo/abc/def?rlkey=1'), /folder/);
  assert.throws(() => normalizeSource('https://evil.example.com/beat.wav'), /Only Dropbox and pCloud/);
  assert.throws(() => normalizeSource('http://www.dropbox.com/scl/fi/a/b.wav'), /https/);
  assert.throws(() => normalizeSource('https://www.dropbox.com@evil.com/scl/fi/a/b.wav'), SourceError);
  assert.throws(() => normalizeSource('not a url'), SourceError);
});

test('pcloud links keep only the code and the right region', () => {
  const us = normalizeSource('https://u.pcloud.link/publink/show?code=XZabcDEF123&utm=x');
  assert.deepEqual(us, { kind: 'pcloud', url: 'https://u.pcloud.link/publink/show?code=XZabcDEF123', filename: null });
  const eu = normalizeSource('https://e.pcloud.link/publink/show?code=XZabcDEF123');
  assert.equal(eu.url, 'https://e.pcloud.link/publink/show?code=XZabcDEF123');
  assert.throws(() => normalizeSource('https://u.pcloud.link/publink/show'), /code/);
  assert.throws(() => normalizeSource('https://u.pcloud.link/publink/show?code=../../x'), /code/);
});

test('pcloud resolves through the regional API and only to pcloud hosts', async () => {
  const calls = [];
  const fetchOk = async (url) => {
    calls.push(url);
    return Response.json({ result: 0, hosts: ['c123.pcloud.com'], path: '/dl/abc/Hellcat.wav' });
  };
  const r = await resolveStream({ kind: 'pcloud', url: 'https://e.pcloud.link/publink/show?code=XZabcDEF123' }, fetchOk);
  assert.equal(calls[0], 'https://eapi.pcloud.com/getpublinkdownload?code=XZabcDEF123');
  assert.equal(r.url, 'https://c123.pcloud.com/dl/abc/Hellcat.wav');
  assert.equal(r.filename, 'Hellcat.wav');

  const fetchEvil = async () => Response.json({ result: 0, hosts: ['evil.com'], path: '/x' });
  await assert.rejects(resolveStream({ kind: 'pcloud', url: 'https://u.pcloud.link/publink/show?code=XZabcDEF123' }, fetchEvil), /unexpected host/);

  const fetchErr = async () => Response.json({ result: 7001, error: 'Invalid link code.' });
  await assert.rejects(resolveStream({ kind: 'pcloud', url: 'https://u.pcloud.link/publink/show?code=XZabcDEF123' }, fetchErr), /Invalid link code/);
});

test('streamAudio forwards range, hides source headers, sets audio type', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, range: init.headers.get('range') };
    const res = new Response('ab', {
      status: 206,
      headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-1/1000', 'content-length': '2', 'set-cookie': 'x=1' },
    });
    Object.defineProperty(res, 'url', { value: 'https://uc1.dl.dropboxusercontent.com/cd/0/x' });
    return res;
  };
  const req = new Request('https://verse.test/x', { headers: { range: 'bytes=0-1' } });
  const src = normalizeSource('https://www.dropbox.com/scl/fi/abc/Beat.wav?rlkey=k&dl=0');
  const res = await streamAudio(req, src, { download: true, filename: 'Beat "1".wav' }, fetchImpl);
  assert.equal(seen.range, 'bytes=0-1');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.equal(res.headers.get('content-range'), 'bytes 0-1/1000');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="Beat _1_.wav"/);
});

test('streamAudio refuses redirects to unexpected hosts and dead links', async () => {
  const src = normalizeSource('https://www.dropbox.com/scl/fi/abc/Beat.wav?rlkey=k');
  const redirected = async () => {
    const res = new Response('x', { status: 200 });
    Object.defineProperty(res, 'url', { value: 'https://evil.example.com/x' });
    return res;
  };
  await assert.rejects(streamAudio(new Request('https://v.test/'), src, {}, redirected), /unexpected host/);
  const dead = async () => new Response('gone', { status: 404 });
  await assert.rejects(streamAudio(new Request('https://v.test/'), src, {}, dead), /answered 404/);
});

test('probeSource reports size and rejects non-audio', async () => {
  const src = normalizeSource('https://www.dropbox.com/scl/fi/abc/Beat.wav?rlkey=k');
  const ok = async () => new Response('ab', { status: 206, headers: { 'content-range': 'bytes 0-1/52428800' } });
  assert.deepEqual(await probeSource(src, ok), { filename: 'Beat.wav', size: 52428800, type: 'audio/wav' });
  const pdf = normalizeSource('https://www.dropbox.com/scl/fi/abc/contract.pdf?rlkey=k');
  const okPdf = async () => new Response('ab', { status: 206, headers: { 'content-type': 'application/pdf' } });
  await assert.rejects(probeSource(pdf, okPdf), /does not look like an audio file/);
});
