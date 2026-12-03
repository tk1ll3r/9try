import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import { SectionGlyph } from "./CryptoGlyphs";
import { useNow } from "./live";
import { key, relative, short } from "./ui";

type Dot = "ok" | "warn" | "bad" | "none";
const dots: Record<Dot, string> = {
  ok: "bg-[var(--ops-ok)]",
  warn: "bg-[var(--ops-warn)]",
  bad: "bg-[var(--ops-danger)]",
  none: "bg-[var(--ops-muted)]",
};

interface TileData {
  to: string;
  label: string;
  value: ReactNode;
  ariaValue: string;
  sub: string;
  dot: Dot;
  readAt: number;
  every: number;
  glyph: string;
}

const Tile = memo(function Tile({ tile, stale }: { tile: TileData; stale: boolean }) {
  return (
    <Link
      to={tile.to}
      aria-label={`${tile.label}: ${tile.ariaValue}, ${tile.sub}`}
      className="ops-telemetry-tile flex min-h-[4.25rem] min-w-0 cursor-pointer flex-col justify-center px-2.5 py-2 text-[var(--ops-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)] sm:px-3"
    >
      <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
        <span className={`size-2 shrink-0 rounded-full ${dots[tile.dot]}`} aria-hidden="true" />
        <SectionGlyph id={tile.glyph} size={13} className="shrink-0" />
        <span className="min-w-0 truncate">{tile.label}</span>
        {stale && (
          <span className="ml-auto shrink-0 rounded bg-[var(--ops-warn-bg)] px-1 font-mono text-xs font-bold text-[var(--ops-warn)]">
            {t("cũ")}
          </span>
        )}
      </span>
      <span className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-[var(--ops-ink)]">{tile.value}</span>
      <span className="truncate text-xs text-[var(--ops-muted)]">{tile.sub}</span>
    </Link>
  );
});

/** Compact 6-tile live cryptographic health ribbon (1 crisp row on xl desktop, 4+expand on phone). */
export const StatusBar = memo(function StatusBar({ api }: { api: CryptoConsoleApi }) {
  const [more, setMore] = useState(false);
  const now = useNow(5000);
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview(), refetchInterval: 30_000, refetchIntervalInBackground: false, staleTime: 25_000 });
  const keys = useQuery({ queryKey: key("keys"), queryFn: () => api.keys(), refetchInterval: 60_000, refetchIntervalInBackground: false, staleTime: 50_000 });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard(), refetchInterval: 15_000, refetchIntervalInBackground: false, staleTime: 10_000 });

  const data = overview.data;
  const activeKey = keys.data?.items.find(item => item.status === "active");
  const overlap = keys.data?.items.filter(item => item.status === "verify").length ?? 0;
  const blocked = guard.data ? guard.data.items.length : null;
  const detections = data?.detections;
  const audit = data?.audit;

  const gatewayVal = overview.isError ? t("mất kết nối") : data ? t("hoạt động") : "…";
  const detectVal = detections ? t("{0} đang mở", detections.open) : overview.isError ? "—" : "…";
  const auditVal = audit
    ? audit.failed_batches ? t("{0} lô lỗi", audit.failed_batches)
    : audit.pending_events ? t("{0} chờ ký", audit.pending_events)
    : t("đã niêm phong")
    : overview.isError ? "—" : "…";
  const attVal = data?.attestation === "enforced" ? t("đang bật") : data?.attestation === "off" ? t("đang tắt") : overview.isError ? "—" : "…";
  const keyVal = activeKey ? `${activeKey.alg} · ${short(activeKey.kid, 10)}` : keys.isError ? "—" : "…";
  const guardVal = blocked === null ? (guard.isError ? "—" : "…") : blocked ? t("{0} đang chặn", blocked) : t("thông thoáng");

  const tiles: TileData[] = [
    {
      to: "/crypto/telemetry",
      label: "Gateway",
      glyph: "telemetry",
      dot: overview.isError ? "bad" : data ? "ok" : "none",
      readAt: overview.dataUpdatedAt,
      every: 30_000,
      value: gatewayVal,
      ariaValue: gatewayVal,
      sub: overview.dataUpdatedAt ? relative(overview.dataUpdatedAt, now) : t("đang kết nối"),
    },
    {
      to: "/crypto/detections",
      label: "H1–H13",
      glyph: "detections",
      dot: !detections ? "none" : detections.critical_open ? "bad" : detections.open ? "warn" : "ok",
      readAt: overview.dataUpdatedAt,
      every: 30_000,
      value: detectVal,
      ariaValue: detectVal,
      sub: detections?.critical_open ? t("{0} nghiêm trọng", detections.critical_open) : t("0 nghiêm trọng"),
    },
    {
      to: "/crypto/audit",
      label: "Merkle Audit",
      glyph: "audit",
      dot: !audit ? "none" : audit.failed_batches ? "bad" : audit.batches === 0 || audit.pending_events >= 200 ? "warn" : "ok",
      readAt: overview.dataUpdatedAt,
      every: 30_000,
      value: auditVal,
      ariaValue: auditVal,
      sub: audit?.last_sealed_at ? relative(audit.last_sealed_at, now) : t("chưa niêm phong"),
    },
    {
      to: "/crypto/keys?tab=sessions",
      label: "DB HMAC",
      glyph: "access",
      dot: data?.attestation === "enforced" ? "ok" : data?.attestation === "off" ? "warn" : "none",
      readAt: overview.dataUpdatedAt,
      every: 30_000,
      value: attVal,
      ariaValue: attVal,
      sub: data?.attestation === "enforced" ? t("bắt buộc qua Gateway") : t("cần cấu hình secret"),
    },
    {
      to: "/crypto/keys",
      label: t("Khóa JWKS"),
      glyph: "keys",
      dot: !activeKey ? "none" : activeKey.origin === "ephemeral" ? "bad" : overlap ? "warn" : "ok",
      readAt: keys.dataUpdatedAt,
      every: 60_000,
      value: keyVal,
      ariaValue: keyVal,
      sub: overlap ? t("{0} khóa chuyển tiếp", overlap) : activeKey?.origin === "ephemeral" ? t("khóa tạm") : t("ổn định"),
    },
    {
      to: "/crypto/detections?tab=guard",
      label: "Edge Guard",
      glyph: "guard",
      dot: blocked === null ? "none" : blocked ? "warn" : "ok",
      readAt: guard.dataUpdatedAt,
      every: 15_000,
      value: guardVal,
      ariaValue: guardVal,
      sub: t("lọc 0 µs trước chữ ký"),
    },
  ];

  return (
    <section aria-label={t("Trạng thái Gateway")}>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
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
        className="ops-icon-button ops-sm-only mt-2 w-full"
      >
        {more ? t("Thu gọn") : t("Khóa JWKS & Edge Guard")}
        <ChevronDown size={15} className={`transition-transform duration-150 ${more ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
    </section>
  );
});
