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

## Usage snapshot · through 14 Dec 2026

<img src="docs/usage-metrics.svg" alt="Cloudflare zone data from 25 September through 14 December 2026: 972,935 requests, 705,756 page views, 3,938 unique IP addresses, and 7.40 gigabytes transferred. The app had 43 registered accounts in its last verified snapshot on 23 October 2026." width="100%" />

Cloudflare returned 81 daily records from 25 Sep through 14 Dec 2026 after querying a one-year window; the zone was activated on 23 Sep. The period-wide aggregate recorded 972,935 requests, 705,756 page views, 3,938 unique IP addresses, and 7.40 GB transferred. These are zone-wide counts across all hostnames, including automated traffic; a unique IP is only a visitor proxy, not a count of people or app accounts. The 14 Dec bucket was partial when queried. On 12 Oct, a large spike produced 710,369 requests and 680,133 page views; Cloudflare classified 679,426 of those page views under the `Unknown` browser family, which does not by itself identify the traffic as automated. The last verified app database snapshot showed 43 registered accounts on 23 Oct and was not refreshed by this Cloudflare query. [Method and Cloudflare query notes](docs/evidence/cloudflare-usage-2026-12-14.md).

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
