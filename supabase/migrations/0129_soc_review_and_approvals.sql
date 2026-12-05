-- SOC Quiet Signal: admin action review trail, two-person approval workflow,
-- solo-admin 30-minute self-approval with H14 detection, and DB-level enforcement
-- on high-risk role grants (crypto_admin / app_admin) and account deletions.

-- =============================================================================
-- 1. Admin action review table & RPCs
-- =============================================================================
create table if not exists public.crypto_admin_reviews (
  event_id bigint primary key references public.crypto_security_events(id) on delete restrict,
  verdict text not null check (verdict in ('ok', 'suspicious', 'resolved')),
  note text check (note is null or char_length(trim(note)) between 3 and 300),
  reviewed_by uuid not null references public.profiles(id) on delete restrict,
  reviewed_at timestamptz not null default now(),
  resolved_by uuid references public.profiles(id) on delete restrict,
  resolved_at timestamptz,
  check (verdict = 'ok' or note is not null)
);

create index if not exists crypto_admin_reviews_verdict_idx
  on public.crypto_admin_reviews (verdict, reviewed_at desc);

alter table public.crypto_admin_reviews enable row level security;
revoke all on public.crypto_admin_reviews from public, anon, authenticated;

create or replace function public.crypto_admin_trail(
  p_session_id uuid,
  p_status text default 'unreviewed',
  p_limit integer default 50,
  p_before bigint default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_status text := coalesce(nullif(trim(p_status), ''), 'unreviewed');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_items jsonb;
  v_next_before bigint;
  v_counts jsonb;
begin
  if v_status not in ('unreviewed', 'suspicious', 'reviewed', 'all') then
    raise exception 'invalid status filter';
  end if;

  with base as (
    select
      e.id,
      e.event_time,
      e.event_type,
      e.request_id,
      e.actor_id,
      e.session_id,
      e.decision,
      e.reason,
      e.policy_version,
      e.metadata,
      r.verdict,
      r.note as review_note,
      r.reviewed_by,
      r.reviewed_at,
      r.resolved_by,
      r.resolved_at,
      ap.display_name as actor_name,
      ap.username as actor_username,
      rb.display_name as reviewed_by_name,
      rsb.display_name as resolved_by_name,
      tp.display_name as target_name,
      tp.username as target_username
    from public.crypto_security_events e
    left join public.crypto_admin_reviews r on r.event_id = e.id
    left join public.profiles ap on ap.id = e.actor_id
    left join public.profiles rb on rb.id = r.reviewed_by
    left join public.profiles rsb on rsb.id = r.resolved_by
    left join public.profiles tp
      on tp.id = case
        when (e.metadata->>'target_user') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (e.metadata->>'target_user')::uuid
      end
    where e.source = 'dashboard'
      and e.policy_version in ('app-admin-v1', 'app-admin-v2')
      and (p_before is null or e.id < p_before)
      and (
        v_status = 'all'
        or (v_status = 'unreviewed' and r.event_id is null)
        or (v_status = 'suspicious' and r.verdict = 'suspicious')
        or (v_status = 'reviewed' and r.verdict in ('ok', 'resolved'))
      )
    order by e.id desc
    limit v_limit + 1
  ),
  numbered as (
    select *, row_number() over (order by id desc) as rn
    from base
  ),
  page as (
    select * from numbered where rn <= v_limit
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'event_time', p.event_time,
        'event_type', p.event_type,
        'request_id', p.request_id,
        'actor_id', p.actor_id,
        'actor_name', coalesce(nullif(p.actor_name, ''), p.actor_username),
        'actor_username', p.actor_username,
        'session_id', p.session_id,
        'decision', p.decision,
        'reason', coalesce(p.metadata->>'reason', p.reason),
        'action', coalesce(p.metadata->>'action', p.event_type),
        'target', coalesce(p.metadata->>'target_user', p.metadata->>'target_id'),
        'target_name', coalesce(nullif(p.target_name, ''), p.target_username),
        'target_username', p.target_username,
        'before', p.metadata->'before',
        'after', p.metadata->'after',
        'metadata', p.metadata,
        'verdict', coalesce(p.verdict, 'unreviewed'),
        'review_note', p.review_note,
        'reviewed_by', p.reviewed_by,
        'reviewed_by_name', p.reviewed_by_name,
        'reviewed_at', p.reviewed_at,
        'resolved_by', p.resolved_by,
        'resolved_by_name', p.resolved_by_name,
        'resolved_at', p.resolved_at
      )
      order by p.id desc
    ), '[]'::jsonb),
    case
      when exists (select 1 from numbered where rn > v_limit) then (select min(id) from page)
      else null
    end
  into v_items, v_next_before
  from page p;

  select jsonb_build_object(
    'unreviewed', count(*) filter (where r.event_id is null),
    'suspicious', count(*) filter (where r.verdict = 'suspicious'),
    'reviewed', count(*) filter (where r.verdict in ('ok', 'resolved')),
    'total', count(*)
  )
  into v_counts
  from public.crypto_security_events e
  left join public.crypto_admin_reviews r on r.event_id = e.id
  where e.source = 'dashboard'
    and e.policy_version in ('app-admin-v1', 'app-admin-v2');

  return jsonb_build_object(
    'items', v_items,
    'next_before', v_next_before,
    'counts', v_counts
  );
