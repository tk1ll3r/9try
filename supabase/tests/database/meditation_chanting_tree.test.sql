-- Disposable local database only; fixtures roll back.
-- b01 = a (level 0, 3-day moment streak, friend of b & e)
-- b02 = b (level 3 Phật tử, online & shares presence with friends)
-- b03 = c (level 5 Sa di, online session but presence = 'nobody')
-- b04 = d (level 8 Thượng tọa, Thích Minh Đạo, blocks f)
-- b05 = e (level 0, online & shares presence with friends)
-- b06 = f (blocked by d)
begin;
create extension if not exists pgtap with schema extensions;
select plan(49);

insert into auth.users(id, instance_id, aud, role, email) values
 ('00000000-0000-4000-8000-000000000b01','00000000-0000-0000-0000-000000000000','authenticated','authenticated','chant-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000b02','00000000-0000-0000-0000-000000000000','authenticated','authenticated','chant-b@example.invalid'),
 ('00000000-0000-4000-8000-000000000b03','00000000-0000-0000-0000-000000000000','authenticated','authenticated','chant-c@example.invalid'),
 ('00000000-0000-4000-8000-000000000b04','00000000-0000-0000-0000-000000000000','authenticated','authenticated','chant-d@example.invalid'),
 ('00000000-0000-4000-8000-000000000b05','00000000-0000-0000-0000-000000000000','authenticated','authenticated','chant-e@example.invalid'),
 ('00000000-0000-4000-8000-000000000b06','00000000-0000-0000-0000-000000000000','authenticated','authenticated','chant-f@example.invalid');

update public.profiles set display_name = 'An' where id = '00000000-0000-4000-8000-000000000b01';
update public.profiles set display_name = 'Bình' where id = '00000000-0000-4000-8000-000000000b02';
update public.profiles set display_name = 'Chi' where id = '00000000-0000-4000-8000-000000000b03';
update public.profiles set display_name = 'Dũng' where id = '00000000-0000-4000-8000-000000000b04';
update public.profiles set display_name = 'Em' where id = '00000000-0000-4000-8000-000000000b05';

insert into public.friendships(requester_id, addressee_id, status) values
 ('00000000-0000-4000-8000-000000000b01','00000000-0000-4000-8000-000000000b02','accepted'),
 ('00000000-0000-4000-8000-000000000b01','00000000-0000-4000-8000-000000000b05','accepted'),
 ('00000000-0000-4000-8000-000000000b01','00000000-0000-4000-8000-000000000b03','accepted');
insert into public.blocks(blocker_id, blocked_id) values
 ('00000000-0000-4000-8000-000000000b04','00000000-0000-4000-8000-000000000b06');

-- Seed meditation levels: b = 2h (level 3), c = 10h (level 5), d = 100h (level 8).
insert into public.meditation_days(user_id, day, seconds, sessions, longest_seconds) values
 ('00000000-0000-4000-8000-000000000b02', current_date - 10, 7200, 2, 3600),
 ('00000000-0000-4000-8000-000000000b03', current_date - 10, 36000, 5, 7200),
 ('00000000-0000-4000-8000-000000000b04', current_date - 10, 360000, 50, 7200);
insert into public.meditation_dharma_names(user_id, name) values
 ('00000000-0000-4000-8000-000000000b04', 'Thích Minh Đạo');

-- Seed 3-day posting streak for a.
insert into public.moment_post_days(owner_id, post_day) values
 ('00000000-0000-4000-8000-000000000b01', current_date - 2),
 ('00000000-0000-4000-8000-000000000b01', current_date - 1),
 ('00000000-0000-4000-8000-000000000b01', current_date);

-- Seed presence: b & e share with friends and are active; c has presence 'nobody' (even with a row, must stay hidden).
insert into public.presence_settings(user_id, audience) values
 ('00000000-0000-4000-8000-000000000b02', 'friends'),
 ('00000000-0000-4000-8000-000000000b05', 'friends'),
 ('00000000-0000-4000-8000-000000000b03', 'nobody');
insert into public.presence_sessions(user_id, session_id, seen_at, ended) values
 ('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000c02', now(), false),
 ('00000000-0000-4000-8000-000000000b05', '00000000-0000-4000-8000-000000000c05', now(), false),
 ('00000000-0000-4000-8000-000000000b03', '00000000-0000-4000-8000-000000000c03', now(), false);

delete from realtime.messages;
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user, true) $$;

