-- The rest of 0092's list (owner, 2026-11-19). Four of its names matched no username: the owner confirmed
-- thanhnhan = @nhaan_tha2nh, kha.danghcmut = @toilatuankha and vodoanhieu2007 = @vdh014; "hanzo" has no account.
-- The same rules as 0092: 20 members at random, accepted at once, nobody told, kept in private.seeded_friendships.

do $$
declare
  names text[] := array['nhaan_tha2nh', 'toilatuankha', 'vdh014'];
  wanted text;
  who uuid;
  added integer;
  missing text[] := '{}';
begin
  foreach wanted in array names loop
    who := null;
    select p.id into who from public.profiles p
    where lower(p.username) in (lower(trim(wanted)), lower(replace(wanted, ' ', '')))
    limit 1;
    if who is null then
      select (array_agg(p.id))[1] into who from public.profiles p
      where lower(trim(p.display_name)) = lower(trim(wanted))
      having count(*) = 1;
    end if;
    if who is null then
      missing := missing || wanted;
      continue;
    end if;

    with picked as (
      select p.id from public.profiles p
      where p.id <> who
        and not private.never_suggested(p.username)
        and not exists(select 1 from public.friendships f
                       where (f.requester_id = who and f.addressee_id = p.id) or (f.requester_id = p.id and f.addressee_id = who))
        and not private.is_blocked_between(who, p.id)
        and not exists(select 1 from auth.users u where u.id = p.id and u.banned_until is not null and u.banned_until > now())
      order by random()
      limit 20
    ), made as (
      insert into public.friendships(requester_id, addressee_id, status, created_at, responded_at)
      select who, picked.id, 'accepted', now(), now() from picked
      returning requester_id, addressee_id
    )
    insert into private.seeded_friendships(requester_id, addressee_id, seeded_for)
    select made.requester_id, made.addressee_id, wanted from made;
    get diagnostics added = row_count;
    raise notice '%: % new friends', wanted, added;
  end loop;
  if cardinality(missing) > 0 then
    raise notice 'not found, nothing added for: %', array_to_string(missing, ', ');
  end if;
end $$;