end $$;

create or replace function public.crypto_review_admin_events(
  p_session_id uuid,
  p_ids bigint[],
  p_verdict text,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_ids bigint[];
  v_count integer;
  v_valid integer;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_bad integer;
  v_event_id bigint;
begin
  if p_verdict not in ('ok', 'suspicious', 'resolved') then
    raise exception 'invalid verdict';
  end if;

  select array_agg(distinct x order by x)
  into v_ids
  from unnest(coalesce(p_ids, array[]::bigint[])) as x;

  v_count := coalesce(array_length(v_ids, 1), 0);
  if v_count < 1 or v_count > 200 then
    raise exception 'between 1 and 200 event ids are required';
  end if;

  if p_verdict in ('suspicious', 'resolved') then
    if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 300 then
      raise exception 'a note of 3 to 300 characters is required';
    end if;
  elsif v_note is not null and (char_length(v_note) < 3 or char_length(v_note) > 300) then
    raise exception 'a note of 3 to 300 characters is required';
  end if;

  select count(*)
  into v_valid
  from public.crypto_security_events e
  where e.id = any(v_ids)
    and e.source = 'dashboard'
    and e.policy_version in ('app-admin-v1', 'app-admin-v2');

  if v_valid <> v_count then
    raise exception 'unknown admin trail event';
  end if;

  -- Lock any existing review rows before checking state transitions.
  perform 1 from public.crypto_admin_reviews r where r.event_id = any(v_ids) for update;

  if p_verdict = 'ok' then
    select count(*) into v_bad
    from public.crypto_admin_reviews r
    where r.event_id = any(v_ids) and r.verdict in ('suspicious', 'resolved');
    if v_bad > 0 then
      raise exception 'invalid review transition';
    end if;

    insert into public.crypto_admin_reviews (event_id, verdict, note, reviewed_by, reviewed_at, resolved_by, resolved_at)
    select x, 'ok', v_note, me, now(), null, null
    from unnest(v_ids) as x
    on conflict (event_id) do update
    set verdict = 'ok',
        note = excluded.note,
        reviewed_by = me,
        reviewed_at = now(),
        resolved_by = null,
        resolved_at = null;

  elsif p_verdict = 'suspicious' then
    select count(*) into v_bad
    from public.crypto_admin_reviews r
    where r.event_id = any(v_ids) and r.verdict = 'resolved';
    if v_bad > 0 then
      raise exception 'invalid review transition';
    end if;

    insert into public.crypto_admin_reviews (event_id, verdict, note, reviewed_by, reviewed_at, resolved_by, resolved_at)
    select x, 'suspicious', v_note, me, now(), null, null
    from unnest(v_ids) as x
    on conflict (event_id) do update
    set verdict = 'suspicious',
        note = excluded.note,
        reviewed_by = me,
        reviewed_at = now(),
        resolved_by = null,
        resolved_at = null;

  else
    -- resolved: strictly suspicious -> resolved
    select count(*) into v_valid
    from public.crypto_admin_reviews r
    where r.event_id = any(v_ids) and r.verdict = 'suspicious';
    if v_valid <> v_count then
      raise exception 'invalid review transition';
    end if;

    update public.crypto_admin_reviews
    set verdict = 'resolved',
        note = v_note,
        resolved_by = me,
        resolved_at = now()
    where event_id = any(v_ids);
  end if;

  select e.event_id into v_event_id
  from private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'admin_events_reviewed',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'ids', to_jsonb(v_ids),
      'count', v_count,
      'verdict', p_verdict,
      'note', v_note
    )
  )) e;

  return jsonb_build_object(
    'updated', v_count,
    'verdict', p_verdict,
    'event_id', v_event_id
  );
end $$;

