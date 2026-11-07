-- CryptoTrust Gateway: evaluation, detection, benchmark, and evidence tables.
-- These tables are never exposed directly. The dashboard reads them through the
-- public crypto_* RPCs, and local scripts write them with the service role.

create table public.crypto_requirements (
  id text primary key,
  title text not null,
  threat text not null,
  security_requirement text not null,
  control text not null,
  test_method text not null,
  status text not null default 'pending' check (status in ('pending', 'pass', 'fail', 'blocked')),
  last_result text,
  evidence jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.crypto_detection_rules (
  id text primary key,
  title text not null,
  description text not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.crypto_detections (
  id bigserial primary key,
  event_id bigint references public.crypto_security_events(id) on delete set null,
  rule_id text not null references public.crypto_detection_rules(id),
  title text not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  confidence numeric(4, 3) not null default 0.5 check (confidence >= 0 and confidence <= 1),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'closed')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles(id) on delete set null,
  unique (event_id, rule_id)
);

create table public.crypto_test_runs (
  id uuid primary key default gen_random_uuid(),
  suite text not null,
  commit_sha text,
  environment text not null default 'local',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  passed integer not null default 0,
  failed integer not null default 0,
  total integer not null default 0,
  notes text,
  metadata jsonb not null default '{}'::jsonb
);

create table public.crypto_test_results (
  id bigserial primary key,
  run_id uuid not null references public.crypto_test_runs(id) on delete cascade,
  requirement_id text references public.crypto_requirements(id) on delete set null,
  test_id text not null,
  status text not null check (status in ('pass', 'fail', 'skip')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, test_id)
);

create table public.crypto_scenarios (
  id bigserial primary key,
  run_id uuid not null references public.crypto_test_runs(id) on delete cascade,
  scenario text not null,
  expected text not null,
  observed text not null,
  passed boolean not null,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.crypto_benchmarks (
  id bigserial primary key,
  run_id uuid references public.crypto_test_runs(id) on delete set null,
  experiment text not null,
  algorithm text not null,
  operation text not null,
  params jsonb not null default '{}'::jsonb,
  iterations integer,
  p50_ms numeric(12, 4),
  p95_ms numeric(12, 4),
  p99_ms numeric(12, 4),
  mean_ms numeric(12, 4),
  ops_per_sec numeric(14, 3),
  cycles numeric(18, 3),
  instructions numeric(18, 3),
  environment jsonb not null default '{}'::jsonb,
  commit_sha text,
  created_at timestamptz not null default now()
);

create table public.crypto_keys (
  kid text primary key,
  algorithm text not null,
  purpose text not null,
  public_jwk jsonb not null,
  status text not null default 'active' check (status in ('active', 'retired', 'revoked')),
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  retired_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);

create table public.crypto_audit_batches (
  id uuid primary key default gen_random_uuid(),
  from_event_id bigint not null,
  to_event_id bigint not null,
  root_hash text not null,
  signature text,
  kid text references public.crypto_keys(kid) on delete set null,
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);

create table public.crypto_evidence (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  path text not null unique,
  checksum text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.crypto_requirements enable row level security;
alter table public.crypto_detection_rules enable row level security;
alter table public.crypto_detections enable row level security;
alter table public.crypto_test_runs enable row level security;
alter table public.crypto_test_results enable row level security;
alter table public.crypto_scenarios enable row level security;
alter table public.crypto_benchmarks enable row level security;
alter table public.crypto_keys enable row level security;
alter table public.crypto_audit_batches enable row level security;
alter table public.crypto_evidence enable row level security;

revoke all on table public.crypto_requirements from public, anon, authenticated;
revoke all on table public.crypto_detection_rules from public, anon, authenticated;
revoke all on table public.crypto_detections from public, anon, authenticated;
revoke all on table public.crypto_test_runs from public, anon, authenticated;
revoke all on table public.crypto_test_results from public, anon, authenticated;
revoke all on table public.crypto_scenarios from public, anon, authenticated;
revoke all on table public.crypto_benchmarks from public, anon, authenticated;
revoke all on table public.crypto_keys from public, anon, authenticated;
revoke all on table public.crypto_audit_batches from public, anon, authenticated;
revoke all on table public.crypto_evidence from public, anon, authenticated;

revoke all on sequence public.crypto_detections_id_seq from public, anon, authenticated;
revoke all on sequence public.crypto_test_results_id_seq from public, anon, authenticated;
revoke all on sequence public.crypto_scenarios_id_seq from public, anon, authenticated;
revoke all on sequence public.crypto_benchmarks_id_seq from public, anon, authenticated;

create index crypto_detections_status_idx on public.crypto_detections(status, created_at desc);
create index crypto_detections_rule_idx on public.crypto_detections(rule_id, created_at desc);
create index crypto_test_runs_suite_idx on public.crypto_test_runs(suite, started_at desc);
create index crypto_test_results_requirement_idx on public.crypto_test_results(requirement_id, created_at desc);
create index crypto_scenarios_run_idx on public.crypto_scenarios(run_id, created_at);
create index crypto_benchmarks_experiment_idx on public.crypto_benchmarks(experiment, algorithm, created_at desc);
create index crypto_evidence_kind_idx on public.crypto_evidence(kind, created_at desc);

insert into public.crypto_requirements
  (id, title, threat, security_requirement, control, test_method)
values
  ('SR-01', 'Admin-only dashboard', 'A normal account reaches the cryptography dashboard.', 'Only an active crypto_admin role can read the dashboard.', 'Database role check on every RPC plus token and feature gate.', 'Attempt every dashboard RPC as a normal account and as an anonymous caller.'),
  ('SR-02', 'Short-lived admin token', 'A stolen bearer token is replayed later.', 'Admin tokens live at most five minutes and are bound to a DPoP key.', 'Worker-signed ES256 token with cnf.jkt and five-minute exp.', 'Replay a captured token without the private DPoP key and after expiry.'),
  ('SR-03', 'Server-side session revocation', 'A signed-in admin loses a device and cannot revoke it quickly.', 'Every admin request checks a live session row that the database can revoke.', 'crypto_admin_sessions plus assert_crypto_admin on every RPC.', 'Revoke a session and call protected RPCs with the old token.'),
  ('SR-04', 'DPoP proof freshness', 'An observer replays a DPoP proof.', 'Each proof has a unique jti, a recent iat, and the token hash in ath.', 'Durable Object replay cache and strict htm/htu checks.', 'Send the same proof twice and send a proof for a different URL.'),
  ('SR-05', 'Request integrity', 'A request body or response is silently changed.', 'The gateway hashes the body and records the hash in the security log.', 'SHA-256 body hash in the event record and TLS metadata.', 'Tamper with a captured body and compare the recorded hash.'),
  ('SR-06', 'Tamper-evident security log', 'An attacker edits or deletes evidence.', 'Every event is chained to the previous event hash.', 'Append-only trigger, private chain head, and verify_chain RPC.', 'Change one stored event and run the chain verifier.'),
  ('SR-07', 'Deny-by-default policy', 'An unknown route or scope slips through.', 'Unrecognised routes, scopes, and methods are denied and logged.', 'Route allowlist, method allowlist, and scope check in the Worker.', 'Call an unknown route and a read route with an operate-only token.'),
  ('SR-08', 'Rate and abuse limits', 'The admin API or token endpoint is flooded.', 'Token and protected API requests have per-subject limits.', 'Durable Object rate limiter with a fixed window.', 'Burst the token endpoint and protected routes beyond the limit.'),
  ('SR-09', 'Key rotation', 'The signing key is compromised.', 'The gateway publishes a key id and retires old keys without breaking evidence.', 'crypto_keys table, kid in every token, and rotation script.', 'Rotate the key, verify old tokens fail, and verify new tokens work.'),
  ('SR-10', 'Telemetry completeness', 'Requests happen without an audit trail.', 'Every gateway request produces one event, including denials.', 'Worker sampler and dashboard export with a request id.', 'Compare request count with event count for a fixed window.'),
  ('SR-11', 'Reproducible benchmarks', 'Numbers cannot be reproduced or compared.', 'Benchmark scripts record commit, environment, parameters, and percentiles.', 'Benchmark JSON plus a test run row and evidence checksum.', 'Run the benchmark twice and compare the recorded environment.'),
  ('SR-12', 'Traceable requirements', 'A claim has no test evidence.', 'Each requirement links to at least one automated test result.', 'crypto_test_results joined to crypto_requirements.', 'Run the traceability query and reject requirements without a passing test.'),
  ('CR-01', 'Confidentiality', 'Admin evidence leaks to normal users.', 'No crypto table or RPC is readable without an admin role.', 'RLS, revoked table grants, and security-definer RPCs.', 'Query the tables and RPCs as anon and as a normal account.'),
  ('CR-02', 'Integrity', 'Evidence or policy data is modified in place.', 'Security events are append-only and the chain is verifiable.', 'Hash chain, append-only trigger, and database permissions.', 'Attempt UPDATE or DELETE on crypto_security_events.'),
  ('CR-03', 'Availability', 'A slow or failing dependency blocks the admin plane.', 'Dashboard reads have bounded queries and a local fallback.', 'Indexed reads, limits, and an explicit degraded state in the UI.', 'Stop the Worker and confirm the dashboard shows an actionable error.')
on conflict (id) do nothing;

insert into public.crypto_detection_rules (id, title, description, severity, config)
values
  ('H1', 'Admin token used with a different key', 'The token cnf.jkt does not match the DPoP proof key.', 'critical', '{"source":"worker"}'),
  ('H2', 'Missing or invalid DPoP proof', 'A protected request has no valid proof, or htm/htu/ath is wrong.', 'high', '{"source":"worker"}'),
  ('H3', 'Non-admin token request', 'An authenticated account without crypto_admin asks for an admin token.', 'medium', '{"source":"worker"}'),
  ('H4', 'Revoked session replay', 'A token references a session that is expired or revoked.', 'high', '{"source":"database"}'),
  ('H5', 'Token endpoint burst', 'A subject exceeds the token endpoint rate limit.', 'medium', '{"source":"worker"}'),
  ('H6', 'Security log chain break', 'The stored prev_hash or event_hash no longer matches the recomputed chain.', 'critical', '{"source":"database"}'),
  ('H7', 'Clock skew', 'A proof iat is outside the accepted window.', 'low', '{"source":"worker"}'),
  ('H8', 'Unknown route', 'A request reaches a path that is not in the crypto API allowlist.', 'medium', '{"source":"worker"}'),
  ('H9', 'Slow protected request', 'A protected request exceeds the latency budget.', 'low', '{"source":"worker"}'),
  ('H10', 'Telemetry gap', 'The number of gateway events is lower than the request counter for the same window.', 'high', '{"source":"database"}')
on conflict (id) do nothing;
