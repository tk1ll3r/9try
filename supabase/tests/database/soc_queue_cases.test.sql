-- Disposable local database only; all fixtures roll back.
-- Tests 0138_soc_queue_and_cases.sql:
--   1) 2-tier SLA clocks (critical 15m/4h, high 1h/24h, medium 8h/3d, low 24h/7d) & breach filtering
--   2) Alert lifecycle (open -> triaged -> investigating -> resolved -> closed -> reopen), disposition, assignee validation
--   3) Auto-grouping in private.soc_tick() (>=2 alerts OR critical alert within 2h, attaching subsequent alerts to existing case)
--   4) Case lifecycle (create, detail + chronological timeline, update + reopen, notes, link/unlink alert)
--   5) Hash-chained audit log integrity after all transitions
--   6) Strict cross-org isolation & viewer read-only enforcement
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

update private.crypto_settings set gateway_secret = null, attestation_mode = 'dual' where singleton;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000e5' || lpad(p, 3, '0'))::uuid $$;

insert into auth.users(id, instance_id, aud, role, email, created_at) values
  (pg_temp.u('1'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'q-owner@p5.invalid', now() - interval '60 days'),
  (pg_temp.u('2'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'q-analyst@p5.invalid', now() - interval '60 days'),
  (pg_temp.u('3'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'q-viewer@p5.invalid', now() - interval '60 days'),
  (pg_temp.u('4'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'q-lab@p5.invalid', now() - interval '60 days');

insert into public.profiles(id, display_name, username) values
  (pg_temp.u('1'), 'SOC Owner', 'soc_owner_p5'),
  (pg_temp.u('2'), 'SOC Analyst', 'soc_analyst_p5'),
  (pg_temp.u('3'), 'SOC Viewer', 'soc_viewer_p5'),
  (pg_temp.u('4'), 'Lab Owner', 'lab_owner_p5')
on conflict (id) do update set display_name = excluded.display_name, username = excluded.username;

insert into public.admin_roles(user_id, role, scope, granted_at) values
  (pg_temp.u('1'), 'crypto_admin', '*', now() - interval '30 days'),
  (pg_temp.u('2'), 'crypto_admin', '*', now() - interval '30 days'),
  (pg_temp.u('3'), 'security_auditor', '*', now() - interval '30 days')
on conflict (user_id, role, scope) do update set revoked_at = null, granted_at = excluded.granted_at;

select set_config('soc.syncing_admin_role', 'on', true);
insert into soc.members(org_id, user_id, role)
select soc.platform_org_id(), pg_temp.u('2'), 'analyst'
union all
select soc.platform_org_id(), pg_temp.u('3'), 'viewer'
union all
select id, pg_temp.u('4'), 'owner' from soc.orgs where slug = 'lab'
on conflict (org_id, user_id) do update set role = excluded.role, revoked_at = null;
select set_config('soc.syncing_admin_role', '', true);

insert into public.crypto_admin_sessions(id, user_id, jkt, expires_at, idle_expires_at, acr, stepup_at) values
  (pg_temp.u('101'), pg_temp.u('1'), 'jkt-p5-u1-0000000000000001', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('102'), pg_temp.u('2'), 'jkt-p5-u2-0000000000000002', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('103'), pg_temp.u('3'), 'jkt-p5-u3-0000000000000003', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now()),
  (pg_temp.u('104'), pg_temp.u('4'), 'jkt-p5-u4-0000000000000004', now() + interval '8 hours', now() + interval '30 minutes', 'aal2-passkey', now());

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true),
         set_config('request.headers', '{}', true),
         set_config('crypto.gw', '', true)
$$;

-- ---- 1. SLA deadlines & breach computation ----------------------------------------------------------------
select ok(
  (select ack_sla_at = '2026-12-07 00:15:00+00'::timestamptz and resolve_sla_at = '2026-12-07 04:00:00+00'::timestamptz
   from soc.sla_deadlines('critical', '2026-12-07 00:00:00+00'::timestamptz)),
  'critical SLA is 15 minutes ack / 4 hours resolve'
);
select ok(
  (select ack_sla_at = '2026-12-07 01:00:00+00'::timestamptz and resolve_sla_at = '2026-12-08 00:00:00+00'::timestamptz
   from soc.sla_deadlines('high', '2026-12-07 00:00:00+00'::timestamptz)),
  'high SLA is 1 hour ack / 24 hours resolve'
);
select ok(
  (select ack_sla_at = '2026-12-07 08:00:00+00'::timestamptz and resolve_sla_at = '2026-12-10 00:00:00+00'::timestamptz
   from soc.sla_deadlines('medium', '2026-12-07 00:00:00+00'::timestamptz)),
  'medium SLA is 8 hours ack / 3 days resolve'
);
select ok(
  (select ack_sla_at = '2026-12-08 00:00:00+00'::timestamptz and resolve_sla_at = '2026-12-14 00:00:00+00'::timestamptz
   from soc.sla_deadlines('low', '2026-12-07 00:00:00+00'::timestamptz)),
  'low SLA is 24 hours ack / 7 days resolve'
);

insert into soc.alerts(org_id, rule_id, title, severity, confidence, status, fingerprint, evidence, created_at) values
  (soc.platform_org_id(), 'H1', 'DPoP replay burst #1', 'medium', 0.85, 'open', 'p5-fp-1', '{"group":"ip:p5-grp-1","count":5}'::jsonb, now() - interval '20 minutes'),
  (soc.platform_org_id(), 'H2', 'Token mismatch burst #2', 'medium', 0.80, 'open', 'p5-fp-2', '{"group":"ip:p5-grp-1","count":4}'::jsonb, now() - interval '10 minutes'),
  (soc.platform_org_id(), 'H6', 'Critical audit head anomaly', 'critical', 0.99, 'open', 'p5-fp-crit', '{"group":"chain:head-p5","count":1}'::jsonb, now() - interval '30 minutes'),
  (soc.platform_org_id(), 'H12', 'Isolated low event', 'low', 0.55, 'open', 'p5-fp-low', '{"group":"ip:p5-solo","count":1}'::jsonb, now() - interval '5 minutes');

select ok(
  (select ack_sla_at is not null and resolve_sla_at is not null from soc.alerts where fingerprint = 'p5-fp-crit'),
  'BEFORE INSERT trigger automatically computes ack_sla_at and resolve_sla_at'
);

-- ---- 2. Auto-grouping inside private.soc_tick() -----------------------------------------------------------
select set_config('p5.tick1', private.soc_tick(now())::text, true);

select ok(
  ((current_setting('p5.tick1')::jsonb)->>'ok')::boolean
  and coalesce(((current_setting('p5.tick1')::jsonb)->>'cases_grouped')::integer, 0) >= 3,
  'private.soc_tick() runs auto-grouping and reports cases_grouped >= 3'
);

select is(
  (select count(*)::integer from soc.case_alerts ca join soc.cases c on c.id = ca.case_id where c.entity_key = 'ip:p5-grp-1' and c.auto_grouped),
  2,
  '2 medium alerts sharing entity ip:p5-grp-1 auto-grouped into one case'
);

select is(
  (select count(*)::integer from soc.cases where entity_key = 'chain:head-p5' and auto_grouped and severity = 'critical'),
  1,
  'single critical alert auto-grouped into a critical case'
);

select is(
  (select count(*)::integer from soc.cases where entity_key = 'ip:p5-solo'),
  0,
  'single low alert does NOT auto-group into a case'
);

insert into soc.alerts(org_id, rule_id, title, severity, confidence, status, fingerprint, evidence, created_at)
values (soc.platform_org_id(), 'H3', 'High burst on same entity', 'high', 0.90, 'open', 'p5-fp-3', '{"group":"ip:p5-grp-1","count":6}'::jsonb, now() - interval '2 minutes');

select set_config('p5.tick2', private.soc_tick(now())::text, true);

select ok(
  (select count(*) = 1 and max(severity) = 'high' from soc.cases where entity_key = 'ip:p5-grp-1')
  and (select count(*) = 3 from soc.case_alerts ca join soc.cases c on c.id = ca.case_id where c.entity_key = 'ip:p5-grp-1'),
  'subsequent alert for same entity attaches to existing active case and elevates case severity to high'
);

-- Save alert ids in session settings
select set_config('p5.crit_id', (select id::text from soc.alerts where fingerprint = 'p5-fp-crit'), true);
select set_config('p5.low_id', (select id::text from soc.alerts where fingerprint = 'p5-fp-low'), true);

-- ---- 3. Alert Queue RPC & Lifecycle Transitions + Reopen --------------------------------------------------
set local role authenticated;
select pg_temp.as_user(pg_temp.u('1'));

select ok(
  exists (
    select 1 from jsonb_array_elements(public.soc_alert_queue(pg_temp.u('101'), '9try', 'open', null, null, 'breached', 50)->'items') x
    where (x->>'id')::bigint = current_setting('p5.crit_id')::bigint and (x->>'ack_sla_breached')::boolean
  ),
  'soc_alert_queue(p_sla => breached) flags 30m-old critical alert as ack_sla_breached'
);

select throws_ok(
  $$ select public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'resolved', null, null, false, 'done') $$,
  '22023', 'disposition is required to resolve or close an alert',
  'soc_update_alert refuses resolving an alert without a disposition'
);

select throws_ok(
  $$ select public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'triaged', null, pg_temp.u('4'), false, null) $$,
  '22023', 'assignee must be an active member of this organization',
  'soc_update_alert rejects assigning a user from another org'
);

select ok(
  (public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'triaged', null, pg_temp.u('2'), false, 'Triaged by owner')->>'status') = 'triaged'
  and (public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'investigating', null, null, false, 'Investigating payload')->>'status') = 'investigating'
  and (public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'resolved', 'false_positive', null, false, 'Confirmed benign probe')->>'disposition') = 'false_positive'
  and (public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'closed', null, null, false, 'Closing verified FP')->>'status') = 'closed',
  'alert transitions cleanly through open -> triaged -> investigating -> resolved -> closed'
);

