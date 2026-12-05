-- CryptoTrust: capabilities, approval rules, the log, the requirement catalogue, dead code (P1b of the
-- 2026-12-04 plan; fixes 4.7, 4.10, 4.17, 4.18 and 4.20 of docs/evidence/topic09-independent-review.md).
--
-- 1. Capabilities. admin_roles.scope only ever held '*' (0064 allowed 'crypto' or '*'), so "read" and
--    "operate" could not be told apart and security_auditor was unusable. A role now maps to
--    capabilities: crypto_admin → read, operate, approve, audit; security_auditor → read, audit.
-- 2. Approvals. Only the requester may cancel. An approver must have held crypto_admin for 7 days, have
--    an account 30 days old, and not have been granted their role by the requester (requested or
--    approved) in the last 30 days — so a solo admin cannot create a second account and approve their
--    own requests. Actions get a tier (private.crypto_action_tiers): tightening security is one person
--    (with a passkey from P1e) and reviewed afterwards; loosening it needs two. Early key retirement is
--    now one person; switching off H6, H10 or H14 needs two.
-- 3. The generic log route writes only client.* event types besides the gateway's own seven.
-- 4. One requirement catalogue: the brief's SR-01..SR-12 (were T9-SR-01..12), the product controls
--    CR-01..CR-08 (CR-04..08 were T9-SR-13..17), the first gateway list GW-01..GW-12 (was SR-01..12).
--    Old ids keep working through public.crypto_requirement_aliases.
-- 5. Account administration left /crypto for /admin in 0125–0127; its old functions and the uncalled
--    crypto_ingest_events go.

-- ---- 1. Capabilities ------------------------------------------------------------------------------------

create or replace function private.crypto_capabilities(p_user uuid)
returns text[]
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.admin_roles r where r.user_id = p_user and r.role = 'crypto_admin' and r.revoked_at is null)
      then array['read', 'operate', 'approve', 'audit']
    when exists (select 1 from public.admin_roles r where r.user_id = p_user and r.role = 'security_auditor' and r.revoked_at is null)
      then array['read', 'audit']
    else array[]::text[]
  end
$$;

revoke all on function private.crypto_capabilities(uuid) from public, anon, authenticated;

create or replace function private.is_any_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_app_admin(p_user)
      or exists (select 1 from public.admin_roles r where r.user_id = p_user and r.role in ('crypto_admin', 'security_auditor') and r.revoked_at is null)
$$;
revoke all on function private.is_any_admin(uuid) from public, anon, authenticated;

create or replace function private.assert_crypto_admin(p_scope text, p_session_id uuid)
returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;

  -- What the account may do comes from its role, not from the scope column (0064 only ever wrote '*').
  if not (p_scope = any (private.crypto_capabilities(me))) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform private.assert_live_auth_session(me);

  if p_session_id is null then
    raise exception 'session expired' using errcode = '42501';
  end if;

  perform private.crypto_assert_attested_session(p_session_id);

  if not exists (
    select 1 from public.crypto_admin_sessions s
    where s.id = p_session_id
      and s.user_id = me
      and s.revoked_at is null
      and s.expires_at > now()
  ) then
    raise exception 'session expired' using errcode = '42501';
  end if;

  return me;
end $$;

revoke all on function private.assert_crypto_admin(text, uuid) from public, anon, authenticated;

-- ---- 2. Approvals ----------------------------------------------------------------------------------------

alter table public.crypto_approvals drop constraint if exists crypto_approvals_kind_check;
alter table public.crypto_approvals add constraint crypto_approvals_kind_check
  check (kind in ('role_grant', 'account_delete', 'key_retire', 'rule_disable'));

