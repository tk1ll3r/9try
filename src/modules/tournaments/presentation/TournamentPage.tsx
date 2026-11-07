import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Check, CircleHelp, Clock3, Coins, LoaderCircle, LockKeyhole, Trophy, UnlockKeyhole, Vote, Wallet, X } from "lucide-react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { missedEventMs } from "../../../kernel/realtime";
import { useAction } from "../../../kernel/useAction";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { downstreamMatchIds, entrantsReady, matchId, poolStandings, resolveEntrant, type BetSide, type TournamentBetMarket, type TournamentGameState, type TournamentMatch, type TournamentResult } from "../domain/Tournament";
import { tournamentCategories } from "../domain/brackets";
import { tournamentsModule } from "../tournaments.module";

export const tournamentKey = ["tournaments"] as const;

const categoryCopy: Readonly<Record<string, { title: string; format: string }>> = {
  "bd-ms": { title: t("Cầu lông · Đơn nam"), format: t("28 trận · Loại trực tiếp") },
  "bd-ws": { title: t("Cầu lông · Đơn nữ"), format: t("21 trận · Loại trực tiếp") },
  "bd-md": { title: t("Cầu lông · Đôi nam"), format: t("18 trận · Có tranh hạng ba") },
  "bd-wd": { title: t("Cầu lông · Đôi nữ"), format: t("15 trận · Loại trực tiếp") },
  "bd-xd": { title: t("Cầu lông · Đôi nam nữ"), format: t("13 trận · Loại trực tiếp") },
  "tt-men": { title: t("Bóng bàn · Nam"), format: t("25 trận · Vòng bảng + loại trực tiếp") },
  "tt-women": { title: t("Bóng bàn · Nữ"), format: t("14 trận · Vòng bảng + loại trực tiếp") },
};
const roundCopy: Readonly<Record<string, string[]>> = {
  "bd-ms": [t("Vòng 1"), t("Vòng 1/8"), t("Tứ kết"), t("Bán kết"), t("Chung kết")],
  "bd-ws": [t("Vòng 1"), t("Vòng 1/8"), t("Tứ kết"), t("Bán kết"), t("Chung kết")],
  "bd-md": [t("Vòng 1"), t("Vòng 1/8"), t("Tứ kết"), t("Bán kết"), t("Tranh hạng Ba"), t("Chung kết")],
  "bd-wd": [t("Vòng 1/8"), t("Tứ kết"), t("Bán kết"), t("Chung kết")],
  "bd-xd": [t("Vòng 1/8"), t("Tứ kết"), t("Bán kết"), t("Chung kết")],
  "tt-men": [t("Lượt 1"), t("Lượt 2"), t("Lượt 3"), t("Tứ kết"), t("Bán kết"), t("Chung kết")],
  "tt-women": [t("Lượt 1"), t("Lượt 2"), t("Lượt 3"), t("Tứ kết"), t("Bán kết"), t("Chung kết")],
};
const emptyGameState: TournamentGameState = {
  balance: 0, isAdmin: false, treasuryBalance: null, reservedLiability: null, markets: {}, requests: [], pendingRequestAmount: null,
};

