-- Disposable local database only; fixtures roll back.
-- 0071: the map left the app. No share can start, the old data and the read and stop functions stay.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000000701','00000000-0000-0000-0000-000000000000','authenticated','authenticated','retired-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000702','00000000-0000-0000-0000-000000000000','authenticated','authenticated','retired-b@example.invalid');
update public.profiles set username = 'retired_b' where id = '00000000-0000-4000-8000-000000000702';
insert into public.friendships(requester_id, addressee_id, status)
values ('00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000702','accepted');
-- A share an older build started before the update.
insert into public.location_sessions(id, owner_id, expires_at) values ('00000000-0000-4000-8000-0000000007a1','00000000-0000-4000-8000-000000000701', now() + interval '1 hour');
insert into public.location_recipients(session_id, user_id) values ('00000000-0000-4000-8000-0000000007a1','00000000-0000-4000-8000-000000000702');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000701',true);
select throws_ok($$ select public.start_location_session(30, array['retired_b'], false) $$, '42501', null, 'a share cannot start by username');
select throws_ok($$ select public.start_location_session_for(30, array['00000000-0000-4000-8000-000000000702'::uuid], false) $$, '42501', null, 'a share cannot start by friend id');
select throws_ok($$ select public.request_location('00000000-0000-4000-8000-000000000702') $$, '42501', null, 'a friend cannot be asked for their location');
select throws_ok($$ select public.save_location_nearby_preference(true, 500, 30) $$, '42501', null, 'nearby alerts cannot be set');
select throws_ok($$ insert into public.location_positions(session_id, latitude, longitude) values ('00000000-0000-4000-8000-0000000007a1', 10.77, 106.69) $$, '42501', null, 'a position cannot be written directly');
select throws_ok($$ update public.location_sessions set expires_at = now() + interval '2 hours' where id = '00000000-0000-4000-8000-0000000007a1' $$, '42501', null, 'a share cannot be extended directly');
select lives_ok($$ select * from public.list_visible_locations() $$, 'reading what is shared still works for an older build');
select lives_ok($$ select public.stop_location_session('00000000-0000-4000-8000-0000000007a1') $$, 'the owner can still stop an older share');
reset role;
select isnt((select stopped_at from public.location_sessions where id = '00000000-0000-4000-8000-0000000007a1'), null, 'the stopped share keeps its row');
select ok(to_regclass('public.location_nearby_preferences') is not null, 'the nearby preferences stay for a later return of the map');

select * from finish();
rollback;
