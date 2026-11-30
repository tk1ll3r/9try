import type { ReactNode } from "react";
import { Coins, Radio, Trophy } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { locale, t } from "../../../kernel/i18n";
import { Segmented } from "../../../kernel/ui/Segmented";
import type { MatchState, TournamentBetMarket } from "../domain/Tournament";
import { useCoinBoard, useGame, useStructure } from "./useTournament";

export const formatCoins = (amount: number) => new Intl.NumberFormat(locale).format(Math.max(0, Math.round(amount)));

/** The top of every Hội thao screen: my wallet, my place on the coin board, and how many matches are being played. */
export function TournamentHero() {
  const game = useGame();
  const board = useCoinBoard();
  const structure = useStructure();
  const me = board.data?.find(row => row.isMe);
  const live = (structure.data ?? []).flatMap(category => category.matches).filter(match => match.state === "live").length;
  return <section aria-label={t("Ví và bảng xu")} className="sit-screen relative grid grid-cols-1 gap-2 overflow-hidden rounded-[var(--r-xl)] border border-[var(--border)] p-4 shadow-e3 min-[360px]:grid-cols-3">
    <Stat icon={<Coins size={15} />} label={t("Ví của bạn")} value={game.isPending ? "…" : `${formatCoins(game.data?.balance ?? 0)} ${t("xu")}`} />
    <Stat icon={<Trophy size={15} />} label={t("Hạng xu")} value={me ? `#${me.rank}` : "—"} />
    <Stat icon={live ? <span className="live-dot" aria-hidden /> : <Radio size={15} />} label={t("Đang thi đấu")} value={t("{0} trận", live)} />
  </section>;
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <div className="rounded-2xl bg-white/10 p-3">
    <p className="flex items-center gap-1.5 text-xs font-semibold text-pink-100/80">{icon}{label}</p>
    <p className="mt-1 truncate text-lg font-black tabular-nums text-white">{value}</p>
  </div>;
}

/**
 * The app admin's role switch, shown to nobody else. "Người chơi" is the Hội thao everyone sees, where the admin
 * bets like any member; "Quản trị" is the desk that runs the matches.
 */
export function RoleSwitch({ role }: { role: "player" | "admin" }) {
  const game = useGame();
  const navigate = useNavigate();
  if (!game.data?.isAdmin) return null;
  return <Segmented label={t("Vai trò")} value={role} className="w-full sm:w-64"
    options={[{ value: "player", label: t("Người chơi") }, { value: "admin", label: t("Quản trị") }]}
    onChange={next => { if (next !== role) navigate(next === "admin" ? "/tournaments/admin" : "/tournaments"); }} />;
}

export type MatchPhase = "waiting" | "betting" | "locked" | "live" | "finished";

/** Where a match stands for the people watching it. */
export function matchPhase(state: MatchState | undefined, market: TournamentBetMarket | undefined, finished: boolean): MatchPhase {
  if (finished || state === "finished") return "finished";
  if (state === "live") return "live";
  if (market?.status === "open") return "betting";
  if (market?.status === "locked") return "locked";
  return "waiting";
}

const phaseLooks: Record<MatchPhase, { label: string; className: string }> = {
  waiting: { label: t("Chưa mở cược"), className: "bg-[var(--soft)] text-[var(--muted)]" },
  betting: { label: t("Đang mở cược"), className: "bg-[var(--ok-bg)] text-[var(--ok)]" },
  locked: { label: t("Đã khóa cược"), className: "bg-[var(--warn-bg)] text-[var(--warn)]" },
  live: { label: t("Đang đấu"), className: "bg-[var(--danger-bg)] text-[var(--danger)]" },
  finished: { label: t("Kết thúc"), className: "bg-[var(--ink)]/10 text-[var(--ink)]" },
};

export function PhaseBadge({ phase }: { phase: MatchPhase }) {
  const look = phaseLooks[phase];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${look.className}`}>
    {phase === "live" && <span className="live-dot" aria-hidden />}{look.label}
  </span>;
}
