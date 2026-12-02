export function createSession(input, now = new Date()) {
  const artist = String(input.artist || '').trim();
  const engineer = String(input.engineer || '').trim();
  const producer = String(input.producer || '').trim();
  const song = String(input.song || '').trim() || `Untitled — ${String(input.beat || 'Session').trim()}`;
  if (!artist) throw new Error('Artist is required');
  if (!engineer) throw new Error('Engineer is required');
  if (!producer) throw new Error('Producer is required for safe session naming');
  return {
    id: `session-${now.getTime()}`,
    sessionId: `session-${now.getTime()}`,
    canonicalSessionId: String(input.canonicalSessionId || `canonical-session-${now.getTime()}`).trim(),
    canonicalRecordId: String(input.canonicalRecordId || '').trim() || null,
    artist,
    project: String(input.project || '').trim() || null,
    engineer,
    song,
    beat: String(input.beat || '').trim() || null,
    beatPath: String(input.beatPath || '').trim() || null,
    beatAsset: String(input.beatAsset || 'Unknown').trim(),
    beatRelationship: String(input.beatRelationship || 'available').trim(),
    beatBpm: String(input.beatBpm || '').trim() || null,
    beatBpmSource: String(input.beatBpmSource || '').trim() || null,
    beatBpmConfidence: String(input.beatBpmConfidence || '').trim() || null,
    beatKey: String(input.beatKey || '').trim() || null,
    beatKeySource: String(input.beatKeySource || '').trim() || null,
    beatKeyConfidence: String(input.beatKeyConfidence || '').trim() || null,
    producerBpm: String(input.producerBpm || '').trim() || null,
    producerKey: String(input.producerKey || '').trim() || null,
    producerScale: String(input.producerScale || '').trim() || null,
    producerSource: String(input.producerSource || 'producer supplied · human entered').trim(),
    octoBpm: String(input.octoBpm || '').trim() || null,
    octoKey: String(input.octoKey || '').trim() || null,
    octoScale: String(input.octoScale || '').trim() || null,
    octoConfidence: String(input.octoConfidence || '').trim() || null,
    octoSource: String(input.octoSource || 'octo audio analysis').trim(),
    producer,
    sessionPath: String(input.sessionPath || '').trim() || null,
    ptxPath: String(input.ptxPath || '').trim() || null,
    startedAt: now.toISOString(),
    endedAt: null,
    status: 'active',
    beatsAuditioned: [],
    beatsUsed: [],
    downloadsDetected: [],
    bounces: [],
    events: [{ type: 'session-started', at: now.toISOString(), text: `${engineer} started a session with ${artist}` }]
  };
}

export function inferBounceMetadata(filename) {
  const name = String(filename || 'Untitled');
  const ext = name.includes('.') ? name.split('.').pop().toUpperCase() : 'FILE';
  const base = name.replace(/\.[^.]+$/, '');
  const master = /\bmaster(?:ed)?\b/i.test(base);
  const mix = base.match(/\bmix[\s_-]*(\d+|[a-z])?\b/i);
  const rough = /\brough|ref(?:erence)?\b/i.test(base);
  const versionLabel = master ? 'Master' : mix ? `Mix${mix[1] ? ` ${String(mix[1]).toUpperCase()}` : ''}` : rough ? 'Rough' : 'Bounce';
  return { filename: name, format: ext, versionLabel, deliveryState: 'draft' };
}

export function sourceReadiness(asset) {
  const value = String(asset || '').toLowerCase();
  if (/wav/.test(value) && /(32|32-bit|32f)/.test(value) && /(48|48khz|48 khz)/.test(value)) return { status: 'ready', label: 'SESSION READY', detail: 'WAV · 32-bit float · 48 kHz' };
  if (/wav/.test(value)) return { status: 'usable', label: 'WAV AVAILABLE', detail: 'Usable source; 32-bit float / 48 kHz preferred' };
  if (/mp3|m4a|aac|unknown/.test(value)) return { status: 'upgrade', label: 'BETTER SOURCE RECOMMENDED', detail: 'Good for listening. Request WAV when recording starts.' };
  return { status: 'unknown', label: 'SOURCE NOT CHECKED', detail: 'Confirm Beat format for the session.' };
}

export class BounceStabilityTracker {
  constructor(requiredObservations = 2) { this.requiredObservations = requiredObservations; this.entries = new Map(); this.emitted = new Set(); }
  observe(files) {
    const stable = [];
    for (const file of files) {
      const key = `${file.name}:${file.lastModified || 0}`;
      const previous = this.entries.get(key);
      const count = previous && previous.size === file.size ? previous.count + 1 : 1;
      this.entries.set(key, { size: file.size, count });
      if (count >= this.requiredObservations && !this.emitted.has(key)) { this.emitted.add(key); stable.push(file); }
    }
    return stable;
  }
}
