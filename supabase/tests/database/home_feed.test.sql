-- Disposable local database only; all fixtures roll back.
-- a = e01 posts. b = e02 and c = e03 are friends of a (not of each other). d = e04 is a friend who is then
-- blocked, s = e05 a stranger.
begin;
create extension if not exists pgtap with schema extensions;
select plan(108);

insert into auth.users(id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000000e0' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'feed-' || n || '@example.invalid'
from generate_series(1, 5) n;
update public.profiles set display_name = 'An' where id = '00000000-0000-4000-8000-000000000e01';
update public.profiles set display_name = 'Bình' where id = '00000000-0000-4000-8000-000000000e02';
update public.profiles set display_name = 'Chi' where id = '00000000-0000-4000-8000-000000000e03';
insert into public.friendships(requester_id, addressee_id, status) values
  ('00000000-0000-4000-8000-000000000e01','00000000-0000-4000-8000-000000000e02','accepted'),
  ('00000000-0000-4000-8000-000000000e03','00000000-0000-4000-8000-000000000e01','accepted'),
  ('00000000-0000-4000-8000-000000000e04','00000000-0000-4000-8000-000000000e01','accepted');
insert into public.notification_preferences(user_id, push_enabled) values ('00000000-0000-4000-8000-000000000e01', true);
delete from realtime.messages;

create function pg_temp.as(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user, true) $$;
-- How many files of the bucket the signed-in person can read, of those with this name.
create function pg_temp.readable(p_name text) returns bigint language sql stable as $$
  select count(*) from storage.objects where bucket_id = 'feed' and name = p_name
$$;
insert into storage.objects(bucket_id, name, owner_id) values ('feed', '00000000-0000-4000-8000-000000000e01/00000000-0000-4000-8000-0000000000a2.jpg', '00000000-0000-4000-8000-000000000e01');

select is((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'feed:%'), 3::bigint, 'the bucket has its three rules: write, read, remove');
select ok(private.valid_feed_music('{"provider":"spotify","kind":"track","id":"4cOdK2wGLETKBW3PvgPWqT","title":"Never Gonna Give You Up","cover":"https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02baf89eb11ec7c657805d2da0"}'), 'a Spotify track with a cover on Spotify''s own servers is music');
select ok(not private.valid_feed_music('{"provider":"spotify","kind":"track","id":"4cOdK2wGLETKBW3PvgPWqT","cover":"https://evil.example/x.jpg"}'), 'a cover on another server is refused');
select ok(not private.valid_feed_music('{"provider":"spotify","kind":"track","id":"../../embed"}'), 'so is an id that is not an id');
select ok(not private.valid_feed_music('{"provider":"youtube","kind":"track","id":"4cOdK2wGLETKBW3PvgPWqT"}'), 'and another provider');

-- Posting.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select throws_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a0', '   ')$$, 'P0001', 'post is empty', 'a post without words, photo or music is refused');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a1', '  Sáng nay trời đẹp  ')$$, 'words alone are a post');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a1', 'lần hai')$$, 'posting it again after a lost answer is no error');
select is((select count(*) || ' ' || max(body) || ' ' || max(author_name) from public.list_feed()), '1 Sáng nay trời đẹp An', 'and makes no second post; the author sees it, trimmed');
select throws_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a9', '', 1080, 1350)$$, 'P0001', 'photo not uploaded', 'a photo without its file is not posted');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a2', '', 1080, 1350)$$, 'a photo whose file is there is a post');
select throws_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a8', 'nghe đi', null, null, '{"provider":"spotify","kind":"track","id":"nope"}')$$, 'P0001', 'invalid music', 'music that is not a Spotify reference is refused');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a3', 'nghe đi', null, null,
  '{"provider":"spotify","kind":"track","id":"4cOdK2wGLETKBW3PvgPWqT","title":"Never Gonna Give You Up","cover":"https://image-cdn-ak.spotifycdn.com/image/ab67616d","extra":"<script>"}')$$, 'a Spotify track is a post');
select is((select music from public.list_feed() where id = '00000000-0000-4000-8000-0000000000a3'),
  '{"id":"4cOdK2wGLETKBW3PvgPWqT","kind":"track","cover":"https://image-cdn-ak.spotifycdn.com/image/ab67616d","title":"Never Gonna Give You Up","provider":"spotify"}'::jsonb,
  'only the parts the app reads are kept');
