import { ArrowRightLeft, Clock, FolderPlus, Link2, MessageSquare, ShieldAlert, Sparkles, Unlink, UserCheck } from "lucide-react";
import { t } from "../../../kernel/i18n";
import type { SocTimelineEntry } from "../domain/CryptoGateway";
import { Badge, When, severityLabel, severityTone, time, type Tone } from "./ui";

function statusVi(raw: string): string {
  switch (raw.toLowerCase()) {
    case "open": return t("Đang mở");
    case "triaged":
    case "acknowledged": return t("Đã sàng lọc");
    case "investigating": return t("Đang điều tra");
    case "contained": return t("Đã cô lập");
    case "resolved": return t("Đã xử lý");
    case "closed": return t("Đã đóng");
    default: return raw;
  }
}

function dispVi(raw: string): string {
  switch (raw.toLowerCase()) {
    case "true_positive": return t("Dương tính thật");
    case "false_positive": return t("Cảnh báo nhầm");
    case "benign": return t("Lành tính");
    case "duplicate": return t("Trùng lặp");
    default: return raw;
  }
}

function localizeSystemTitle(raw: string): string {
  const s = raw.trim();

  // "Opened CS-0002 (critical) with 1 linked alert(s)" or "Opened CS-0002 (high)"
  const opened = /^Opened\s+(CS-\d+)\s+\((\w+)\)(?:\s+with\s+(\d+)\s+linked alert\(s\))?$/i.exec(s);
  if (opened) {
    return opened[3]
      ? t("Mở hồ sơ {0} ({1}) kèm {2} cảnh báo", opened[1], severityLabel(opened[2]), opened[3])
      : t("Mở hồ sơ {0} ({1})", opened[1], severityLabel(opened[2]));
  }

  // "Status open -> closed [true_positive]: note"
  const statusMove = /^Status\s+(\w+)\s*->\s*(\w+)(?:\s*\[(\w+)\])?(?::\s*(.+))?$/i.exec(s);
  if (statusMove) {
    const base = t("Chuyển trạng thái: {0} → {1}", statusVi(statusMove[1]), statusVi(statusMove[2]));
    const withDisp = statusMove[3] ? `${base} (${dispVi(statusMove[3])})` : base;
    return statusMove[4] ? `${withDisp} — ${statusMove[4]}` : withDisp;
  }

  // "Auto-grouped 2 alert(s) for entity X (max severity: high)."
  const autoGrp = /^Auto-grouped\s+(\d+)\s+alerts?(?:\(s\))?\s+(?:for|sharing)\s+entity\s+(.+?)\s+\(max severity:\s*(\w+)\)\.?$/i.exec(s);
  if (autoGrp) {
    return t("Tự động gom {0} cảnh báo cho thực thể {1} (mức cao nhất: {2}).", autoGrp[1], autoGrp[2], severityLabel(autoGrp[3]));
  }

  // "Auto-linked 1 alert(s) sharing entity X within 2h window."
  const autoLink = /^Auto-linked\s+(\d+)\s+alert\(s\)\s+sharing\s+entity\s+(.+?)\s+within\s+2h\s+window\.?$/i.exec(s);
  if (autoLink) {
    return t("Tự động gắn thêm {0} cảnh báo cùng thực thể {1} (cửa sổ 2 giờ).", autoLink[1], autoLink[2]);
  }

  // "Linked alert #101 (H6 · critical)" / "Unlinked alert #101 (H6)"
  const linked = /^Linked\s+alert\s+#(\d+)\s+\(([^)]+)\)$/i.exec(s);
  if (linked) return t("Gắn cảnh báo #{0} ({1})", linked[1], linked[2]);
  const unlinked = /^Unlinked\s+alert\s+#(\d+)\s+\(([^)]+)\)$/i.exec(s);
  if (unlinked) return t("Gỡ liên kết cảnh báo #{0} ({1})", unlinked[1], unlinked[2]);

  if (/^Cleared case assignee\.?$/i.test(s)) return t("Đã bỏ phân công người phụ trách.");
  const assigned = /^Assigned case to\s+(.+?)\.?$/i.exec(s);
  if (assigned) return t("Đã phân công hồ sơ cho {0}.", assigned[1]);

  return s;
}

function deduplicateTimeline(items: SocTimelineEntry[]): SocTimelineEntry[] {
  const hasAutoGroupNote = items.some(e => e.id.startsWith("note-") && e.kind === "auto_grouped");
  return items.filter(entry => {
    // Drop redundant synthetic case-created wrapper when an auto_grouped note already describes creation cleanly.
    if (hasAutoGroupNote && entry.id.startsWith("case-created-") && entry.kind === "auto_grouped") {
      return false;
    }
    return true;
  });
}

