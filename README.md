<div align="center">

<img src="public/icon-512.png" alt="Gnouht Together" width="72" />

# Gnouht Together

Plan your day and stay close to the friends you choose.

[Open app](https://9try.gnouht.space) · [Install](#install) · [Guides](#guides)

</div>

## Screens

<table>
<tr><th>Mode</th><th>Calendar</th><th>Chat</th><th>Relationships</th></tr>
<tr><td><img src="docs/screenshots/hero.png" alt="Mode screen" width="180" height="390" /></td><td><img src="docs/screenshots/calendar.png" alt="Calendar screen" width="180" height="390" /></td><td><img src="docs/screenshots/chat.png" alt="Chat screen" width="180" height="390" /></td><td><img src="docs/screenshots/relationships.png" alt="Relationships screen" width="180" height="390" /></td></tr>
</table>

## Historical usage snapshot

<img src="docs/usage-metrics.svg" alt="43 users and about 5,408 requests per day, based on 81,068 total requests." width="100%" />

*Latest verified production snapshot: 23 Oct 2026 UTC. The deployed page does not currently expose the aggregate metrics endpoint, so these figures are historical. Request average is approximate and includes static files and automated traffic.*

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
