// Share-link handling for audio that stays in a member's own cloud.
//
// The server never stores files or cloud credentials. A beat is a public share
// link (Dropbox or pCloud) that the server resolves and streams on demand.
// Only the hosts below are ever fetched, so a member cannot make the Worker
// request arbitrary URLs.

const AUDIO_EXT = {
  wav: 'audio/wav',
  wave: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
};

const DROPBOX_PAGE_HOSTS = new Set(['www.dropbox.com', 'dropbox.com']);
export const PCLOUD_LINK_HOSTS = new Map([
  ['u.pcloud.link', 'api.pcloud.com'],
  ['e.pcloud.link', 'eapi.pcloud.com'],
  ['my.pcloud.com', 'api.pcloud.com'],
  ['e.pcloud.com', 'eapi.pcloud.com'],
]);

export class SourceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function parseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new SourceError('Paste a Dropbox or pCloud share link.');
  }
  if (url.protocol !== 'https:') throw new SourceError('The link must start with https://');
  if (url.username || url.password || url.port) throw new SourceError('Unsupported link.');
  return url;
}

export function audioTypeFor(filename) {
  const ext = String(filename || '').toLowerCase().split('.').pop();
  return AUDIO_EXT[ext] || null;
}

export function lastSegment(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (!parts.length) return null;
  try {
    return decodeURIComponent(parts[parts.length - 1]);
  } catch {
    return parts[parts.length - 1];
  }
}

// Turn whatever the member pasted into a canonical, storable source.
export function normalizeSource(raw) {
  const url = parseUrl(raw);
  const host = url.hostname.toLowerCase();

  if (DROPBOX_PAGE_HOSTS.has(host)) {
    const p = url.pathname;
    if (p.startsWith('/scl/fo/') || p.startsWith('/sh/')) {
      throw new SourceError('That is a folder link. Share the single audio file instead.');
    }
    if (!(p.startsWith('/scl/fi/') || p.startsWith('/s/'))) {
      throw new SourceError('Use the "Copy link" share link of the audio file in Dropbox.');
    }
    url.hostname = 'www.dropbox.com';
    url.searchParams.delete('raw');
    url.searchParams.set('dl', '1');
    url.hash = '';
    return { kind: 'dropbox', url: url.toString(), filename: lastSegment(p) };
  }

  if (PCLOUD_LINK_HOSTS.has(host)) {
    const code = url.searchParams.get('code');
    if (!code || !/^[A-Za-z0-9]{8,80}$/.test(code)) {
      throw new SourceError('This pCloud link has no file code. Use "Share → Get link" on the file.');
    }
    const linkHost = host === 'e.pcloud.com' ? 'e.pcloud.link' : host === 'my.pcloud.com' ? 'u.pcloud.link' : host;
    // A file inside a shared pCloud folder: the folder's code plus the file id.
    const fileid = url.searchParams.get('fileid');
    if (fileid !== null && !/^\d{1,20}$/.test(fileid)) throw new SourceError('Broken pCloud file id.');
    const file = fileid ? `&fileid=${fileid}` : '';
    return { kind: 'pcloud', url: `https://${linkHost}/publink/show?code=${code}${file}`, filename: null };
  }

  throw new SourceError('Only Dropbox and pCloud share links are supported.');
}

function allowedStreamHost(hostname) {
  const h = hostname.toLowerCase();
  return (
    h === 'www.dropbox.com' ||
    h === 'dl.dropboxusercontent.com' ||
    h.endsWith('.dl.dropboxusercontent.com') ||
    h.endsWith('.pcloud.com')
  );
}

