import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Megaphone, Plus, RefreshCw, Sparkles, Trophy, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useUserId } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useProfile } from "../../identity";
import { botNameForSeat, type CardGameKind, type CardGameSeat } from "../domain/CardGame";
import {
  applyUnoMove, canPlayUnoCard, chooseUnoBotMove, initUno, replayUno, unoCardLabel, unoColorLabel, unoColors,
  type UnoCard, type UnoColor, type UnoMove, type UnoOptions, type UnoState,
} from "../domain/Uno";
import { useCardGames } from "../repository";
import { playCardSound, readCardSoundPref, writeCardSoundPref } from "./cardAudio";
import { UnoCardSvg } from "./CardArt";
import { CardGameHubLobby, GameTopBar, OnlineRoomWaiting, RulesDialog, SeatPill, TurnBanner, type SeatStatusInfo } from "./CardTableUI";
import { UnoArtHero } from "./GameArtHero";
import { cardGamesKey, useCardGameList, useCardGameRoom } from "./useCardRoom";
import "./cards.css";
import "./werewolf.css";

function buildLocalSeats(meId: string, meName: string, meAvatar: string | null, total: number): CardGameSeat[] {
  return Array.from({ length: total }, (_, idx) => idx === 0
    ? { seat: 1, id: meId, userId: meId, name: meName || t("Bạn"), avatarUrl: meAvatar, isBot: false }
    : { seat: idx + 1, id: `bot:${idx + 1}`, userId: null, name: botNameForSeat(idx), avatarUrl: null, isBot: true });
}

const colorSwatch: Record<UnoColor, { bg: string; ink: string; glyph: string }> = {
  red: { bg: "#e11d48", ink: "#ffffff", glyph: "●" },
  yellow: { bg: "#eab308", ink: "#18181b", glyph: "▲" },
  green: { bg: "#15803d", ink: "#ffffff", glyph: "■" },
  blue: { bg: "#2563eb", ink: "#ffffff", glyph: "◆" },
};

function UnoRulesBody() {
  return (
    <>
      <p><b>{t("Cách đánh:")}</b> {t("Đánh lá cùng màu hoặc cùng số/ký hiệu với lá trên cùng, hoặc lá Đổi màu (Wild / +4). Nếu không có lá hợp lệ thì bốc 1 lá.")}</p>
      <p><b>{t("Lá đặc biệt:")}</b> {t("Cấm lượt (⊘) bỏ qua người kế tiếp; Đảo chiều (⇄) đổi hướng lượt (bàn 2 người được đánh tiếp); +2 và Đổi màu +4 có thể cộng dồn nếu bật luật cộng dồn.")}</p>
      <p><b>{t("Hô UNO!:")}</b> {t("Khi chuẩn bị đánh xuống còn 1 lá, hãy nhấn nút HÔ UNO! Nếu quên, đối thủ có thể bấm Bắt lỗi UNO khiến bạn bốc phạt 2 lá.")}</p>
    </>
  );
}