export function TournamentPage() {
  const tournament = useModule(tournamentsModule);
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: [...tournamentKey, "state"],
    queryFn: () => tournament.state(),
    // The private realtime topic reloads both at once; the timers only cover a missed event.
    refetchInterval: missedEventMs,
    staleTime: 15_000,
  });
  const game = useQuery({
    queryKey: [...tournamentKey, "game"],
    queryFn: () => tournament.gameState(),
    refetchInterval: missedEventMs,
    staleTime: 10_000,
  });
  const { run, pending, error } = useAction(tournamentKey);
  const [selectedCategoryId, setSelectedCategoryId] = useState(tournamentCategories[0].id);
  const [editing, setEditing] = useState<TournamentMatch | null>(null);
  const [notice, setNotice] = useState("");
  const category = tournamentCategories.find(item => item.id === selectedCategoryId) ?? tournamentCategories[0];
  const results = useMemo(() => new Map((state.data ?? []).map(item => [item.matchId, item])), [state.data]);
  const gameState = game.data ?? emptyGameState;
  const finished = category.matches.filter(match => results.get(matchId(category.id, match.number))?.winner).length;
  const totalVotes = category.matches.reduce((sum, match) => {
    const result = results.get(matchId(category.id, match.number));
    return sum + (result?.votesA ?? 0) + (result?.votesB ?? 0);
  }, 0);

  useEffect(() => {
    return tournament.subscribe(() => void queryClient.invalidateQueries({ queryKey: tournamentKey }));
  }, [tournament, queryClient]);

  function saveQuickResult(match: TournamentMatch, winner: "a" | "b") {
    const key = matchId(category.id, match.number);
    const previous = results.get(key)?.winner ?? null;
    const cascade = previous === winner ? [] : downstreamMatchIds(category, match.number);
    run(() => tournament.setResult(key, results.get(key)?.score ?? "", winner, cascade), () => setNotice(t("Đã cập nhật kết quả trận {0}.", match.number)));
  }

  function saveVote(match: TournamentMatch, pick: "a" | "b") {
    run(() => tournament.vote(matchId(category.id, match.number), pick), () => setNotice(t("Đã ghi nhận dự đoán trận {0}.", match.number)));
  }

  function saveBet(match: TournamentMatch, side: BetSide, stake: number) {
    run(() => tournament.placeBet(matchId(category.id, match.number), side, stake), () => setNotice(t("Đã cược {0} xu cho bên {1} trận {2}.", stake, side.toUpperCase(), match.number)));
  }

  function withdrawBet(match: TournamentMatch) {
    run(() => tournament.placeBet(matchId(category.id, match.number), null, 0), () => setNotice(t("Đã rút cược trận {0}; xu đã về ví.", match.number)));
  }

  function changeMarket(match: TournamentMatch, action: "lock" | "open" | "cancel") {
    const id = matchId(category.id, match.number);
    const call = action === "lock" ? () => tournament.lockMarket(id)
      : action === "open" ? () => tournament.openMarket(id)
        : () => tournament.cancelMarket(id);
    const message = action === "lock" ? t("Đã khóa cược trận {0}.", match.number)
      : action === "open" ? t("Đã mở lại cược trận {0}.", match.number)
        : t("Đã hủy cược trận {0}; các xu được hoàn.", match.number);
    run(call, () => setNotice(message));
  }

  function requestTopup(amount: number) {
    run(() => tournament.requestTopup(amount), () => setNotice(t("Đã gửi yêu cầu nhận {0} xu đến admin.", amount)));
  }

  function decideTopup(id: string, approve: boolean) {
    run(() => tournament.decideTopup(id, approve), () => setNotice(approve ? t("Đã cộng xu vào ví.") : t("Đã từ chối yêu cầu xu.")));
  }

  const loadProblem = state.isError ? errorMessage(state.error, t("Không tải được dữ liệu hội thao."))
    : game.isError ? errorMessage(game.error, t("Chưa tải được ví xu hội thao.")) : "";

  return <main className="mx-auto max-w-[1500px] space-y-5">
    <header className="overflow-hidden rounded-[30px] bg-[var(--ink)] p-5 text-[var(--paper)] sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="max-w-3xl">
          <div className="mb-4 grid size-12 place-items-center rounded-2xl bg-[var(--lime)] text-[var(--ink)]"><Trophy size={23} /></div>
          <p className="text-sm font-bold text-white/65">{t("KÝ TÚC XÁ CỎ MAY · 2026")}</p>
          <h1 className="mt-1 text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Nhánh đấu hội thao")}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">{t("Theo dõi lịch đấu, cập nhật người thắng và dự đoán kết quả cùng bạn bè trong app.")}</p>
        </div>
        <div className="grid min-w-[220px] grid-cols-2 gap-2 self-end sm:min-w-[450px] sm:grid-cols-3">
          <HeroStat label={t("Nội dung")} value={`${tournamentCategories.length}`} />
          <HeroStat label={t("Tổng số trận")} value={`${tournamentCategories.reduce((sum, item) => sum + item.matches.length, 0)}`} />
          <HeroStat label={t("Ví xu của bạn")} value={game.isPending ? "…" : formatCoins(gameState.balance)} />
        </div>
      </div>
    </header>

    {(loadProblem || error) && <div role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{loadProblem || error} {loadProblem && <Button variant="ghost" disabled={state.isFetching} onClick={() => void state.refetch()}>{t("Thử tải lại")}</Button>}</div>}
    {notice && <p role="status" className="rounded-2xl bg-[var(--soft)] p-3 text-sm font-semibold">{notice}</p>}

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <section className="min-w-0 space-y-4" aria-label={t("Nội dung thi đấu")}>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label={t("Chọn nội dung")}>
          {tournamentCategories.map(item => <button key={item.id} id={`category-${item.id}`} type="button" role="tab" aria-selected={item.id === category.id} onClick={() => { setSelectedCategoryId(item.id); setEditing(null); }} className={`min-h-11 shrink-0 rounded-2xl border px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${item.id === category.id ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"}`}>
            {categoryCopy[item.id]?.title ?? item.name}
          </button>)}
        </div>

        <Card className="overflow-hidden" title={categoryCopy[category.id]?.title ?? category.name} action={<span className="rounded-full bg-[var(--soft)] px-3 py-1.5 text-xs font-bold text-[var(--muted)]">{categoryCopy[category.id]?.format ?? category.format}</span>}>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <SmallStat label={t("Đã có kết quả")} value={`${finished}/${category.matches.length}`} icon={<Check size={15} />} />
            <SmallStat label={t("Lượt dự đoán")} value={`${totalVotes}`} icon={<Vote size={15} />} />
            <SmallStat label={t("Đồng bộ")} value={state.isError ? t("Chưa kết nối") : state.isFetching ? t("Đang tải…") : t("Đã đồng bộ")} icon={state.isFetching ? <LoaderCircle className="animate-spin" size={15} /> : <span className={`size-2 rounded-full ${state.isError ? "bg-red-500" : "bg-emerald-500"}`} />} className="col-span-2 sm:col-span-1" />
          </div>
          {state.isPending ? <p role="status" className="py-8 text-center text-sm text-[var(--muted)]">{t("Đang tải kết quả và bình chọn…")}</p> : <>
            {category.pools && <div className="mb-5">
              <div className="mb-3 flex items-center gap-2"><h2 className="font-bold">{t("Bảng xếp hạng vòng bảng")}</h2><span title={t("Xếp theo số trận thắng; nếu bằng nhau thì theo thứ tự danh sách gốc.")} className="text-[var(--muted)]"><CircleHelp size={15} /></span></div>
              <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                {category.pools.map(pool => <PoolCard key={pool.id} category={category} poolId={pool.id} results={results} />)}
              </div>
            </div>}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-bold">{t("Sơ đồ nhánh đấu")}</h2><p className="mt-1 text-xs text-[var(--muted)]">{t("Cuộn ngang để xem các vòng tiếp theo.")}</p></div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)]"><Clock3 size={14} />{t("Trận chờ cập nhật")}: {category.matches.length - finished}</span>
            </div>
            <div className="-mx-2 overflow-x-auto px-2 pb-3" aria-label={t("Các vòng đấu")}>
              <div className="flex min-w-max items-start gap-3 snap-x snap-mandatory">
                {roundList(category.matches).map(round => <section key={round.label} className="w-[260px] shrink-0 snap-start" aria-label={round.label}>
                  <div className="mb-2 flex items-center justify-between rounded-xl bg-[var(--soft)] px-3 py-2">
                    <h3 className="text-xs font-black uppercase tracking-wide">{roundCopy[category.id]?.[round.matches[0].roundOrder] ?? round.label}</h3><span className="text-[10px] font-bold text-[var(--muted)]">{t("{0} trận", round.matches.length)}</span>
                  </div>
                  <div className="space-y-2.5">
                  {round.matches.map(match => <MatchCard key={match.number} categoryId={category.id} match={match} category={category} results={results} market={gameState.markets[matchId(category.id, match.number)]} walletBalance={gameState.balance} isAdmin={gameState.isAdmin} pending={pending} onQuickResult={saveQuickResult} onVote={saveVote} onBet={saveBet} onWithdraw={withdrawBet} onMarketChange={changeMarket} onEdit={() => setEditing(match)} />)}
                  </div>
                </section>)}
              </div>
            </div>
          </>}
        </Card>
      </section>

      <aside className="space-y-4">
        <CoinPanel game={gameState} busy={pending} onRequest={requestTopup} onDecide={decideTopup} />
        <Card title={t("Cập nhật nhanh")}>
          <ol className="space-y-3 text-sm leading-5">
            <Instruction number="1" text={t("Chọn nội dung và tìm trận đang diễn ra.")} />
            <Instruction number="2" text={t("Chạm A thắng hoặc B thắng để lưu kết quả ngay.")} />
            <Instruction number="3" text={t("Nhập tỉ số nếu muốn lưu điểm từng set.")} />
          </ol>
          <p className="mt-4 rounded-2xl bg-[var(--soft)] p-3 text-xs leading-5 text-[var(--muted)]">{t("Người thắng và người thua sẽ tự chuyển sang trận kế tiếp. Kết quả được chia sẻ với mọi tài khoản app.")}</p>
        </Card>
        <Card title={t("Bình chọn trận đấu")}>
          <div className="mb-3 grid size-10 place-items-center rounded-xl bg-[var(--lime)] text-[var(--ink)]"><Vote size={19} /></div>
          <p className="text-sm leading-6 text-[var(--muted)]">{t("Mỗi tài khoản được dự đoán một lần cho mỗi trận. Có thể đổi lựa chọn đến khi trận có kết quả.")}</p>
          <div className="mt-4 flex items-center gap-2 text-xs font-bold"><span className="size-2 rounded-full bg-[var(--lime)]" />{t("Tổng lượt dự đoán")}<span className="ml-auto text-base text-[var(--ink)]">{totalVotes}</span></div>
        </Card>
      </aside>
    </div>

    {gameState.isAdmin && <ResultDialog match={editing} current={editing ? results.get(matchId(category.id, editing.number)) : undefined} busy={pending} onClose={() => setEditing(null)} onSave={(match, score, winner) => {
      const key = matchId(category.id, match.number);
      const previous = results.get(key)?.winner ?? null;
      const cascade = previous === winner ? [] : downstreamMatchIds(category, match.number);
      run(() => tournament.setResult(key, score, winner, cascade), () => {
        setEditing(null);
        setNotice(t("Đã lưu kết quả trận {0}.", match.number));
      });
    }} />}
  </main>;
}

