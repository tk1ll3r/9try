-- Keep the crowd accounts out of friend suggestions. They still exist and can be opened by someone who already has the username.
create or replace function private.never_suggested(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(coalesce(p_username, '')) = any (array['kvie'])
      or lower(coalesce(p_username, '')) like 'crowd\_%' escape '\'
$$;
