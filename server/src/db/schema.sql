-- Plain SQL schema, applied on server startup. Safe to run repeatedly.
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  current_loop INTEGER NOT NULL DEFAULT 1 CHECK (current_loop >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balls (
  seq BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop INTEGER NOT NULL CHECK (loop >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  ball_number INTEGER NOT NULL CHECK (ball_number >= 1),
  runs INTEGER NOT NULL DEFAULT 0 CHECK (runs >= 0),
  extra TEXT CHECK (extra IN ('wide', 'no_ball')),
  wicket BOOLEAN NOT NULL DEFAULT FALSE,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS balls_match_seq_idx ON balls (match_id, seq);
CREATE INDEX IF NOT EXISTS balls_match_loop_idx ON balls (match_id, loop);

-- Short lease so only one server instance runs the simulator during deploy overlaps.
-- A table lease works through Neon's pooled connections (session advisory locks do not).
CREATE TABLE IF NOT EXISTS simulator_locks (
  match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  holder TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS predictions (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop INTEGER NOT NULL CHECK (loop >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  score INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, match_id, loop, innings, over_number)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS chat_messages_match_created_idx ON chat_messages (match_id, created_at);
CREATE INDEX IF NOT EXISTS chat_messages_match_id_idx ON chat_messages (match_id, id);

CREATE TABLE IF NOT EXISTS commentary_cache (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop INTEGER NOT NULL DEFAULT 1 CHECK (loop >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  ball_number INTEGER NOT NULL CHECK (ball_number >= 1),
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Older databases (Phase 2) lack loop and have a unique constraint without it.
ALTER TABLE commentary_cache ADD COLUMN IF NOT EXISTS loop INTEGER NOT NULL DEFAULT 1 CHECK (loop >= 1);

DO $$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'commentary_cache'
      AND con.contype = 'u'
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(con.conkey) AS cols(attnum)
        JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = cols.attnum
        WHERE att.attname = 'loop'
      )
  LOOP
    EXECUTE format('ALTER TABLE commentary_cache DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS commentary_cache_loop_key
  ON commentary_cache (match_id, loop, innings, over_number, ball_number);
