-- PEOPLE parity with the local app: primary contact, typed relationships,
-- versioned directory backups.

ALTER TABLE people ADD COLUMN primary_contact TEXT;

-- Typed links between directory entries. parent_id stays the main
-- label / company shown in lists; everything else lives here.
CREATE TABLE relationships (
  id          TEXT PRIMARY KEY,
  from_id     TEXT NOT NULL REFERENCES people (id),
  to_id       TEXT NOT NULL REFERENCES people (id),
  type        TEXT NOT NULL,
  note        TEXT,
  created_at  TEXT NOT NULL,
  created_by  TEXT,
  UNIQUE (from_id, to_id, type),
  CHECK (from_id <> to_id)
);
CREATE INDEX relationships_to ON relationships (to_id);

-- A full copy of the directory (OCTOVERSE_PEOPLE_V2 JSON), taken by hand,
-- before every import and before every restore. Split in parts to stay
-- under D1's row size limit. Admin-only: it includes the private fields.
CREATE TABLE people_backups (
  id          TEXT PRIMARY KEY,
  reason      TEXT NOT NULL,
  people      INTEGER NOT NULL,
  bytes       INTEGER NOT NULL,
  created_by  TEXT,
  created_at  TEXT NOT NULL
);
CREATE TABLE people_backup_parts (
  backup_id  TEXT NOT NULL REFERENCES people_backups (id) ON DELETE CASCADE,
  part       INTEGER NOT NULL,
  data       TEXT NOT NULL,
  PRIMARY KEY (backup_id, part)
);
