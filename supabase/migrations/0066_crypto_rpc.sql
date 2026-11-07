-- CryptoTrust Gateway: read and write RPCs for the admin dashboard.
-- Every function starts with private.assert_crypto_admin, so a normal account cannot
-- read the dashboard even if it calls PostgREST directly. Tables stay revoked.

create or replace function public.crypto_overview(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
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
    'requirements', jsonb_build_object(
      'total', (select count(*) from public.crypto_requirements),
      'pass', (select count(*) from public.crypto_requirements where status = 'pass'),
      'fail', (select count(*) from public.crypto_requirements where status = 'fail')
    ),
    'sessions', jsonb_build_object(
      'active', (select count(*) from public.crypto_admin_sessions where revoked_at is null and expires_at > now()),
      'total', (select count(*) from public.crypto_admin_sessions)
    ),
    'benchmarks', jsonb_build_object(
      'count', (select count(*) from public.crypto_benchmarks),
      'last_at', (select max(created_at) from public.crypto_benchmarks)
    ),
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

create or replace function public.crypto_telemetry(
  p_session_id uuid,
  p_from timestamptz default now() - interval '7 days',
  p_to timestamptz default now()
)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_from timestamptz := coalesce(p_from, now() - interval '7 days');
  v_to timestamptz := coalesce(p_to, now());
begin
  if v_to <= v_from then
    raise exception 'invalid time window' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'from', v_from,
    'to', v_to,
    'summary', (
      select jsonb_build_object(
        'total', count(*),
        'allow', count(*) filter (where decision = 'allow'),
        'deny', count(*) filter (where decision = 'deny'),
        'info', count(*) filter (where decision = 'info'),
        'p50_ms', percentile_cont(0.5) within group (order by latency_ms),
        'p95_ms', percentile_cont(0.95) within group (order by latency_ms),
        'p99_ms', percentile_cont(0.99) within group (order by latency_ms),
        'error_rate', case when count(*) = 0 then 0 else round((count(*) filter (where status >= 400))::numeric / count(*), 4) end
      )
      from public.crypto_security_events
      where event_time >= v_from and event_time <= v_to
    ),
    'by_day', (
      select coalesce(jsonb_agg(jsonb_build_object('day', day, 'total', total, 'allow', allowed, 'deny', denied) order by day), '[]'::jsonb)
      from (
        select date_trunc('day', event_time)::date as day,
               count(*) as total,
               count(*) filter (where decision = 'allow') as allowed,
               count(*) filter (where decision = 'deny') as denied
        from public.crypto_security_events
        where event_time >= v_from and event_time <= v_to
        group by 1
      ) d
    ),
    'by_route', (
      select coalesce(jsonb_agg(jsonb_build_object('route', route, 'total', total, 'deny', denied) order by total desc), '[]'::jsonb)
      from (
        select coalesce(route, '(none)') as route, count(*) as total,
               count(*) filter (where decision = 'deny') as denied
        from public.crypto_security_events
        where event_time >= v_from and event_time <= v_to
        group by 1
        order by count(*) desc
        limit 10
      ) r
    ),
    'by_status', (
      select coalesce(jsonb_agg(jsonb_build_object('status', status, 'total', total) order by total desc), '[]'::jsonb)
      from (
        select status, count(*) as total
        from public.crypto_security_events
        where event_time >= v_from and event_time <= v_to and status is not null
        group by status
        order by count(*) desc
        limit 12
      ) s
    ),
    'by_tls', (
      select coalesce(jsonb_agg(jsonb_build_object('tls_version', tls_version, 'tls_cipher', tls_cipher, 'total', total) order by total desc), '[]'::jsonb)
      from (
        select tls_version, tls_cipher, count(*) as total
        from public.crypto_security_events
        where event_time >= v_from and event_time <= v_to and tls_version is not null
        group by tls_version, tls_cipher
        order by count(*) desc
      ) t
    ),
    'recent', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id,
        'event_time', e.event_time,
        'source', e.source,
        'event_type', e.event_type,
        'route', e.route,
        'method', e.method,
        'status', e.status,
        'decision', e.decision,
        'reason', e.reason,
        'latency_ms', e.latency_ms,
        'country', e.country,
        'dpop_status', e.dpop_status,
        'tls_version', e.tls_version,
        'tls_cipher', e.tls_cipher,
        'request_id', e.request_id
      ) order by e.event_time desc), '[]'::jsonb)
      from (
        select * from public.crypto_security_events
        where event_time >= v_from and event_time <= v_to
        order by event_time desc
        limit 50
      ) e
    )
  );
