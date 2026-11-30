import { ArrowRight, Download, Flower2, Gamepad2, Megaphone, Music2, Share, Smartphone, SquarePlus } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { installOffer } from "../../kernel/install";
import { t } from "../../kernel/i18n";
import { GMark } from "../../kernel/ui/GMark";
import { LanguageSwitch } from "../../kernel/ui/LanguageSwitch";
import { ThemeSwitch } from "../../kernel/ui/ThemeSwitch";
import { ActivityHoursChart } from "./ActivityHoursChart";
import { formatPublicMetric, usePublicSiteMetrics } from "./publicMetrics";
import { AnswerDrawing, BarDrawing, MeetDrawing, PhoneDrawing, RingsDrawing, screenDrawings, StepArrow, TurnOnDrawing } from "./drawings";
import "./landing.css";

/** A part of the page that rises into place the first time it scrolls into view. Its arrows draw themselves then. */
function Part({ id, label, title, intro, children }: { id: string; label: string; title: string; intro?: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    if (!("IntersectionObserver" in window)) { node.classList.add("in"); return; }
    const seen = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { node.classList.add("in"); seen.disconnect(); } }, { threshold: 0.12 });
    seen.observe(node);
    return () => seen.disconnect();
  }, []);
  return <section ref={box} id={id} aria-labelledby={`${id}-title`} className="reveal scroll-mt-24 py-12 sm:py-16">
    <p className="lp-tag" data-tilt>{label}</p>
    <h2 id={`${id}-title`} className="mt-4 max-w-2xl text-3xl font-black tracking-[-.04em] sm:text-4xl">{title}</h2>
    {intro && <p className="mt-3 max-w-2xl leading-7 text-[var(--muted)]">{intro}</p>}
    <div className="mt-8">{children}</div>
  </section>;
}

/**
 * What a visitor sees before signing in: what the app is, how a day with it goes, what is in it, who sees what, and how
 * to put it on a phone. Told with drawings in the app's sticker look, with the G of its mark.
 */