create or replace function private.crypto_approver_eligible(p_approver uuid, p_requester uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.admin_roles r
      where r.user_id = p_approver and r.role = 'crypto_admin' and r.revoked_at is null
        and r.granted_at <= now() - interval '7 days')
    and exists (select 1 from auth.users u where u.id = p_approver and u.created_at <= now() - interval '30 days')
    and not exists (
      select 1 from public.crypto_approvals a
      where a.kind = 'role_grant' and a.target = p_approver::text
        and (a.requested_by = p_requester or a.decided_by = p_requester)
        and a.requested_at > now() - interval '30 days')
$$;

revoke all on function private.crypto_approver_eligible(uuid, uuid) from public, anon, authenticated;

-- Tightening (single): one operator with a reason, reviewed afterwards. Loosening (dual): two people.
create table if not exists private.crypto_action_tiers (
  action text primary key,
  tier text not null check (tier in ('single', 'dual')),
  note text not null
);
revoke all on table private.crypto_action_tiers from public, anon, authenticated;

insert into private.crypto_action_tiers(action, tier, note) values
  ('key_retire_early', 'single', 'tightening: a suspect key stops being accepted at once'),
  ('key_revoke_active', 'single', 'tightening: emergency revoke of the signing key (P1c)'),
  ('block', 'single', 'tightening: a caller is refused'),
  ('unblock', 'single', 'loosening, but an automatic block lifted with a reason; reviewed afterwards'),
  ('session_revoke', 'single', 'tightening'),
  ('suspend_short', 'single', 'tightening: suspension of 24 hours or less'),
  ('rule_disable_critical', 'dual', 'loosening: H6, H10 or H14 switched off'),
  ('role_grant', 'dual', 'loosening: someone gains admin powers'),
  ('account_delete', 'dual', 'irreversible'),
  ('attestation_mode', 'dual', 'loosening: service role only, chained'),
  ('source_activate', 'dual', 'loosening: a new outside source may write events (P3)')
on conflict (action) do update set tier = excluded.tier, note = excluded.note;

create or replace function private.crypto_action_tier(p_action text)
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select tier from private.crypto_action_tiers where action = p_action), 'dual')
$$;

revoke all on function private.crypto_action_tier(text) from public, anon, authenticated;

create or replace function public.crypto_decide_approval(
  p_session_id uuid,
  p_id uuid,
  p_decision text,
  p_note text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_note text := trim(coalesce(p_note, ''));
  v_row public.crypto_approvals%rowtype;
  v_other_admin boolean;
  v_event_id bigint;
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'invalid decision';
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 300 then
    raise exception 'a note of 3 to 300 characters is required';
  end if;

  select * into v_row from public.crypto_approvals where id = p_id for update;
  if v_row.id is null then
    raise exception 'approval not found';
  end if;

  if v_row.status = 'expired' or (v_row.status = 'pending' and v_row.expires_at <= now()) then
    if v_row.status <> 'expired' then
      update public.crypto_approvals set status = 'expired' where id = v_row.id;
    end if;
    raise exception 'approval_expired';
  end if;

  if v_row.status <> 'pending' then
    raise exception 'approval is not pending';
  end if;

  if v_row.requested_by = me then
    if p_decision = 'reject' then
      raise exception 'approval_self' using errcode = '42501';
    end if;

    -- Another admin counts only if they could approve this: an account made for the purpose cannot.
    v_other_admin := exists (
      select 1
      from public.admin_roles r
      where r.role = 'crypto_admin'
        and r.revoked_at is null
        and r.user_id <> me
        and private.crypto_approver_eligible(r.user_id, me)
    );
    if v_other_admin then
      raise exception 'approval_self' using errcode = '42501';
    end if;

    if now() - v_row.requested_at < interval '30 minutes' then
      raise exception 'approval_wait';
    end if;

    update public.crypto_approvals
    set status = 'approved',
        decided_by = me,
        decided_at = now(),
        decision_note = v_note,
        self_approved = true,
        execute_by = now() + interval '1 hour'
    where id = v_row.id
    returning * into v_row;

    select e.event_id into v_event_id
    from private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard',
      'event_type', 'approval_self_approved',
      'actor_id', me,
      'session_id', p_session_id,
      'decision', 'allow',
      'policy_version', 'crypto-soc-v1',
      'metadata', jsonb_build_object(
        'approval_id', v_row.id,
        'kind', v_row.kind,
        'target', v_row.target,
        'args', v_row.args,
        'note', v_note,
        'waited_seconds', floor(extract(epoch from (now() - v_row.requested_at)))::bigint
      )
    )) e;

    perform private.crypto_raise_detection(
      'H14',
      'H14|approval|' || v_row.id::text,
      format('Solo crypto_admin self-approved %s on %s', v_row.kind, v_row.target),
      0.95,
      jsonb_build_object(
        'approval_id', v_row.id,
        'kind', v_row.kind,
        'target', v_row.target,
        'args', v_row.args,
        'actor_id', me,
        'note', v_note,
        'count', 1
      ),
      v_event_id
    );

    return private.approval_to_json(v_row);
  end if;

  -- A second person must be someone the requester did not just put there.
  if p_decision = 'approve' and not private.crypto_approver_eligible(me, v_row.requested_by) then
    raise exception 'approval_ineligible' using errcode = '42501';
  end if;

  update public.crypto_approvals
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      decided_by = me,
      decided_at = now(),
      decision_note = v_note,
      self_approved = false,
      execute_by = case when p_decision = 'approve' then now() + interval '1 hour' else null end
  where id = v_row.id
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_decided',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', case when p_decision = 'approve' then 'allow' else 'deny' end,
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'decision', p_decision,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'note', v_note
    )
  ));

  return private.approval_to_json(v_row);
