import { Trophy } from "lucide-react";
import { useState } from "react";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { useAction } from "../../../kernel/useAction";
import { downstreamMatchIds, entrantsReady, matchId, resolveEntrant, type BetSide, type TournamentCategory, type TournamentGameState, type TournamentMatch, type TournamentResult } from "../domain/Tournament";
import { tournamentsModule } from "../tournaments.module";
import { formatCoins, matchPhase } from "./parts";
import { tournamentKey } from "./useTournament";

/**
 * The admin's next step on one match, one tap each: open betting → start (betting closes) → pick the winner.
 * No score is typed. Picking a winner asks once, because it pays the bets out.
 */
export function MatchActions({ category, match, results, game }: {
  category: TournamentCategory; match: TournamentMatch; results: ReadonlyMap<string, TournamentResult>; game: TournamentGameState;
}) {
  const tournament = useModule(tournamentsModule);
  const confirm = useConfirm();
  // Each step waits for the fresh state, so a second tap cannot repeat a step that already happened.
  const { run, pending, error } = useAction(tournamentKey);
  const [changing, setChanging] = useState(false);
  const id = matchId(category.id, match.number);
  const result = results.get(id);
  const market = game.markets[id];
  const phase = matchPhase(match.state, market, !!result?.winner);
  const names: Record<BetSide, string> = { a: resolveEntrant(match.a, category, results), b: resolveEntrant(match.b, category, results) };
  const winner = result?.winner ?? null;

  const pick = async (side: BetSide) => {
    if (winner === side) { setChanging(false); return; }
    const sure = await confirm({
      title: t("{0} thắng?", names[side]),
      body: winner
        ? t("Kết quả cũ được thay. Các trận sau đã dùng kết quả cũ sẽ được xóa và hoàn cược.")
        : t("Trận kết thúc và xu cược được trả ngay. Đã trả thưởng thì không đổi được bên thắng."),
      action: t("Xác nhận"),
      danger: false,
    });
    if (!sure) return;
    const cascade = winner ? downstreamMatchIds(category, match.number) : [];
    run(async () => {
      if (market?.status === "open") await tournament.lockMarket(id);
      await tournament.setResult(id, "", side, cascade);
    }, () => setChanging(false));
  };
  const cancel = async () => {
    if (await confirm({ title: t("Hủy cược trận này?"), body: t("Xu được hoàn cho người đã cược. Có thể mở cược lại sau."), action: t("Hủy cược"), danger: true })) {
      run(() => tournament.cancelMarket(id));
    }
  };

  const winnerButtons = <div role="group" aria-label={t("Chọn bên thắng")} className="grid grid-cols-2 gap-2">
    {(["a", "b"] as const).map(side => <button key={side} type="button" disabled={pending} aria-label={t("{0} thắng", names[side])} onClick={() => void pick(side)}
      className={`pressable grid min-h-14 content-center rounded-2xl border-2 px-3 text-center disabled:opacity-50 ${winner === side ? "border-amber-400 bg-amber-400/10" : "border-[var(--border)] bg-[var(--surface)]"}`}>
      <b className="truncate text-sm">{names[side]}</b>
      <small className="text-xs font-semibold text-[var(--muted)]">{t("thắng")}</small>
    </button>)}
  </div>;

  return <div className="space-y-2">
    {phase === "waiting" && (entrantsReady(match, category, results)
      ? <div className="grid grid-cols-2 gap-2">
        <Button disabled={pending} onClick={() => run(() => tournament.openMarket(id))}>{t("Mở cược")}</Button>
        <Button variant="secondary" disabled={pending} onClick={() => run(() => tournament.startMatch(id))}>{t("Bắt đầu trận")}</Button>
      </div>
      : <p className="text-sm text-[var(--muted)]">{t("Chờ kết quả trận trước.")}</p>)}

    {(phase === "betting" || phase === "locked") && <>
      <p className="text-xs text-[var(--muted)]">{t("{0} người cược · {1} xu", market?.participants ?? 0, formatCoins((market?.totalA ?? 0) + (market?.totalB ?? 0)))}</p>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Button disabled={pending} onClick={() => run(() => tournament.startMatch(id))}>{t("Bắt đầu trận (khóa cược)")}</Button>
        <Button variant="ghost" disabled={pending} onClick={() => void cancel()}>{t("Hủy cược")}</Button>
      </div>
    </>}

    {phase === "live" && <>
      {winnerButtons}
      <button type="button" disabled={pending} onClick={() => run(() => tournament.unstartMatch(id))}
        className="min-h-11 w-full text-xs font-semibold text-[var(--muted)] underline disabled:opacity-50">{t("Lỡ bấm bắt đầu? Trả về chưa đấu")}</button>
    </>}

    {phase === "finished" && (changing
      ? <>{winnerButtons}<Button variant="ghost" className="w-full" disabled={pending} onClick={() => setChanging(false)}>{t("Giữ kết quả")}</Button></>
      : <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-sm"><Trophy size={15} className="shrink-0 text-amber-500" />
          <span className="truncate">{winner ? t("{0} thắng", names[winner]) : t("Kết thúc")}</span></p>
        <Button variant="ghost" disabled={pending} onClick={() => setChanging(true)}>{t("Đổi bên thắng")}</Button>
      </div>)}

    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
  </div>;
}
