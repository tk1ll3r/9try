-- Disposable local database only; all fixtures roll back.
-- m1 (An) and m2 (Bình) are friends with a direct chat. Group G: m1 owner, m2 and m3 (Chi) members. m4 (Dũng) is outside.
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000000007a' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mention-' || n || '@example.invalid'
from generate_series(1, 4) n;
update public.profiles set display_name = case id
  when '00000000-0000-4000-8000-0000000007a1' then 'An' when '00000000-0000-4000-8000-0000000007a2' then 'Bình'
  when '00000000-0000-4000-8000-0000000007a3' then 'Chi' else 'Dũng' end
where id::text like '00000000-0000-4000-8000-0000000007a%';
insert into public.friendships(requester_id, addressee_id, status) values ('00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000007a2', 'accepted');
insert into public.groups(id, owner_id, name, member_count) values ('00000000-0000-4000-8000-0000000007b1', '00000000-0000-4000-8000-0000000007a1', 'Lớp KTPM', 3);
insert into public.group_memberships(group_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000007b1', '00000000-0000-4000-8000-0000000007a1', 'owner'),
  ('00000000-0000-4000-8000-0000000007b1', '00000000-0000-4000-8000-0000000007a2', 'member'),
  ('00000000-0000-4000-8000-0000000007b1', '00000000-0000-4000-8000-0000000007a3', 'member');
create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000007a' || p_user, true) $$;
create function pg_temp.u(p_user text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-0000000007a' || p_user)::uuid $$;
create function pg_temp.note(p_user text, p_category text default 'chat_message') returns public.notifications language sql as $$
  select n.* from public.notifications n where n.user_id = pg_temp.u(p_user) and n.category = p_category order by n.created_at desc limit 1
$$;

-- 1. The small picture follows the picture.
select lives_ok($$update public.profiles set avatar_url = 'data:image/jpeg;base64,QUJD', avatar_thumb = 'data:image/jpeg;base64,eHl6' where id = pg_temp.u('1')$$, 'a picture is saved with its small copy');
select is((select avatar_thumb from public.profiles where id = pg_temp.u('1')), 'data:image/jpeg;base64,eHl6', 'the small copy is kept');
update public.profiles set avatar_url = 'data:image/jpeg;base64,REVG' where id = pg_temp.u('1');
select is((select avatar_thumb from public.profiles where id = pg_temp.u('1')), null, 'a new picture without a new small copy drops the old one');
update public.profiles set avatar_thumb = 'data:image/jpeg;base64,eHl6' where id = pg_temp.u('1');
select is((select avatar_thumb from public.profiles where id = pg_temp.u('1')), 'data:image/jpeg;base64,eHl6', 'the small copy can be added later on its own');
select throws_ok($$update public.profiles set avatar_thumb = 'https://example.com/a.png' where id = pg_temp.u('1')$$, '23514', null, 'only a picture inside the profile');
select throws_ok($$update public.profiles set avatar_thumb = 'data:image/jpeg;base64,' || repeat('A', 3000) where id = pg_temp.u('1')$$, '23514', null, 'and a small one');
update public.profiles set avatar_url = null where id = pg_temp.u('2');
update public.profiles set avatar_thumb = 'data:image/jpeg;base64,eHl6' where id = pg_temp.u('2');
select is((select avatar_thumb from public.profiles where id = pg_temp.u('2')), null, 'nobody has a small copy without a picture');

set local role authenticated;
select pg_temp.as('1');
select set_config('test.direct', public.open_direct_conversation(pg_temp.u('2'))::text, true);
select set_config('test.group', public.open_group_conversation('00000000-0000-4000-8000-0000000007b1')::text, true);
create function pg_temp.direct() returns uuid language sql stable as $$ select current_setting('test.direct')::uuid $$;
create function pg_temp.grp() returns uuid language sql stable as $$ select current_setting('test.group')::uuid $$;

-- 2. A direct message: the sender's name, the words, the face; the next one brings it up to date and is pushed again.
select lives_ok($$select public.post_message(gen_random_uuid(), pg_temp.direct(), 'Tối nay   đi
cà phê không?')$$, 'a message is sent as before, without mentions');
reset role;
select is((select title || ' | ' || body from pg_temp.note('2')), 'An | Tối nay đi cà phê không?', 'Bình is told who wrote what, on one line');
select is((select icon from pg_temp.note('2')), 'data:image/jpeg;base64,eHl6', 'with An''s face');
update public.reminders set status = 'delivered', delivered_at = now() where idempotency_key = 'chat:' || pg_temp.direct() || ':' || pg_temp.u('2');
update public.notifications set read_at = now() where dedupe_key = 'chat:' || pg_temp.direct() || ':' || pg_temp.u('2');
set local role authenticated;
select pg_temp.as('1');
select public.post_message(gen_random_uuid(), pg_temp.direct(), 'Mình đợi ở cổng nhé');
reset role;
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('2') and category = 'chat_message'), 1, 'still one notification for the conversation');
select is((select body || ' / ' || (read_at is null)::text from pg_temp.note('2')), 'Mình đợi ở cổng nhé / true', 'showing the newest message, unread again');
select is((select status || ' / ' || (payload->>'body') from public.reminders where idempotency_key = 'chat:' || pg_temp.direct() || ':' || pg_temp.u('2')),
  'pending / Mình đợi ở cổng nhé', 'and pushed again');
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('1')), 0, 'the sender is not told about their own message');