-- =============================================================================
-- 2. Detection rule H14 — solo crypto_admin self-approval
-- =============================================================================
insert into public.crypto_detection_rules (id, title, description, severity, config)
values (
  'H14',
  'High-risk action self-approved',
  'A sole active crypto_admin self-approved a dual-control request after the 30-minute waiting period.',
  'high',
  '{"source":"database","signal":"approval_self_approved","threshold":1,"window_seconds":0,"group_by":"approval","technique":"T1078","owasp":"API5:2023"}'::jsonb
)
on conflict (id) do nothing;

-- =============================================================================
-- 3. Two-person approvals table & private helpers
-- =============================================================================
create table if not exists public.crypto_approvals (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('role_grant', 'account_delete', 'key_retire')),
  target text not null check (char_length(target) between 1 and 120),
  args jsonb not null default '{}'::jsonb,
  reason text not null check (char_length(trim(reason)) between 3 and 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled', 'expired', 'executed')),
  requested_by uuid not null references public.profiles(id) on delete restrict,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  decided_by uuid references public.profiles(id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(trim(decision_note)) between 3 and 300),
  self_approved boolean not null default false,
  execute_by timestamptz,
  executed_by uuid references public.profiles(id) on delete restrict,
  executed_at timestamptz
);

create unique index if not exists crypto_approvals_open_uniq
  on public.crypto_approvals (kind, target, coalesce(args->>'role', ''))
  where status in ('pending', 'approved');

create index if not exists crypto_approvals_status_idx
  on public.crypto_approvals (status, requested_at desc);

create index if not exists crypto_approvals_requester_idx
  on public.crypto_approvals (requested_by, requested_at desc);

alter table public.crypto_approvals enable row level security;
revoke all on public.crypto_approvals from public, anon, authenticated;

create or replace function private.expire_stale_approvals()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  update public.crypto_approvals
  set status = 'expired'
  where (status = 'pending' and expires_at <= now())
     or (status = 'approved' and execute_by <= now());
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function private.approval_to_json(p_row public.crypto_approvals)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id,
    'kind', p_row.kind,
    'target', p_row.target,
    'args', p_row.args,
    'reason', p_row.reason,
    'status', case
      when p_row.status = 'pending' and p_row.expires_at <= now() then 'expired'
      when p_row.status = 'approved' and p_row.execute_by <= now() then 'expired'
      else p_row.status
    end,
    'requested_by', p_row.requested_by,
    'requested_at', p_row.requested_at,
    'expires_at', p_row.expires_at,
    'decided_by', p_row.decided_by,
    'decided_at', p_row.decided_at,
    'decision_note', p_row.decision_note,
    'self_approved', p_row.self_approved,
    'execute_by', p_row.execute_by,
    'executed_by', p_row.executed_by,
    'executed_at', p_row.executed_at
  );
$$;

create or replace function private.take_approval(
  p_kind text,
  p_target text,
  p_args jsonb,
  p_actor uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.crypto_approvals%rowtype;
  v_role text := coalesce(p_args->>'role', '');
  v_session uuid := private.crypto_attested_session();
begin
  perform private.expire_stale_approvals();

  select *
  into v_row
  from public.crypto_approvals a
  where a.status = 'approved'
    and a.kind = p_kind
    and a.target = p_target
    and coalesce(a.args->>'role', '') = v_role
    and a.requested_by = p_actor
    and a.execute_by > now()
  order by a.decided_at desc
  limit 1
  for update;

  if v_row.id is null then
    raise exception 'approval_required' using errcode = '42501';
  end if;

  update public.crypto_approvals
  set status = 'executed',
      executed_by = p_actor,
      executed_at = now()
  where id = v_row.id;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_executed',
    'actor_id', p_actor,
    'session_id', v_session,
    'decision', 'allow',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'self_approved', v_row.self_approved
    )
  ));

  return v_row.id;
end $$;

