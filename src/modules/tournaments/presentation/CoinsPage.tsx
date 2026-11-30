import { ArrowDownLeft, ArrowUpRight, Crown, HandCoins, Send } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useAction } from "../../../kernel/useAction";
import { useFlip } from "../../../kernel/useFlip";
import type { CoinBoardRow } from "../domain/Tournament";
import { tournamentsModule } from "../tournaments.module";
import { formatCoins, RoleSwitch, TournamentHero } from "./parts";
import { emptyGame, tournamentKey, useCoinBoard, useGame, useTournamentLive, useTransfers } from "./useTournament";

function coinRankTone(rank: number) {
  if (rank === 1) return "bg-amber-400 text-[#1f1524] border-[#1f1524]";
  if (rank === 2) return "bg-slate-300 text-[#0f172a] border-[#0f172a]";
  if (rank === 3) return "bg-amber-700 text-white border-[#1f1524]";
  return "bg-[var(--soft)] text-[var(--muted)] border-transparent";
}

/** The coin board of every member, and coins between members: send at once, or ask and wait for a yes. */
export function CoinsPage() {
  useTournamentLive();
  const tournament = useModule(tournamentsModule);
  const board = useCoinBoard();
  const transfers = useTransfers();
  const game = useGame();
  const { run, pending, error } = useAction(tournamentKey);
  const [target, setTarget] = useState<{ row: CoinBoardRow; kind: "send" | "ask" } | null>(null);
  const rows = board.data ?? [];
  const list = useFlip<HTMLOListElement>(rows.map(row => row.userId).join());
  const toAnswer = (transfers.data ?? []).filter(item => item.kind === "ask" && item.status === "pending" && !item.incoming);
  const waiting = (transfers.data ?? []).filter(item => item.kind === "ask" && item.status === "pending" && item.incoming);
  const history = (transfers.data ?? []).filter(item => item.status !== "pending").slice(0, 12);
  const gameState = game.data ?? emptyGame;

  return <div className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Xu vui chơi: không mua bán, không đổi ra tiền")}</p>
        <h1 className="mt-1 text-3xl font-black tracking-[-.04em]">{t("Bảng xu")}</h1>
      </div>
      <RoleSwitch role="player" />
    </header>
    <TournamentHero />
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}

    {toAnswer.length > 0 && <section aria-label={t("Đang xin xu bạn")} className="space-y-2">
      <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Đang xin xu bạn · {0}", toAnswer.length)}</h2>
      {toAnswer.map(item => <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-[var(--r-md)] border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] p-3">
        <HandCoins size={20} aria-hidden className="shrink-0 text-[var(--warn)]" />
        <span className="min-w-0 flex-1 text-sm"><b>{t("{0} xin {1} xu", item.otherName, formatCoins(item.amount))}</b>{item.note && <span className="block text-[var(--muted)]">“{item.note}”</span>}</span>
        <Button disabled={pending || item.amount > gameState.balance} onClick={() => run(() => tournament.answerAsk(item.id, true))}>{t("Cho xu")}</Button>
        <Button variant="ghost" disabled={pending} onClick={() => run(() => tournament.answerAsk(item.id, false))}>{t("Từ chối")}</Button>
      </div>)}
    </section>}

    {board.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(board.error, t("Không tải được bảng xu."))}</p>}
    {board.isPending ? <div role="status" aria-label={t("Đang tải bảng xu")} className="skeleton h-64" /> : <ol ref={list} aria-label={t("Bảng xu")} className="space-y-2">
      {rows.map(row => <li key={row.userId} data-flip={row.userId} className={`flex flex-wrap items-center gap-2 rounded-[var(--r-md)] border-2 p-3 sm:flex-nowrap sm:gap-3 ${row.isMe ? "border-[var(--lime-strong)] bg-[var(--soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
        <span className={`inline-grid size-8 shrink-0 place-items-center rounded-full border-2 text-xs font-black tabular-nums ${coinRankTone(row.rank)}`}>{row.rank}</span>
        <Avatar name={row.name} src={row.avatarUrl} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-bold text-[var(--paper)]" />
        <span className="min-w-0 flex-1"><b className="block truncate">{row.name}{row.isMe && <span className="ml-1 text-xs font-semibold text-[var(--muted)]">{t("(bạn)")}</span>}</b>
          <small className="text-[var(--muted)]">{row.inPlay ? t("{0} xu đang cược", formatCoins(row.inPlay)) : "\u00a0"}</small></span>
        <b className="shrink-0 tabular-nums">{formatCoins(row.balance)}</b>
        {row.rank === 1 && <Crown size={16} className="shrink-0 text-[var(--warn)]" aria-hidden />}
        {!row.isMe && <span className="flex shrink-0 gap-1">
          <button type="button" aria-label={t("Gửi xu cho {0}", row.name)} onClick={() => setTarget({ row, kind: "send" })} className="pressable grid size-11 place-items-center rounded-full bg-[var(--soft)]"><Send size={16} aria-hidden /></button>
          <button type="button" aria-label={t("Xin xu từ {0}", row.name)} onClick={() => setTarget({ row, kind: "ask" })} className="pressable grid size-11 place-items-center rounded-full bg-[var(--soft)]"><HandCoins size={16} aria-hidden /></button>
        </span>}
      </li>)}
    </ol>}

    {waiting.length > 0 && <section aria-label={t("Bạn đang xin")} className="space-y-2">
      <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Bạn đang xin")}</h2>
      {waiting.map(item => <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--soft)] p-3 text-sm">
        <span className="min-w-0 flex-1">{t("Xin {0} {1} xu · đang chờ", item.otherName, formatCoins(item.amount))}</span>
        <Button variant="ghost" disabled={pending} onClick={() => run(() => tournament.cancelAsk(item.id))}>{t("Hủy")}</Button>
      </div>)}
    </section>}

    {history.length > 0 && <section aria-label={t("Lịch sử xu")}>
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Lịch sử")}</h2>
      <ul className="space-y-1 text-sm">{history.map(item => {
        const received = item.status === "done" && item.incoming;
        return <li key={item.id} className="flex items-center gap-2">
          {received ? <ArrowDownLeft size={15} aria-hidden className="shrink-0 text-[var(--ok)]" /> : <ArrowUpRight size={15} aria-hidden className="shrink-0 text-[var(--danger)]" />}
          <span className="min-w-0 flex-1 truncate">{item.status === "done" ? (received ? t("Nhận {0} xu từ {1}", formatCoins(item.amount), item.otherName) : t("Gửi {0} xu cho {1}", formatCoins(item.amount), item.otherName))
            : item.status === "declined" ? t("Yêu cầu {0} xu với {1} bị từ chối", formatCoins(item.amount), item.otherName) : t("Đã hủy yêu cầu {0} xu", formatCoins(item.amount))}</span>
          <span className="text-xs text-[var(--muted)]">{new Date(item.createdAt).toLocaleDateString(locale)}</span>
        </li>;
      })}</ul>
    </section>}

    <TopUp pendingAmount={gameState.pendingRequestAmount} isAdmin={gameState.isAdmin} />
    {target && <TransferSheet row={target.row} kind={target.kind} balance={gameState.balance} onClose={() => setTarget(null)} />}
  </div>;
}

function TransferSheet({ row, kind, balance, onClose }: { row: CoinBoardRow; kind: "send" | "ask"; balance: number; onClose(): void }) {
  const tournament = useModule(tournamentsModule);
  const { run, pending, error } = useAction(tournamentKey);
  const [amount, setAmount] = useState(20);
  const [note, setNote] = useState("");
  const tooMuch = kind === "send" && amount > balance;
  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={pending} size="sm"
    title={kind === "send" ? t("Gửi xu cho {0}", row.name) : t("Xin xu từ {0}", row.name)}
    description={kind === "send" ? t("Xu chuyển ngay, không lấy lại được.") : t("{0} đồng ý thì xu mới chuyển.", row.name)}>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (tooMuch || amount < 1) return; run(() => kind === "send" ? tournament.sendCoins(row.userId, amount, note) : tournament.askCoins(row.userId, amount, note), onClose); }}>
      <div role="group" aria-label={t("Số xu")} className="flex flex-wrap gap-2">
        {[10, 20, 50, 100].map(value => <button key={value} type="button" aria-pressed={amount === value} onClick={() => setAmount(value)}
          className={`pressable min-h-11 min-w-14 rounded-full px-3 text-sm font-bold ${amount === value ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>{value}</button>)}
        <input aria-label={t("Số xu khác")} type="number" min={1} max={10000} value={amount} onChange={event => setAmount(Math.max(1, Math.floor(Number(event.target.value) || 1)))} className="field h-11 w-24 text-right tabular-nums" />
      </div>
      <input aria-label={t("Lời nhắn")} className="field w-full" value={note} maxLength={80} onChange={event => setNote(event.target.value)} placeholder={t("Lời nhắn (không bắt buộc)")} />
      {tooMuch && <p className="text-sm text-[var(--danger)]">{t("Ví của bạn chỉ còn {0} xu.", formatCoins(balance))}</p>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <Button type="submit" className="w-full" disabled={pending || tooMuch || amount < 1}>{kind === "send" ? t("Gửi {0} xu", formatCoins(amount)) : t("Xin {0} xu", formatCoins(amount))}</Button>
    </form>
  </DialogPanel>;
}

/** Asking the admin for coins, as before. */
function TopUp({ pendingAmount, isAdmin }: { pendingAmount: number | null; isAdmin: boolean }) {
  const tournament = useModule(tournamentsModule);
  const { run, pending, error } = useAction(tournamentKey);
  const [amount, setAmount] = useState(100);
  if (isAdmin) return null;
  return <section aria-label={t("Xin admin xu")} className="rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
    {pendingAmount != null ? <p className="text-sm">{t("Yêu cầu nhận {0} xu đang chờ admin xử lý.", formatCoins(pendingAmount))}</p>
      : <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); run(() => tournament.requestTopup(amount)); }}>
        <span className="min-w-0 flex-1 text-sm font-semibold">{t("Hết xu? Xin admin")}</span>
        <input aria-label={t("Số xu muốn nhận")} type="number" min={1} max={10000} value={amount} onChange={event => setAmount(Math.max(1, Math.floor(Number(event.target.value) || 1)))} className="field h-11 w-24 text-right tabular-nums" />
        <Button type="submit" variant="secondary" disabled={pending}>{t("Gửi yêu cầu")}</Button>
      </form>}
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
  </section>;
}
