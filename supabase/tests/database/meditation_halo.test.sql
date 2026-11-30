-- Disposable local database only; fixtures roll back.
-- a = a01 (10 h, takes a name), b = a02 (59 min), c = a03 (1 h), d = a04 (100 h, sits now), e = a05 (blocked by d).
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

insert into auth.users(id, instance_id, aud, role, email) values
 ('00000000-0000-4000-8000-000000000a01','00000000-0000-0000-0000-000000000000','authenticated','authenticated','halo-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000a02','00000000-0000-0000-0000-000000000000','authenticated','authenticated','halo-b@example.invalid'),
 ('00000000-0000-4000-8000-000000000a03','00000000-0000-0000-0000-000000000000','authenticated','authenticated','halo-c@example.invalid'),
 ('00000000-0000-4000-8000-000000000a04','00000000-0000-0000-0000-000000000000','authenticated','authenticated','halo-d@example.invalid'),
 ('00000000-0000-4000-8000-000000000a05','00000000-0000-0000-0000-000000000000','authenticated','authenticated','halo-e@example.invalid');
insert into public.meditation_days(user_id, day, seconds, sessions, longest_seconds)
select '00000000-0000-4000-8000-000000000a01'::uuid, current_date - g, 12000, 1, 3600 from generate_series(1, 3) g
union all select '00000000-0000-4000-8000-000000000a02'::uuid, current_date - 1, 3540, 1, 3540
union all select '00000000-0000-4000-8000-000000000a03'::uuid, current_date - 1, 3600, 1, 3600
union all select '00000000-0000-4000-8000-000000000a04'::uuid, current_date - g, 14400, 1, 7200 from generate_series(1, 25) g;
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000a04','00000000-0000-4000-8000-000000000a05');
insert into public.meditation_sessions(id, user_id, planned_seconds) values ('00000000-0000-4000-8000-000000000ab4','00000000-0000-4000-8000-000000000a04', 1200);
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user, true) $$;

