'use strict';

(function () {
  const token = (location.pathname.match(/^\/b\/([A-Za-z0-9_-]+)$/) || [])[1];
  const base = `/api/public/sends/${token}`;
  const $ = (id) => document.getElementById(id);
  const audio = $('audio');
  const card = $('card');
  const listenId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  let started = false;
  let lastSent = 0;

  const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

  function track(kind, beacon) {
    const body = JSON.stringify({ kind, listenId, position: audio.currentTime || 0, duration: audio.duration || null });
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon(`${base}/events`, new Blob([body], { type: 'application/json' }));
      return;
    }
    fetch(`${base}/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
  }

  async function load() {
    if (!token) {
      $('title').textContent = 'Unavailable';
      return;
    }
    let info;
    try {
      const res = await fetch(base);
      info = await res.json();
      if (!res.ok) throw new Error(info.error || 'This link is no longer active.');
    } catch (err) {
      $('title').textContent = 'Unavailable';
      $('err').textContent = err.message;
      return;
    }
    document.title = `${info.title} — OCTOGVNG`;
    $('for').textContent = info.recipient ? `for ${info.recipient}` : '';
    $('title').textContent = info.title;
    $('meta').textContent = [info.producer ? `prod. ${info.producer}` : null, info.bpm ? `${info.bpm} BPM` : null, info.key].filter(Boolean).join('  ·  ');
    if (info.note) {
      $('note').textContent = info.note;
      $('note').hidden = false;
    }
    if (info.allowDownload) {
      const a = $('download');
      a.href = `${base}/download`;
      a.hidden = false;
    }
    audio.src = `${base}/stream`;
    $('toggle').disabled = false;
    $('seek').disabled = false;
    track('open');
  }

  $('toggle').addEventListener('click', () => {
    if (audio.paused) audio.play().catch((err) => { $('err').textContent = `Cannot play: ${err.message}`; });
    else audio.pause();
  });
  audio.addEventListener('play', () => {
    card.classList.add('playing');
    if (!started) {
      started = true;
      track('play');
    }
  });
  audio.addEventListener('pause', () => {
    card.classList.remove('playing');
    if (!audio.ended) track('progress');
  });
  audio.addEventListener('ended', () => {
    card.classList.remove('playing');
    track('ended');
  });
  audio.addEventListener('timeupdate', () => {
    $('cur').textContent = clock(audio.currentTime);
    if (audio.duration) $('seek').value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    const now = Date.now();
    if (!audio.paused && now - lastSent > 15000) {
      lastSent = now;
      track('progress');
    }
  });
  audio.addEventListener('loadedmetadata', () => { $('dur').textContent = clock(audio.duration); });
  audio.addEventListener('error', () => { $('err').textContent = 'The audio could not be loaded right now.'; });
  $('seek').addEventListener('input', (e) => {
    if (audio.duration) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
  });
  window.addEventListener('pagehide', () => {
    if (started && !audio.ended) track('progress', true);
  });

  load();
})();
