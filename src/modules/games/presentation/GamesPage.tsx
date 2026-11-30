import { ArrowLeft, BookOpen, Bot, Check, ChevronDown, ChevronRight, Crown, History, PawPrint, Plus, Sparkles, UserCog, Users } from "lucide-react";
import { PhaseIcon, RoleIcon } from "./RoleIcon";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { allRoles, maxCards, minPlayers, phaseTitle, roleInfo, sideName, type GameMode, type GameSummary } from "../domain/Werewolf";
import "./errors";
import { JoinByCode } from "./JoinByCode";
import { WerewolfArtHero } from "./GameArtHero";
import { useWerewolf } from "../repository";
import "./cards.css";
import "./werewolf.css";
import { gamesKey, useGameList } from "./useWerewolf";

/** Who runs a new game. This is chosen once, here; the lobby only shows it (and lets the host change it). */
const ways = [
  { id: "moderated", Icon: UserCog, label: t("Người làm quản trò"), hint: t("Ngồi cùng nhau. App chia bài thay bộ bài, một người gọi vai và điều khiển ván.") },
  { id: "auto", Icon: Bot, label: t("Máy làm quản trò"), hint: t("Chơi online. App tự gọi vai, đếm giờ và phân xử.") },
] as const;
const paces = () => [[40, 120, t("Nhanh")], [60, 180, t("Vừa")], [90, 300, t("Thong thả")]] as const;

/**
 * Ma sói: open a game or come in with a room code, go back to one's own games, join one that is waiting.
 * Finished games are on their own screen, and the rules are folded, so the page stays short.
 */
export function WerewolfGamesPage() {
  const games = useWerewolf();
  const navigate = useNavigate();
  const list = useGameList();
  const { run, pending, error } = useAction(gamesKey);
  const [title, setTitle] = useState("");
  const [way, setWay] = useState<GameMode>("moderated");
  const [pace, setPace] = useState<readonly [number, number]>([60, 180]);
  const mine = (list.data ?? []).filter(game => game.joined && game.status !== "ended");
  const finished = (list.data ?? []).filter(game => game.joined && game.status === "ended");
  const open = (list.data ?? []).filter(game => !game.joined && game.status === "lobby");

  return <div className="space-y-6">
    <nav>
      <Link to="/games" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--muted)] hover:text-[var(--ink)]">
        <ArrowLeft size={16} aria-hidden /> {t("Về trung tâm Board game")}
      </Link>
    </nav>

    {/* Grand Thematic Hero Banner for Werewolf */}
    <section className="cg-entrance-hero" data-theme="werewolf">
      <div className="cg-entrance-hero-inner">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border-2 border-indigo-700/40 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-black text-indigo-700 dark:text-indigo-300">
              <Sparkles size={12} aria-hidden /> {t("Ẩn vai suy luận")}
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--muted)]">
              <Users size={13} /> {t("{0}–{1} người", minPlayers, maxCards)}
            </span>
          </div>
          <h1 className="text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Ma sói")}</h1>
          <p className="text-sm leading-6 text-[var(--muted)]">
            {t("App thay thế toàn bộ bộ bài giấy: chia vai bí mật trên điện thoại từng người, hỗ trợ máy chủ phân xử hoặc một người làm quản trò khi ngồi cùng bàn.")}
          </p>
        </div>
        <div className="cg-entrance-art-frame">
          <WerewolfArtHero />
        </div>
      </div>
    </section>

    <div className="grid grid-cols-1 gap-4 *:min-w-0 lg:grid-cols-[1.3fr_1fr] lg:items-start">
      <section aria-labelledby="new-game" className="werewolf-hero">
        <h2 id="new-game" className="text-lg font-black">{t("Mở ván mới")}</h2>
        <form className="mt-3 space-y-4" onSubmit={event => { event.preventDefault(); run(async () => {
          const id = await games.create(title.trim() || null, pace[0], pace[1]);
          if (way === "moderated") await games.configure(id, "moderated", null);
          return id;
        }, id => navigate(`/games/werewolf/${id}`)); }}>
          <div role="radiogroup" aria-labelledby="who-runs" className="space-y-2">
            <p id="who-runs" className="text-sm font-bold">{t("Ai cầm trịch ván này?")}</p>
            {ways.map(item => <button key={item.id} type="button" role="radio" aria-checked={way === item.id} onClick={() => setWay(item.id)} className="ww-mode-option" data-way={item.id}>
              <span className="ww-icon" data-size="sm" data-tone={item.id === "moderated" ? "lobby" : "night"} aria-hidden><item.Icon size={18} strokeWidth={2.25} /></span>
              <span className="min-w-0 flex-1">
                <b className="block text-base">{item.label}</b>
                <span className="block text-sm leading-5 text-[var(--muted)]">{item.hint}</span>
              </span>
              <span className="ww-mode-check" aria-hidden>{way === item.id && <Check size={15} strokeWidth={3} />}</span>
            </button>)}
          </div>
          {way === "auto" && <div role="radiogroup" aria-label={t("Nhịp giờ")} className="grid grid-cols-3 gap-1.5">
            {paces().map(([night, day, label]) => <button key={label} type="button" role="radio" aria-checked={pace[0] === night && pace[1] === day} onClick={() => setPace([night, day])} className="ww-pace-option">
              <b className="block">{label}</b><span className="block text-xs text-[var(--muted)]">{t("đêm {0}s · ngày {1}s", night, day)}</span>
            </button>)}
          </div>}
          <label className="block text-sm font-semibold">{t("Tên ván (không bắt buộc)")}
            <input className="field mt-1 w-full" maxLength={60} value={title} onChange={event => setTitle(event.target.value)} placeholder={t("Ví dụ: Ma sói tối thứ Sáu")} />
          </label>
          {error && <p role="alert" className="rounded-xl bg-[var(--danger-bg)] p-2 text-sm font-semibold text-[var(--danger)]">{error}</p>}
          <Button type="submit" className="w-full" disabled={pending}><Plus size={18} /> {pending ? t("Đang mở…") : t("Mở ván mới")}</Button>
        </form>
      </section>
      <section className="werewolf-panel"><JoinByCode /></section>
    </div>

    {list.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(list.error, t("Chưa tải được danh sách ván."))}</p>}
    {mine.length > 0 && <GameList heading={t("Ván của bạn")} games={mine} />}
    <section aria-labelledby="open-games">
      <h2 id="open-games" className="text-xl font-black">{t("Đang chờ người chơi")}</h2>
      {list.isPending ? <div role="status" aria-label={t("Đang tải…")} className="skeleton mt-3 h-16" />
        : open.length ? <GameList games={open} />
        : <p className="mt-2 rounded-2xl bg-[var(--soft)] p-4 text-sm leading-6 text-[var(--muted)]">{t("Chưa có ván nào đang chờ. Mở một ván rồi gửi mã phòng cho mọi người nhé.")}</p>}
    </section>

    {finished.length > 0 && <Link to="/games/werewolf/history" className="werewolf-row pressable">
      <span className="ww-icon" data-tone="lobby" aria-hidden><History size={20} /></span>
      <span className="min-w-0 flex-1"><b className="block">{t("Lịch sử đấu")}</b><span className="text-sm text-[var(--muted)]">{t("{0} ván đã chơi", finished.length)}</span></span>
      <ChevronRight size={18} aria-hidden className="shrink-0 text-[var(--muted)]" />
    </Link>}

    <details className="werewolf-panel group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-bold [&::-webkit-details-marker]:hidden">
        <BookOpen size={18} aria-hidden /> <span className="flex-1">{t("Cách chơi và các vai")}</span>
        <ChevronDown size={18} aria-hidden className="transition-transform group-open:rotate-180" />
      </summary>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-6">
        <li>{t("Ban đêm: sói chọn người để cắn, các vai đặc biệt dùng phép. Dân thường ngủ.")}</li>
        <li>{t("Ban ngày: cả làng biết ai chết, bàn bạc rồi bỏ phiếu treo cổ một người.")}</li>
        <li>{t("Dân thắng khi hết sói. Sói thắng khi số sói bằng số người còn lại.")}</li>
      </ol>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {allRoles.map(role => { const info = roleInfo(role); return <li key={role} className="flex gap-3 rounded-2xl bg-[var(--soft)] p-3">
          <RoleIcon role={role} />
          <span><b className="block">{info.name}</b><span className="text-sm leading-5 text-[var(--muted)]">{info.power}</span></span>
        </li>; })}
      </ul>
    </details>
  </div>;
}

