-- P5.1: Alert Queue lifecycle (open -> triaged -> investigating -> resolved -> closed + reopen),
-- assignee, 2-tier SLA deadlines (ack_sla_at + resolve_sla_at), case management
-- (soc.cases, soc.case_alerts, soc.case_notes), auto-grouping in private.soc_tick(),
-- and hash-chained audit events for every transition and case note.

-- =============================================================================
-- 1. Extend soc.alerts with lifecycle, disposition, assignee, SLA clocks & reopen
-- =============================================================================
do $$
declare
  v_con text;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'soc.alerts'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table soc.alerts drop constraint %I', v_con);
  end loop;
end $$;

alter table soc.alerts
  add constraint soc_alerts_status_check
  check (status in ('open', 'acknowledged', 'triaged', 'investigating', 'resolved', 'closed'));

alter table soc.alerts
  add column if not exists disposition text check (disposition is null or disposition in ('true_positive', 'false_positive', 'benign', 'duplicate')),
  add column if not exists assignee_id uuid references auth.users(id) on delete set null,
  add column if not exists triaged_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists reopened_at timestamptz,
  add column if not exists reopen_count integer not null default 0 check (reopen_count >= 0),
  add column if not exists ack_sla_at timestamptz,
  add column if not exists resolve_sla_at timestamptz;

-- Severity -> 2-tier SLA intervals (Ack SLA + Resolve SLA)
--   critical: ack 15m, resolve 4h
--   high:     ack 1h,  resolve 24h
--   medium:   ack 8h,  resolve 3d
--   low:      ack 24h, resolve 7d
create or replace function soc.sla_deadlines(p_severity text, p_created_at timestamptz default now())
returns table(ack_sla_at timestamptz, resolve_sla_at timestamptz)
language sql immutable set search_path = '' as $$
  select
    case p_severity
      when 'critical' then coalesce(p_created_at, now()) + interval '15 minutes'
      when 'high'     then coalesce(p_created_at, now()) + interval '1 hour'
      when 'medium'   then coalesce(p_created_at, now()) + interval '8 hours'
      else                 coalesce(p_created_at, now()) + interval '24 hours'
    end as ack_sla_at,
    case p_severity
      when 'critical' then coalesce(p_created_at, now()) + interval '4 hours'
      when 'high'     then coalesce(p_created_at, now()) + interval '24 hours'
      when 'medium'   then coalesce(p_created_at, now()) + interval '3 days'
      else                 coalesce(p_created_at, now()) + interval '7 days'
    end as resolve_sla_at
$$;
revoke all on function soc.sla_deadlines(text, timestamptz) from public, anon, authenticated;

create or replace function soc.severity_rank(p_severity text)
returns integer
language sql immutable set search_path = '' as $$
  select case p_severity
    when 'critical' then 4
    when 'high' then 3
    when 'medium' then 2
    else 1
  end
$$;
revoke all on function soc.severity_rank(text) from public, anon, authenticated;

create or replace function soc.alert_entity_key(p_evidence jsonb, p_alert_id bigint)
returns text
language sql immutable set search_path = '' as $$
  select coalesce(
    nullif(trim(coalesce(p_evidence->>'group', '')), ''),
    nullif(trim(coalesce(p_evidence->>'guard_key', '')), ''),
    nullif(trim(coalesce(p_evidence->>'actor_ref', '')), ''),
    nullif(trim(coalesce(p_evidence->>'ip_hash', '')), ''),
    nullif(trim(coalesce(p_evidence->>'job', '')), ''),
    'alert:' || p_alert_id::text
  )
$$;
revoke all on function soc.alert_entity_key(jsonb, bigint) from public, anon, authenticated;

create or replace function soc.trg_alerts_set_sla()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_sla record;
begin
  if new.ack_sla_at is null or new.resolve_sla_at is null then
    select * into v_sla from soc.sla_deadlines(new.severity, coalesce(new.created_at, now()));
    new.ack_sla_at := coalesce(new.ack_sla_at, v_sla.ack_sla_at);
    new.resolve_sla_at := coalesce(new.resolve_sla_at, v_sla.resolve_sla_at);
  end if;
  if new.status in ('acknowledged', 'triaged', 'investigating', 'resolved', 'closed') and new.triaged_at is null then
    new.triaged_at := coalesce(new.acknowledged_at, now());
  end if;
  if new.status in ('resolved', 'closed') and new.resolved_at is null then
    new.resolved_at := coalesce(new.closed_at, now());
  end if;
  return new;
end $$;
revoke all on function soc.trg_alerts_set_sla() from public, anon, authenticated;

drop trigger if exists soc_alerts_set_sla on soc.alerts;
create trigger soc_alerts_set_sla
  before insert on soc.alerts
  for each row execute function soc.trg_alerts_set_sla();

-- Backfill SLA deadlines and triage/resolve timestamps for pre-existing alerts.
update soc.alerts a
set
  ack_sla_at = coalesce(a.ack_sla_at, (select s.ack_sla_at from soc.sla_deadlines(a.severity, a.created_at) s)),
  resolve_sla_at = coalesce(a.resolve_sla_at, (select s.resolve_sla_at from soc.sla_deadlines(a.severity, a.created_at) s)),
  triaged_at = coalesce(a.triaged_at, a.acknowledged_at, case when a.status in ('triaged', 'investigating', 'resolved', 'closed') then coalesce(a.closed_at, a.updated_at) else null end),
  resolved_at = coalesce(a.resolved_at, case when a.status in ('resolved', 'closed') then coalesce(a.closed_at, a.updated_at) else null end);

create index if not exists soc_alerts_org_assignee_idx on soc.alerts(org_id, assignee_id, status) where assignee_id is not null;
create index if not exists soc_alerts_org_sla_idx on soc.alerts(org_id, ack_sla_at) where status = 'open';

-- Keep legacy crypto_ack_detection and crypto_close_detections populating triaged_at / resolved_at.
create or replace function public.crypto_ack_detection(p_session_id uuid, p_detection_id bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_org uuid := soc.platform_org_id();
  v_alert soc.alerts;
begin
  update soc.alerts
  set status = 'acknowledged',
      acknowledged_at = coalesce(acknowledged_at, now()),
      acknowledged_by = coalesce(acknowledged_by, me),
      triaged_at = coalesce(triaged_at, now()),
      updated_at = now()
  where id = p_detection_id and org_id = v_org and status = 'open'
  returning * into v_alert;

  if v_alert.id is null then
    raise exception 'detection not found or already acknowledged' using errcode = 'P0002';
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'detection_acknowledged',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object('detection_id', p_detection_id)
  ));

  return jsonb_build_object('id', v_alert.id, 'status', v_alert.status);
end $$;