export default function LandingPage() {
  const canInstall = useSyncExternalStore(installOffer.subscribe, installOffer.available);
  const metrics = usePublicSiteMetrics();
  // The page is shown at whatever address the visitor came to. Sign-in leads back there.
  const signIn = { from: useLocation().pathname };
  const steps = [
    { drawing: <TurnOnDrawing />, title: t("Bật một mode"), text: t("Chạm “Cà phê”, “Học bài” hay “Đang rảnh”, kèm một tấm ảnh nếu muốn. Mode tự tắt sau vài giờ.") },
    { drawing: <AnswerDrawing />, title: t("Bạn bè thấy và rủ"), text: t("Những người bạn đã kết nối thấy ngay trên màn hình đầu tiên, nhắn một câu hoặc xem lịch rảnh.") },
    { drawing: <MeetDrawing />, title: t("Cùng sắp xếp thời gian"), text: t("Chia sẻ giờ bận để tìm lúc cả hai đều rảnh, rồi chốt buổi gặp trong một bước.") },
  ];
  const screens = [
    { name: "Mode", text: t("Ai đang làm gì, ngay lúc này, cùng ảnh trong 24 giờ của bạn bè. Kéo xuống là Bảng tin.") },
    { name: t("Lịch"), text: t("Sự kiện, thời khóa biểu nhập từ file .ics, và giờ rảnh chung với bạn bè.") },
    { name: "Camera", text: t("Một chạm để chụp và đăng khoảnh khắc cho bạn bè hoặc cho một nhóm.") },
    { name: t("Trò chuyện"), text: t("Nhắn riêng, nhắn nhóm, gửi ảnh, và Kênh chung cho mọi người.") },
    { name: "Menu", text: t("Thiền, nhóm, Board game và mọi màn hình khác.") },
  ];
  const extras = [
    { Icon: Music2, title: t("Bảng tin & Nhạc"), text: t("Đăng vài dòng, một tấm ảnh hay một bài hát; bạn bè thả cảm xúc và bình luận.") },
    { Icon: Megaphone, title: t("Kênh chung"), text: t("Một phòng trò chuyện cho mọi người trong app, để người mới được chào ngay từ phút đầu.") },
    { Icon: Flower2, title: t("Thiền & Cây Điều Ước"), text: t("Ngồi thiền hay tập trung cùng bạn bè trong Chánh điện, rồi treo một điều ước lên cây.") },
    { Icon: Gamepad2, title: "Board game", text: t("Vài ván bài cùng nhóm bạn, ngay trong app.") },
  ];
  const circles = [
    { swatch: "bg-[var(--ink)]", title: t("Chỉ mình bạn"), text: t("Sự kiện riêng, lời nhắc, và những gì bạn chưa chia sẻ.") },
    { swatch: "bg-[var(--lime-strong)]", title: t("Bạn bè và nhóm bạn chọn"), text: t("Mode, ảnh trong 24 giờ, bài trên Bảng tin, và giờ bận khi bạn đồng ý.") },
    { swatch: "border-2 border-dashed border-[var(--muted)]", title: t("Không gian chung"), text: t("Kênh chung, Cây Điều Ước và bảng xếp hạng Thiền: mọi người trong app thấy những gì bạn viết ở đó. Bạn có thể treo điều ước ẩn danh và ẩn mình khỏi bảng xếp hạng.") },
  ];
  const questions = [
    [t("Có mất tiền không?"), t("Không. Ứng dụng miễn phí và không có quảng cáo.")],
    [t("Ai dùng được?"), t("Ai có tài khoản Google hoặc email đều đăng ký được. Ảnh, mode và bài viết chỉ tới bạn bè; Kênh chung và Cây Điều Ước là nơi mọi người gặp nhau.")],
    [t("Thời gian thiền được tính thế nào?"), t("Chỉ khi app mở ở phía trước và bạn để yên máy. Rời app quá 10 giây là tạm dừng, và máy chủ chỉ cộng thời gian mà máy của bạn xác nhận.")],
    [t("Muốn xóa tài khoản thì sao?"), t("Vào Cài đặt, tải dữ liệu của bạn về nếu cần, rồi xóa tài khoản. Dữ liệu của bạn bị xóa khỏi máy chủ.")],
  ];

  return <div className="relative min-h-dvh overflow-x-clip bg-[var(--paper)] text-[var(--ink)]">
    <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
    <header className="glass sticky top-0 z-30 border-b border-[var(--glass-line)]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-2 sm:px-6">
        <a href="#top" className="flex min-h-11 min-w-0 items-center gap-2 font-black tracking-tight"><GMark className="size-9 shrink-0" /> <span className="truncate">Gnouht Together</span></a>
        <Link to="/login" state={signIn} className="lp-cta !min-h-11 shrink-0 whitespace-nowrap !px-4 !text-sm">{t("Đăng nhập")}</Link>
      </div>
    </header>

    <main id="top" className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6">
      <section aria-labelledby="top-title" className="lp-dots -mx-4 grid items-center gap-12 px-4 py-10 sm:-mx-6 sm:px-6 sm:py-16 lg:grid-cols-[1.08fr_.92fr]">
        <div>
          <p className="lp-tag animate-rise" data-tilt>{t("Cho nhóm bạn thân và bạn cùng lớp")}</p>
          <h1 id="top-title" className="animate-rise mt-5 text-[2.6rem] font-black leading-[1.04] tracking-[-.05em] [animation-delay:80ms] sm:text-6xl">
            <span className="lp-marker">{t("Biết bạn bè đang làm gì.")}</span> <span className="block">{t("Hẹn nhau trong vài chạm.")}</span>
          </h1>
          <p className="animate-rise mt-5 max-w-xl text-lg leading-8 text-[var(--muted)] [animation-delay:160ms]">{t("Gnouht Together cho bạn thấy ai đang rảnh, đang học hay đang thiền, để nhắn nhau, chốt lịch và cùng nhau tĩnh lặng. Mọi thứ là của riêng bạn cho tới khi bạn chọn chia sẻ.")}</p>
          <div className="animate-rise mt-8 flex flex-col gap-3 [animation-delay:240ms] sm:flex-row sm:flex-wrap">
            <Link to="/login" state={signIn} className="lp-cta !min-h-14 !px-7 !text-base">{t("Đăng nhập để bắt đầu")} <ArrowRight size={18} aria-hidden="true" /></Link>
            <a href="#how" className="lp-cta !min-h-14" data-look="quiet">{t("Xem ứng dụng làm gì")}</a>
          </div>
        </div>
        <PhoneDrawing />
      </section>

      <section aria-labelledby="community-metrics-title" className="pt-6">
        <h2 id="community-metrics-title" className="sr-only">{t("Hoạt động cộng đồng")}</h2>
        <div className="lp-card grid gap-6 md:grid-cols-[13rem_1fr] md:items-center" data-pop>
          <div className="flex gap-6 md:flex-col md:gap-4">
            <div>
              <p aria-live="polite" className="text-4xl font-black tracking-tight"><span className="lp-marker">{formatPublicMetric(metrics.users)}</span></p>
              <p className="mt-1 text-sm font-semibold text-[var(--muted)]">{t("Thành viên")}</p>
            </div>
            <div>
              <p aria-live="polite" className="text-2xl font-black tracking-tight">{formatPublicMetric(metrics.visits)}</p>
              <p className="mt-1 text-sm font-semibold text-[var(--muted)]">{t("Lượt xem trang")}</p>
            </div>
          </div>
          <ActivityHoursChart hours={metrics.hours} />
        </div>
      </section>

      <Part id="how" label={t("Một ngày với Gnouht")} title={t("Từ “đang làm gì đó?” tới lúc gặp nhau")}>
        <ol className="flex flex-col items-stretch gap-4 lg:flex-row lg:items-center">
          {steps.map((step, index) => <li key={step.title} className="contents">
            {index > 0 && <StepArrow />}
            <div className={`lp-card flex-1 ${index === 1 ? "lp-tilt-r" : "lp-tilt-l"}`}>
              {step.drawing}
              <p className="mt-4 flex items-center gap-2 text-lg font-black tracking-tight"><span className="lp-number">{index + 1}</span>{step.title}</p>
              <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{step.text}</p>
            </div>
          </li>)}
        </ol>
      </Part>

      <Part id="features" label={t("Trong ứng dụng có gì")} title={t("Năm màn hình ở thanh dưới, mỗi màn hình một việc")}>
        <BarDrawing />
        <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {screens.map((screen, index) => <li key={screen.name} className="lp-card !p-4">
            {screenDrawings[index]}
            <p className="mt-3 flex items-center gap-2 font-black tracking-tight"><span className="lp-number !size-7 !text-xs">{index + 1}</span>{screen.name}</p>
            <p className="mt-1.5 text-sm leading-6 text-[var(--muted)]">{screen.text}</p>
          </li>)}
        </ol>
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {extras.map(({ Icon, title, text }) => <li key={title} className="lp-card !p-4">
            <p className="flex items-center gap-2.5 font-black tracking-tight"><span aria-hidden="true" className="lp-icon"><Icon size={17} /></span>{title}</p>
            <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{text}</p>
          </li>)}
        </ul>
      </Part>

      <Part id="privacy" label={t("Ai thấy gì")} title={t("Riêng tư là mặc định, chia sẻ là lựa chọn")} intro={t("Không ai thấy gì của bạn cho tới khi bạn chia sẻ. Mỗi thứ bạn chia sẻ đều có người nhận, và phần lớn có thời hạn.")}>
        <div className="lp-card grid items-center gap-6 md:grid-cols-[18rem_1fr]" data-pop>
          <RingsDrawing />
          <ul className="space-y-4">{circles.map(circle => <li key={circle.title} className="flex gap-3">
            <i aria-hidden className={`mt-1 block size-4 shrink-0 rounded-full ${circle.swatch}`} />
            <span><b className="block">{circle.title}</b><span className="text-sm leading-6 text-[var(--muted)]">{circle.text}</span></span>
          </li>)}</ul>
        </div>
      </Part>

      <Part id="install" label={t("Dùng như một ứng dụng")} title={t("Cài lên màn hình chính, không cần cửa hàng ứng dụng")} intro={t("Cài xong, Gnouht mở toàn màn hình và gửi được thông báo đẩy.")}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="lp-card">
            <p className="flex items-center gap-2.5 font-black tracking-tight"><span aria-hidden="true" className="lp-icon"><Smartphone size={17} /></span>Android · Chrome</p>
            <p className="mt-3 text-sm leading-6 text-[var(--muted)]">{t("Mở menu của trình duyệt rồi chọn “Cài đặt ứng dụng” hoặc “Thêm vào màn hình chính”.")}</p>
            {canInstall && <button type="button" className="lp-cta mt-4" onClick={() => void installOffer.accept()}><Download size={17} aria-hidden="true" /> {t("Cài ngay")}</button>}
          </div>
          <div className="lp-card">
            <p className="flex items-center gap-2.5 font-black tracking-tight"><span aria-hidden="true" className="lp-icon"><Smartphone size={17} /></span>iPhone · iPad</p>
            <ol className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
              <li className="lp-tag !normal-case !tracking-normal" data-tone="paper"><Share size={16} aria-hidden="true" /> {t("Chia sẻ")}</li>
              <li aria-hidden className="font-black text-[var(--muted)]">→</li>
              <li className="lp-tag !normal-case !tracking-normal" data-tone="paper"><SquarePlus size={16} aria-hidden="true" /> {t("Thêm vào Màn hình chính")}</li>
            </ol>
          </div>
        </div>
      </Part>

      <Part id="questions" label={t("Câu hỏi thường gặp")} title={t("Trước khi bắt đầu")}>
        <div className="grid gap-3 md:grid-cols-2">{questions.map(([question, answer]) => <details key={question} className="lp-card lp-faq !p-0">
          <summary className="flex min-h-14 cursor-pointer items-center px-5 font-bold">{question}</summary>
          <p className="px-5 pb-5 text-sm leading-6 text-[var(--muted)]">{answer}</p>
        </details>)}</div>
      </Part>

      <section aria-label={t("Bắt đầu")} className="lp-poster mb-12 mt-4 p-8 text-center sm:p-12">
        <GMark className="mx-auto mb-6 size-16 -rotate-6 rounded-[18px] shadow-[4px_4px_0_#d62872]" />
        <p className="mx-auto max-w-xl text-3xl font-black leading-tight tracking-[-.04em] sm:text-4xl"><span className="lp-marker">{t("Ít nhắn “khi nào rảnh?” hơn. Gặp nhau nhiều hơn.")}</span></p>
        <Link to="/login" state={signIn} className="lp-poster-cta mt-8">{t("Đăng nhập để bắt đầu")} <ArrowRight size={18} aria-hidden="true" /></Link>
      </section>
    </main>

    <footer className="relative z-10 border-t border-black/8 dark:border-white/8">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="text-sm text-[var(--muted)]">
          <p className="flex items-center gap-2 font-semibold text-[var(--ink)]"><GMark className="size-6" /> Gnouht Together · 9try.gnouht.space</p>
          <p className="mt-1 flex gap-1"><Link to="/privacy" className="inline-flex min-h-11 items-center underline">{t("Quyền riêng tư")}</Link><span aria-hidden="true" className="inline-flex items-center">·</span><Link to="/terms" className="inline-flex min-h-11 items-center underline">{t("Điều khoản")}</Link></p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row"><div className="sm:w-48"><LanguageSwitch label={t("Ngôn ngữ")} /></div><div className="sm:w-72"><ThemeSwitch /></div></div>
      </div>
    </footer>
  </div>;
}
