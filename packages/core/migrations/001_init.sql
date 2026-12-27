-- Mailbridge schema. Times are timestamptz. No subject, sender or body is ever stored.

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cell_id       smallint NOT NULL DEFAULT 1,
  google_sub    text NOT NULL UNIQUE,
  email         text NOT NULL,
  gmail_state   text NOT NULL DEFAULT 'none' CHECK (gmail_state IN ('none', 'waitlist', 'connected', 'revoked')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gmail_credentials (
  user_id       uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  sealed        text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mailboxes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  -- Fixed group used to spread mailboxes over workers. Never changes.
  shard          smallint NOT NULL GENERATED ALWAYS AS (mod(('x' || left(md5(id::text), 7))::bit(28)::int, 4096)::smallint) STORED,
  label_id       text,
  state          text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'paused', 'needs_password')),
  last_error     text,          -- a short code, never server output
  include_days   smallint NOT NULL DEFAULT 0 CHECK (include_days BETWEEN 0 AND 30),
  uidvalidity    bigint,        -- NULL until the first successful check
  last_uid       bigint NOT NULL DEFAULT 0,
  next_check_at  timestamptz NOT NULL DEFAULT now(),
  checked_at     timestamptz,
  auth_failures  smallint NOT NULL DEFAULT 0,
  failures       integer NOT NULL DEFAULT 0,
  delivered      bigint NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mailboxes_user ON mailboxes (user_id);
CREATE INDEX mailboxes_due ON mailboxes (shard, next_check_at) WHERE state = 'active';

CREATE TABLE mailbox_credentials (
  mailbox_id    uuid PRIMARY KEY REFERENCES mailboxes ON DELETE CASCADE,
  sealed        text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- A worker keeps one row alive. Its shards are free again once that row expires.
CREATE TABLE workers (
  id            uuid PRIMARY KEY,
  expires_at    timestamptz NOT NULL
);

CREATE TABLE shards (
  id            smallint PRIMARY KEY CHECK (id BETWEEN 0 AND 4095),
  owner         uuid REFERENCES workers ON DELETE SET NULL,
  fence         bigint NOT NULL DEFAULT 0   -- goes up on every change of owner
);
CREATE INDEX shards_owner ON shards (owner);
INSERT INTO shards (id) SELECT generate_series(0, 4095);

-- Messages being copied, or waiting for another try. Stays small.
CREATE TABLE inflight (
  mailbox_id    uuid NOT NULL REFERENCES mailboxes ON DELETE CASCADE,
  uidvalidity   bigint NOT NULL,
  uid           bigint NOT NULL,
  message_key   bytea NOT NULL,
  status        text NOT NULL CHECK (status IN ('sending', 'retry', 'failed')),
  attempts      smallint NOT NULL DEFAULT 1,
  next_try_at   timestamptz NOT NULL,
  error         text,
  PRIMARY KEY (mailbox_id, uidvalidity, uid)
);

-- Keyed hashes of recent Message-IDs, so mail is recognised if a server
-- renumbers its mailbox. One partition per day; old ones are dropped.
CREATE TABLE delivered (
  mailbox_id    uuid NOT NULL,
  message_key   bytea NOT NULL,
  day           date NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  PRIMARY KEY (mailbox_id, message_key, day)
) PARTITION BY RANGE (day);

CREATE FUNCTION maintain_delivered(keep_days int DEFAULT 30) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d date; today date := (now() AT TIME ZONE 'utc')::date; t text;
BEGIN
  PERFORM pg_advisory_xact_lock(7301001);
  FOR d IN SELECT today + i FROM generate_series(0, 3) i LOOP
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF delivered FOR VALUES FROM (%L) TO (%L)',
                   'delivered_' || to_char(d, 'YYYYMMDD'), d, d + 1);
  END LOOP;
  FOR t IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
           WHERE i.inhparent = 'delivered'::regclass
             AND c.relname < 'delivered_' || to_char(today - keep_days, 'YYYYMMDD') LOOP
    EXECUTE format('DROP TABLE %I', t);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION maintain_delivered FROM PUBLIC;
SELECT maintain_delivered();

-- Removing a mailbox also removes its hashes (partitioned, so no foreign key).
CREATE FUNCTION forget_mailbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN DELETE FROM delivered WHERE mailbox_id = OLD.id; RETURN OLD; END $$;
CREATE TRIGGER mailboxes_forget AFTER DELETE ON mailboxes FOR EACH ROW EXECUTE FUNCTION forget_mailbox();

-- Separate logins. The api can store locked secrets but cannot read them back.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mailbridge_api') THEN CREATE ROLE mailbridge_api NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mailbridge_worker') THEN CREATE ROLE mailbridge_worker NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO mailbridge_api, mailbridge_worker;

GRANT SELECT, INSERT, UPDATE, DELETE ON users, mailboxes TO mailbridge_api;
GRANT INSERT, DELETE, SELECT (user_id, updated_at), UPDATE (sealed, updated_at) ON gmail_credentials TO mailbridge_api;
GRANT INSERT, DELETE, SELECT (mailbox_id, updated_at), UPDATE (sealed, updated_at) ON mailbox_credentials TO mailbridge_api;
GRANT SELECT (mailbox_id, status, error) ON inflight TO mailbridge_api;

GRANT SELECT ON users, gmail_credentials, mailboxes, mailbox_credentials TO mailbridge_worker;
GRANT UPDATE (gmail_state) ON users TO mailbridge_worker;
GRANT UPDATE (label_id, state, last_error, uidvalidity, last_uid, next_check_at, checked_at, auth_failures, failures, delivered) ON mailboxes TO mailbridge_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON workers, inflight TO mailbridge_worker;
GRANT SELECT, UPDATE ON shards TO mailbridge_worker;
GRANT SELECT, INSERT ON delivered TO mailbridge_worker;
GRANT EXECUTE ON FUNCTION maintain_delivered TO mailbridge_worker;