select ok(
  (select (r->>'status') = 'investigating' and (r->>'reopen_count')::integer = 1 and (r->>'closed_at') is null and (r->>'resolved_at') is null and (r->>'reopened_at') is not null
   from (select public.soc_update_alert(pg_temp.u('101'), '9try', current_setting('p5.low_id')::bigint, 'investigating', null, null, false, 'New IOC matched') as r) s),
  'reopening a closed alert increments reopen_count and clears closed_at/resolved_at'
);

-- ---- 4. Case CRUD, Timeline, Notes, Link/Unlink & Reopen -------------------------------------------------
select set_config(
  'p5.manual_case_id',
  (public.soc_create_case(pg_temp.u('101'), '9try', 'Manual Incident Investigation', 'high', array[current_setting('p5.low_id')::bigint], pg_temp.u('2'), 'Coordinating analyst response')->>'id'),
  true
);

select ok(
  exists (
    select 1 from jsonb_array_elements(public.soc_cases(pg_temp.u('101'), '9try', 'active', null, 50)->'items') c
    where (c->>'id')::bigint = current_setting('p5.manual_case_id')::bigint and (c->>'code') ~ '^CS-[0-9]{4}$' and (c->>'alert_count')::integer = 1
  ),
  'soc_create_case creates CS-xxxx case with linked alert visible in soc_cases'
);

