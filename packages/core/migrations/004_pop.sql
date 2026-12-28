-- Mailboxes fetched over POP. IMAP mailboxes don't use these tables.

-- For display only. The worker goes by the port inside the locked secret.
ALTER TABLE mailboxes ADD COLUMN protocol text NOT NULL DEFAULT 'imap' CHECK (protocol IN ('imap', 'pop'));

-- POP messages have a text ID and no number, so the worker numbers them itself.
CREATE TABLE pop_state (
  mailbox_id   uuid PRIMARY KEY REFERENCES mailboxes ON DELETE CASCADE,
  epoch        bigint NOT NULL,            -- plays the part of UIDVALIDITY
  next_n       bigint NOT NULL,
  -- Of the messages already there when this epoch began, older ones are skipped.
  since        timestamptz,
  since_up_to  bigint NOT NULL
);
CREATE TABLE pop_messages (
  mailbox_id   uuid NOT NULL REFERENCES mailboxes ON DELETE CASCADE,
  uidl_hash    bytea NOT NULL,             -- keyed hash, never the ID itself
  n            bigint NOT NULL,
  gone_since   timestamptz,                -- no longer at the server; forgotten 30 days later
  PRIMARY KEY (mailbox_id, uidl_hash)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON pop_state, pop_messages TO mailbridge_worker;
