-- Adds a max-failed-login-attempts lockout. Nothing tracked failed
-- logins before this; an account could be brute-forced indefinitely.
--
-- 5 failed attempts -> locked for 15 minutes. These two are the only
-- "policy" numbers here; change them in record_failed_login() below if
-- a different threshold/duration is wanted later.
--
-- The three functions below are callable by `anon` specifically because
-- the person isn't authenticated yet at the point they're needed (before
-- and immediately after a signInWithPassword call) -- same reasoning as
-- quiz_settings' anon-readable policy elsewhere in this project. Lookup
-- is by email, which is an inherent (and accepted) account-enumeration
-- tradeoff of a client-checkable lockout; responses stay minimal
-- (locked/retry_after/attempts_remaining only, never attempt counts on
-- the plain lock-check) to limit what that actually leaks.
alter table users_profile add column if not exists failed_login_attempts integer not null default 0;
alter table users_profile add column if not exists locked_until timestamptz;

create or replace function check_login_lock(p_email text)
returns table (locked boolean, retry_after timestamptz)
language sql
security definer
set search_path = public
stable
as $$
  select
    (locked_until is not null and locked_until > now()) as locked,
    locked_until as retry_after
  from users_profile
  where email = p_email;
$$;

grant execute on function check_login_lock(text) to anon, authenticated;

create or replace function record_failed_login(p_email text)
returns table (locked boolean, retry_after timestamptz, attempts_remaining int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_attempts int;
  v_locked_until timestamptz;
  v_max_attempts constant int := 5;
  v_lockout_minutes constant int := 15;
begin
  select id, failed_login_attempts, locked_until
    into v_id, v_attempts, v_locked_until
  from users_profile
  where email = p_email;

  if v_id is null then
    -- Unknown email: don't reveal that via a different response shape
    -- (anti-enumeration) -- behave exactly like a fresh first failure.
    return query select false, null::timestamptz, v_max_attempts - 1;
    return;
  end if;

  -- A previous lock that's already expired starts the count over,
  -- rather than instantly re-locking on the very next failure.
  if v_locked_until is not null and v_locked_until <= now() then
    v_attempts := 0;
  end if;

  v_attempts := v_attempts + 1;

  if v_attempts >= v_max_attempts then
    v_locked_until := now() + make_interval(mins => v_lockout_minutes);
    update users_profile
      set failed_login_attempts = v_attempts, locked_until = v_locked_until
      where id = v_id;
    return query select true, v_locked_until, 0;
  else
    update users_profile
      set failed_login_attempts = v_attempts, locked_until = null
      where id = v_id;
    return query select false, null::timestamptz, v_max_attempts - v_attempts;
  end if;
end;
$$;

grant execute on function record_failed_login(text) to anon, authenticated;

-- Called right after a successful signInWithPassword -- the caller IS
-- authenticated by then, so this doesn't need the anon grant, but still
-- needs SECURITY DEFINER: failed_login_attempts/locked_until were never
-- added to the self-update column grant (20240101000020), and extending
-- that grant to a column a client could also set to an arbitrary value
-- is worse than a function that can only ever reset it to zero/null.
create or replace function reset_failed_login()
returns void
language sql
security definer
set search_path = public
as $$
  update users_profile
    set failed_login_attempts = 0, locked_until = null
    where id = auth.uid();
$$;

grant execute on function reset_failed_login() to authenticated;
