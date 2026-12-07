import { Clock, FolderPlus, Link2, MessageSquare, ShieldAlert, Sparkles, UserCheck, ArrowRightLeft } from "lucide-react";
import { t } from "../../../kernel/i18n";
import type { SocTimelineEntry } from "../domain/CryptoGateway";
import { Badge, When, time } from "./ui";

function kindMeta(kind: string) {
  switch (kind) {
    case "case_created":
      return { label: t("Mở hồ sơ"), icon: FolderPlus, alert: false };
    case "auto_grouped":
      return { label: t("Tự động gom"), icon: Sparkles, alert: false };
    case "alert_raised":
      return { label: t("Phát hiện cảnh báo"), icon: ShieldAlert, alert: true };
    case "status_change":
      return { label: t("Chuyển trạng thái"), icon: ArrowRightLeft, alert: false };
    case "assignment":
      return { label: t("Phân công"), icon: UserCheck, alert: false };
    case "alert_linked":
      return { label: t("Gắn cảnh báo"), icon: Link2, alert: false };
    case "alert_unlinked":
      return { label: t("Gỡ cảnh báo"), icon: Link2, alert: false };
    case "note":
    default:
      return { label: t("Ghi chú"), icon: MessageSquare, alert: false };
  }
}

/**
 * Quiet Signal chronological timeline for SOC cases and incident investigations.
 */
export function Timeline({ items, now }: { items: SocTimelineEntry[]; now?: number }) {
  if (!items.length) {
    return (
      <p className="rounded-[8px] border border-dashed border-[var(--q-line)] px-4 py-6 text-center text-xs text-[var(--q-muted)]">
        {t("Chưa có mốc sự kiện nào trong dòng thời gian.")}
      </p>
    );
  }

  return (
    <ol aria-label={t("Dòng thời gian sự cố")} className="relative space-y-3 border-l border-[var(--q-line-strong)] pl-5">
      {items.map(entry => {
        const meta = kindMeta(entry.kind);
        const Icon = meta.icon;
        const isCritical = entry.severity === "critical" || Boolean(entry.metadata && (entry.metadata as { reopened?: boolean }).reopened);

        return (
          <li key={entry.id} className="relative">
            <span
              aria-hidden="true"
              className={`absolute -left-[27px] top-1 flex size-5 items-center justify-center rounded-full border ${
                isCritical
                  ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
                  : "border-[var(--q-line-strong)] bg-[var(--q-panel)] text-[var(--q-ink)]"
              }`}
            >
              <Icon size={11} />
            </span>

            <div className="rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={isCritical ? "critical" : "quiet"}>{meta.label}</Badge>
                  {entry.severity ? (
                    <Badge tone={entry.severity === "critical" ? "critical" : entry.severity === "high" ? "alert" : "quiet"}>
                      {entry.severity}
                    </Badge>
                  ) : null}
                  {entry.actor ? (
                    <span className="font-mono text-xs text-[var(--q-muted)]">{entry.actor}</span>
                  ) : null}
                </div>
                <span className="inline-flex items-center gap-1 font-mono text-xs text-[var(--q-muted)]" title={time(entry.at)}>
                  <Clock size={11} aria-hidden="true" />
                  <When value={entry.at} now={now} />
                </span>
              </div>

              <p className="mt-1.5 break-words text-xs font-semibold leading-5 text-[var(--q-ink)]">
                {entry.title}
              </p>

              {entry.detail ? (
                <p className="mt-1 break-all font-mono text-xs text-[var(--q-muted)]">
                  {entry.detail}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
