import { CalendarClock, Hourglass } from "lucide-react";
import { useMemo, useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { Chip } from "../../../kernel/ui/Chip";
import { Segmented } from "../../../kernel/ui/Segmented";
import { matchId, poolStandings, resolveEntrant, type TournamentCategory, type TournamentMatch } from "../domain/Tournament";
import { Bracket } from "./Bracket";
import { MatchSheet } from "./MatchSheet";
import { matchPhase, PhaseBadge, RoleSwitch, TournamentHero, type MatchPhase } from "./parts";
import { emptyGame, useGame, useResults, useStructure, useTournamentLive } from "./useTournament";

const dayLabel = (day: string) => new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "numeric" }).format(new Date(`${day}T12:00:00`));

/** Hội thao: what is happening now, then a chip per content; inside one, its bracket or its schedule, and a sheet per match. */
export function TournamentPage() {
  useTournamentLive();
  const structure = useStructure();
  const results = useResults();
  const game = useGame();
  // The admin sees hidden contents only on the desk: here everyone sees the same Hội thao.
  const categories = useMemo(() => (structure.data ?? []).filter(category => category.status !== "hidden"), [structure.data]);
  const playable = useMemo(() => categories.filter(category => category.status !== "coming_soon"), [categories]);
  const [chosen, setChosen] = useState<string | null>(null);
  const category = useMemo(() => categories.find(item => item.id === chosen) ?? playable[0] ?? categories[0], [categories, playable, chosen]);
  const [view, setView] = useState<"bracket" | "schedule">("bracket");
  const [open, setOpen] = useState<number | null>(null);
  const openMatch = category?.matches.find(match => match.number === open) ?? null;
  const gameState = game.data ?? emptyGame;
  const now = useMemo(() => playable.flatMap(item => item.matches.flatMap(match => {
    const id = matchId(item.id, match.number);
    const phase = matchPhase(match.state, gameState.markets[id], !!results.map.get(id)?.winner);
    return phase === "live" || phase === "betting" ? [{ category: item, match, phase, mine: !!gameState.markets[id]?.myStake }] : [];
  })).sort((a, b) => (a.phase === "live" ? 0 : 1) - (b.phase === "live" ? 0 : 1)), [playable, gameState.markets, results.map]);

  return <div className="space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Hội thao KTX Cỏ May 2026")}</p>
        <h1 className="mt-1 text-3xl font-black tracking-[-.04em]">{t("Hội thao")}</h1>
      </div>
      <RoleSwitch role="player" />
    </header>
    <TournamentHero />

    {now.length > 0 && <section aria-label={t("Ngay lúc này")}>
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Ngay lúc này")}</h2>
      <ul className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {now.map(({ category: item, match, phase, mine }) => <li key={`${item.id}-${match.number}`} className="w-60 shrink-0 snap-start">
          <NowCard category={item} match={match} phase={phase} mine={mine} results={results.map} onOpen={() => { setChosen(item.id); setOpen(match.number); }} />
        </li>)}
      </ul>
    </section>}

    {structure.isError && <p role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{errorMessage(structure.error, t("Không tải được lịch thi đấu."))}</p>}
    {structure.isPending && <div role="status" aria-label={t("Đang tải lịch thi đấu")} className="space-y-2"><div className="skeleton h-11" /><div className="skeleton h-64" /></div>}

    <div role="group" aria-label={t("Nội dung")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      {categories.map(item => <Chip key={item.id} pressed={item.id === category?.id} onClick={() => { setChosen(item.id); setOpen(null); }}
        className={item.status === "coming_soon" ? "border-dashed" : ""}>
        {item.name}{item.sport ? <span className="text-xs font-medium text-[var(--muted)]"> · {item.sport}</span> : null}
        {item.status === "coming_soon" && <span className="rounded-full bg-[var(--surface)] px-1.5 text-xs text-[var(--muted)]">{t("Sắp diễn ra")}</span>}
        {item.status !== "coming_soon" && item.playDate && <span className="text-xs text-[var(--muted)]">{dayLabel(item.playDate)}</span>}
      </Chip>)}
    </div>

    {category && (category.status === "coming_soon"
      ? <section aria-label={category.name} className="grid place-items-center gap-2 rounded-[var(--r-lg)] border border-dashed border-[var(--border)] p-8 text-center">
        <Hourglass size={28} aria-hidden className="text-[var(--muted)]" />
        <h2 className="font-bold">{t("{0} · Sắp diễn ra", category.name)}</h2>
        <p className="max-w-sm text-sm text-[var(--muted)]">{t("Lịch đấu và cược sẽ mở khi ban tổ chức chốt ngày thi đấu.")}</p>
      </section>
      : <section aria-label={category.name} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-[var(--muted)]">{[category.sport, category.format, category.playDate ? t("Thi đấu {0}", dayLabel(category.playDate)) : null].filter(Boolean).join(" · ")}</p>
          <Segmented label={t("Cách xem")} value={view} onChange={setView} className="w-full sm:w-72"
            options={[{ value: "bracket", label: t("Sơ đồ nhánh") }, { value: "schedule", label: t("Lịch đấu") }]} />
        </div>
        {category.pools?.length ? <div className="grid gap-2 sm:grid-cols-2">{category.pools.map(pool => <Pool key={pool.id} category={category} poolId={pool.id} results={results.map} />)}</div> : null}
        {view === "bracket"
          ? <Bracket category={category} results={results.map} markets={gameState.markets} onOpen={match => setOpen(match.number)} />
          : <Schedule category={category} results={results.map} game={gameState} onOpen={match => setOpen(match.number)} />}
        <p className="text-xs text-[var(--muted)]">{t("Chạm vào một trận để dự đoán, hoặc đặt cược khi admin mở cược.")}</p>
      </section>)}

    {category && openMatch && <MatchSheet category={category} match={openMatch} results={results.map} game={gameState} onClose={() => setOpen(null)} />}
  </div>;
}

