begin;
create extension if not exists pgtap with schema extensions;
select plan(44);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction (0131 makes v3 the default;
-- the signed door itself is tested in gateway_attestation_v3.test.sql).
update private.crypto_settings set attestation_mode = 'dual' where singleton;

-- Fixture users:
-- a1 = 9901 (app_admin + crypto_admin)
-- a2 = 9902 (app_admin + crypto_admin)
-- u1 = 9903 (regular user to promote / test)
-- u2 = 9904 (regular user to delete)
-- s1 = 9911 (a1 crypto session), s2 = 9912 (a2 crypto session)

-- Clear any pre-seeded active crypto_admin rows inside this transaction so solo-admin tests are deterministic.
update public.admin_roles set revoked_at = now() where revoked_at is null;
update public.feature_grants set revoked_at = now() where feature = 'app_admin' and revoked_at is null;

insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-000000009901', 'soc-a1@example.test'),
  ('00000000-0000-4000-8000-000000009902', 'soc-a2@example.test'),
  ('00000000-0000-4000-8000-000000009903', 'soc-u1@example.test'),
  ('00000000-0000-4000-8000-000000009904', 'soc-u2@example.test');

insert into public.profiles(id, display_name, username) values
  ('00000000-0000-4000-8000-000000009901', 'Admin One', 'soc_a1'),
  ('00000000-0000-4000-8000-000000009902', 'Admin Two', 'soc_a2'),
  ('00000000-0000-4000-8000-000000009903', 'Member One', 'soc_u1'),
  ('00000000-0000-4000-8000-000000009904', 'Member Two', 'soc_u2')
on conflict (id) do update set display_name = excluded.display_name, username = excluded.username;

-- Break-glass SQL grants (outside authenticated role) must NOT require approval.
insert into public.admin_roles(user_id, role, scope) values
  ('00000000-0000-4000-8000-000000009901', 'crypto_admin', '*'),
  ('00000000-0000-4000-8000-000000009902', 'crypto_admin', '*');

insert into public.feature_grants(user_id, feature) values
  ('00000000-0000-4000-8000-000000009901', 'app_admin'),
  ('00000000-0000-4000-8000-000000009902', 'app_admin');

-- Both admins are established (0132: an approver needs a 30-day account and a 7-day role).
update auth.users set created_at = now() - interval '60 days'
where id in ('00000000-0000-4000-8000-000000009901', '00000000-0000-4000-8000-000000009902');
update public.admin_roles set granted_at = now() - interval '30 days'
where user_id in ('00000000-0000-4000-8000-000000009901', '00000000-0000-4000-8000-000000009902') and revoked_at is null;

-- Ensure gateway attestation is off for direct pgTAP RPC calls
update private.crypto_settings set gateway_secret = null where singleton;

-- Register crypto sessions for a1 and a2
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select public.crypto_register_session('00000000-0000-4000-8000-000000009911', 'jkt-soc-a1-0123456789abcdefghijklmnopqrstuvwxyz', now() + interval '5 minutes');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select public.crypto_register_session('00000000-0000-4000-8000-000000009912', 'jkt-soc-a2-0123456789abcdefghijklmnopqrstuvwxyz', now() + interval '5 minutes');

-- 1. Unauthorized regular user is blocked on all new RPCs
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009903', true);
select throws_ok($$ select public.admin_request_approval('account_delete', '00000000-0000-4000-8000-000000009904', '{}', 'spam') $$, 'P0001', 'not allowed', 'regular user cannot request admin approval');
select throws_ok($$ select public.admin_my_approvals() $$, 'P0001', 'not allowed', 'regular user cannot list admin approvals');
select throws_ok($$ select public.crypto_admin_trail('00000000-0000-4000-8000-000000009911') $$, '42501', 'not authorized', 'regular user cannot read admin trail');
select throws_ok($$ select public.crypto_list_approvals('00000000-0000-4000-8000-000000009911') $$, '42501', 'not authorized', 'regular user cannot list crypto approvals');