end $$;

-- Only the requester may cancel their request (0129 let any crypto_admin cancel anyone's).
create or replace function public.crypto_cancel_approval(
  p_session_id uuid,
  p_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_row public.crypto_approvals%rowtype;
begin
  perform private.expire_stale_approvals();

  update public.crypto_approvals
  set status = 'cancelled'
  where id = p_id
    and requested_by = me
    and status in ('pending', 'approved')
  returning * into v_row;

  if v_row.id is null then
    raise exception 'approval cannot be cancelled' using errcode = 'P0001';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_cancelled',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'policy_version', 'crypto-soc-v2',
    'metadata', jsonb_build_object('approval_id', v_row.id, 'kind', v_row.kind, 'target', v_row.target, 'args', v_row.args, 'via', 'crypto')
  ));

  return private.approval_to_json(v_row);
end $$;

-- Early retirement of a key in its overlap is tightening: one operator, chained for review afterwards.
create or replace function public.crypto_take_key_retire_approval(
  p_session_id uuid,
  p_kid text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_kid text := trim(coalesce(p_kid, ''));
  v_id uuid;
begin
  if char_length(v_kid) < 1 or char_length(v_kid) > 120 then
    raise exception 'invalid key id';
  end if;
  if private.crypto_action_tier('key_retire_early') = 'single' then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'key_retire_single', 'actor_id', me, 'session_id', p_session_id,
      'decision', 'allow', 'policy_version', 'crypto-soc-v2',
      'metadata', jsonb_build_object('kid', v_kid, 'tier', 'single', 'review', 'after')
    ));
    return jsonb_build_object('approval_id', null, 'kid', v_kid, 'tier', 'single');
  end if;
  v_id := private.take_approval('key_retire', v_kid, '{}'::jsonb, me);
  return jsonb_build_object('approval_id', v_id, 'kid', v_kid, 'tier', 'dual');
end $$;

