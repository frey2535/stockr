-- Consume a password reset token exactly once and revoke every existing
-- session for that user in the same database transaction.
create or replace function stockr_consume_password_reset(
  p_token_lookup text,
  p_password_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  reset_user_id text;
begin
  if nullif(trim(p_token_lookup), '') is null
     or nullif(trim(p_password_hash), '') is null then
    return false;
  end if;

  select user_id
    into reset_user_id
    from stockr_password_resets
   where token_lookup = p_token_lookup
     and expires_at > clock_timestamp()
   for update;

  if reset_user_id is null then
    return false;
  end if;

  update stockr_users
     set password_hash = p_password_hash
   where id = reset_user_id;

  if not found then
    raise exception 'Password reset account no longer exists.';
  end if;

  delete from stockr_password_resets
   where user_id = reset_user_id;

  delete from stockr_sessions
   where user_id = reset_user_id;

  return true;
end;
$$;

revoke all on function stockr_consume_password_reset(text, text) from public;
grant execute on function stockr_consume_password_reset(text, text) to service_role;

notify pgrst, 'reload schema';