-- 2. Unapproved high-risk actions are blocked at DB layer; low-risk grants still work
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'role.grant', '{"role":"crypto_admin"}'::jsonb, 'promote') $$,
  '42501', 'approval_required', 'admin_account_action blocks unapproved crypto_admin grant'
);
select ok(to_regprocedure('public.crypto_account_action(uuid,uuid,text,jsonb,text)') is null, 'the old /crypto account path is gone, so /admin is the only way to ask for a grant (0132)');
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.grant', '{"feature":"app_admin"}'::jsonb, 'promote app') $$,
  '42501', 'approval_required', 'admin_account_action blocks unapproved app_admin grant'
);
select throws_ok(
  $$ select public.admin_prepare_account_deletion('00000000-0000-4000-8000-000000009904', 'soc_u2', 'cleanup test') $$,
  '42501', 'approval_required', 'admin_prepare_account_deletion blocks unapproved deletion'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'role.grant', '{"role":"security_auditor"}'::jsonb, 'read-only auditor') $$,
  'security_auditor grant does not require two-person approval'
);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.grant', '{"feature":"couple_expenses"}'::jsonb, 'normal feature') $$,
  'couple_expenses feature grant does not require two-person approval'
);

-- 3. Two-person approval flow for app_admin grant + duplicate guard + single-use enforcement
select set_config(
  'test.app_req_id',
  (public.admin_request_approval('role_grant', '00000000-0000-4000-8000-000000009903', '{"role":"app_admin"}'::jsonb, 'new moderator'))->>'id',
  true
);
select ok(current_setting('test.app_req_id') <> '', 'a1 submits app_admin approval request');

select throws_ok(
  $$ select public.admin_request_approval('role_grant', '00000000-0000-4000-8000-000000009903', '{"role":"app_admin"}'::jsonb, 'duplicate') $$,
  '23505', null, 'duplicate open approval for same (kind, target, role) is rejected'
);

-- a1 cannot self-approve while a2 is also an active crypto_admin
select throws_ok(
  format($$ select public.crypto_decide_approval('00000000-0000-4000-8000-000000009911', %L::uuid, 'approve', 'self ok') $$, current_setting('test.app_req_id')),
  '42501', 'approval_self', 'requester cannot self-approve when another crypto_admin exists'
);

-- a2 approves a1's request
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select is(
  (public.crypto_decide_approval('00000000-0000-4000-8000-000000009912', current_setting('test.app_req_id')::uuid, 'approve', 'verified shift handoff'))->>'status',
  'approved', 'second crypto_admin approves the request'
);

-- a2 cannot consume a1's approval (requester must execute)
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.grant', '{"feature":"app_admin"}'::jsonb, 'wrong executor') $$,
  '42501', 'approval_required', 'different actor cannot consume requester approval'
);

-- a1 executes app_admin grant -> succeeds and marks approval executed
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.grant', '{"feature":"app_admin"}'::jsonb, 'new moderator') $$,
  'requester executes approved app_admin grant'
);
reset role;
select is(
  (select status from public.crypto_approvals where id = current_setting('test.app_req_id')::uuid),
  'executed', 'approval is marked executed after single use'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);

-- Revoke and re-grant app_admin (tests ON CONFLICT DO UPDATE path!): must require a fresh approval
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.revoke', '{"feature":"app_admin"}'::jsonb, 'temp pause') $$,
  'revoking app_admin works without approval'
);
select throws_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.grant', '{"feature":"app_admin"}'::jsonb, 're-grant without new approval') $$,
  '42501', 'approval_required', 're-granting revoked app_admin requires a fresh approval'
);

-- 4. Re-grant with fresh approval verifies ON CONFLICT DO UPDATE consumes approval exactly once
select set_config(
  'test.regrant_id',
  (public.admin_request_approval('role_grant', '00000000-0000-4000-8000-000000009903', '{"role":"app_admin"}'::jsonb, 're-grant after pause'))->>'id',
  true
);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select public.crypto_decide_approval('00000000-0000-4000-8000-000000009912', current_setting('test.regrant_id')::uuid, 'approve', 'approved regrant');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select lives_ok(
  $$ select public.admin_account_action('00000000-0000-4000-8000-000000009903', 'feature.grant', '{"feature":"app_admin"}'::jsonb, 're-grant after pause') $$,
  're-granting revoked app_admin succeeds with one fresh approval (no double consumption)'
);