function kindMeta(kind: string, reopened: boolean): { label: string; icon: typeof Clock; tone: Tone } {
  if (reopened) return { label: t("Mở lại"), icon: ArrowRightLeft, tone: "warn" };
  switch (kind) {
    case "case_created":
      return { label: t("Mở hồ sơ"), icon: FolderPlus, tone: "info" };
    case "auto_grouped":
      return { label: t("Tự động gom"), icon: Sparkles, tone: "info" };
    case "alert_raised":
      return { label: t("Phát hiện cảnh báo"), icon: ShieldAlert, tone: "warn" };
    case "status_change":
      return { label: t("Chuyển trạng thái"), icon: ArrowRightLeft, tone: "info" };
    case "assignment":
      return { label: t("Phân công"), icon: UserCheck, tone: "quiet" };
    case "alert_linked":
      return { label: t("Gắn cảnh báo"), icon: Link2, tone: "info" };
    case "alert_unlinked":
      return { label: t("Gỡ cảnh báo"), icon: Unlink, tone: "quiet" };
    case "note":
    default:
      return { label: t("Ghi chú phân tích"), icon: MessageSquare, tone: "ok" };
  }
}

/**
 * Refined Quiet SOC chronological timeline with auto-group deduplication and Vietnamese system-note formatting.
 */
export function Timeline({ items, now }: { items: SocTimelineEntry[]; now?: number }) {
  const entries = deduplicateTimeline(items);

  if (!entries.length) {
    return (
      <p className="rounded-[12px] border border-dashed border-[var(--q-line)] px-4 py-6 text-center text-xs text-[var(--q-muted)]">
        {t("Chưa có mốc sự kiện nào trong dòng thời gian.")}
      </p>
    );
  }

  return (
    <ol aria-label={t("Dòng thời gian sự cố")} className="relative space-y-3 border-l-2 border-[var(--q-line)] pl-6">
      {entries.map(entry => {
        const reopened = Boolean(entry.metadata && (entry.metadata as { reopened?: boolean }).reopened);
        const meta = kindMeta(entry.kind, reopened);
        const Icon = meta.icon;
        const isCritical = entry.severity === "critical";
        const badgeTone: Tone = isCritical ? "critical" : entry.severity ? severityTone(entry.severity) : meta.tone;

        const nodeClass = isCritical
          ? "border-[var(--q-sig)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]"
          : meta.tone === "ok"
            ? "border-[color-mix(in_srgb,var(--q-ok)_50%,transparent)] bg-[var(--q-ok-soft)] text-[var(--q-ok-ink)]"
            : meta.tone === "warn"
              ? "border-[color-mix(in_srgb,var(--q-warn)_50%,transparent)] bg-[var(--q-warn-soft)] text-[var(--q-warn-ink)]"
              : meta.tone === "info"
                ? "border-[color-mix(in_srgb,var(--q-info)_45%,transparent)] bg-[var(--q-info-soft)] text-[var(--q-info-ink)]"
                : "border-[var(--q-line-strong)] bg-[var(--q-panel)] text-[var(--q-muted)]";

        const actorText = entry.actor === "system" ? t("Hệ thống tự động") : entry.actor;

        return (
          <li key={entry.id} className="relative">
            <span
              aria-hidden="true"
              className={`absolute -left-[35px] top-1.5 flex size-6 items-center justify-center rounded-full border ${nodeClass}`}
            >
              <Icon size={12} />
            </span>

            <div className="rounded-[12px] border border-[var(--q-line)] bg-[var(--q-soft)] px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={badgeTone}>{meta.label}</Badge>
                  {entry.severity ? (
                    <Badge tone={severityTone(entry.severity)} mark>{severityLabel(entry.severity)}</Badge>
                  ) : null}
                  {actorText ? (
                    <span className="text-xs font-medium text-[var(--q-muted)]">{actorText}</span>
                  ) : null}
                </div>
                <span className="inline-flex items-center gap-1 font-mono text-xs text-[var(--q-muted)]" title={time(entry.at)}>
                  <Clock size={11} aria-hidden="true" />
                  <When value={entry.at} now={now} />
                </span>
              </div>

              <p className="mt-1.5 break-words text-xs font-semibold leading-5 text-[var(--q-ink)]">
                {localizeSystemTitle(entry.title)}
              </p>

              {entry.detail && entry.kind !== "alert_raised" ? (
                <p className="mt-1 break-words text-xs text-[var(--q-muted)]">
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
