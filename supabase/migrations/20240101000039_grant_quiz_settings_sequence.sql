-- Fixes a real bug caught by testing on staging: 20240101000037 made
-- quiz_settings.id default to nextval('quiz_settings_id_seq'), but a
-- newly created sequence is only usable by its owner until granted --
-- table-level INSERT privilege (already granted, from 20240101000009/19)
-- does not imply sequence USAGE. Every insert from authenticated or
-- service_role was failing with "permission denied for sequence
-- quiz_settings_id_seq".
--
-- Conditional because 20240101000037 only creates this sequence where
-- quiz_settings.id was a plain integer (staging) -- on production,
-- where it's already a Postgres IDENTITY column, that migration skips
-- creating it entirely, since an identity column already has its own
-- built-in sequence that doesn't need this grant.
do $$
begin
  if exists (select 1 from pg_class where relkind = 'S' and relname = 'quiz_settings_id_seq') then
    grant usage, select on sequence quiz_settings_id_seq to authenticated, service_role;
  end if;
end $$;
