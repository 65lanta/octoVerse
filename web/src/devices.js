// Where am I signed in? Devices from src/session.js, with remote sign-out:
// a member ends their own devices (e.g. the studio computer they left
// signed in), admins can end anyone's. The device is refused on its next
// request and its live GVNG connection is closed right away.
import { HttpError, isAdmin, json, now } from './http.js';
import { SHARED_IDLE_MS, SHARED_MAX_MS, TRUSTED_MAX_MS } from './session.js';
import { kickDevices } from './gvng.js';

const SLACK_MS = 6 * 60 * 1000; // last_seen is only written every ~5 minutes

export function deviceActive(d, nowMs = Date.now()) {
  if (d.ended_at) return false;
  const created = Date.parse(d.created_at);
  if (d.trusted) return nowMs - created < TRUSTED_MAX_MS;
  return nowMs - Date.parse(d.last_seen) < SHARED_IDLE_MS + SLACK_MS && nowMs - created < SHARED_MAX_MS;
}

export async function listDevices(request, env, member, currentId) {
  const all = new URL(request.url).searchParams.get('all') === '1' && isAdmin(env, member);
  const { results } = await env.DB.prepare(
    `SELECT d.*, m.name AS member_name FROM devices d LEFT JOIN members m ON m.email = d.member
     WHERE d.ended_at IS NULL ${all ? '' : 'AND d.member = ?'} ORDER BY d.last_seen DESC LIMIT 300`,
  ).bind(...(all ? [] : [member])).all();
  const t = Date.now();
  return json({
    all,
    devices: results.filter((d) => deviceActive(d, t)).map((d) => ({
      id: d.id,
      member: d.member,
      name: d.member_name || d.member.split('@')[0],
      trusted: Boolean(d.trusted),
      label: d.label,
      place: d.place,
      since: d.created_at,
      lastSeen: d.last_seen,
      current: d.id === currentId,
    })),
  });
}

async function endMany(env, ids, by, reason) {
  if (!ids.length) return;
  const t = now();
  await env.DB.batch(ids.map((id) => env.DB.prepare('UPDATE devices SET ended_at = ?, ended_by = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL').bind(t, by, reason, id)));
  await kickDevices(env, ids);
}

export async function endDevice(env, member, id) {
  const d = await env.DB.prepare('SELECT id, member, ended_at FROM devices WHERE id = ?').bind(id).first();
  if (!d || (d.member !== member && !isAdmin(env, member))) throw new HttpError(404, 'Device not found.');
  if (!d.ended_at) await endMany(env, [id], member, d.member === member ? 'signed out remotely' : 'signed out by an admin');
  return json({ ok: true });
}

export async function endOtherDevices(env, member, currentId) {
  const { results } = await env.DB.prepare('SELECT id FROM devices WHERE member = ? AND ended_at IS NULL AND id != ?').bind(member, currentId || '').all();
  await endMany(env, results.map((r) => r.id), member, 'signed out everywhere else');
  return json({ ok: true, ended: results.length });
}

// Logging out on this device: its row ends too.
export async function endOnLogout(env, device) {
  if (!device || !env.DB) return;
  await env.DB.prepare("UPDATE devices SET ended_at = ?, ended_by = ?, end_reason = 'logged out' WHERE id = ? AND member = ? AND ended_at IS NULL")
    .bind(now(), device.member, device.id, device.member)
    .run();
}