-- A request for a two-person action from the console (rule switch-off; key retirement when its tier is dual).
create or replace function public.crypto_request_approval(
  p_session_id uuid,
  p_kind text,
  p_target text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_target text := trim(coalesce(p_target, ''));
  v_reason text := trim(coalesce(p_reason, ''));
  v_row public.crypto_approvals%rowtype;
begin
  if p_kind not in ('rule_disable', 'key_retire') then
    raise exception 'this action is not requested from the console' using errcode = '22023';
  end if;
  if p_kind = 'rule_disable' and not exists (select 1 from public.crypto_detection_rules where id = v_target) then
    raise exception 'unknown rule' using errcode = 'P0002';
  end if;
  if char_length(v_target) < 1 or char_length(v_target) > 120 then
    raise exception 'invalid target' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required' using errcode = '22023';
  end if;
  perform private.expire_stale_approvals();
  insert into public.crypto_approvals (kind, target, args, reason, requested_by)
  values (p_kind, v_target, '{}'::jsonb, v_reason, me)
  returning * into v_row;
  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard', 'event_type', 'approval_requested', 'actor_id', me, 'session_id', p_session_id,
    'decision', 'info', 'policy_version', 'crypto-soc-v2',
    'metadata', jsonb_build_object('approval_id', v_row.id, 'kind', v_row.kind, 'target', v_row.target, 'reason', v_row.reason, 'via', 'crypto')
  ));
  return private.approval_to_json(v_row);
end $$;

revoke all on function public.crypto_request_approval(uuid, text, text, text) from public, anon;
grant execute on function public.crypto_request_approval(uuid, text, text, text) to authenticated;

-- Switching off a rule that watches the evidence itself (H6 chain/batches, H10 log agreement, H14
-- self-approval) needs a second person; every other switch stays one operator.
create or replace function public.crypto_set_detection_rule(p_session_id uuid, p_rule_id text, p_enabled boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_approval uuid;
begin
  if p_enabled is null then
    raise exception 'enabled must be true or false' using errcode = '22023';
  end if;
  if not exists (select 1 from public.crypto_detection_rules where id = p_rule_id) then
    raise exception 'unknown rule' using errcode = 'P0002';
  end if;
  if p_enabled = false and p_rule_id in ('H6', 'H10', 'H14')
     and exists (select 1 from public.crypto_detection_rules where id = p_rule_id and enabled)
     and private.crypto_action_tier('rule_disable_critical') = 'dual' then
    v_approval := private.take_approval('rule_disable', p_rule_id, '{}'::jsonb, me);
  end if;
  update public.crypto_detection_rules set enabled = p_enabled where id = p_rule_id and enabled <> p_enabled;
  if found then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detection_rule_changed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('rule_id', p_rule_id, 'enabled', p_enabled, 'approval_id', v_approval)
    ));
  end if;
  return jsonb_build_object('rule_id', p_rule_id, 'enabled', p_enabled, 'approval_id', v_approval);
end $$;

-- ---- 3. The log ------------------------------------------------------------------------------------------

create or replace function public.crypto_log_event(
  p_session_id uuid,
  p_event_type text,
  p_metadata jsonb default '{}'::jsonb,
  p_scope text default 'read'
)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
  v_id bigint;
begin
  if p_event_type = 'token_issued' and p_scope = 'read' then
    me := private.assert_gateway_admin(p_session_id, true);
  else
    me := private.assert_crypto_admin(p_scope, p_session_id);
  end if;

  -- The gateway's own events, or client.* from the console. Nothing else can be written in the
  -- chain under a name that looks like the gateway's (key_rotated, block_created, …).
  if not (
    p_event_type in ('token_issued', 'key_rotation_requested', 'audit_key_rotation_requested', 'key_rotated', 'key_retired', 'block_created', 'block_removed')
    or p_event_type ~ '^client\.[a-z0-9][a-z0-9._-]{0,60}$'
  ) then
    raise exception 'event type not allowed' using errcode = '22023';
  end if;
  if pg_column_size(coalesce(p_metadata, '{}'::jsonb)) > 8192 then
    raise exception 'metadata too large' using errcode = '22023';
  end if;

  select event_id into v_id
  from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', p_event_type,
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', coalesce(p_metadata, '{}'::jsonb)
  ));
  return v_id;