end $$;

create or replace function public.crypto_access(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'roles', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'role', r.role, 'scope', r.scope, 'granted_at', r.granted_at,
        'granted_by', r.granted_by, 'revoked_at', r.revoked_at
      ) order by r.granted_at desc), '[]'::jsonb)
      from public.admin_roles r where r.user_id = me
    ),
    'sessions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'jkt', s.jkt, 'created_at', s.created_at,
        'last_seen_at', s.last_seen_at, 'expires_at', s.expires_at,
        'revoked_at', s.revoked_at, 'ip_hash', s.ip_hash, 'ua_hash', s.ua_hash
      ) order by s.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_admin_sessions where user_id = me order by created_at desc limit 50) s
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'event_time', e.event_time, 'event_type', e.event_type,
        'route', e.route, 'decision', e.decision, 'reason', e.reason,
        'dpop_status', e.dpop_status, 'token_alg', e.token_alg, 'token_kid', e.token_kid
      ) order by e.event_time desc), '[]'::jsonb)
      from (
        select * from public.crypto_security_events
        where event_type in ('token_issued', 'session_registered', 'session_revoked', 'dpop_failed', 'admin_role_changed', 'non_admin_denied', 'rate_limited')
        order by event_time desc limit 100
      ) e
    ),
    'policy', jsonb_build_object(
      'token_ttl_seconds', 300,
      'session_ttl_seconds', 300,
      'dpop_required', true,
      'scopes', jsonb_build_array('read', 'operate', 'audit'),
      'admin_role', 'crypto_admin'
    )
  );
end $$;

create or replace function public.crypto_detections(
  p_session_id uuid,
  p_status text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'event_id', d.event_id, 'rule_id', d.rule_id,
        'rule_title', r.title, 'title', d.title, 'severity', d.severity,
        'confidence', d.confidence, 'status', d.status, 'evidence', d.evidence,
        'created_at', d.created_at, 'acknowledged_at', d.acknowledged_at,
        'acknowledged_by', d.acknowledged_by,
        'event_type', e.event_type, 'event_time', e.event_time
      ) order by d.created_at desc), '[]'::jsonb)
      from (
        select * from public.crypto_detections
        where p_status is null or status = p_status
        order by created_at desc limit v_limit
      ) d
      left join public.crypto_detection_rules r on r.id = d.rule_id
      left join public.crypto_security_events e on e.id = d.event_id
    ),
    'counts', (
      select jsonb_build_object(
        'total', count(*),
        'open', count(*) filter (where status = 'open'),
        'acknowledged', count(*) filter (where status = 'acknowledged'),
        'closed', count(*) filter (where status = 'closed'),
        'critical', count(*) filter (where severity = 'critical')
      ) from public.crypto_detections
    )
  );
end $$;

create or replace function public.crypto_ack_detection(p_session_id uuid, p_detection_id bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
  v_detection public.crypto_detections;
begin
  update public.crypto_detections
  set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = me
  where id = p_detection_id and status = 'open'
  returning * into v_detection;

  if v_detection.id is null then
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

  return jsonb_build_object('id', v_detection.id, 'status', v_detection.status);
end $$;

create or replace function public.crypto_lab(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'runs', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'suite', r.suite, 'commit_sha', r.commit_sha,
        'environment', r.environment, 'started_at', r.started_at,
        'finished_at', r.finished_at, 'passed', r.passed,
        'failed', r.failed, 'total', r.total, 'notes', r.notes
      ) order by r.started_at desc), '[]'::jsonb)
      from (select * from public.crypto_test_runs where suite in ('lab', 'benchmark', 'e2e') order by started_at desc limit 20) r
    ),
    'scenarios', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'run_id', s.run_id, 'scenario', s.scenario,
        'expected', s.expected, 'observed', s.observed,
        'passed', s.passed, 'evidence', s.evidence, 'created_at', s.created_at
      ) order by s.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_scenarios order by created_at desc limit 200) s
    ),
    'results', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'run_id', r.run_id, 'requirement_id', r.requirement_id,
        'test_id', r.test_id, 'status', r.status, 'evidence', r.evidence,
        'created_at', r.created_at
      ) order by r.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_test_results order by created_at desc limit 200) r
    ),
    'summary', jsonb_build_object(
      'runs', (select count(*) from public.crypto_test_runs),
      'scenarios', (select count(*) from public.crypto_scenarios),
      'passed', (select count(*) from public.crypto_scenarios where passed),
      'failed', (select count(*) from public.crypto_scenarios where not passed)
    )
  );
