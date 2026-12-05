-- Disposable local database only; all fixtures roll back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

insert into auth.users(id, instance_id, aud, role, email)
values
 ('00000000-0000-4000-8000-000000008801','00000000-0000-0000-0000-000000000000','authenticated','authenticated','acc-admin@example.invalid'),
 ('00000000-0000-4000-8000-000000008802','00000000-0000-0000-0000-000000000000','authenticated','authenticated','acc-alice@example.invalid'),
 ('00000000-0000-4000-8000-000000008803','00000000-0000-0000-0000-000000000000','authenticated','authenticated','acc-bob@example.invalid');
update public.profiles set username = 'acc_admin' where id = '00000000-0000-4000-8000-000000008801';
update public.profiles set username = 'acc_alice', display_name = 'Alice' where id = '00000000-0000-4000-8000-000000008802';
update public.profiles set username = 'acc_bob' where id = '00000000-0000-4000-8000-000000008803';
-- Only this test's admin is active, so the last-admin guard can be tested.
update public.admin_roles set revoked_at = now() where revoked_at is null;
insert into public.admin_roles(user_id, role, scope) values ('00000000-0000-4000-8000-000000008801', 'crypto_admin', '*');
insert into public.feed_posts(id, author_id, body) values ('00000000-0000-4000-8000-000000008831', '00000000-0000-4000-8000-000000008802', 'hello from alice');
insert into public.feed_comments(id, post_id, author_id, body) values ('00000000-0000-4000-8000-000000008832', '00000000-0000-4000-8000-000000008831', '00000000-0000-4000-8000-000000008803', 'hi alice');
insert into auth.sessions(id, user_id) values (gen_random_uuid(), '00000000-0000-4000-8000-000000008802'), (gen_random_uuid(), '00000000-0000-4000-8000-000000008802');

select is(has_function_privilege('anon','public.crypto_account_action(uuid, uuid, text, jsonb, text)','EXECUTE'),false,'anonymous callers cannot change accounts');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000008801',true);
select public.crypto_register_session('00000000-0000-4000-8000-000000008811','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-', now() + interval '5 minutes');

select is((public.crypto_accounts('00000000-0000-4000-8000-000000008811','acc_al')->>'total')::integer,1,'the list finds an account by part of its username');
select is((public.crypto_accounts('00000000-0000-4000-8000-000000008811','acc-bob@example')->'items'->0->>'username'),'acc_bob','the list finds an account by email');
select is((public.crypto_accounts('00000000-0000-4000-8000-000000008811','','admins')->>'total')::integer,1,'the admins filter lists the one active admin');
select is((public.crypto_account('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802')->'counts'->>'posts')::integer,1,'the detail counts the posts');
select is((public.crypto_account('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802')->'auth'->>'sessions')::integer,2,'the detail counts the sign-in sessions');

select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','profile.update','{"display_name":"A"}','') $$,'22023','a reason of 3 to 300 characters is required','a change needs a reason');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','drop.everything','{}','testing') $$,'22023','unknown account action','an unknown action is refused');

select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','profile.update','{"display_name":"Alice Nguyen","bio":"edited"}','fix the name') $$,'the admin edits a profile');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','profile.update','{"username":"acc_bob"}','rename') $$,'23505','username already taken','a username in use is refused');

select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','friend.add','{"other_id":"00000000-0000-4000-8000-000000008803"}','they asked for it') $$,'the admin makes two accounts friends');
reset role;
insert into public.crypto_approvals (kind, target, args, reason, status, requested_by, decided_by, decided_at, decision_note, execute_by)
values ('role_grant', '00000000-0000-4000-8000-000000008802', '{"role":"crypto_admin"}'::jsonb, 'second admin', 'approved', '00000000-0000-4000-8000-000000008801', '00000000-0000-4000-8000-000000008802', now(), 'approved in test', now() + interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000008801',true);
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','role.grant','{"role":"crypto_admin"}','second admin') $$,'the admin makes another admin');
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008803','feature.grant','{"feature":"couple_expenses"}','expense books') $$,'the admin grants a feature');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008803','feature.grant','{"feature":"crypto_admin"}','sneaky') $$,'22023','unknown feature','the admin capability is a role, not a feature');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008803','comment.delete','{"comment_id":"00000000-0000-4000-8000-000000008899"}','spam') $$,'P0002','comment not found','a comment of another account cannot be removed through this one');
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008803','comment.delete','{"comment_id":"00000000-0000-4000-8000-000000008832"}','spam') $$,'the admin removes a comment');
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','post.delete','{"post_id":"00000000-0000-4000-8000-000000008831"}','report') $$,'the admin removes a post');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','account.suspend','{"hours":24}','abuse') $$,'42501','remove the admin role before suspending this account','an admin account cannot be suspended directly');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008801','role.revoke','{"role":"crypto_admin"}','oops') $$,'42501','an admin cannot remove their own admin role','an admin cannot lock themselves out');
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','role.revoke','{"role":"crypto_admin"}','temporary') $$,'the admin removes the other admin role');
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','account.suspend','{"hours":24}','abuse') $$,'the admin suspends an account');
select lives_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','friend.remove','{"other_id":"00000000-0000-4000-8000-000000008803"}','separate them') $$,'the admin ends a friendship');
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008801','account.suspend','{"hours":1}','self') $$,'42501','an admin cannot suspend their own account','an admin cannot suspend themselves');
reset role;

select is((select display_name from public.profiles where id = '00000000-0000-4000-8000-000000008802'),'Alice Nguyen','the profile change is stored');
select is((select count(*) from public.feed_posts where id = '00000000-0000-4000-8000-000000008831'),0::bigint,'the post is gone');
select is((select count(*) from public.feature_grants where user_id = '00000000-0000-4000-8000-000000008803' and feature = 'couple_expenses' and revoked_at is null),1::bigint,'the feature is granted');
select ok((select banned_until > now() + interval '23 hours' from auth.users where id = '00000000-0000-4000-8000-000000008802'),'the suspension is set on the sign-in account');
select is((select count(*) from auth.sessions where user_id = '00000000-0000-4000-8000-000000008802'),0::bigint,'suspending ends every sign-in session');
select is((select count(*) from public.friendships where '00000000-0000-4000-8000-000000008802' in (requester_id, addressee_id)),0::bigint,'the friendship is gone');
select is((select metadata->>'reason' from public.crypto_security_events where event_type = 'account_post.delete' order by id desc limit 1),'report','the reason is in the chained log');
select ok((select metadata->'before'->>'display_name' = 'Alice' from public.crypto_security_events where event_type = 'account_profile.update' order by id desc limit 1),'the value before the change is in the chained log');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000008803',true);
select throws_ok($$ select public.crypto_account_action('00000000-0000-4000-8000-000000008811','00000000-0000-4000-8000-000000008802','account.unsuspend','{}','let me in') $$,'42501','not authorized','a normal account cannot change accounts');
reset role;

select * from finish();
rollback;
