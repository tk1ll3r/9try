import { useQuery } from "@tanstack/react-query";
import { Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useFeatures } from "../../../kernel/features";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { Chip } from "../../../kernel/ui/Chip";
import { Segmented } from "../../../kernel/ui/Segmented";
import { useAction } from "../../../kernel/useAction";
import { entrantsReady, matchId, resolveEntrant, type CategoryStatus, type TournamentCategory, type TournamentGameState, type TournamentMatch, type TournamentResult } from "../domain/Tournament";
import { tournamentsModule } from "../tournaments.module";
import { MatchActions } from "./MatchActions";
import { MatchSheet } from "./MatchSheet";
import { formatCoins, matchPhase, PhaseBadge, RoleSwitch, type MatchPhase } from "./parts";
import { tournamentKey, useAdminGame, useResults, useStructure, useTournamentLive } from "./useTournament";

type Tab = "matches" | "contents" | "wallets" | "requests";
const statuses: { value: CategoryStatus; label: string }[] = [
  { value: "scheduled", label: t("Có lịch") }, { value: "live", label: t("Đang diễn ra") }, { value: "coming_soon", label: t("Sắp diễn ra") },
  { value: "finished", label: t("Đã xong") }, { value: "hidden", label: t("Ẩn") },
];

/** The admin's desk: run today's matches, edit contents and athletes, manage every wallet, answer coin requests. */
export function AdminPage() {
  useTournamentLive();
  const features = useFeatures();
  const allowed = features.has("app_admin");
  const game = useAdminGame(features.ready && allowed);
  const [tab, setTab] = useState<Tab>("matches");
  if (!features.ready || (allowed && game.isPending)) return <div role="status" aria-label={t("Đang tải…")} className="skeleton h-64" />;
  if (!allowed || !game.data?.isAdmin) return <div className="space-y-3">
    <h1 className="text-3xl font-black tracking-[-.04em]">{t("Quản trị Hội thao")}</h1>
    <p className="rounded-2xl bg-[var(--soft)] p-4 text-sm">{t("Trang này chỉ dành cho admin Hội thao.")}</p>
  </div>;
  return <div className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Quỹ {0} xu · đang bảo đảm {1} xu", formatCoins(game.data.treasuryBalance ?? 0), formatCoins(game.data.reservedLiability ?? 0))}</p>
        <h1 className="mt-1 text-3xl font-black tracking-[-.04em]">{t("Quản trị Hội thao")}</h1>
      </div>
      <RoleSwitch role="admin" />
    </header>
    <Segmented label={t("Mục quản trị")} value={tab} onChange={setTab} options={[
      { value: "matches", label: t("Trận") }, { value: "contents", label: t("Nội dung") }, { value: "wallets", label: t("Ví") },
      { value: "requests", label: game.data.requests.length ? t("Nạp · {0}", game.data.requests.length) : t("Nạp xu") },
    ]} />
    {tab === "matches" && <MatchDesk gameState={game.data} />}
    {tab === "contents" && <Contents />}
    {tab === "wallets" && <Wallets />}
    {tab === "requests" && <Requests gameState={game.data} />}
  </div>;
}

type DeskRow = { category: TournamentCategory; match: TournamentMatch; phase: MatchPhase; ready: boolean };

/**
 * The matches being played, grouped by what the admin does next: being played (pick the winner), betting open
 * (start), not opened yet (open betting or start). Every row acts in one tap; its title opens time, court and names.
 */