create or replace function public.crypto_close_detections(p_session_id uuid, p_ids bigint[], p_resolution text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_org uuid := soc.platform_org_id();
  v_closed bigint[];
begin
  if coalesce(length(trim(p_resolution)), 0) not between 3 and 300 then
    raise exception 'say in 3 to 300 characters why the detections are closed' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'close between 1 and 500 detections at once' using errcode = '22023';
  end if;

  with closed as (
    update soc.alerts
    set status = 'closed',
        triaged_at = coalesce(triaged_at, acknowledged_at, now()),
        resolved_at = coalesce(resolved_at, now()),
        closed_at = now(),
        closed_by = me,
        resolution = trim(p_resolution),
        updated_at = now()
    where org_id = v_org and id = any(p_ids) and status <> 'closed'
    returning id
  ) select coalesce(array_agg(id order by id), '{}') into v_closed from closed;

  if cardinality(v_closed) > 0 then
    perform private.append_crypto_event(jsonb_build_object(
      'source', 'dashboard', 'event_type', 'detections_closed', 'actor_id', me, 'session_id', p_session_id, 'decision', 'info',
      'metadata', jsonb_build_object('detection_ids', to_jsonb(v_closed), 'resolution', trim(p_resolution))
    ));
  end if;
  return jsonb_build_object('closed', cardinality(v_closed), 'ids', to_jsonb(v_closed));
end $$;

-- =============================================================================
-- 2. Case management tables (soc.org_case_counters, soc.cases, soc.case_alerts, soc.case_notes)
-- =============================================================================
create table if not exists soc.org_case_counters (
  org_id uuid primary key references soc.orgs(id) on delete cascade,
  last_seq integer not null default 0 check (last_seq >= 0)
);

create or replace function soc.next_case_code(p_org_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_seq integer;
begin
  insert into soc.org_case_counters (org_id, last_seq)
  values (p_org_id, 1)
  on conflict (org_id) do update
    set last_seq = soc.org_case_counters.last_seq + 1
  returning last_seq into v_seq;
  return 'CS-' || lpad(v_seq::text, 4, '0');
end $$;
revoke all on function soc.next_case_code(uuid) from public, anon, authenticated;

create table if not exists soc.cases (
  id bigserial primary key,
  org_id uuid not null references soc.orgs(id) on delete cascade,
  code text not null,
  title text not null check (char_length(title) between 3 and 200),
  summary text,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'investigating', 'contained', 'resolved', 'closed')),
  disposition text check (disposition is null or disposition in ('true_positive', 'false_positive', 'benign', 'duplicate')),
  assignee_id uuid references auth.users(id) on delete set null,
  entity_key text,
  auto_grouped boolean not null default false,
  reopen_count integer not null default 0 check (reopen_count >= 0),
  reopened_at timestamptz,
  resolved_at timestamptz,
  closed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, code)
);

create index if not exists soc_cases_org_status_idx on soc.cases(org_id, status, updated_at desc);
create index if not exists soc_cases_org_entity_idx on soc.cases(org_id, entity_key, updated_at desc) where entity_key is not null;