/** A match being played or open for betting, from any content: one tap to its sheet. */
function NowCard({ category, match, phase, mine, results, onOpen }: {
  category: TournamentCategory; match: TournamentMatch; phase: MatchPhase; mine: boolean; results: ReturnType<typeof useResults>["map"]; onOpen(): void;
}) {
  return <button type="button" onClick={onOpen}
    className={`pressable grid w-full gap-1 rounded-[var(--r-md)] border-2 bg-[var(--surface)] p-3 text-left ${phase === "live" ? "border-[var(--danger)]" : "border-[var(--ok)]"}`}>
    <span className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--muted)]">
      <span className="truncate">{category.name} · {t("Trận {0}", match.number)}</span><PhaseBadge phase={phase} />
    </span>
    <b className="truncate text-sm">{resolveEntrant(match.a, category, results)}</b>
    <b className="truncate text-sm">{resolveEntrant(match.b, category, results)}</b>
    {phase === "betting" && <span className="text-xs font-bold text-[var(--ok)]">{mine ? t("Bạn đã cược") : t("Chạm để cược")}</span>}
  </button>;
}

/** The matches by round, those being played first, with their time and court once set. */
function Schedule({ category, results, game, onOpen }: {
  category: TournamentCategory; results: ReturnType<typeof useResults>["map"]; game: typeof emptyGame; onOpen(match: TournamentMatch): void;
}) {
  const live = useMemo(() => category.matches.filter(match => match.state === "live"), [category.matches]);
  const rounds = useMemo(() => [...new Map(category.matches.map(match => [match.roundOrder, match.round])).entries()].sort((a, b) => a[0] - b[0]), [category.matches]);
  const row = (match: TournamentMatch) => {
    const id = matchId(category.id, match.number);
    const result = results.get(id);
    const phase = matchPhase(match.state, game.markets[id], !!result?.winner);
    const when = match.scheduledAt ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(match.scheduledAt)) : null;
    return <li key={match.number}>
      <button type="button" onClick={() => onOpen(match)} className="pressable grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3 text-left">
        <span className="min-w-10 text-center text-xs font-bold text-[var(--muted)]">{when ?? `#${match.number}`}{match.court ? <span className="block text-xs">{match.court}</span> : null}</span>
        <span className="min-w-0">
          <b className={`block truncate text-sm ${result?.winner === "a" ? "text-[var(--accent)]" : ""}`}>{resolveEntrant(match.a, category, results)}</b>
          <b className={`block truncate text-sm ${result?.winner === "b" ? "text-[var(--accent)]" : ""}`}>{resolveEntrant(match.b, category, results)}</b>
        </span>
        <span className="grid justify-items-end gap-1"><PhaseBadge phase={phase} /><span className="text-sm font-black tabular-nums">{result?.winner ? result.score : match.liveScore}</span></span>
      </button>
    </li>;
  };
  return <div className="space-y-4">
    {live.length > 0 && <section aria-label={t("Đang đấu")}><h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--danger)]"><span className="live-dot" aria-hidden />{t("Đang đấu")}</h3><ul className="space-y-2">{live.map(row)}</ul></section>}
    {rounds.map(([order, name]) => <section key={order} aria-label={name}>
      <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]"><CalendarClock size={14} aria-hidden />{name}</h3>
      <ul className="space-y-2">{category.matches.filter(match => match.roundOrder === order).map(row)}</ul>
    </section>)}
  </div>;
}

function Pool({ category, poolId, results }: { category: TournamentCategory; poolId: string; results: ReturnType<typeof useResults>["map"] }) {
  const standings = useMemo(() => poolStandings(category, poolId, results), [category, poolId, results]);
  return <section aria-label={t("Bảng {0}", poolId)} className="rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
    <h3 className="mb-2 text-sm font-bold">{t("Bảng {0}", poolId)}</h3>
    <ol className="space-y-1 text-sm">{standings.map((row, index) => <li key={row.name} className="flex justify-between gap-2">
      <span className="truncate"><span className="mr-2 font-bold text-[var(--muted)]">{index + 1}</span>{row.name}</span>
      <span className="tabular-nums text-[var(--muted)]">{t("{0} thắng · {1} trận", row.wins, row.played)}</span>
    </li>)}</ol>
  </section>;
}