end $$;

create or replace function public.crypto_benchmarks(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'run_id', b.run_id, 'experiment', b.experiment,
        'algorithm', b.algorithm, 'operation', b.operation, 'params', b.params,
        'iterations', b.iterations, 'p50_ms', b.p50_ms, 'p95_ms', b.p95_ms,
        'p99_ms', b.p99_ms, 'mean_ms', b.mean_ms, 'ops_per_sec', b.ops_per_sec,
        'cycles', b.cycles, 'instructions', b.instructions,
        'environment', b.environment, 'commit_sha', b.commit_sha, 'created_at', b.created_at
      ) order by b.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_benchmarks order by created_at desc limit 200) b
    ),
    'summary', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'experiment', experiment, 'algorithm', algorithm, 'operation', operation,
        'samples', samples, 'p50_ms', p50_ms, 'p95_ms', p95_ms, 'p99_ms', p99_ms,
        'ops_per_sec', ops_per_sec
      ) order by experiment, algorithm), '[]'::jsonb)
      from (
        select experiment, algorithm, operation, count(*) as samples,
               percentile_cont(0.5) within group (order by p50_ms) as p50_ms,
               percentile_cont(0.95) within group (order by p95_ms) as p95_ms,
               percentile_cont(0.99) within group (order by p99_ms) as p99_ms,
               avg(ops_per_sec) as ops_per_sec
        from public.crypto_benchmarks
        group by experiment, algorithm, operation
      ) s
    ),
    'runs', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'suite', r.suite, 'environment', r.environment,
        'commit_sha', r.commit_sha, 'started_at', r.started_at,
        'finished_at', r.finished_at, 'passed', r.passed, 'failed', r.failed, 'total', r.total
      ) order by r.started_at desc), '[]'::jsonb)
      from (select * from public.crypto_test_runs where suite in ('benchmark', 'lab') order by started_at desc limit 20) r
    )
  );
end $$;

create or replace function public.crypto_traceability(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'threat', r.threat,
        'security_requirement', r.security_requirement, 'control', r.control,
        'test_method', r.test_method, 'status', r.status,
        'last_result', r.last_result, 'evidence', r.evidence,
        'updated_at', r.updated_at,
        'latest_test', (
          select jsonb_build_object(
            'test_id', t.test_id, 'status', t.status,
            'evidence', t.evidence, 'created_at', t.created_at
          )
          from public.crypto_test_results t
          where t.requirement_id = r.id
          order by t.created_at desc limit 1
        )
      ) order by r.id), '[]'::jsonb)
      from public.crypto_requirements r
    ),
    'coverage', jsonb_build_object(
      'total', (select count(*) from public.crypto_requirements),
      'pass', (select count(*) from public.crypto_requirements where status = 'pass'),
      'fail', (select count(*) from public.crypto_requirements where status = 'fail'),
      'pending', (select count(*) from public.crypto_requirements where status = 'pending'),
      'blocked', (select count(*) from public.crypto_requirements where status = 'blocked'),
      'with_test', (select count(distinct requirement_id) from public.crypto_test_results where requirement_id is not null)
    )
  );
end $$;

create or replace function public.crypto_audit(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'chain', (
      select jsonb_build_object(
        'head_event_id', c.last_event_id, 'head_hash', c.last_hash, 'updated_at', c.updated_at
      ) from private.crypto_event_chain c where c.singleton
    ),
    'counts', jsonb_build_object(
      'events', (select count(*) from public.crypto_security_events),
      'batches', (select count(*) from public.crypto_audit_batches),
      'keys', (select count(*) from public.crypto_keys)
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'event_time', e.event_time, 'source', e.source,
        'event_type', e.event_type, 'actor_id', e.actor_id, 'session_id', e.session_id,
        'route', e.route, 'method', e.method, 'status', e.status,
        'decision', e.decision, 'reason', e.reason, 'request_id', e.request_id,
        'dpop_status', e.dpop_status, 'tls_version', e.tls_version,
        'tls_cipher', e.tls_cipher, 'latency_ms', e.latency_ms,
        'prev_hash', e.prev_hash, 'event_hash', e.event_hash, 'metadata', e.metadata
      ) order by e.id desc), '[]'::jsonb)
      from (select * from public.crypto_security_events order by id desc limit 100) e
    ),
    'batches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'from_event_id', b.from_event_id, 'to_event_id', b.to_event_id,
        'root_hash', b.root_hash, 'signature', b.signature, 'kid', b.kid,
        'created_at', b.created_at, 'verified_at', b.verified_at, 'metadata', b.metadata
      ) order by b.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_audit_batches order by created_at desc limit 20) b
    ),
    'keys', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'kid', k.kid, 'algorithm', k.algorithm, 'purpose', k.purpose,
        'public_jwk', k.public_jwk, 'status', k.status,
        'created_at', k.created_at, 'activated_at', k.activated_at,
        'retired_at', k.retired_at, 'metadata', k.metadata
      ) order by k.created_at desc), '[]'::jsonb)
      from public.crypto_keys k
    )
  );
