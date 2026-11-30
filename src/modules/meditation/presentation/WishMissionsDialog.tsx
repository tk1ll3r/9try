import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import {
  meditationStreakMilestones, missionStatusOf, momentStreakMilestones,
  type BodhiQuota, type MissionStatus,
} from "../domain/BodhiTree";
import { duration, levels, type MeditationProfile } from "../domain/Meditation";

export interface WishMissionsDialogProps {
  quota: BodhiQuota;
  profile: MeditationProfile | undefined;
  onClose: () => void;
  onOpenCompose: () => void;
}

/**
 * Floating Missions dialog for the Ancient Bodhi Wishing Tree:
 * Shows daily rank privileges, posting streak milestones, and meditation streak milestones.
 */
export function WishMissionsDialog({ quota, profile, onClose, onOpenCompose }: WishMissionsDialogProps) {
  const totalSeconds = profile?.totalSeconds ?? levels[quota.level].from;
  const nextMomentMilestone = momentStreakMilestones.find(days => quota.momentLongestStreak < days) ?? null;
  const nextMedMilestone = meditationStreakMilestones.find(days => quota.meditationLongestStreak < days) ?? null;

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} size="lg"
    title={t("Nhiệm vụ nhận lượt")}
    description={t("Đặc quyền hằng ngày và các mốc chuỗi để thêm lượt treo ước.")}>
    <div className="space-y-4">
      {/* Compact top quota strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] px-4 py-3">
        <div>
          <b className="block text-sm font-extrabold text-[var(--ink)]">
            {quota.availableCount > 0
              ? t("Đang có {0} lượt sẵn sàng", quota.availableCount)
              : t("Chưa có lượt sẵn sàng")}
          </b>
          <small className="text-xs text-[var(--muted)]">
            {t("{0} · Chuỗi đăng tin {1} ngày", quota.level > 0 ? levels[quota.level].title : t("Sơ học"), quota.momentLongestStreak)}
          </small>
        </div>
        {quota.availableCount > 0 && <button type="button" onClick={() => { onClose(); onOpenCompose(); }}
          className="pressable inline-flex min-h-11 items-center rounded-full bg-[var(--ink)] px-4 text-xs font-bold text-[var(--paper)]">
          {t("Viết điều ước")}
        </button>}
      </div>

      {/* Daily Rank Privileges */}
      <section aria-label={t("Đặc quyền hằng ngày")} className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Đặc quyền mỗi ngày")}</h3>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <DailyMissionCard
            title={t("Phật tử · Bậc 3")}
            reward={t("+1 lượt/ngày")}
            unlocked={quota.level >= 3}
            used={Math.min(quota.dailyUsed, 1)}
            limit={1}
            currentSeconds={totalSeconds}
            targetSeconds={levels[3].from}
          />
          <DailyMissionCard
            title={t("Đại đức · Bậc 7")}
            reward={t("+2 lượt/ngày · Lụa Vàng · Chuông")}
            unlocked={quota.level >= 7}
            used={quota.dailyUsed}
            limit={2}
            currentSeconds={totalSeconds}
            targetSeconds={levels[7].from}
          />
        </div>
      </section>

      {/* Posting Streak Milestones */}
      <section aria-label={t("Nhiệm vụ chuỗi đăng tin")} className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[var(--ink)]">{t("Chuỗi đăng tin")}</h3>
            <p className="text-xs text-[var(--muted)]">
              {nextMomentMilestone
                ? t("Kỷ lục {0} ngày · Mốc tiếp {1} ngày", quota.momentLongestStreak, nextMomentMilestone)
                : t("Đã đạt hết các mốc chuỗi đăng tin")}
            </p>
          </div>
          <Link to="/moments" onClick={onClose}
            className="pressable inline-flex min-h-11 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)]">
            {t("Đăng tin")}
          </Link>
        </div>

        {nextMomentMilestone && <ProgressTrack ratio={quota.momentLongestStreak / nextMomentMilestone} label={t("Tiến độ chuỗi đăng tin")} />}

        <ul className="flex flex-wrap gap-1.5">
          {momentStreakMilestones.map(days => {
            const st = missionStatusOf(quota.momentLongestStreak >= days, "moment_streak", `mstreak:${days}`, quota.tickets);
            return <MilestoneChip key={days} label={t("{0} ngày", days)} status={st} />;
          })}
        </ul>
      </section>

      {/* Meditation Streak Milestones */}
      <section aria-label={t("Nhiệm vụ chuỗi thiền")} className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[var(--ink)]">{t("Chuỗi thiền")}</h3>
            <p className="text-xs text-[var(--muted)]">
              {nextMedMilestone
                ? t("Kỷ lục {0} ngày · Từ 5 phút/ngày", quota.meditationLongestStreak)
                : t("Đã đạt hết các mốc chuỗi thiền")}
            </p>
          </div>
          <Link to="/meditate" onClick={onClose}
            className="pressable inline-flex min-h-11 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)]">
            {t("Đi thiền")}
          </Link>
        </div>

        {nextMedMilestone && <ProgressTrack ratio={quota.meditationLongestStreak / nextMedMilestone} label={t("Tiến độ chuỗi thiền")} />}

        <ul className="flex flex-wrap gap-1.5">
          {meditationStreakMilestones.map(days => {
            const st = missionStatusOf(quota.meditationLongestStreak >= days, "meditation_streak", `sstreak:${days}`, quota.tickets);
            return <MilestoneChip key={days} label={t("{0} ngày", days)} status={st} />;
          })}
        </ul>
      </section>
    </div>
  </DialogPanel>;
}