select throws_ok($$select * from public.feed_posts$$, '42501', null, 'nobody reads the table itself');
select throws_ok($$insert into storage.objects(bucket_id, name, owner_id) values ('feed', '00000000-0000-4000-8000-000000000e02/x.jpg', '00000000-0000-4000-8000-000000000e01')$$,
  '42501', null, 'a file is not written under someone else''s id');
reset role;
select is((select count(*) from realtime.messages where event = 'feed' and topic in ('user:00000000-0000-4000-8000-000000000e02', 'user:00000000-0000-4000-8000-000000000e03')), 6::bigint, 'each friend''s open app hears of each post');
-- A new post tells the author's friends (0091, tested in friend_suggestions.test.sql); nothing else is written.
select is((select count(*) from public.notifications where category like 'feed%' and category <> 'feed_post'), 0::bigint, 'a post alone writes no other note into anybody''s inbox');

-- A friend reads, reacts and comments.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select is((select count(*) from public.list_feed()), 3::bigint, 'a friend sees the three posts');
select is((select string_agg(right(id::text, 2), ',') from public.list_feed(null, null, 2)), 'a3,a2', 'a page holds the newest, newest first');
select is((select string_agg(right(id::text, 2), ',') from public.list_feed((select created_at from public.get_feed_post('00000000-0000-4000-8000-0000000000a2')), '00000000-0000-4000-8000-0000000000a2', 2)), 'a1', 'the next page starts after the last one shown');
select is(pg_temp.readable('00000000-0000-4000-8000-000000000e01/00000000-0000-4000-8000-0000000000a2.jpg'), 1::bigint, 'and can load the photo''s file');
select lives_ok($$select public.react_to_feed_post('00000000-0000-4000-8000-0000000000a1', 'heart')$$, 'a friend reacts');
select lives_ok($$select public.react_to_feed_post('00000000-0000-4000-8000-0000000000a1', 'laugh')$$, 'and changes the reaction');
select throws_ok($$select public.react_to_feed_post('00000000-0000-4000-8000-0000000000a1', 'fire')$$, 'P0001', 'invalid reaction', 'with one of the six signs only');
select is((select reactions::text || ' ' || my_reaction from public.get_feed_post('00000000-0000-4000-8000-0000000000a1')), '{"laugh": 1} laugh', 'one reaction per person is counted');
select lives_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', '  Đẹp thật!  ')$$, 'a friend comments');
select lives_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'lần hai')$$, 'sending it again adds nothing');
select throws_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c9', '00000000-0000-4000-8000-0000000000a1', '  ')$$, 'P0001', 'comment is empty', 'an empty comment is refused');
select is((select count(*) || ' ' || max(body) || ' ' || max(author_name) from public.list_feed_comments('00000000-0000-4000-8000-0000000000a1')), '1 Đẹp thật! Bình', 'the comment is listed, trimmed, with who wrote it');
select is((select comment_count from public.get_feed_post('00000000-0000-4000-8000-0000000000a1')), 1, 'and counted on the post');
select throws_ok($$select public.delete_feed_post('00000000-0000-4000-8000-0000000000a1')$$, 'P0001', 'post not found', 'a friend cannot remove the author''s post');
reset role;
select is((select string_agg(category || ':' || title || ':' || body || ':' || action_path, ' | ' order by category) from public.notifications where user_id = '00000000-0000-4000-8000-000000000e01'),
  'feed_comment:Bình bình luận bài viết của bạn:Đẹp thật!:/feed/00000000-0000-4000-8000-0000000000a1 | feed_reaction:Bình thả cảm xúc vào bài viết của bạn::/feed/00000000-0000-4000-8000-0000000000a1',
  'the author is told once about the reaction and once about the comment');
select ok(not private.push_allowed('00000000-0000-4000-8000-000000000e01', 'feed_reaction'), 'a reaction is not pushed unless asked for');
select ok(private.push_allowed('00000000-0000-4000-8000-000000000e01', 'feed_comment'), 'a comment is');

-- The other friend, who is not a friend of the commenter, still reads the comment under their common friend's post.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e03');
select is((select count(*) from public.list_feed_comments('00000000-0000-4000-8000-0000000000a1')), 1::bigint, 'another friend of the author reads the comment');
select throws_ok($$select public.delete_feed_comment('00000000-0000-4000-8000-0000000000c1')$$, 'P0001', 'comment not found', 'and cannot remove it');