-- =============================================================================
-- 4. /admin approval RPCs (app_admin plane)
-- =============================================================================
create or replace function public.admin_request_approval(
  p_kind text,
  p_target text,
  p_args jsonb default '{}'::jsonb,
  p_reason text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  v_target text := trim(coalesce(p_target, ''));
  v_target_uuid uuid;
  v_role text;
  v_args jsonb := '{}'::jsonb;
  v_row public.crypto_approvals%rowtype;
  v_session uuid := private.crypto_attested_session();
begin
  if p_kind not in ('role_grant', 'account_delete') then
    raise exception 'unsupported approval kind';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required';
  end if;
  if v_target !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid target';
  end if;
  v_target_uuid := v_target::uuid;

  if not exists (select 1 from public.profiles p where p.id = v_target_uuid) then
    raise exception 'account not found';
  end if;

  if p_kind = 'role_grant' then
    v_role := coalesce(p_args->>'role', '');
    if v_role not in ('crypto_admin', 'app_admin') then
      raise exception 'unknown role';
    end if;
    if v_role = 'crypto_admin' and not private.has_admin_role('crypto_admin', null) then
      raise exception 'crypto_admin role required' using errcode = '42501';
    end if;
    v_args := jsonb_build_object('role', v_role);
  else
    -- account_delete
    if v_target_uuid = me then
      raise exception 'not on your own account';
    end if;
    if private.is_any_admin(v_target_uuid) then
      raise exception 'remove the admin role first';
    end if;
    if exists (select 1 from public.crypto_security_events e where e.actor_id = v_target_uuid) then
      raise exception 'cannot delete account with audit history';
    end if;
    v_args := '{}'::jsonb;
  end if;

  perform private.expire_stale_approvals();

  insert into public.crypto_approvals (kind, target, args, reason, requested_by)
  values (p_kind, v_target_uuid::text, v_args, v_reason, me)
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_requested',
    'actor_id', me,
    'session_id', v_session,
    'decision', 'info',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'reason', v_row.reason,
      'via', 'admin'
    )
  ));

  return private.approval_to_json(v_row);
end $$;

create or replace function public.admin_my_approvals(
  p_target text default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_app_admin();
  v_target text := nullif(trim(coalesce(p_target, '')), '');
  v_items jsonb;
begin
  select coalesce(jsonb_agg(
    private.approval_to_json(a) || jsonb_build_object(
      'target_name', coalesce(nullif(tp.display_name, ''), tp.username),
      'target_username', tp.username,
      'decider_name', coalesce(nullif(dp.display_name, ''), dp.username)
    )
    order by a.requested_at desc
  ), '[]'::jsonb)
  into v_items
  from (
    select *
    from public.crypto_approvals a
    where a.requested_by = me
      and (v_target is null or a.target = v_target)
    order by a.requested_at desc
    limit 50
  ) a
  left join public.profiles tp
    on tp.id = case
      when a.target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then a.target::uuid
    end
  left join public.profiles dp on dp.id = a.decided_by;

  return jsonb_build_object('items', v_items);
end $$;

create or replace function public.admin_cancel_approval(
  p_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_app_admin();
  v_row public.crypto_approvals%rowtype;
  v_session uuid := private.crypto_attested_session();
begin
  perform private.expire_stale_approvals();

  update public.crypto_approvals
  set status = 'cancelled'
  where id = p_id
    and requested_by = me
    and status in ('pending', 'approved')
  returning * into v_row;

  if v_row.id is null then
    raise exception 'approval cannot be cancelled';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_cancelled',
    'actor_id', me,
    'session_id', v_session,
    'decision', 'info',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'via', 'admin'
    )
  ));

  return private.approval_to_json(v_row);
end $$;

-- =============================================================================
-- 5. /crypto approval RPCs (crypto_admin plane)
-- =============================================================================
create or replace function public.crypto_request_key_retire_approval(
  p_session_id uuid,
  p_kid text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_kid text := trim(coalesce(p_kid, ''));
  v_reason text := trim(coalesce(p_reason, ''));
  v_row public.crypto_approvals%rowtype;
begin
  if char_length(v_kid) < 1 or char_length(v_kid) > 120 then
    raise exception 'invalid key id';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'a reason of 3 to 300 characters is required';
  end if;

  perform private.expire_stale_approvals();

  insert into public.crypto_approvals (kind, target, args, reason, requested_by)
  values ('key_retire', v_kid, '{}'::jsonb, v_reason, me)
  returning * into v_row;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_requested',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'reason', v_row.reason,
      'via', 'crypto'
    )
  ));

  return private.approval_to_json(v_row);
end $$;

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
  v_id := private.take_approval('key_retire', v_kid, '{}'::jsonb, me);
  return jsonb_build_object('approval_id', v_id, 'kid', v_kid);
end $$;

