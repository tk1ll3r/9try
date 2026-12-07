import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import type { SocOrg, SweepResult } from "../domain/CryptoGateway";
import { key } from "./ui";

// Live state shared by the SOC console frame and its sections:
//   - a visibility-aware ticking clock (`useNow`)
//   - active multi-org selection (`SocOrgContext`, persisted per browser)
//   - cache invalidation after a manual hunt run (`refreshAfterSweep`)
//
// Background automatic detection sweeps (`useSweep`) were removed in P2 now that Postgres pg_cron
// (`soc-tick`) and the minute Worker cron execute continuous ingestion and hunts server-side.

/** The current time, updated every `everyMs` while the document is visible. */
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      stop();
      if (typeof document !== "undefined" && document.hidden) return;
      timer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        setNow(Date.now());
      }, everyMs);
    };
    start();
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        setNow(Date.now());
        start();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [everyMs]);
  return now;
}

/** After a manual hunt run found or sealed something, the views that show it read again. */
export function refreshAfterSweep(client: ReturnType<typeof useQueryClient>, result: SweepResult) {
  if (result.inserted > 0 || result.updated > 0) void client.invalidateQueries({ queryKey: key("detections") });
  if (result.sealed > 0) void client.invalidateQueries({ queryKey: key("audit") });
  if (result.inserted > 0 || result.sealed > 0) void client.invalidateQueries({ queryKey: key("overview") });
  void client.invalidateQueries({ queryKey: key("soc-jobs") });
}

export interface SocOrgContextValue {
  org: string;
  orgs: SocOrg[];
  setOrg: (slug: string) => void;
}

const DEFAULT_ORG: SocOrgContextValue = { org: "9try", orgs: [], setOrg: () => {} };
export const SocOrgContext = createContext<SocOrgContextValue>(DEFAULT_ORG);

export function useSocOrg(): SocOrgContextValue {
  return useContext(SocOrgContext);
}