end $$;

-- ---- 4. One requirement catalogue -------------------------------------------------------------------------

alter table public.crypto_test_results drop constraint if exists crypto_test_results_requirement_id_fkey;
alter table public.crypto_test_results
  add constraint crypto_test_results_requirement_id_fkey
  foreign key (requirement_id) references public.crypto_requirements(id) on update cascade on delete set null;

create table if not exists public.crypto_requirement_aliases (
  alias text primary key,
  id text not null references public.crypto_requirements(id) on update cascade on delete cascade
);
alter table public.crypto_requirement_aliases enable row level security;
revoke all on table public.crypto_requirement_aliases from public, anon, authenticated;

do $$
declare
  v_old text;
  v_new text;
begin
  -- The first gateway list (0065) becomes GW-xx, then the brief's list (0087) takes SR-xx.
  for v_old in select id from public.crypto_requirements where id ~ '^SR-[0-9]{2}$' order by id loop
    v_new := 'GW-' || substring(v_old from 4);
    update public.crypto_requirements set id = v_new where id = v_old;
    insert into public.crypto_requirement_aliases(alias, id) values (v_old || '@0065', v_new) on conflict do nothing;
  end loop;
  for v_old in select id from public.crypto_requirements where id ~ '^T9-SR-[0-9]{2}$' order by id loop
    v_new := case
      when substring(v_old from 7)::int <= 12 then 'SR-' || substring(v_old from 7)
      else 'CR-' || lpad((substring(v_old from 7)::int - 9)::text, 2, '0')
    end;
    update public.crypto_requirements set id = v_new where id = v_old;
    insert into public.crypto_requirement_aliases(alias, id) values (v_old, v_new) on conflict do nothing;
  end loop;
end $$;

-- An old id resolves to the new one; an unknown id stays unknown (null).
create or replace function private.crypto_requirement_ref(p_id text)
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select a.id from public.crypto_requirement_aliases a where a.alias = p_id),
    (select r.id from public.crypto_requirements r where r.id = p_id)
  )
$$;

revoke all on function private.crypto_requirement_ref(text) from public, anon, authenticated;

