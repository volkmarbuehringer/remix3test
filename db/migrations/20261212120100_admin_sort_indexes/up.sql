-- Whitelisted-sort indexes for the admin grids (WP3, 2026-12-12 re-review).
-- Each column below is reachable from a grid's ORDER BY whitelist but had only
-- a trigram (GIN) index or none, so a sort fell back to a seq scan + sort. A
-- btree serves the ordered LIMIT page directly. users.email is omitted: its
-- UNIQUE constraint already provides a btree. users.disabled_at backs the
-- enabled/disabled status filter, not a sort.
CREATE INDEX IF NOT EXISTS users_name_idx ON users (name);
CREATE INDEX IF NOT EXISTS users_role_idx ON users (role);
CREATE INDEX IF NOT EXISTS users_created_at_idx ON users (created_at);
CREATE INDEX IF NOT EXISTS users_disabled_at_idx ON users (disabled_at);

CREATE INDEX IF NOT EXISTS uploads_filename_idx ON uploads (filename);
CREATE INDEX IF NOT EXISTS uploads_mime_type_idx ON uploads (mime_type);
CREATE INDEX IF NOT EXISTS uploads_size_idx ON uploads (size);

CREATE INDEX IF NOT EXISTS webhook_requests_hermes_status_idx ON webhook_requests (hermes_status);
