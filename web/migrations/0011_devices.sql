-- Signed-in devices: one row per device session (see src/session.js).
-- Lets a member see where they are signed in and sign a computer out
-- remotely (e.g. a studio computer they forgot to log out of). Admins can
-- sign out anyone's device.
CREATE TABLE devices (
  id          TEXT PRIMARY KEY,
  member      TEXT NOT NULL,
  trusted     INTEGER NOT NULL DEFAULT 0,
  label       TEXT,
  place       TEXT,
  created_at  TEXT NOT NULL,
  last_seen   TEXT NOT NULL,
  ended_at    TEXT,
  ended_by    TEXT,
  end_reason  TEXT
);
CREATE INDEX devices_member ON devices (member, ended_at);
