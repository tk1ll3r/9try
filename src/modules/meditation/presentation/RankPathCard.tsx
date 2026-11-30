import { Check } from "lucide-react";
import { t } from "../../../kernel/i18n";
import { rankPrivilegeHint } from "../domain/BodhiTree";
import { duration, levels, meditationName, nameLevel, toNextLevel, type LevelStep, type MeditationProfile } from "../domain/Meditation";

const tierTone: Record<LevelStep["tier"], { badge: string; border: string; active: string }> = {
  lay: {
    badge: "text-slate-700 dark:text-slate-200",
    border: "border-slate-500/40",
    active: "border-[var(--edge)] bg-[var(--soft)]",
  },
  ordained: {
    badge: "text-amber-800 dark:text-amber-300",
    border: "border-amber-500/50",
    active: "border-amber-500 bg-[var(--warn-bg)]",
  },
  elder: {
    badge: "text-amber-900 dark:text-yellow-300",
    border: "border-amber-500/60",
    active: "border-amber-500 bg-[var(--warn-bg)]",
  },
};

/**
 * Clean 9-rank progression showcase on /meditate:
 * Displays current rank, progress bar toward the next rank, and a serene 3x3 ladder.
 */
export function RankPathCard({ profile, onPickName }: { profile: MeditationProfile; onPickName: () => void }) {
  const next = toNextLevel(profile.totalSeconds);
  const currentStep = levels[profile.level];
  const progressRatio = next
    ? Math.min(1, Math.max(0.02, (profile.totalSeconds - levels[next.step.level - 1].from) / (next.step.from - levels[next.step.level - 1].from)))
    : 1;
  const ladder = levels.slice(1); // Levels 1..9

  return <div className="space-y-4 rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
    {/* Current Rank Summary */}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Cấp bậc")}</p>
        <b className="block text-xl font-black text-[var(--ink)]">
          {profile.level > 0 ? t("Bậc {0} · {1}", profile.level, currentStep.title) : t("Bậc 0 · Sơ học")}
        </b>
        <p className="text-xs text-[var(--muted)]">
          {profile.dharmaName
            ? <span className="font-semibold text-[var(--ink)]">{meditationName({ name: t("Bạn"), level: profile.level, dharmaName: profile.dharmaName })} · </span>
            : null}
          {t("Tổng {0}", duration(profile.totalSeconds))}
        </p>
      </div>

      {profile.level >= nameLevel && !profile.dharmaName && <button type="button" onClick={onPickName}
        className="pressable inline-flex min-h-11 shrink-0 items-center rounded-full border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] px-4 text-sm font-bold text-[var(--warn)]">
        {t("Chọn pháp danh")}
      </button>}
    </div>

    {/* Progress Bar to Next Level */}
    {next ? <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-bold text-[var(--ink)]">{t("Bậc {0} · {1}", next.step.level, next.step.title)}</span>
        <span className="font-semibold tabular-nums text-[var(--muted)]">{duration(profile.totalSeconds)} / {duration(next.step.from)}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--paper)]" role="progressbar"
        aria-label={t("Đến {0}", next.step.title)}
        aria-valuemin={levels[next.step.level - 1].from} aria-valuemax={next.step.from} aria-valuenow={profile.totalSeconds}>
        <div className="h-full w-full origin-left rounded-full bg-amber-500 transition-transform duration-700 will-change-transform motion-reduce:transition-none"
          style={{ transform: `scaleX(${progressRatio})` }} />
      </div>
      <p className="mt-1.5 text-xs text-[var(--muted)]">
        {t("Còn {0} nữa để {1}", duration(next.left), next.step.goal)}
        {next.step.level === nameLevel ? ` · ${t("nhận pháp danh \"Thích …\"")}` : ""}
      </p>
    </div> : <p className="rounded-2xl border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--warn)]">
      {t("Bạn đã đi tới bậc cao nhất.")}
    </p>}

    {/* Compact 9-Level Ladder */}
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("9 bậc tu tập")}</h2>
        <span className="text-xs tabular-nums text-[var(--muted)]">{profile.level}/9</span>
      </div>
      <ol aria-label={t("Lộ trình 9 bậc tu tập")} className="grid grid-cols-3 gap-2">
        {ladder.map(step => {
          const achieved = profile.level >= step.level;
          const isCurrent = profile.level === step.level;
          const isNext = next?.step.level === step.level;
          const tone = tierTone[step.tier];
          const privilege = rankPrivilegeHint(step.level);
          return <li key={step.level}
            className={`flex flex-col gap-0.5 rounded-2xl border-2 px-3 py-2.5 transition-colors ${isCurrent ? `${tone.active} ring-1 ring-amber-400/70` : achieved ? `${tone.border} bg-[var(--soft)]` : isNext ? "border-dashed border-amber-500/70 bg-[var(--surface)]" : "border-dashed border-[var(--border)] bg-[var(--paper)]"}`}>
            <div className="flex items-center justify-between gap-1">
              <span className={`text-xs font-bold tabular-nums ${achieved || isNext ? tone.badge : "text-[var(--muted)]"}`}>{t("B{0}", step.level)}</span>
              {isCurrent
                ? <>
                  <span className="size-2 rounded-full bg-amber-400 sm:hidden" aria-label={t("Hiện tại")} />
                  <span className="hidden whitespace-nowrap rounded-full bg-amber-400 px-2 py-0.5 text-xs font-bold leading-none text-[#1f1524] sm:inline">{t("Hiện tại")}</span>
                </>
                : achieved
                  ? <Check size={13} strokeWidth={2.5} className="text-emerald-700 dark:text-emerald-400" aria-label={t("Đã đạt")} />
                  : null}
            </div>
            <b className={`truncate text-xs font-extrabold ${achieved || isNext ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}>{step.title}</b>
            <span className="text-xs tabular-nums text-[var(--muted)]">{duration(step.from)}</span>
            {privilege && <span className={`truncate text-xs font-medium ${achieved || isNext ? "text-amber-800 dark:text-amber-300" : "text-[var(--muted)]"}`} title={privilege}>
              {privilege}
            </span>}
          </li>;
        })}
      </ol>
    </div>
  </div>;
}
