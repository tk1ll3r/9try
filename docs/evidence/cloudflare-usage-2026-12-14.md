# Cloudflare usage snapshot — 14 Dec 2026

Queried Cloudflare Analytics for the `gnouht.space` zone on 14 Dec 2026 at approximately 05:48 UTC. The zone API reports that the zone was activated on 23 Sep 2026 at 08:10 UTC.

## Zone-wide daily totals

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

## Main app hostname, recent 30 days

A separate `httpRequestsAdaptiveGroups` query, run at approximately 05:42 UTC, filtered to `clientRequestHTTPHost = "9try.gnouht.space"` and `requestSource = "eyeball"` for `2026-11-14T05:41:00Z` through `2026-12-14T05:41:00Z`:

| Metric | Value |
| --- | ---: |
| Requests (`count`) | 143,140 |
| Visits | 12,370 |
| Edge response bytes | 2,706,195,920 bytes |
| Average sample interval | 10.72 |

Cloudflare's adaptive dataset reports a sample interval, so the request count is an estimate from sampled analytics. Cloudflare defines a visit as a page view from another site or a direct link; a visit can contain multiple page views. It is not a unique-person or account count.

## Spike and account-count context

On 12 Oct, the zone recorded 710,369 requests and 680,133 page views. Of those page views, 679,426 were attributed to the `Unknown` browser family. This is an anomaly worth disclosing, but the browser-family label alone does not establish that the traffic was a bot.

The repository's last verified app database snapshot reported 43 registered accounts on 23 Oct 2026. Cloudflare does not provide the app's registration count, and that account figure was not refreshed during this analytics query. Do not describe it as a current account total.

## Cloudflare references

- [GraphQL dataset limits and retention](https://developers.cloudflare.com/analytics/graphql-api/limits/)
- [GraphQL datasets and unique-IP fields](https://developers.cloudflare.com/analytics/graphql-api/features/data-sets/)
- [How Cloudflare defines analytics visitors](https://developers.cloudflare.com/analytics/faq/about-analytics/)
- [Zone Analytics migration guide and period totals](https://developers.cloudflare.com/analytics/graphql-api/migration-guides/zone-analytics/)
- [Cloudflare Analytics sampling](https://developers.cloudflare.com/analytics/graphql-api/sampling/)
- [Adaptive request counts, sampling, and visits](https://developers.cloudflare.com/analytics/graphql-api/migration-guides/graphql-api-analytics/)
