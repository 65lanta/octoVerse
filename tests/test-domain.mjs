import assert from 'node:assert/strict';
import { createSession, inferBounceMetadata, sourceReadiness, BounceStabilityTracker } from '../app/public/session-domain.mjs';

const session = createSession({ artist: 'Test Artist', engineer: '65', producer: 'Producer', beat: 'Beat 01' }, new Date('2026-11-24T12:00:00Z'));
assert.equal(session.artist, 'Test Artist');
assert.equal(session.status, 'active');
assert.equal(inferBounceMetadata('song mix 3.wav').versionLabel, 'Mix 3');
assert.equal(sourceReadiness('WAV 32-bit float 48 kHz').status, 'ready');
const tracker = new BounceStabilityTracker(2);
assert.equal(tracker.observe([{ name: 'a.wav', size: 100, lastModified: 1 }]).length, 0);
assert.equal(tracker.observe([{ name: 'a.wav', size: 100, lastModified: 1 }]).length, 1);
console.log('PASS domain tests');