/** UNO: Lobby + Instant Bot Arena + Online Room synced via migration 0109. */
export function UnoPage() {
  const { gameId } = useParams();
  const me = useUserId();
  const profile = useProfile().data;
  const repo = useCardGames();
  const navigate = useNavigate();
  const queries = useQueryClient();

  const [botCount, setBotCount] = useState(4);
  const [options, setOptions] = useState<UnoOptions>({ stacking: true, unoPenalty: true });
  const [localGame, setLocalGame] = useState<UnoState | null>(null);
  const [creating, setCreating] = useState(false);
  const [roomError, setRoomError] = useState("");

  const list = useCardGameList("uno");

  function startLocalBots() {
    const seats = buildLocalSeats(me, profile?.displayName ?? t("Bạn"), profile?.avatarUrl ?? null, botCount);
    const seed = Math.floor(Math.random() * 2_000_000_000) + 1;
    setLocalGame(initUno(seed, seats, options));
  }

  async function createOnline(title: string) {
    setCreating(true);
    try {
      const id = await repo.create("uno", title || null, { ...options });
      void queries.invalidateQueries({ queryKey: [...cardGamesKey, "list", "uno"] });
      navigate(`/games/uno/${id}`);
    } catch (cause) {
      setRoomError(errorMessage(cause, t("Chưa tạo được phòng online.")));
    } finally {
      setCreating(false);
    }
  }

  if (gameId) {
    return <OnlineUnoRoom gameId={gameId} me={me} />;
  }

  if (localGame) {
    return <UnoArena
      title={t("UNO · Đấu Bot")}
      backTo="/games/uno"
      state={localGame}
      me={me}
      canDriveBots
      onCommitMove={async (actorId, move) => {
        setLocalGame(prev => prev ? applyUnoMove(prev, actorId, move, prev.log.length + 1) : prev);
      }}
      onRematch={startLocalBots}
      onExitLocal={() => setLocalGame(null)}
    />;
  }

  return (
    <CardGameHubLobby
      kind="uno"
      theme="uno"
      name={t("UNO")}
      subtitle={t("2–10 người · Bộ 108 lá chuẩn, hiệu ứng đổi chiều/đổi màu trực quan, cộng dồn +2/+4 và hô UNO!")}
      heroArt={<UnoArtHero />}
      badges={
        <>
          <span className="inline-flex items-center gap-1 rounded-full border-2 border-blue-700/40 bg-blue-500/15 px-2.5 py-0.5 text-xs font-black text-blue-700 dark:text-blue-300">
            <Zap size={12} aria-hidden /> {t("Bộ 108 lá chuẩn")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--soft)] px-2.5 py-0.5 text-xs font-black">
            {t("Cộng dồn +2 / +4")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--soft)] px-2.5 py-0.5 text-xs font-black">
            {t("Hô UNO & Bắt lỗi")}
          </span>
        </>
      }
      rulesOverview={
        <div className="space-y-4 text-sm leading-6">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <b className="text-base text-[var(--ink)]">{t("Luật đánh cơ bản")}</b>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {t("Đánh lá bài cùng màu hoặc cùng số / ký hiệu với lá đang mở trên bàn. Lá Đổi màu (Wild) có thể đánh bất kỳ lúc nào.")}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <b className="block text-sm text-[var(--brand)]">{t("Các lá bài hành động")}</b>
              <ul className="mt-1 list-disc pl-4 text-xs text-[var(--muted)] space-y-0.5">
                <li>{t("Skip (⊘): Người tiếp theo bị mất lượt.")}</li>
                <li>{t("Reverse (⇄): Đổi chiều đánh (với 2 người: hoạt động như Skip).")}</li>
                <li>{t("Draw Two (+2): Người kế tiếp bốc 2 lá và mất lượt (có thể cộng dồn).")}</li>
                <li>{t("Wild (★): Đổi sang 1 trong 4 màu tùy chọn.")}</li>
                <li>{t("Wild Draw Four (+4): Đổi màu + người tiếp theo bốc 4 lá.")}</li>
              </ul>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <b className="block text-sm text-[var(--danger)]">{t("Luật Hô UNO! & Bắt lỗi")}</b>
              <ul className="mt-1 list-disc pl-4 text-xs text-[var(--muted)] space-y-0.5">
                <li>{t("Khi còn 2 lá chuẩn bị đánh xuống lá thứ hai, hãy bấm nút HÔ UNO!")}</li>
                <li>{t("Nếu bạn quên hô trước khi người sau đánh, đối thủ có thể bấm Bắt lỗi UNO phạt bạn bốc 2 lá!")}</li>
                <li>{t("Người đầu tiên đánh hết bài trên tay sẽ giành chiến thắng.")}</li>
              </ul>
            </div>
          </div>
        </div>
      }
      minPlayers={2}
      maxPlayers={10}
      botCount={botCount}
      onBotCountChange={setBotCount}
      optionsPanel={
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={!!options.stacking} onClick={() => setOptions(o => ({ ...o, stacking: !o.stacking }))} className="werewolf-chip-btn">
            {t("Cộng dồn +2 / +4")}
          </button>
          <button type="button" aria-pressed={!!options.unoPenalty} onClick={() => setOptions(o => ({ ...o, unoPenalty: !o.unoPenalty }))} className="werewolf-chip-btn">
            {t("Bắt lỗi quên hô UNO! (+2)")}
          </button>
        </div>
      }
      onStartLocalBots={startLocalBots}
      rooms={list.data ?? []}
      roomsLoading={list.isPending}
      roomsError={list.isError ? "unavailable" : roomError}
      onCreateOnline={title => void createOnline(title)}
      creatingOnline={creating}
      openRoomBasePath="/games/uno"
    />
  );
}

