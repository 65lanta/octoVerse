-- octoVerse web: metadata only. Audio files stay in each member's own pCloud/Dropbox.

CREATE TABLE members (
  email       TEXT PRIMARY KEY,
  name        TEXT,
  first_seen  TEXT NOT NULL,
  last_seen   TEXT NOT NULL
);

CREATE TABLE beats (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  producer     TEXT,
  bpm          REAL,
  musical_key  TEXT,
  tags         TEXT NOT NULL DEFAULT '[]',
  notes        TEXT,
  source_kind  TEXT NOT NULL CHECK (source_kind IN ('dropbox', 'pcloud')),
  source_url   TEXT NOT NULL,
  filename     TEXT,
  added_by     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  archived_at  TEXT
);
CREATE INDEX beats_active ON beats (archived_at, created_at);

CREATE TABLE sends (
  id              TEXT PRIMARY KEY,
  token           TEXT NOT NULL UNIQUE,
  beat_id         TEXT NOT NULL REFERENCES beats (id),
  recipient       TEXT NOT NULL,
  note            TEXT,
  allow_download  INTEGER NOT NULL DEFAULT 0,
  sent_by         TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  revoked_at      TEXT
);
CREATE INDEX sends_beat ON sends (beat_id);

-- One row per listener action. send_id is set for recipients of a link,
-- member is set when a GVNG member plays from the library.
CREATE TABLE events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  beat_id    TEXT NOT NULL REFERENCES beats (id),
  send_id    TEXT REFERENCES sends (id),
  member     TEXT,
  listen_id  TEXT,
  kind       TEXT NOT NULL CHECK (kind IN ('open', 'play', 'progress', 'ended', 'download')),
  position   REAL,
  duration   REAL,
  at         TEXT NOT NULL
);
CREATE INDEX events_send ON events (send_id, kind);
CREATE INDEX events_beat ON events (beat_id, at);
CREATE INDEX events_at ON events (at);
