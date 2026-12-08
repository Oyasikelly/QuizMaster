-- Fixes the "shared settings" bug: quiz_settings was a hard-coded
-- single-row table (id integer primary key default 1), and both
-- getQuizSettingsFromDB() and the admin Quiz Settings page's save
-- hardcoded id=1 -- every province_admin and super_admin was reading
-- and writing the exact same global row, so one province's real-quiz
-- schedule/toggle silently applied to every other province too.
--
-- Also fixes a second, separate bug this uncovered: the write policy
-- from 20240101000009 only ever allowed is_admin() (the legacy flat
-- 'admin' role), and 20240101000016 deliberately did NOT extend it to
-- scoped roles ("meaningless/confusing until this table is redesigned").
-- Every real admin today is province_admin or super_admin -- none of
-- them have been able to actually write here via RLS; any save that
-- looked successful through the UI was silently affecting zero rows
-- (same regression class as the self-update grant issues elsewhere in
-- this project). This migration is that redesign.
--
-- Ownership model mirrors the already-confirmed content ownership
-- pattern (academic_years/lessons/questions, 20240101000018): each org
-- can have its own row, and a descendant inherits its nearest ancestor's
-- settings via my_ancestor_org_ids() when it has none of its own. The
-- existing single row is reassigned to the Region 70 root (rather than
-- kept as a separate NULL-org special case) -- it was already acting as
-- the de facto global default, and the root is just another real org,
-- so every province/zone/area/parish without its own override keeps
-- inheriting it exactly as before, with no special-case code needed.

update quiz_settings
set org_id = (select id from organizations where level = 'region' limit 1)
where org_id is null;

alter table quiz_settings alter column org_id set not null;

-- id was a fixed single-row key (default 1); let it auto-increment for
-- the new per-org rows admins will create going forward. Conditional
-- because staging and production turned out to have diverged here:
-- staging's id is a plain integer with that fixed default (what the
-- original 20240101000002 migration actually created), but production's
-- is already a real Postgres IDENTITY column -- which already
-- auto-increments on its own and can't have DROP DEFAULT applied to it
-- (errors with "column is an identity column"). Only run the
-- sequence-based fix where it's actually needed.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_name = 'quiz_settings' and column_name = 'id' and is_identity = 'YES'
  ) then
    alter table quiz_settings alter column id drop default;
    create sequence if not exists quiz_settings_id_seq owned by quiz_settings.id;
    perform setval('quiz_settings_id_seq', greatest((select max(id) from quiz_settings), 1));
    alter table quiz_settings alter column id set default nextval('quiz_settings_id_seq');
  end if;
end $$;

-- One settings row per org, so upserts can target { onConflict: "org_id" }.
alter table quiz_settings add constraint quiz_settings_org_id_unique unique (org_id);

drop policy if exists "quiz_settings_select_anyone" on quiz_settings;
drop policy if exists "quiz_settings_write_admin_only" on quiz_settings;

-- Read stays open to anon too (src/components/SelectTime.jsx calls this
-- on /quiz/* pages before a visitor is necessarily logged in -- see
-- 20240101000009's note) but now actually filtered: an anonymous/no-org
-- visitor only ever sees the Region 70 root's row (the ultimate
-- fallback), not every province's settings at once.
create policy "quiz_settings_select" on quiz_settings
    for select
    to anon, authenticated
    using (
        org_id = (select id from organizations where level = 'region' limit 1)
        or is_admin()
        or org_id = any (my_scoped_org_ids())
        or org_id = any (my_ancestor_org_ids())
    );

create policy "quiz_settings_write" on quiz_settings
    for all
    to authenticated
    using (is_admin() or org_id = any (my_scoped_org_ids()))
    with check (is_admin() or org_id = any (my_scoped_org_ids()));

-- The quiz-taking pages (Quiz.jsx/SelectTime.jsx) don't want "every row
-- I'm allowed to see" -- they want the one row that actually applies to
-- the current viewer: their own org's row if it exists, else the
-- nearest ancestor's (province, then region root), same inheritance
-- model as academic_years/lessons/questions. Doing that walk in SQL
-- avoids the client having to re-derive org ancestry just to pick the
-- right row out of several visible ones.
create or replace function my_effective_quiz_settings()
returns setof quiz_settings
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_org_id uuid;
begin
  select org_id into v_org_id from users_profile where id = auth.uid();
  if v_org_id is null then
    v_org_id := (select id from organizations where level = 'region' limit 1);
  end if;

  return query
    select qs.*
    from quiz_settings qs
    where qs.org_id = any (select id from org_ancestor_ids(v_org_id))
    order by (select count(*) from org_ancestor_ids(qs.org_id)) desc
    limit 1;
end;
$$;

grant execute on function my_effective_quiz_settings() to anon, authenticated;
