-- A small copy of the person's Google picture, so their browser never has to ask Google for it.
-- Its own table, because the worker may read all of users and has no use for this.
CREATE TABLE pictures (
  user_id  uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  type     text NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  image    bytea NOT NULL CHECK (octet_length(image) <= 65536)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON pictures TO mailbridge_api;
