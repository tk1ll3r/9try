# Topic 09 isolated CryptoTrust lab

This lab is a local research fixture for the Cloud Gateway, SIEM, and cryptographic trust topic. It is intentionally separate from the app's Supabase migrations and production Worker deployment.

## What is in the stack

- Keycloak imports a disposable `topic09` realm with ES256 default signatures, PKCE (`topic09-pkce`), DPoP (`topic09-dpop`), M2M `private_key_jwt` (`topic09-m2m`), and a password-grant baseline (`topic09-lab`, comparison only).
- Envoy exposes a TLS 1.3-only ingress listener (`10443`) forwarding XFCC client certificate hashes/URIs alongside a loopback HTTP baseline (`10000`), and calls the fail-closed `authz` bridge.
- The `authz` bridge verifies ES256/RS256 JWTs, RFC 9449 DPoP (`htu`, `ath`, `jti` replay, `cnf.jkt`), RFC 8705 cert-bound tokens (`cnf.x5t#S256` vs XFCC hash), and Spec §D signed SOAR actions (`soc-action+jwt`) **before** consulting OPA.
- OPA runs signed ES256 bundles (`opa/build-bundle.sh`), achieves 100% policy test coverage (`opa test --coverage`), is exhaustively verified across all 3,456 states by `opa/model/reference.mjs`, ships an intentional misconfigured `v2-misconfig` bundle for S6 escalation/rollback drills, and emits decision logs to Vector.
- Downstream fixtures (`service-a`, `service-b`) enforce independent BOLA/BFLA/ABAC authorization (`backendAuthz.mjs`) so misconfigured gateway bundles are still caught; `service-b` calls Vault Transit in-path (`kms_calls`), and Vault file audit logs stream into Vector.
- Optional two-zone SPIRE federation (`compose.zones.yaml` + `scripts/start-zones-profile.mjs`) federates `zone-a.topic09.local` ↔ `zone-b.topic09.local` over `https_spiffe`, with Zone B Envoy sidecar validating Zone A peers via SDS federated bundles and forwarding peer SPIFFE URIs via XFCC.
- Optional signed log forwarder (`forwarder/`, profile `forwarder`) is the **only** container permitted egress to a non-loopback production SOC URL: one Ed25519 key per source, RFC 9421 + RFC 9530 signed batches (`tag="soc-ingest-v1"`), allow-sampling with 100% deny retention, receipt verification, persistent `seq`/digest state in `.lab-data/soc/`, and retry backoff.

> **Correlation limitation (IdP & KMS events):** Identity provider (Keycloak) and KMS (Vault Transit audit) logs do not receive the HTTP gateway's `request_id`. In the SIEM / SOC timeline, these events are correlated with gateway and workload traces via `principal_hash` (or session id) plus timestamp window.

Run all P4 offline/container checks with `node labs/topic09/scripts/smoke.mjs`.

The Vector intake uses a disposable bearer token over the internal Docker HTTP network. It does not demonstrate authenticated TLS/mTLS or cryptographic event origin; those controls are a graduate extension in the research plan.

The default profile uses a static lab certificate with a SPIFFE-formatted URI SAN. An optional SPIRE profile bootstraps a local SPIRE Server and Agent, attests Envoy's workload process with Unix UID and executable-path selectors, and supplies a short-lived X.509-SVID to Envoy through SDS. The static certificate profile remains available for comparison. In both profiles, workload server certificates and the inbound loopback HTTP listener remain static/plain HTTP; mTLS is enforced from Envoy to each workload. This stack models policy and trust boundaries and is not a production deployment template.

The sample and benchmark helpers retain Keycloak's direct-access grant for disposable synthetic users so the baseline can run unattended. An interactive Authorization Code + PKCE profile is also provided for the user-facing flow and negative checks.

## Prerequisites

- Docker Engine and Docker Compose v2
- Node.js 22 or later
- OpenSSL on the host
- Chromium installed through Playwright (`npx playwright install chromium`) for the PKCE browser flow
- About 5 GB of available memory for the single-node OpenSearch container, Keycloak, the CTGAN service, and the other local services