create or replace function public.crypto_list_approvals(
  p_session_id uuid,
  p_status text default 'all'
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_status text := coalesce(nullif(trim(p_status), ''), 'all');
  v_solo boolean;
  v_items jsonb;
  v_counts jsonb;
begin
  if v_status not in ('pending', 'approved', 'history', 'all') then
    raise exception 'invalid status filter';
  end if;

  v_solo := not exists (
    select 1
    from public.admin_roles r
    where r.role = 'crypto_admin'
      and r.revoked_at is null
      and r.user_id <> me
  );

  with rows as (
    select
      a.*,
      case
        when a.status = 'pending' and a.expires_at <= now() then 'expired'
        when a.status = 'approved' and a.execute_by <= now() then 'expired'
        else a.status
      end as effective_status
    from public.crypto_approvals a
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'kind', r.kind,
        'target', r.target,
        'args', r.args,
        'reason', r.reason,
        'status', r.effective_status,
        'requested_by', r.requested_by,
        'requester_name', coalesce(nullif(rp.display_name, ''), rp.username),
        'requester_username', rp.username,
        'requested_at', r.requested_at,
        'expires_at', r.expires_at,
        'decided_by', r.decided_by,
        'decider_name', coalesce(nullif(dp.display_name, ''), dp.username),
        'decided_at', r.decided_at,
        'decision_note', r.decision_note,
        'self_approved', r.self_approved,
        'execute_by', r.execute_by,
        'executed_by', r.executed_by,
        'executed_at', r.executed_at,
        'target_name', coalesce(nullif(tp.display_name, ''), tp.username),
        'target_username', tp.username
      )
      order by
        case r.effective_status when 'pending' then 0 when 'approved' then 1 else 2 end,
        r.requested_at desc
    ), '[]'::jsonb)
  into v_items
  from (
    select *
    from rows
    where v_status = 'all'
       or (v_status = 'pending' and effective_status = 'pending')
       or (v_status = 'approved' and effective_status = 'approved')
       or (v_status = 'history' and effective_status in ('rejected', 'cancelled', 'expired', 'executed'))
    order by
      case effective_status when 'pending' then 0 when 'approved' then 1 else 2 end,
      requested_at desc
    limit 100
  ) r
  left join public.profiles rp on rp.id = r.requested_by
  left join public.profiles dp on dp.id = r.decided_by
  left join public.profiles tp
    on tp.id = case
      when r.target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then r.target::uuid
    end;

  with rows as (
    select
      a.requested_at,
      case
        when a.status = 'pending' and a.expires_at <= now() then 'expired'
        when a.status = 'approved' and a.execute_by <= now() then 'expired'
        else a.status
      end as effective_status
    from public.crypto_approvals a
  )
  select jsonb_build_object(
    'pending', count(*) filter (where effective_status = 'pending'),
    'overdue', count(*) filter (where effective_status = 'pending' and requested_at < now() - interval '1 hour'),
    'approved', count(*) filter (where effective_status = 'approved'),
    'history', count(*) filter (where effective_status in ('rejected', 'cancelled', 'expired', 'executed'))
  )
  into v_counts
  from rows;

  return jsonb_build_object(
    'items', v_items,
    'solo_crypto_admin', v_solo,
    'self_approve_after_seconds', 1800,
    'counts', v_counts
  );
end $$;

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

    v_other_admin := exists (
      select 1
      from public.admin_roles r
      where r.role = 'crypto_admin'
        and r.revoked_at is null
        and r.user_id <> me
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
    and status in ('pending', 'approved')
  returning * into v_row;

  if v_row.id is null then
    raise exception 'approval cannot be cancelled';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'approval_cancelled',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'policy_version', 'crypto-soc-v1',
    'metadata', jsonb_build_object(
      'approval_id', v_row.id,
      'kind', v_row.kind,
      'target', v_row.target,
      'args', v_row.args,
      'via', 'crypto'
    )
  ));

  return private.approval_to_json(v_row);
end $$;

-- =============================================================================
-- 6. DB-level dual-control triggers on high-risk role grants
-- =============================================================================
create or replace function private.trg_require_role_grant_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role', true) <> 'authenticated' then
    return new;
  end if;

  if tg_table_name = 'admin_roles' then
    if new.role = 'crypto_admin' and new.revoked_at is null then
      if tg_op = 'INSERT' then
        -- If the PK row already exists, INSERT ... ON CONFLICT DO UPDATE will fire
        -- BEFORE UPDATE next (or a bare INSERT will fail with unique_violation).
        -- Defer consumption to BEFORE UPDATE so the approval is not consumed twice.
        if exists (
          select 1 from public.admin_roles r
          where r.user_id = new.user_id and r.role = new.role and r.scope = new.scope
        ) then
          return new;
        end if;
        perform private.take_approval(
          'role_grant',
          new.user_id::text,
          jsonb_build_object('role', 'crypto_admin'),
          auth.uid()
        );
      elsif tg_op = 'UPDATE' and old.revoked_at is not null then
        perform private.take_approval(
          'role_grant',
          new.user_id::text,
          jsonb_build_object('role', 'crypto_admin'),
          auth.uid()
        );
      end if;
    end if;

  elsif tg_table_name = 'feature_grants' then
    if new.feature = 'app_admin' and new.revoked_at is null then
      if tg_op = 'INSERT' then
        if exists (
          select 1 from public.feature_grants g
          where g.user_id = new.user_id and g.feature = new.feature
        ) then
          return new;
        end if;
        perform private.take_approval(
          'role_grant',
          new.user_id::text,
          jsonb_build_object('role', 'app_admin'),
          auth.uid()
        );
      elsif tg_op = 'UPDATE' and old.revoked_at is not null then
        perform private.take_approval(
          'role_grant',
          new.user_id::text,
          jsonb_build_object('role', 'app_admin'),
          auth.uid()
        );
      end if;
    end if;
  end if;

  return new;
