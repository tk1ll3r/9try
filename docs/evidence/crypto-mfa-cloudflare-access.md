# MFA and Cloudflare Access for CryptoTrust

The CryptoTrust dashboard has two possible second-factor layers:

1. Supabase Auth TOTP, enforced by an `aal2` claim in the Supabase JWT.
2. Cloudflare Access in front of the dashboard and API, with an identity
   provider that requires MFA.

Only the first can be enforced inside the Worker and database. The second is an
edge gate: it stops unauthenticated visitors before the Worker runs, but the
Worker still verifies the Supabase JWT, the admin role, the Worker token, DPoP,
and the live session.

## 1. Local status

`supabase/config.toml` enables TOTP enrollment and verification:

```toml
[auth.mfa.totp]
enroll_enabled = true
verify_enabled = true
```

The local Supabase CLI runtime does not honour those flags. Its Auth container
is started with:

```
GOTRUE_MFA_TOTP_ENROLL_ENABLED=false
GOTRUE_MFA_TOTP_VERIFY_ENABLED=false
```

A probe with the local administrator account produced:

```
POST /auth/v1/factors
422 mfa_totp_enroll_not_enabled
```

The probe is recorded in `docs/evidence/crypto-mfa-local.json` and is runnable
with `node scripts/check-crypto-mfa.mjs`. The access token is `aal1`; the local
dashboard therefore does not claim an enforced TOTP factor. It uses the
password session, the `crypto_admin` role, the five-minute Worker token, DPoP,
and a live database session. Local testing covers the MFA configuration and the
denial path, not a second factor.

Do not enable an `aal2` check in the database until the production Auth service
has an enrolled factor for the administrator. Otherwise the only admin is
locked out.

## 2. Production option A: Supabase TOTP

Use this if the Supabase project is on a plan that includes MFA and the
administrator can enroll a TOTP authenticator.

1. Enable MFA in the Supabase project and keep the TOTP factor enabled.
2. Sign in as `tk1ll3r`, enroll a TOTP factor, and store the recovery material
   outside the repository.
3. Enforce `aal2` at the worker boundary. In `supabaseUser`, return
   `aal: payload.aal ?? "aal1"`. In the token endpoint, reject anything other
   than `aal2` with `403 mfa_required` after the admin-role check.
4. Enforce it again in the database. Add this check to
   `private.assert_crypto_admin` after the role check:

   ```sql
   if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
     raise exception 'mfa required' using errcode = '42501';
   end if;
   ```

5. Show a code prompt when
   `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` reports
   `currentLevel = 'aal1'`. Call `mfa.challenge` and `mfa.verify`; the refreshed
   access token is `aal2`, and the next gateway request succeeds.
6. Add a test that an `aal1` token is rejected even when the role is active.
   Keep a separate service-role path for local seeding; do not weaken the
   browser path to make tests pass.

The repository does not include this enforcement because the local Auth
runtime cannot enroll a factor. The production change is small, but it must be
deployed together with the enrollment step.

## 3. Production option B: Cloudflare Access

This is the preferred edge gate for `9try.gnouht.space`. It adds an
organization-controlled sign-in and MFA before the Worker, and it can use an
identity provider that already enforces TOTP, WebAuthn, or a hardware key.

1. In Cloudflare Zero Trust, create a self-hosted Access application for
   `9try.gnouht.space` with the path `crypto` and another for the path
   `crypto/api` (or one application with the equivalent path rules). Do not
   protect the whole site if the public app should stay public.
2. Add an allow policy with only the administrator identity. Prefer a named
   email or a group with one member; do not use “everyone” or an email domain
   that includes other users.
3. Require MFA in the identity provider. Cloudflare One-time PIN is email OTP;
   it is not TOTP. If the requirement is specifically TOTP, use an IdP that
   enforces an authenticator app, or use the Supabase TOTP option above.
4. Set a short Access session duration, for example 5 to 15 minutes. The
   Worker token is five minutes and the DPoP key is per page, so the edge
   session should not outlive the operational window.
5. Test with a normal account and with a browser that has no Access cookie.
   Both must stop before the Worker returns dashboard data.
6. Do not change `mcp.gnouht.space` DNS, its tunnel route, its Access policy, or
   any other service's credentials. This application is separate.

Optional defense in depth: verify the Access assertion inside the Worker. The
browser sends `Cf-Access-Jwt-Assertion` after Access authenticates. Verify it
against the team's Access certs and the application audience tag, then keep the
existing Supabase and DPoP checks. This is not implemented locally because
there is no Access team or audience in the local environment.

## 4. Local acceptance checks

Run these before calling the local implementation complete:

```bash
npm run typecheck
npm run build
npm test
npm run test:db
npm run test:db:local
node scripts/crypto-gateway-check.mjs   # 12/12
node scripts/bench-crypto.mjs
node scripts/seed-crypto-evaluation.mjs
node scripts/check-crypto-mfa.mjs       # records the 422 limitation
```

A normal account must see “Admin access only”, no navigation entry, and no data
from any `/crypto/api/*` route. A revoked session must return `403` on the next
protected request. A missing or replayed DPoP proof must return `401`. The chain
verifier must return `ok: true` for untouched rows and `ok: false` after a
test-only tamper.

## 5. Production acceptance checks

1. Apply migrations and deploy the Worker with its Durable Object migration.
2. Configure Cloudflare Access before enabling DNS or announcing the dashboard.
3. Enroll the administrator's second factor and confirm the Access policy
   rejects a normal account.
4. Confirm the Worker still rejects a valid Supabase session with no
   `crypto_admin` role, even when the Access gate is passed.
5. Revoke a session and reuse its old Worker token; expect `403`.
6. Replay one DPoP proof; expect `401 dpop_replayed`.
7. Verify the audit chain and open one detection; confirm the acknowledgement
   writes an audit event.
8. Record the production run IDs and evidence links in the dashboard.

## 6. What is intentionally deferred

- Local TOTP enforcement: blocked by the local Auth runtime, not by the
  dashboard code.
- Cloudflare Access policy creation and Access JWT verification: no local team,
  audience, or production credentials.
- RFC 9421 signed request bodies and a service assertion between the Worker and
  Postgres: planned hardening, not part of the local MVP.
- Automatic audit-batch sealing: the schema and signed-batch table exist; the
  local seed signs one batch manually.
