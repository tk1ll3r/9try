-- Admin Console v2 operations (0125): runtime controls, feedback inbox, groups/pins, extended member filters & bulk actions.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000901','00000000-0000-0000-0000-000000000000','authenticated','authenticated','adm-v2@example.com'),
  ('00000000-0000-4000-8000-000000000902','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mem-a@example.com'),
  ('00000000-0000-4000-8000-000000000903','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mem-b@example.com');

update public.profiles set display_name = 'Admin V2', username = 'admin_v2' where id = '00000000-0000-4000-8000-000000000901';
update public.profiles set display_name = 'Member A', username = null where id = '00000000-0000-4000-8000-000000000902';
update public.profiles set display_name = 'Member B', username = 'member_b' where id = '00000000-0000-4000-8000-000000000903';
insert into public.feature_grants(user_id, feature) values ('00000000-0000-4000-8000-000000000901', 'app_admin');
select set_config('test.pub_id', (select id::text from public.conversations where kind = 'public'), true);

-- 1. Non-admin is refused runtime config update and feedback list
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000902', true);
select throws_ok($$ select public.admin_update_runtime_config('{"banner_enabled":true,"banner_title":"Hi"}'::jsonb, 'test') $$, 'P0001', 'not allowed', 'non-admin cannot update runtime config');
select throws_ok($$ select * from public.admin_list_feedback('all', 10) $$, 'P0001', 'not allowed', 'non-admin cannot list feedback');
select is((public.get_app_runtime_config()->>'public_chat_mode'), 'open', 'authenticated user can read runtime config');

-- 2. Admin enables banner + username_only public chat mode
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000901', true);
select is(
  (public.admin_update_runtime_config(
    '{"banner_enabled":true,"banner_tone":"promo","banner_title":"Sự kiện mới","banner_body":"Mở mùa mới","banner_path":"/meditate","public_chat_mode":"username_only","public_chat_slow_seconds":30}'::jsonb,
    'mở thông báo sự kiện'
  )->>'public_chat_mode'),
  'username_only',
  'admin updates runtime config'
);

-- 3. Member A (no username) is blocked from posting in public channel; Member B (has username) can post once, then hits slow mode
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000902', true);
select throws_ok(
  $$ select public.post_message(gen_random_uuid(), current_setting('test.pub_id')::uuid, 'Xin chào', null, null, null, null, null) $$,
  'P0001', 'username required for public chat', 'username_only blocks users without username'
);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000903', true);
select lives_ok(
  $$ select public.post_message(gen_random_uuid(), current_setting('test.pub_id')::uuid, 'Chào cả nhà', null, null, null, null, null) $$,
  'user with username can post once in slow mode'
);
select throws_ok(
  $$ select public.post_message(gen_random_uuid(), current_setting('test.pub_id')::uuid, 'Tin thứ hai ngay lập tức', null, null, null, null, null) $$,
  'P0001', 'public chat slow mode', 'second message within slow window is rejected'
);

-- 4. Locking public chat blocks regular users while admin bypasses
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000901', true);
select public.admin_update_runtime_config('{"public_chat_mode":"locked","public_chat_slow_seconds":0}'::jsonb, 'tạm khóa kênh chung');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000903', true);
select throws_ok(
  $$ select public.post_message(gen_random_uuid(), current_setting('test.pub_id')::uuid, 'Thử gửi khi khóa', null, null, null, null, null) $$,
  'P0001', 'public chat locked', 'locked public chat rejects regular members'
);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000901', true);
select lives_ok(
  $$ select public.post_message(gen_random_uuid(), current_setting('test.pub_id')::uuid, 'Thông báo từ admin', null, null, null, null, null) $$,
  'admin can still write when public chat is locked'
);

-- 5. Feedback inbox: list, reply, mark
reset role;
insert into public.admin_feedback(id, sender_id, recipient_id, message)
values ('00000000-0000-4000-8000-0000000009f1', '00000000-0000-4000-8000-000000000902', '00000000-0000-4000-8000-000000000901', 'App rất đẹp nhưng thêm chế độ tối nhé');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000901', true);
select is((select count(*) from public.admin_list_feedback('unread', 20) where id = '00000000-0000-4000-8000-0000000009f1'), 1::bigint, 'admin sees unread feedback');
select lives_ok($$ select public.admin_reply_feedback('00000000-0000-4000-8000-0000000009f1', 'Cảm ơn bạn, mình đã cập nhật!') $$, 'admin replies to feedback');
select is((select count(*) from public.admin_list_feedback('unread', 20) where id = '00000000-0000-4000-8000-0000000009f1'), 0::bigint, 'reply marks feedback as read');

-- 6. Groups & pins management
reset role;
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-0000000009a1', '00000000-0000-4000-8000-000000000902', 'Nhóm Test V2', 1);
insert into public.feed_posts(id, author_id, body) values ('00000000-0000-4000-8000-0000000009b1', '00000000-0000-4000-8000-000000000901', 'Thông báo ghim toàn app');
insert into public.feed_pins(post_id, owner_id, pinned_by) values ('00000000-0000-4000-8000-0000000009b1', null, '00000000-0000-4000-8000-000000000901');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000901', true);
select is((select count(*) from public.admin_list_groups('Test V2', 'empty', 20)), 1::bigint, 'admin_list_groups finds empty 1-member group');
select lives_ok($$ select public.admin_archive_group('00000000-0000-4000-8000-0000000009a1', true, 'nhóm trống không dùng') $$, 'admin archives group');
select is((select count(*) from public.admin_list_pins() where id = '00000000-0000-4000-8000-0000000009b1'), 1::bigint, 'admin_list_pins lists global feed pin');
select lives_ok($$ select public.admin_unpin_content('feed_post', '00000000-0000-4000-8000-0000000009b1', 'hết hạn thông báo') $$, 'admin unpins global post');

-- 7. Extended member filters & bulk actions
select is((select count(*) from public.admin_list_members('', 'no_username', 'new', 50, 0) where user_id = '00000000-0000-4000-8000-000000000902'), 1::bigint, 'no_username filter matches member without handle');
select is(
  (public.admin_bulk_action(
    array['00000000-0000-4000-8000-000000000902'::uuid, '00000000-0000-4000-8000-000000000903'::uuid],
    'notify.send',
    '{"title":"Hoàn thiện hồ sơ","body":"Đặt @username ngay"}'::jsonb,
    'nhắc hoàn thiện hồ sơ'
  )->>'affected')::integer,
  2,
  'bulk notify reaches all selected members'
);

select * from finish();
rollback;