create table if not exists soc.case_alerts (
  case_id bigint not null references soc.cases(id) on delete cascade,
  alert_id bigint not null references soc.alerts(id) on delete cascade,
  org_id uuid not null references soc.orgs(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (case_id, alert_id)
);

create index if not exists soc_case_alerts_alert_idx on soc.case_alerts(alert_id);
create index if not exists soc_case_alerts_org_case_idx on soc.case_alerts(org_id, case_id);

create table if not exists soc.case_notes (
  id bigserial primary key,
  case_id bigint not null references soc.cases(id) on delete cascade,
  org_id uuid not null references soc.orgs(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  kind text not null default 'note' check (kind in ('note', 'status_change', 'assignment', 'alert_linked', 'alert_unlinked', 'auto_grouped')),
  body text not null check (char_length(body) between 1 and 2000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists soc_case_notes_case_time_idx on soc.case_notes(case_id, created_at asc, id asc);

alter table soc.org_case_counters enable row level security;
alter table soc.cases enable row level security;
alter table soc.case_alerts enable row level security;
alter table soc.case_notes enable row level security;
revoke all on table soc.org_case_counters, soc.cases, soc.case_alerts, soc.case_notes from public, anon, authenticated;
revoke all on sequence soc.cases_id_seq, soc.case_notes_id_seq from public, anon, authenticated;

-- =============================================================================
-- 3. Auto-grouping in soc.auto_group_cases() + private.soc_tick()
-- =============================================================================
-- Within a 2-hour window, active unlinked alerts sharing the same entity_key are
-- attached to an existing active case for that entity or auto-grouped into a new
-- case whenever count >= 2 OR any alert in the group has severity = 'critical'.
create or replace function soc.auto_group_cases(p_org_id uuid, p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_grp record;
  v_case soc.cases%rowtype;
  v_code text;
  v_alert_id bigint;
  v_grouped integer := 0;
  v_title text;
  v_top_rule text;
  v_top_title text;
begin
  -- Pass 1: attach active unlinked alerts to an existing active case for the same entity within 2h.
  for v_grp in
    select
      soc.alert_entity_key(a.evidence, a.id) as ekey,
      array_agg(a.id order by a.created_at asc, a.id asc) as alert_ids,
      (array_agg(a.severity order by soc.severity_rank(a.severity) desc, a.id asc))[1] as max_sev
    from soc.alerts a
    where a.org_id = p_org_id
      and a.status in ('open', 'acknowledged', 'triaged', 'investigating')
      and a.created_at >= p_now - interval '2 hours'
      and a.created_at <= p_now + interval '1 minute'
      and not exists (select 1 from soc.case_alerts ca where ca.alert_id = a.id)
    group by soc.alert_entity_key(a.evidence, a.id)
  loop
    select * into v_case
    from soc.cases c
    where c.org_id = p_org_id
      and c.entity_key = v_grp.ekey
      and c.status in ('open', 'investigating', 'contained')
      and c.updated_at >= p_now - interval '2 hours'
    order by c.updated_at desc, c.id desc
    limit 1;

    if v_case.id is not null then
      foreach v_alert_id in array v_grp.alert_ids loop
        insert into soc.case_alerts (case_id, alert_id, org_id, added_at)
        values (v_case.id, v_alert_id, p_org_id, p_now)
        on conflict do nothing;
        if found then
          v_grouped := v_grouped + 1;
        end if;
      end loop;

      update soc.cases
      set severity = case when soc.severity_rank(v_grp.max_sev) > soc.severity_rank(severity) then v_grp.max_sev else severity end,
          updated_at = p_now
      where id = v_case.id;

      insert into soc.case_notes (case_id, org_id, kind, body, metadata, created_at)
      values (
        v_case.id,
        p_org_id,
        'auto_grouped',
        format('Auto-linked %s alert(s) sharing entity %s within 2h window.', cardinality(v_grp.alert_ids), left(v_grp.ekey, 80)),
        jsonb_build_object('entity_key', v_grp.ekey, 'alert_ids', to_jsonb(v_grp.alert_ids)),
        p_now
      );
    end if;
  end loop;

  -- Pass 2: create a new auto-grouped case for any remaining entity group with >= 2 alerts OR a critical alert.
  for v_grp in
    select
      soc.alert_entity_key(a.evidence, a.id) as ekey,
      array_agg(a.id order by a.created_at asc, a.id asc) as alert_ids,
      count(*)::integer as cnt,
      (array_agg(a.severity order by soc.severity_rank(a.severity) desc, a.id asc))[1] as max_sev,
      (array_agg(a.rule_id order by soc.severity_rank(a.severity) desc, a.id asc))[1] as top_rule,
      (array_agg(a.title order by soc.severity_rank(a.severity) desc, a.id asc))[1] as top_title
    from soc.alerts a
    where a.org_id = p_org_id
      and a.status in ('open', 'acknowledged', 'triaged', 'investigating')
      and a.created_at >= p_now - interval '2 hours'
      and a.created_at <= p_now + interval '1 minute'
      and not exists (select 1 from soc.case_alerts ca where ca.alert_id = a.id)
    group by soc.alert_entity_key(a.evidence, a.id)
    having count(*) >= 2 or bool_or(a.severity = 'critical')
  loop
    v_code := soc.next_case_code(p_org_id);
    v_top_rule := coalesce(v_grp.top_rule, 'SOC');
    v_top_title := coalesce(v_grp.top_title, 'Correlated alerts');
    v_title := left(
      case
        when v_grp.cnt > 1 then format('[Auto] %s: %s (%s alerts)', v_top_rule, v_top_title, v_grp.cnt)
        else format('[Auto] %s: %s', v_top_rule, v_top_title)
      end,
      200
    );

    insert into soc.cases (org_id, code, title, severity, status, entity_key, auto_grouped, created_at, updated_at)
    values (p_org_id, v_code, v_title, v_grp.max_sev, 'open', v_grp.ekey, true, p_now, p_now)
    returning * into v_case;

    foreach v_alert_id in array v_grp.alert_ids loop
      insert into soc.case_alerts (case_id, alert_id, org_id, added_at)
      values (v_case.id, v_alert_id, p_org_id, p_now)
      on conflict do nothing;
      if found then
        v_grouped := v_grouped + 1;
      end if;
    end loop;

    insert into soc.case_notes (case_id, org_id, kind, body, metadata, created_at)
    values (
      v_case.id,
      p_org_id,
      'auto_grouped',
      format('Auto-grouped %s alert(s) for entity %s (max severity: %s).', v_grp.cnt, left(v_grp.ekey, 80), v_grp.max_sev),
      jsonb_build_object('entity_key', v_grp.ekey, 'alert_ids', to_jsonb(v_grp.alert_ids), 'max_severity', v_grp.max_sev),
      p_now
    );
  end loop;

  return v_grouped;
end $$;
revoke all on function soc.auto_group_cases(uuid, timestamptz) from public, anon, authenticated;

create or replace function private.soc_tick(p_now timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := clock_timestamp();
  v_org record;
  v_job soc.jobs%rowtype;
  v_max_id bigint;
  v_from timestamptz;
  v_res jsonb;
  v_orgs_run integer := 0;
  v_alerts_inserted integer := 0;
  v_cases_grouped integer := 0;
  v_stalled record;
  v_stalled_count integer := 0;
  v_hour_bucket bigint := soc.window_start_ms(p_now, 3600);
  v_dur integer;
begin
  update soc.jobs set last_started_at = p_now, updated_at = p_now where name = 'soc-tick';

  perform private.expire_stale_approvals();

  for v_org in select * from soc.orgs where enabled order by slug loop
    insert into soc.jobs (name, kind, org_id, expected_interval_seconds)
    values ('hunts:' || v_org.slug, 'hunt', v_org.id, 120)
    on conflict (name) do nothing;

    select * into v_job from soc.jobs where name = 'hunts:' || v_org.slug for update;
    select coalesce(max(e.id), v_job.watermark_id) into v_max_id
    from soc.events e where e.org_id = v_org.id;

    if v_max_id > v_job.watermark_id
       or v_job.last_ok_at is null
       or (v_org.kind = 'platform' and v_job.last_ok_at < p_now - interval '5 minutes') then
      v_from := coalesce(v_job.watermark_time - interval '1 hour', p_now - interval '24 hours');
      v_res := soc.run_org_hunts(v_org.id, v_from, p_now, p_now);
      v_orgs_run := v_orgs_run + 1;
      v_alerts_inserted := v_alerts_inserted + coalesce((v_res->>'inserted')::integer, 0);

      update soc.jobs
      set watermark_id = v_max_id,
          watermark_time = p_now,
          last_started_at = p_now,
          last_ok_at = p_now,
          last_error = null,
          run_count = run_count + 1,
          metadata = jsonb_build_object('inserted', v_res->'inserted', 'updated', v_res->'updated', 'scanned', v_res->'scanned'),
          updated_at = p_now
      where name = 'hunts:' || v_org.slug;
    else
      update soc.jobs
      set last_ok_at = p_now,
          run_count = run_count + 1,
          updated_at = p_now
      where name = 'hunts:' || v_org.slug;
    end if;

    v_cases_grouped := v_cases_grouped + soc.auto_group_cases(v_org.id, p_now);
  end loop;

  for v_stalled in
    select j.name, j.kind, j.expected_interval_seconds, j.last_ok_at,
           extract(epoch from (p_now - j.last_ok_at))::integer as age_seconds
    from soc.jobs j
    left join soc.orgs o on o.id = j.org_id
    where j.name <> 'soc-tick'
      and (j.org_id is null or o.enabled)
      and j.expected_interval_seconds > 0
      and j.last_ok_at is not null
      and j.last_ok_at < p_now - make_interval(secs => j.expected_interval_seconds * 3)
  loop
    v_stalled_count := v_stalled_count + 1;
    perform soc.raise_alert(
      soc.platform_org_id(),
      'H23',
      'H23|job|' || v_stalled.name || '|' || v_hour_bucket::text,
      'Scheduled SOC job stalled: ' || v_stalled.name,
      0.9,
      jsonb_build_object(
        'job', v_stalled.name,
        'kind', v_stalled.kind,
        'expected_interval_seconds', v_stalled.expected_interval_seconds,
        'last_ok_at', v_stalled.last_ok_at,
        'age_seconds', v_stalled.age_seconds,
        'count', 1
      )
    );
  end loop;

  v_dur := floor(extract(epoch from (clock_timestamp() - v_start)) * 1000)::integer;
  update soc.jobs
  set last_ok_at = p_now,
      last_error = null,
      last_duration_ms = v_dur,
      run_count = run_count + 1,
      metadata = jsonb_build_object(
        'orgs_run', v_orgs_run,
        'alerts_inserted', v_alerts_inserted,
        'cases_grouped', v_cases_grouped,
        'stalled_jobs', v_stalled_count
      ),
      updated_at = p_now
  where name = 'soc-tick';

  return jsonb_build_object(
    'ok', true,
    'ran_at', p_now,
    'duration_ms', v_dur,
    'orgs_run', v_orgs_run,
    'alerts_inserted', v_alerts_inserted,
    'cases_grouped', v_cases_grouped,
    'stalled_jobs', v_stalled_count
  );
end $$;
revoke all on function private.soc_tick(timestamptz) from public, anon, authenticated;

-- =============================================================================
-- 4. User RPCs (gateway attestation v3 + org membership checked FIRST)
-- =============================================================================

-- 4.1 Alert Queue: org-scoped alerts with SLA status, assignee, linked case, rules & members.
create or replace function public.soc_alert_queue(
  p_session_id uuid,
  p_org text default '9try',
  p_status text default null,
  p_severity text default null,
  p_assignee text default null,
  p_sla text default null,
  p_limit integer default 100
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_now timestamptz := now();
  v_assignee_uuid uuid;
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'));

  if p_assignee is not null and p_assignee not in ('me', 'unassigned', 'all') then
    if p_assignee ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_assignee_uuid := p_assignee::uuid;
    else
      raise exception 'invalid assignee filter' using errcode = '22023';
    end if;
  end if;

  return jsonb_build_object(
    'org', v_ctx.org_slug,
    'generated_at', v_now,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'event_id', q.event_id,
        'rule_id', q.rule_id,
        'rule_title', q.rule_title,
        'title', q.title,
        'severity', q.severity,
        'confidence', q.confidence,
        'status', case when q.status = 'acknowledged' then 'triaged' else q.status end,
        'raw_status', q.status,
        'disposition', q.disposition,
        'fingerprint', q.fingerprint,
        'evidence', q.evidence,
        'created_at', q.created_at,
        'updated_at', q.updated_at,
        'acknowledged_at', q.acknowledged_at,
        'triaged_at', q.triaged_at,
        'resolved_at', q.resolved_at,
        'closed_at', q.closed_at,
        'reopened_at', q.reopened_at,
        'reopen_count', q.reopen_count,
        'resolution', q.resolution,
        'ack_sla_at', q.ack_sla_at,
        'resolve_sla_at', q.resolve_sla_at,
        'ack_sla_breached', q.ack_breached,
        'resolve_sla_breached', q.resolve_breached,
        'assignee_id', q.assignee_id,
        'assignee_name', q.assignee_name,
        'assignee_username', q.assignee_username,
        'case_id', q.case_id,
        'case_code', q.case_code,
        'case_status', q.case_status
      ) order by
        case when q.status in ('open', 'acknowledged', 'triaged', 'investigating') then 0 else 1 end,
        (q.ack_breached or q.resolve_breached) desc,
        soc.severity_rank(q.severity) desc,
        q.created_at desc,
        q.id desc
      )
      from (
        select
          a.*,
          r.title as rule_title,
          p.display_name as assignee_name,
          p.username as assignee_username,
          c.id as case_id,
          c.code as case_code,
          c.status as case_status,
          (a.ack_sla_at is not null and coalesce(a.triaged_at, a.acknowledged_at, a.resolved_at, a.closed_at, v_now) > a.ack_sla_at) as ack_breached,
          (a.resolve_sla_at is not null and coalesce(a.resolved_at, a.closed_at, v_now) > a.resolve_sla_at) as resolve_breached
        from soc.alerts a
        left join soc.rules r on r.id = a.rule_id
        left join public.profiles p on p.id = a.assignee_id
        left join lateral (
          select c2.id, c2.code, c2.status
          from soc.case_alerts ca
          join soc.cases c2 on c2.id = ca.case_id
          where ca.alert_id = a.id and ca.org_id = v_ctx.org_id
          order by ca.added_at desc
          limit 1
        ) c on true
        where a.org_id = v_ctx.org_id
          and (
            p_status is null or p_status = 'all'
            or (p_status = 'active' and a.status in ('open', 'acknowledged', 'triaged', 'investigating'))
            or (p_status in ('triaged', 'acknowledged') and a.status in ('triaged', 'acknowledged'))
            or (p_status not in ('active', 'triaged', 'acknowledged') and a.status = p_status)
          )
          and (p_severity is null or p_severity = 'all' or a.severity = p_severity)
          and (
            p_assignee is null or p_assignee = 'all'
            or (p_assignee = 'me' and a.assignee_id = v_ctx.user_id)
            or (p_assignee = 'unassigned' and a.assignee_id is null)
            or (v_assignee_uuid is not null and a.assignee_id = v_assignee_uuid)
          )
          and (
            p_sla is null or p_sla = 'all'
            or (
              p_sla = 'breached' and (
                (a.ack_sla_at is not null and coalesce(a.triaged_at, a.acknowledged_at, a.resolved_at, a.closed_at, v_now) > a.ack_sla_at)
                or (a.resolve_sla_at is not null and coalesce(a.resolved_at, a.closed_at, v_now) > a.resolve_sla_at)
              )
            )
            or (
              p_sla = 'ok' and not (
                (a.ack_sla_at is not null and coalesce(a.triaged_at, a.acknowledged_at, a.resolved_at, a.closed_at, v_now) > a.ack_sla_at)
                or (a.resolve_sla_at is not null and coalesce(a.resolved_at, a.closed_at, v_now) > a.resolve_sla_at)
              )
            )
          )
        order by
          case when a.status in ('open', 'acknowledged', 'triaged', 'investigating') then 0 else 1 end,
          soc.severity_rank(a.severity) desc,
          a.created_at desc,
          a.id desc
        limit v_limit
      ) q
    ), '[]'::jsonb),
    'counts', (
      select jsonb_build_object(
        'total', count(*),
        'open', count(*) filter (where status = 'open'),
        'triaged', count(*) filter (where status in ('triaged', 'acknowledged')),
        'investigating', count(*) filter (where status = 'investigating'),
        'resolved', count(*) filter (where status = 'resolved'),
        'closed', count(*) filter (where status = 'closed'),
        'active', count(*) filter (where status in ('open', 'acknowledged', 'triaged', 'investigating')),
        'critical_open', count(*) filter (where severity = 'critical' and status in ('open', 'acknowledged', 'triaged', 'investigating')),
        'unassigned', count(*) filter (where assignee_id is null and status in ('open', 'acknowledged', 'triaged', 'investigating')),
        'ack_sla_breached', count(*) filter (where status = 'open' and ack_sla_at is not null and v_now > ack_sla_at),
        'resolve_sla_breached', count(*) filter (where status in ('open', 'acknowledged', 'triaged', 'investigating') and resolve_sla_at is not null and v_now > resolve_sla_at)
      )
      from soc.alerts
      where org_id = v_ctx.org_id
    ),
    'rules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'title', r.title,
        'description', r.description,
        'severity', r.severity,
        'enabled', coalesce(s.enabled, r.default_enabled),
        'config', r.default_config || coalesce(s.config, '{}'::jsonb),
        'created_at', r.created_at
      ) order by length(r.id), r.id)
      from soc.rules r
      left join soc.rule_settings s on s.org_id = v_ctx.org_id and s.rule_id = r.id
    ), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'role', m.role,
        'display_name', p.display_name,
        'username', p.username
      ) order by m.role, p.display_name nulls last, m.user_id)
      from soc.members m
      left join public.profiles p on p.id = m.user_id
      where m.org_id = v_ctx.org_id and m.revoked_at is null
    ), '[]'::jsonb)
  );
