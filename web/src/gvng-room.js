// GvngRoom: one Durable Object holding every open GVNG WebSocket.
//
// It fans chat out, keeps the online roster (with what each person is
// playing, and who is in session) and relays boop audio live. Each boop is
// also kept as a voice note in D1 (see gvng.js). People in session get the
// boop muted: no audio is pushed to them, it waits in the chat.
//
// Uses the WebSocket Hibernation API, so an idle room costs nothing.
import { AUDIENCES, MAX_BOOP_SECONDS, PLAY_LIMITS, base64ToBytes, insertMessage, saveVoiceNote } from './gvng.js';

const MAX_BOOP_BASE64 = 600 * 1024; // ~450 KB of audio, about 20 s of Opus
const MIME_RE = /^audio\/(webm|ogg|mp4|mpeg|aac)(;\s*codecs="?[a-z0-9.,\s]+"?)?$/i;

const busy = (a) => Boolean(a && a.busyUntil && a.busyUntil > Date.now());

export class GvngRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    if (typeof WebSocketRequestResponsePair !== 'undefined') {
      // Keep-alive pings are answered without waking the room.
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/connect') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        email: request.headers.get('x-member'),
        name: request.headers.get('x-name'),
        gvng: request.headers.get('x-gvng') === '1',
        device: request.headers.get('x-device') || null,
        busyUntil: Date.parse(request.headers.get('x-busy-until') || '') || 0,
        playing: null,
        at: Date.now(),
      });
      server.send(JSON.stringify({ type: 'hello', online: this.roster() }));
      this.pushPresence();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const { audience, payload } = await request.json();
      this.send(audience, payload);
      return new Response('ok');
    }
    if (url.pathname === '/busy' && request.method === 'POST') {
      const { email, until } = await request.json();
      const busyUntil = Date.parse(until || '') || 0;
      for (const ws of this.sockets()) {
        const a = ws.deserializeAttachment();
        if (a && a.email === email) ws.serializeAttachment({ ...a, busyUntil });
      }
      this.pushPresence();
      return new Response('ok');
    }
    if (url.pathname === '/kick' && request.method === 'POST') {
      const { devices } = await request.json();
      const gone = new Set(Array.isArray(devices) ? devices : []);
      for (const ws of this.sockets()) {
        const a = ws.deserializeAttachment();
        if (!a || !gone.has(a.device)) continue;
        try {
          ws.send(JSON.stringify({ type: 'signed-out' }));
          ws.close(4001, 'signed out');
        } catch {
          /* already closed */
        }
      }
      this.pushPresence();
      return new Response('ok');
    }
    if (url.pathname === '/presence') return Response.json({ online: this.roster() });
    return new Response('Not found', { status: 404 });
  }

  sockets(except) {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === 1);
  }

  // One entry per person, even with several tabs open.
  roster(except) {
    const byEmail = new Map();
    for (const ws of this.sockets(except)) {
      const a = ws.deserializeAttachment();
      if (!a || !a.email) continue;
      const prev = byEmail.get(a.email);
      if (!prev || (a.playing && (!prev.playing || a.at > prev.at))) {
        byEmail.set(a.email, { email: a.email, name: a.name, gvng: a.gvng, playing: a.playing, busy: busy(a) || Boolean(prev && prev.busy) });
      } else if (busy(a)) prev.busy = true;
    }
    return [...byEmail.values()].sort((x, y) => x.name.localeCompare(y.name));
  }

  send(audience, payload, except) {
    const data = JSON.stringify(payload);
    for (const ws of this.sockets(except)) {
      const a = ws.deserializeAttachment();
      if (audience === 'gvng' && !(a && a.gvng)) continue;
      try {
        ws.send(data);
      } catch {
        /* closed in the meantime */
      }
    }
  }

  pushPresence(except) {
    this.send('everyone', { type: 'presence', online: this.roster(except) }, except);
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_BOOP_BASE64 + 4096) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const me = ws.deserializeAttachment();
    if (!me) return;

    if (msg.type === 'status') {
      const playing = typeof msg.playing === 'string' ? msg.playing.trim().slice(0, 120) || null : null;
      ws.serializeAttachment({ ...me, playing, at: Date.now() });
      this.pushPresence();
      return;
    }

    if (msg.type === 'boop') {
      const audience = AUDIENCES.includes(msg.audience) ? msg.audience : 'gvng';
      if (audience === 'gvng' && !me.gvng) return ws.send(JSON.stringify({ type: 'error', message: 'Guests can only boop everyone online.' }));
      const audio = typeof msg.audio === 'string' ? msg.audio : '';
      const mime = typeof msg.mime === 'string' ? msg.mime : '';
      const seconds = Math.min(Math.max(Number(msg.seconds) || 0, 0), MAX_BOOP_SECONDS);
      if (!audio || audio.length > MAX_BOOP_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(audio) || !MIME_RE.test(mime) || seconds < 0.3) {
        return ws.send(JSON.stringify({ type: 'error', message: 'That boop could not be sent.' }));
      }
      const maxPlays = PLAY_LIMITS.includes(msg.plays) ? msg.plays : null;
      let message;
      try {
        message = await insertMessage(this.env, { member: me.email, audience, kind: 'boop', seconds: Math.round(seconds * 10) / 10, maxPlays });
      } catch (err) {
        console.error('boop history', err);
        message = { id: crypto.randomUUID(), member: me.email, name: me.name, audience, kind: 'boop', body: '', seconds, item: null, createdAt: new Date().toISOString(), maxPlays, myPlays: 0 };
      }
      try {
        await saveVoiceNote(this.env, message.id, mime.split(';')[0], base64ToBytes(audio));
        message.hasAudio = true;
      } catch (err) {
        console.error('boop voice note', err);
        message.hasAudio = false;
      }
      this.sendBoop(audience, me, message, mime, audio);
    }
  }

  // Live audio to people who can hear it now; a muted voice note to people
  // in session; the sender gets the chat row only.
  sendBoop(audience, me, message, mime, audio) {
    const live = JSON.stringify({ type: 'boop', message, mime, audio });
    const muted = JSON.stringify({ type: 'boop', message, muted: true });
    const mine = JSON.stringify({ type: 'boop', message, mine: true });
    for (const ws of this.sockets()) {
      const a = ws.deserializeAttachment();
      if (!a || (audience === 'gvng' && !a.gvng)) continue;
      try {
        ws.send(a.email === me.email ? mine : busy(a) ? muted : live);
      } catch {
        /* closed in the meantime */
      }
    }
  }

  async webSocketClose(ws) {
    try {
      ws.close(1000, 'bye');
    } catch {
      /* already closed */
    }
    this.pushPresence(ws);
  }

  async webSocketError(ws) {
    this.pushPresence(ws);
  }
}
