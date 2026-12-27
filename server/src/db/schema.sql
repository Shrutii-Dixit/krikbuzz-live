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

-- Repair data from the old over-end bug where a wide/no-ball at the start of an
-- over counted as over end. All statements are idempotent and run on startup.

-- 1. Recompute prediction scores from stored balls: completed overs get the real
-- bucket score, ended-innings future overs get 0, unfinished overs go back to NULL.
WITH innings AS (
  SELECT match_id, loop, innings,
         COUNT(*) FILTER (WHERE extra IS NULL)::int AS legal,
         COUNT(*) FILTER (WHERE wicket)::int AS wickets
  FROM balls
  GROUP BY match_id, loop, innings
),
overs AS (
  SELECT match_id, loop, innings, over_number,
         COUNT(*)::int AS balls,
         COUNT(*) FILTER (WHERE extra IS NULL)::int AS legal,
         COALESCE(SUM(runs), 0)::int AS runs
  FROM balls
  GROUP BY match_id, loop, innings, over_number
),
calc AS (
  SELECT p.id,
         CASE
           WHEN o.balls IS NOT NULL
             AND (
               o.legal >= 6
               OR COALESCE(i.legal, 0) >= 120
               OR COALESCE(i.wickets, 0) >= 10
             ) THEN
             CASE
               WHEN p.bucket = CASE
                 WHEN o.runs <= 5 THEN '0-5'
                 WHEN o.runs <= 10 THEN '6-10'
                 ELSE '11+'
               END THEN 10
               WHEN ABS(
                 (CASE p.bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END)
                 - (CASE WHEN o.runs <= 5 THEN 0 WHEN o.runs <= 10 THEN 1 ELSE 2 END)
               ) = 1 THEN 3
               ELSE 0
             END
           WHEN COALESCE(i.legal, 0) >= 120 OR COALESCE(i.wickets, 0) >= 10 THEN 0
           ELSE NULL
         END AS new_score
  FROM predictions p
  LEFT JOIN innings i
    ON i.match_id = p.match_id AND i.loop = p.loop AND i.innings = p.innings
  LEFT JOIN overs o
    ON o.match_id = p.match_id AND o.loop = p.loop AND o.innings = p.innings
   AND o.over_number = p.over_number
)
UPDATE predictions p
SET score = calc.new_score
FROM calc
WHERE p.id = calc.id
  AND p.score IS DISTINCT FROM calc.new_score;

-- 2. Delete cached commentary rows that do not belong to a real over end
-- (a legal sixth ball, 120 legal balls, or the wicket that ends the innings).
WITH ordered AS (
  SELECT b.match_id, b.loop, b.innings, b.over_number, b.ball_number,
         b.extra,
         COUNT(*) FILTER (WHERE b.extra IS NULL) OVER (
           PARTITION BY b.match_id, b.loop, b.innings
           ORDER BY b.seq
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         )::int AS legal_after,
         COUNT(*) FILTER (WHERE b.wicket) OVER (
           PARTITION BY b.match_id, b.loop, b.innings
           ORDER BY b.seq
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         )::int AS wickets_after
  FROM balls b
),
valid_over_ends AS (
  SELECT DISTINCT match_id, loop, innings, over_number, ball_number
  FROM ordered
  WHERE (extra IS NULL AND legal_after > 0 AND legal_after % 6 = 0)
     OR legal_after >= 120
     OR wickets_after >= 10
)
DELETE FROM commentary_cache c
WHERE NOT EXISTS (
  SELECT 1
  FROM valid_over_ends v
  WHERE v.match_id = c.match_id
    AND v.loop = c.loop
    AND v.innings = c.innings
    AND v.over_number = c.over_number
    AND v.ball_number = c.ball_number
);

-- 3. Fix the old "sixs" template typo already stored in cached commentary.
UPDATE commentary_cache
SET text = regexp_replace(text, 'sixs', 'sixes', 'gi')
WHERE text ILIKE '%sixs%';