-- Levels from the total time.
-- The ladder of 0093 (it replaced 0077's three levels).
select is(private.meditation_level(899), 0::smallint, 'under fifteen minutes there is no level');
select is(private.meditation_level(3600), 2::smallint, 'an hour is Thiện tín');
select is(private.meditation_level(36000), 5::smallint, 'ten hours is Sa di');
select is(private.meditation_level(360000), 8::smallint, 'a hundred hours is Thượng tọa');
select pg_temp.as('00000000-0000-4000-8000-000000000a01');
select ok(not exists (select 1 from generate_series(1, 30) g, unnest(public.suggest_dharma_names()) n where substr(n, 7) = any(private.dharma_blocked())),
  'no suggestion is the name of a well-known monk');

set local role anon;
select throws_ok($$ select public.suggest_dharma_names() $$, '42501', null, 'a visitor gets no names');
select throws_ok($$ select public.take_dharma_name('Thích Tâm An') $$, '42501', null, 'nor takes one');
reset role;

-- Suggestions: only from ten hours, three different ones, made of two syllables.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000a02');
select throws_ok($$ select public.suggest_dharma_names() $$, 'P0001', 'not eligible', 'fifty-nine minutes is not yet the time');
select pg_temp.as('00000000-0000-4000-8000-000000000a01');
select is((select count(distinct n) from unnest(public.suggest_dharma_names()) n), 3::bigint, 'three different names are suggested');
select ok((select bool_and(n ~ '^Thích [^ ]+ [^ ]+$') from unnest(public.suggest_dharma_names()) n), 'each is "Thích" and two syllables');

-- A name is made of the app's syllables, is free, and is taken once.
-- A name of one's own since 0095: "Thích" and one to three words of letters.
select throws_ok($$ select public.take_dharma_name('Tâm An') $$, 'P0001', 'invalid dharma name', 'a name must start with Thích');
select throws_ok($$ select public.take_dharma_name('Thích Tâm2 An') $$, 'P0001', 'invalid dharma name', 'only letters');
select throws_ok($$ select public.take_dharma_name('Thích A B C D') $$, 'P0001', 'invalid dharma name', 'three words at most');
select throws_ok($$ select public.take_dharma_name('Thích Minh Tuệ') $$, 'P0001', 'dharma name not allowed', 'the name of a well-known monk is refused');
select throws_ok($$ select public.take_dharma_name('Thích Ca') $$, 'P0001', 'dharma name not allowed', 'and the Buddha''s');
select throws_ok($$ select public.take_dharma_name('Thích Tâm đéo') $$, 'P0001', 'dharma name not allowed', 'and a rude word');
reset role;
select ok(private.dharma_name_problem('Thích Tâm Tâm') is null and private.dharma_name_problem('Thích Nguyên Đức Hải') is null, 'a name the app never suggested is fine');
set local role authenticated;
select is(public.take_dharma_name('  Thích  Tâm   An '), 'Thích Tâm An', 'the chosen name is kept, its spaces tidied');
select throws_ok($$ select public.take_dharma_name('Thích Minh An') $$, 'P0001', 'already named', 'a name is for good');
select throws_ok($$ select public.suggest_dharma_names() $$, 'P0001', 'already named', 'and no more names are suggested');
select pg_temp.as('00000000-0000-4000-8000-000000000a04');
select throws_ok($$ select public.take_dharma_name('Thích Tâm An') $$, 'P0001', 'name taken', 'two people never share a name');
select throws_ok($$ select public.take_dharma_name('Thích tâm an') $$, 'P0001', 'name taken', 'not even in other capitals');
select is(public.take_dharma_name('Thích Hạnh Liên'), 'Thích Hạnh Liên', 'another free name is taken');

-- My level, my name, and the way to the next level.
select pg_temp.as('00000000-0000-4000-8000-000000000a01');
select is((public.get_meditation_profile()->>'level')::integer, 5, 'ten hours shows as Sa di');
select is(public.get_meditation_profile()->>'dharma_name', 'Thích Tâm An', 'with the chosen name');
select is((public.get_meditation_profile()->>'next_level_seconds')::integer, 36000, 'and ten hours to Tỳ kheo');
select pg_temp.as('00000000-0000-4000-8000-000000000a03');
select is((public.get_meditation_profile()->>'next_level_seconds')::integer, 3600, 'an hour is an hour from Quy y Tam bảo');

-- Rooms, the board and the hall carry the level and the name.
select is((select level from public.list_meditation_room(null) where user_id = '00000000-0000-4000-8000-000000000a04'), 8::smallint, 'the room shows the level of who sits');
select is((select dharma_name from public.list_meditation_room(null) where user_id = '00000000-0000-4000-8000-000000000a04'), 'Thích Hạnh Liên', 'and their name');
select is((select dharma_name from public.list_meditation_board('all', 'all') where user_id = '00000000-0000-4000-8000-000000000a01'), 'Thích Tâm An', 'the board shows the name');
select is(jsonb_array_length(public.get_meditation_hall()->'sangha'), 2, 'the hall lists everyone with a name');
select is(public.get_meditation_hall()->'sangha'->0->>'dharma_name', 'Thích Hạnh Liên', 'highest level first');
select pg_temp.as('00000000-0000-4000-8000-000000000a05');
select is((select count(*) from public.list_meditation_room(null) where user_id = '00000000-0000-4000-8000-000000000a04'), 0::bigint, 'a blocked account does not see who blocked them');

-- The end of a sit tells when it reaches a level.
select pg_temp.as('00000000-0000-4000-8000-000000000a02');
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-000000000ab2', 600) $$, 'b starts a sit');
reset role;
update public.meditation_sessions set started_at = now() - interval '80 seconds', last_beat_at = now() - interval '40 seconds' where id = '00000000-0000-4000-8000-000000000ab2';
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000a02');
select is((public.meditation_beat('00000000-0000-4000-8000-000000000ab2', 'focus')->>'credited_seconds')::integer, 40, 'forty seconds are counted');
reset role;
update public.meditation_sessions set last_beat_at = now() - interval '40 seconds' where id = '00000000-0000-4000-8000-000000000ab2';
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000a02');
select is(public.meditation_end('00000000-0000-4000-8000-000000000ab2', 'stopped') - array['credited_seconds', 'planned_seconds', 'completed', 'today_seconds', 'streak', 'rank_before', 'rank_after', 'new_badges'],
  '{"level_before": 1, "level_after": 2, "needs_name": false}'::jsonb, 'the sit that passes an hour says so');

select * from finish();
rollback;
