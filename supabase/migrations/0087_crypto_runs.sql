-- CryptoTrust: experiment runs recorded from the console and the lab, and the Topic 09 requirements.
--
-- A run is one execution of one experiment: its settings, its raw samples and what it concluded.
-- The console records runs through the gateway as the signed-in admin; lab scripts record the same
-- shape with the service role. Both go through one private function, so a run looks the same
-- wherever it was measured.

-- The requirements of the Topic 09 brief (its section 7), next to the gateway's own SR-/CR- rows.
insert into public.crypto_requirements
  (id, title, threat, security_requirement, control, test_method)
values
  ('T9-SR-01', 'TLS 1.3 on every external path', 'T5 Gateway bypass; traffic read or changed in transit.', 'Every external API path uses TLS 1.3 under policy; direct backend access is restricted.', 'Cloudflare edge TLS; the gateway records the negotiated version and cipher of each request.', 'Read tls_version of recorded requests; call the backend around the gateway in the lab.'),
  ('T9-SR-02', 'Strict token validation', 'T2 JWT validation failure: algorithm confusion, wrong issuer, audience or type, unknown key.', 'The verifier allow-lists the algorithm per key and checks signature, iss, aud, exp and token type.', 'tokens.js: the algorithm belongs to the kid; typ at+jwt, issuer and audience per plane.', 'Request Studio token variants: disallowed alg, alg/key mismatch, unknown kid, wrong type, bad signature, expired.'),
  ('T9-SR-03', 'Authorization Code with PKCE', 'T3 Broken authentication; code injection or replay at login.', 'Interactive clients use Authorization Code + PKCE S256.', 'Lab Keycloak client topic09-pkce (S256 required, direct grants off).', 'Lab script: positive login and redirect, state and verifier negatives.'),
  ('T9-SR-04', 'Sender-constrained tokens', 'T1 Token theft and replay.', 'High-value APIs evaluate DPoP or certificate-bound tokens.', 'DPoP (RFC 9449): cnf.jkt, htm, htu, iat, jti, ath and a replay memory.', 'Replay a token as bearer under profile p0 and under p1; reuse a proof; use another key.'),
  ('T9-SR-05', 'Workload identity', 'T6 Service identity abuse and lateral movement.', 'Service-to-service calls use short-lived workload identity over mTLS.', 'Lab: SPIRE-issued X.509-SVID through Envoy SDS; fixtures check the SPIFFE id.', 'Lab script: wrong certificate, wrong trust domain, rotation.'),
  ('T9-SR-06', 'Enforcement point, decision point and backend check', 'T4 Broken authorization: BOLA, BFLA, escalation.', 'The gateway enforces a versioned decision with a reason; the backend still checks the object.', 'policy.js decision with policy id, version and reason; row-level security and the sandbox backend check.', 'Sandbox: another person''s object under rbac, abac and rebac; compare the gateway and backend answers.'),
  ('T9-SR-07', 'Standard request integrity', 'A request is changed between the client and the backend.', 'Multi-hop integrity uses HTTP Message Signatures and Content-Digest, not a custom format.', 'RFC 9421 signature over method, target and content-digest (RFC 9530) on writes of the user flow.', 'Change the body or a covered field after signing; verification fails.'),
  ('T9-SR-08', 'Key lifecycle', 'T7 Key compromise, rotation failure.', 'Signing keys have an id and version, rotate with an overlap, can be retired, and leave an audit trail.', 'Key store with kid, algorithm and status; rotation keeps the previous key for the token lifetime.', 'Rotate; a token of the previous key verifies during the overlap and the new token carries the new kid.'),
  ('T9-SR-09', 'Authenticated, tamper-evident telemetry', 'T9 Telemetry tampering: dropped, changed or forged events.', 'Telemetry travels over authenticated TLS and critical events are chained or signed.', 'Hash chain over security events with a verifier; lab: mTLS intake and signed batches.', 'Change, drop and reorder events; the chain verifier and the gap hunt detect it.'),
  ('T9-SR-10', 'No secrets in the SIEM', 'Tokens or credentials leak through logs.', 'No raw token, code, cookie or key is stored; identifiers are hashed.', 'The event schema holds hashes, key ids and decisions only.', 'Scan recorded events for token-shaped values.'),
  ('T9-SR-11', 'Fail closed', 'T8 Policy compromise; T10 resource abuse; silent fail-open.', 'Authentication- and authorization-critical failures refuse the request.', 'guard_unavailable and database errors refuse; the abuse guard runs before any signature check.', 'Flood with invalid signatures and replayed proofs; stop a dependency in the lab.'),
  ('T9-SR-12', 'Authorized, audited response actions', 'An attacker or mistake changes blocks, sessions or keys.', 'A response action needs an authorized operator and leaves immutable evidence.', 'Block, unblock, revoke and rotate are written to the hash chain before they take effect.', 'Perform each action and find its event in the chain.')
