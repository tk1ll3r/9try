import { useQuery } from "@tanstack/react-query";
import { Trophy, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { localDateKey } from "../../../../kernel/dates";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import type { Season, SeasonState } from "../../domain/Admin";
import { adminKey, ConfirmButton, dayLabel, Empty, Failed, Loading, number, useAct, useAdmin } from "../parts";

const stateNames: Record<SeasonState, string> = { upcoming: t("Sắp tới"), on: t("Đang diễn ra"), over: t("Đã xong") };
const stateTones: Record<SeasonState, string | undefined> = { upcoming: "warn", on: "ok", over: undefined };

function lastDay(season: Season): string {
  const end = new Date(`${season.startsOn}T00:00:00`);
  end.setDate(end.getDate() + season.days - 1);
  return localDateKey(end);
}

/** The 7-day challenge: its seasons and how far people got, a new season, and taking back one not yet begun. */
export default function Challenge() {
  const admin = useAdmin();
  const seasons = useQuery({ queryKey: [...adminKey, "seasons"], queryFn: () => admin.seasons() });
  const { run, busy, notice } = useAct();
  const [startsOn, setStartsOn] = useState(() => localDateKey(new Date()));
  const [title, setTitle] = useState(t("Thử thách 7 ngày"));
  const start = (event: FormEvent) => {
    event.preventDefault();
    run(async () => { await admin.startChallenge(startsOn, title.trim()); return t("Đã mở mùa thử thách. Mọi người được báo lúc 8 giờ ngày bắt đầu."); });
  };

  return <div className="space-y-4">
    {notice}
    <Card title={t("Mở mùa thử thách")} action={<Trophy size={18} aria-hidden="true" className="text-[var(--muted)]" />}>
      <form onSubmit={start} className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
        <label className="grid gap-1 text-sm font-semibold">{t("Tên mùa")}<input className="field" required minLength={2} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label className="grid gap-1 text-sm font-semibold">{t("Ngày bắt đầu")}<input className="field" type="date" required value={startsOn} onChange={event => setStartsOn(event.target.value)} /></label>
        <Button type="submit" disabled={busy}>{t("Mở mùa thử thách")}</Button>
      </form>
      <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{t("Mỗi ngày đủ một khoảnh khắc và 10 phút thiền, tụng hay tập trung (từ 4 giờ sáng tới 4 giờ sáng hôm sau). Đủ 7 ngày được huy hiệu.")}</p>
    </Card>

    <Card title={t("Các mùa")}>
      {seasons.isError ? <Failed error={seasons.error} /> : seasons.isPending ? <Loading /> : !seasons.data?.length ? <Empty>{t("Chưa mở mùa nào.")}</Empty> :
        <ul className="grid gap-2">{seasons.data.map(season => <li key={season.id} className="admin-row flex-wrap">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2"><b>{season.title}</b><span className="admin-badge" data-tone={stateTones[season.state]}>{stateNames[season.state]}</span></p>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("{0} – {1}", dayLabel(season.startsOn), dayLabel(lastDay(season)))}</p>
            {season.state !== "upcoming" && <p className="mt-1 text-sm">{t("{0} người tham gia · {1} người đủ {2} ngày · {3} huy hiệu", number(season.participants), number(season.finished), season.days, number(season.badges))}</p>}
          </div>
          {season.state === "upcoming" && <ConfirmButton label={t("Hủy mùa")} icon={<X size={16} aria-hidden="true" />} variant="danger" busy={busy}
            title={t("Hủy mùa “{0}”?", season.title)} description={t("Mùa chưa bắt đầu. Thông báo đã gửi cho mọi người cũng được gỡ.")}
            confirm={t("Hủy mùa")} onConfirm={() => run(async () => { await admin.cancelChallenge(season.id); return t("Đã hủy mùa thử thách."); })} />}
        </li>)}</ul>}
    </Card>
  </div>;
}