end $$;

create or replace function public.crypto_evidence(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'title', e.title, 'path', e.path,
        'checksum', e.checksum, 'metadata', e.metadata, 'created_at', e.created_at
      ) order by e.created_at desc), '[]'::jsonb)
      from (select * from public.crypto_evidence order by created_at desc limit 200) e
    ),
    'counts', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'total', total) order by kind), '[]'::jsonb)
      from (
        select kind, count(*) as total from public.crypto_evidence group by kind
      ) k
    )
  );
end $$;

create or replace function public.crypto_verify_chain(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  e public.crypto_security_events;
  v_prev text := '';
  v_expected text;
  v_bad bigint;
  v_checked integer := 0;
  v_payload jsonb;
begin
  for e in select * from public.crypto_security_events order by id loop
    v_payload := jsonb_build_object(
      'event_time', e.event_time, 'source', e.source, 'event_type', e.event_type,
      'request_id', e.request_id, 'actor_id', e.actor_id, 'actor_hash', e.actor_hash,
      'session_id', e.session_id, 'route', e.route, 'method', e.method,
      'status', e.status, 'decision', e.decision, 'reason', e.reason,
      'policy_version', e.policy_version, 'token_alg', e.token_alg,
      'token_kid', e.token_kid, 'dpop_status', e.dpop_status,
      'tls_version', e.tls_version, 'tls_cipher', e.tls_cipher,
      'country', e.country, 'asn', e.asn, 'latency_ms', e.latency_ms,
      'body_hash', e.body_hash, 'metadata', e.metadata
    );
    v_expected := encode(extensions.digest(v_prev || private.crypto_event_payload(v_payload), 'sha256'), 'hex');
    v_checked := v_checked + 1;
    if e.prev_hash <> v_prev or e.event_hash <> v_expected then
      v_bad := e.id;
      exit;
    end if;
    v_prev := e.event_hash;
  end loop;

  return jsonb_build_object(
    'ok', v_bad is null,
    'checked', v_checked,
    'first_bad_event_id', v_bad,
    'computed_head', v_prev,
    'stored_head', (select c.last_hash from private.crypto_event_chain c where c.singleton),
    'head_event_id', (select c.last_event_id from private.crypto_event_chain c where c.singleton),
    'verified_at', now()
  );
end $$;

revoke all on function public.crypto_overview(uuid) from public, anon;
revoke all on function public.crypto_telemetry(uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.crypto_access(uuid) from public, anon;
revoke all on function public.crypto_detections(uuid, text, integer) from public, anon;
revoke all on function public.crypto_ack_detection(uuid, bigint) from public, anon;
revoke all on function public.crypto_lab(uuid) from public, anon;
revoke all on function public.crypto_benchmarks(uuid) from public, anon;
revoke all on function public.crypto_traceability(uuid) from public, anon;
revoke all on function public.crypto_audit(uuid) from public, anon;
revoke all on function public.crypto_evidence(uuid) from public, anon;
revoke all on function public.crypto_verify_chain(uuid) from public, anon;

grant execute on function public.crypto_overview(uuid) to authenticated;
grant execute on function public.crypto_telemetry(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.crypto_access(uuid) to authenticated;
grant execute on function public.crypto_detections(uuid, text, integer) to authenticated;
grant execute on function public.crypto_ack_detection(uuid, bigint) to authenticated;
grant execute on function public.crypto_lab(uuid) to authenticated;
grant execute on function public.crypto_benchmarks(uuid) to authenticated;
grant execute on function public.crypto_traceability(uuid) to authenticated;
grant execute on function public.crypto_audit(uuid) to authenticated;
grant execute on function public.crypto_evidence(uuid) to authenticated;
grant execute on function public.crypto_verify_chain(uuid) to authenticated;
