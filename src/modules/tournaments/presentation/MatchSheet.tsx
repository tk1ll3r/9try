import { useState } from "react";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useAction } from "../../../kernel/useAction";
import { entrantsReady, matchId, resolveEntrant, type BetSide, type TournamentBetMarket, type TournamentCategory, type TournamentGameState, type TournamentMatch, type TournamentResult } from "../domain/Tournament";
import { tournamentsModule } from "../tournaments.module";
import { MatchActions } from "./MatchActions";
import { formatCoins, matchPhase, PhaseBadge } from "./parts";
import { tournamentKey } from "./useTournament";

const stakes = [10, 20, 50, 100] as const;

/**
 * One match: who plays, its state, one bet and a free prediction. With `admin` (the admin's desk) it shows the
 * controls that run the match instead; the admin who opens it from the Hội thao screen is a player like anyone.
 */
export function MatchSheet({ category, match, results, game, onClose, admin = false }: {
  category: TournamentCategory; match: TournamentMatch; results: ReadonlyMap<string, TournamentResult>; game: TournamentGameState; onClose(): void; admin?: boolean;
}) {
  const tournament = useModule(tournamentsModule);
  const { run, pending, error } = useAction(tournamentKey, { settle: "mutation" });
  const id = matchId(category.id, match.number);
  const result = results.get(id);
  const market: TournamentBetMarket | undefined = game.markets[id];
  const phase = matchPhase(match.state, market, !!result?.winner);
  const nameA = resolveEntrant(match.a, category, results), nameB = resolveEntrant(match.b, category, results);
  const ready = entrantsReady(match, category, results);
  const [side, setSide] = useState<BetSide | null>(null);
  const [stake, setStake] = useState(20);
  const mine = market?.myStake ? { side: market.mySide!, stake: market.myStake } : null;
  const score = result?.winner ? result.score : match.liveScore;
  const when = match.scheduledAt ? new Intl.DateTimeFormat(locale, { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric" }).format(new Date(match.scheduledAt)) : null;

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={pending} size="sm"
    title={t("Trận {0} · {1}", match.number, match.round)} description={[category.name, when, match.court].filter(Boolean).join(" · ")}>
    <div className="space-y-4">
      <section aria-label={t("Tỉ số")} className="sit-screen grid grid-cols-1 items-center gap-2 rounded-[var(--r-lg)] border border-[var(--border)] p-4 text-center sm:grid-cols-[1fr_auto_1fr]">
        <p className={`text-sm font-bold ${result?.winner === "a" ? "text-amber-300" : ""}`}>{nameA}</p>
        <div><PhaseBadge phase={phase} /><p className="mt-1 text-2xl font-black tabular-nums">{score || "vs"}</p></div>
        <p className={`text-sm font-bold ${result?.winner === "b" ? "text-amber-300" : ""}`}>{nameB}</p>
      </section>

      {!admin && mine && <p className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-sm">
        {t("Bạn đã cược {0} xu cho {1}.", formatCoins(mine.stake), mine.side === "a" ? nameA : nameB)}{" "}
        {market?.status === "settled" ? (market.winningSide === mine.side ? t("Thắng: nhận {0} xu.", formatCoins(mine.stake * 2)) : t("Lần này chưa trúng.")) : market?.status === "refunded" || market?.status === "cancelled" ? t("Xu đã được hoàn.") : t("Cược đã chốt, không đổi được.")}
      </p>}

      {!admin && !mine && phase === "betting" && ready && <section aria-label={t("Đặt cược")} className="space-y-3">
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
          {(["a", "b"] as const).map(option => <button key={option} type="button" aria-pressed={side === option} onClick={() => setSide(option)}
            className={`pressable rounded-2xl border-2 p-3 text-left ${side === option ? "border-[var(--accent)] bg-[var(--soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
            <b className="block truncate">{option === "a" ? nameA : nameB}</b>
            <small className="text-[var(--muted)]">{t("{0} xu đã cược", formatCoins(option === "a" ? market?.totalA ?? 0 : market?.totalB ?? 0))}</small>
          </button>)}
        </div>
        <div role="group" aria-label={t("Số xu")} className="flex flex-wrap gap-2">
          {stakes.map(amount => <button key={amount} type="button" aria-pressed={stake === amount} disabled={amount > game.balance} onClick={() => setStake(amount)}
            className={`pressable min-h-11 min-w-14 rounded-full px-3 text-sm font-bold disabled:opacity-40 ${stake === amount ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>{amount}</button>)}
          <button type="button" aria-pressed={stake === game.balance} disabled={game.balance < 1} onClick={() => setStake(game.balance)}
            className={`pressable min-h-11 rounded-full px-3 text-sm font-bold disabled:opacity-40 ${stake === game.balance ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>{t("Tất cả")}</button>
          <input aria-label={t("Số xu khác")} type="number" min={1} max={game.balance} value={stake} onChange={event => setStake(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
            className="field h-11 w-24 text-right tabular-nums" />
        </div>
        <Button className="w-full" disabled={pending || !side || stake < 1 || stake > game.balance}
          onClick={() => side && run(() => tournament.placeBet(id, side, stake))}>
          {side ? t("Cược {0} xu cho {1}", formatCoins(stake), side === "a" ? nameA : nameB) : t("Chọn bên bạn tin sẽ thắng")}
        </Button>
        <p className="text-xs text-[var(--muted)]">{t("Ví còn {0} xu. Không thể đổi hay rút sau khi đặt. Đoán đúng nhận gấp đôi, đoán sai mất số xu đã cược.", formatCoins(game.balance))}</p>
      </section>}

      {!admin && phase === "waiting" && <p className="text-sm text-[var(--muted)]">{t("Admin chưa mở cược trận này.")}</p>}

      {!admin && (phase === "waiting" || phase === "betting") && ready && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-[var(--muted)]">{t("Dự đoán miễn phí:")}</span>
        {(["a", "b"] as const).map(option => <button key={option} type="button" aria-pressed={result?.myVote === option} disabled={pending} onClick={() => run(() => tournament.vote(id, option))}
          className={`pressable min-h-11 flex-1 truncate rounded-full px-3 font-semibold ${result?.myVote === option ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>
          {option === "a" ? nameA : nameB} · {option === "a" ? result?.votesA ?? 0 : result?.votesB ?? 0}</button>)}
      </div>}

      {admin && <section aria-label={t("Điều khiển của admin")} className="space-y-3">
        <MatchActions category={category} match={match} results={results} game={game} />
        <EditMatch id={id} match={match} />
      </section>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </div>
  </DialogPanel>;
}

/** Time, court and the names of player slots, folded away until the admin needs them. */
function EditMatch({ id, match }: { id: string; match: TournamentMatch }) {
  const tournament = useModule(tournamentsModule);
  const { run, pending, error } = useAction(tournamentKey);
  const [time, setTime] = useState(match.scheduledAt ? toLocalInput(match.scheduledAt) : "");
  const [court, setCourt] = useState(match.court ?? "");
  const [a, setA] = useState(match.a.kind === "player" ? match.a.name : "");
  const [b, setB] = useState(match.b.kind === "player" ? match.b.name : "");
  return <details className="rounded-[var(--r-md)] border border-dashed border-[var(--border)] px-3">
    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{t("Sửa giờ, sân, tên")}</summary>
    <form className="grid gap-2 pb-3" onSubmit={event => { event.preventDefault(); run(() => tournament.setMatch(id, time ? new Date(time).toISOString() : null, court, a, b)); }}>
      <label className="grid gap-1 text-xs font-semibold">{t("Giờ thi đấu")}<input type="datetime-local" className="field" value={time} onChange={event => setTime(event.target.value)} /></label>
      <label className="grid gap-1 text-xs font-semibold">{t("Sân")}<input className="field" value={court} maxLength={20} onChange={event => setCourt(event.target.value)} /></label>
      {match.a.kind === "player" && <label className="grid gap-1 text-xs font-semibold">{t("Bên A")}<input className="field" value={a} maxLength={60} onChange={event => setA(event.target.value)} /></label>}
      {match.b.kind === "player" && <label className="grid gap-1 text-xs font-semibold">{t("Bên B")}<input className="field" value={b} maxLength={60} onChange={event => setB(event.target.value)} /></label>}
      <Button type="submit" disabled={pending}>{t("Lưu trận")}</Button>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </form>
  </details>;
}

function toLocalInput(iso: string) {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
