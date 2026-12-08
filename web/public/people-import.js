'use strict';
// PEOPLE imports, read in the browser (same rules as the local app's
// people-domain): ProducerVerse XLSX / CSV sheets and Octobill client/artist
// snapshots become OCTOVERSE_PRODUCERVERSE_V2 / OCTOVERSE_PEOPLE_V2 files for
// POST /api/people/import. Only the fields listed here leave the browser:
// nothing else from an Octobill backup (invoices, rates…) is sent.

const pclean = (v) => (v === null || v === undefined ? '' : String(v).trim());

// Stable ids from a seed, so importing the same sheet twice updates instead
// of duplicating (identical to the local app's uuidFromSeed).
function uuidFromSeed(seed) {
  const s = String(seed || 'entity');
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9, h3 = 0x85ebca6b, h4 = 0xc2b2ae35;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x27d4eb2d);
    h3 = Math.imul(h3 ^ c, 0x165667b1);
    h4 = Math.imul(h4 ^ c, 0x9e3779b1);
  }
  const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
  const raw = hex(h1) + hex(h2) + hex(h3) + hex(h4);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-5${raw.slice(13, 16)}-${((parseInt(raw.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0')}${raw.slice(18, 20)}-${raw.slice(20, 32)}`;
}

// ---------- spreadsheets ----------

function parseCsvRows(textIn) {
  const t = String(textIn).replace(/^﻿/, '');
  // Excel in Europe saves ";"-separated CSV.
  const firstLine = t.split('\n', 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i <= t.length; i++) {
    const ch = t[i] ?? '\n';
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n') {
      row.push(field.replace(/\r$/, ''));
      field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  return rowsToObjects(rows);
}

function rowsToObjects(rows) {
  const headers = (rows.shift() || []).map((x) => String(x || '').trim());
  return rows
    .map((values) => Object.fromEntries(headers.map((hd, i) => [hd || `Column ${i + 1}`, pclean(values[i])])))
    .filter((r) => Object.values(r).some(Boolean));
}

async function unzipXlsx(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not an .xlsx file (no ZIP directory).');
  const total = view.getUint16(eocd + 10, true), entries = new Map();
  let pos = view.getUint32(eocd + 16, true);
  for (let n = 0; n < total; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('Damaged .xlsx file.');
    const method = view.getUint16(pos + 10, true), size = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true), extraLen = view.getUint16(pos + 30, true), commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.slice(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (!/^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const compressed = bytes.slice(start, start + size);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) {
      if (!window.DecompressionStream) throw new Error('This browser cannot open .xlsx files; export CSV instead.');
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
    } else throw new Error(`Unsupported .xlsx compression (${method}).`);
    entries.set(name, data);
  }
  return entries;
}

const xmlNodes = (node, name) => [...node.getElementsByTagNameNS('*', name)];

// First worksheet, first row = headers (like the local app).
async function parseXlsxRows(file) {
  const entries = await unzipXlsx(await file.arrayBuffer());
  const decode = (name) => (entries.has(name) ? new TextDecoder().decode(entries.get(name)) : '');
  const parser = new DOMParser();
  const sharedXml = decode('xl/sharedStrings.xml');
  const shared = sharedXml ? xmlNodes(parser.parseFromString(sharedXml, 'application/xml'), 'si').map((si) => xmlNodes(si, 't').map((t) => t.textContent).join('')) : [];
  const workbook = parser.parseFromString(decode('xl/workbook.xml'), 'application/xml');
  const sheet = xmlNodes(workbook, 'sheet')[0];
  if (!sheet) throw new Error('The .xlsx has no worksheets.');
  const relId = sheet.getAttribute('r:id') || sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const rels = parser.parseFromString(decode('xl/_rels/workbook.xml.rels'), 'application/xml');
  const rel = xmlNodes(rels, 'Relationship').find((x) => x.getAttribute('Id') === relId);
  const target = rel ? rel.getAttribute('Target') : 'worksheets/sheet1.xml';
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const doc = parser.parseFromString(decode(path), 'application/xml');
  const rows = [];
  for (const row of xmlNodes(doc, 'row')) {
    const values = [];
    for (const cell of xmlNodes(row, 'c')) {
      const ref = cell.getAttribute('r') || 'A1';
      const letters = (ref.match(/[A-Z]+/) || ['A'])[0];
      let col = 0;
      for (const ch of letters) col = col * 26 + ch.charCodeAt(0) - 64;
      const type = cell.getAttribute('t');
      const v = (xmlNodes(cell, 'v')[0] || {}).textContent ?? '';
      values[col - 1] = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? xmlNodes(cell, 't').map((t) => t.textContent).join('') : v;
    }
    rows.push(values);
  }
  return rowsToObjects(rows);
}

// ---------- ProducerVerse rows ----------

const PRODUCER_KNOWN = new Set([
  'Producer', 'Name', 'PRO', 'Author IPI Number', 'Publisher', 'Publisher IPI', 'Publisher PRO', 'email', 'publisher email', 'phone', 'address',
  'producerName', 'legalName', 'pro', 'authorIpiNumber', 'publisher', 'publisherIpi', 'publisherPro', 'publisherEmail', 'producerGroup', 'group', 'id', 'status',
]);

function producerEntityFromRow(row, index, sourceName, timestamp) {
  const producerName = pclean(row.producerName ?? row.Producer ?? row.producer);
  const legalName = pclean(row.legalName ?? row.Name);
  const sourceKey = producerName || legalName || `${sourceName}:${index + 2}`;
  const id = /^[0-9a-f-]{36}$/i.test(row.id || '') ? row.id : uuidFromSeed(`producerverse:${sourceName}:${index + 2}:${sourceKey.toLowerCase()}`);
  const extraSourceFields = Object.fromEntries(Object.entries(row).filter(([k, v]) => !PRODUCER_KNOWN.has(k) && v !== ''));
  return {
    id,
    entityType: 'person',
    displayName: producerName || legalName,
    roles: ['producer'],
    producerGroup: /octo\s*gvng|octogvng|gvng/i.test(pclean(row.producerGroup ?? row.group)) ? 'OctoGVNG' : 'Community',
    contacts: {
      emails: [pclean(row.email)].filter(Boolean),
      phones: [pclean(row.phone)].filter(Boolean),
      address: pclean(row.address),
      publisherEmail: pclean(row.publisherEmail ?? row['publisher email']),
    },
    legalName,
    pro: pclean(row.pro ?? row.PRO),
    authorIpiNumber: pclean(row.authorIpiNumber ?? row['Author IPI Number']),
    publisher: pclean(row.publisher ?? row.Publisher),
    publisherIpi: pclean(row.publisherIpi ?? row['Publisher IPI']),
    publisherPro: pclean(row.publisherPro ?? row['Publisher PRO']),
    sourceReferences: [{ system: 'spreadsheet', file: sourceName, row: index + 2, importedAt: timestamp }],
    extraSourceFields,
    status: row.status === 'archived' ? 'archived' : 'active',
    source: 'producerverse-import',
    createdAt: timestamp,
    incomplete: !(producerName && legalName),
  };
}

function producerverseFile(rows, sourceName) {
  const t = new Date().toISOString();
  return {
    format: 'OCTOVERSE_PRODUCERVERSE_V2',
    schemaVersion: 2,
    updatedAt: t,
    source: { file: sourceName, sourceColumns: Object.keys(rows[0] || {}), rowCount: rows.length, importedAt: t },
    entities: rows.map((r, i) => producerEntityFromRow(r, i, sourceName, t)),
  };
}

// ---------- Octobill snapshot (one-way seed) ----------

function octobillPeopleFile(payload) {
  const t = new Date().toISOString();
  const entities = [];
  const labels = new Map();
  for (const row of payload.clients || []) {
    const sourceId = String(row.id ?? '');
    const id = uuidFromSeed(`octobill:client:${sourceId || pclean(row.name).toLowerCase()}`);
    labels.set(sourceId, id);
    entities.push({
      id,
      entityType: 'organization',
      displayName: pclean(row.name),
      roles: ['label'],
      contacts: { address: pclean(row.address), primaryContact: pclean(row.attn) },
      sourceReferences: [{ system: 'octobill', collection: 'clients', sourceId, importedAt: t }],
      source: 'octobill-snapshot',
      createdAt: t,
    });
  }
  for (const row of payload.artists || []) {
    const sourceId = String(row.id ?? '');
    const labelId = labels.get(String(row.clientId ?? ''));
    entities.push({
      id: uuidFromSeed(`octobill:artist:${sourceId || pclean(row.name).toLowerCase()}`),
      entityType: 'person',
      displayName: pclean(row.name),
      roles: ['artist'],
      relationships: labelId ? [{ type: 'signed_to', targetId: labelId }] : [],
      sourceReferences: [{ system: 'octobill', collection: 'artists', sourceId, importedAt: t }],
      source: 'octobill-snapshot',
      createdAt: t,
    });
  }
  return { format: 'OCTOVERSE_PEOPLE_V2', schemaVersion: 2, updatedAt: t, entities };
}

// ---------- one entry point for the IMPORT dialog ----------

// Returns { kind, mode, file, summary } for one picked file.
async function readPeopleFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.csv') || name.endsWith('.tsv')) {
    const rows = name.endsWith('.xlsx') ? await parseXlsxRows(file) : parseCsvRows(name.endsWith('.tsv') ? (await file.text()).replace(/\t/g, ',') : await file.text());
    if (!rows.length) throw new Error(`${file.name} has no rows under the header.`);
    const out = producerverseFile(rows, file.name);
    const incomplete = out.entities.filter((e) => e.incomplete).length;
    const unnamed = out.entities.filter((e) => !e.displayName).length;
    return {
      kind: 'ProducerVerse sheet',
      mode: 'merge',
      file: out,
      summary: `${rows.length} producer rows · columns: ${out.source.sourceColumns.join(', ')}${incomplete ? ` · ${incomplete} missing producer or legal name` : ''}${unnamed ? ` · ${unnamed} with no name will be skipped` : ''}`,
    };
  }
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    throw new Error(`${file.name} is not valid JSON, XLSX or CSV.`);
  }
  if (payload && (payload.format === 'OCTOVERSE_PEOPLE_V2' || payload.format === 'OCTOVERSE_PRODUCERVERSE_V2')) {
    return {
      kind: payload.format === 'OCTOVERSE_PEOPLE_V2' ? 'octoVerse People export' : 'octoVerse ProducerVerse export',
      mode: 'merge',
      file: payload,
      summary: `${(payload.entities || []).length} entries`,
    };
  }
  if (payload && Array.isArray(payload.clients) && Array.isArray(payload.artists)) {
    const out = octobillPeopleFile(payload);
    return {
      kind: 'Octobill snapshot',
      mode: 'seed',
      file: out,
      summary: `${payload.clients.length} clients → labels, ${payload.artists.length} artists. Only names, address and contact are read; billing data is ignored. Existing entries are never overwritten.`,
    };
  }
  const rows = payload && (payload.entities || payload.records);
  if (Array.isArray(rows)) {
    const out = producerverseFile(rows.filter((r) => r && typeof r === 'object'), file.name);
    return { kind: 'ProducerVerse JSON rows', mode: 'merge', file: out, summary: `${out.entities.length} producer rows` };
  }
  throw new Error(`${file.name}: not an octoVerse export, ProducerVerse sheet or Octobill client/artist backup.`);
}
