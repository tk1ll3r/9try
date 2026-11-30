import { useEffect, useRef, useState } from "react";
import { locale } from "../../kernel/i18n";
import { supabase } from "../../kernel/supabase";

export interface PublicSiteMetrics {
  users: bigint | null;
  visits: bigint | null;
  /** Actions per hour of the day, 0h to 23h Vietnam time, over the last 50 days; null until read. */
  hours: number[] | null;
}

type DatabaseMetrics = PublicSiteMetrics;

function count(value: unknown): bigint | null {
  try {
    const parsed = typeof value === "bigint" ? value : BigInt(String(value));
    return parsed >= 0n ? parsed : null;
  } catch {
    return null;
  }
}

/** 24 whole numbers, or nothing: a server without the column (before 0119) gives none. */
export function hoursOf(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== 24) return null;
  const hours = value.map(Number);
  return hours.every(hour => Number.isInteger(hour) && hour >= 0) ? hours : null;
}

function decode(data: unknown): DatabaseMetrics | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const values = row as { total_users?: unknown; total_visits?: unknown; hourly_activity?: unknown };
  const users = count(values.total_users);
  const visits = count(values.total_visits);
  return users === null || visits === null ? null : { users, visits, hours: hoursOf(values.hourly_activity) };
}

async function callMetrics(name: "get_public_site_metrics" | "record_public_landing_view"): Promise<DatabaseMetrics | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc(name);
    return error ? null : decode(data);
  } catch {
    return null;
  }
}

/** Count the page opening once; read the numbers again every minute while the page is visible. */
export function usePublicSiteMetrics(): PublicSiteMetrics {
  const [metrics, setMetrics] = useState<PublicSiteMetrics>({ users: null, visits: null, hours: null });
  // React StrictMode repeats effects once in development; share the first request across that replay.
  const firstDatabaseRequest = useRef<Promise<DatabaseMetrics | null> | null>(null);

  useEffect(() => {
    let mounted = true;
    const refresh = (initial = false) => {
      if (!initial && document.visibilityState !== "visible") return;
      if (initial && supabase) firstDatabaseRequest.current ??= callMetrics("record_public_landing_view");
      if (supabase) {
        const databaseRequest = initial ? firstDatabaseRequest.current! : callMetrics("get_public_site_metrics");
        void databaseRequest.then(value => {
          if (mounted && value) setMetrics(value);
        });
      }
    };
    refresh(true);
    const onVisibility = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => { void refresh(); }, 60_000);
    return () => { mounted = false; document.removeEventListener("visibilitychange", onVisibility); window.clearInterval(timer); };
  }, []);

  return metrics;
}

export function formatPublicMetric(value: bigint | null): string {
  return value === null ? "—" : new Intl.NumberFormat(locale).format(value);
}