-- A stranger, and a friend after a block.
select pg_temp.as('00000000-0000-4000-8000-000000000e05');
select is((select count(*) from public.list_feed()), 0::bigint, 'a stranger sees nothing');
select throws_ok($$select * from public.get_feed_post('00000000-0000-4000-8000-0000000000a1')$$, 'P0001', 'post not found', 'not by its id either');
select throws_ok($$select public.react_to_feed_post('00000000-0000-4000-8000-0000000000a1', 'like')$$, 'P0001', 'post not found', 'and cannot react');
select throws_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000a1', 'xin chào')$$, 'P0001', 'post not found', 'or comment');
select is(pg_temp.readable('00000000-0000-4000-8000-000000000e01/00000000-0000-4000-8000-0000000000a2.jpg'), 0::bigint, 'or load the photo');
select pg_temp.as('00000000-0000-4000-8000-000000000e04');
select is((select count(*) from public.list_feed()), 3::bigint, 'a friend sees the posts');
reset role;
insert into public.blocks(blocker_id, blocked_id) values ('00000000-0000-4000-8000-000000000e01', '00000000-0000-4000-8000-000000000e04');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e04');
select is((select count(*) from public.list_feed()), 0::bigint, 'and none of them once blocked');

-- The author removes a comment and a post.
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select lives_ok($$select public.delete_feed_comment('00000000-0000-4000-8000-0000000000c1')$$, 'the author of a post removes a comment under it');
select is((select public.delete_feed_post('00000000-0000-4000-8000-0000000000a2')), '00000000-0000-4000-8000-000000000e01/00000000-0000-4000-8000-0000000000a2.jpg', 'removing a post gives back the name of its file');
select is((select public.delete_feed_post('00000000-0000-4000-8000-0000000000a1')), null, 'a post without a photo gives none');
reset role;
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-000000000e01' and category like 'feed%'), 0::bigint, 'what was told about a removed post leaves the inbox');

-- A free track, then a reply and a heart under it. These sit after the page and inbox checks above.
select ok(private.valid_feed_music('{"provider":"audius","kind":"track","id":"D7KyD","title":"Lo-fi","artist":"An","cover":"https://creatornode.audius.co/content/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/480x480.jpg"}'), 'a free track with a cover on Audius''s own node is music');
select ok(not private.valid_feed_music('{"provider":"audius","kind":"track","id":"D7KyD","title":"Lo-fi","cover":"https://v.monophonic.digital/content/x.jpg"}'), 'a cover on another host is refused');
select ok(not private.valid_feed_music('{"provider":"audius","kind":"track","id":"D7KyD","title":"  "}'), 'a free track needs a title');
select ok(private.valid_feed_music('{"provider":"deezer","kind":"track","id":"3881984701","title":"Coming Up Roses","artist":"Harry Styles","cover":"https://cdn-images.dzcdn.net/images/cover/fee004942feff253f7bbca63740ab519/250x250-000000-80-0-0.jpg"}'), 'a chart song with a Deezer cover is music');
select ok(not private.valid_feed_music('{"provider":"deezer","kind":"track","id":"3881984701","title":"Coming Up Roses","cover":"https://evil.example/cover.jpg"}'), 'a Deezer cover on another host is refused');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a4', '', null, null, '{"provider":"audius","kind":"track","id":"D7KyD","title":" Lo-fi ","artist":"  ","cover":"https://creatornode.audius.co/content/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/480x480.jpg"}')$$, 'a free track is a post');
select is((select music from public.list_feed() where id = '00000000-0000-4000-8000-0000000000a4'),
  '{"id":"D7KyD","kind":"track","cover":"https://creatornode.audius.co/content/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/480x480.jpg","title":"Lo-fi","provider":"audius"}'::jsonb,
  'an empty artist is left out and the cover stays on Audius');
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000a4', 'hay quá')$$, 'a friend comments on it');
select throws_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c8', '00000000-0000-4000-8000-0000000000a4', 'x', '00000000-0000-4000-8000-0000000000c9')$$, 'P0001', 'comment not found', 'a reply to a missing comment is refused');
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select lives_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000a4', 'cảm ơn', '00000000-0000-4000-8000-0000000000c2')$$, 'the author answers that comment');
select throws_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-0000000000a3', 'lạc chỗ', '00000000-0000-4000-8000-0000000000c2')$$, 'P0001', 'comment not found', 'a reply has to sit under the same post');
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.react_to_feed_comment('00000000-0000-4000-8000-0000000000c3', true)$$, 'a friend hearts the reply');
select lives_ok($$select public.react_to_feed_comment('00000000-0000-4000-8000-0000000000c3', true)$$, 'a second heart adds nothing');
select is((select hearts::text || ' ' || mine_heart::text || ' ' || coalesce(reply_author, '') from public.list_feed_comments('00000000-0000-4000-8000-0000000000a4') where id = '00000000-0000-4000-8000-0000000000c3'), '1 true Bình', 'the reply shows one heart and who it answers');
select lives_ok($$select public.react_to_feed_comment('00000000-0000-4000-8000-0000000000c3', false)$$, 'the heart comes off');
select is((select hearts::text || ' ' || mine_heart::text from public.list_feed_comments('00000000-0000-4000-8000-0000000000a4') where id = '00000000-0000-4000-8000-0000000000c3'), '0 false', 'and the count follows');
reset role;
select is((select title from public.notifications where user_id = '00000000-0000-4000-8000-000000000e02' and category = 'feed_comment'), 'An trả lời bình luận của bạn', 'the person who was answered is told');