select ok(
  (public.soc_add_case_note(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint, 'Captured DPoP header sample for forensics.')->>'kind') = 'note',
  'soc_add_case_note appends analyst note'
);

select ok(
  jsonb_array_length(public.soc_case_detail(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint)->'timeline') >= 3
  and jsonb_array_length(public.soc_case_detail(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint)->'alerts') = 1,
  'soc_case_detail returns alerts, notes, and chronological timeline'
);

select ok(
  (public.soc_link_case_alert(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint, current_setting('p5.crit_id')::bigint, false)->>'linked')::boolean
  and not (public.soc_link_case_alert(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint, current_setting('p5.crit_id')::bigint, true)->>'linked')::boolean,
  'soc_link_case_alert links and unlinks org alerts cleanly'
);

select throws_ok(
  $$ select public.soc_update_case(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint, 'closed') $$,
  '22023', 'disposition is required to resolve or close a case',
  'soc_update_case refuses closing without disposition'
);

select ok(
  (public.soc_update_case(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint, 'closed', null, 'true_positive', null, false, null, null, 'Contained and closed')->>'status') = 'closed'
  and (select (r->>'status') = 'investigating' and (r->>'reopen_count')::integer = 1 and (r->>'closed_at') is null
       from (select public.soc_update_case(pg_temp.u('101'), '9try', current_setting('p5.manual_case_id')::bigint, 'investigating', null, null, null, false, null, null, 'Reopened after new signal') as r) s),
  'soc_update_case closes with disposition and reopens cleanly'
);

-- ---- 5. Role & Cross-Org Isolation ------------------------------------------------------------------------
select pg_temp.as_user(pg_temp.u('3'));
select ok(
  (public.soc_alert_queue(pg_temp.u('103'), '9try')->'counts'->>'total')::integer >= 4,
  'viewer role can read soc_alert_queue'
);
select throws_ok(
  $$ select public.soc_add_case_note(pg_temp.u('103'), '9try', current_setting('p5.manual_case_id')::bigint, 'viewer note') $$,
  '42501', null,
  'viewer role cannot mutate cases (42501)'
);

select pg_temp.as_user(pg_temp.u('4'));
select throws_ok(
  $$ select public.soc_case_detail(pg_temp.u('104'), '9try', current_setting('p5.manual_case_id')::bigint) $$,
  '42501', null,
  'lab member cannot read 9try case detail (42501)'
);

reset role;

-- ---- 6. Audit hash chain remains 100% valid after all P5.1 transitions ------------------------------------
select ok(
  ((private.crypto_chain_status())->>'ok')::boolean,
  'v2 audit hash chain remains intact after all alert and case transitions'
);

select * from finish();
rollback;
