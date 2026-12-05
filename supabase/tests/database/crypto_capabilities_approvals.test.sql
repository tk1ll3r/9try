-- Disposable local database only; all fixtures roll back.
-- Tests 0132_crypto_capabilities_approvals_catalogue.sql: capabilities, approver eligibility, the
-- requester-only cancel, action tiers, the critical-rule switch, the log's event names, the catalogue.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
-- These calls stand for the gateway: dual mode inside this rolled-back transaction.
update private.crypto_settings set attestation_mode = 'dual', gateway_secret = null where singleton;
update public.admin_roles set revoked_at = now() where revoked_at is null;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000d2' || lpad(p, 3, '0'))::uuid $$;
create function pg_temp.s(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000d3' || lpad(p, 3, '0'))::uuid $$;
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user::text, true), set_config('crypto.gw', '', true) $$;

-- a: an established crypto_admin; b: a crypto_admin made today; c: another established one;
-- d: a security auditor.
insert into auth.users(id, email, created_at) values
  (pg_temp.u('1'), 'cap-a@cap.invalid', now() - interval '90 days'),
  (pg_temp.u('2'), 'cap-b@cap.invalid', now()),
  (pg_temp.u('3'), 'cap-c@cap.invalid', now() - interval '90 days'),
  (pg_temp.u('4'), 'cap-d@cap.invalid', now() - interval '90 days');
insert into public.admin_roles(user_id, role, scope, granted_at) values
  (pg_temp.u('1'), 'crypto_admin', '*', now() - interval '60 days'),
  (pg_temp.u('2'), 'crypto_admin', '*', now()),
  (pg_temp.u('3'), 'crypto_admin', '*', now() - interval '60 days'),
  (pg_temp.u('4'), 'security_auditor', '*', now() - interval '60 days')
on conflict (user_id, role, scope) do update set revoked_at = null, granted_at = excluded.granted_at;
insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at) values
  (pg_temp.s('1'), pg_temp.u('1'), 'jkt-cap-test-thumbprint-01', now() + interval '1 hour'),
  (pg_temp.s('2'), pg_temp.u('2'), 'jkt-cap-test-thumbprint-02', now() + interval '1 hour'),
  (pg_temp.s('3'), pg_temp.u('3'), 'jkt-cap-test-thumbprint-03', now() + interval '1 hour'),
  (pg_temp.s('4'), pg_temp.u('4'), 'jkt-cap-test-thumbprint-04', now() + interval '1 hour');

-- ---- 1. Capabilities ----------------------------------------------------------------------------------------
select is(private.crypto_capabilities(pg_temp.u('1')), array['read', 'operate', 'approve', 'audit'], 'a crypto_admin reads, operates, approves and audits');
select is(private.crypto_capabilities(pg_temp.u('4')), array['read', 'audit'], 'a security auditor reads and audits');

set local role authenticated;
select pg_temp.as_user(pg_temp.u('4'));
select ok(public.crypto_overview(pg_temp.s('4')) ? 'chain', 'the auditor reads the overview');
select throws_ok(format('select public.crypto_close_detections(%L::uuid, array[1]::bigint[], %L)', pg_temp.s('4'), 'closing as auditor'),
  '42501', 'not authorized', 'the auditor cannot close detections');
reset role;

-- ---- 2. Approvals --------------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select set_config('test.req', (public.crypto_request_approval(pg_temp.s('1'), 'rule_disable', 'H6', 'chain noise under test'))->>'id', true);
select ok(current_setting('test.req') <> '', 'a crypto_admin asks to switch H6 off');

select pg_temp.as_user(pg_temp.u('3'));
select throws_ok(format('select public.crypto_cancel_approval(%L::uuid, %L::uuid)', pg_temp.s('3'), current_setting('test.req')),
  'P0001', 'approval cannot be cancelled', 'someone else cannot cancel the request');

select pg_temp.as_user(pg_temp.u('2'));
select throws_ok(format('select public.crypto_decide_approval(%L::uuid, %L::uuid, %L, %L)', pg_temp.s('2'), current_setting('test.req'), 'approve', 'looks fine'),
  '42501', 'approval_ineligible', 'an admin made today cannot approve (account and role too new)');