-- Sharing a friend's post again. A line on Home for the two of them; nobody else, and no inbox item.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e05');
select throws_ok($$select public.repost_feed_post('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a4')$$, 'P0001', 'post not found', 'a stranger cannot repost a post');
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select throws_ok($$select public.repost_feed_post('00000000-0000-4000-8000-0000000000b0', '00000000-0000-4000-8000-0000000000a4')$$, 'P0001', 'cannot repost', 'the author cannot repost their own post');
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.repost_feed_post('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a4')$$, 'a friend reposts');
select lives_ok($$select public.repost_feed_post('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a4')$$, 'reposting it again after a lost answer is no error');
select lives_ok($$select public.repost_feed_post('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000a4')$$, 'posting the same one under another id adds nothing');
select is((select count(*)::text || ' ' || coalesce(max(reposter_name), '') from public.list_feed() where id = '00000000-0000-4000-8000-0000000000a4'), '2 Bình', 'the friend sees the post and their repost');
select is((select repost_id is not null from public.list_feed(null, null, 1)), true, 'the repost is the newest line on the board');
select is((select mine_repost from public.get_feed_post('00000000-0000-4000-8000-0000000000a4')), true, 'the post itself remembers that this person reposted it');
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select is((select count(*)::text || ' ' || coalesce(max(reposter_name), '') from public.list_feed() where repost_id is not null), '1 Bình', 'the author sees that repost on their board');
select pg_temp.as('00000000-0000-4000-8000-000000000e03');
select is((select count(*) from public.list_feed() where repost_id is not null), 0::bigint, 'a friend of the author who is not a friend of the reposter does not');
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.unrepost_feed_post('00000000-0000-4000-8000-0000000000a4')$$, 'the repost comes off');
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select is((select count(*) from public.list_feed() where repost_id is not null), 0::bigint, 'and leaves the author''s board');
reset role;
select is((select count(*) from public.notifications where category = 'feed_repost'), 0::bigint, 'taking the repost off takes the author''s note with it');

-- 0086. The author is told about a repost; a repost row also carries the time of the post itself.
update public.feed_posts set created_at = now() - interval '1 day' where id = '00000000-0000-4000-8000-0000000000a4';
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.repost_feed_post('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-0000000000a4')$$, 'the friend reposts again');
select is((select (created_at - posted_at)::text from public.list_feed() where repost_id is not null), '1 day', 'the repost sorts by its own time and still says when the post was written');
select is((select (created_at = posted_at)::text from public.list_feed() where repost_id is null and id = '00000000-0000-4000-8000-0000000000a4'), 'true', 'for the post itself the two times are one');
reset role;
select is((select title || ':' || action_path from public.notifications where user_id = '00000000-0000-4000-8000-000000000e01' and category = 'feed_repost'),
  'Bình đã đăng lại bài viết của bạn:/feed/00000000-0000-4000-8000-0000000000a4', 'the author is told once about the repost');
select ok(private.push_allowed('00000000-0000-4000-8000-000000000e01', 'feed_repost'), 'and it is pushed unless they turn that kind off');