The pinned images are OpenSearch 3.3.0, Vector 0.60.0, Keycloak 26.8.1, OPA 1.21.3, Envoy 1.40.0, and Vault 1.21.4. All published ports bind to `127.0.0.1`; the container networks are internal. OpenSearch security is disabled only for this loopback fixture.

## Start

From the repository root:

```sh
sh labs/topic09/scripts/init-certs.sh
cd labs/topic09
TOPIC09_UID="$(id -u)" TOPIC09_GID="$(id -g)" docker compose up -d --build
docker compose --profile bootstrap run --rm vault-init
```

Keycloak imports the realm at first startup. If a service starts before its dependencies are ready, wait for it to finish starting; the authz bridge fetches and caches Keycloak JWKS when its first request arrives.

Request a representative decision without printing or saving the token:

```sh
node scripts/request-sample.mjs --user=alice --path=/service-a/items/17
node scripts/request-sample.mjs --user=mallory --path=/service-a/items/17
node scripts/request-sample.mjs --user=bob --method=POST --path=/service-b/items/27
```

The first request should be allowed by ownership, the second denied by object-level policy, and the third allowed for the operator's assigned zone. Responses and the downstream mTLS identity are written to the local SIEM.

## Exercise interactive OIDC Authorization Code + PKCE

The `topic09-pkce` client is public, requires PKCE `S256`, permits only the exact loopback callback, and has direct access grants disabled. The browser login uses the synthetic Keycloak personas; tokens and authorization codes are never printed.

If this machine's Docker daemon does not publish ports from internal networks, start a loopback-only bridge in a separate terminal from the repository root:

```sh
npm run lab:topic09:bridge
```

Then provision the client in the already-running disposable realm and recreate the authz service with both client IDs allowed:

```sh
npm run lab:topic09:pkce:configure
docker compose -f labs/topic09/compose.yaml up -d --build authz
```

Run the positive cases and protocol negatives from the repository root:

```sh
npm run lab:topic09:pkce -- --user=alice
npm run lab:topic09:pkce -- --user=bob
npm run lab:topic09:pkce -- --negative=redirect
npm run lab:topic09:pkce -- --negative=state
npm run lab:topic09:pkce -- --negative=pkce
```

Alice's request to `/service-a/items/17` should be allowed and Bob's should be denied by the existing zone/object policy. The negative cases must show Keycloak rejecting an unregistered redirect URI, the callback rejecting a mismatched state before token exchange, and the token endpoint rejecting a wrong verifier. The script verifies the ID token signature, issuer, audience, nonce, and authorized party; it also verifies the access token signature, issuer, API audience, and client ID before sending it through Envoy. The existing `request-sample.mjs` remains the direct-grant baseline for comparison.

## Switch Envoy to the SPIRE-issued workload identity profile

The SPIRE profile is an overlay on the running lab, so the default static-mTLS setup stays the baseline. From the repository root:

```sh
npm run lab:topic09:spire
```

The script starts the local SPIRE Server and Agent, creates a short-lived one-time join token without printing it, registers Envoy using `unix:uid:1000` and `unix:path:/usr/local/bin/envoy`, and removes the consumed token from the Agent container configuration after attestation. It then recreates Envoy with SDS. The issued workload identity is `spiffe://topic09.local/ns/research/sa/envoy-gateway`; the lab SVID TTL is 120 seconds so renewal is observable. The registration entry expires after one hour. The Agent uses the host PID namespace and `SYS_PTRACE` capability so Unix workload attestation can inspect the Envoy executable path; it does not mount the Docker socket. This privilege is limited to the disposable local profile.

Verify the active identity and gateway path:

```sh
docker compose -f labs/topic09/compose.yaml -f labs/topic09/compose.spire.yaml --profile spire exec -T spire-agent \
  /opt/spire/bin/spire-agent api fetch x509 -socketPath /run/spire/agent/public/api.sock
node labs/topic09/scripts/request-sample.mjs --user=alice --path=/service-a/items/17
node labs/topic09/scripts/request-sample.mjs --user=bob --path=/service-a/items/17
```

