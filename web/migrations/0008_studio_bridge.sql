-- Studio bridge: the local octoVerse app on the studio Mac reports sessions,
-- deliveries and beat intake here, and answers Octo's studio questions.
-- Only links and metadata: audio stays in pCloud.

CREATE TABLE bridge_status (
  bridge       TEXT PRIMARY KEY,           -- Access service token client id
  name         TEXT,
  app_version  TEXT,
  pro_tools    TEXT,                       -- JSON, as reported by the Mac
  storage      TEXT,                       -- JSON, as reported by the Mac
  last_seen    TEXT NOT NULL
);

CREATE TABLE studio_sessions (
  id           TEXT PRIMARY KEY,
  bridge       TEXT NOT NULL,
  external_id  TEXT NOT NULL,              -- the local app's session id
  song_id      TEXT REFERENCES songs (id),
  beat_id      TEXT REFERENCES beats (id),
  artist       TEXT,
  song_title   TEXT,
  beat_title   TEXT,
  producer     TEXT,
  engineer     TEXT,
  bpm          REAL,
  musical_key  TEXT,
  key_source   TEXT,
  readiness    TEXT,                       -- JSON {ready, sampleRate, bitDepth, issues[]}
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ended', 'delivered')),
  notes        TEXT,
  started_at   TEXT NOT NULL,
  ended_at     TEXT,
  updated_at   TEXT NOT NULL,
  UNIQUE (bridge, external_id)
);
CREATE INDEX studio_sessions_started ON studio_sessions (started_at);

CREATE TABLE studio_session_beats (
  session_id  TEXT NOT NULL REFERENCES studio_sessions (id),
  title       TEXT NOT NULL,
  beat_id     TEXT REFERENCES beats (id),
  action      TEXT NOT NULL CHECK (action IN ('auditioned', 'used')),
  at          TEXT NOT NULL,
  PRIMARY KEY (session_id, title, action)
);

CREATE TABLE studio_deliveries (
  id            TEXT PRIMARY KEY,
  bridge        TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  session_id    TEXT REFERENCES studio_sessions (id),
  song_id       TEXT NOT NULL REFERENCES songs (id),
  version_id    TEXT NOT NULL REFERENCES versions (id),
  kind          TEXT NOT NULL,
  filename      TEXT,
  delivered_at  TEXT NOT NULL,
  UNIQUE (bridge, external_id)
);
CREATE INDEX studio_deliveries_session ON studio_deliveries (session_id);

-- Octo's studio questions, picked up by the Mac on its next heartbeat.
CREATE TABLE studio_requests (
  id           TEXT PRIMARY KEY,
  command      TEXT NOT NULL CHECK (command IN ('storage', 'session', 'wav', 'bounces')),
  asked_by     TEXT NOT NULL,
  asked_at     TEXT NOT NULL,
  answered_at  TEXT,
  answer       TEXT,                       -- JSON {text, items?}
  bridge       TEXT
);
CREATE INDEX studio_requests_open ON studio_requests (answered_at, asked_at);

-- Delivery notices: drafts only. Nothing is sent from here; an admin
-- reviews the text, makes the tracked link and sends it themselves.
CREATE TABLE outbox (
  id           TEXT PRIMARY KEY,
  delivery_id  TEXT REFERENCES studio_deliveries (id),
  person_id    TEXT REFERENCES people (id),
  recipient    TEXT,
  subject      TEXT NOT NULL,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'discarded')),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  handled_by   TEXT
);
CREATE INDEX outbox_status ON outbox (status, created_at);
