-- After a session: one review of everything going out, then one confirm.
-- outbox rows are now also written per recipient when a session is sent.
ALTER TABLE outbox ADD COLUMN session_id TEXT REFERENCES studio_sessions (id);
ALTER TABLE outbox ADD COLUMN channel TEXT;
ALTER TABLE outbox ADD COLUMN links TEXT;
ALTER TABLE studio_sessions ADD COLUMN sent_at TEXT;
ALTER TABLE studio_sessions ADD COLUMN sent_by TEXT;
CREATE INDEX outbox_session ON outbox (session_id);

-- Boop: every boop now also leaves a voice note in the chat.
-- max_plays: how many times each listener may play it (NULL = forever).
-- The audio is kept for 30 days at most, then deleted.
ALTER TABLE messages ADD COLUMN max_plays INTEGER;
CREATE TABLE voice_notes (
  message_id  TEXT PRIMARY KEY REFERENCES messages (id),
  mime        TEXT NOT NULL,
  audio       BLOB NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX voice_notes_created ON voice_notes (created_at);
CREATE TABLE voice_plays (
  message_id  TEXT NOT NULL,
  member      TEXT NOT NULL,
  plays       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (message_id, member)
);

-- "In session": incoming boops are muted and wait as voice notes.
ALTER TABLE members ADD COLUMN busy_until TEXT;