end $$;

-- 4.2 Update Alert lifecycle, disposition, assignee, and reopen (chained audit event).
create or replace function public.soc_update_alert(
  p_session_id uuid,
  p_org text,
  p_alert_id bigint,
  p_status text default null,
  p_disposition text default null,
  p_assignee_id uuid default null,
  p_clear_assignee boolean default false,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_alert soc.alerts%rowtype;
  v_new_status text;
  v_new_disp text;
  v_new_assignee uuid;
  v_reopened boolean := false;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_case_id bigint;
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'), array['owner', 'admin', 'analyst']);

  if p_alert_id is null then
    raise exception 'alert_id required' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('open', 'triaged', 'investigating', 'resolved', 'closed') then
    raise exception 'invalid alert status' using errcode = '22023';
  end if;
  if p_disposition is not null and p_disposition not in ('true_positive', 'false_positive', 'benign', 'duplicate') then
    raise exception 'invalid disposition' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'note must be 500 characters or fewer' using errcode = '22023';
  end if;

  select * into v_alert from soc.alerts where id = p_alert_id and org_id = v_ctx.org_id for update;
  if v_alert.id is null then
    raise exception 'alert not found' using errcode = 'P0002';
  end if;

  if p_assignee_id is not null and not coalesce(p_clear_assignee, false) then
    if not exists (
      select 1 from soc.members m
      where m.org_id = v_ctx.org_id and m.user_id = p_assignee_id and m.revoked_at is null
    ) then
      raise exception 'assignee must be an active member of this organization' using errcode = '22023';
    end if;
  end if;

  v_new_status := coalesce(p_status, case when v_alert.status = 'acknowledged' then 'triaged' else v_alert.status end);
  v_new_disp := coalesce(p_disposition, v_alert.disposition);
  v_new_assignee := case when coalesce(p_clear_assignee, false) then null else coalesce(p_assignee_id, v_alert.assignee_id) end;

  if v_new_status in ('resolved', 'closed') and v_new_disp is null then
    raise exception 'disposition is required to resolve or close an alert' using errcode = '22023';
  end if;

  if v_alert.status in ('resolved', 'closed') and v_new_status in ('open', 'triaged', 'investigating') then
    v_reopened := true;
  end if;

  update soc.alerts
  set
    status = v_new_status,
    disposition = v_new_disp,
    assignee_id = v_new_assignee,
    acknowledged_at = case
      when v_new_status in ('triaged', 'investigating', 'resolved', 'closed') then coalesce(acknowledged_at, v_now)
      else acknowledged_at
    end,
    acknowledged_by = case
      when v_new_status in ('triaged', 'investigating', 'resolved', 'closed') then coalesce(acknowledged_by, v_ctx.user_id)
      else acknowledged_by
    end,
    triaged_at = case
      when v_new_status in ('triaged', 'investigating', 'resolved', 'closed') then coalesce(triaged_at, acknowledged_at, v_now)
      else triaged_at
    end,
    resolved_at = case
      when v_reopened then null
      when v_new_status in ('resolved', 'closed') then coalesce(resolved_at, v_now)
      else resolved_at
    end,
    closed_at = case
      when v_reopened then null
      when v_new_status = 'closed' then v_now
      when v_new_status = 'resolved' then null
      else closed_at
    end,
    closed_by = case
      when v_reopened then null
      when v_new_status = 'closed' then v_ctx.user_id
      else closed_by
    end,
    reopened_at = case when v_reopened then v_now else reopened_at end,
    reopen_count = case when v_reopened then reopen_count + 1 else reopen_count end,
    resolution = coalesce(v_note, resolution),
    updated_at = v_now
  where id = v_alert.id
  returning * into v_alert;

  -- Mirror alert transition into any linked case timeline.
  for v_case_id in select ca.case_id from soc.case_alerts ca where ca.alert_id = v_alert.id and ca.org_id = v_ctx.org_id loop
    insert into soc.case_notes (case_id, org_id, author_id, kind, body, metadata, created_at)
    values (
      v_case_id,
      v_ctx.org_id,
      v_ctx.user_id,
      'status_change',
      format('Alert #%s (%s) -> %s%s%s',
        v_alert.id,
        v_alert.rule_id,
        v_alert.status,
        case when v_alert.disposition is not null then ' [' || v_alert.disposition || ']' else '' end,
        case when v_note is not null then ': ' || v_note else '' end
      ),
      jsonb_build_object('alert_id', v_alert.id, 'status', v_alert.status, 'disposition', v_alert.disposition, 'reopened', v_reopened),
      v_now
    );
    update soc.cases set updated_at = v_now where id = v_case_id;
  end loop;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_alert_updated',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'alert_id', v_alert.id,
      'rule_id', v_alert.rule_id,
      'status', v_alert.status,
      'disposition', v_alert.disposition,
      'assignee_id', v_alert.assignee_id,
      'reopened', v_reopened,
      'reopen_count', v_alert.reopen_count,
      'note', v_note
    )
  ));

  return jsonb_build_object(
    'id', v_alert.id,
    'status', v_alert.status,
    'disposition', v_alert.disposition,
    'assignee_id', v_alert.assignee_id,
    'triaged_at', v_alert.triaged_at,
    'resolved_at', v_alert.resolved_at,
    'closed_at', v_alert.closed_at,
    'reopened_at', v_alert.reopened_at,
    'reopen_count', v_alert.reopen_count,
    'ack_sla_at', v_alert.ack_sla_at,
    'resolve_sla_at', v_alert.resolve_sla_at,
    'updated_at', v_alert.updated_at
  );
