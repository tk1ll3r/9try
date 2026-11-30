-- R2 direct media registration, authorization, avatar URL validation, and orphan detection.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users(id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000001701','00000000-0000-0000-0000-000000000000','authenticated','authenticated','r2-a@example.invalid'),
  ('00000000-0000-4000-8000-000000001702','00000000-0000-0000-0000-000000000000','authenticated','authenticated','r2-b@example.invalid'),
  ('00000000-0000-4000-8000-000000001703','00000000-0000-0000-0000-000000000000','authenticated','authenticated','r2-c@example.invalid');

insert into public.friendships(requester_id, addressee_id, status) values
  ('00000000-0000-4000-8000-000000001701', '00000000-0000-4000-8000-000000001702', 'accepted');

insert into public.groups(id, owner_id, name, member_count) values
  ('00000000-0000-4000-8000-0000000017a1', '00000000-0000-4000-8000-000000001701', 'R2 Group', 2);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000017a1', '00000000-0000-4000-8000-000000001701', 'owner'),
  ('00000000-0000-4000-8000-0000000017a1', '00000000-0000-4000-8000-000000001702', 'member');

insert into public.conversations(id, kind, user_a, user_b) values
  ('00000000-0000-4000-8000-0000000017c1', 'direct', '00000000-0000-4000-8000-000000001701', '00000000-0000-4000-8000-000000001702');

-- 1. User A registers R2 uploads (no storage.objects rows!) and publishes moment, feed post, chat photo, and avatar.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000001701', true);

select ok(public.register_media_object('moments', '00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001711.jpg'), 'owner registers an R2 moment upload');
select throws_ok($$select public.register_media_object('moments', '00000000-0000-4000-8000-000000001702/00000000-0000-4000-8000-000000001712.jpg')$$, 'P0001', 'not allowed', 'cannot register moment under another user id');
select lives_ok($$select public.post_moment('00000000-0000-4000-8000-000000001711', 800, 1000, null, 'R2 moment')$$, 'post_moment accepts R2 media_objects without storage.objects');

select ok(public.register_media_object('feed', '00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001721.jpg'), 'owner registers an R2 feed upload');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-000000001721', 'R2 post', 1000, 800, null)$$, 'post_to_feed accepts R2 media_objects without storage.objects');

select ok(public.register_media_object('chat', '00000000-0000-4000-8000-0000000017c1/00000000-0000-4000-8000-000000001731/0.jpg'), 'participant registers an R2 chat upload');
select lives_ok($$select public.post_message('00000000-0000-4000-8000-000000001731', '00000000-0000-4000-8000-0000000017c1', '', null, '[{"path":"00000000-0000-4000-8000-0000000017c1/00000000-0000-4000-8000-000000001731/0.jpg","width":640,"height":480}]'::jsonb)$$, 'post_message accepts R2 chat photo without storage.objects');

select ok(public.register_media_object('avatars', 'users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001741.webp'), 'owner registers user R2 avatar');
select lives_ok($$update public.profiles set avatar_url = '/media/avatars/users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001741.webp' where id = '00000000-0000-4000-8000-000000001701'$$, 'profile accepts same-origin R2 avatar URL');
select throws_ok($$update public.profiles set avatar_url = 'https://evil.example/a.webp' where id = '00000000-0000-4000-8000-000000001701'$$, '23514', null, 'profile still rejects external avatar URLs');

select ok(public.register_media_object('avatars', 'groups/00000000-0000-4000-8000-0000000017a1/00000000-0000-4000-8000-000000001751.webp'), 'group member registers group R2 avatar');
select lives_ok($$select public.update_group_profile('00000000-0000-4000-8000-0000000017a1', null, '/media/avatars/groups/00000000-0000-4000-8000-0000000017a1/00000000-0000-4000-8000-000000001751.webp', true)$$, 'update_group_profile accepts same-origin R2 group avatar URL');
select throws_ok($$select public.update_group_profile('00000000-0000-4000-8000-0000000017a1', null, '/media/avatars/groups/00000000-0000-4000-8000-0000000017a9/00000000-0000-4000-8000-000000001751.webp', true)$$, 'P0001', 'invalid avatar', 'group cannot point avatar at another group id');

-- 2. Read authorization: friend (B) sees A's moment/feed/chat; stranger (C) sees none.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000001702', true);
select is(public.authorize_media_reads('moments', array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001711.jpg']), array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001711.jpg'], 'friend can read R2 moment');
select is(public.authorize_media_reads('feed', array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001721.jpg']), array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001721.jpg'], 'friend can read R2 feed photo');
select is(public.authorize_media_reads('chat', array['00000000-0000-4000-8000-0000000017c1/00000000-0000-4000-8000-000000001731/0.jpg']), array['00000000-0000-4000-8000-0000000017c1/00000000-0000-4000-8000-000000001731/0.jpg'], 'participant can read R2 chat photo');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000001703', true);
select is(public.authorize_media_reads('moments', array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001711.jpg']), '{}'::text[], 'stranger cannot read R2 moment');
select is(public.authorize_media_reads('feed', array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001721.jpg']), '{}'::text[], 'stranger cannot read R2 feed photo');
select is(public.authorize_media_reads('chat', array['00000000-0000-4000-8000-0000000017c1/00000000-0000-4000-8000-000000001731/0.jpg']), '{}'::text[], 'stranger cannot read R2 chat photo');
select throws_ok($$select public.register_media_object('chat', '00000000-0000-4000-8000-0000000017c1/00000000-0000-4000-8000-000000001732/0.jpg')$$, 'P0001', 'not allowed', 'stranger cannot upload to another conversation');
select is(public.delete_media_objects('moments', array['00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001711.jpg']), '{}'::text[], 'stranger cannot delete another user''s R2 upload');

-- 3. Orphan R2 detection.
reset role;
insert into public.media_objects(bucket, path, owner_id, created_at) values
  ('feed', '00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001799.jpg', '00000000-0000-4000-8000-000000001701', now() - interval '2 hours'),
  ('avatars', 'users/00000000-0000-4000-8000-000000001701/00000000-0000-4000-8000-000000001798.webp', '00000000-0000-4000-8000-000000001701', now() - interval '2 hours');
select is((select count(*) from public.orphan_r2_media_files()), 2::bigint, 'orphan_r2_media_files finds stale unreferenced feed and avatar uploads while keeping active files');

select * from finish();
rollback;
