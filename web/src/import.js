// BEATS → IMPORT: many beats at once, from anywhere.
//
//   * Links, one per line: Dropbox or pCloud, files or folders.
//       - a Dropbox / pCloud file link is used as it is;
//       - a pCloud folder link is opened with pCloud's public API (no login)
//         and every audio file inside becomes a link of its own;
//       - a Dropbox folder link is copied into pCloud by pCloud itself
//         (downloadfile + extractarchive: the audio never passes through the
//         Worker), then each file gets a pCloud share link.
//   * Files from this computer (Finder, iCloud Drive, Dropbox folder,
//     Downloads…): each file is passed straight through to the connected
//     pCloud, into OCTOVERSE/BEAT-LIBRARY/<producer>/, and gets a share link.
//
// Nothing is kept here but the links: beats are then created one by one with
// POST /api/beats, which checks each link like a manual ADD BEAT.
import { HttpError, body, now, json, text } from './http.js';
import { PCLOUD_LINK_HOSTS, SourceError, audioTypeFor, normalizeSource } from './sources.js';
import { ensureFolder, fileLink, pcloudCall, pcloudConnection } from './pcloud.js';

export const LIBRARY_ROOT = '/OCTOVERSE/BEAT-LIBRARY';
export const MAX_UPLOAD = 100 * 1024 * 1024; // a Worker request body (free plan)
const MAX_ITEMS = 500;
const MAX_LINKS = 100;

const DROPBOX_HOSTS = new Set(['www.dropbox.com', 'dropbox.com']);

// A pCloud / Dropbox-safe folder name from what the member typed.
export function folderName(s, fallback = 'IMPORTS') {
  const clean = String(s || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80);
  return clean || fallback;
}

const isJunk = (name) => !name || name.startsWith('._') || name === '__MACOSX' || name.startsWith('.');

// Every audio file in a pCloud metadata tree, with the folder it sits in.
export function audioFiles(meta, folder = '') {
  const out = [];
  for (const m of meta?.contents || []) {
    if (isJunk(m.name)) continue;
    if (m.isfolder) out.push(...audioFiles(m, folder ? `${folder}/${m.name}` : m.name));
    else if (audioTypeFor(m.name)) out.push({ fileid: m.fileid, name: m.name, size: m.size ?? null, folder: folder || null });
  }
  return out;
}