on conflict (id) do nothing;

create index if not exists crypto_test_runs_started_idx on public.crypto_test_runs(started_at desc);

-- Stores one run. `p_run`:
--   experiment   'E1' … 'E12', 'security-suite', 'load', or another short name
--   title, environment, commit_sha, started_at, finished_at, notes
--   metadata     settings and summary (profile, seed, config_hash, environment facts, summary)
--   samples      raw measurements, kept as given
--   checks       [{ test_id, requirement_id, status, expected, observed, evidence }]
--   benchmarks   [{ algorithm, operation, params, iterations, p50_ms, p95_ms, p99_ms, mean_ms, ops_per_sec, cycles, instructions }]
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
         (select r.id from public.crypto_requirements r where r.id = c->>'requirement_id'),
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

create or replace function public.crypto_record_run(p_session_id uuid, p_run jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('operate', p_session_id);
begin
  return jsonb_build_object('run_id', private.store_crypto_run(p_run, me, p_session_id));
end $$;

revoke all on function public.crypto_record_run(uuid, jsonb) from public, anon;
grant execute on function public.crypto_record_run(uuid, jsonb) to authenticated;

-- The same record for a lab script, which has no admin session.
create or replace function public.crypto_import_run(p_run jsonb)
returns uuid
language sql security definer set search_path = '' as $$
  select private.store_crypto_run(p_run, null, null)
$$;

revoke all on function public.crypto_import_run(jsonb) from public, anon, authenticated;
grant execute on function public.crypto_import_run(jsonb) to service_role;

-- The list of runs, newest first, without their raw samples.
create or replace function public.crypto_runs(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
begin
  return jsonb_build_object(
    'generated_at', now(),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id,
        'experiment', coalesce(r.metadata->>'experiment', r.suite),
        'title', coalesce(r.metadata->>'title', r.suite),
        'environment', r.environment,
        'commit_sha', r.commit_sha,
        'started_at', r.started_at,
        'finished_at', r.finished_at,
        'passed', r.passed, 'failed', r.failed, 'total', r.total,
        'notes', r.notes,
        'sample_count', coalesce((r.metadata->>'sample_count')::integer, 0),
        'settings', coalesce(r.metadata->'settings', '{}'::jsonb)
      ) order by r.started_at desc), '[]'::jsonb)
      from (select * from public.crypto_test_runs order by started_at desc limit 200) r
    )
  );
end $$;

revoke all on function public.crypto_runs(uuid) from public, anon;
grant execute on function public.crypto_runs(uuid) to authenticated;

-- One run with everything it recorded: the raw data of the report.
create or replace function public.crypto_run(p_session_id uuid, p_run_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.assert_crypto_admin('read', p_session_id);
  v_run public.crypto_test_runs;
begin
  select * into v_run from public.crypto_test_runs where id = p_run_id;
  if not found then
    raise exception 'run not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'id', v_run.id,
    'experiment', coalesce(v_run.metadata->>'experiment', v_run.suite),
    'title', coalesce(v_run.metadata->>'title', v_run.suite),
    'environment', v_run.environment,
    'commit_sha', v_run.commit_sha,
    'started_at', v_run.started_at,
    'finished_at', v_run.finished_at,
    'passed', v_run.passed, 'failed', v_run.failed, 'total', v_run.total,
    'notes', v_run.notes,
    'settings', coalesce(v_run.metadata->'settings', '{}'::jsonb),
    'samples', coalesce(v_run.metadata->'samples', '[]'::jsonb),
    'checks', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'test_id', t.test_id, 'requirement_id', t.requirement_id, 'status', t.status, 'evidence', t.evidence
      ) order by t.id), '[]'::jsonb)
      from public.crypto_test_results t where t.run_id = v_run.id
    ),
    'benchmarks', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'algorithm', b.algorithm, 'operation', b.operation, 'params', b.params, 'iterations', b.iterations,
        'p50_ms', b.p50_ms, 'p95_ms', b.p95_ms, 'p99_ms', b.p99_ms, 'mean_ms', b.mean_ms,
        'ops_per_sec', b.ops_per_sec, 'cycles', b.cycles, 'instructions', b.instructions
      ) order by b.id), '[]'::jsonb)
      from public.crypto_benchmarks b where b.run_id = v_run.id
    )
  );
end $$;

revoke all on function public.crypto_run(uuid, uuid) from public, anon;
grant execute on function public.crypto_run(uuid, uuid) to authenticated;
