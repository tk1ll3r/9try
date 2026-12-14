# Production usage snapshot · 14 Dec 2026

## In-app activity and registrations

Read the production [landing page](https://9try.gnouht.space)'s public Supabase RPC `get_public_site_metrics` at 06:49 UTC on 14 Dec 2026.

| Metric | Value | How it is measured |
| --- | ---: | --- |
| Registered profiles | 64 | `total_users` counts rows in the production profile table, including test and simulated profiles if present. The previous snapshot reported 43 on 23 Oct 2026. |
| In-app actions | 4,082 | Sum of the 24 `hourly_activity` buckets, which cover a rolling 50-day window at the time of the database refresh. |

The hourly aggregate counts messages, moments, feed posts and comments, reactions, meditation sessions, and Bodhi wishes. It excludes accounts with `@test.invalid` email addresses and profiles whose usernames start with `crowd_`. One profile can perform many actions. The public endpoint reports aggregate activity and does not expose a distinct active-account count. [Public metrics counter](../../supabase/migrations/0050_public_site_metrics.sql) · [Activity aggregation and filters](../../supabase/migrations/0119_pre_public_safety.sql).

## Main app hostname, 30 days

Cloudflare's `httpRequestsAdaptiveGroups` query ran at approximately 05:42 UTC on 14 Dec 2026. It filtered to `clientRequestHTTPHost = "9try.gnouht.space"` and `requestSource = "eyeball"` from `2026-11-14T05:41:00Z` through `2026-12-14T05:41:00Z`.

| Metric | Value |
| --- | ---: |
| Estimated requests (`count`) | 143,140 |
| Estimated requests per day (143,140 ÷ 30, rounded) | 4,771 |
| Estimated visits | 12,370 |
| Edge response bytes | 2,706,195,920 bytes |
| Average sample interval | 10.72 |

The adaptive dataset uses sampling. The request count includes requests for static assets and any automated traffic reaching the host. A Cloudflare visit begins with a page view from another site or a direct entry and can include multiple page views. The same person can make multiple visits. [Cloudflare request and visit definitions](https://developers.cloudflare.com/analytics/graphql-api/migration-guides/graphql-api-analytics/).

## Zone-wide daily totals

Queried Cloudflare Analytics for the `gnouht.space` zone on 14 Dec 2026 at approximately 05:48 UTC. The zone API reports that the zone was activated on 23 Sep 2026 at 08:10 UTC.

The `httpRequests1dGroups` query covered `2025-12-15` through (but not including) `2026-12-15`. Its daily breakdown returned 81 records, with the first record on 25 Sep and the last on 14 Dec 2026. A second query over the same interval omitted the date dimension and returned one period-wide aggregate:

| Metric | Total |
| --- | ---: |
| Requests | 972,935 |
| Page views | 705,756 |
| Unique IP addresses | 3,938 |
| Bytes transferred | 7,399,609,564 bytes (7.40 GB, decimal) |

The 14 Dec bucket was incomplete at query time: 1,153 requests, 42 page views, and 15,498,942 bytes. The totals are zone-wide, so they cover every hostname in the zone, including static assets and automated traffic. The Cloudflare one-year query returned data only from 25 Sep onward; that is the earliest record found, not a guarantee that all other analytics sources or earlier traffic records are represented.

The period-wide total used the daily rollup without returning the `date` dimension, so `uniq.uniques` describes the whole queried interval rather than a sum of daily unique-IP values. Its core query shape was:

```graphql
query Usage($zone: string!, $start: Date!, $end: Date!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequests1dGroups(
        limit: 1000
        filter: { date_geq: $start, date_lt: $end }
      ) {
        sum { requests pageViews bytes }
        uniq { uniques }
      }
    }
  }
}
```

Cloudflare defines this `uniq.uniques` measure in terms of unique IP addresses. It is a visitor proxy, not a count of individual people: people can share or change IPs, and bots or partial-content consumers can also count as visitors. If querying with the date dimension, each returned value is daily and must not be summed to claim a period-wide distinct-visitor count. These analytics do not reveal registered app accounts.

## Zone traffic spike

On 12 Oct, the zone recorded 710,369 requests and 680,133 page views. Of those page views, 679,426 were attributed to the `Unknown` browser family. This is an anomaly worth disclosing, but the browser-family label alone does not establish that the traffic was a bot.

## Cloudflare references

- [GraphQL dataset limits and retention](https://developers.cloudflare.com/analytics/graphql-api/limits/)
- [GraphQL datasets and unique-IP fields](https://developers.cloudflare.com/analytics/graphql-api/features/data-sets/)
- [How Cloudflare defines analytics visitors](https://developers.cloudflare.com/analytics/faq/about-analytics/)
- [Zone Analytics migration guide and period totals](https://developers.cloudflare.com/analytics/graphql-api/migration-guides/zone-analytics/)
- [Cloudflare Analytics sampling](https://developers.cloudflare.com/analytics/graphql-api/sampling/)
- [Adaptive request counts, sampling, and visits](https://developers.cloudflare.com/analytics/graphql-api/migration-guides/graphql-api-analytics/)