end $$;

-- 4.3 List cases in an organization.
create or replace function public.soc_cases(
  p_session_id uuid,
  p_org text default '9try',
  p_status text default null,
  p_severity text default null,
  p_limit integer default 100
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'));

  return jsonb_build_object(
    'org', v_ctx.org_slug,
    'generated_at', v_now,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'code', c.code,
        'title', c.title,
        'summary', c.summary,
        'severity', c.severity,
        'status', c.status,
        'disposition', c.disposition,
        'entity_key', c.entity_key,
        'auto_grouped', c.auto_grouped,
        'reopen_count', c.reopen_count,
        'reopened_at', c.reopened_at,
        'resolved_at', c.resolved_at,
        'closed_at', c.closed_at,
        'created_at', c.created_at,
        'updated_at', c.updated_at,
        'assignee_id', c.assignee_id,
        'assignee_name', p.display_name,
        'assignee_username', p.username,
        'alert_count', coalesce(stats.alert_count, 0),
        'note_count', coalesce(nstats.note_count, 0),
        'sla_breached_count', coalesce(stats.sla_breached_count, 0)
      ) order by
        case when c.status in ('open', 'investigating', 'contained') then 0 else 1 end,
        soc.severity_rank(c.severity) desc,
        c.updated_at desc,
        c.id desc
      )
      from (
        select * from soc.cases
        where org_id = v_ctx.org_id
          and (
            p_status is null or p_status = 'all'
            or (p_status = 'active' and status in ('open', 'investigating', 'contained'))
            or (p_status <> 'active' and status = p_status)
          )
          and (p_severity is null or p_severity = 'all' or severity = p_severity)
        order by
          case when status in ('open', 'investigating', 'contained') then 0 else 1 end,
          soc.severity_rank(severity) desc,
          updated_at desc,
          id desc
        limit v_limit
      ) c
      left join public.profiles p on p.id = c.assignee_id
      left join lateral (
        select
          count(*)::integer as alert_count,
          count(*) filter (
            where (a.ack_sla_at is not null and coalesce(a.triaged_at, a.acknowledged_at, a.resolved_at, a.closed_at, v_now) > a.ack_sla_at)
               or (a.resolve_sla_at is not null and coalesce(a.resolved_at, a.closed_at, v_now) > a.resolve_sla_at)
          )::integer as sla_breached_count
        from soc.case_alerts ca
        join soc.alerts a on a.id = ca.alert_id
        where ca.case_id = c.id
      ) stats on true
      left join lateral (
        select count(*)::integer as note_count
        from soc.case_notes n
        where n.case_id = c.id
      ) nstats on true
    ), '[]'::jsonb),
    'counts', (
      select jsonb_build_object(
        'total', count(*),
        'open', count(*) filter (where status = 'open'),
        'investigating', count(*) filter (where status = 'investigating'),
        'contained', count(*) filter (where status = 'contained'),
        'resolved', count(*) filter (where status = 'resolved'),
        'closed', count(*) filter (where status = 'closed'),
        'active', count(*) filter (where status in ('open', 'investigating', 'contained')),
        'critical_open', count(*) filter (where severity = 'critical' and status in ('open', 'investigating', 'contained'))
      )
      from soc.cases
      where org_id = v_ctx.org_id
    ),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'role', m.role,
        'display_name', p.display_name,
        'username', p.username
      ) order by m.role, p.display_name nulls last, m.user_id)
      from soc.members m
      left join public.profiles p on p.id = m.user_id
      where m.org_id = v_ctx.org_id and m.revoked_at is null
    ), '[]'::jsonb)
  );
