-- CryptoTrust gateway → database attestation v3, contract phase.
--
-- Release ONLY after the v3 Worker has run cleanly for a day (private.gw_stats shows ok:user calls and
-- the Worker log shows no gateway_attestation refusals) and after the owner installed the keys
-- (public.crypto_install_gw_key). This migration switches to v3 with crypto_set_attestation_mode, which
-- refuses when no user key is installed: the push then fails instead of locking the console out.
--
-- After it:
--   * only calls signed through public.gw pass the attestation checks; a direct call with a live admin
--     session is refused (42501 "gateway attestation missing");
--   * the two role-discovery functions also require attestation, so nobody can ask the database
--     directly who the admins are;
--   * the gateway-only functions are no longer executable by anon or PUBLIC (scripts/gateway-only-rpcs.mjs:
--     the Worker's functions minus the one the browser still calls directly, get_tournament_game_state);
--   * a JWT without session_id is refused instead of skipped (only a database session with
--     crypto.test_mode = 'on', i.e. the test runner, keeps the old leniency).
--
-- Break-glass (service role, chained, see docs/topic09-runbook.md): select public.crypto_set_attestation_mode('dual');

create or replace function public.my_admin_roles()
returns table(role text, scope text, granted_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  return query
  select r.role, r.scope, r.granted_at
  from public.admin_roles r
  where r.user_id = (select auth.uid()) and r.revoked_at is null
  order by r.role, r.scope;
end $$;

revoke all on function public.my_admin_roles() from public, anon;
grant execute on function public.my_admin_roles() to authenticated;

create or replace function public.my_gateway_roles()
returns table(role text, scope text, granted_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    return;
  end if;
  if not private.crypto_gateway_attested() then
    raise exception 'not authorized: gateway attestation missing' using errcode = '42501';
  end if;
  perform private.assert_live_auth_session(me);
  return query
  select r.role, r.scope, r.granted_at
  from public.admin_roles r
  where r.user_id = me and r.revoked_at is null
  union all
  select 'app_admin'::text, 'app_admin'::text, g.granted_at
  from public.feature_grants g
  where g.user_id = me and g.feature = 'app_admin' and g.revoked_at is null
  order by 1, 2;
end $$;

revoke all on function public.my_gateway_roles() from public, anon;
grant execute on function public.my_gateway_roles() to authenticated;

-- A real Supabase access token always carries session_id; a token without one is refused.
create or replace function private.assert_live_auth_session(p_user uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_claims_raw text := coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  );
  v_sid_text text;
begin
  if v_claims_raw is not null then
    begin
      v_sid_text := v_claims_raw::jsonb ->> 'session_id';
    exception when others then
      v_sid_text := null;
    end;
  end if;
  if v_sid_text is null or v_sid_text = '' then
    v_sid_text := nullif(current_setting('request.jwt.claim.session_id', true), '');
  end if;
  if v_sid_text is null or v_sid_text = '' then
    -- Only the test runner sets this for its own database session; PostgREST cannot.
    if coalesce(current_setting('crypto.test_mode', true), '') = 'on' then
      return;
    end if;
    raise exception 'session expired' using errcode = '42501';
  end if;
  if v_sid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'session expired' using errcode = '42501';
  end if;
  if not exists (
    select 1 from auth.sessions s
    where s.id = v_sid_text::uuid
      and s.user_id = p_user
  ) then
    raise exception 'session expired' using errcode = '42501';
  end if;
end $$;

revoke all on function private.assert_live_auth_session(uuid) from public, anon, authenticated;

-- Gateway-only functions: no anon, no PUBLIC. (authenticated keeps EXECUTE; every one of them checks
-- the attestation inside, which a test in gateway_attestation_v3.test.sql keeps true.)
do $$
declare
  v_sig regprocedure;
begin
  for v_sig in
    select p.oid::regprocedure
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any (array[
      'admin_account_action', 'admin_add_tournament_category', 'admin_adjust_tournament_coins',
      'admin_analytics', 'admin_archive_group', 'admin_broadcast', 'admin_bulk_action',
      'admin_cancel_approval', 'admin_cancel_challenge', 'admin_cohorts', 'admin_dashboard',
      'admin_delete_tournament_category', 'admin_health', 'admin_list_actions', 'admin_list_broadcasts',
      'admin_list_challenges', 'admin_list_client_errors', 'admin_list_feedback', 'admin_list_groups',
      'admin_list_members', 'admin_list_mutes', 'admin_list_pins', 'admin_list_reports',
      'admin_list_tournament_wallets', 'admin_mark_feedback', 'admin_member', 'admin_my_approvals',
      'admin_pin_content', 'admin_post_public_message', 'admin_prepare_account_deletion', 'admin_push_stats',
      'admin_recent_feed_posts', 'admin_recent_public', 'admin_remove_content',
      'admin_rename_tournament_entrant', 'admin_reply_feedback', 'admin_request_approval',
      'admin_resolve_error', 'admin_resolve_report', 'admin_set_tournament_live_score',
      'admin_set_tournament_match', 'admin_start_challenge', 'admin_start_tournament_match', 'admin_system',
      'admin_tournament_ledger', 'admin_unpin_content', 'admin_unstart_tournament_match',
      'admin_update_runtime_config', 'admin_update_tournament_category', 'cancel_tournament_bet_market',
      'crypto_access', 'crypto_account', 'crypto_account_action', 'crypto_accounts', 'crypto_ack_detection',
      'crypto_admin_trail', 'crypto_audit', 'crypto_audit_batch', 'crypto_audit_pending',
      'crypto_benchmarks', 'crypto_cancel_approval', 'crypto_close_detections', 'crypto_decide_approval',
      'crypto_detections', 'crypto_evidence', 'crypto_lab', 'crypto_list_approvals', 'crypto_list_sessions',
      'crypto_log_event', 'crypto_mark_batch', 'crypto_overview', 'crypto_record_batch',
      'crypto_record_detections', 'crypto_record_evidence', 'crypto_record_run', 'crypto_register_keys',
      'crypto_register_session', 'crypto_request_key_retire_approval', 'crypto_review_admin_events',
      'crypto_revoke_other_sessions', 'crypto_revoke_session', 'crypto_run', 'crypto_runs',
      'crypto_set_detection_rule', 'crypto_sweep_input', 'crypto_take_key_retire_approval',
      'crypto_telemetry', 'crypto_touch_session', 'crypto_traceability', 'crypto_verify_chain',
      'decide_tournament_coin_request', 'lock_tournament_bet_market', 'mute_public_chat_user',
      'my_admin_roles', 'my_gateway_roles', 'open_tournament_bet_market', 'save_tournament_result'
    ])
  loop
    execute format('revoke execute on function %s from public, anon', v_sig);
  end loop;
end $$;

select public.crypto_set_attestation_mode('v3');
