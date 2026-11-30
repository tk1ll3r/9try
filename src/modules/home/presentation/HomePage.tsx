import { AtSign, Bell, Camera, Check, Newspaper, Sparkles, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useGuideDue } from "../../../kernel/guide";
import { t } from "../../../kernel/i18n";
import { useModule, useUserId } from "../../../kernel/session";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../../kernel/ui/Button";
import { FeedSection, useFeedNews } from "../../feed";
import { useProfile } from "../../identity";
import { ModeNow } from "../../presence";
import { recapDue, recapHidden } from "../domain/Week";
import { homeModule } from "../home.module";

// Loaded only on the first visits, when the guide is due, or when the user taps "Thiết lập ngay".
const ModeGuide = lazy(() => import("./ModeGuide"));
// Only on Sunday evening and Monday: the week in numbers.
const WeekRecapCard = lazy(() => import("./WeekRecapCard"));
// Only while a season of the 7-day challenge is on or about to start.
const ChallengeCard = lazy(() => import("./ChallengeCard"));
const setupStepIndex = 4;

/**
 * The Mode screen the app opens on: friends' modes over the day's photos, the person's mode at their
 * foot, then the feed (beside them on a wide screen).
 * The feed's code loads after that is drawn, so the first thing a person sees does not wait for it.
 * A button in the header says how many posts came in since the last look and goes down to them.
 */
export function HomePage() {
  const { count, markSeen } = useFeedNews();
  const userId = useUserId();
  const profile = useProfile();
  const guide = useGuideDue("mode", userId);
  const [setupOpen, setSetupOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  // Read once when the screen opens; hiding is per week and per device (WeekRecapCard).
  const [recapShown, setRecapShown] = useState(() => recapDue(new Date()) && !recapHidden(userId, new Date()));
  const home = useModule(homeModule);
  const challenge = useQuery({ queryKey: ["home", "challenge"], queryFn: () => home.challenge(), staleTime: 5 * 60_000 });
  const feed = useRef<HTMLElement>(null);
  // The screen of one post hands this over, so "back" lands on the feed and not at the top.
  const wantsFeed = !!(useLocation().state as { feed?: unknown } | null)?.feed;

  const toFeed = (smooth: boolean) => feed.current?.scrollIntoView({
    behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant", block: "start",
  });
  useEffect(() => { if (wantsFeed) toFeed(false); }, [wantsFeed]);
  // The posts count as looked at once the feed has been on screen for a moment, and again when the reader
  // leaves it: what came in while they were reading is not news.
  useEffect(() => {
    const section = feed.current;
    if (!section || typeof IntersectionObserver === "undefined") return;
    let timer: number | undefined;
    let looked = false;
    const watcher = new IntersectionObserver(entries => {
      const inView = entries.some(entry => entry.isIntersecting);
      window.clearTimeout(timer);
      if (inView) timer = window.setTimeout(() => { looked = true; markSeen(); }, 1200);
      else if (looked) markSeen();
    }, { rootMargin: "0px 0px -40% 0px" });
    watcher.observe(section);
    return () => { watcher.disconnect(); window.clearTimeout(timer); };
  }, [markSeen]);

  const missingUsername = !!profile.data && !profile.data.username;
  const hasAvatar = !!profile.data?.avatarUrl;

  return <div className="space-y-4">
    {guide !== null && !setupOpen && <Suspense key={`auto-${guide}`} fallback={null}><ModeGuide /></Suspense>}
    {setupOpen && <Suspense fallback={null}><ModeGuide initialStep={setupStepIndex} manual onClose={() => setSetupOpen(false)} /></Suspense>}

    {missingUsername && !bannerDismissed && (
      <aside aria-label={t("Hoàn thiện hồ sơ & thông báo")} className="mode-setup-banner animate-rise p-3.5 sm:p-4">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-2xl border-[1.5px] border-[var(--pop-ink)] bg-[var(--lime)] text-[#2b1422] shadow-[2px_2px_0_var(--pop-shadow)]">
            <Sparkles size={19} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-base font-extrabold leading-snug">{t("Hoàn thiện hồ sơ để bạn bè tìm thấy bạn")}</p>
            <p className="mt-0.5 text-xs leading-5 text-[var(--muted)]">{t("Đặt username, thêm ảnh đại diện và bật thông báo chỉ trong vài chạm.")}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs font-bold">
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[var(--ink)]">
                <AtSign size={12} aria-hidden="true" className="text-[var(--brand-ink)]" /> Username
              </span>
              <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 ${hasAvatar ? "border-[color-mix(in_srgb,var(--ok)_40%,transparent)] bg-[var(--ok-bg)] text-[var(--ok)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"}`}>
                {hasAvatar ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : <Camera size={12} aria-hidden="true" />} {t("Ảnh đại diện")}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[var(--muted)]">
                <Bell size={12} aria-hidden="true" /> {t("Thông báo")}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button onClick={() => setSetupOpen(true)} className="!rounded-full !px-4">{t("Thiết lập ngay")}</Button>
            </div>
          </div>
          <button type="button" aria-label={t("Ẩn tạm gợi ý thiết lập")} onClick={() => setBannerDismissed(true)}
            className="pressable -mr-1 -mt-1 grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)]">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </aside>
    )}

    {recapShown && <Suspense fallback={null}><WeekRecapCard onHide={() => setRecapShown(false)} /></Suspense>}
    {challenge.data && <Suspense fallback={null}><ChallengeCard status={challenge.data} /></Suspense>}

    <ModeNow headerActions={
      <button type="button" onClick={() => toFeed(true)} aria-label={count ? t("Bảng tin · {0} bài mới", count) : t("Xuống Bảng tin")}
        className="mode-pill-pop pressable relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-2xl px-3 text-sm font-semibold">
        <Newspaper size={17} aria-hidden="true" /><span className="hidden sm:inline">{t("Bảng tin")}</span>
        {count > 0 && <span data-dense className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-[var(--brand)] px-1 text-[11px] font-bold text-[var(--on-brand)]">{count}</span>}
      </button>}>
      <section ref={feed} id="bang-tin" aria-labelledby="feed-title" className="w-full scroll-mt-4 space-y-4">
        <div className="feed-head">
          <h2 id="feed-title" className="feed-title">{t("Bảng tin")}</h2>
          {count > 0 && <span role="status" className="feed-news-tag">{t("{0} bài mới", count)}</span>}
        </div>
        <Suspense fallback={<div role="status" aria-label={t("Đang tải bảng tin")} className="space-y-4"><div className="skeleton h-28 !rounded-[var(--r-lg)]" /><div className="skeleton h-72 !rounded-[var(--r-lg)]" /></div>}>
          <FeedSection showAddFriends={false} />
        </Suspense>
      </section>
    </ModeNow>
  </div>;
}