end $$;

-- 4.4 Case detail with linked alerts, notes, and chronological timeline.
create or replace function public.soc_case_detail(
  p_session_id uuid,
  p_org text,
  p_case_id bigint
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ctx record;
  v_case soc.cases%rowtype;
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'));

  if p_case_id is null then
    raise exception 'case_id required' using errcode = '22023';
  end if;

  select * into v_case from soc.cases where id = p_case_id and org_id = v_ctx.org_id;
  if v_case.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'org', v_ctx.org_slug,
    'generated_at', v_now,
    'case', (
      select jsonb_build_object(
        'id', v_case.id,
        'code', v_case.code,
        'title', v_case.title,
        'summary', v_case.summary,
        'severity', v_case.severity,
        'status', v_case.status,
        'disposition', v_case.disposition,
        'entity_key', v_case.entity_key,
        'auto_grouped', v_case.auto_grouped,
        'reopen_count', v_case.reopen_count,
        'reopened_at', v_case.reopened_at,
        'resolved_at', v_case.resolved_at,
        'closed_at', v_case.closed_at,
        'created_by', v_case.created_by,
        'created_at', v_case.created_at,
        'updated_at', v_case.updated_at,
        'assignee_id', v_case.assignee_id,
        'assignee_name', p.display_name,
        'assignee_username', p.username
      )
      from (select 1) one
      left join public.profiles p on p.id = v_case.assignee_id
    ),
    'alerts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'rule_id', a.rule_id,
        'rule_title', r.title,
        'title', a.title,
        'severity', a.severity,
        'confidence', a.confidence,
        'status', case when a.status = 'acknowledged' then 'triaged' else a.status end,
        'disposition', a.disposition,
        'fingerprint', a.fingerprint,
        'evidence', a.evidence,
        'created_at', a.created_at,
        'ack_sla_at', a.ack_sla_at,
        'resolve_sla_at', a.resolve_sla_at,
        'ack_sla_breached', (a.ack_sla_at is not null and coalesce(a.triaged_at, a.acknowledged_at, a.resolved_at, a.closed_at, v_now) > a.ack_sla_at),
        'resolve_sla_breached', (a.resolve_sla_at is not null and coalesce(a.resolved_at, a.closed_at, v_now) > a.resolve_sla_at),
        'assignee_id', a.assignee_id,
        'assignee_name', p.display_name,
        'added_at', ca.added_at
      ) order by soc.severity_rank(a.severity) desc, a.created_at desc, a.id desc)
      from soc.case_alerts ca
      join soc.alerts a on a.id = ca.alert_id
      left join soc.rules r on r.id = a.rule_id
      left join public.profiles p on p.id = a.assignee_id
      where ca.case_id = v_case.id
    ), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id,
        'kind', n.kind,
        'body', n.body,
        'metadata', n.metadata,
        'author_id', n.author_id,
        'author_name', p.display_name,
        'author_username', p.username,
        'created_at', n.created_at
      ) order by n.created_at asc, n.id asc)
      from soc.case_notes n
      left join public.profiles p on p.id = n.author_id
      where n.case_id = v_case.id
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(t.entry order by t.ts asc, t.ord asc)
      from (
        select
          v_case.created_at as ts,
          0 as ord,
          jsonb_build_object(
            'id', 'case-created-' || v_case.id::text,
            'at', v_case.created_at,
            'kind', case when v_case.auto_grouped then 'auto_grouped' else 'case_created' end,
            'title', v_case.code || ' · ' || v_case.title,
            'detail', coalesce(v_case.summary, ''),
            'actor', coalesce(cp.display_name, cp.username, 'system')
          ) as entry
        from (select 1) x
        left join public.profiles cp on cp.id = v_case.created_by

        union all

        select
          a.created_at as ts,
          1 as ord,
          jsonb_build_object(
            'id', 'alert-' || a.id::text,
            'at', a.created_at,
            'kind', 'alert_raised',
            'title', a.rule_id || ' · ' || a.title,
            'detail', coalesce(a.fingerprint, ''),
            'severity', a.severity,
            'alert_id', a.id
          ) as entry
        from soc.case_alerts ca
        join soc.alerts a on a.id = ca.alert_id
        where ca.case_id = v_case.id

        union all

        select
          n.created_at as ts,
          2 as ord,
          jsonb_build_object(
            'id', 'note-' || n.id::text,
            'at', n.created_at,
            'kind', n.kind,
            'title', n.body,
            'actor', coalesce(np.display_name, np.username, 'system'),
            'metadata', n.metadata
          ) as entry
        from soc.case_notes n
        left join public.profiles np on np.id = n.author_id
        where n.case_id = v_case.id
      ) t
    ), '[]'::jsonb)
  );
end $$;

