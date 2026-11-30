import { Flower2 } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { clock } from "../domain/Meditation";
import { useSit } from "./useMeditation";

/** A sit that is going on, at the top of every other screen: its time, or that it waits to go on. */
export function LivePill() {
  const { sit, view } = useSit();
  const [, setTick] = useState(0);
  const going = view.phase === "sitting" || view.phase === "paused" || view.phase === "away";
  useEffect(() => {
    if (view.phase !== "sitting") return;
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => setTick(value => value + 1), 1000);
      }
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else { setTick(value => value + 1); start(); }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [view.phase]);
  if (!going) return null;
  return createPortal(<Link to="/meditate/session" className="live-pill glass-pill pressable flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-bold text-[var(--ink)]">
    <Flower2 size={16} className="text-pink-500" aria-hidden />
    {view.phase === "sitting" ? <><span className="live-dot" aria-hidden />{view.kind === "chant" ? t("Đang tụng kinh") : t("Đang thiền")} · <span className="tabular-nums">{clock(sit.elapsed())}</span></>
      : <>{t("Đã tạm dừng")} · <span className="text-pink-600 dark:text-pink-300">{t("Tiếp tục")}</span></>}
  </Link>, document.body);
}