-- The author corrects the words.
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select throws_ok($$select public.edit_feed_post('00000000-0000-4000-8000-0000000000a3', 'của tôi')$$, 'P0001', 'post not found', 'a friend cannot edit the author''s post');
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select is((select (edited_at is null)::text from public.get_feed_post('00000000-0000-4000-8000-0000000000a3')), 'true', 'a post that was never edited says so');
select lives_ok($$select public.edit_feed_post('00000000-0000-4000-8000-0000000000a3', '  nghe thử đi  ')$$, 'the author edits the words');
select is((select body || ' ' || (edited_at is not null)::text from public.get_feed_post('00000000-0000-4000-8000-0000000000a3')), 'nghe thử đi true', 'the post has the new words, trimmed, and is marked as edited');
select is((select body || ' ' || (edited_at is not null)::text from public.list_feed() where id = '00000000-0000-4000-8000-0000000000a3'), 'nghe thử đi true', 'the board shows the same');
select lives_ok($$select public.edit_feed_post('00000000-0000-4000-8000-0000000000a3', '')$$, 'a post with music may lose its words');
select lives_ok($$select public.post_to_feed('00000000-0000-4000-8000-0000000000a5', 'chỉ có chữ')$$, 'a post of words alone');
select throws_ok($$select public.edit_feed_post('00000000-0000-4000-8000-0000000000a5', '   ')$$, 'P0001', 'post is empty', 'cannot be emptied');
select throws_ok($$select public.edit_feed_post('00000000-0000-4000-8000-0000000000a5', repeat('a', 1001))$$, 'P0001', 'post too long', 'or made longer than a post may be');

-- Who reacted.
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.react_to_feed_post('00000000-0000-4000-8000-0000000000a3', 'wow')$$, 'one friend reacts');
select pg_temp.as('00000000-0000-4000-8000-000000000e03');
select lives_ok($$select public.react_to_feed_post('00000000-0000-4000-8000-0000000000a3', 'heart')$$, 'another friend reacts');
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select is((select string_agg(name || ':' || reaction, ',' order by name) from public.list_feed_reactions('00000000-0000-4000-8000-0000000000a3')), 'Bình:wow,Chi:heart', 'the author reads who reacted with what');
select pg_temp.as('00000000-0000-4000-8000-000000000e05');
select throws_ok($$select * from public.list_feed_reactions('00000000-0000-4000-8000-0000000000a3')$$, 'P0001', 'post not found', 'a stranger does not');

-- Removing a comment or a post leaves no note that leads to it.
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select lives_ok($$select public.delete_feed_comment('00000000-0000-4000-8000-0000000000c3')$$, 'the author removes their answer');
reset role;
select is((select count(*) from public.notifications where dedupe_key = 'feedreply:00000000-0000-4000-8000-0000000000c3'), 0::bigint, 'and the note about that answer leaves the other person''s inbox');
select is((select count(*) from public.notifications where dedupe_key = 'feedcomment:00000000-0000-4000-8000-0000000000a4:00000000-0000-4000-8000-000000000e02'), 1::bigint, 'the note about the friend''s comment stays while the comment does');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.delete_feed_comment('00000000-0000-4000-8000-0000000000c2')$$, 'the friend removes their only comment under the post');
reset role;
select is((select count(*) from public.notifications where dedupe_key = 'feedcomment:00000000-0000-4000-8000-0000000000a4:00000000-0000-4000-8000-000000000e02'), 0::bigint, 'and the author''s note about it goes too');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e02');
select lives_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000a3', 'bài này hay')$$, 'a friend comments on another post');
select pg_temp.as('00000000-0000-4000-8000-000000000e03');
select lives_ok($$select public.comment_on_feed_post('00000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000a3', 'đồng ý', '00000000-0000-4000-8000-0000000000c4')$$, 'and another friend answers that comment');
reset role;
select is((select count(*) from public.notifications where action_path = '/feed/00000000-0000-4000-8000-0000000000a3' and category <> 'feed_post'), 5::bigint, 'two reactions, a comment, and an answer told to both the commenter and the author are in inboxes');
set local role authenticated;
select pg_temp.as('00000000-0000-4000-8000-000000000e01');
select lives_ok($$select public.delete_feed_post('00000000-0000-4000-8000-0000000000a3')$$, 'the author removes that post');
select lives_ok($$select public.delete_feed_post('00000000-0000-4000-8000-0000000000a4')$$, 'and the reposted one');
reset role;
select is((select count(*) from public.notifications where category like 'feed%' and action_path in ('/feed/00000000-0000-4000-8000-0000000000a3', '/feed/00000000-0000-4000-8000-0000000000a4')), 0::bigint, 'nothing in any inbox leads to a removed post, the note about an answer and the one about the repost included');
select is((select count(*) from public.reminders where category like 'feed%' and status = 'pending' and payload->>'action_path' in ('/feed/00000000-0000-4000-8000-0000000000a3', '/feed/00000000-0000-4000-8000-0000000000a4')), 0::bigint, 'and no push about it is still waiting');

select * from finish();
rollback;