-- 4.5 Create a case manually (optionally linking org alerts) + chained audit event.
create or replace function public.soc_create_case(
  p_session_id uuid,
  p_org text,
  p_title text,
  p_severity text default 'medium',
  p_alert_ids bigint[] default null,
  p_assignee_id uuid default null,
  p_summary text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_title text := trim(coalesce(p_title, ''));
  v_summary text := nullif(trim(coalesce(p_summary, '')), '');
  v_sev text := coalesce(nullif(trim(coalesce(p_severity, '')), ''), 'medium');
  v_code text;
  v_case soc.cases%rowtype;
  v_alert_id bigint;
  v_linked integer := 0;
  v_entity text;
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'), array['owner', 'admin', 'analyst']);

  if char_length(v_title) not between 3 and 200 then
    raise exception 'case title must be 3 to 200 characters' using errcode = '22023';
  end if;
  if v_sev not in ('low', 'medium', 'high', 'critical') then
    raise exception 'invalid severity' using errcode = '22023';
  end if;
  if v_summary is not null and char_length(v_summary) > 2000 then
    raise exception 'summary must be 2000 characters or fewer' using errcode = '22023';
  end if;
  if p_assignee_id is not null and not exists (
    select 1 from soc.members m where m.org_id = v_ctx.org_id and m.user_id = p_assignee_id and m.revoked_at is null
  ) then
    raise exception 'assignee must be an active member of this organization' using errcode = '22023';
  end if;

  if p_alert_ids is not null and cardinality(p_alert_ids) > 0 then
    if cardinality(p_alert_ids) > 100 then
      raise exception 'link at most 100 alerts per case creation' using errcode = '22023';
    end if;
    if exists (
      select 1 from unnest(p_alert_ids) aid
      where not exists (select 1 from soc.alerts a where a.id = aid and a.org_id = v_ctx.org_id)
    ) then
      raise exception 'one or more alerts do not belong to this organization' using errcode = 'P0002';
    end if;
    select soc.alert_entity_key(a.evidence, a.id) into v_entity
    from soc.alerts a
    where a.id = p_alert_ids[1] and a.org_id = v_ctx.org_id;
  end if;

  v_code := soc.next_case_code(v_ctx.org_id);

  insert into soc.cases (org_id, code, title, summary, severity, status, assignee_id, entity_key, auto_grouped, created_by, created_at, updated_at)
  values (v_ctx.org_id, v_code, v_title, v_summary, v_sev, 'open', p_assignee_id, v_entity, false, v_ctx.user_id, v_now, v_now)
  returning * into v_case;

  if p_alert_ids is not null then
    foreach v_alert_id in array p_alert_ids loop
      insert into soc.case_alerts (case_id, alert_id, org_id, added_by, added_at)
      values (v_case.id, v_alert_id, v_ctx.org_id, v_ctx.user_id, v_now)
      on conflict do nothing;
      if found then
        v_linked := v_linked + 1;
      end if;
    end loop;
  end if;

  insert into soc.case_notes (case_id, org_id, author_id, kind, body, metadata, created_at)
  values (
    v_case.id,
    v_ctx.org_id,
    v_ctx.user_id,
    'status_change',
    format('Opened %s (%s)%s', v_case.code, v_case.severity, case when v_linked > 0 then format(' with %s linked alert(s)', v_linked) else '' end),
    jsonb_build_object('alert_ids', coalesce(to_jsonb(p_alert_ids), '[]'::jsonb)),
    v_now
  );

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_case_created',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'case_id', v_case.id,
      'code', v_case.code,
      'severity', v_case.severity,
      'linked_alerts', v_linked
    )
  ));

  return jsonb_build_object(
    'id', v_case.id,
    'code', v_case.code,
    'title', v_case.title,
    'severity', v_case.severity,
    'status', v_case.status,
    'assignee_id', v_case.assignee_id,
    'alert_count', v_linked,
    'created_at', v_case.created_at
  );
end $$;

-- 4.6 Update case lifecycle, severity, disposition, assignee, reopen + chained audit event.
create or replace function public.soc_update_case(
  p_session_id uuid,
  p_org text,
  p_case_id bigint,
  p_status text default null,
  p_severity text default null,
  p_disposition text default null,
  p_assignee_id uuid default null,
  p_clear_assignee boolean default false,
  p_title text default null,
  p_summary text default null,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_case soc.cases%rowtype;
  v_old_status text;
  v_old_assignee uuid;
  v_new_status text;
  v_new_sev text;
  v_new_disp text;
  v_new_assignee uuid;
  v_new_title text;
  v_reopened boolean := false;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'), array['owner', 'admin', 'analyst']);

  if p_case_id is null then
    raise exception 'case_id required' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('open', 'investigating', 'contained', 'resolved', 'closed') then
    raise exception 'invalid case status' using errcode = '22023';
  end if;
  if p_severity is not null and p_severity not in ('low', 'medium', 'high', 'critical') then
    raise exception 'invalid severity' using errcode = '22023';
  end if;
  if p_disposition is not null and p_disposition not in ('true_positive', 'false_positive', 'benign', 'duplicate') then
    raise exception 'invalid disposition' using errcode = '22023';
  end if;
  if p_title is not null and char_length(trim(p_title)) not between 3 and 200 then
    raise exception 'case title must be 3 to 200 characters' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 2000 then
    raise exception 'note must be 2000 characters or fewer' using errcode = '22023';
  end if;

  select * into v_case from soc.cases where id = p_case_id and org_id = v_ctx.org_id for update;
  if v_case.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  if p_assignee_id is not null and not coalesce(p_clear_assignee, false) then
    if not exists (
      select 1 from soc.members m where m.org_id = v_ctx.org_id and m.user_id = p_assignee_id and m.revoked_at is null
    ) then
      raise exception 'assignee must be an active member of this organization' using errcode = '22023';
    end if;
  end if;

  v_old_status := v_case.status;
  v_old_assignee := v_case.assignee_id;
  v_new_status := coalesce(p_status, v_case.status);
  v_new_sev := coalesce(p_severity, v_case.severity);
  v_new_disp := coalesce(p_disposition, v_case.disposition);
  v_new_assignee := case when coalesce(p_clear_assignee, false) then null else coalesce(p_assignee_id, v_case.assignee_id) end;
  v_new_title := coalesce(nullif(trim(coalesce(p_title, '')), ''), v_case.title);

  if v_new_status in ('resolved', 'closed') and v_new_disp is null then
    raise exception 'disposition is required to resolve or close a case' using errcode = '22023';
  end if;

  if v_old_status in ('resolved', 'closed') and v_new_status in ('open', 'investigating', 'contained') then
    v_reopened := true;
  end if;

  update soc.cases
  set
    status = v_new_status,
    severity = v_new_sev,
    disposition = v_new_disp,
    assignee_id = v_new_assignee,
    title = v_new_title,
    summary = case when p_summary is not null then nullif(trim(p_summary), '') else summary end,
    resolved_at = case
      when v_reopened then null
      when v_new_status in ('resolved', 'closed') then coalesce(resolved_at, v_now)
      else resolved_at
    end,
    closed_at = case
      when v_reopened then null
      when v_new_status = 'closed' then v_now
      when v_new_status = 'resolved' then null
      else closed_at
    end,
    reopened_at = case when v_reopened then v_now else reopened_at end,
    reopen_count = case when v_reopened then reopen_count + 1 else reopen_count end,
    updated_at = v_now
  where id = v_case.id
  returning * into v_case;

  if v_old_status <> v_case.status or v_note is not null then
    insert into soc.case_notes (case_id, org_id, author_id, kind, body, metadata, created_at)
    values (
      v_case.id,
      v_ctx.org_id,
      v_ctx.user_id,
      'status_change',
      case
        when v_old_status <> v_case.status then format('Status %s -> %s%s%s',
          v_old_status, v_case.status,
          case when v_case.disposition is not null and v_case.status in ('resolved', 'closed') then ' [' || v_case.disposition || ']' else '' end,
          case when v_note is not null then ': ' || v_note else '' end
        )
        else v_note
      end,
      jsonb_build_object('from_status', v_old_status, 'to_status', v_case.status, 'disposition', v_case.disposition, 'reopened', v_reopened),
      v_now
    );
  end if;

  if v_old_assignee is distinct from v_case.assignee_id then
    insert into soc.case_notes (case_id, org_id, author_id, kind, body, metadata, created_at)
    values (
      v_case.id,
      v_ctx.org_id,
      v_ctx.user_id,
      'assignment',
      case when v_case.assignee_id is null then 'Cleared case assignee.' else 'Assigned case to ' || left(v_case.assignee_id::text, 8) || '.' end,
      jsonb_build_object('from_assignee', v_old_assignee, 'to_assignee', v_case.assignee_id),
      v_now
    );
  end if;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_case_updated',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'case_id', v_case.id,
      'code', v_case.code,
      'from_status', v_old_status,
      'status', v_case.status,
      'severity', v_case.severity,
      'disposition', v_case.disposition,
      'assignee_id', v_case.assignee_id,
      'reopened', v_reopened,
      'reopen_count', v_case.reopen_count
    )
  ));

  return jsonb_build_object(
    'id', v_case.id,
    'code', v_case.code,
    'title', v_case.title,
    'severity', v_case.severity,
    'status', v_case.status,
    'disposition', v_case.disposition,
    'assignee_id', v_case.assignee_id,
    'reopened_at', v_case.reopened_at,
    'reopen_count', v_case.reopen_count,
    'resolved_at', v_case.resolved_at,
    'closed_at', v_case.closed_at,
    'updated_at', v_case.updated_at
  );
