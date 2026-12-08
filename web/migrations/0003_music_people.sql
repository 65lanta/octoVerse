-- MUSIC (songs and their versions), PEOPLE (shared directory), likes and comments.
-- Sends and events now point at either a beat or a song version.
-- Audio still lives only in each member's own pCloud/Dropbox.

PRAGMA defer_foreign_keys = true;

CREATE TABLE people (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'organization')),
  name            TEXT NOT NULL,
  roles           TEXT NOT NULL DEFAULT '[]',
  group_key       TEXT NOT NULL,
  producer_group  TEXT,
  parent_id       TEXT,
  emails          TEXT NOT NULL DEFAULT '[]',
  phones          TEXT NOT NULL DEFAULT '[]',
  notes           TEXT,
  -- Everything else from the octoVerse People / ProducerVerse record
  -- (legal name, PRO, IPI, publisher...). Only admins can read it.
  extra           TEXT NOT NULL DEFAULT '{}',
  source          TEXT,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  updated_by      TEXT
);
CREATE INDEX people_group ON people (status, group_key, name);

CREATE TABLE songs (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  artist       TEXT,
  project      TEXT,
  status       TEXT NOT NULL DEFAULT 'demo',
  beat_id      TEXT REFERENCES beats (id),
  notes        TEXT,
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  archived_at  TEXT
);
CREATE INDEX songs_active ON songs (archived_at, updated_at);

CREATE TABLE versions (
  id           TEXT PRIMARY KEY,
  song_id      TEXT NOT NULL REFERENCES songs (id),
  label        TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'mix',
  source_kind  TEXT NOT NULL CHECK (source_kind IN ('dropbox', 'pcloud')),
  source_url   TEXT NOT NULL,
  filename     TEXT,
  notes        TEXT,
  added_by     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  archived_at  TEXT
);
CREATE INDEX versions_song ON versions (song_id, created_at);

CREATE TABLE song_tags (
  song_id   TEXT NOT NULL REFERENCES songs (id),
  tag_id    TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  added_by  TEXT,
  added_at  TEXT,
  PRIMARY KEY (song_id, tag_id)
);
CREATE INDEX song_tags_tag ON song_tags (tag_id);

CREATE TABLE likes (
  item_type   TEXT NOT NULL CHECK (item_type IN ('beat', 'song')),
  item_id     TEXT NOT NULL,
  member      TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (item_type, item_id, member)
);

CREATE TABLE comments (
  id          TEXT PRIMARY KEY,
  song_id     TEXT NOT NULL REFERENCES songs (id),
  version_id  TEXT REFERENCES versions (id),
  member      TEXT NOT NULL,
  body        TEXT NOT NULL,
  at_seconds  REAL,
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX comments_song ON comments (song_id, created_at);

-- Rebuild sends: exactly one of beat_id / version_id, optional person.
CREATE TABLE sends_new (
  id              TEXT PRIMARY KEY,
  token           TEXT NOT NULL UNIQUE,
  beat_id         TEXT REFERENCES beats (id),
  version_id      TEXT REFERENCES versions (id),
  person_id       TEXT REFERENCES people (id),
  recipient       TEXT NOT NULL,
  note            TEXT,
  allow_download  INTEGER NOT NULL DEFAULT 0,
  sent_by         TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  revoked_at      TEXT,
  CHECK ((beat_id IS NULL) <> (version_id IS NULL))
);
INSERT INTO sends_new (id, token, beat_id, recipient, note, allow_download, sent_by, created_at, revoked_at)
SELECT id, token, beat_id, recipient, note, allow_download, sent_by, created_at, revoked_at FROM sends;

-- Keep the event rows aside, drop the child before the parent so no
-- foreign key is ever left dangling, then rebuild events on the new sends.
CREATE TABLE events_backup AS SELECT * FROM events;
DROP TABLE events;
DROP TABLE sends;
ALTER TABLE sends_new RENAME TO sends;

CREATE TABLE events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  beat_id     TEXT REFERENCES beats (id),
  version_id  TEXT REFERENCES versions (id),
  send_id     TEXT REFERENCES sends (id),
  member      TEXT,
  listen_id   TEXT,
  kind        TEXT NOT NULL CHECK (kind IN ('open', 'play', 'progress', 'ended', 'download')),
  position    REAL,
  duration    REAL,
  at          TEXT NOT NULL,
  CHECK ((beat_id IS NULL) <> (version_id IS NULL))
);
INSERT INTO events (id, beat_id, send_id, member, listen_id, kind, position, duration, at)
SELECT id, beat_id, send_id, member, listen_id, kind, position, duration, at FROM events_backup;
DROP TABLE events_backup;

CREATE INDEX sends_beat ON sends (beat_id);
CREATE INDEX sends_version ON sends (version_id);
CREATE INDEX sends_person ON sends (person_id);
CREATE INDEX events_send ON events (send_id, kind);
CREATE INDEX events_beat ON events (beat_id, at);
CREATE INDEX events_version ON events (version_id, at);
CREATE INDEX events_at ON events (at);