-- 1. Anon is denied on all new RPCs (6).
set local role anon;
select throws_ok($$ select * from public.list_sanctuary_seats(null) $$, '42501', null, 'anon cannot list sanctuary seats');
select throws_ok($$ select public.meditation_ring_bell(null) $$, '42501', null, 'anon cannot ring sanctuary bell');
select throws_ok($$ select public.get_bodhi_tree(20) $$, '42501', null, 'anon cannot read bodhi tree');
select throws_ok($$ select public.hang_bodhi_wish('Bình an') $$, '42501', null, 'anon cannot hang a wish');
select throws_ok($$ select public.toggle_bodhi_blessing('00000000-0000-4000-8000-000000000001') $$, '42501', null, 'anon cannot bless a wish');
select throws_ok($$ select public.remove_bodhi_wish('00000000-0000-4000-8000-000000000001') $$, '42501', null, 'anon cannot remove a wish');
reset role;

-- 2. Chanting session + beads (7).
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000b04');
select throws_ok($$ select public.meditation_start('00000000-0000-4000-8000-000000000d01', 600, null, 'bogus', null) $$, 'P0001', 'invalid meditation kind', 'invalid practice kind is rejected');
select throws_ok($$ select public.meditation_start('00000000-0000-4000-8000-000000000d01', 600, null, 'chant', 'bogus') $$, 'P0001', 'invalid sutra', 'invalid sutra is rejected');
select lives_ok($$ select public.meditation_start('00000000-0000-4000-8000-000000000d01', 600, null, 'chant', 'bat_nha') $$, 'd starts a chanting session');
select is(public.meditation_current()->>'kind', 'chant', 'meditation_current reports kind = chant');
select is(public.meditation_current()->>'sutra', 'bat_nha', 'meditation_current reports sutra = bat_nha');
select lives_ok($$ select public.meditation_beat('00000000-0000-4000-8000-000000000d01', 'focus', 27) $$, 'beat syncs beads even inside 5 seconds');
select is((select beads from public.list_meditation_room(null) where user_id = '00000000-0000-4000-8000-000000000b04'), 27, 'list_meditation_room exposes synced beads');

-- 3. Sanctuary seating by rank + online privacy (7).
select pg_temp.as('00000000-0000-4000-8000-000000000b01');
select is((select activity from public.list_sanctuary_seats(null) where user_id = '00000000-0000-4000-8000-000000000b04'), 'chant', 'd appears as chanting in sanctuary');
select is((select level from public.list_sanctuary_seats(null) where user_id = '00000000-0000-4000-8000-000000000b04'), 8::smallint, 'd carries elder level 8');
select is((select activity from public.list_sanctuary_seats(null) where user_id = '00000000-0000-4000-8000-000000000b02'), 'online', 'b appears as online in sanctuary');
select is((select activity from public.list_sanctuary_seats(null) where user_id = '00000000-0000-4000-8000-000000000b05'), 'online', 'e appears as online in sanctuary');
select is((select count(*) from public.list_sanctuary_seats(null) where user_id = '00000000-0000-4000-8000-000000000b03'), 0::bigint, 'c with presence nobody is never exposed');
select is(array(select user_id from public.list_sanctuary_seats(null)),
  array['00000000-0000-4000-8000-000000000b04'::uuid, '00000000-0000-4000-8000-000000000b02'::uuid, '00000000-0000-4000-8000-000000000b05'::uuid],
  'sanctuary seats are ordered highest rank first');
select pg_temp.as('00000000-0000-4000-8000-000000000b06');
select is((select count(*) from public.list_sanctuary_seats(null) where user_id = '00000000-0000-4000-8000-000000000b04'), 0::bigint, 'blocked user f never sees d');

-- 4. Elder bell privilege + cooldown (4).
select pg_temp.as('00000000-0000-4000-8000-000000000b02');
select throws_ok($$ select public.meditation_ring_bell(null) $$, 'P0001', 'elder rank required', 'level 3 cannot ring sanctuary bell');
select pg_temp.as('00000000-0000-4000-8000-000000000b04');
select is(public.meditation_ring_bell(null)->>'by_name', 'Thích Minh Đạo', 'elder d rings bell with dharma name');
select throws_ok($$ select public.meditation_ring_bell(null) $$, 'P0001', 'bell cooldown', 'immediate second ring hits cooldown');
reset role;
select ok((select count(*) from realtime.messages where topic = 'user:00000000-0000-4000-8000-000000000b04' and event = 'meditation-bell') >= 1, 'meditation-bell realtime event emitted');

-- 5. Bodhi tree quotas, ribbons, privacy, blessings, and soft-delete (23).
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000b01');
select is((public.get_bodhi_tree(20)->'my_quota'->>'daily_limit')::integer, 0, 'level 0 gets 0 daily wish quota');
select is((public.get_bodhi_tree(20)->'my_quota'->>'available_count')::integer, 1, '3-day moment streak grants 1 wish ticket');
select throws_ok($$ select public.hang_bodhi_wish('Cầu an', 'public', 'saffron') $$, 'P0001', 'ribbon rank required', 'level 0 cannot use saffron ribbon');
select throws_ok($$ select public.hang_bodhi_wish('Cầu an', 'public', 'gold') $$, 'P0001', 'ribbon rank required', 'level 0 cannot use gold ribbon');

