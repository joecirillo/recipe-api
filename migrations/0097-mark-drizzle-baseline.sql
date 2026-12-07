-- Run once per existing database, before the first `pnpm db:migrate`.
-- Records drizzle/0000_baseline.sql as already applied without running it:
-- the tables it creates already exist. drizzle-orm's migrator runs every
-- migration whose journal "when" is greater than the newest created_at here.
BEGIN;

CREATE SCHEMA IF NOT EXISTS drizzle;

CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);

INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
SELECT '7aa17b12b911d38f3ee2dde6979da82a7b97d667f4c2c3b1dd4ffd6f187bbbd2', 1796605868345
WHERE NOT EXISTS (
  SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1796605868345
);

COMMIT;