/** The games one played that are over: who won, when. Kept off the main screen. */
export function WerewolfHistoryPage() {
  const list = useGameList();
  const finished = (list.data ?? []).filter(game => game.joined && game.status === "ended");
  return <div className="space-y-5">
    <header>
      <Link to="/games/werewolf" className="mb-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--muted)]"><ArrowLeft size={16} aria-hidden /> {t("Ma sói")}</Link>
      <h1 className="text-4xl font-black tracking-[-.04em]">{t("Lịch sử đấu")}</h1>
    </header>
    {list.isPending && <div role="status" aria-label={t("Đang tải…")} className="skeleton h-16" />}
    {list.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(list.error, t("Chưa tải được danh sách ván."))}</p>}
    {list.isSuccess && finished.length === 0 && <p className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--muted)]">{t("Bạn chưa chơi xong ván nào.")}</p>}
    {finished.length > 0 && <GameList games={finished} />}
  </div>;
}

function GameList({ heading, games }: { heading?: string; games: GameSummary[] }) {
  return <section aria-label={heading} className={heading ? "" : "mt-3"}>
    {heading && <h2 className="text-xl font-black">{heading}</h2>}
    <ul className={`space-y-2 ${heading ? "mt-3" : ""}`}>
      {games.map(game => <li key={game.id}>
        <Link to={`/games/werewolf/${game.id}`} className="werewolf-row pressable" data-status={game.status}>
          <PhaseIcon status={game.status} winner={game.winner ?? null} />
          <span className="min-w-0 flex-1">
            <b className="block truncate">{game.title}</b>
            <span className="flex items-center gap-1.5 text-sm text-[var(--muted)]">
              {game.status === "ended"
                ? <span className="truncate">{(game.winner && game.winner !== "none" ? t("{0} thắng", sideName(game.winner)) : t("Đã kết thúc"))} · {new Date(game.createdAt).toLocaleDateString(locale, { day: "numeric", month: "numeric" })}</span>
                : <><Crown size={13} aria-hidden /> <span className="truncate">{game.moderatorName ? t("Quản trò: {0}", game.moderatorName) : game.hostName}</span> · <Users size={13} aria-hidden /> {game.players}/{game.capacity}</>}
            </span>
          </span>
          {game.status !== "ended" && <span className="shrink-0 rounded-full bg-[var(--soft)] px-2.5 py-1 text-xs font-bold">{phaseTitle({ status: game.status, round: game.round, winner: null })}</span>}
          <ChevronRight size={18} aria-hidden className="shrink-0 text-[var(--muted)]" />
        </Link>
      </li>)}
    </ul>
  </section>;
}