function DailyMissionCard({ title, reward, unlocked, used, limit, currentSeconds, targetSeconds }: {
  title: string; reward: string; unlocked: boolean; used: number; limit: number; currentSeconds: number; targetSeconds: number;
}) {
  const left = Math.max(0, limit - used);
  return <div className={`space-y-2 rounded-2xl border-2 p-3.5 ${unlocked ? "border-[var(--warn)] bg-[var(--warn-bg)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
    <div className="flex items-start justify-between gap-2">
      <div>
        <b className="block text-sm font-extrabold text-[var(--ink)]">{title}</b>
        <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">{reward}</span>
      </div>
      {unlocked
        ? <span className="rounded-full bg-[var(--ok-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--ok)]">
          {left > 0 ? t("Còn {0}/{1}", left, limit) : t("Đã dùng")}
        </span>
        : <span className="rounded-full bg-[var(--soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--muted)]">
          {t("Chưa mở")}
        </span>}
    </div>
    {!unlocked && <div className="space-y-1">
      <ProgressTrack ratio={currentSeconds / targetSeconds} label={title} />
      <p className="text-xs text-[var(--muted)]">{t("Còn {0}", duration(Math.max(0, targetSeconds - currentSeconds)))}</p>
    </div>}
  </div>;
}

function MilestoneChip({ label, status }: { label: string; status: MissionStatus }) {
  const cls = status === "ready"
    ? "border-[var(--warn)] bg-[var(--warn-bg)] text-[var(--warn)]"
    : status === "claimed"
      ? "border-[var(--ok)] bg-[var(--ok-bg)] text-[var(--ok)]"
      : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]";
  return <li className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1 text-xs font-semibold ${cls}`}>
    {status === "claimed" && <Check size={12} strokeWidth={2.75} aria-hidden />}
    {status === "ready" && <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />}
    <span>{label}</span>
    {status === "ready" && <span className="font-bold">+1</span>}
  </li>;
}

function ProgressTrack({ ratio, label }: { ratio: number; label: string }) {
  const clamped = Math.min(1, Math.max(0, ratio));
  return <div className="h-1.5 overflow-hidden rounded-full bg-[var(--paper)]" role="progressbar"
    aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)}>
    <div className="h-full origin-left rounded-full bg-amber-400 transition-transform duration-500"
      style={{ transform: `scaleX(${Math.max(0.03, clamped)})` }} />
  </div>;
}
