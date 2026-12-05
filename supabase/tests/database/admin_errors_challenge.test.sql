-- Disposable local database only; all fixtures roll back.
-- 0122: the admin's health page, the 7-day challenge, and 30 new photos a day.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000000d' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'chal-' || n || '@example.invalid'
from generate_series(1, 3) n;
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-0000000000d1', 'app_admin');
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d3', 'accepted');
insert into public.active_days(user_id, day) values ('00000000-0000-4000-8000-0000000000d2', (now() at time zone 'Asia/Ho_Chi_Minh')::date) on conflict do nothing;
select set_config('test.today', private.challenge_day(now())::text, true);
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000d' || p_user, true) $$;

-- 1. Health, for the admin only.
set local role authenticated;
select pg_temp.as('2');
select throws_ok($$select public.admin_health()$$, 'P0001', 'not allowed', 'an ordinary account cannot read the health page');
select throws_ok($$select * from public.admin_list_client_errors()$$, 'P0001', 'not allowed', 'nor the errors');
select pg_temp.as('1');
select ok((public.admin_health()->>'dau')::integer >= 1, 'the admin sees who was around today');
select is(jsonb_array_length(public.admin_health()->'daily'), 14, 'and the last fourteen days');
select ok((public.admin_health()->>'database_bytes')::bigint > 0, 'and the size of the database');

-- 2. The challenge.
select pg_temp.as('2');
select throws_ok($$select public.admin_start_challenge(current_setting('test.today')::date)$$, 'P0001', 'not allowed', 'only an admin opens a season');
select pg_temp.as('1');
select lives_ok($$select public.admin_start_challenge(current_setting('test.today')::date, 'Thử thách tháng 12')$$, 'the admin opens a season starting today');
select throws_ok($$select public.admin_start_challenge(current_setting('test.today')::date + 3)$$, 'P0001', 'challenge overlaps', 'two seasons never overlap');
reset role;
select is((select count(*)::integer from public.notifications where category = 'challenge' and user_id = '00000000-0000-4000-8000-0000000000d2'), 1, 'whoever was around is told');

-- Bình does both today: a photo and ten minutes of practice.
insert into public.moments(id, owner_id, path, width, height, created_at)
values ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d2/00000000-0000-4000-8000-0000000000e1.jpg', 1080, 1350, now());
insert into public.meditation_days(user_id, day, seconds) values ('00000000-0000-4000-8000-0000000000d2', private.challenge_day(now()), 900)
on conflict (user_id, day) do update set seconds = excluded.seconds;
set local role authenticated;
select pg_temp.as('2');
select is((public.challenge_status()->>'done')::integer, 1, 'a day with a photo and ten minutes counts');
select is(jsonb_array_length(public.challenge_status()->'mine'), 7, 'seven days to fill');
select pg_temp.as('3');
select is((public.challenge_status()->'friends'->0->>'done')::integer, 1, 'a friend sees Bình''s progress');
select is((public.challenge_status()->>'badge')::boolean, false, 'no badge without seven days');

-- 3. Thirty new photos a day.
reset role;
insert into public.media_objects(bucket, path, owner_id, created_at)
select 'moments', '00000000-0000-4000-8000-0000000000d3/' || gen_random_uuid() || '.jpg', '00000000-0000-4000-8000-0000000000d3', now() from generate_series(1, 30);
set local role authenticated;
select pg_temp.as('3');
select throws_ok($$select public.register_media_object('moments', '00000000-0000-4000-8000-0000000000d3/00000000-0000-4000-8000-0000000000f9.jpg')$$, 'P0001', 'daily upload limit', 'the 31st photo of a day is refused');
select lives_ok($$select public.register_media_object('avatars', 'users/00000000-0000-4000-8000-0000000000d3/00000000-0000-4000-8000-0000000000f8.webp')$$, 'a new profile picture still goes');
reset role;

select * from finish();
rollback;
