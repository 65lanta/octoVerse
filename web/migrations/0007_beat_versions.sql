-- Beat versions, as in the local app: the beat's own link is the Original,
-- alternate bounces (Alt 1, Alt 2, …) live here. Only links: the audio stays
-- in Dropbox / pCloud.
CREATE TABLE beat_versions (
  id           TEXT PRIMARY KEY,
  beat_id      TEXT NOT NULL REFERENCES beats (id),
  label        TEXT NOT NULL,
  source_kind  TEXT NOT NULL CHECK (source_kind IN ('dropbox', 'pcloud')),
  source_url   TEXT NOT NULL,
  filename     TEXT,
  notes        TEXT,
  added_by     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  archived_at  TEXT
);
CREATE INDEX beat_versions_beat ON beat_versions (beat_id, created_at);

-- A send or event for an alternate keeps beat_id (so per-beat counts still
-- add up) and also names the alternate. NULL means the Original.
ALTER TABLE sends ADD COLUMN beat_version_id TEXT REFERENCES beat_versions (id);
ALTER TABLE events ADD COLUMN beat_version_id TEXT REFERENCES beat_versions (id);
CREATE INDEX sends_beat_version ON sends (beat_version_id);