function OnlineUnoRoom({ gameId, me }: { gameId: string; me: string }) {
  const repo = useCardGames();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const onlineRoom = useCardGameRoom<UnoOptions, UnoMove>(gameId);
  const [busy, setBusy] = useState(false);
  const [roomError, setRoomError] = useState("");
  const [soundOn, setSoundOn] = useState(readCardSoundPref);
  const [rulesOpen, setRulesOpen] = useState(false);

  const room = onlineRoom.data;
  const derived = useMemo(
    () => (room && room.status !== "lobby" ? replayUno(room.seed, room.players, room.options, room.moves) : null),
    [room],
  );

  if (onlineRoom.isPending) return <div role="status" aria-label={t("Đang tải…")} className="space-y-3"><div className="skeleton h-16" /><div className="skeleton h-64" /></div>;
  if (!room) {
    return <div className="werewolf-panel text-center space-y-3">
      <p role="alert" className="font-bold text-[var(--danger)]">{errorMessage(onlineRoom.error, t("Không tìm thấy phòng UNO này."))}</p>
      <Button variant="secondary" onClick={() => navigate("/games/uno")}>{t("Về sảnh UNO")}</Button>
    </div>;
  }

  if (room.status === "lobby" || !derived) {
    const runRoom = async (fn: () => Promise<unknown>) => {
      setBusy(true); setRoomError("");
      try { await fn(); await queries.invalidateQueries({ queryKey: [...cardGamesKey, "room", gameId] }); }
      catch (cause) { setRoomError(errorMessage(cause, t("Thao tác chưa thành công."))); }
      finally { setBusy(false); }
    };
    return <div className="space-y-4">
      <GameTopBar backTo="/games/uno" title={room.title} code={room.code} soundOn={soundOn}
        onToggleSound={() => { const next = !soundOn; setSoundOn(next); writeCardSoundPref(next); }}
        onOpenRules={() => setRulesOpen(true)} share={room} />
      <OnlineRoomWaiting
        room={room}
        me={me}
        minPlayers={2}
        maxPlayers={10}
        pending={busy}
        error={roomError}
        onJoin={() => void runRoom(() => repo.join(room.id))}
        onLeave={() => void runRoom(async () => { await repo.leave(room.id); navigate("/games/uno"); })}
        onCancel={() => void runRoom(async () => { await repo.cancel(room.id); await queries.invalidateQueries({ queryKey: [...cardGamesKey, "list"] }); navigate("/games/uno"); })}
        onAddBot={() => void runRoom(() => repo.addBot(room.id, botNameForSeat(room.players.length)))}
        onRemoveSeat={seat => void runRoom(() => repo.removeSeat(room.id, seat))}
        onStart={() => void runRoom(() => repo.start(room.id))}
      />
      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} title={t("Luật chơi UNO")}>
        <UnoRulesBody />
      </RulesDialog>
    </div>;
  }

  const isHost = room.hostId === me;

  return <UnoArena
    title={room.title}
    code={room.code}
    backTo="/games/uno"
    state={derived}
    me={me}
    canDriveBots={isHost}
    onCommitMove={async (actorId, move) => {
      const next = applyUnoMove(derived, actorId, move, room.version + 1);
      await repo.move(room.id, room.version, actorId, move as unknown as Record<string, unknown>, next.finished, next.winnerName);
      await queries.invalidateQueries({ queryKey: [...cardGamesKey, "room", gameId] });
    }}
    onRematch={isHost ? async () => {
      await repo.start(room.id);
      await queries.invalidateQueries({ queryKey: [...cardGamesKey, "room", gameId] });
    } : undefined}
    share={room}
  />;
}

