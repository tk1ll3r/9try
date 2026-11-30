import { Suspense } from "react";
import { useRegistry } from "../../../kernel/session";
import { ProfileReminder } from "../../identity";
import { locale, t } from "../../../kernel/i18n";

/** What needs doing today. Each module adds its own card through `today`; a card with nothing to say stays away. */
export function TodayPage() {
  const { today } = useRegistry();
  return <div className="space-y-5">
    <header><p className="text-sm font-semibold text-[var(--muted)]">{new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(new Date())}</p>
      <h1 className="mt-1.5 text-4xl font-black leading-[1.16] tracking-[-.035em] sm:text-5xl">{t("Hôm nay mình có gì?")}</h1></header>
    <ProfileReminder />
    {/* Two columns on a wide screen via CSS Grid so expanding a card never triggers multi-column reflow. */}
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 xl:items-start">
      {today.map(({ card: TodayCard }, index) => <Suspense key={index} fallback={null}><TodayCard /></Suspense>)}
    </div>
  </div>;
}