function roundList(matches: TournamentMatch[]) {
  const grouped = new Map<number, { label: string; matches: TournamentMatch[] }>();
  for (const match of matches) {
    const round = grouped.get(match.roundOrder) ?? { label: match.round, matches: [] };
    round.matches.push(match);
    grouped.set(match.roundOrder, round);
  }
  return [...grouped.values()];
}

function MatchCard({ categoryId, match, category, results, market, walletBalance, isAdmin, pending, onQuickResult, onVote, onBet, onWithdraw, onMarketChange, onEdit }: {
  categoryId: string;
  match: TournamentMatch;
  category: typeof tournamentCategories[number];
  results: ReadonlyMap<string, TournamentResult>;
  market?: TournamentBetMarket;
  walletBalance: number;
  isAdmin: boolean;
  pending: boolean;
  onQuickResult: (match: TournamentMatch, winner: "a" | "b") => void;
  onVote: (match: TournamentMatch, pick: "a" | "b") => void;
  onBet: (match: TournamentMatch, side: BetSide, stake: number) => void;
  onWithdraw: (match: TournamentMatch) => void;
  onMarketChange: (match: TournamentMatch, action: "lock" | "open" | "cancel") => void;
  onEdit: () => void;
}) {
  const id = matchId(categoryId, match.number);
  const result = results.get(id);
  const a = resolveEntrant(match.a, category, results);
  const b = resolveEntrant(match.b, category, results);
  const ready = entrantsReady(match, category, results);
  const complete = result?.winner !== null && result?.winner !== undefined;
  const votes = (result?.votesA ?? 0) + (result?.votesB ?? 0);
  const votesAPercent = votes ? Math.round((result!.votesA / votes) * 100) : 50;
  return <article className={`rounded-2xl border p-3 transition-colors ${complete ? "border-emerald-500/30 bg-emerald-500/[.045]" : "border-[var(--border)] bg-[var(--surface)]"}`} aria-label={t("Trận {0}", match.number)}>
    <div className="mb-2 flex items-center justify-between gap-2">
      <span className="text-[10px] font-black uppercase tracking-wider text-[var(--muted)]">{t("Trận {0}", match.number)}</span>
      {complete ? <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">{t("Đã xong")}</span> : <span className="rounded-full bg-[var(--soft)] px-2 py-1 text-[10px] font-bold text-[var(--muted)]">{t("Chờ đấu")}</span>}
    </div>
    <div className="space-y-1.5">
      <EntrantRow name={a} winner={result?.winner === "a"} muted={complete && result.winner !== "a"} />
      <div className="flex items-center gap-2 px-1 text-[9px] font-bold uppercase tracking-widest text-[var(--muted)]"><span className="h-px flex-1 bg-[var(--border)]" />{result?.score || t("vs")}<span className="h-px flex-1 bg-[var(--border)]" /></div>
      <EntrantRow name={b} winner={result?.winner === "b"} muted={complete && result.winner !== "b"} />
    </div>
    {complete && <p className="mt-2 flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"><Check size={12} />{t("Bên {0} thắng", result.winner === "a" ? "A" : "B")}{result.updatedAt && <time className="ml-auto font-medium text-[var(--muted)]" dateTime={result.updatedAt}>{new Date(result.updatedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</time>}</p>}
    <div className="mt-3 border-t border-[var(--border)] pt-2.5">
      {ready && !complete ? <>
        <div className="mb-2 flex items-center justify-between text-[10px] font-semibold text-[var(--muted)]"><span>{t("Dự đoán của mọi người")}</span><span>{t("{0} lượt", votes)}</span></div>
        <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-[var(--soft)]"><div className="h-full rounded-full bg-[var(--lime)] transition-[width]" style={{ width: `${votesAPercent}%` }} /></div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant={result?.myVote === "a" ? "secondary" : "ghost"} disabled={pending} aria-pressed={result?.myVote === "a"} aria-label={t("Dự đoán thắng: {0}", a)} onClick={() => onVote(match, "a")} className="rounded-xl border border-[var(--border)] px-2 py-1.5 text-[11px]">A · {result?.votesA ?? 0}</Button>
          <Button variant={result?.myVote === "b" ? "secondary" : "ghost"} disabled={pending} aria-pressed={result?.myVote === "b"} aria-label={t("Dự đoán thắng: {0}", b)} onClick={() => onVote(match, "b")} className="rounded-xl border border-[var(--border)] px-2 py-1.5 text-[11px]">B · {result?.votesB ?? 0}</Button>
        </div>
      </> : !ready && <p className="mb-2 text-[10px] leading-4 text-[var(--muted)]">{t("Chờ kết quả trận trước để xác định người thi đấu.")}</p>}
      <BetPanel id={id} match={match} market={market} ready={ready} complete={complete} walletBalance={walletBalance} isAdmin={isAdmin} pending={pending} onBet={onBet} onWithdraw={onWithdraw} onMarketChange={onMarketChange} />
      {isAdmin && <>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant={result?.winner === "a" ? "secondary" : "primary"} disabled={pending || !ready || (market?.status === "open" && market.participants > 0)} onClick={() => onQuickResult(match, "a")} aria-label={t("Ghi nhận bên A thắng trận {0}", match.number)} className="rounded-xl px-2 py-1.5 text-[10px]">{t("A thắng")}</Button>
          <Button variant={result?.winner === "b" ? "secondary" : "primary"} disabled={pending || !ready || (market?.status === "open" && market.participants > 0)} onClick={() => onQuickResult(match, "b")} aria-label={t("Ghi nhận bên B thắng trận {0}", match.number)} className="rounded-xl px-2 py-1.5 text-[10px]">{t("B thắng")}</Button>
        </div>
        <button type="button" disabled={pending || !ready || (market?.status === "open" && market.participants > 0)} onClick={onEdit} className="mt-2 min-h-11 w-full rounded-xl text-xs font-bold text-[var(--muted)] underline decoration-dotted underline-offset-4 hover:text-[var(--ink)] disabled:opacity-45">{complete ? t("Sửa tỉ số / kết quả") : t("Nhập tỉ số")}</button>
      </>}
    </div>
  </article>;
}

function BetPanel({ id, match, market, ready, complete, walletBalance, isAdmin, pending, onBet, onWithdraw, onMarketChange }: {
  id: string;
  match: TournamentMatch;
  market?: TournamentBetMarket;
  ready: boolean;
  complete: boolean;
  walletBalance: number;
  isAdmin: boolean;
  pending: boolean;
  onBet: (match: TournamentMatch, side: BetSide, stake: number) => void;
  onWithdraw: (match: TournamentMatch) => void;
  onMarketChange: (match: TournamentMatch, action: "lock" | "open" | "cancel") => void;
}) {
  const [side, setSide] = useState<BetSide>(market?.mySide ?? "a");
  const [stake, setStake] = useState(market?.myStake || 10);
  useEffect(() => {
    setSide(market?.mySide ?? "a");
    setStake(market?.myStake || 10);
  }, [id, market?.mySide, market?.myStake]);
  const status = market?.status ?? "open";
  const participants = market?.participants ?? 0;
  const myStake = market?.myStake ?? 0;
  const availableForEdit = walletBalance + myStake;
  const validStake = Number.isInteger(stake) && stake > 0 && stake <= availableForEdit;

  return <section className="mt-3 space-y-2 border-t border-[var(--border)] pt-2.5" aria-label={t("Cược xu trận {0}", match.number)}>
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px]">
      <b className="inline-flex items-center gap-1.5"><Coins size={13} />{t("Cược xu")}</b>
      <span className="font-semibold text-[var(--muted)]">{t("{0}/6 người", participants)} · A {formatCoins(market?.totalA ?? 0)} / B {formatCoins(market?.totalB ?? 0)} {t("xu")}</span>
    </div>
    {market?.myStake ? <p className="rounded-lg bg-[var(--soft)] px-2.5 py-2 text-[10px] leading-4">{t("Bạn đã cược {0} xu cho bên {1}.", formatCoins(market.myStake), market.mySide?.toUpperCase() ?? "A")}</p> : null}
    {ready && !complete && !isAdmin && status === "open" && <>
      <div className="grid grid-cols-2 gap-2">
        {(["a", "b"] as const).map(option => <button key={option} type="button" aria-pressed={side === option} onClick={() => setSide(option)} className={`min-h-11 rounded-xl border px-2 text-[10px] font-bold ${side === option ? "border-[var(--ink)] bg-[var(--soft)] text-[var(--ink)]" : "border-[var(--border)] text-[var(--muted)]"}`}>
          {option.toUpperCase()} · {t("Bên {0}", option.toUpperCase())}
        </button>)}
      </div>
      <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-[10px] font-semibold text-[var(--muted)]">
        <span>{t("Số xu cược")}</span>
        <input aria-label={t("Số xu cược trận {0}", match.number)} type="number" min="1" max={availableForEdit} step="1" value={stake} onChange={event => setStake(Number(event.target.value))} className="field h-11 w-24 px-2 text-right text-xs" />
      </label>
      <p className="text-[10px] leading-4 text-[var(--muted)]">{t("Đúng bên thắng: nhận tổng cộng gấp đôi tiền cược ({0} xu).", formatCoins(Math.max(0, stake) * 2))}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button disabled={pending || !validStake} onClick={() => onBet(match, side, stake)} className="min-h-11 rounded-xl px-2 text-[10px]">{myStake ? t("Cập nhật cược") : t("Đặt cược")}</Button>
        {myStake > 0 ? <Button variant="ghost" disabled={pending} onClick={() => onWithdraw(match)} className="min-h-11 rounded-xl px-2 text-[10px]">{t("Rút cược")}</Button> : <span className="min-h-11" />}
      </div>
    </>}
    {ready && !complete && !isAdmin && status === "locked" && <p className="rounded-lg bg-[var(--soft)] px-2.5 py-2 text-[10px]">{t("Admin đã khóa cược trước khi trận bắt đầu.")}</p>}
    {status === "cancelled" && <p className="rounded-lg bg-[var(--soft)] px-2.5 py-2 text-[10px]">{t("Cược đã hủy; xu được hoàn lại.")}</p>}
    {status === "refunded" && <p className="rounded-lg bg-[var(--soft)] px-2.5 py-2 text-[10px]">{t("Chưa đủ 6 người cược; mọi người đã được hoàn xu.")}</p>}
    {status === "settled" && market?.winningSide && <p className="rounded-lg bg-emerald-500/10 px-2.5 py-2 text-[10px]">{t("Đã chốt cược: bên {0} thắng.", market.winningSide.toUpperCase())}</p>}
    {isAdmin && !complete && ready && <div className="grid grid-cols-2 gap-2">
      {(status === "open" || status === "locked") && <>
        <Button variant="secondary" disabled={pending || status === "locked"} onClick={() => onMarketChange(match, "lock")} className="min-h-11 rounded-xl px-2 text-[10px]"><LockKeyhole size={13} />{status === "locked" ? t("Đã khóa") : t("Khóa cược")}</Button>
        <Button variant="ghost" disabled={pending} onClick={() => onMarketChange(match, "cancel")} className="min-h-11 rounded-xl px-2 text-[10px]"><X size={13} />{t("Hủy & hoàn xu")}</Button>
      </>}
      {status === "cancelled" && <Button variant="secondary" disabled={pending} onClick={() => onMarketChange(match, "open")} className="col-span-2 min-h-11 rounded-xl px-2 text-[10px]"><UnlockKeyhole size={13} />{t("Mở lại nhận cược")}</Button>}
    </div>}
    {isAdmin && status === "open" && participants > 0 && <p className="text-[10px] leading-4 text-[var(--warning)]">{t("Khóa cược trước khi chốt kết quả.")}</p>}
    {isAdmin && status === "locked" && <p className="text-[10px] leading-4 text-[var(--muted)]">{t("Đã khóa cược; cập nhật kết quả để thanh toán hoặc hoàn xu.")}</p>}
    {!isAdmin && <p className="text-[9px] leading-4 text-[var(--muted)]">{t("Một tài khoản chỉ cược một bên; có thể đổi hoặc rút trước khi khóa. Cần ít nhất 6 người để nhận thưởng.")}</p>}
  </section>;
}

function EntrantRow({ name, winner, muted }: { name: string; winner: boolean; muted: boolean }) {
  return <div className={`flex min-h-9 items-center gap-2 rounded-xl px-2.5 py-1.5 ${winner ? "bg-emerald-500/10 font-extrabold text-emerald-800 dark:text-emerald-200" : muted ? "text-[var(--muted)] opacity-60" : "bg-[var(--soft)] font-semibold"}`}>
    <span className={`grid size-5 shrink-0 place-items-center rounded-md text-[9px] font-black ${winner ? "bg-emerald-500 text-white" : "bg-[var(--surface)] text-[var(--muted)]"}`}>{winner ? <Check size={12} /> : name === "" ? "?" : "•"}</span>
    <span className="min-w-0 break-words text-xs leading-4">{name}</span>
  </div>;
}

function ResultDialog({ match, current, busy, onClose, onSave }: {
  match: TournamentMatch | null;
  current?: TournamentResult;
  busy: boolean;
  onClose: () => void;
  onSave: (match: TournamentMatch, score: string, winner: "a" | "b" | null) => void;
}) {
  const [score, setScore] = useState("");
  const [winner, setWinner] = useState<"a" | "b" | "">("");
  useEffect(() => {
    setScore(current?.score ?? "");
    setWinner(current?.winner ?? "");
  }, [match?.number, current?.score, current?.winner]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (match && winner) onSave(match, score.trim(), winner);
  }

  return <DialogPanel open={Boolean(match)} onOpenChange={open => { if (!open) onClose(); }} title={t("Cập nhật trận {0}", match?.number ?? "")} description={t("Lưu kết quả để tự chuyển người thắng sang vòng kế tiếp.")} busy={busy} size="sm">
    {match && <form onSubmit={submit} className="space-y-4">
      <label className="grid gap-1.5 text-sm font-bold">{t("Tỉ số (không bắt buộc)")}<input data-dialog-initial-focus className="field" value={score} onChange={event => setScore(event.target.value)} placeholder={t("Ví dụ: 21-18, 18-21, 21-17")} maxLength={40} /></label>
      <fieldset className="space-y-2"><legend className="mb-2 text-sm font-bold">{t("Bên thắng")}</legend>
        {(["a", "b"] as const).map(side => <label key={side} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 ${winner === side ? "border-[var(--ink)] bg-[var(--soft)]" : "border-[var(--border)]"}`}>
          <input type="radio" name="winner" value={side} checked={winner === side} onChange={() => setWinner(side)} />
          <span className="text-xs font-bold text-[var(--muted)]">{side.toUpperCase()}</span><span className="text-sm font-semibold">{side === "a" ? t("Bên A") : t("Bên B")}</span>
        </label>)}
      </fieldset>
      <div className="flex flex-wrap justify-between gap-2">
        {current?.winner && <Button type="button" variant="ghost" disabled={busy} className="text-[var(--danger)]" onClick={() => onSave(match, "", null)}>{t("Gỡ kết quả")}</Button>}
        <Button type="submit" disabled={busy || !winner} className="ml-auto">{busy ? t("Đang lưu…") : t("Lưu kết quả")}</Button>
      </div>
      {current?.winner && <p className="text-xs leading-5 text-[var(--muted)]">{t("Gỡ kết quả sẽ mở lại bình chọn và các trận sau sẽ chờ kết quả mới.")}</p>}
    </form>}
  </DialogPanel>;
}

function PoolCard({ category, poolId, results }: { category: typeof tournamentCategories[number]; poolId: string; results: ReadonlyMap<string, TournamentResult> }) {
  const standings = poolStandings(category, poolId, results);
  const matches = category.matches.filter(item => item.pool === poolId);
  const completed = matches.filter(item => results.get(matchId(category.id, item.number))?.winner).length;
  return <div className="overflow-hidden rounded-2xl border border-[var(--border)]">
    <div className="flex items-center justify-between bg-[var(--soft)] px-3 py-2"><b className="text-xs">{t("Bảng {0}", poolId)}</b><span className="text-[10px] font-semibold text-[var(--muted)]">{completed}/{matches.length} {t("trận")}</span></div>
    <ol className="divide-y divide-[var(--border)]">
      {standings.map((item, index) => <li key={item.name} className="grid grid-cols-[20px_minmax(0,1fr)_28px_34px] items-center gap-2 px-3 py-2 text-[11px]">
        <span className="font-black text-[var(--muted)]">{index + 1}</span><span className="min-w-0 break-words font-semibold">{item.name}</span><span title={t("Trận thắng")}>{item.wins}T</span><span title={t("Đã đấu")}>{item.played}/{matches.length}</span>
      </li>)}
    </ol>
  </div>;
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-white/10 bg-white/[.07] px-4 py-3"><p className="text-[10px] font-bold uppercase tracking-widest text-white/60">{label}</p><p className="mt-1 text-2xl font-black">{value}</p></div>;
}

function SmallStat({ label, value, icon, className = "" }: { label: string; value: string; icon: ReactNode; className?: string }) {
  return <div className={`flex min-w-0 items-center gap-2 rounded-xl bg-[var(--soft)] px-3 py-2.5 ${className}`}><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-[var(--surface)] text-[var(--muted)]">{icon}</span><span className="min-w-0"><span className="block truncate text-[9px] font-bold uppercase tracking-wide text-[var(--muted)]">{label}</span><b className="block truncate text-xs">{value}</b></span></div>;
}

function Instruction({ number, text }: { number: string; text: string }) {
  return <li className="flex items-start gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-lg bg-[var(--lime)] text-xs font-black">{number}</span><span>{text}</span></li>;
}

function CoinPanel({ game, busy, onRequest, onDecide }: {
  game: TournamentGameState;
  busy: boolean;
  onRequest: (amount: number) => void;
  onDecide: (requestId: string, approve: boolean) => void;
}) {
  const [amount, setAmount] = useState(500);
  if (game.isAdmin) {
    const available = (game.treasuryBalance ?? 0) - (game.reservedLiability ?? 0);
    return <Card title={t("Ngân quỹ trò chơi")} action={<span className="inline-flex items-center gap-1 rounded-full bg-[var(--soft)] px-2.5 py-1 text-[10px] font-bold"><Wallet size={12} />{formatCoins(game.treasuryBalance ?? 0)} {t("xu")}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <SmallStat label={t("Đã khóa cho cược đang mở")} value={formatCoins(game.reservedLiability ?? 0)} icon={<LockKeyhole size={14} />} />
        <SmallStat label={t("Có thể nhận thêm cược") } value={formatCoins(Math.max(0, available))} icon={<Coins size={14} />} />
      </div>
      <p className="mt-3 rounded-xl bg-[var(--soft)] p-3 text-xs leading-5 text-[var(--muted)]">{t("Hệ thống chỉ nhận cược nếu ngân quỹ đủ bù mức chênh lệch xấu nhất. Kết quả trả gấp đôi tổng tiền cược cho bên thắng.")}</p>
      <div className="mt-4 border-t border-[var(--border)] pt-3">
        <div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-sm font-bold">{t("Yêu cầu nhận xu")}</h3><span className="text-xs font-semibold text-[var(--muted)]">{game.requests.length}</span></div>
        {game.requests.length ? <ul className="divide-y divide-[var(--border)]">
          {game.requests.map(request => <li key={request.id} className="py-3">
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><b className="block truncate text-sm">{request.name}</b><span className="text-xs text-[var(--muted)]">{request.username ? `@${request.username} · ` : ""}{t("Muốn nhận {0} xu", formatCoins(request.amount))}</span></div><time className="shrink-0 text-[10px] text-[var(--muted)]" dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleDateString()}</time></div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button disabled={busy} onClick={() => onDecide(request.id, true)} className="min-h-11 rounded-xl px-2 text-xs">{t("Cộng xu")}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => onDecide(request.id, false)} className="min-h-11 rounded-xl px-2 text-xs">{t("Từ chối")}</Button>
            </div>
          </li>)}
        </ul> : <p className="py-3 text-sm text-[var(--muted)]">{t("Chưa có yêu cầu nạp xu.")}</p>}
      </div>
    </Card>;
  }

  return <Card title={t("Ví xu hội thao")} action={<span className="inline-flex items-center gap-1 rounded-full bg-[var(--soft)] px-2.5 py-1 text-[10px] font-bold"><Coins size={12} />{formatCoins(game.balance)} {t("xu")}</span>}>
    <p className="text-xs leading-5 text-[var(--muted)]">{t("Bạn bắt đầu với 100 xu vui chơi. Xu không quy đổi thành tiền. Cược đúng nhận tổng cộng gấp đôi số xu đã cược.")}</p>
    {game.pendingRequestAmount != null ? <p className="mt-3 rounded-xl bg-[var(--soft)] p-3 text-xs leading-5">{t("Yêu cầu nhận {0} xu đang chờ admin xử lý.", formatCoins(game.pendingRequestAmount))}</p> : <form className="mt-3 space-y-2" onSubmit={event => { event.preventDefault(); if (Number.isInteger(amount) && amount > 0 && amount <= 10000) onRequest(amount); }}>
      <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs font-semibold">{t("Muốn nhận thêm xu")}
        <input aria-label={t("Số xu muốn nhận")} type="number" min="1" max="10000" step="1" value={amount} onChange={event => setAmount(Number(event.target.value))} className="field h-11 w-24 px-2 text-right text-xs" />
      </label>
      <Button type="submit" disabled={busy || !Number.isInteger(amount) || amount < 1 || amount > 10000} className="min-h-11 w-full rounded-xl text-xs">{t("Gửi yêu cầu đến admin")}</Button>
    </form>}
    <p className="mt-3 border-t border-[var(--border)] pt-3 text-[10px] leading-4 text-[var(--muted)]">{t("Mỗi trận cần ít nhất 6 người đặt cược. Nếu ít hơn khi chốt kết quả, xu cược sẽ được hoàn.")}</p>
  </Card>;
}

function formatCoins(amount: number) {
  return new Intl.NumberFormat(locale).format(Math.max(0, amount));
}