end $$;

drop trigger if exists admin_roles_require_approval on public.admin_roles;
create trigger admin_roles_require_approval
  before insert or update on public.admin_roles
  for each row execute function private.trg_require_role_grant_approval();

drop trigger if exists feature_grants_require_approval on public.feature_grants;
create trigger feature_grants_require_approval
  before insert or update on public.feature_grants
  for each row execute function private.trg_require_role_grant_approval();

-- =============================================================================
-- 7. Update admin_prepare_account_deletion, admin_health, and crypto_overview
-- =============================================================================
create or replace function public.admin_prepare_account_deletion(
  p_user uuid,
  p_confirm text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_app_admin();
  v_reason text := trim(coalesce(p_reason, ''));
  person public.profiles%rowtype;
  expected text;
  owned record;
  heir uuid;
  snapshot jsonb;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then raise exception 'a reason of 3 to 300 characters is required'; end if;
  select * into person from public.profiles p where p.id = p_user;
  if person.id is null then raise exception 'account not found'; end if;
  if p_user = me then raise exception 'not on your own account'; end if;
  if private.is_any_admin(p_user) then raise exception 'remove the admin role first'; end if;
  if exists(select 1 from public.crypto_security_events e where e.actor_id = p_user) then
    raise exception 'cannot delete account with audit history';
  end if;
  expected := lower(coalesce(nullif(person.username, ''), person.display_name, ''));
  if expected = '' or lower(trim(regexp_replace(coalesce(p_confirm, ''), '^\s*@', ''))) <> expected then raise exception 'confirmation does not match'; end if;

  if current_setting('role', true) = 'authenticated' then
    perform private.take_approval('account_delete', p_user::text, '{}'::jsonb, me);
  end if;

  snapshot := jsonb_build_object(
    'username', person.username, 'display_name', person.display_name, 'joined_at', person.created_at,
    'moments', (select count(*) from public.moments m where m.owner_id = p_user),
    'messages', (select count(*) from public.messages m where m.sender_id = p_user),
    'posts', (select count(*) from public.feed_posts f where f.author_id = p_user),
    'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_user in (f.requester_id, f.addressee_id)),
    'groups_handed_over', 0);

  for owned in select g.id from public.groups g where g.owner_id = p_user and g.member_count > 1 loop
    select m.user_id into heir from public.group_memberships m where m.group_id = owned.id and m.user_id <> p_user order by m.joined_at limit 1;
    if heir is not null then
      update public.group_memberships set role = 'owner' where group_id = owned.id and user_id = heir;
      update public.groups set owner_id = heir where id = owned.id;
      snapshot := jsonb_set(snapshot, '{groups_handed_over}', to_jsonb((snapshot->>'groups_handed_over')::integer + 1));
    end if;
  end loop;
  delete from public.groups where owner_id = p_user;
  delete from public.group_invites where created_by = p_user;
  delete from public.meetup_comments where author_id = p_user;
  delete from public.meetups where organizer_id = p_user;
  delete from public.group_memberships where user_id = p_user;

  perform private.log_admin(me, 'account.delete', 'user', p_user::text, jsonb_build_object('reason', v_reason, 'before', snapshot));
  perform private.app_admin_account_event(me, p_user, 'account.delete', v_reason, jsonb_build_object('before', snapshot));
  return snapshot;
end $$;

create or replace function public.admin_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  cfg public.app_runtime_config%rowtype;
begin
  perform private.assert_app_admin();
  select * into cfg from public.app_runtime_config c where c.singleton;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles p where private.counted_user(p.id)),
    'new_7d', (select count(*) from public.profiles p where p.created_at > now() - interval '7 days' and private.counted_user(p.id)),
    'dau', (select count(distinct d.user_id) from public.active_days d where d.day = today),
    'wau', (select count(distinct d.user_id) from public.active_days d where d.day > today - 7),
    'mau', (select count(distinct d.user_id) from public.active_days d where d.day > today - 30),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day, 'active', (select count(*) from public.active_days d where d.day = g.day)) order by g.day), '[]')
      from (select x::date as day from generate_series(today - 13, today, interval '1 day') x) as g),
    'push_users', (select count(distinct s.user_id) from public.push_subscriptions s),
    'push_services', (select coalesce(jsonb_object_agg(x.service, x.n), '{}') from (
      select private.push_service(s.endpoint) as service, count(*) as n from public.push_subscriptions s group by 1) x),
    'with_username', (select count(*) from public.profiles p where p.username is not null and private.counted_user(p.id)),
    'with_avatar', (select count(*) from public.profiles p where p.avatar_url is not null and private.counted_user(p.id)),
    'with_name', (select count(*) from public.profiles p where p.display_name <> '' and private.counted_user(p.id)),
    'open_reports', (select count(distinct (r.target_kind, r.target_id)) from public.content_reports r where r.status = 'open'),
    'unread_feedback', (select count(*) from public.admin_feedback f where f.read_at is null),
    'suspended_users', (select count(*) from auth.users u where u.banned_until is not null and u.banned_until > now()),
    'errors_24h', (select coalesce(sum(e.count), 0) from private.client_errors e where e.last_seen > now() - interval '1 day' and e.resolved_at is null),
    'error_kinds_24h', (select count(*) from private.client_errors e where e.last_seen > now() - interval '1 day' and e.resolved_at is null),
    'database_bytes', pg_database_size(current_database()),
    'media_files', (select count(*) from public.media_objects),
    'media_today', (select count(*) from public.media_objects m where m.created_at > now() - interval '1 day'),
    'admins_count', (select count(distinct g.user_id) from public.feature_grants g where g.feature = 'app_admin' and g.revoked_at is null),
    'crypto_admins_count', (select count(distinct r.user_id) from public.admin_roles r where r.role = 'crypto_admin' and r.revoked_at is null),
    'runtime', jsonb_build_object(
      'banner_enabled', coalesce(cfg.banner_enabled, false),
      'banner_tone', coalesce(cfg.banner_tone, 'info'),
      'public_chat_mode', coalesce(cfg.public_chat_mode, 'open'),
      'public_chat_slow_seconds', coalesce(cfg.public_chat_slow_seconds, 0),
      'public_welcome_enabled', coalesce(cfg.public_welcome_enabled, true)
    )
  );