Alice should be allowed and Bob denied by OPA. The downstream fixtures should log the same SPIFFE URI identity, now backed by a dynamically renewed SVID. To return Envoy to the static certificate baseline, run `docker compose -f labs/topic09/compose.yaml up -d envoy`. To stop the SPIRE services without stopping the rest of the lab, run `docker compose -f labs/topic09/compose.yaml -f labs/topic09/compose.spire.yaml --profile spire stop envoy spire-agent spire-server`.

For an exploratory end-to-end profile comparison, run the benchmark once with static Envoy mTLS and once with SPIRE SDS. The script records at least 30 samples and tags the gateway identity source:

```sh
docker compose -f labs/topic09/compose.yaml up -d --build envoy
npm run lab:topic09:benchmark
npm run lab:topic09:spire
TOPIC09_WORKLOAD_IDENTITY_PROFILE=spire npm run lab:topic09:benchmark
```

The direct-mTLS row always uses the static fixture client certificate. The guarded gateway row uses the selected static or SPIRE-issued identity. This compares whole request paths, including Envoy, OPA, and local Vector ingestion; it does not isolate certificate issuance cost. SPIRE-profile fixture events are tagged `P2-dynamic-workload-identity`; the baseline fixture events are tagged `P1-local-integration`. Restart the loopback port bridge after either Envoy profile switch if requests still target its previous container address.

This profile demonstrates one local trust domain and one Unix-attested Envoy workload. It does not yet demonstrate a second trust domain, cross-domain federation, cloud node attestation, dynamically issued workload server certificates, or a certificate-bound OAuth access token. The local CA private key is mounted read-only into the SPIRE Server as its disposable upstream signing authority; keep this setup confined to the ignored lab-data directory.

The recorded issuance, automatic serial change, request IDs, SIEM events, and exploratory P1/P2 benchmark summaries are in [`../../docs/evidence/topic09-spire-svid.json`](../../docs/evidence/topic09-spire-svid.json). Raw benchmark samples remain under the ignored `.lab-data/results/` directory.

## Seed hunts and run the gateway profile benchmark

```sh
node scripts/seed-dataset.mjs
node scripts/run-hunts.mjs
node scripts/benchmark-profiles.mjs
```

If the shell running Node cannot reach Docker's published loopback ports, the same tools can run as one-shot containers on the lab networks. Run these from the labs/topic09 directory; the opt-in flag allows only the named Compose service hosts:

```sh
docker compose run --rm --no-deps -v "$PWD:/lab" -w /lab \
  -e TOPIC09_DOCKER_NETWORK=1 -e TOPIC09_VECTOR_URL=http://vector:9000/events \
  authz node scripts/seed-dataset.mjs
docker compose run --rm --no-deps -v "$PWD:/lab" -w /lab \
  -e TOPIC09_DOCKER_NETWORK=1 -e TOPIC09_OPENSEARCH_URL=http://opensearch:9200 \
  authz node scripts/run-hunts.mjs
docker compose run --rm --no-deps -v "$PWD:/lab" -w /lab \
  -e TOPIC09_DOCKER_NETWORK=1 -e TOPIC09_KEYCLOAK_URL=http://keycloak:8080 \
  -e TOPIC09_GATEWAY_URL=http://envoy:10000 -e TOPIC09_DIRECT_URL=https://service-a:8443 \
  -e TOPIC09_OPENSEARCH_URL=http://opensearch:9200 \
  authz node scripts/benchmark-profiles.mjs
```

The seed is synthetic and labels attack scenarios for ground truth. The ten hunt queries use observable security fields such as proof replay, token binding, signature validation, role change, object denials, workload identity, KMS policy, cloud role change, and event integrity. They do not query `attack_label`. The scripts refuse endpoints outside loopback or the explicit, fixed Compose-host allowlist. Generated result files and private keys live under the ignored `.lab-data/` directory.

## Generate and inspect a CTGAN attack corpus

