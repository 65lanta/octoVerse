-- Parity with the local 2.1.0 library: producer credits, music categories
-- (user overrides; automatic analysis runs in the browser), projects/tapes,
-- a shared manual order, artist profile links, and notes on beats.

PRAGMA defer_foreign_keys = true;

CREATE TABLE projects (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  artist       TEXT,
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  archived_at  TEXT
);
CREATE UNIQUE INDEX projects_name ON projects (lower(name), lower(coalesce(artist, ''))) WHERE archived_at IS NULL;

-- Beats
ALTER TABLE beats ADD COLUMN target_artist TEXT;
ALTER TABLE beats ADD COLUMN additional_producers TEXT NOT NULL DEFAULT '[]';
ALTER TABLE beats ADD COLUMN categories TEXT;
ALTER TABLE beats ADD COLUMN sort_order REAL;
ALTER TABLE beats ADD COLUMN project_id TEXT REFERENCES projects (id);

-- Songs: free-text project becomes a project row.
ALTER TABLE songs ADD COLUMN bpm REAL;
ALTER TABLE songs ADD COLUMN musical_key TEXT;
ALTER TABLE songs ADD COLUMN main_producer TEXT;
ALTER TABLE songs ADD COLUMN additional_producers TEXT NOT NULL DEFAULT '[]';
ALTER TABLE songs ADD COLUMN credits_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE songs ADD COLUMN categories TEXT;
ALTER TABLE songs ADD COLUMN sort_order REAL;
ALTER TABLE songs ADD COLUMN project_id TEXT REFERENCES projects (id);

INSERT INTO projects (id, name, artist, created_by, created_at)
SELECT lower(hex(randomblob(16))), project, artist, 'migration', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM (
  SELECT MIN(trim(project)) AS project, MIN(trim(artist)) AS artist FROM songs
  WHERE trim(coalesce(project, '')) <> ''
  GROUP BY lower(trim(project)), lower(coalesce(trim(artist), ''))
);

UPDATE songs SET project_id = (
  SELECT p.id FROM projects p
  WHERE lower(p.name) = lower(trim(songs.project)) AND lower(coalesce(p.artist, '')) = lower(coalesce(trim(songs.artist), ''))
) WHERE trim(coalesce(project, '')) <> '';

ALTER TABLE songs DROP COLUMN project;

-- Artist profile links (confirmed Apple Music result, Instagram handle).
ALTER TABLE people ADD COLUMN instagram TEXT;
ALTER TABLE people ADD COLUMN apple_music TEXT;

-- Comments can now be on a beat too (the player's "Add note").
CREATE TABLE comments_new (
  id          TEXT PRIMARY KEY,
  song_id     TEXT REFERENCES songs (id),
  beat_id     TEXT REFERENCES beats (id),
  version_id  TEXT REFERENCES versions (id),
  member      TEXT NOT NULL,
  body        TEXT NOT NULL,
  at_seconds  REAL,
  created_at  TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK ((song_id IS NULL) <> (beat_id IS NULL))
);
INSERT INTO comments_new (id, song_id, version_id, member, body, at_seconds, created_at, deleted_at)
SELECT id, song_id, version_id, member, body, at_seconds, created_at, deleted_at FROM comments;
DROP TABLE comments;
ALTER TABLE comments_new RENAME TO comments;
CREATE INDEX comments_song ON comments (song_id, created_at);
CREATE INDEX comments_beat ON comments (beat_id, created_at);
