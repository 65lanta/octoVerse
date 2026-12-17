'use strict';
// BEATS → IMPORT: many beats at once.
//   Links (Dropbox / pCloud, files or folders) and files from this computer
//   (Finder, iCloud Drive, Dropbox folder, Downloads). Files and Dropbox
//   folders are put into pCloud OCTOVERSE/BEAT-LIBRARY/<producer>/ first.
// Uses helpers from app.js (h, $, api, safeFetch, state, refresh, toast, bytes).

const BeatImport = (() => {
  const AUDIO = /\.(wav|wave|mp3|m4a|aac|aif|aiff|flac|ogg)$/i;
  const KEY_RE = /(?:^|[\s_\-([.])([A-G])(#|b|♯|♭)?\s?(minor|major|min|maj|m)(?=$|[\s_\-)\].])/i;
  const BPM_RE = /(\d{2,3}(?:\.\d)?)\s?bpm|bpm\s?(\d{2,3})/i;
  const LOOSE_BPM_RE = /(?:^|[\s_\-([])(\d{2,3})(?=$|[\s_\-)\]])/g;

  // "Hellcat_150bpm_F#min (prod. x).wav" → { title, bpm, key }
  function parseName(filename) {
    const base = String(filename || '').replace(/\.[a-z0-9]{2,5}$/i, '');
    let bpm = null;
    const m = base.match(BPM_RE);
    if (m) bpm = Number(m[1] || m[2]);
    else {
      for (const x of base.matchAll(LOOSE_BPM_RE)) {
        const n = Number(x[1]);
        if (n >= 60 && n <= 200 && x.index > 0) { bpm = n; break; }
      }
    }
    if (bpm && (bpm < 40 || bpm > 300)) bpm = null;
    let key = null;
    const k = base.match(KEY_RE);
    if (k) {
      const acc = { '♯': '#', '♭': 'b' }[k[2]] || k[2] || '';
      const mode = /^(m|min|minor)$/i.test(k[3]) && k[3] !== 'M' ? 'min' : 'maj';
      key = `${k[1].toUpperCase()}${acc} ${mode}`;
    }
    const title = base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || base;
    return { title, bpm, key };
  }

  let dlg = null;
  let rows = [];
  let busy = false;
  let status = { pcloud: false, maxUpload: 100 * 1024 * 1024 };

  const existingTitles = () => new Set((state.beats || []).map((b) => String(b.title || '').toLowerCase()));

  function addRow(r) {
    const parsed = parseName(r.filename || r.file?.name || '');
    const row = { id: Math.random().toString(36).slice(2), checked: true, state: 'ready', msg: '', ...parsed, ...r };
    if (!r.filename && !r.file && r.kind === 'link') row.title = '';
    if (row.title && existingTitles().has(row.title.toLowerCase())) { row.checked = false; row.msg = 'a beat with this title is already in BEATS'; }
    if (row.file && row.file.size > status.maxUpload) { row.checked = false; row.state = 'bad'; row.msg = 'over 100 MB: put it in pCloud/Dropbox and paste its link'; }
    if (row.file && !status.pcloud) { row.checked = false; row.state = 'bad'; row.msg = 'pCloud is not connected (STUDIO → PCLOUD)'; }
    if (row.kind === 'dbfolder' && !status.pcloud) { row.checked = false; row.state = 'bad'; row.msg = 'Dropbox folders are copied into pCloud: connect pCloud first (STUDIO → PCLOUD)'; }
    rows.push(row);
    return row;
  }

  function sourceLabel(r) {
    if (r.kind === 'dbfolder') return 'Dropbox folder → copied into pCloud';
    if (r.file) return `${r.file.webkitRelativePath || r.file.name} · ${bytes(r.file.size)} → pCloud`;
    return `${r.from || 'link'}${r.folder ? ` · ${r.folder}` : ''}${r.filename ? ` · ${r.filename}` : ''}${r.size ? ` ${bytes(r.size)}` : ''}`;
  }

  function render() {
    const list = $('.imp-list', dlg);
    const todo = rows.filter((r) => r.checked && r.state !== 'done');
    list.replaceChildren(...rows.map((r) => h('li', { class: `imp-row ${r.state}` },
      h('input', { type: 'checkbox', checked: r.checked, disabled: busy || r.state === 'done', 'aria-label': 'Import this one',
        onchange: (e) => { r.checked = e.target.checked; render(); } }),
      r.kind === 'dbfolder'
        ? h('span', { class: 'imp-title' }, r.link)
        : h('input', { class: 'imp-title', value: r.title || '', placeholder: 'title (from the file name)', disabled: busy || r.state === 'done', maxlength: 200,
          oninput: (e) => { r.title = e.target.value; } }),
      r.kind === 'dbfolder' ? h('span', {}) : h('input', { class: 'imp-bpm', value: r.bpm ?? '', placeholder: 'BPM', inputmode: 'decimal', disabled: busy || r.state === 'done',
        oninput: (e) => { r.bpm = e.target.value; } }),
      r.kind === 'dbfolder' ? h('span', {}) : h('input', { class: 'imp-key', value: r.key ?? '', placeholder: 'key', disabled: busy || r.state === 'done', maxlength: 20,
        oninput: (e) => { r.key = e.target.value; } }),
      h('small', { class: 'imp-src' }, sourceLabel(r), r.msg ? h('b', {}, ` — ${r.msg}`) : null))));
    $('.imp-empty', dlg).hidden = rows.length > 0;
    const go = $('.imp-go', dlg);
    go.disabled = busy || !todo.length;
    go.textContent = busy ? 'IMPORTING…' : `IMPORT ${todo.length || ''} ${todo.length === 1 ? 'BEAT' : 'BEATS'}`.replace('  ', ' ');
    $('.imp-pcloud', dlg).hidden = status.pcloud;
  }

  function build() {
    const fileInput = h('input', { type: 'file', multiple: true, accept: 'audio/*,.wav,.aif,.aiff,.flac,.mp3,.m4a', hidden: true,
      onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    const folderInput = h('input', { type: 'file', multiple: true, webkitdirectory: true, hidden: true,
      onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    const drop = h('div', { class: 'imp-drop' },
      h('p', {}, 'Drop audio files or whole folders here — from Finder, iCloud Drive, your Dropbox folder, Downloads…'),
      h('div', { class: 'imp-drop-btns' },
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => fileInput.click() }, 'CHOOSE FILES'),
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => folderInput.click() }, 'CHOOSE FOLDER')),
      fileInput, folderInput);
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', async (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      addFiles(await droppedFiles(e.dataTransfer));
    });

    const links = h('textarea', { class: 'imp-links', rows: 3, placeholder: 'One link per line: Dropbox or pCloud — single files or whole folders' });
    const readBtn = h('button', { type: 'button', class: 'btn btn-small', onclick: () => readLinks(links, readBtn) }, 'READ LINKS');
    links.addEventListener('paste', () => setTimeout(() => readLinks(links, readBtn), 0));

    dlg = h('dialog', { class: 'dialog imp-dialog' },
      h('form', { method: 'dialog', novalidate: true, onsubmit: (e) => { e.preventDefault(); run(); } },
        h('h2', {}, 'IMPORT BEATS'),
        h('p', { class: 'hint' }, 'Bring in a whole pack at once. Links stay where they are; files from this computer and Dropbox folders go into pCloud OCTOVERSE/BEAT-LIBRARY/<producer>.'),
        h('p', { class: 'hint small imp-pcloud', hidden: true }, 'pCloud is not connected yet: links work now; files and Dropbox folders need an admin to connect pCloud once in STUDIO → PCLOUD.'),
        h('div', { class: 'grid2' },
          h('label', { class: 'field' }, h('span', {}, 'Producer (all)'), h('input', { name: 'producer', maxlength: 120, list: 'people-options', autocomplete: 'off' })),
          h('label', { class: 'field' }, h('span', {}, 'For artist (all)'), h('input', { name: 'targetArtist', maxlength: 120, list: 'people-options', autocomplete: 'off' }))),
        h('label', { class: 'field' }, h('span', {}, 'Tags (all)'), h('input', { name: 'tags', list: 'tag-options', placeholder: 'dark, melodic, drill', autocomplete: 'off' })),
        h('label', { class: 'field' }, h('span', {}, 'Links'), links),
        h('div', { class: 'imp-link-actions' }, readBtn),
        drop,
        h('p', { class: 'hint small imp-empty' }, 'Nothing to import yet.'),
        h('ul', { class: 'imp-list' }),
        h('p', { class: 'error', role: 'alert' }),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => { if (!busy) dlg.close(); } }, 'CLOSE'),
          h('button', { type: 'submit', class: 'btn btn-primary imp-go' }, 'IMPORT'))));
    dlg.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
    document.body.append(dlg);
  }

  // Folders dropped from Finder: walk them (webkitGetAsEntry).
  async function droppedFiles(dt) {
    const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return [...(dt.files || [])];
    const out = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) {
        const f = await new Promise((res, rej) => entry.file(res, rej));
        if (prefix) Object.defineProperty(f, 'importFolder', { value: prefix });
        out.push(f);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) break;
          for (const e of batch) await walk(e, prefix ? `${prefix}/${entry.name}` : entry.name);
        }
      }
    };
    for (const e of entries) await walk(e, '');
    return out;
  }

  function addFiles(list) {
    const err = $('.error', dlg);
    err.textContent = '';
    let skipped = 0;
    for (const f of list) {
      if (f.name.startsWith('.') || !AUDIO.test(f.name)) { skipped++; continue; }
      addRow({ kind: 'file', file: f, filename: f.name, folder: f.importFolder || null });
    }
    if (skipped) err.textContent = `${skipped} non-audio file${skipped === 1 ? '' : 's'} left out.`;
    render();
  }

  async function readLinks(area, btn) {
    const text = area.value.trim();
    if (!text || busy) return;
    const err = $('.error', dlg);
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'READING…';
    try {
      const r = await api('/api/beats/import/expand', { method: 'POST', body: { links: text } });
      const known = new Set(rows.map((x) => x.link).filter(Boolean));
      for (const it of r.items) if (!known.has(it.link)) addRow({ kind: 'link', ...it });
      for (const f of r.folders) if (!known.has(f.link)) addRow({ kind: 'dbfolder', link: f.link, filename: '' });
      if (r.errors.length) err.textContent = r.errors.map((e) => `${e.link.slice(0, 60)}… ${e.error}`).join('\n');
      area.value = '';
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'READ LINKS';
      render();
    }
  }

  // PUT the file to the Worker (which streams it to pCloud), with progress.
  function upload(file, producer, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const q = new URLSearchParams({ filename: file.name, producer: producer || '' });
      xhr.open('PUT', `/api/beats/import/upload?${q}`);
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* below */ }
        if (xhr.status === 401) { location.reload(); return reject(new Error('Signed out')); }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || (xhr.status === 413 ? 'Over 100 MB' : `Error ${xhr.status}`)));
      };
      xhr.onerror = () => reject(new Error('Upload interrupted. Try again.'));
      xhr.send(file);
    });
  }

  async function createBeat(r, common) {
    try {
      const { beat } = await api('/api/beats', { method: 'POST', body: {
        link: r.link, title: r.title || undefined, bpm: r.bpm || undefined, key: r.key || undefined,
        producer: common.producer || undefined, targetArtist: common.targetArtist || undefined, tags: common.tags || undefined,
      } });
      r.state = 'done';
      r.msg = 'added';
      r.beatId = beat.id;
    } catch (ex) {
      if (/already in the library/i.test(ex.message)) { r.state = 'done'; r.msg = 'already in BEATS'; return; }
      throw ex;
    }
  }

  async function run() {
    if (busy) return;
    const form = $('form', dlg);
    const common = { producer: form.producer.value.trim(), targetArtist: form.targetArtist.value.trim(), tags: form.tags.value.trim() };
    busy = true;
    render();
    let added = 0;
    let failed = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.checked || r.state === 'done') continue;
      r.state = 'working';
      r.msg = '';
      render();
      try {
        if (r.kind === 'dbfolder') {
          r.msg = 'pCloud is copying the folder (big packs take a few minutes)…';
          render();
          const res = await api('/api/beats/import/dropbox-folder', { method: 'POST', body: { link: r.link, producer: common.producer } });
          r.state = 'done';
          r.msg = `${res.items.length} files in pCloud ${res.path}`;
          const fresh = res.items.map((it) => { const x = addRow({ kind: 'link', ...it }); rows.pop(); return x; });
          rows.splice(i + 1, 0, ...fresh);
          render();
          continue;
        }
        if (r.kind === 'file') {
          const up = await upload(r.file, common.producer, (p) => { r.msg = `uploading to pCloud ${Math.round(p * 100)}%`; render(); });
          r.link = up.link;
          r.msg = 'in pCloud, adding…';
          render();
        }
        await createBeat(r, common);
        if (r.msg === 'added') added++;
      } catch (ex) {
        r.state = 'bad';
        r.msg = ex.message;
        failed++;
      }
      render();
    }
    busy = false;
    render();
    await refresh();
    toast(`${added} beat${added === 1 ? '' : 's'} imported${failed ? ` · ${failed} failed` : ''}`);
  }

  async function open() {
    if (!dlg) build();
    if (!busy && rows.every((r) => r.state === 'done' || !r.checked)) rows = [];
    $('.error', dlg).textContent = '';
    try { status = await api('/api/beats/import/status'); } catch { /* keep defaults */ }
    render();
    dlg.showModal();
  }

  return { open, parseName };
})();

if (typeof document !== 'undefined') document.getElementById('import-beats')?.addEventListener('click', () => BeatImport.open());
if (typeof module !== 'undefined') module.exports = { parseName: BeatImport.parseName };