The `gan` Compose service is built with CPU PyTorch and CTGAN 0.12.1. To run it alongside an already-started lab:

```sh
cd labs/topic09
TOPIC09_UID="$(id -u)" TOPIC09_GID="$(id -g)" docker compose up -d --build gan
```

Keep the existing Supabase and CryptoTrust entries in the repository-root `.dev.vars` file, then add these local endpoints if they are not already present:

```dotenv
CRYPTO_SIEM_URL=http://127.0.0.1:9200
CRYPTO_GAN_URL=http://127.0.0.1:8090
CRYPTO_GAN_API_KEY=topic09-local-gan-token
```

If host access to the published loopback ports is unavailable because the local Docker daemon isolates `internal` networks, obtain the two container bridge IPs and use them only in `.dev.vars`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' topic09-cryptotrust-opensearch-1
docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' topic09-cryptotrust-gan-1
```

Set each URL to that IP with `:9200` or `:8090`, then add `CRYPTO_SIEM_ALLOW_PRIVATE_HTTP=true` and `CRYPTO_GAN_ALLOW_PRIVATE_HTTP=true`. The local Worker accepts cleartext only for RFC1918 addresses when its respective flag is explicitly set. Do not set either flag in a hosted Worker.

Run a local Worker and the Vite app in separate terminals from the repository root:

```sh
npx wrangler@4 dev --local --ip 127.0.0.1 --port 8787
npm run dev -- --host 127.0.0.1
```

Sign in with the local account that has the `crypto_admin` role and open `http://127.0.0.1:5173/crypto/datasets`. Select a balanced or class-conditioned profile, choose 100–5,000 output rows and a seed, then start generation. The page shows class counts, per-class marginal and pairwise held-out fidelity, CTGAN's per-epoch loss trace, TSTR-versus-TRTR classifier utility with per-class recall, constraint checks, index arrival, hunt coverage, and saved run history. The direct Docker endpoint requires its local bearer token; the browser calls it only through the DPoP-protected Worker.

Every run trains against an 80/20 split of a generated simulator corpus; it never reads production or personal logs. The output corpus is configurable and intentionally class-conditioned, so it does not claim to preserve operational prevalence. Jensen–Shannon and normalized Wasserstein values compare within-class marginal distributions; pairwise categorical JSD and numeric Pearson error add limited dependency checks. TSTR trains a fixed LogisticRegression on generated rows while TRTR uses the simulator training partition; both are tested on the same holdout, with the target label and outcome-derived fields excluded from predictors. These metrics are simulator-bounded diagnostics, not privacy guarantees or real-world efficacy estimates. See [`../../docs/topic09-gan-method.md`](../../docs/topic09-gan-method.md) for equations and limitations.

The hosted product has no public GAN or local SIEM endpoint. The `Attack data` interface can be deployed with the product, but generation and lab history require the local Docker stack and local Worker settings above.

The end-to-end Worker run on 2026-10-23 generated 100 mixed rows, indexed all 100 events, emitted ten hunts, and returned a 25-epoch loss curve. Dataset metadata was searchable when the Worker reported the job completed. See [`../../docs/evidence/topic09-ctgan-run.json`](../../docs/evidence/topic09-ctgan-run.json) for class counts, fidelity metrics, constraints, and run provenance.

The benchmark compares two local request paths with at least 30 samples: a direct mTLS fixture baseline, and Envoy + JWT verification + OPA + workload mTLS. It records p50/p95/p99, throughput, process user/system CPU time, runtime, and raw samples. Hardware cycle and instruction counts are `null` by design; collect those separately with host performance counters and save the command and host details with the results. This first profile does not claim a DPoP-versus-certificate-bound-token comparison; see [`../../docs/topic09-research-plan.md`](../../docs/topic09-research-plan.md).

## Run the experiments of the brief

With the stack and the port bridge running, from the repository root:

```sh
npm run lab:topic09:experiment -- list
npm run lab:topic09:experiment -- all --reps=30     # about two minutes
npm run lab:topic09:experiment -- E2-cert E4         # some of them
npm run lab:topic09:report                          # docs/evidence/topic09-lab-results.md
```

