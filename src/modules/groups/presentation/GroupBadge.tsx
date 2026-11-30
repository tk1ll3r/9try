import { Award, Crown, Flame, Sprout, Star, UsersRound, Zap, type LucideIcon } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { groupBadgeInfo, groupBadgeMilestones, groupBadgeRank, nextGroupBadge, type GroupBadgeTier, type GroupSummary } from "../domain/Group";
import { useMyGroups } from "./useGroups";

// Opened only when a user taps a badge chip, keeping DialogPanel out of the home boot closure.
const GroupBadgeDialog = lazy(() => import("./GroupBadgeDialog").then(m => ({ default: m.GroupBadgeDialog })));

const tierIcons: Record<Exclude<GroupBadgeTier, "none">, LucideIcon> = {
  spark: Sprout,
  active: Flame,
  close: Zap,
  bonded: Star,
  legend: Crown,
};

function TierIcon({ tier, size = 13, className = "" }: { tier: Exclude<GroupBadgeTier, "none">; size?: number; className?: string }) {
  const Icon = tierIcons[tier];
  return <Icon size={size} strokeWidth={2.4} aria-hidden className={`shrink-0 ${className}`} />;
}

/** Compact Vibrant-Block badge pill representing a group's unlocked activity tier. */
export function GroupBadgePill({ tier, compact = false, className = "" }: {
  tier: GroupBadgeTier | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  const info = groupBadgeInfo(tier);
  if (!info) return null;
  return (
    <span
      data-tier={info.tier}
      data-dense={compact ? "" : undefined}
      title={t("Huy hiệu nhóm: {0}", info.label)}
      aria-label={t("Huy hiệu nhóm: {0}", info.label)}
      className={`group-badge-pill ${compact ? "group-badge-pill-compact" : ""} ${className}`}
    >
      <TierIcon tier={info.tier} size={compact ? 11 : 13} />
      {!compact && <span>{info.label}</span>}
    </span>
  );
}

/** Compact badge for a specific group id (used on group stories without statically pulling groups into Home). */
export function GroupMomentBadge({ groupId }: { groupId: string }) {
  const group = useMyGroups().data?.find(item => item.id === groupId);
  return <GroupBadgePill tier={group?.badgeTier} compact />;
}

/** Progress card showing a group's unlocked badge, activity counters, and next milestone roadmap. */
export function GroupBadgeProgressCard({ group }: { group: GroupSummary }) {
  const current = groupBadgeInfo(group.badgeTier);
  const progress = nextGroupBadge(group);
  const currentRank = groupBadgeRank(group.badgeTier);

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Award size={17} className="shrink-0 text-[var(--brand-ink)]" aria-hidden />
          <b className="text-sm">{t("Huy hiệu hoạt động nhóm")}</b>
        </div>
        {current ? <GroupBadgePill tier={group.badgeTier} /> : <span className="text-xs font-semibold text-[var(--muted)]">{t("Chưa mở mốc")}</span>}
      </div>

      <p className="mt-2 text-xs font-semibold text-[var(--muted)]">
        {t("{0} tin nhắn · {1} ảnh nhóm · {2} ngày hoạt động", group.messageCount, group.momentCount, group.activeDays)}
      </p>

      {progress.next ? (
        <div className="mt-2.5">
          <div className="flex items-center justify-between gap-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1">
              <TierIcon tier={progress.next.tier} size={13} />
              <span>{t("Mốc tiếp theo: {0} {1}", "", progress.next.label)}</span>
            </span>
            <span className="tabular-nums text-[var(--muted)]">{progress.percent}%</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)]" role="progressbar" aria-label={t("Huy hiệu hoạt động nhóm")} aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full w-full origin-left rounded-full bg-[var(--brand)] transition-transform duration-300" style={{ transform: `scaleX(${Math.max(0.04, progress.percent / 100)})` }} />
          </div>
          <p className="mt-1.5 text-xs text-[var(--muted)]">
            {progress.remainingMessages > 0 && progress.remainingDays > 0
              ? t("Cần thêm {0} tin nhắn và {1} ngày hoạt động.", progress.remainingMessages, progress.remainingDays)
              : progress.remainingMessages > 0
                ? t("Cần thêm {0} tin nhắn để mở mốc này.", progress.remainingMessages)
                : t("Cần thêm {0} ngày hoạt động để mở mốc này.", progress.remainingDays)}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-xs font-bold text-[var(--ok)]">{t("Nhóm đã chinh phục cấp huy hiệu cao nhất!")}</p>
      )}

      <ul className="mt-3 flex flex-wrap items-start justify-center gap-1" aria-label={t("Các mốc huy hiệu nhóm")}>
        {groupBadgeMilestones.map((milestone, index) => {
          const unlocked = index < currentRank;
          return (
            <li
              key={milestone.tier}
              title={`${milestone.label} (${milestone.minMessages}+ / ${milestone.minDays}d)`}
              className={`flex min-w-0 flex-1 basis-[3.25rem] flex-col items-center gap-1 rounded-xl border px-0.5 py-1.5 text-center ${unlocked ? "border-[var(--border)] bg-[var(--surface)] font-bold text-[var(--ink)] shadow-[var(--e1)]" : "border-transparent text-[var(--muted)]"}`}
            >
              <TierIcon tier={milestone.tier} size={16} className={unlocked ? "" : "opacity-50"} />
              {/* Each wide enough for a word: on a narrow phone a long name ("Huyền Thoại") goes onto two lines and the
                  row onto two rows, instead of out of the card or cut inside a word. */}
              <span className="max-w-full text-xs font-semibold leading-tight [overflow-wrap:normal]">{milestone.label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Horizontal strip of the user's groups that have reached an activity milestone.
 * Displayed above Story / Feed composers so group achievements shine right where people post.
 */
export function GroupBadgeStrip({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  const groups = useMyGroups();
  const [selected, setSelected] = useState<GroupSummary | null>(null);

  const earned = useMemo(() => (groups.data ?? [])
    .filter(group => group.badgeTier !== "none")
    .sort((a, b) => groupBadgeRank(b.badgeTier) - groupBadgeRank(a.badgeTier) || b.messageCount - a.messageCount), [groups.data]);

  if (earned.length === 0) return null;

  return (
    <>
      <div aria-label={t("Huy hiệu nhóm của bạn")} className={`group-badge-strip ${compact ? "group-badge-strip-compact" : ""} ${className}`}>
        <span className="group-badge-strip-label">
          <Award size={13} aria-hidden />
          <span>{t("Huy hiệu nhóm")}</span>
        </span>
        <ul className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1 pr-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {earned.map(group => {
            const info = groupBadgeInfo(group.badgeTier)!;
            return (
              <li key={group.id} className="shrink-0">
                <button
                  type="button"
                  data-tier={info.tier}
                  onClick={() => setSelected(group)}
                  className="group-badge-chip pressable"
                  aria-label={t("{0} — Huy hiệu nhóm: {1}", group.name, info.label)}
                >
                  {group.avatarUrl
                    ? <Avatar name={group.name} src={group.avatarUrl} className="size-6 shrink-0 bg-[var(--ink)] text-xs font-black text-[var(--paper)]" />
                    : <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={12} /></span>}
                  <span className="max-w-[7.5rem] truncate">{group.name}</span>
                  <span aria-hidden className="group-badge-chip-tier inline-flex items-center gap-1"><TierIcon tier={info.tier} size={12} />{!compact && info.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {selected && (
        <Suspense fallback={null}>
          <GroupBadgeDialog group={selected} onClose={() => setSelected(null)} />
        </Suspense>
      )}
    </>
  );
}
