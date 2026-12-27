-- Accounts, sessions and the limit on Gmail connections.

-- One row of settings for the whole service. The operator edits it directly.
CREATE TABLE service (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  signups_open       boolean NOT NULL DEFAULT true,
  -- Google's lifetime limit for unapproved apps. NULL: no limit.
  gmail_places       integer DEFAULT 100 CHECK (gmail_places >= 0),
  -- Never goes down: Google doesn't give places back when someone leaves.
  gmail_places_used  integer NOT NULL DEFAULT 0
);
INSERT INTO service DEFAULT VALUES;

ALTER TABLE users
  ADD COLUMN gmail_place text NOT NULL DEFAULT 'none' CHECK (gmail_place IN ('none', 'held', 'used')),
  ADD COLUMN place_held_until timestamptz;
CREATE INDEX users_held ON users (place_held_until) WHERE gmail_place = 'held';

ALTER TABLE mailboxes
  ADD COLUMN name text NOT NULL DEFAULT '',  -- what the user calls it, usually the address
  ADD COLUMN label_name text,                -- the worker turns this into label_id
  ADD COLUMN source_key bytea,               -- keyed hash of server and username
  -- Goes up when the password or Gmail permission changes, so a worker still
  -- using the old one stops, and its errors don't count against the new one.
  ADD COLUMN secret_version integer NOT NULL DEFAULT 0;

CREATE TABLE sessions (
  token_hash  bytea PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

-- Keys are keyed hashes, never addresses. Losing this table in a crash is fine.
CREATE UNLOGGED TABLE rate_limits (
  key    bytea PRIMARY KEY,
  until  timestamptz NOT NULL,
  count  integer NOT NULL
);

-- Gmail permission waiting to be handed back to Google by a worker, because the
-- api can't unlock it. Outlives the account by about a minute.
CREATE TABLE pending_revocations (
  user_id      uuid PRIMARY KEY,
  google_sub   text NOT NULL,
  sealed       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  next_try_at  timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION release_gmail(who uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO pending_revocations (user_id, google_sub, sealed)
    SELECT u.id, u.google_sub, g.sealed FROM users u JOIN gmail_credentials g ON g.user_id = u.id WHERE u.id = who
    ON CONFLICT (user_id) DO UPDATE SET sealed = excluded.sealed, next_try_at = now();
  DELETE FROM gmail_credentials WHERE user_id = who;
$$;
REVOKE ALL ON FUNCTION release_gmail FROM PUBLIC;
GRANT EXECUTE ON FUNCTION release_gmail TO mailbridge_api;

GRANT SELECT, UPDATE (gmail_places_used) ON service TO mailbridge_api;
GRANT SELECT, INSERT, DELETE ON sessions TO mailbridge_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limits TO mailbridge_api;
GRANT DELETE, SELECT (google_sub) ON pending_revocations TO mailbridge_api;

GRANT UPDATE (source_key) ON mailboxes TO mailbridge_worker;
GRANT SELECT, DELETE, UPDATE (next_try_at) ON pending_revocations TO mailbridge_worker;
