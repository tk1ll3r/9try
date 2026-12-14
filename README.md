# Gnouht Together

[![Make time for your people. The Mode and Calendar screens in Gnouht Together.](docs/screenshots/readme-cover.webp)](https://9try.gnouht.space)

A private web app for small groups to share plans, chat, and see when friends are free.

**[Open the app](https://9try.gnouht.space)** · [Install](#install) · [Run locally](#run-locally) · [Maintainer](#maintenance)

## Production usage

| In the app | On `9try.gnouht.space` |
| --- | --- |
| **4,082** in-app actions over 50 days | **143,140** estimated HTTP requests over 30 days |
| **64** registered profiles | **12,370** estimated visits over 30 days |

*Snapshot on 14 Dec 2026.* In-app actions include messages, posts, and meditation sessions, with known test and simulated accounts filtered out. HTTP requests can include static assets and automated traffic. Visits can repeat. [Sources and how we counted](docs/evidence/cloudflare-usage-2026-12-14.md).

## Maintenance

**Nguyễn Văn Thương** is the primary maintainer. He started Gnouht Together in October 2026 and maintains the app, database migrations, and production releases. [@tk1ll3r](https://github.com/tk1ll3r) · [Commit history](https://github.com/tk1ll3r/9try/commits/refactor/foundation/?author=tk1ll3r) · [Deployment log](docs/deployment.md) · [CI workflow](.github/workflows/ci.yml).

## Features

- **Make plans.** Share a calendar, find a time that works, and coordinate meetups.
- **Keep in touch.** Chat, share your current Mode or a Moment, and post music previews in the Home feed.
- **Keep the group going.** Split expenses, meditate together with a live leaderboard, and choose what friends can see.

[Mode](docs/screenshots/hero.png) · [Calendar](docs/screenshots/calendar.png) · [Chat](docs/screenshots/chat.png) · [Relationships](docs/screenshots/relationships.png)

## Install

- **Android** · Open the app in Chrome and choose **Install app**.
- **iPhone and iPad** · Open the app in Safari and choose **Share → Add to Home Screen**.

## Run locally

Requires Node.js 22.12 or newer.

```sh
cp .env.example .env.local
npm ci
npm run dev
```

Add the Supabase URL and publishable key to `.env.local`. Use a local Supabase instance for database tests and resets. Keep server secrets out of `VITE_*` variables, which are exposed to the browser.

Built with React, TypeScript, Vite, and Supabase.

## Guides

[Architecture](docs/architecture.md) · [Module guide](docs/module-guide.md) · [Deployment](docs/deployment.md) · [Permissions](docs/permission-matrix.md) · [Backup](docs/backup-restore.md)

## CryptoTrust research

This repository also includes a CryptoTrust security operations console and a local lab for the NT219 cryptographic trust project. Start with the [lab guide](labs/topic09/README.md) and [architecture notes](docs/evidence/crypto-architecture.md). Run experiments only in environments you own or are authorized to assess.

## License

The [Apache-2.0 license](LICENSE) covers first-party software in `src/`, `worker/`, `supabase/`, `e2e/`, `scripts/`, and `labs/`. Documentation, screenshots, and third-party materials are subject to their own notices and rights.
