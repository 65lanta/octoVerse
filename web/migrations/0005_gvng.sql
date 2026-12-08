-- GVNG: shared chat and boop history.
--
-- audience 'gvng' is visible to OctoGVNG members only; 'everyone' to every
-- signed-in member (guests included). Boop audio is relayed live and never
-- stored: a boop row only records who booped, to whom, and for how long.
CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  member      TEXT NOT NULL,
  audience    TEXT NOT NULL CHECK (audience IN ('gvng', 'everyone')),
  kind        TEXT NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'boop')),
  body        TEXT NOT NULL DEFAULT '',
  beat_id     TEXT REFERENCES beats (id),
  song_id     TEXT REFERENCES songs (id),
  seconds     REAL,
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX messages_created ON messages (created_at);
