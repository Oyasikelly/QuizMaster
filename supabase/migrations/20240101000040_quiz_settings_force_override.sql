-- Adds a "force regional override" flag for shared, mandatory events
-- (the annual Regional Quiz ahead of the August Convention, next due
-- 2027 -- previously tracked as a known gap, never built). Without
-- this, the per-org inheritance from 20240101000037 always prefers the
-- MOST SPECIFIC org's own row -- exactly backwards for a one-off event
-- that needs to override everyone's local settings, including a
-- province that happens to already have its own (unrelated) override
-- saved.
--
-- force_override only matters while is_active is also true, and only
-- for the SHALLOWEST (most ancestral) matching row in the viewer's
-- ancestor chain -- so a region-wide forced event beats a province-wide
-- forced one for the same viewer, never the other way around. An org
-- can still only set force_override on its own row (same write policy
-- as everything else here), so a province_admin can force-override
-- their own zones/areas/parishes the same way a super_admin can force-
-- override everyone -- consistent with how admin authority already
-- cascades downward throughout this project, not a special case.
alter table quiz_settings add column if not exists force_override boolean not null default false;

create or replace function my_effective_quiz_settings()
returns setof quiz_settings
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_org_id uuid;
  v_ancestors uuid[];
begin
  select org_id into v_org_id from users_profile where id = auth.uid();
  if v_org_id is null then
    v_org_id := (select id from organizations where level = 'region' limit 1);
  end if;

  v_ancestors := (select array_agg(id) from org_ancestor_ids(v_org_id));

  return query
    select qs.*
    from quiz_settings qs
    where qs.org_id = any (v_ancestors)
      and qs.force_override = true
      and qs.is_active = true
    order by (select count(*) from org_ancestor_ids(qs.org_id)) asc
    limit 1;

  if found then
    return;
  end if;

  return query
    select qs.*
    from quiz_settings qs
    where qs.org_id = any (v_ancestors)
    order by (select count(*) from org_ancestor_ids(qs.org_id)) desc
    limit 1;
end;
$$;