end $$;

create or replace function public.crypto_overview(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_after bigint := private.crypto_sealed_until();
begin
  return jsonb_build_object(
    'generated_at', now(),
    'admin', jsonb_build_object(
      'user_id', me,
      'roles', (
        select coalesce(jsonb_agg(jsonb_build_object('role', r.role, 'scope', r.scope, 'granted_at', r.granted_at)), '[]'::jsonb)
        from public.admin_roles r
        where r.user_id = me and r.revoked_at is null
      )
    ),
    'public_metrics', (
      select jsonb_build_object('total_users', m.total_users, 'landing_page_views', m.landing_page_views)
      from public.public_site_metrics m limit 1
    ),
    'security_events', (select count(*) from public.crypto_security_events),
    'events_last_24h', (select count(*) from public.crypto_security_events where event_time > now() - interval '24 hours'),
    'allow_last_24h', (select count(*) from public.crypto_security_events where decision = 'allow' and event_time > now() - interval '24 hours'),
    'deny_last_24h', (select count(*) from public.crypto_security_events where decision = 'deny' and event_time > now() - interval '24 hours'),
    'open_detections', (select count(*) from public.crypto_detections where status = 'open'),
    'detections', jsonb_build_object(
      'open', (select count(*) from public.crypto_detections where status = 'open'),
      'critical_open', (select count(*) from public.crypto_detections where status = 'open' and severity = 'critical'),
      'high_open', (select count(*) from public.crypto_detections where status = 'open' and severity = 'high')
    ),
    'requirements', jsonb_build_object(
      'total', (select count(*) from public.crypto_requirements),
      'pass', (select count(*) from public.crypto_requirements where status = 'pass'),
      'fail', (select count(*) from public.crypto_requirements where status = 'fail'),
      'failing', (select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from public.crypto_requirements where status = 'fail')
    ),
    'sessions', jsonb_build_object(
      'active', (select count(*) from public.crypto_admin_sessions where revoked_at is null and expires_at > now()),
      'total', (select count(*) from public.crypto_admin_sessions)
    ),
    'benchmarks', jsonb_build_object(
      'count', (select count(*) from public.crypto_benchmarks),
      'last_at', (select max(created_at) from public.crypto_benchmarks)
    ),
    'audit', jsonb_build_object(
      'batches', (select count(*) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'),
      'last_sealed_at', (select max(created_at) from public.crypto_audit_batches where metadata->>'format' = 'crypto-audit-batch-v1'),
      'sealed_until', v_after,
      'pending_events', (select count(*) from public.crypto_security_events where id > v_after),
      'oldest_pending_at', (select min(event_time) from public.crypto_security_events where id > v_after),
      'failed_batches', (select count(*) from public.crypto_audit_batches where metadata->'last_check'->>'ok' = 'false')
    ),
    'reviews', jsonb_build_object(
      'unreviewed', (
        select count(*)
        from public.crypto_security_events e
        left join public.crypto_admin_reviews r on r.event_id = e.id
        where e.source = 'dashboard'
          and e.policy_version in ('app-admin-v1', 'app-admin-v2')
          and r.event_id is null
      ),
      'suspicious', (
        select count(*)
        from public.crypto_admin_reviews r
        where r.verdict = 'suspicious'
      )
    ),
    'approvals', jsonb_build_object(
      'pending', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
      ),
      'overdue', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
          and a.requested_at < now() - interval '1 hour'
      ),
      'waiting_for_others', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'pending' and a.expires_at > now()
          and a.requested_by <> me
      ),
      'approved_mine', (
        select count(*)
        from public.crypto_approvals a
        where a.status = 'approved' and a.execute_by > now()
          and a.requested_by = me
      )
    ),
    'attestation', case when (select gateway_secret from private.crypto_settings where singleton) is null then 'off' else 'enforced' end,
    'last_event', (
      select jsonb_build_object('id', e.id, 'event_time', e.event_time, 'event_type', e.event_type, 'decision', e.decision, 'route', e.route)
      from public.crypto_security_events e order by e.id desc limit 1
    ),
    'chain', (
      select jsonb_build_object('head_event_id', c.last_event_id, 'head_hash', c.last_hash, 'updated_at', c.updated_at)
      from private.crypto_event_chain c where c.singleton
    )
  );