end $$;

-- 4.7 Add investigation note to a case (chained audit event).
create or replace function public.soc_add_case_note(
  p_session_id uuid,
  p_org text,
  p_case_id bigint,
  p_body text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_case soc.cases%rowtype;
  v_body text := trim(coalesce(p_body, ''));
  v_note soc.case_notes%rowtype;
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'), array['owner', 'admin', 'analyst']);

  if p_case_id is null then
    raise exception 'case_id required' using errcode = '22023';
  end if;
  if char_length(v_body) not between 1 and 2000 then
    raise exception 'note body must be 1 to 2000 characters' using errcode = '22023';
  end if;

  select * into v_case from soc.cases where id = p_case_id and org_id = v_ctx.org_id for update;
  if v_case.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  insert into soc.case_notes (case_id, org_id, author_id, kind, body, created_at)
  values (v_case.id, v_ctx.org_id, v_ctx.user_id, 'note', v_body, v_now)
  returning * into v_note;

  update soc.cases set updated_at = v_now where id = v_case.id;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'soc_case_note_added',
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'case_id', v_case.id,
      'code', v_case.code,
      'note_id', v_note.id,
      'body_sha256', encode(extensions.digest(v_body, 'sha256'), 'hex')
    )
  ));

  return jsonb_build_object(
    'id', v_note.id,
    'case_id', v_note.case_id,
    'kind', v_note.kind,
    'body', v_note.body,
    'author_id', v_note.author_id,
    'created_at', v_note.created_at
  );
end $$;

-- 4.8 Link or unlink an org alert on a case (chained audit event).
create or replace function public.soc_link_case_alert(
  p_session_id uuid,
  p_org text,
  p_case_id bigint,
  p_alert_id bigint,
  p_unlink boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ctx record;
  v_case soc.cases%rowtype;
  v_alert soc.alerts%rowtype;
  v_now timestamptz := now();
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  select * into v_ctx from soc.assert_member(p_session_id, coalesce(p_org, '9try'), array['owner', 'admin', 'analyst']);

  if p_case_id is null or p_alert_id is null then
    raise exception 'case_id and alert_id required' using errcode = '22023';
  end if;

  select * into v_case from soc.cases where id = p_case_id and org_id = v_ctx.org_id for update;
  if v_case.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  select * into v_alert from soc.alerts where id = p_alert_id and org_id = v_ctx.org_id;
  if v_alert.id is null then
    raise exception 'alert not found' using errcode = 'P0002';
  end if;

  if coalesce(p_unlink, false) then
    delete from soc.case_alerts where case_id = v_case.id and alert_id = v_alert.id;
    insert into soc.case_notes (case_id, org_id, author_id, kind, body, metadata, created_at)
    values (
      v_case.id, v_ctx.org_id, v_ctx.user_id, 'alert_unlinked',
      format('Unlinked alert #%s (%s)', v_alert.id, v_alert.rule_id),
      jsonb_build_object('alert_id', v_alert.id, 'rule_id', v_alert.rule_id),
      v_now
    );
  else
    insert into soc.case_alerts (case_id, alert_id, org_id, added_by, added_at)
    values (v_case.id, v_alert.id, v_ctx.org_id, v_ctx.user_id, v_now)
    on conflict do nothing;
    insert into soc.case_notes (case_id, org_id, author_id, kind, body, metadata, created_at)
    values (
      v_case.id, v_ctx.org_id, v_ctx.user_id, 'alert_linked',
      format('Linked alert #%s (%s · %s)', v_alert.id, v_alert.rule_id, v_alert.severity),
      jsonb_build_object('alert_id', v_alert.id, 'rule_id', v_alert.rule_id, 'severity', v_alert.severity),
      v_now
    );
  end if;

  update soc.cases set updated_at = v_now where id = v_case.id;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', case when coalesce(p_unlink, false) then 'soc_case_alert_unlinked' else 'soc_case_alert_linked' end,
    'actor_id', v_ctx.user_id,
    'session_id', p_session_id,
    'decision', 'info',
    'metadata', jsonb_build_object(
      'org', v_ctx.org_slug,
      'case_id', v_case.id,
      'code', v_case.code,
      'alert_id', v_alert.id,
      'unlink', coalesce(p_unlink, false)
    )
  ));

  return jsonb_build_object(
    'case_id', v_case.id,
    'code', v_case.code,
    'alert_id', v_alert.id,
    'linked', not coalesce(p_unlink, false)
  );
end $$;

-- Grants: authenticated only (all gated by private.crypto_gateway_attested() + soc.assert_member()).
revoke all on function public.soc_alert_queue(uuid, text, text, text, text, text, integer) from public, anon;
grant execute on function public.soc_alert_queue(uuid, text, text, text, text, text, integer) to authenticated;
revoke all on function public.soc_update_alert(uuid, text, bigint, text, text, uuid, boolean, text) from public, anon;
grant execute on function public.soc_update_alert(uuid, text, bigint, text, text, uuid, boolean, text) to authenticated;
revoke all on function public.soc_cases(uuid, text, text, text, integer) from public, anon;
grant execute on function public.soc_cases(uuid, text, text, text, integer) to authenticated;
revoke all on function public.soc_case_detail(uuid, text, bigint) from public, anon;
grant execute on function public.soc_case_detail(uuid, text, bigint) to authenticated;
revoke all on function public.soc_create_case(uuid, text, text, text, bigint[], uuid, text) from public, anon;
grant execute on function public.soc_create_case(uuid, text, text, text, bigint[], uuid, text) to authenticated;
revoke all on function public.soc_update_case(uuid, text, bigint, text, text, text, uuid, boolean, text, text, text) from public, anon;
grant execute on function public.soc_update_case(uuid, text, bigint, text, text, text, uuid, boolean, text, text, text) to authenticated;
revoke all on function public.soc_add_case_note(uuid, text, bigint, text) from public, anon;
grant execute on function public.soc_add_case_note(uuid, text, bigint, text) to authenticated;
revoke all on function public.soc_link_case_alert(uuid, text, bigint, bigint, boolean) from public, anon;
grant execute on function public.soc_link_case_alert(uuid, text, bigint, bigint, boolean) to authenticated;

-- =============================================================================
-- 5. Register P5.1 RPCs in private.gw_routes
-- =============================================================================
insert into private.gw_routes(fn, kind) values
  ('soc_alert_queue', 'user'),
  ('soc_update_alert', 'user'),
  ('soc_cases', 'user'),
  ('soc_case_detail', 'user'),
  ('soc_create_case', 'user'),
  ('soc_update_case', 'user'),
  ('soc_add_case_note', 'user'),
  ('soc_link_case_alert', 'user')
on conflict (fn) do update set kind = excluded.kind;