create or replace function private.store_crypto_run(p_run jsonb, p_actor uuid, p_session_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(nullif(p_run->>'id', '')::uuid, gen_random_uuid());
  v_experiment text := p_run->>'experiment';
  v_checks jsonb := coalesce(p_run->'checks', '[]'::jsonb);
  v_benchmarks jsonb := coalesce(p_run->'benchmarks', '[]'::jsonb);
  v_samples jsonb := coalesce(p_run->'samples', '[]'::jsonb);
begin
  if v_experiment is null or v_experiment !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$' then
    raise exception 'run experiment is invalid' using errcode = '22023';
  end if;
  if jsonb_typeof(v_checks) <> 'array' or jsonb_typeof(v_benchmarks) <> 'array' or jsonb_typeof(v_samples) <> 'array' then
    raise exception 'run checks, benchmarks and samples must be arrays' using errcode = '22023';
  end if;
  if jsonb_array_length(v_checks) > 500 or jsonb_array_length(v_benchmarks) > 500 or pg_column_size(p_run) > 600000 then
    raise exception 'run is too large' using errcode = '22023';
  end if;

  insert into public.crypto_test_runs (id, suite, commit_sha, environment, started_at, finished_at, passed, failed, total, notes, metadata)
  values (
    v_id,
    'experiment',
    left(p_run->>'commit_sha', 64),
    coalesce(left(p_run->>'environment', 40), 'browser'),
    coalesce((p_run->>'started_at')::timestamptz, now()),
    coalesce((p_run->>'finished_at')::timestamptz, now()),
    (select count(*) from jsonb_array_elements(v_checks) c where c->>'status' = 'pass'),
    (select count(*) from jsonb_array_elements(v_checks) c where c->>'status' = 'fail'),
    (select count(*) from jsonb_array_elements(v_checks) c where c->>'status' in ('pass', 'fail')),
    left(p_run->>'notes', 2000),
    jsonb_build_object(
      'schema', 'crypto-run/v1',
      'experiment', v_experiment,
      'title', left(coalesce(p_run->>'title', v_experiment), 200),
      'recorded_by', p_actor,
      'settings', coalesce(p_run->'metadata', '{}'::jsonb),
      'sample_count', jsonb_array_length(v_samples),
      'samples', v_samples
    )
  );

  insert into public.crypto_test_results (run_id, requirement_id, test_id, status, evidence)
  select v_id,
         private.crypto_requirement_ref(c->>'requirement_id'),
         left(c->>'test_id', 120),
         case when c->>'status' in ('pass', 'fail', 'skip') then c->>'status' else 'skip' end,
         jsonb_build_object('expected', c->'expected', 'observed', c->'observed') || coalesce(c->'evidence', '{}'::jsonb)
  from jsonb_array_elements(v_checks) c
  where c->>'test_id' is not null
  on conflict (run_id, test_id) do nothing;

  insert into public.crypto_benchmarks (run_id, experiment, algorithm, operation, params, iterations, p50_ms, p95_ms, p99_ms, mean_ms, ops_per_sec, cycles, instructions, environment, commit_sha)
  select v_id, v_experiment, left(b->>'algorithm', 60), left(b->>'operation', 80), coalesce(b->'params', '{}'::jsonb),
         nullif(b->>'iterations', '')::integer,
         nullif(b->>'p50_ms', '')::numeric, nullif(b->>'p95_ms', '')::numeric, nullif(b->>'p99_ms', '')::numeric,
         nullif(b->>'mean_ms', '')::numeric, nullif(b->>'ops_per_sec', '')::numeric,
         nullif(b->>'cycles', '')::numeric, nullif(b->>'instructions', '')::numeric,
         coalesce(p_run->'metadata'->'environment', '{}'::jsonb), left(p_run->>'commit_sha', 64)
  from jsonb_array_elements(v_benchmarks) b
  where b->>'algorithm' is not null and b->>'operation' is not null;

  -- A requirement takes the outcome of the newest run that tested it: every check passed, or not.
  update public.crypto_requirements r
  set status = case when t.failed = 0 then 'pass' else 'fail' end,
      last_result = t.passed || ' of ' || (t.passed + t.failed) || ' checks passed (' || v_experiment || ')',
      evidence = jsonb_build_object('run_id', v_id, 'experiment', v_experiment),
      updated_at = now()
  from (
    select requirement_id,
           count(*) filter (where status = 'pass') as passed,
           count(*) filter (where status = 'fail') as failed
    from public.crypto_test_results
    where run_id = v_id and requirement_id is not null and status <> 'skip'
    group by requirement_id
  ) t
  where r.id = t.requirement_id;

  perform private.append_crypto_event(jsonb_build_object(
    'source', case when p_actor is null then 'lab' else 'dashboard' end,
    'event_type', 'run_recorded',
    'actor_id', p_actor,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object('run_id', v_id, 'experiment', v_experiment, 'checks', jsonb_array_length(v_checks), 'samples', jsonb_array_length(v_samples))
  ));
  return v_id;
end $$;

revoke all on function private.store_crypto_run(jsonb, uuid, uuid) from public, anon, authenticated;

-- ---- 5. Dead code ------------------------------------------------------------------------------------------

insert into private.gw_routes(fn) values ('crypto_request_approval') on conflict (fn) do nothing;
delete from private.gw_routes where fn in ('crypto_accounts', 'crypto_account', 'crypto_account_action');
drop function if exists public.crypto_accounts(uuid, text, text, integer, integer);
drop function if exists public.crypto_account(uuid, uuid);
drop function if exists public.crypto_account_action(uuid, uuid, text, jsonb, text);
drop function if exists public.crypto_ingest_events(jsonb);
