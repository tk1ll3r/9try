-- Keep the app's capability based navigation in sync with CryptoTrust role changes.
-- Existing feature_grants already publish a private "features" event; admin_roles did not.

create or replace function private.emit_admin_role_feature_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.emit(old.user_id, 'features');
    return old;
  end if;

  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    perform private.emit(old.user_id, 'features');
  end if;
  perform private.emit(new.user_id, 'features');
  return new;
end
$$;

revoke all on function private.emit_admin_role_feature_change() from public, anon, authenticated;

drop trigger if exists admin_roles_emit_features on public.admin_roles;
create trigger admin_roles_emit_features
after insert or update or delete on public.admin_roles
for each row execute function private.emit_admin_role_feature_change();

-- Refresh any still-open app session after this migration is installed.
do $$
declare
  account record;
begin
  for account in
    select distinct user_id from public.admin_roles where role = 'crypto_admin'
  loop
    perform private.emit(account.user_id, 'features');
  end loop;
end
$$;
