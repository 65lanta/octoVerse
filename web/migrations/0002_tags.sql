-- Curated tags: admins create/rename/delete them; members apply existing ones.

CREATE TABLE tags (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE beat_tags (
  beat_id   TEXT NOT NULL REFERENCES beats (id),
  tag_id    TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  added_by  TEXT,
  added_at  TEXT,
  PRIMARY KEY (beat_id, tag_id)
);
CREATE INDEX beat_tags_tag ON beat_tags (tag_id);

-- Move the free-text tags from 0001 into the new tables.
INSERT INTO tags (id, name, created_by, created_at)
SELECT lower(hex(randomblob(16))), value, 'migration', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM (SELECT DISTINCT lower(trim(j.value)) AS value FROM beats b, json_each(b.tags) j WHERE trim(j.value) <> '');

INSERT OR IGNORE INTO beat_tags (beat_id, tag_id, added_by, added_at)
SELECT b.id, t.id, 'migration', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM beats b, json_each(b.tags) j JOIN tags t ON t.name = lower(trim(j.value));

ALTER TABLE beats DROP COLUMN tags;