select is(public.hang_bodhi_wish('Chúc gia đình bình an', 'public', 'red')->>'grant_key', 'mstreak:3', 'a spends 3-day moment streak ticket');
select is((public.get_bodhi_tree(20)->'my_quota'->>'available_count')::integer, 0, 'a now has 0 tickets remaining');
select throws_ok($$ select public.hang_bodhi_wish('Ước thêm lần nữa', 'public', 'red') $$, 'P0001', 'no wish tickets', 'cannot hang wish with 0 tickets');

select lives_ok($$ select public.remove_bodhi_wish((public.get_bodhi_tree(20)->'wishes'->0->>'id')::uuid) $$, 'a removes own wish');
select is((public.get_bodhi_tree(20)->>'total_wishes')::integer, 0, 'removed wish is excluded from total_wishes');
select is((public.get_bodhi_tree(20)->'my_quota'->>'available_count')::integer, 0, 'removing a wish does not refund the spent ticket');

-- b (level 3 Phật tử): 1 daily + levels 1..3 = 4 tickets; hangs anonymous wish spending daily_monk first.
select pg_temp.as('00000000-0000-4000-8000-000000000b02');
select is((public.get_bodhi_tree(20)->'my_quota'->>'daily_limit')::integer, 1, 'level 3 Phật tử gets 1 daily wish');
select is((public.get_bodhi_tree(20)->'my_quota'->>'available_count')::integer, 4, 'level 3 has 1 daily + 3 level-up tickets');
select is(public.hang_bodhi_wish('Nguyện tâm an tĩnh mỗi ngày', 'anonymous', 'jade')->>'grant_source', 'daily_monk', 'daily ticket is spent before milestone tickets');
select is((public.get_bodhi_tree(20)->'wishes'->0->>'is_me')::boolean, true, 'author still recognizes own anonymous wish');

select pg_temp.as('00000000-0000-4000-8000-000000000b01');
select is(public.get_bodhi_tree(20)->'wishes'->0->>'user_id', null, 'anonymous wish strips user_id for other viewers');
select is(public.get_bodhi_tree(20)->'wishes'->0->>'display_name', null, 'anonymous wish strips display_name for other viewers');

-- c (level 5 Sa di): saffron unlocked, gold locked; private wish still grows tree.
select pg_temp.as('00000000-0000-4000-8000-000000000b03');
select throws_ok($$ select public.hang_bodhi_wish('Ước vàng', 'public', 'gold') $$, 'P0001', 'ribbon rank required', 'level 5 cannot use gold ribbon');
select is(public.hang_bodhi_wish('Lời nguyện thầm kín của riêng mình', 'private', 'saffron')->>'ribbon', 'saffron', 'level 5 hangs private saffron wish');
select pg_temp.as('00000000-0000-4000-8000-000000000b01');
select is((public.get_bodhi_tree(20)->>'total_wishes')::integer, 2, 'private wish still grows server total_wishes');
select is(jsonb_array_length(public.get_bodhi_tree(20)->'wishes'), 1, 'other viewers do not receive private wish content');

-- d (level 8 Thượng tọa): 2 daily wishes + gold ribbon + blessings + block enforcement.
select pg_temp.as('00000000-0000-4000-8000-000000000b04');
select is((public.get_bodhi_tree(20)->'my_quota'->>'daily_limit')::integer, 2, 'level 8 Thượng tọa gets 2 daily wishes');
select is(public.hang_bodhi_wish('Cầu chúc chúng sanh an lạc', 'public', 'gold')->>'ribbon', 'gold', 'elder hangs gold wish');

select pg_temp.as('00000000-0000-4000-8000-000000000b01');
select is((public.toggle_bodhi_blessing((public.get_bodhi_tree(20)->'wishes'->0->>'id')::uuid)->>'blessings')::integer, 1, 'a blesses d''s wish');
select is((public.toggle_bodhi_blessing((public.get_bodhi_tree(20)->'wishes'->0->>'id')::uuid)->>'blessings')::integer, 0, 'toggling again removes blessing');

select pg_temp.as('00000000-0000-4000-8000-000000000b06');
select is(jsonb_array_length(public.get_bodhi_tree(20)->'wishes'), 1, 'blocked user f does not see d''s wish (only b''s anonymous wish)');
reset role;

select * from finish();
rollback;
