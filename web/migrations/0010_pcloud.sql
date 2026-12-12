-- pCloud connection (OAuth 2.0, code flow) held by the web server only.
-- One row. The client secret and the access token are AES-GCM encrypted
-- with a key derived from the SESSION_KEY Worker secret; neither is ever
-- sent back to a browser.
CREATE TABLE pcloud_connection (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  client_id      TEXT,
  client_secret  TEXT,
  token          TEXT,
  hostname       TEXT,
  uid            TEXT,
  app_saved_by   TEXT,
  app_saved_at   TEXT,
  connected_by   TEXT,
  connected_at   TEXT
);