select lives_ok(format('select public.crypto_decide_approval(%L::uuid, %L::uuid, %L, %L)', pg_temp.s('2'), current_setting('test.req'), 'reject', 'not convinced'),
  'but anyone with the role may reject');
reset role;

-- A second, older account that the requester got its role for: still not a second person.
insert into public.crypto_approvals(kind, target, args, reason, requested_by, status, decided_by, decided_at)
values ('role_grant', pg_temp.u('3')::text, '{"role":"crypto_admin"}', 'make c an admin', pg_temp.u('1'), 'executed', pg_temp.u('1'), now() - interval '2 days');
select is(private.crypto_approver_eligible(pg_temp.u('3'), pg_temp.u('1')), false, 'an admin the requester granted in the last 30 days is not eligible for the requester');
select is(private.crypto_approver_eligible(pg_temp.u('1'), pg_temp.u('3')), true, 'the other way round, an established admin is eligible');

set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select set_config('test.req2', (public.crypto_request_approval(pg_temp.s('1'), 'rule_disable', 'H10', 'log agreement noise'))->>'id', true);
select pg_temp.as_user(pg_temp.u('3'));
select throws_ok(format('select public.crypto_decide_approval(%L::uuid, %L::uuid, %L, %L)', pg_temp.s('3'), current_setting('test.req2'), 'approve', 'sure'),
  '42501', 'approval_ineligible', 'the sock-puppet loophole is closed');
reset role;

-- With no eligible second admin, the requester waits 30 minutes and self-approves (H14 raised).
update public.crypto_approvals set requested_at = now() - interval '31 minutes' where id = current_setting('test.req2')::uuid;
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select is((public.crypto_decide_approval(pg_temp.s('1'), current_setting('test.req2')::uuid, 'approve', 'alone and waited'))->>'self_approved', 'true',
  'a solo admin (the others are not eligible) self-approves after 30 minutes');
reset role;
select ok(exists (select 1 from public.crypto_detections d where d.rule_id = 'H14' and d.evidence->>'approval_id' = current_setting('test.req2')), 'and H14 is raised');

-- ---- 3. Tiers: switching off a critical rule needs the approval; other rules do not --------------------------------
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select throws_ok(format('select public.crypto_set_detection_rule(%L::uuid, %L, false)', pg_temp.s('1'), 'H6'),
  '42501', 'approval_required', 'H6 cannot be switched off without an approval');
select is((public.crypto_set_detection_rule(pg_temp.s('1'), 'H10', false))->>'approval_id', current_setting('test.req2'),
  'H10 goes off with its approval, which is recorded on the change');
select lives_ok(format('select public.crypto_set_detection_rule(%L::uuid, %L, false)', pg_temp.s('1'), 'H8'), 'a non-critical rule is one operator''s switch');
reset role;
select is(private.crypto_action_tier('key_retire_early'), 'single', 'retiring a key early is tightening: one person');

-- ---- 4. The log -----------------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));
select lives_ok(format('select public.crypto_log_event(%L::uuid, %L, %L::jsonb, %L)', pg_temp.s('1'), 'client.export_checked', '{}', 'read'), 'the console logs client.* events');
select throws_ok(format('select public.crypto_log_event(%L::uuid, %L, %L::jsonb, %L)', pg_temp.s('1'), 'evidence_forged', '{}', 'operate'),
  '22023', 'event type not allowed', 'an event name outside client.* and the gateway''s own is refused');
reset role;

-- ---- 5. One catalogue ---------------------------------------------------------------------------------------------
select is(private.crypto_requirement_ref('T9-SR-04') || ' ' || private.crypto_requirement_ref('T9-SR-15') || ' ' || private.crypto_requirement_ref('SR-04@0065'),
  'SR-04 CR-06 GW-04', 'old ids resolve: the brief''s SR, the product''s CR, the first gateway list GW');
select is((select count(*)::int from public.crypto_requirements where id like 'T9-%'), 0, 'no T9- id is left in the catalogue');

select * from finish();
rollback;