function splitLinks(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/\s+/);
  const out = [...new Set(list.map((x) => String(x).trim()).filter((x) => /^https?:\/\//i.test(x)))];
  if (out.length > MAX_LINKS) throw new HttpError(400, `At most ${MAX_LINKS} links at a time.`);
  return out;
}

function isDropboxFolder(raw) {
  try {
    const u = new URL(raw);
    return DROPBOX_HOSTS.has(u.hostname.toLowerCase()) && (u.pathname.startsWith('/scl/fo/') || u.pathname.startsWith('/sh/'));
  } catch {
    return false;
  }
}

async function showPublink(source, fetchImpl) {
  const link = new URL(source.url);
  const api = PCLOUD_LINK_HOSTS.get(link.hostname);
  const code = link.searchParams.get('code');
  let data = null;
  try {
    const res = await fetchImpl(`https://${api}/showpublink?code=${encodeURIComponent(code)}`, { headers: { accept: 'application/json' } });
    data = await res.json();
  } catch {
    /* below */
  }
  if (!data || data.result !== 0 || !data.metadata) {
    throw new SourceError(`pCloud did not open this link${data && data.error ? `: ${data.error}` : ''}`);
  }
  return { meta: data.metadata, code, linkHost: link.hostname };
}

// POST /api/beats/import/expand  { links: "…\n…" }
// → { items: [{ link, filename, size, folder, from }], folders: [{ link }], errors: [{ link, error }] }
export async function expandLinks(request, env, fetchImpl = fetch) {
  const input = await body(request, 64 * 1024);
  const items = [];
  const folders = [];
  const errors = [];
  for (const raw of splitLinks(input.links)) {
    try {
      if (isDropboxFolder(raw)) {
        folders.push({ link: raw });
        continue;
      }
      const source = normalizeSource(raw);
      if (source.kind === 'dropbox') {
        if (!audioTypeFor(source.filename)) throw new SourceError('Not an audio file (wav, mp3, aiff, flac, m4a).');
        items.push({ link: source.url, filename: source.filename, size: null, folder: null, from: 'dropbox' });
        continue;
      }
      if (new URL(source.url).searchParams.get('fileid')) {
        items.push({ link: source.url, filename: null, size: null, folder: null, from: 'pcloud' });
        continue;
      }
      const { meta, code, linkHost } = await showPublink(source, fetchImpl);
      if (!meta.isfolder) {
        if (!audioTypeFor(meta.name)) throw new SourceError(`${meta.name || 'This file'} is not an audio file.`);
        items.push({ link: source.url, filename: meta.name, size: meta.size ?? null, folder: null, from: 'pcloud' });
        continue;
      }
      const files = audioFiles(meta);
      if (!files.length) throw new SourceError(`No audio files in the pCloud folder ${meta.name || ''}.`.trim());
      for (const f of files) {
        items.push({
          link: `https://${linkHost}/publink/show?code=${code}&fileid=${f.fileid}`,
          filename: f.name, size: f.size, folder: f.folder ? `${meta.name}/${f.folder}` : meta.name, from: 'pcloud',
        });
      }
    } catch (err) {
      if (!(err instanceof SourceError) && !(err instanceof HttpError)) throw err;
      errors.push({ link: raw, error: err.message });
    }
    if (items.length > MAX_ITEMS) throw new HttpError(400, `More than ${MAX_ITEMS} files: import a few folders at a time.`);
  }
  return json({ items, folders, errors });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// POST /api/beats/import/dropbox-folder  { link, producer }
// pCloud downloads the folder (Dropbox serves it as one zip), unpacks it into
// BEAT-LIBRARY/<producer>/<folder>, drops the zip, and shares each audio file.
export async function copyDropboxFolder(request, env, member, fetchImpl = fetch, wait = sleep) {
  const input = await body(request, 8 * 1024);
  const raw = String(input.link || '').trim();
  if (!isDropboxFolder(raw)) throw new HttpError(400, 'Paste the share link of a Dropbox folder.');
  const conn = await pcloudConnection(env);
  const url = new URL(raw);
  url.hostname = 'www.dropbox.com';
  url.searchParams.set('dl', '1');
  url.hash = '';
  const stamp = now().slice(0, 16).replace('T', ' ').replace(':', '.');
  const folder = folderName(input.folder || text(input.name, 80), `Dropbox ${stamp}`);
  const path = `${LIBRARY_ROOT}/${folderName(input.producer)}/${folder}`;
  const folderid = await ensureFolder(conn, path, fetchImpl);
  const zipName = `_octoverse-import-${Date.now()}.zip`;

  const dl = await pcloudCall(conn, 'downloadfile', { url: url.toString(), folderid, target: zipName }, {}, fetchImpl);
  const zip = (dl.metadata || []).find((m) => !m.isfolder) || null;
  if (!zip?.fileid) throw new HttpError(502, 'pCloud could not download that Dropbox folder. Is the link still shared?');

  let ex = await pcloudCall(conn, 'extractarchive', { fileid: zip.fileid, tofolderid: folderid, overwrite: 'skip', nooutput: 1 }, {}, fetchImpl);
  const host = ex.hostname && /^[a-z0-9.-]+\.pcloud\.com$/i.test(ex.hostname) ? ex.hostname : conn.host;
  const progresshash = ex.progresshash;
  for (let i = 0; !ex.finished && progresshash && i < 300; i++) {
    await wait(i < 5 ? 1000 : 3000);
    ex = await pcloudCall(conn, 'extractarchiveprogress', { progresshash, nooutput: 1 }, {}, fetchImpl, host);
  }
  if (!ex.finished) throw new HttpError(504, 'pCloud is still unpacking the folder. Try IMPORT again in a few minutes.');
  try {
    await pcloudCall(conn, 'deletefile', { fileid: zip.fileid }, {}, fetchImpl);
  } catch (err) {
    console.error('import zip cleanup', err);
  }

  const list = await pcloudCall(conn, 'listfolder', { folderid, recursive: 1 }, {}, fetchImpl);
  const files = audioFiles(list.metadata);
  if (!files.length) throw new HttpError(400, 'No audio files in that Dropbox folder.');
  if (files.length > MAX_ITEMS) throw new HttpError(400, `More than ${MAX_ITEMS} audio files in that folder.`);
  const items = [];
  for (const f of files) {
    items.push({ link: await fileLink(conn, f.fileid, fetchImpl), filename: f.name, size: f.size, folder: f.folder ? `${folder}/${f.folder}` : folder, from: 'dropbox → pcloud' });
  }
  return json({ items, path });
}

// PUT /api/beats/import/upload?filename=…&producer=…   body: the audio file
// Streamed straight to pCloud (never buffered, never stored here).
export async function uploadToPcloud(request, env, member, fetchImpl = fetch) {
  const url = new URL(request.url);
  const filename = folderName(url.searchParams.get('filename'), '');
  if (!filename || !audioTypeFor(filename)) throw new HttpError(400, 'Only audio files (wav, mp3, aiff, flac, m4a).');
  const size = Number(request.headers.get('content-length'));
  if (!size) throw new HttpError(411, 'File size missing.');
  if (size > MAX_UPLOAD) throw new HttpError(413, 'Over 100 MB: put it in pCloud or Dropbox and paste its link instead.');
  if (!request.body) throw new HttpError(400, 'Empty file.');
  const conn = await pcloudConnection(env);
  const path = `${LIBRARY_ROOT}/${folderName(url.searchParams.get('producer'))}`;
  const folderid = await ensureFolder(conn, path, fetchImpl);
  // renameifexists: never overwrite a file another beat may point at.
  const up = await pcloudCall(
    conn, 'uploadfile', { folderid, filename, nopartial: 1, renameifexists: 1 },
    { method: 'PUT', body: request.body, headers: { 'content-length': String(size), 'content-type': 'application/octet-stream' } },
    fetchImpl,
  );
  const meta = Array.isArray(up.metadata) ? up.metadata[0] : up.metadata;
  const fileid = meta?.fileid ?? up.fileids?.[0];
  if (!fileid) throw new HttpError(502, 'pCloud did not confirm the upload.');
  return json({ link: await fileLink(conn, fileid, fetchImpl), filename: meta?.name || filename, size, folder: path, from: 'upload → pcloud' }, 201);
}

// GET /api/beats/import/status → can files be uploaded / folders copied?
export async function importStatus(env) {
  let pcloud = false;
  try {
    await pcloudConnection(env);
    pcloud = true;
  } catch {
    /* not connected */
  }
  return json({ pcloud, maxUpload: MAX_UPLOAD, root: LIBRARY_ROOT });
}