| Id | What it measures | Needs |
| --- | --- | --- |
| PKCE | Authorization Code + PKCE S256 login in a browser, a gateway call with the token, three protocol negatives | Keycloak, Envoy, Chromium |
| E1-cycles | HS256, ES256, EdDSA, RS256 sign/verify in OpenSSL; cycles and instructions when `perf` is permitted | — |
| E2-cert | bearer, DPoP, certificate-bound (RFC 8705), both: four thefts each, latency over 10,200 requests per mode | openssl |
| E3 | in-process decision against OPA; refusal when the PDP is down or late | OPA |
| E4 | RFC 9421 + RFC 9530, checked against the RFC test vectors; cost by body size; tampering | — |
| E5 | workload identities over mTLS, a SPIRE SVID until it expires, handshake against reuse | service-a, SPIRE server |
| E6 | software keys against Vault Transit: latency, least privilege, no export, rotation | Vault |
| E7 | sequence, hash chain, keyed chain, signed batches against seven log tamperings | — |
| E11 | stops each dependency of the request path; refused or served; time to recover | the whole stack (it stops and starts containers) |
| E12 | precision, recall, F1 of the ten hunts on development and held-out CTGAN corpora | OpenSearch with a seeded and a generated corpus |

Each run goes to `.lab-data/results/<id>-<time>.json` and `.csv` and, when the local Supabase stack answers, into
the evidence store the CryptoTrust console lists (Experiments → Saved runs). Code: `experiments/<id>.mjs`, shared
parts in `experiments/lib.mjs`; to add one, write a module and list it in `scripts/experiment.mjs`.

For cycle counts: `sudo sysctl kernel.perf_event_paranoid=1`. After E11 (or any container restart) restart the
port bridge: container addresses change.

## Connect the existing CryptoTrust console

The Worker reads the local OpenSearch endpoint from its own environment, never from a browser query. Keep existing Supabase and CryptoTrust settings in `.dev.vars`, and add this line:

```dotenv
CRYPTO_SIEM_URL=http://127.0.0.1:9200
```

Do not replace the existing `.dev.vars` file with this one-line setting. No SIEM API key is needed for the explicitly local loopback URL. The frontend calls `/crypto/api/siem/*` through the existing Vite → Wrangler proxy; DPoP, admin role, and live database session checks run before every SIEM request.

Available local pages:

- `/crypto` — connection and event totals
- `/crypto/telemetry` — time window, source, decision, correlation ID, and cursor pagination
- `/crypto/detections` — independent `LAB-H01`–`LAB-H10` SIEM hunt records
- `/crypto/datasets` — CTGAN generation controls, loss and fidelity charts, constraints, hunt coverage, and run history
- `/crypto/benchmarks` — local gateway profile records alongside CryptoTrust's existing crypto benchmark records

## Stop and reset

```sh
docker compose down
```

OpenSearch data is container-local and is removed when its container is removed. The CA, certificates, and benchmark pointer/results are under `labs/topic09/.lab-data/` and ignored by git. Keep the private CA key only for this disposable setup. The Docker images, development passwords, Vault root token, and Vector ingest token are lab fixtures, not secrets to reuse elsewhere.

## Service ports

| Service | Local address | Purpose |
| --- | --- | --- |
| Keycloak | `127.0.0.1:8081` | Local identity provider and token endpoint |
| Envoy | `127.0.0.1:10000` | API gateway and external authorization enforcement |
| OPA | `127.0.0.1:8181` | Policy decision API for inspection |
| OpenSearch | `127.0.0.1:9200` | Research event, hunt, and benchmark indexes |
| Vector | `127.0.0.1:9000` | Local event intake |
| CTGAN | `127.0.0.1:8090` | Loopback-only synthetic attack-data generator |
| Vault | `127.0.0.1:8200` | Development-mode Transit exercise |
| Service A baseline | `127.0.0.1:18443` | Direct mTLS baseline for local measurement |
