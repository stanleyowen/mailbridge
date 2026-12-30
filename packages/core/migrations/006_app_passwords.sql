-- A second way into Gmail: an app password, for people without one of Google's places.
-- It opens the whole account, so only the courier may read it. The worker, which talks
-- to mail servers that strangers choose, has no right to this table at all.
ALTER TABLE users ADD COLUMN gmail_method text NOT NULL DEFAULT 'oauth' CHECK (gmail_method IN ('oauth', 'app_password'));

CREATE TABLE gmail_app_credentials (
  user_id     uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  sealed      text NOT NULL,          -- locked for the courier's key, not the worker's
  updated_at  timestamptz NOT NULL DEFAULT now(),
  checked_at  timestamptz,            -- NULL until the courier has tried it
  error       text                    -- a short code, never server output
);

DO $$ BEGIN
  CREATE ROLE mailbridge_courier NOLOGIN;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; -- roles are shared by all databases on a server
END $$;
GRANT USAGE ON SCHEMA public TO mailbridge_courier;
GRANT SELECT, UPDATE (checked_at, error) ON gmail_app_credentials TO mailbridge_courier;
GRANT INSERT, DELETE, SELECT (user_id, checked_at, error), UPDATE (sealed, updated_at, checked_at, error) ON gmail_app_credentials TO mailbridge_api;
