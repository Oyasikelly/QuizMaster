-- Fixes a real bug caught by testing on staging: 20240101000037 made
-- quiz_settings.id default to nextval('quiz_settings_id_seq'), but a
-- newly created sequence is only usable by its owner until granted --
-- table-level INSERT privilege (already granted, from 20240101000009/19)
-- does not imply sequence USAGE. Every insert from authenticated or
-- service_role was failing with "permission denied for sequence
-- quiz_settings_id_seq".
grant usage, select on sequence quiz_settings_id_seq to authenticated, service_role;
