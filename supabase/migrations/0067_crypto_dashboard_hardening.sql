-- CryptoTrust dashboard and session hardening.
--
-- The detections view now also returns the rule catalogue, so the admin can see
-- which H1-H10 rules exist even before a detection fires. The two session
-- helpers now take the caller's session id: a revoked session can no longer
-- list or revoke other sessions through a direct PostgREST call.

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
    ),
    'rules', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'description', r.description,
        'severity', r.severity, 'enabled', r.enabled, 'config', r.config,
        'created_at', r.created_at
      ) order by r.id), '[]'::jsonb)
      from public.crypto_detection_rules r
    )
  );
end $$;

drop function if exists public.crypto_list_sessions();

create function public.crypto_list_sessions(p_session_id uuid)
returns table(
  id uuid,
  jkt text,
  created_at timestamptz,
  last_seen_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  ip_hash text,
  ua_hash text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return query
  select s.id, s.jkt, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at, s.ip_hash, s.ua_hash
  from public.crypto_admin_sessions s
  where s.user_id = me
  order by s.created_at desc
  limit 200;
end $$;

revoke all on function public.crypto_list_sessions(uuid) from public, anon;
grant execute on function public.crypto_list_sessions(uuid) to authenticated;

drop function if exists public.crypto_revoke_session(uuid);

create function public.crypto_revoke_session(p_session_id uuid, p_actor_session_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_actor_session_id);
begin
  if p_session_id is null then
    raise exception 'session id is required' using errcode = '22023';
  end if;

  update public.crypto_admin_sessions
  set revoked_at = now()
  where id = p_session_id and user_id = me and revoked_at is null;

  perform private.append_crypto_event(jsonb_build_object(
    'source', 'dashboard',
    'event_type', 'session_revoked',
    'actor_id', me,
    'session_id', p_session_id,
    'decision', 'info'
  ));
end $$;

revoke all on function public.crypto_revoke_session(uuid, uuid) from public, anon;
grant execute on function public.crypto_revoke_session(uuid, uuid) to authenticated;