-- 5. Account deletion two-person flow + key_retire approval flow + cancel
select set_config(
  'test.del_req_id',
  (public.admin_request_approval('account_delete', '00000000-0000-4000-8000-000000009904', '{}'::jsonb, 'spam account'))->>'id',
  true
);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select public.crypto_decide_approval('00000000-0000-4000-8000-000000009912', current_setting('test.del_req_id')::uuid, 'approve', 'confirmed spam');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select lives_ok(
  $$ select public.admin_prepare_account_deletion('00000000-0000-4000-8000-000000009904', '@soc_u2', 'spam account') $$,
  'approved account deletion succeeds'
);

-- Key retire: tightening, so one operator by default (0132 tiers), reviewed afterwards.
select is(
  (public.crypto_take_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-single-01'))->>'tier', 'single',
  'early key retirement needs no second person by default (tier single)'
);
-- The approval mechanics below run with the tier set to dual, as an owner may configure it.
reset role;
update private.crypto_action_tiers set tier = 'dual' where action = 'key_retire_early';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select throws_ok(
  $$ select public.crypto_take_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-old-01') $$,
  '42501', 'approval_required', 'key retire take fails without approval'
);
select set_config(
  'test.key_req_id',
  (public.crypto_request_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-old-01', 'suspected exposure'))->>'id',
  true
);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select public.crypto_decide_approval('00000000-0000-4000-8000-000000009912', current_setting('test.key_req_id')::uuid, 'approve', 'retire immediately');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select is(
  (public.crypto_take_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-old-01'))->>'kid',
  'kid-old-01', 'approved key retire consumes approval cleanly'
);

-- 6. Expiry tests: pending > 24h -> approval_expired; approved > 1h -> approval_required
select set_config(
  'test.exp_req_id',
  (public.crypto_request_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-exp-02', 'expiring request'))->>'id',
  true
);
reset role;
update public.crypto_approvals set expires_at = now() - interval '1 minute' where id = current_setting('test.exp_req_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select throws_ok(
  format($$ select public.crypto_decide_approval('00000000-0000-4000-8000-000000009912', %L::uuid, 'approve', 'too late') $$, current_setting('test.exp_req_id')),
  'P0001', 'approval_expired', 'deciding an expired pending approval fails with approval_expired'
);
-- Once expired, a new request for the same key can be created
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select set_config(
  'test.exp_exec_id',
  (public.crypto_request_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-exp-02', 'fresh request after expiry'))->>'id',
  true
);
select ok(current_setting('test.exp_exec_id') <> '', 'new request allowed after previous one expired');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009902', true);
select public.crypto_decide_approval('00000000-0000-4000-8000-000000009912', current_setting('test.exp_exec_id')::uuid, 'approve', 'approved window');
reset role;
update public.crypto_approvals set execute_by = now() - interval '1 minute' where id = current_setting('test.exp_exec_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select throws_ok(
  $$ select public.crypto_take_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-exp-02') $$,
  '42501', 'approval_required', 'approved window past 1h cannot be executed'
);

-- 7. Solo crypto_admin 30-minute self-approval + H14 detection
reset role;
update public.admin_roles set revoked_at = now() where user_id = '00000000-0000-4000-8000-000000009902' and role = 'crypto_admin';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select is((public.crypto_list_approvals('00000000-0000-4000-8000-000000009911')->>'solo_crypto_admin')::boolean, true, 'solo_crypto_admin is true when only one active crypto_admin exists');

select set_config(
  'test.solo_req_id',
  (public.crypto_request_key_retire_approval('00000000-0000-4000-8000-000000009911', 'kid-solo-03', 'emergency key retire'))->>'id',
  true
);
select throws_ok(
  format($$ select public.crypto_decide_approval('00000000-0000-4000-8000-000000009911', %L::uuid, 'approve', 'too early') $$, current_setting('test.solo_req_id')),
  'P0001', 'approval_wait', 'solo crypto_admin cannot self-approve before 30 minutes'
);

reset role;
update public.crypto_approvals set requested_at = now() - interval '31 minutes' where id = current_setting('test.solo_req_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select is(
  (public.crypto_decide_approval('00000000-0000-4000-8000-000000009911', current_setting('test.solo_req_id')::uuid, 'approve', 'solo emergency verified'))->>'self_approved',
  'true', 'solo crypto_admin can self-approve after 30 minutes'
);
reset role;
select ok(
  exists (
    select 1 from public.crypto_detections d
    where d.rule_id = 'H14'
      and d.fingerprint = 'H14|approval|' || current_setting('test.solo_req_id')
      and d.status = 'open'
  ),
  'solo self-approval raises an open H14 detection'
);
select ok(
  exists (
    select 1 from public.crypto_security_events e
    where e.event_type = 'approval_self_approved'
      and e.metadata->>'approval_id' = current_setting('test.solo_req_id')
  ),
  'solo self-approval appends approval_self_approved to the security chain'
);

-- Cancel approval by requester on /admin
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009901', true);
select set_config(
  'test.cancel_id',
  (public.admin_request_approval('role_grant', '00000000-0000-4000-8000-000000009903', '{"role":"crypto_admin"}'::jsonb, 'cancel me'))->>'id',
  true
);
select is(
  (public.admin_cancel_approval(current_setting('test.cancel_id')::uuid))->>'status',
  'cancelled', 'requester can cancel own pending approval'
);

-- 8. Admin trail & strict review state transitions
select ok(
  ((public.crypto_admin_trail('00000000-0000-4000-8000-000000009911', 'unreviewed', 10)->'counts'->>'unreviewed')::integer) >= 1,
  'crypto_admin_trail lists unreviewed admin events'
);

select set_config(
  'test.trail_id',
  (public.crypto_admin_trail('00000000-0000-4000-8000-000000009911', 'unreviewed', 1)->'items'->0->>'id'),
  true
);

-- Cannot jump unreviewed -> resolved
select throws_ok(
  format($$ select public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[%s::bigint], 'resolved', 'skipping suspicious') $$, current_setting('test.trail_id')),
  'P0001', 'invalid review transition', 'unreviewed -> resolved is rejected'
);

-- unreviewed -> ok works without note
select is(
  (public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[current_setting('test.trail_id')::bigint], 'ok', null))->>'updated',
  '1', 'unreviewed -> ok succeeds'
);

-- ok -> resolved is rejected
select throws_ok(
  format($$ select public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[%s::bigint], 'resolved', 'not suspicious') $$, current_setting('test.trail_id')),
  'P0001', 'invalid review transition', 'ok -> resolved is rejected'
);

-- ok -> suspicious requires note 3..300
select throws_ok(
  format($$ select public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[%s::bigint], 'suspicious', 'no') $$, current_setting('test.trail_id')),
  'P0001', 'a note of 3 to 300 characters is required', 'suspicious requires a 3..300 char note'
);
select is(
  (public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[current_setting('test.trail_id')::bigint], 'suspicious', 'unusual time window'))->>'verdict',
  'suspicious', 'ok -> suspicious succeeds with note'
);

-- suspicious -> ok is rejected; suspicious -> resolved succeeds
select throws_ok(
  format($$ select public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[%s::bigint], 'ok', null) $$, current_setting('test.trail_id')),
  'P0001', 'invalid review transition', 'suspicious -> ok is rejected'
);
select is(
  (public.crypto_review_admin_events('00000000-0000-4000-8000-000000009911', array[current_setting('test.trail_id')::bigint], 'resolved', 'confirmed legitimate ticket'))->>'verdict',
  'resolved', 'suspicious -> resolved succeeds with note'
);

-- 9. Overview & admin_health enrichment + hash chain verification
select ok(
  (public.crypto_overview('00000000-0000-4000-8000-000000009911') ? 'reviews')
  and (public.crypto_overview('00000000-0000-4000-8000-000000009911') ? 'approvals'),
  'crypto_overview exposes reviews and approvals summaries'
);
select ok(
  (public.admin_health() ? 'suspended_users'),
  'admin_health exposes suspended_users count'
);
select is(
  (public.crypto_verify_chain('00000000-0000-4000-8000-000000009911'::uuid)->>'ok')::boolean,
  true, 'security event hash chain stays intact across all approval & review events'
);

reset role;
select * from finish();
rollback;
