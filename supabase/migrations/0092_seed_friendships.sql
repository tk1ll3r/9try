-- Owner's request (2026-11-19): each of the accounts below becomes friends, at once and both ways,
-- with 20 members picked at random. Nobody is told: these rows are written directly, and the only
-- trigger on friendships asks the two apps to reload their friend lists (no notification, no push).
--
-- A pick is someone with no friendship, request or block with that account yet, not suspended, and
-- not kept out of suggestions (private.never_suggested, i.e. @kvie). A name is matched to a username,
-- ignoring case (and spaces, for "chua hihi"), or else to a display name that only one account has.
-- What was added is kept in private.seeded_friendships, so it can be taken back:
--   delete from public.friendships f using private.seeded_friendships s
--   where f.requester_id = s.requester_id and f.addressee_id = s.addressee_id;

create table private.seeded_friendships (
  requester_id uuid not null,
  addressee_id uuid not null,
  seeded_for text not null,
  created_at timestamptz not null default now(),
  primary key (requester_id, addressee_id)
);
revoke all on private.seeded_friendships from public, anon, authenticated;

do $$
declare
  names text[] := array['khoideptrai123', 'quaonluon', 'quaon', 'vodoanhieu2007', 'thanhnhan', 'phucbieber_08', 'giaphuc',
    'chua hihi', 'nhaphuonglet', 'hanzo', 'kha.danghcmut', 'newbiegame24', 'ankocan'];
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