// Resolve a stored source into a direct, short-lived URL for the audio bytes.
export async function resolveStream(source, fetchImpl = fetch) {
  const { kind, url } = source;
  if (kind === 'dropbox') {
    const u = new URL(url);
    if (!allowedStreamHost(u.hostname)) throw new SourceError('Source host not allowed.', 502);
    return { url: u.toString(), filename: lastSegment(u.pathname) };
  }
  if (kind === 'pcloud') {
    const link = new URL(url);
    const api = PCLOUD_LINK_HOSTS.get(link.hostname);
    const code = link.searchParams.get('code');
    const fileid = link.searchParams.get('fileid');
    if (!api || !code) throw new SourceError('Broken pCloud source.', 502);
    const file = fileid && /^\d{1,20}$/.test(fileid) ? `&fileid=${fileid}` : '';
    const res = await fetchImpl(`https://${api}/getpublinkdownload?code=${encodeURIComponent(code)}${file}`, {
      headers: { accept: 'application/json' },
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* handled below */
    }
    if (!data || data.result !== 0 || !Array.isArray(data.hosts) || !data.hosts.length || !data.path) {
      const why = data && data.error ? `: ${data.error}` : '';
      throw new SourceError(`pCloud did not return the file${why}`, 502);
    }
    const direct = new URL(`https://${data.hosts[0]}${data.path}`);
    if (!allowedStreamHost(direct.hostname)) throw new SourceError('pCloud returned an unexpected host.', 502);
    return { url: direct.toString(), filename: lastSegment(direct.pathname) };
  }
  throw new SourceError('Unknown source kind.', 500);
}

const PASS_HEADERS = ['content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

function contentDisposition(type, filename) {
  const safe = String(filename || 'beat').replace(/[\r\n"\\]/g, '_');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

// Stream the audio through the Worker so recipients never see the source link.
export async function streamAudio(request, source, { download = false, filename } = {}, fetchImpl = fetch) {
  const resolved = await resolveStream(source, fetchImpl);
  const headers = new Headers();
  const range = request.headers.get('range');
  if (range && /^bytes=\d*-\d*$/.test(range)) headers.set('range', range);
  const upstream = await fetchImpl(resolved.url, { headers, redirect: 'follow' });
  if (upstream.status !== 200 && upstream.status !== 206) {
    throw new SourceError(`The cloud link answered ${upstream.status}. Is it still shared?`, 502);
  }
  const finalUrl = upstream.url ? new URL(upstream.url) : null;
  if (finalUrl && !allowedStreamHost(finalUrl.hostname)) {
    throw new SourceError('Source redirected to an unexpected host.', 502);
  }
  const name = filename || resolved.filename || source.filename || 'beat';
  const out = new Headers();
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  const upstreamType = (upstream.headers.get('content-type') || '').split(';')[0].trim();
  const type = upstreamType.startsWith('audio/') ? upstreamType : audioTypeFor(name) || 'application/octet-stream';
  out.set('content-type', type);
  out.set('content-disposition', contentDisposition(download ? 'attachment' : 'inline', name));
  out.set('cache-control', 'private, no-store');
  out.set('x-content-type-options', 'nosniff');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

// Used when a member adds a beat: confirm the link really serves audio.
export async function probeSource(source, fetchImpl = fetch) {
  const resolved = await resolveStream(source, fetchImpl);
  const res = await fetchImpl(resolved.url, { headers: { range: 'bytes=0-1' }, redirect: 'follow' });
  if (res.status !== 200 && res.status !== 206) {
    throw new SourceError(`The cloud link answered ${res.status}. Check that it is shared publicly.`);
  }
  try {
    await res.body?.cancel();
  } catch {
    /* ignore */
  }
  const filename = resolved.filename || source.filename || null;
  const total = (res.headers.get('content-range') || '').split('/')[1];
  const size = total && /^\d+$/.test(total) ? Number(total) : Number(res.headers.get('content-length')) || null;
  const upstreamType = (res.headers.get('content-type') || '').split(';')[0].trim();
  const type = upstreamType.startsWith('audio/') ? upstreamType : audioTypeFor(filename);
  if (!type) throw new SourceError('That link does not look like an audio file (wav, mp3, aiff, flac, m4a).');
  return { filename, size, type };
}
