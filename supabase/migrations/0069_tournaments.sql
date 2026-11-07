-- Shared results and one vote per signed-in Gnouht account for the Cỏ May 2026 sports schedule.

create function private.valid_tournament_match_id(p_match_id text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_match_id ~ '^(bd-ms-([1-9]|1[0-9]|2[0-8])|bd-ws-([1-9]|1[0-9]|2[01])|bd-md-([1-9]|1[0-8])|bd-wd-([1-9]|1[0-5])|bd-xd-([1-9]|1[0-3])|tt-men-([1-9]|1[0-9]|2[0-5])|tt-women-([1-9]|1[0-4]))$', false)
$$;

create table public.tournament_match_results (
  match_id text primary key check (private.valid_tournament_match_id(match_id)),
  score text not null default '' check (length(score) <= 40),
  winner text check (winner in ('a', 'b')),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.tournament_match_votes (
  match_id text not null check (private.valid_tournament_match_id(match_id)),
  user_id uuid not null references public.profiles(id) on delete cascade,
  pick text not null check (pick in ('a', 'b')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (match_id, user_id)
);
create index tournament_votes_by_match on public.tournament_match_votes(match_id);

alter table public.tournament_match_results enable row level security;
alter table public.tournament_match_votes enable row level security;
revoke all on public.tournament_match_results, public.tournament_match_votes from public, anon, authenticated;

create function public.get_tournament_state()
returns table(
  match_id text,
  score text,
  winner text,
  updated_at timestamptz,
  votes_a bigint,
  votes_b bigint,
  my_vote text
)
language sql stable security definer set search_path = '' as $$
  with vote_counts as (
    select v.match_id,
      count(*) filter (where v.pick = 'a') as votes_a,
      count(*) filter (where v.pick = 'b') as votes_b
    from public.tournament_match_votes v
    group by v.match_id
  ), keys as (
    select r.match_id from public.tournament_match_results r
    union
    select v.match_id from public.tournament_match_votes v
  )
  select k.match_id, coalesce(r.score, ''), r.winner, r.updated_at,
    coalesce(c.votes_a, 0), coalesce(c.votes_b, 0), mine.pick
  from keys k
  left join public.tournament_match_results r on r.match_id = k.match_id
  left join vote_counts c on c.match_id = k.match_id
  left join public.tournament_match_votes mine on mine.match_id = k.match_id and mine.user_id = (select auth.uid())
  where (select auth.uid()) is not null
$$;

create function public.save_tournament_result(p_match_id text, p_score text, p_winner text, p_descendant_match_ids text[] default '{}'::text[])
returns void
language plpgsql security definer set search_path = '' as $$
declare
  cleaned_score text := left(trim(coalesce(p_score, '')), 40);
  me uuid := (select auth.uid());
  previous_winner text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  if p_winner is not null and p_winner not in ('a', 'b') then raise exception 'invalid winner'; end if;
  if p_winner is null and cleaned_score <> '' then raise exception 'clear the score with the result'; end if;
  if cardinality(coalesce(p_descendant_match_ids, '{}'::text[])) > 50
    or p_match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]))
    or exists (
      select 1 from unnest(coalesce(p_descendant_match_ids, '{}'::text[])) as child(match_id)
      where not private.valid_tournament_match_id(child.match_id)
        or regexp_replace(child.match_id, '-[0-9]+$', '') <> regexp_replace(p_match_id, '-[0-9]+$', '')
    ) then
    raise exception 'invalid downstream matches';
  end if;

  select r.winner into previous_winner from public.tournament_match_results r where r.match_id = p_match_id;
  if previous_winner is distinct from p_winner then
    delete from public.tournament_match_votes where match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]));
    delete from public.tournament_match_results where match_id = any(coalesce(p_descendant_match_ids, '{}'::text[]));
  end if;

  if p_winner is null then
    delete from public.tournament_match_results where match_id = p_match_id;
  else
    insert into public.tournament_match_results(match_id, score, winner, updated_by, updated_at)
    values (p_match_id, cleaned_score, p_winner, me, now())
    on conflict (match_id) do update
      set score = excluded.score, winner = excluded.winner, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

create function public.vote_tournament_match(p_match_id text, p_pick text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not private.valid_tournament_match_id(p_match_id) then raise exception 'invalid match'; end if;
  if p_pick not in ('a', 'b') then raise exception 'invalid vote'; end if;
  if exists(select 1 from public.tournament_match_results r where r.match_id = p_match_id and r.winner is not null) then
    raise exception 'voting is closed';
  end if;

  insert into public.tournament_match_votes(match_id, user_id, pick)
  values (p_match_id, me, p_pick)
  on conflict (match_id, user_id) do update set pick = excluded.pick, updated_at = now();
  perform realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true);
end $$;

revoke all on function public.get_tournament_state() from public, anon;
revoke all on function public.save_tournament_result(text, text, text, text[]) from public, anon;
revoke all on function public.vote_tournament_match(text, text) from public, anon;
grant execute on function public.get_tournament_state() to authenticated;
grant execute on function public.save_tournament_result(text, text, text, text[]) to authenticated;
grant execute on function public.vote_tournament_match(text, text) to authenticated;

-- Open tournament pages listen on the private topic "tournaments". Only the database writes to it
-- (there is no insert policy), so a visitor with the public key can neither listen nor send fake updates.
do $$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "signed-in people hear tournament updates" on realtime.messages;
    create policy "signed-in people hear tournament updates" on realtime.messages
      for select to authenticated using ((select realtime.topic()) = 'tournaments');
  end if;
end $$;