-- 3. A card says what it is.
set local role authenticated;
select pg_temp.as('1');
select public.post_message(gen_random_uuid(), pg_temp.direct(), '', null, null, '/me/friends', 'Bạn bè');
reset role;
select is((select body from pg_temp.note('2')), 'Bạn bè', 'a card is told by its title');

-- 4. A group: the group's name, the sender before the words.
set local role authenticated;
select pg_temp.as('2');
select public.post_message(gen_random_uuid(), pg_temp.grp(), 'Chiều nay họp nhóm');
reset role;
select is((select title || ' | ' || body from pg_temp.note('3')), 'Lớp KTPM | Bình: Chiều nay họp nhóm', 'Chi sees the group, then who wrote');

-- 5. A mention: told on its own, even with the group muted, and not twice.
set local role authenticated;
select pg_temp.as('3');
select public.set_conversation_mute(pg_temp.grp(), 0);
select pg_temp.as('1');
select set_config('test.m1', gen_random_uuid()::text, true);
select lives_ok($$select public.post_message(current_setting('test.m1')::uuid, pg_temp.grp(), '@Chi nhớ mang laptop nha', p_mentions => jsonb_build_array(jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi')))$$,
  'An names Chi');
reset role;
select is((select title || ' | ' || body from pg_temp.note('3', 'chat_mention')), 'An nhắc đến bạn trong Lớp KTPM | @Chi nhớ mang laptop nha', 'Chi is told by name');
select is((select icon from pg_temp.note('3', 'chat_mention')), 'data:image/jpeg;base64,eHl6', 'with An''s face');
select is((select body from pg_temp.note('3')), 'Bình: Chiều nay họp nhóm', 'the conversation''s notification is not also brought up for it');
select is((select body from public.notifications where dedupe_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('2')), 'An: @Chi nhớ mang laptop nha', 'Bình, not named, is told as for any message');
select is((select mentions from public.messages where id = current_setting('test.m1')::uuid), jsonb_build_array(jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi')), 'the message keeps who it names');

-- 6. Muted and not named: nothing.
set local role authenticated;
select pg_temp.as('2');
select public.post_message(gen_random_uuid(), pg_temp.grp(), 'Ok mọi người');
reset role;
select is((select body from pg_temp.note('3')), 'Bình: Chiều nay họp nhóm', 'Chi muted the group: a message that does not name her is not told');

-- 7. Everyone.
set local role authenticated;
select pg_temp.as('2');
select public.post_message(gen_random_uuid(), pg_temp.grp(), '@mọi người xem lịch thi', p_mentions => '[{"id": null, "name": "mọi người"}]'::jsonb);
reset role;
select is((select count(*)::integer from public.notifications where category = 'chat_mention' and body = '@mọi người xem lịch thi'), 1, 'everyone but the writer is named, except who muted the group');
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('3') and body = '@mọi người xem lịch thi'), 0, 'Chi muted it: "@mọi người" does not ring through, her own name does');
select is((select title from pg_temp.note('1', 'chat_mention')), 'Bình nhắc đến bạn trong Lớp KTPM', 'An among them');

-- 8. Names that do not fit are left out; the message still goes.
set local role authenticated;
select pg_temp.as('1');
select set_config('test.m2', gen_random_uuid()::text, true);
select lives_ok($$select public.post_message(current_setting('test.m2')::uuid, pg_temp.grp(), '@Dũng @An @Bình ơi', p_mentions => jsonb_build_array(
  jsonb_build_object('id', pg_temp.u('4'), 'name', 'Dũng'), jsonb_build_object('id', pg_temp.u('1'), 'name', 'An'),
  jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi'), jsonb_build_object('id', 'not-an-id', 'name', 'Bình'), '"Bình"'::jsonb))$$,
  'someone outside, oneself, a name not in the words and a broken entry do not stop the message');
reset role;
select is((select mentions from public.messages where id = current_setting('test.m2')::uuid), null, 'none of them is kept');
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('4')), 0, 'and nobody outside is told');
set local role authenticated;
select pg_temp.as('1');
select set_config('test.m3', gen_random_uuid()::text, true);
select public.post_message(current_setting('test.m3')::uuid, pg_temp.direct(), '@Bình', p_mentions => jsonb_build_array(jsonb_build_object('id', pg_temp.u('2'), 'name', 'Bình')));
reset role;
select is((select mentions from public.messages where id = current_setting('test.m3')::uuid), null, 'a direct chat has no mentions');

-- 9. Reading: the mentions come with the message.
set local role authenticated;
select pg_temp.as('3');
select is((select mentions from public.list_messages(pg_temp.grp()) where id = current_setting('test.m1')::uuid),
  jsonb_build_array(jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi')), 'the thread shows who a message names');
select is((select count(*)::integer from public.list_messages(pg_temp.grp())), 5, 'with every message of the group');

-- 10. The push carries the face, unless previews are private.
reset role;
insert into public.notification_preferences(user_id, push_enabled, category_push, private_previews) values
  (pg_temp.u('2'), true, '{}'::jsonb, false), (pg_temp.u('3'), true, '{}'::jsonb, true)
on conflict (user_id) do update set push_enabled = true, private_previews = excluded.private_previews;
update public.reminders set status = 'delivered' where status = 'pending' and user_id not in (pg_temp.u('2'), pg_temp.u('3'));
create temp table batch as select jsonb_array_elements(public.claim_push_batch()) as item;
select is((select item->>'icon' from batch where item->>'tag' = 'chat:' || pg_temp.direct() || ':' || pg_temp.u('2')), 'data:image/jpeg;base64,eHl6', 'Bình''s push has An''s face');
select is((select item->>'category' from batch where item->>'tag' = 'mention:' || current_setting('test.m1') || ':' || pg_temp.u('3')), 'chat_mention', 'Chi''s mention is pushed even with the group muted');
select is((select item->>'icon' from batch where item->>'tag' = 'mention:' || current_setting('test.m1') || ':' || pg_temp.u('3')), null, 'but without a face: her previews are private');
select is((select count(*)::integer from batch where item->>'tag' like 'chat:' || pg_temp.grp() || ':' || pg_temp.u('3')), 1, 'Chi''s group notification from before the mute is still queued once');

-- 11. Reading the group settles Chi's mentions: read in the inbox, no push left waiting; her own name stays there as a trace.
set local role authenticated;
select pg_temp.as('2');
select public.post_message(gen_random_uuid(), pg_temp.grp(), '@Chi ơi', p_mentions => jsonb_build_array(jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi')));
select pg_temp.as('3');
select public.mark_conversation_read(pg_temp.grp());
reset role;
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('3') and category = 'chat_mention' and read_at is null), 0, 'reading the group marks the mentions in it read');
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('3') and category = 'chat_mention'), 2, 'and keeps them in the inbox');
select is((select count(*)::integer from public.reminders r join public.notifications n on n.dedupe_key = r.idempotency_key
  where n.user_id = pg_temp.u('3') and n.category = 'chat_mention' and r.status = 'pending'), 0, 'with no push of theirs left to send');

-- 12. Taking a message back takes its words out of the notifications: the group's says so instead, a mention goes, no push waits with them.
set local role authenticated;
select pg_temp.as('1');
select set_config('test.m4', gen_random_uuid()::text, true);
select public.post_message(current_setting('test.m4')::uuid, pg_temp.grp(), '@Chi bí mật nhé', p_mentions => jsonb_build_array(jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi')));
reset role;
select is((select body from public.notifications where dedupe_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('2')), 'An: @Chi bí mật nhé', 'Bình is told the words');
set local role authenticated;
select pg_temp.as('1');
select public.delete_message(current_setting('test.m4')::uuid);
reset role;
select is((select body from public.notifications where dedupe_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('2')), 'An: Tin nhắn đã thu hồi', 'once taken back, Bình''s notification no longer has them');
select is((select status from public.reminders where idempotency_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('2')), 'canceled', 'and its push is not sent');
select is((select count(*)::integer from public.notifications where dedupe_key = 'mention:' || current_setting('test.m4') || ':' || pg_temp.u('3')), 0, 'Chi''s mention of it is gone');
select is((select count(*)::integer from public.reminders where idempotency_key = 'mention:' || current_setting('test.m4') || ':' || pg_temp.u('3') and status = 'pending'), 0, 'with no push left');

-- 13. Changing a message's words changes them in its notifications.
set local role authenticated;
select pg_temp.as('2');
select set_config('test.m5', gen_random_uuid()::text, true);
select public.post_message(current_setting('test.m5')::uuid, pg_temp.grp(), '@Chi số tài khoản 0123', p_mentions => jsonb_build_array(jsonb_build_object('id', pg_temp.u('3'), 'name', 'Chi')));
select public.edit_message(current_setting('test.m5')::uuid, '@Chi mình gửi riêng nhé');
reset role;
select is((select body from public.notifications where dedupe_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('1')), 'Bình: @Chi mình gửi riêng nhé', 'An''s notification shows the new words');
select is((select body from public.notifications where dedupe_key = 'mention:' || current_setting('test.m5') || ':' || pg_temp.u('3')), '@Chi mình gửi riêng nhé', 'and so does Chi''s mention');

-- 14. The name a conversation gives someone (0101) is the one its notifications use.
set local role authenticated;
select pg_temp.as('1');
select public.set_chat_nickname(pg_temp.grp(), pg_temp.u('2'), 'Bin');
select pg_temp.as('2');
select public.post_message(gen_random_uuid(), pg_temp.grp(), 'Mai thi rồi');
reset role;
select is((select body from public.notifications where dedupe_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('1')), 'Bin: Mai thi rồi', 'the group calls Bình "Bin", and so does the notification');

-- 15. Taking back a message does not touch a notification that shows someone else's same words.
set local role authenticated;
select pg_temp.as('3');
select public.post_message(gen_random_uuid(), pg_temp.grp(), 'ok');
select pg_temp.as('2');
select set_config('test.m6', gen_random_uuid()::text, true);
select public.post_message(current_setting('test.m6')::uuid, pg_temp.grp(), 'ok');
select pg_temp.as('3');
select public.post_message(gen_random_uuid(), pg_temp.grp(), 'ok');
select pg_temp.as('2');
select public.delete_message(current_setting('test.m6')::uuid);
reset role;
select is((select body from public.notifications where dedupe_key = 'chat:' || pg_temp.grp() || ':' || pg_temp.u('1')), 'Chi: ok', 'Chi''s "ok" stays Chi''s when Bin takes back the same word');

-- 16. The search of old messages calls Bình by the group's nickname too.
set local role authenticated;
select pg_temp.as('3');
select is((select sender_name from public.search_messages(pg_temp.grp(), 'mai thi')), 'Bin', 'found by its words, written by "Bin"');
reset role;

-- 17. A pin, too: who wrote it and who pinned it, by the group's names.
set local role authenticated;
select pg_temp.as('1');
select public.pin_message((select id from public.search_messages(pg_temp.grp(), 'mai thi')), true);
select is((select sender_name || ' / ' || pinned_by_name from public.list_pinned_messages(pg_temp.grp())), 'Bin / An', 'the pin says "Bin", pinned by An');
reset role;

-- 18. In the thread, a message and a quote of it name "Bin" as well.
set local role authenticated;
select pg_temp.as('3');
select public.post_message(gen_random_uuid(), pg_temp.grp(), 'Thi môn gì?', (select id from public.search_messages(pg_temp.grp(), 'mai thi')));
select is((select sender_name || ' / ' || (reply_to->>'sender_name') from public.list_messages(pg_temp.grp()) where body = 'Thi môn gì?'), 'Chi / Bin', 'Chi answers Bin, quoted by the nickname');
reset role;

select * from finish();
rollback;
