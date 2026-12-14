<div align="center">

<img src="public/icon-512.png" alt="Gnouht Together" width="72" />

# Gnouht Together

Plan your day and stay close to the friends you choose.

[Open app](https://9try.gnouht.space) · [Production usage](#production-usage) · [Maintenance](#maintenance) · [Install](#install) · [Guides](#guides)

</div>

## Production usage

<img src="docs/usage-metrics.svg" alt="Production usage as of 14 December 2026. 4,082 in-app actions over a 50-day reporting window, 64 registered profiles, 143,140 estimated HTTP requests and 12,370 estimated visits on the main app hostname over 30 days." width="100%" />

On **14 Dec 2026**, the production app reported **64 registered profiles** and **4,082 in-app actions** over its rolling 50-day window. The activity count covers messages, posts, reactions, meditation sessions and other recorded actions, with known test and simulated accounts filtered out. The registration figure counts all profiles.

Cloudflare estimated **143,140 HTTP requests** and **12,370 visits** on `9try.gnouht.space` from **14 Nov to 14 Dec 2026**, about **4,771 requests per day**. The request estimate includes static assets and any automated traffic reaching the app host. Visit counts can include repeat visits. [Sources and measurement details](docs/evidence/cloudflare-usage-2026-12-14.md).

## Maintenance

**Primary maintainer** · Nguyễn Văn Thương started Gnouht Together in October 2026 and maintains the application, database migrations and production deployments. The deployment log records schema changes and post-release checks. CI runs type checks, application and database tests, browser tests, and a production build. [@tk1ll3r](https://github.com/tk1ll3r) · [Commit history](https://github.com/tk1ll3r/9try/commits/refactor/foundation/?author=tk1ll3r) · [Deployment log](docs/deployment.md) · [CI workflow](.github/workflows/ci.yml).

## Screens

<table>
<tr><th>Mode</th><th>Calendar</th><th>Chat</th><th>Relationships</th></tr>
<tr><td><img src="docs/screenshots/hero.png" alt="Mode screen" width="180" height="390" /></td><td><img src="docs/screenshots/calendar.png" alt="Calendar screen" width="180" height="390" /></td><td><img src="docs/screenshots/chat.png" alt="Chat screen" width="180" height="390" /></td><td><img src="docs/screenshots/relationships.png" alt="Relationships screen" width="180" height="390" /></td></tr>
</table>

## Features

Modes, moments and a Home feed with music previews, meditation with a live leaderboard, chat, calendar, relationships, shared expenses and privacy controls for small groups.

## Run locally

Requires Node.js 22.12 or newer.

```sh
cp .env.example .env.local
npm ci
npm run dev
```

Add the Supabase URL and publishable key to `.env.local`. `VITE_*` values are public; never put server secrets there.

**Stack:** React · TypeScript · Vite · Supabase

## Guides

[Architecture](docs/architecture.md) · [Module guide](docs/module-guide.md) · [Deployment](docs/deployment.md) · [Permissions](docs/permission-matrix.md) · [Backup](docs/backup-restore.md)

## CryptoTrust research

This repository also includes a CryptoTrust security operations console and a local lab for the NT219 cryptographic trust project. Start with the [lab guide](labs/topic09/README.md) and [architecture notes](docs/evidence/crypto-architecture.md). Run experiments only in environments you own or are authorized to assess.

## Install

On Android, use **Install app** in Chrome. On iPhone or iPad, use **Share → Add to Home Screen** in Safari.

Never run `supabase db reset --linked` or database tests against production.

## License

The first-party software source in `src/`, `worker/`, `supabase/`, `e2e/`, `scripts/`, and `labs/` is licensed under Apache-2.0; see [LICENSE](LICENSE). Documentation, screenshots, and third-party materials remain subject to their own notices and rights.
