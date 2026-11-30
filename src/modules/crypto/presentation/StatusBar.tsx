import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import { SectionGlyph } from "./CryptoGlyphs";
import { useNow } from "./live";
import { key, relative, short } from "./ui";

// The live state of the gateway under the console's title: each tile says one thing and opens the
// section where it is handled. Every value comes from the gateway; nothing here is assumed. A value is
// "live" only while its source answers: each tile says when it was read and turns "stale" once the last
// read is older than two refresh periods (design-system/9try/pages/crypto-console.md).

type Dot = "ok" | "warn" | "bad" | "none";
const dots: Record<Dot, string> = { ok: "bg-[var(--ok)]", warn: "bg-[var(--warn)]", bad: "bg-[var(--danger)]", none: "bg-[var(--muted)]" };
const words: Record<Dot, string> = { ok: "good", warn: "needs a look", bad: "problem", none: "unknown" };

interface TileData {
  to: string;
  label: string;
  glyph: string;
  value: ReactNode;
  ariaValue: string;
  sub: string;
  dot: Dot;
  readAt: number;
  every: number;
}

function countdown(seconds: number) {
  if (seconds <= 0) return "renewing";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} left`;
}

/** Isolated 1 Hz countdown so ticking the token timer never re-renders the entire StatusBar. */
const TokenCountdown = memo(function TokenCountdown({ expiresAt }: { expiresAt: number | null }) {
  const now = useNow(1000);
  if (expiresAt === null) return <>—</>;
  return <>{countdown(expiresAt - Math.floor(now / 1000))}</>;
});

const Tile = memo(function Tile({ tile, stale }: { tile: TileData; stale: boolean }) {
  return (
    <Link
      to={tile.to}
      aria-label={`${tile.label}: ${tile.ariaValue}, ${tile.sub} (${words[tile.dot]}${stale ? ", stale" : ""})`}
      className="ops-telemetry-tile flex min-h-[4.75rem] min-w-0 flex-col justify-center rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] px-2.5 py-2 text-[var(--ink)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color] duration-150 hover:border-[var(--muted)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] cursor-pointer sm:px-3"
    >
      <span className="flex min-w-0 items-center gap-1.5 text-xs font-bold text-[var(--muted)]">
        <span className={`size-2 shrink-0 rounded-full ${dots[tile.dot]}`} aria-hidden />
        <SectionGlyph id={tile.glyph} size={15} className="mr-0.5" />
        <span className="min-w-0 truncate">{tile.label}</span>
        {stale && (
          <span className="ml-auto shrink-0 rounded border border-[var(--edge)] bg-[var(--warn)] px-1 text-xs font-black text-[var(--paper)]">
            stale
          </span>
        )}
      </span>
      <span className="mt-1 truncate text-sm font-black tabular-nums text-[var(--ink)]">{tile.value}</span>
      <span className="truncate text-xs text-[var(--muted)]">{tile.sub}</span>
    </Link>
  );
});

export const StatusBar = memo(function StatusBar({ api }: { api: CryptoConsoleApi }) {
  // Coarse 15 s clock (paused when document.hidden) for relative timestamps & stale detection;
  // the 1 Hz token timer lives inside <TokenCountdown /> alone.
  const now = useNow(15_000);
  const [more, setMore] = useState(false);
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview(), refetchInterval: 30_000, refetchIntervalInBackground: false, staleTime: 20_000 });
  const keys = useQuery({ queryKey: key("keys"), queryFn: () => api.keys(), refetchInterval: 30_000, refetchIntervalInBackground: false, staleTime: 20_000 });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard(), refetchInterval: 15_000, refetchIntervalInBackground: false, staleTime: 10_000 });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me(), refetchInterval: 60_000, refetchIntervalInBackground: false, staleTime: 45_000 });

  const reachable = overview.isSuccess || keys.isSuccess;
  const failed = overview.isError && keys.isError;
  // A 429 means the gateway answered and refused: over the token or request budget for a minute.
  const limited = failed && [overview.error, keys.error].some(error => (error as { status?: number } | null)?.status === 429);
  const active = keys.data?.items.find(item => item.kid === keys.data?.active_kid);
  const overlap = keys.data?.items.filter(item => item.status === "verify").length ?? 0;
  const blocked = guard.data?.items.length ?? null;
  const detections = overview.data?.detections;
  const audit = overview.data?.audit;
  const expiresAt = me.data?.expires_at ?? null;
  const tokenLeft = expiresAt !== null ? expiresAt - Math.floor(now / 1000) : null;
  const attestation = overview.data?.attestation;

  const gatewayVal = limited ? "rate limited" : failed ? "unreachable" : reachable ? "answering" : "checking…";
  const detectionsVal = detections ? `${detections.open} open` : "—";
  const auditVal = audit ? (audit.pending_events ? `${audit.pending_events} unsealed` : "all sealed") : "—";
  const attestationVal = attestation ?? "—";
  const keyVal = active ? `${active.alg} · ${short(active.kid, 14)}` : "—";
  const tokenAriaVal = tokenLeft === null ? "—" : countdown(tokenLeft);
  const guardVal = blocked === null ? "—" : blocked ? `${blocked} blocked` : "nobody blocked";

  // The four that matter most come first: on a phone only they show until "More" is pressed.
  const tiles: TileData[] = [
    {
      to: "/crypto/telemetry", label: "Gateway", glyph: "telemetry",
      dot: limited ? "warn" : failed ? "bad" : reachable ? "ok" : "none",
      readAt: overview.dataUpdatedAt, every: 30_000,
      value: gatewayVal, ariaValue: gatewayVal,
      sub: limited ? "over budget: wait a minute" : failed ? "no answer from the gateway" : `read ${relative(overview.dataUpdatedAt || null, now)}`,
    },
    {
      to: "/crypto/detections", label: "Detections", glyph: "detections",
      dot: !detections ? "none" : detections.critical_open ? "bad" : detections.open ? "warn" : "ok",
      readAt: overview.dataUpdatedAt, every: 30_000,
      value: detectionsVal, ariaValue: detectionsVal,
      sub: detections ? `${detections.critical_open} critical` : "sweeps every minute",
    },
    {
      to: "/crypto/audit", label: "Security log", glyph: "audit",
      dot: !audit ? "none" : audit.failed_batches ? "bad" : !audit.batches ? "warn" : "ok",
      readAt: overview.dataUpdatedAt, every: 30_000,
      value: auditVal, ariaValue: auditVal,
      sub: audit ? (audit.last_sealed_at ? `sealed ${relative(audit.last_sealed_at, now)}` : "never sealed") : "chain + signed batches",
    },
    {
      to: "/crypto/access", label: "Attestation", glyph: "shield",
      dot: !attestation ? "none" : attestation === "enforced" ? "ok" : "warn",
      readAt: overview.dataUpdatedAt, every: 30_000,
      value: attestationVal, ariaValue: attestationVal,
      sub: attestation === "enforced" ? "no path around the gateway" : "the database accepts direct calls",
    },
    {
      to: "/crypto/keys", label: "Signing key", glyph: "keys",
      dot: !active ? "none" : active.origin === "ephemeral" ? "bad" : "ok",
      readAt: keys.dataUpdatedAt, every: 30_000,
      value: keyVal, ariaValue: keyVal,
      sub: active?.origin === "ephemeral" ? "temporary, not configured" : overlap ? `${overlap} more key in overlap` : "no other key accepted",
    },
    {
      to: "/crypto/access", label: "Your token", glyph: "access",
      dot: tokenLeft === null ? "none" : tokenLeft > 60 ? "ok" : "warn",
      readAt: me.dataUpdatedAt, every: 60_000,
      value: <TokenCountdown expiresAt={expiresAt} />, ariaValue: tokenAriaVal,
      sub: me.data ? `DPoP key ${short(me.data.jkt, 8)}` : "bound to this page",
    },
    {
      to: "/crypto/guard", label: "Guard", glyph: "guard",
      dot: blocked === null ? "none" : blocked ? "warn" : "ok",
      readAt: guard.dataUpdatedAt, every: 15_000,
      value: guardVal, ariaValue: guardVal,
      sub: "before any signature check",
    },
  ];
  const summary = `${detections ? `${detections.open} open detections` : ""}${blocked ? `, ${blocked} blocked` : ""}`;

  return (
    <section aria-label="Gateway status" className="mt-4">
      <p role="status" className="sr-only">{summary}</p>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {tiles.map((tile, index) => (
          <li key={tile.label} className={index >= 4 && !more ? "max-sm:hidden" : "min-w-0"}>
            <Tile tile={tile} stale={tile.readAt > 0 && now - tile.readAt > tile.every * 2} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-expanded={more}
        onClick={() => setMore(value => !value)}
        className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border-2 border-[var(--border)] bg-[var(--surface)] text-sm font-bold text-[var(--muted)] shadow-[2px_2px_0_var(--edge)] transition-[transform,box-shadow,border-color,color] hover:border-[var(--muted)] hover:text-[var(--ink)] hover:shadow-[3px_3px_0_var(--edge)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-0 active:translate-y-0 active:shadow-none sm:hidden"
      >
        {more ? "Less" : "Key, token and guard"} <ChevronDown size={16} className={`transition-transform duration-150 ${more ? "rotate-180" : ""}`} aria-hidden />
      </button>
    </section>
  );
});
