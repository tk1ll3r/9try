import { useQuery } from "@tanstack/react-query";
import { Share2, X } from "lucide-react";
import { useState } from "react";
import { t } from "../../../kernel/i18n";
import { useModule, useUserId } from "../../../kernel/session";
import { shareCard } from "../../../kernel/shareCard";
import { Button } from "../../../kernel/ui/Button";
import { hideRecap, recapWorthShowing } from "../domain/Week";
import { homeModule } from "../home.module";

/**
 * "Tuần qua của bạn": the last seven days in a few numbers, on Mode from Sunday evening to Monday night, with a
 * picture to share on a Story. Loaded only then.
 */
export default function WeekRecapCard({ onHide }: { onHide(): void }) {
  const home = useModule(homeModule);
  const userId = useUserId();
  const week = useQuery({ queryKey: ["home", "recap"], queryFn: () => home.recap(), staleTime: 10 * 60_000 });
  const [note, setNote] = useState("");
  if (!week.data || !recapWorthShowing(week.data)) return null;
  const data = week.data;
  const minutes = Math.round(data.practiceSeconds / 60);
  const stats: [string, string][] = [
    [t("khoảnh khắc"), String(data.moments)],
    [t("ngày có ảnh"), `${data.momentDays}/7`],
    [t("phút thiền & tập trung"), String(minutes)],
    [t("cảm xúc nhận được"), String(data.reactions)],
  ];

  function hide() {
    hideRecap(userId, new Date());
    onHide();
  }
  async function share() {
    setNote("");
    try {
      const result = await shareCard({ eyebrow: t("Tuần qua của tôi"), title: t("Bảy ngày, {0} khoảnh khắc", data.moments), stats, hue: "#8b5cf6" }, "tuan-qua");
      if (result === "saved") setNote(t("Đã lưu ảnh. Đăng lên Story của bạn nhé."));
    } catch { setNote(t("Chưa tạo được ảnh. Hãy thử lại.")); }
  }

  return <section aria-labelledby="recap-title" className="mode-setup-banner animate-rise p-4">
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Chủ nhật này")}</p>
        <h2 id="recap-title" className="font-display text-lg font-extrabold leading-snug">{t("Tuần qua của bạn")}</h2>
      </div>
      <button type="button" aria-label={t("Ẩn tuần này")} onClick={hide} className="pressable -mr-1 -mt-1 grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)]"><X size={18} aria-hidden="true" /></button>
    </div>
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {stats.map(([label, value]) => <div key={label} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <dt className="text-xs text-[var(--muted)]">{label}</dt>
        <dd className="text-2xl font-black tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="mt-2 text-sm text-[var(--muted)]">{data.streak > 0 ? t("Chuỗi khoảnh khắc {0} ngày · {1} tin nhắn đã gửi", data.streak, data.messages) : t("{0} tin nhắn đã gửi", data.messages)}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button onClick={() => void share()} className="!rounded-full !px-4"><Share2 size={16} aria-hidden="true" /> {t("Chia sẻ lên Story")}</Button>
      {note && <p role="status" className="text-sm font-semibold">{note}</p>}
    </div>
  </section>;
}