end $$;

-- =============================================================================
-- 8. Explicit execution grants (authenticated only; anon & public revoked)
-- =============================================================================
revoke all on function public.crypto_admin_trail(uuid, text, integer, bigint) from public, anon;
grant execute on function public.crypto_admin_trail(uuid, text, integer, bigint) to authenticated;

revoke all on function public.crypto_review_admin_events(uuid, bigint[], text, text) from public, anon;
grant execute on function public.crypto_review_admin_events(uuid, bigint[], text, text) to authenticated;

revoke all on function public.admin_request_approval(text, text, jsonb, text) from public, anon;
grant execute on function public.admin_request_approval(text, text, jsonb, text) to authenticated;

revoke all on function public.admin_my_approvals(text) from public, anon;
grant execute on function public.admin_my_approvals(text) to authenticated;

revoke all on function public.admin_cancel_approval(uuid) from public, anon;
grant execute on function public.admin_cancel_approval(uuid) to authenticated;

revoke all on function public.crypto_request_key_retire_approval(uuid, text, text) from public, anon;
grant execute on function public.crypto_request_key_retire_approval(uuid, text, text) to authenticated;

revoke all on function public.crypto_take_key_retire_approval(uuid, text) from public, anon;
grant execute on function public.crypto_take_key_retire_approval(uuid, text) to authenticated;

revoke all on function public.crypto_list_approvals(uuid, text) from public, anon;
grant execute on function public.crypto_list_approvals(uuid, text) to authenticated;

revoke all on function public.crypto_decide_approval(uuid, uuid, text, text) from public, anon;
grant execute on function public.crypto_decide_approval(uuid, uuid, text, text) to authenticated;

revoke all on function public.crypto_cancel_approval(uuid, uuid) from public, anon;
grant execute on function public.crypto_cancel_approval(uuid, uuid) to authenticated;

revoke all on function private.expire_stale_approvals() from public, anon, authenticated;
revoke all on function private.approval_to_json(public.crypto_approvals) from public, anon, authenticated;
revoke all on function private.take_approval(text, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function private.trg_require_role_grant_approval() from public, anon, authenticated;
