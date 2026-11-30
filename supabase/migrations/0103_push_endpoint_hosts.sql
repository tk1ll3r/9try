-- A push goes only to a browser's push service. The address of a device is handed over by the browser and
-- stored by the app; nothing checked it, so a signed-in person could store any address and have the push
-- functions POST to it (found by the 2026-11-20 security review). The same list is in
-- supabase/functions/_shared/pushEndpoint.ts, whose sender also skips (and so removes, as "gone") an address
-- outside it. NOT VALID: rows already stored are not checked here; the sender removes any that do not fit.
alter table public.push_subscriptions add constraint push_subscriptions_endpoint_service check (
  endpoint ~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)(/|$)'
) not valid;