function MatchDesk({ gameState }: { gameState: TournamentGameState }) {
  const structure = useStructure();
  const results = useResults();
  const [only, setOnly] = useState("all");
  const [open, setOpen] = useState<{ categoryId: string; number: number } | null>(null);
  const contents = (structure.data ?? []).filter(category => category.status === "scheduled" || category.status === "live");
  const rows: DeskRow[] = contents.filter(category => only === "all" || category.id === only).flatMap(category => category.matches.map(match => {
    const id = matchId(category.id, match.number);
    return { category, match, ready: entrantsReady(match, category, results.map), phase: matchPhase(match.state, gameState.markets[id], !!results.map.get(id)?.winner) };
  }));
  const groups = [
    { key: "live", title: t("Đang đấu"), rows: rows.filter(row => row.phase === "live") },
    { key: "betting", title: t("Đang mở cược"), rows: rows.filter(row => row.phase === "betting" || row.phase === "locked") },
    { key: "ready", title: t("Chưa mở"), rows: rows.filter(row => row.phase === "waiting" && row.ready) },
  ];
  const folded = [
    { key: "later", title: t("Chờ trận trước"), rows: rows.filter(row => row.phase === "waiting" && !row.ready) },
    { key: "done", title: t("Đã xong"), rows: rows.filter(row => row.phase === "finished") },
  ];
  const openCategory = open ? (structure.data ?? []).find(category => category.id === open.categoryId) : undefined;
  const openMatch = openCategory?.matches.find(match => match.number === open?.number);
  const row = (item: DeskRow) => <DeskMatch key={`${item.category.id}-${item.match.number}`} {...item} results={results.map} game={gameState}
    onDetails={() => setOpen({ categoryId: item.category.id, number: item.match.number })} />;

  if (structure.isPending) return <div role="status" aria-label={t("Đang tải lịch thi đấu")} className="skeleton h-64" />;
  return <section aria-label={t("Điều khiển trận")} className="space-y-4">
    <div role="group" aria-label={t("Lọc nội dung")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      <Chip pressed={only === "all"} onClick={() => setOnly("all")}>{t("Tất cả")}</Chip>
      {contents.map(category => <Chip key={category.id} pressed={only === category.id} onClick={() => setOnly(category.id)}>{category.name}</Chip>)}
    </div>
    {contents.length === 0 && <p className="rounded-2xl bg-[var(--soft)] p-4 text-sm">{t("Chưa có nội dung nào đang thi đấu. Đổi trạng thái ở mục Nội dung.")}</p>}
    {groups.map(group => group.rows.length > 0 && <section key={group.key} aria-label={group.title} className="space-y-2">
      <h2 className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${group.key === "live" ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
        {group.key === "live" && <span className="live-dot" aria-hidden />}{group.title} · {group.rows.length}</h2>
      {group.rows.map(row)}
    </section>)}
    {folded.map(group => group.rows.length > 0 && <details key={group.key} className="rounded-[var(--r-md)] border border-[var(--border)] px-3">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{group.title} · {group.rows.length}</summary>
      <div className="space-y-2 pb-3">{group.rows.map(row)}</div>
    </details>)}
    {openCategory && openMatch && <MatchSheet admin category={openCategory} match={openMatch} results={results.map} game={gameState} onClose={() => setOpen(null)} />}
  </section>;
}

function DeskMatch({ category, match, phase, results, game, onDetails }: DeskRow & {
  results: ReadonlyMap<string, TournamentResult>; game: TournamentGameState; onDetails(): void;
}) {
  return <article aria-label={t("{0} · Trận {1}", category.name, match.number)}
    className={`space-y-2 rounded-[var(--r-md)] border-2 bg-[var(--surface)] p-3 ${phase === "live" ? "border-[var(--danger)]" : phase === "betting" ? "border-[var(--ok)]" : "border-[var(--border)]"}`}>
    <div className="flex items-start justify-between gap-2">
      <button type="button" onClick={onDetails} className="min-h-11 min-w-0 flex-1 text-left">
        <small className="block truncate text-[var(--muted)]">{category.name} · {t("Trận {0}", match.number)} · {match.round}{match.court ? ` · ${match.court}` : ""}</small>
        <b className="block truncate text-sm">{resolveEntrant(match.a, category, results)} <span className="font-normal text-[var(--muted)]">vs</span> {resolveEntrant(match.b, category, results)}</b>
      </button>
      <PhaseBadge phase={phase} />
    </div>
    <MatchActions category={category} match={match} results={results} game={game} />
  </article>;
}

function Contents() {
  const tournament = useModule(tournamentsModule);
  const structure = useStructure();
  const { run, pending, error } = useAction(tournamentKey);
  const confirm = useConfirm();
  const [added, setAdded] = useState({ id: "", name: "", sport: "" });
  return <section aria-label={t("Nội dung và vận động viên")} className="space-y-3">
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    {(structure.data ?? []).map(category => <ContentCard key={category.id} category={category} pending={pending}
      onSave={(name, status, date, sort) => run(() => tournament.updateCategory(category.id, name, status, date || null, sort))}
      onRename={(from, to) => run(() => tournament.renameEntrant(category.id, from, to))}
      onDelete={async () => { if (await confirm({ title: t("Xóa nội dung {0}?", category.name), body: t("Mọi trận, kết quả và dự đoán của nội dung này sẽ mất; cược đang mở được hoàn xu."), action: t("Xóa") })) run(() => tournament.deleteCategory(category.id)); }} />)}
    <form className="grid gap-2 rounded-[var(--r-md)] border border-dashed border-[var(--border)] p-3 sm:grid-cols-4" onSubmit={event => { event.preventDefault(); run(() => tournament.addCategory(added.id.trim(), added.name, added.sport), () => setAdded({ id: "", name: "", sport: "" })); }}>
      <input aria-label={t("Mã nội dung")} className="field" placeholder={t("Mã, ví dụ: tt-mixed")} value={added.id} onChange={event => setAdded({ ...added, id: event.target.value.toLowerCase() })} />
      <input aria-label={t("Tên nội dung")} className="field" placeholder={t("Tên nội dung")} value={added.name} onChange={event => setAdded({ ...added, name: event.target.value })} />
      <input aria-label={t("Môn")} className="field" placeholder={t("Môn")} value={added.sport} onChange={event => setAdded({ ...added, sport: event.target.value })} />
      <Button type="submit" disabled={pending || !added.id || !added.name}>{t("Thêm nội dung")}</Button>
    </form>
  </section>;
}

function ContentCard({ category, pending, onSave, onRename, onDelete }: {
  category: TournamentCategory; pending: boolean; onSave(name: string, status: CategoryStatus, date: string, sort: number): void; onRename(from: string, to: string): void; onDelete(): void;
}) {
  const [name, setName] = useState(category.name);
  const [status, setStatus] = useState<CategoryStatus>(category.status ?? "coming_soon");
  const [date, setDate] = useState(category.playDate ?? "");
  const [sort, setSort] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const players = useMemo(() => [...new Set(category.matches.flatMap(match => [match.a, match.b]).flatMap(side => side.kind === "player" ? [side.name] : [])
    .concat((category.pools ?? []).flatMap(pool => pool.entrants)))].sort((a, b) => a.localeCompare(b, locale)), [category]);
  return <article aria-label={category.name} className="space-y-2 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
    <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_5rem_auto]">
      <input aria-label={t("Tên nội dung")} className="field" value={name} onChange={event => setName(event.target.value)} />
      <select aria-label={t("Trạng thái")} className="field" value={status} onChange={event => setStatus(event.target.value as CategoryStatus)}>
        {statuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
      <input aria-label={t("Ngày thi đấu")} type="date" className="field" value={date} onChange={event => setDate(event.target.value)} />
      <input aria-label={t("Thứ tự")} type="number" className="field" value={sort} onChange={event => setSort(Number(event.target.value) || 0)} />
      <Button disabled={pending} onClick={() => onSave(name, status, date, sort)}>{t("Lưu")}</Button>
    </div>
    <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={event => { event.preventDefault(); if (from && to.trim()) onRename(from, to.trim()); }}>
      <select aria-label={t("Vận động viên")} className="field" value={from} onChange={event => { setFrom(event.target.value); setTo(event.target.value); }}>
        <option value="">{t("Chọn VĐV/đội để đổi tên ({0})", players.length)}</option>
        {players.map(player => <option key={player} value={player}>{player}</option>)}
      </select>
      <input aria-label={t("Tên mới")} className="field" value={to} maxLength={60} onChange={event => setTo(event.target.value)} placeholder={t("Tên mới")} />
      <Button type="submit" variant="secondary" disabled={pending || !from || !to.trim()}>{t("Đổi tên")}</Button>
    </form>
    <div className="flex items-center justify-between text-xs text-[var(--muted)]">
      <span>{t("{0} trận", category.matches.length)} · {category.id}</span>
      <button type="button" className="inline-flex min-h-11 items-center gap-1 font-semibold text-[var(--danger)]" onClick={onDelete}><Trash2 size={14} />{t("Xóa nội dung")}</button>
    </div>
  </article>;
}

function Wallets() {
  const tournament = useModule(tournamentsModule);
  const wallets = useQuery({ queryKey: [...tournamentKey, "admin", "wallets"], queryFn: () => tournament.adminWallets(), staleTime: 15_000 });
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const shown = (wallets.data ?? []).filter(wallet => `${wallet.name} ${wallet.username ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section aria-label={t("Ví của thành viên")} className="space-y-2">
    <label className="relative block"><Search size={16} className="absolute left-3 top-3.5 text-[var(--muted)]" />
      <input aria-label={t("Tìm thành viên")} className="field w-full pl-9" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Tìm theo tên hoặc username")} /></label>
    {wallets.isPending && <div role="status" aria-label={t("Đang tải…")} className="skeleton h-40" />}
    {shown.map(wallet => <div key={wallet.userId} className="rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <button type="button" aria-expanded={open === wallet.userId} className="flex min-h-11 w-full items-center gap-3 text-left" onClick={() => setOpen(open === wallet.userId ? null : wallet.userId)}>
        <span className="min-w-0 flex-1"><b className="block truncate">{wallet.name}</b><small className="text-[var(--muted)]">{wallet.username ? `@${wallet.username}` : t("chưa có username")}{wallet.inPlay ? ` · ${t("{0} xu đang cược", formatCoins(wallet.inPlay))}` : ""}</small></span>
        <b className="tabular-nums">{wallet.hasWallet ? formatCoins(wallet.balance) : "—"}</b>
      </button>
      {open === wallet.userId && <WalletEditor userId={wallet.userId} />}
    </div>)}
  </section>;
}

function WalletEditor({ userId }: { userId: string }) {
  const tournament = useModule(tournamentsModule);
  const { run, pending, error } = useAction(tournamentKey);
  const ledger = useQuery({ queryKey: [...tournamentKey, "admin", "ledger", userId], queryFn: () => tournament.adminLedger(userId) });
  const [amount, setAmount] = useState(50);
  const [note, setNote] = useState("");
  const reasons: Record<string, string> = { starter: t("Xu khởi đầu"), wager: t("Đặt cược"), refund: t("Hoàn cược"), payout: t("Thắng cược"), topup: t("Admin duyệt nạp"), transfer_in: t("Nhận xu"), transfer_out: t("Gửi xu"), adjust: t("Admin điều chỉnh") };
  return <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
    <div className="flex flex-wrap gap-2">
      <input aria-label={t("Số xu")} type="number" min={1} className="field h-11 w-24 text-right tabular-nums" value={amount} onChange={event => setAmount(Math.max(1, Math.floor(Number(event.target.value) || 1)))} />
      <input aria-label={t("Lý do")} className="field min-w-0 flex-1" value={note} maxLength={80} onChange={event => setNote(event.target.value)} placeholder={t("Lý do (không bắt buộc)")} />
      <Button disabled={pending} onClick={() => run(() => tournament.adjustCoins(userId, amount, note))}>+{amount}</Button>
      <Button variant="ghost" disabled={pending} onClick={() => run(() => tournament.adjustCoins(userId, -amount, note))}>−{amount}</Button>
    </div>
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">{(ledger.data ?? []).map((line, index) => <li key={index} className="flex justify-between gap-2">
      <span className="truncate">{reasons[line.reason] ?? line.reason}{line.matchId ? ` · ${line.matchId}` : ""}{line.note ? ` · ${line.note}` : ""}</span>
      <span className={`tabular-nums font-semibold ${line.delta > 0 ? "text-[var(--ok)]" : "text-[var(--danger)]"}`}>{line.delta > 0 ? "+" : "−"}{formatCoins(Math.abs(line.delta))}</span>
    </li>)}</ul>
  </div>;
}

function Requests({ gameState }: { gameState: TournamentGameState }) {
  const tournament = useModule(tournamentsModule);
  const { run, pending, error } = useAction(tournamentKey);
  const requests = gameState.requests;
  return <section aria-label={t("Yêu cầu nạp xu")} className="space-y-2">
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    {requests.length === 0 && <p className="text-sm text-[var(--muted)]">{t("Chưa có yêu cầu nạp xu.")}</p>}
    {requests.map(request => <div key={request.id} className="flex flex-wrap items-center gap-2 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <span className="min-w-0 flex-1 text-sm"><b>{request.name}</b> {t("muốn nhận {0} xu", formatCoins(request.amount))}<small className="block text-[var(--muted)]">{new Date(request.createdAt).toLocaleString(locale)}</small></span>
      <Button disabled={pending} onClick={() => run(() => tournament.decideTopup(request.id, true))}>{t("Duyệt")}</Button>
      <Button variant="ghost" disabled={pending} onClick={() => run(() => tournament.decideTopup(request.id, false))}>{t("Từ chối")}</Button>
    </div>)}
  </section>;
}