function UnoArena({
  title,
  code,
  backTo,
  state,
  me,
  canDriveBots,
  onCommitMove,
  onRematch,
  onExitLocal,
  share,
}: {
  title: string;
  code?: string | null;
  backTo: string;
  state: UnoState;
  me: string;
  canDriveBots: boolean;
  onCommitMove(actorId: string, move: UnoMove): Promise<void>;
  onRematch?: () => void;
  onExitLocal?: () => void;
  share?: { kind: CardGameKind; id: string; title: string; code: string };
}) {
  const [wildCard, setWildCard] = useState<UnoCard | null>(null);
  const [armedUno, setArmedUno] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(readCardSoundPref);
  const [submitting, setSubmitting] = useState(false);
  const lastBannerId = useRef<number>(0);

  const myPlayer = state.players.find(p => p.id === me);
  const activePlayer = state.players[state.turnIndex];
  const isMyTurn = !state.finished && activePlayer?.id === me;
  const opponents = state.players.filter(p => p.id !== me);
  const topDiscard = state.discardPile[state.discardPile.length - 1];
  const catchable = state.players.find(p => p.id !== me && p.unoVulnerable);

  useEffect(() => {
    const b = state.lastBanner;
    if (!b || b.id === lastBannerId.current) return;
    lastBannerId.current = b.id;
    if (b.tone === "win") playCardSound("win", soundOn);
    else if (b.tone === "reverse") playCardSound("reverse", soundOn);
    else if (b.tone === "uno") playCardSound("uno", soundOn);
    else if (b.tone === "draw") playCardSound("chop", soundOn);
    else if (isMyTurn) playCardSound("turn", soundOn);
    else playCardSound("play", soundOn);
  }, [state.lastBanner?.id, isMyTurn, soundOn]);

  useEffect(() => {
    if (!myPlayer || myPlayer.hand.length > 2) setArmedUno(false);
  }, [myPlayer?.hand.length]);

  // Bot turn runner
  useEffect(() => {
    if (!canDriveBots || state.finished || !activePlayer?.isBot) return;
    const timer = window.setTimeout(() => {
      const move = chooseUnoBotMove(state, activePlayer.id);
      void onCommitMove(activePlayer.id, move).catch(() => undefined);
    }, 820);
    return () => window.clearTimeout(timer);
  }, [canDriveBots, state, activePlayer?.id, activePlayer?.isBot]);

  async function commit(move: UnoMove) {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCommitMove(me, move);
      setWildCard(null);
      setArmedUno(false);
    } finally {
      setSubmitting(false);
    }
  }

  function clickCard(card: UnoCard) {
    if (!isMyTurn || submitting || !canPlayUnoCard(state, card)) return;
    if (card.color === "wild") {
      setWildCard(card);
      return;
    }
    void commit({ type: "play", cardId: card.id, callUno: armedUno });
  }

  const sortedHand = useMemo(() => {
    if (!myPlayer) return [];
    const order = { red: 0, yellow: 1, green: 2, blue: 3, wild: 4 };
    return [...myPlayer.hand].sort((a, b) => order[a.color] - order[b.color] || a.value.localeCompare(b.value));
  }, [myPlayer]);

  const opponentInfos: SeatStatusInfo[] = opponents.map(p => ({
    seat: p.seat,
    id: p.id,
    name: p.name,
    avatarUrl: p.avatarUrl,
    isBot: p.isBot,
    cardCount: p.hand.length,
    active: !state.finished && activePlayer?.id === p.id,
    finished: state.winnerId === p.id,
    roleBadge: p.unoVulnerable
      ? { text: t("Quên UNO!"), tone: "danger" }
      : p.hand.length === 1 && p.calledUno
        ? { text: t("UNO!"), tone: "warn" }
        : activePlayer?.id === p.id
          ? { text: t("Đang đánh"), tone: "turn" }
          : undefined,
  }));

  const canShoutUno = !!myPlayer && !state.finished && (myPlayer.hand.length === 2 || (myPlayer.hand.length === 1 && myPlayer.unoVulnerable));

  return (
    <div className="cg-arena">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex-1 min-w-0">
          <GameTopBar
            backTo={backTo}
            title={title}
            code={code}
            soundOn={soundOn}
            onToggleSound={() => { const next = !soundOn; setSoundOn(next); writeCardSoundPref(next); }}
            onOpenRules={() => setRulesOpen(true)}
            onRematch={onRematch}
            share={share}
          />
        </div>
        {onExitLocal && <Button variant="ghost" onClick={onExitLocal}>{t("Đổi cấu hình")}</Button>}
      </div>

      <section className="cg-table" data-uno-color={state.activeColor} aria-label={t("Bàn chơi UNO")}>
        <div className="cg-seats">
          {opponentInfos.map(info => <SeatPill key={info.id} info={info} />)}
        </div>

        {state.lastBanner && (
          <TurnBanner
            bannerKey={state.lastBanner.id}
            tone={state.lastBanner.tone}
            title={state.lastBanner.title}
            detail={state.lastBanner.detail}
            direction={state.direction}
          />
        )}

        <div className="cg-center">
          {state.finished ? (
            <div className="w-full max-w-md space-y-3 text-center">
              <div className="inline-grid size-14 place-items-center rounded-2xl border border-[color-mix(in_srgb,var(--ok)_30%,transparent)] bg-[var(--ok-bg)] text-[var(--ok)] shadow-[var(--e1)]">
                <Trophy size={28} />
              </div>
              <h2 className="text-2xl font-black">{t("{0} thắng UNO!", state.winnerName ?? "")}</h2>
              <p className="text-sm text-[var(--muted)]">{t("Đã xả hết bài đầu tiên!")}</p>
              {onRematch && <Button className="w-full" onClick={onRematch}><RefreshCw size={17} /> {t("Chơi ván mới")}</Button>}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-0.5 text-xs font-bold shadow-[var(--e1)]"
                  style={{ background: colorSwatch[state.activeColor].bg, color: colorSwatch[state.activeColor].ink }}
                >
                  <span>{colorSwatch[state.activeColor].glyph}</span>
                  <span>{t("Màu bàn: {0}", unoColorLabel(state.activeColor))}</span>
                </span>
                {state.pendingDraw > 0 && (
                  <span className="cg-role-tag" data-tone="danger">
                    <AlertTriangle size={12} /> {t("Cộng dồn +{0} lá!", state.pendingDraw)}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-center gap-5">
                {/* Draw Pile */}
                <button
                  type="button"
                  disabled={!isMyTurn || submitting}
                  onClick={() => void commit({ type: "draw" })}
                  className="pressable relative flex flex-col items-center gap-1 disabled:opacity-60"
                  aria-label={state.pendingDraw > 0 ? t("Bốc {0} lá phạt", state.pendingDraw) : t("Bốc 1 lá bài")}
                >
                  <UnoCardSvg faceDown size="md" />
                  <span className="cg-role-tag" data-tone={isMyTurn && state.pendingDraw > 0 ? "danger" : undefined}>
                    {state.pendingDraw > 0 ? t("Bốc +{0}", state.pendingDraw) : t("Xấp bài ({0})", state.drawPile.length)}
                  </span>
                </button>

                {/* Discard Pile */}
                <div key={topDiscard?.id} className="cg-played-row flex-col gap-1">
                  {topDiscard && <UnoCardSvg card={topDiscard} size="md" />}
                  <span className="text-xs font-bold text-[var(--muted)]">{topDiscard ? unoCardLabel(topDiscard) : ""}</span>
                </div>
              </div>

              {/* Catch opponent who forgot to shout UNO! */}
              {catchable && (
                <button
                  type="button"
                  onClick={() => void commit({ type: "catch_uno", targetId: catchable.id })}
                  className="cg-uno-shout"
                >
                  <AlertTriangle size={16} /> {t("Bắt lỗi UNO! ({0} +2 lá)", catchable.name)}
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {/* Player Hand & UNO Shout Bar */}
      {myPlayer && !state.finished && (
        <section className="cg-hand-dock" data-my-turn={isMyTurn} aria-label={t("Bài UNO trên tay bạn")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="cg-role-tag" data-tone={isMyTurn ? "turn" : undefined}>
                {isMyTurn ? t("Tới lượt bạn!") : t("Chờ {0}…", activePlayer?.name ?? "")}
              </span>
              <span className="text-xs font-bold text-[var(--muted)]">{t("Còn {0} lá", myPlayer.hand.length)}</span>
            </div>

            <div className="flex items-center gap-2">
              {canShoutUno && (
                <button
                  type="button"
                  onClick={() => {
                    if (myPlayer.hand.length === 1 && myPlayer.unoVulnerable) void commit({ type: "call_uno" });
                    else { setArmedUno(v => !v); playCardSound("uno", soundOn); }
                  }}
                  aria-pressed={armedUno}
                  className="cg-uno-shout"
                >
                  <Megaphone size={16} /> {armedUno ? t("ĐÃ BẬT UNO!") : t("HÔ UNO!")}
                </button>
              )}
              <Button variant="secondary" disabled={!isMyTurn || submitting} onClick={() => void commit({ type: "draw" })}>
                <Plus size={16} /> {state.pendingDraw > 0 ? t("Nhận +{0} lá", state.pendingDraw) : t("Bốc 1 lá")}
              </Button>
            </div>
          </div>

          <div className="cg-hand-scroll" style={{ ["--overlap" as string]: sortedHand.length > 8 ? "-1.95rem" : "-1.35rem" }}>
            {sortedHand.map(card => {
              const playable = isMyTurn && canPlayUnoCard(state, card);
              return (
                <button
                  key={card.id}
                  type="button"
                  disabled={!playable || submitting}
                  onClick={() => clickCard(card)}
                  data-playable={isMyTurn ? playable : undefined}
                  aria-label={unoCardLabel(card)}
                  className="cg-card-btn"
                >
                  <UnoCardSvg card={card} size="md" />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Wild Color Picker */}
      {wildCard && (
        <DialogPanel open onOpenChange={open => { if (!open) setWildCard(null); }} size="sm" title={t("Chọn màu tiếp theo")} description={t("Chạm một trong 4 màu để đổi chiều màu bàn.")}>
          <div className="grid grid-cols-2 gap-3">
            {unoColors.map(color => (
              <button
                key={color}
                type="button"
                onClick={() => void commit({ type: "play", cardId: wildCard.id, chosenColor: color, callUno: armedUno })}
                className="pressable flex min-h-20 flex-col items-center justify-center gap-1 rounded-2xl border border-[var(--border)] shadow-[var(--e1)]"
                style={{ background: colorSwatch[color].bg, color: colorSwatch[color].ink }}
              >
                <span className="text-2xl leading-none" aria-hidden>{colorSwatch[color].glyph}</span>
                <b className="text-base">{unoColorLabel(color)}</b>
              </button>
            ))}
          </div>
        </DialogPanel>
      )}

      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} title={t("Luật chơi UNO")}>
        <UnoRulesBody />
      </RulesDialog>
    </div>
  );
}
