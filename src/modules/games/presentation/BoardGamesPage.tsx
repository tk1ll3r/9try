import { ArrowRight, Bot, Flame, Sparkles, Users, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { maxCards, minPlayers } from "../domain/Werewolf";
import { JoinByCode } from "./JoinByCode";
import { MeoNoArtHero, TienLenArtHero, UnoArtHero, WerewolfArtHero } from "./GameArtHero";
import "./cards.css";
import "./werewolf.css";

/**
 * The board games hub of the app:
 * Interactive arcade showcase with rich vector art previews, room code router, and instant Bot matches.
 */
export function BoardGamesPage() {
  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Chơi cùng nhau, ngồi chung bàn hay đấu Bot AI")}</p>
        <h1 className="mt-1 text-4xl font-black tracking-[-.045em]">{t("Board game")}</h1>
      </header>

      <section className="werewolf-panel">
        <JoinByCode />
      </section>

      <ul className="grid gap-5 sm:grid-cols-2">
        {/* Game 1: Tiến Lên Miền Nam */}
        <li>
          <Link to="/games/tien-len" className="boardgame-card pressable" data-theme="tienlen">
            <div className="boardgame-card-art-preview">
              <TienLenArtHero />
            </div>
            <div className="boardgame-card-body">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border-2 border-emerald-700/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-black text-emerald-800 dark:text-emerald-300">
                  <Sparkles size={12} aria-hidden /> {t("Bộ 52 lá · Chặt Heo")}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--muted)]">
                  <Bot size={13} aria-hidden /> {t("Có Bot AI")}
                </span>
              </div>
              <b className="mt-2 block text-2xl font-black">{t("Tiến Lên Miền Nam")}</b>
              <span className="mt-1 flex-1 text-sm leading-6 text-[var(--muted)]">
                {t("Bộ 52 lá sắc nét, chặt Heo/Tứ quý/3–4 đôi thông, tới trắng, gợi ý nước đi và đấu Bot AI siêu mượt.")}
              </span>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-sm font-bold">
                <span className="inline-flex items-center gap-1.5"><Users size={15} aria-hidden /> {t("{0}–{1} người", 2, 4)}</span>
                <span className="inline-flex items-center gap-1 text-[var(--brand)] font-black">
                  {t("Chơi ngay")} <ArrowRight size={16} />
                </span>
              </div>
            </div>
          </Link>
        </li>

        {/* Game 2: UNO */}
        <li>
          <Link to="/games/uno" className="boardgame-card pressable" data-theme="uno">
            <div className="boardgame-card-art-preview">
              <UnoArtHero />
            </div>
            <div className="boardgame-card-body">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border-2 border-blue-700/40 bg-blue-500/15 px-2.5 py-0.5 text-xs font-black text-blue-700 dark:text-blue-300">
                  <Zap size={12} aria-hidden /> {t("108 lá · Đổi Chiều & +4")}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--muted)]">
                  <Bot size={13} aria-hidden /> {t("Có Bot AI")}
                </span>
              </div>
              <b className="mt-2 block text-2xl font-black">{t("UNO")}</b>
              <span className="mt-1 flex-1 text-sm leading-6 text-[var(--muted)]">
                {t("108 lá chuẩn kèm ký hiệu dễ phân biệt màu, hiệu ứng đổi chiều, cộng dồn +2/+4 và nút hô UNO bắt lỗi.")}
              </span>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-sm font-bold">
                <span className="inline-flex items-center gap-1.5"><Users size={15} aria-hidden /> {t("{0}–{1} người", 2, 10)}</span>
                <span className="inline-flex items-center gap-1 text-[var(--brand)] font-black">
                  {t("Chơi ngay")} <ArrowRight size={16} />
                </span>
              </div>
            </div>
          </Link>
        </li>

        {/* Game 3: Mèo Nổ */}
        <li>
          <Link to="/games/meo-no" className="boardgame-card pressable" data-theme="meono">
            <div className="boardgame-card-art-preview">
              <MeoNoArtHero />
            </div>
            <div className="boardgame-card-body">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border-2 border-orange-700/40 bg-orange-500/15 px-2.5 py-0.5 text-xs font-black text-orange-800 dark:text-orange-300">
                  <Flame size={12} aria-hidden /> {t("Roulette Bom · Cửa sổ NOPE")}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--muted)]">
                  <Bot size={13} aria-hidden /> {t("Có Bot AI")}
                </span>
              </div>
              <b className="mt-2 block text-2xl font-black">{t("Mèo Nổ")}</b>
              <span className="mt-1 flex-1 text-sm leading-6 text-[var(--muted)]">
                {t("Bốc bài né bom, đo tỉ lệ nổ trực tiếp, Gỡ Bom giấu lại bí mật, Xem Tương Lai, Combo Mèo & phản đòn NOPE!.")}
              </span>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-sm font-bold">
                <span className="inline-flex items-center gap-1.5"><Users size={15} aria-hidden /> {t("{0}–{1} người", 2, 5)}</span>
                <span className="inline-flex items-center gap-1 text-[var(--brand)] font-black">
                  {t("Chơi ngay")} <ArrowRight size={16} />
                </span>
              </div>
            </div>
          </Link>
        </li>

        {/* Game 4: Ma Sói */}
        <li>
          <Link to="/games/werewolf" className="boardgame-card pressable" data-theme="werewolf">
            <div className="boardgame-card-art-preview">
              <WerewolfArtHero />
            </div>
            <div className="boardgame-card-body">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border-2 border-indigo-700/40 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-black text-indigo-700 dark:text-indigo-300">
                  <Sparkles size={12} aria-hidden /> {t("Ẩn vai suy luận · 15+ vai")}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--muted)]">
                  {t("Máy / Người quản trò")}
                </span>
              </div>
              <b className="mt-2 block text-2xl font-black">{t("Ma sói")}</b>
              <span className="mt-1 flex-1 text-sm leading-6 text-[var(--muted)]">
                {t("App thay bộ bài: chia vai bí mật trên điện thoại từng người. Có quản trò khi ngồi cùng nhau, hoặc để máy chủ phân xử khi chơi online.")}
              </span>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-sm font-bold">
                <span className="inline-flex items-center gap-1.5"><Users size={15} aria-hidden /> {t("{0}–{1} người", minPlayers, maxCards)}</span>
                <span className="inline-flex items-center gap-1 text-[var(--brand)] font-black">
                  {t("Chơi ngay")} <ArrowRight size={16} />
                </span>
              </div>
            </div>
          </Link>
        </li>
      </ul>
    </div>
  );
}
