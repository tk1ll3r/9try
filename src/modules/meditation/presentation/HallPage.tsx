import { useMemo } from "react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { badges, duration, levels, meditationName, nameLevel, type HallPerson, type Honor } from "../domain/Meditation";
import { LevelChip, RankAvatar, RankMedalBadge } from "./rank";
import { useHall, useMeditationProfile } from "./useMeditation";

/** The hall of fame: the sangha (everyone with a Dharma name), the champions of each past week and month, the records, and your badges. */
export function HallPage() {
  const hall = useHall();
  const profile = useMeditationProfile();
  const periods = useMemo(() => {
    const grouped = new Map<string, Honor[]>();
    for (const honor of hall.data?.honors ?? []) {
      const key = `${honor.period}:${honor.periodStart}`;
      grouped.set(key, [...(grouped.get(key) ?? []), honor]);
    }
    return [...grouped.entries()].map(([key, honors]) => [key, [...honors].sort((a, b) => a.rank - b.rank)] as const);
  }, [hall.data?.honors]);
  const records = hall.data?.records;

  return <div className="space-y-5">
    <header>
      <p className="text-sm font-semibold text-[var(--muted)]">{t("Những người ngồi lâu nhất, mỗi tuần và mỗi tháng")}</p>
      <h1 className="mt-1 text-3xl font-black tracking-[-.04em]">{t("Bảng vinh danh")}</h1>
    </header>
    {hall.isError && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger)]">{errorMessage(hall.error, t("Không tải được bảng vinh danh."))}</p>}

    {hall.isPending ? <div role="status" aria-label={t("Đang tải bảng vinh danh")} className="space-y-3">
      <div className="skeleton h-28" />
      <div className="skeleton h-24" />
      <div className="skeleton h-24" />
    </div> : <>
      <section aria-label={t("Kỷ lục")} className="sit-screen grid gap-2 rounded-[var(--r-xl)] border border-[var(--border)] p-4 shadow-e3 sm:grid-cols-3">
        <Record title={t("Tổng thời gian")} person={records?.total ?? null} />
        <Record title={t("Một ngày nhiều nhất")} person={records?.day ?? null} />
        <Record title={t("Một lần ngồi lâu nhất")} person={records?.sit ?? null} />
      </section>

      <section aria-label={t("Tăng đoàn")} className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Tăng đoàn")}</h2>
        {hall.isSuccess && !hall.data.sangha.length && <p className="text-sm text-[var(--muted)]">{t("Chưa ai nhận pháp danh. Đủ {0} thiền là quy y Tam bảo và nhận pháp danh \"Thích …\".", duration(levels[nameLevel].from))}</p>}
        <ul className="grid gap-2 sm:grid-cols-2">{(hall.data?.sangha ?? []).map(member => <li key={member.userId} className="flex items-center gap-3 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <RankAvatar name={member.name} src={member.avatarUrl} level={member.level} className="size-10" />
          <span className="min-w-0 flex-1"><b className="block truncate">{meditationName({ name: member.name, level: member.level, dharmaName: member.dharmaName })}</b>
            <small className="flex items-center gap-2 text-xs text-[var(--muted)]"><LevelChip level={member.level} /><span className="truncate">{member.name}</span></small></span>
          <span className="text-sm tabular-nums text-[var(--muted)]">{duration(member.seconds)}</span>
        </li>)}</ul>
      </section>

      <section aria-label={t("Huy hiệu của bạn")}>
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Huy hiệu của bạn")}</h2>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Object.entries(badges).map(([id, badge]) => {
            const earned = profile.data?.badges.includes(id);
            return <li key={id} className={`rounded-[var(--r-md)] border-2 p-3 text-center ${earned ? "border-[var(--warn)] bg-[var(--warn-bg)]" : "border-dashed border-[var(--border)] bg-[var(--surface)]"}`}>
              {/* A badge not yet earned is greyed in its picture only; its words keep full contrast. */}
              <span className={`block text-2xl ${earned ? "" : "opacity-40 grayscale"}`} aria-hidden>{badge.emoji}</span>
              <b className="mt-1 block text-xs text-[var(--ink)]">{badge.label}</b>
              <small className="text-xs text-[var(--muted)]">{earned ? t("Đã đạt") : t("Chưa đạt")}</small>
            </li>;
          })}
        </ul>
      </section>

      <section aria-label={t("Quán quân")} className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Quán quân")}</h2>
        {hall.isSuccess && periods.length === 0 && <p className="text-sm text-[var(--muted)]">{t("Tuần đầu tiên đang diễn ra. Người dẫn đầu khi tuần kết thúc sẽ được vinh danh ở đây.")}</p>}
        {periods.map(([key, honors]) => <article key={key} className="rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="font-bold">{honors[0].period === "week" ? t("Tuần từ {0}", formatDay(honors[0].periodStart)) : t("Tháng {0}", formatMonth(honors[0].periodStart))}</h3>
          <ol className="mt-3 space-y-2">{honors.map(honor => <li key={honor.rank} className="flex items-center gap-3">
            <RankMedalBadge rank={honor.rank} />
            <Avatar name={honor.name} src={honor.avatarUrl} className="size-9 bg-[var(--ink)] text-sm font-bold text-[var(--paper)]" />
            <b className="min-w-0 flex-1 truncate">{honor.name}</b>
            <span className="text-sm tabular-nums text-[var(--muted)]">{duration(honor.seconds)}</span>
          </li>)}</ol>
        </article>)}
      </section>
    </>}
  </div>;
}

function Record({ title, person }: { title: string; person: HallPerson | null }) {
  return <div className="rounded-2xl bg-white/10 p-3">
    <p className="text-xs text-pink-100/80">{title}</p>
    {person ? <p className="mt-1 flex items-center gap-2"><Avatar name={person.name} src={person.avatarUrl} className="size-8 bg-pink-200 text-xs font-black text-[#1f1524]" />
      <span className="min-w-0"><b className="block truncate text-sm">{person.name}</b><small className="text-xs text-pink-100/85">{duration(person.seconds)}</small></span></p>
      : <p className="mt-1 text-sm text-pink-100/80">{t("Chưa có")}</p>}
  </div>;
}

const formatDay = (day: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric" }).format(new Date(`${day}T12:00:00`));
const formatMonth = (day: string) => new Intl.DateTimeFormat(locale, { month: "numeric", year: "numeric" }).format(new Date(`${day}T12:00:00`));
