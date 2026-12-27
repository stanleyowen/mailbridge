-- Alerts and backups.

CREATE TABLE alerts (
  key      text PRIMARY KEY,
  since    timestamptz NOT NULL DEFAULT now(),
  sent_at  timestamptz
);
CREATE TABLE backups (
  finished_at  timestamptz PRIMARY KEY DEFAULT now(),
  bytes        bigint NOT NULL
);

-- Sees states and times, never secrets. Emails only to find the operator's own account.
DO $$ BEGIN
  CREATE ROLE mailbridge_monitor NOLOGIN;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; -- roles are shared by all databases on a server
END $$;
GRANT USAGE ON SCHEMA public TO mailbridge_monitor;
GRANT SELECT (id, email, gmail_state) ON users TO mailbridge_monitor;
GRANT SELECT (user_id, updated_at) ON gmail_credentials TO mailbridge_monitor;
GRANT SELECT (id, user_id, state, label_name, created_at, checked_at, next_check_at) ON mailboxes TO mailbridge_monitor;
GRANT SELECT (mailbox_id, status) ON inflight TO mailbridge_monitor;
GRANT SELECT (expires_at) ON workers TO mailbridge_monitor, mailbridge_api;
GRANT SELECT ON backups TO mailbridge_monitor;
GRANT SELECT, INSERT, UPDATE, DELETE ON alerts TO mailbridge_monitor;
