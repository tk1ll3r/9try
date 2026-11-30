import { useQueryClient } from "@tanstack/react-query";
import { Bomb, Eye, Flame, Hand, RefreshCw, Scissors, ShieldAlert, Skull, Sparkles, Trophy, X } from "lucide-react";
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
  applyMeoNoMove, bombRiskPercent, catKinds, chooseMeoNoBotMove, initMeoNo, isCatCard,
  meoNoCardMeta, replayMeoNo, validateMeoNoMove,
  type MeoNoCardKind, type MeoNoMove, type MeoNoOptions, type MeoNoState,
} from "../domain/MeoNo";
import { useCardGames } from "../repository";
import { playCardSound, readCardSoundPref, writeCardSoundPref } from "./cardAudio";
import { MeoNoCardSvg } from "./CardArt";
import { CardGameHubLobby, GameTopBar, OnlineRoomWaiting, RulesDialog, SeatPill, TurnBanner, type SeatStatusInfo } from "./CardTableUI";
import { CardStackIcon, MeoNoArtHero } from "./GameArtHero";
import { cardGamesKey, useCardGameList, useCardGameRoom } from "./useCardRoom";
import "./cards.css";
import "./werewolf.css";

function buildLocalSeats(meId: string, meName: string, meAvatar: string | null, total: number): CardGameSeat[] {
  return Array.from({ length: total }, (_, idx) => idx === 0
    ? { seat: 1, id: meId, userId: meId, name: meName || t("Bạn"), avatarUrl: meAvatar, isBot: false }
    : { seat: idx + 1, id: `bot:${idx + 1}`, userId: null, name: botNameForSeat(idx), avatarUrl: null, isBot: true });
}

const demandableKinds: readonly MeoNoCardKind[] = [
  "defuse", "attack", "skip", "see_future", "shuffle", "favor", "nope", ...catKinds,
];

function MeoNoRulesBody() {
  return (
    <>
      <p><b>{t("Mục tiêu:")}</b> {t("Đừng bốc trúng Mèo Nổ! Người sống sót cuối cùng giành chiến thắng.")}</p>
      <p><b>{t("Trong lượt:")}</b> {t("Bạn có thể đánh bao nhiêu lá hành động/combo tùy thích, sau đó bấm Bốc 1 lá để kết thúc lượt (trừ khi dùng Bỏ Lượt hoặc Tấn Công).")}</p>
      <p><b>{t("Gỡ Bom (Defuse):")}</b> {t("Bốc trúng Mèo Nổ sẽ tự dùng 1 Gỡ Bom và cho bạn bí mật giấu Mèo Nổ lại vào bất kỳ vị trí nào trong xấp bài.")}</p>
      <p><b>{t("Phản đòn NOPE!:")}</b> {t("Có thể tung bất cứ lúc nào trong cửa sổ 4 giây để chặn hành động vừa đánh (kể cả chồng Nope để phản ngược thành Yup!).")}</p>
      <p><b>{t("Combo Mèo:")}</b> {t("2 lá Mèo giống nhau cướp 1 lá ngẫu nhiên; 3 lá Mèo giống nhau gọi chính xác tên lá để cướp.")}</p>
    </>
  );
}

/** Mèo Nổ (Exploding Kittens): Lobby + Instant Bot Arena + Online Room synced via migration 0109. */
export function MeoNoPage() {
  const { gameId } = useParams();
  const me = useUserId();
  const profile = useProfile().data;
  const repo = useCardGames();
  const navigate = useNavigate();
  const queries = useQueryClient();

  const [botCount, setBotCount] = useState(4);
  const [options, setOptions] = useState<MeoNoOptions>({ enableNope: true });
  const [localGame, setLocalGame] = useState<MeoNoState | null>(null);
  const [creating, setCreating] = useState(false);
  const [roomError, setRoomError] = useState("");

  const list = useCardGameList("meo_no");

  function startLocalBots() {
    const seats = buildLocalSeats(me, profile?.displayName ?? t("Bạn"), profile?.avatarUrl ?? null, botCount);
    const seed = Math.floor(Math.random() * 2_000_000_000) + 1;
    setLocalGame(initMeoNo(seed, seats, options));
  }

  async function createOnline(title: string) {
    setCreating(true);
    try {
      const id = await repo.create("meo_no", title || null, { ...options });
      void queries.invalidateQueries({ queryKey: [...cardGamesKey, "list", "meo_no"] });
      navigate(`/games/meo-no/${id}`);
    } catch (cause) {
      setRoomError(errorMessage(cause, t("Chưa tạo được phòng online.")));
    } finally {
      setCreating(false);
    }
  }

  if (gameId) {
    return <OnlineMeoNoRoom gameId={gameId} me={me} />;
  }

  if (localGame) {
    return <MeoNoArena
      title={t("Mèo Nổ · Đấu Bot")}
      backTo="/games/meo-no"
      state={localGame}
      me={me}
      canDriveBots
      onCommitMove={async (actorId, move) => {
        setLocalGame(prev => prev ? applyMeoNoMove(prev, actorId, move, prev.log.length + 1) : prev);
      }}
      onRematch={startLocalBots}
      onExitLocal={() => setLocalGame(null)}
    />;
  }

  return (
    <CardGameHubLobby
      kind="meo_no"
      theme="meono"
      name={t("Mèo Nổ")}
      subtitle={t("2–5 người · Cò quay Nga phiên bản Mèo! Gỡ Bom, Xem Tương Lai, Tấn Công x2, Combo 2–3 Mèo và phản đòn NOPE! trong 4 giây.")}
      heroArt={<MeoNoArtHero />}
      badges={
        <>
          <span className="inline-flex items-center gap-1 rounded-full border-2 border-orange-700/40 bg-orange-500/15 px-2.5 py-0.5 text-xs font-black text-orange-800 dark:text-orange-300">
            <Flame size={12} aria-hidden /> {t("Roulette Bom")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--soft)] px-2.5 py-0.5 text-xs font-black">
            {t("Gỡ Bom & Cửa sổ NOPE 4s")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--soft)] px-2.5 py-0.5 text-xs font-black">
            {t("Combo 2–3 Mèo")}
          </span>
        </>
      }
      rulesOverview={
        <div className="space-y-4 text-sm leading-6">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <b className="text-base text-[var(--ink)]">{t("Mục tiêu sống sót")}</b>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {t("Xấp bài chứa các lá Mèo Nổ nguy hiểm! Bốc trúng Mèo Nổ mà không có lá Gỡ Bom (Defuse) sẽ bị loại ngay. Người sống sót duy nhất cuối cùng sẽ chiến thắng.")}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <b className="block text-sm text-[var(--danger)]">{t("Các lá bài sinh tồn")}</b>
              <ul className="mt-1 list-disc pl-4 text-xs text-[var(--muted)] space-y-0.5">
                <li>{t("Gỡ Bom (Defuse): Cứu bạn khi bốc trúng bom & giấu lại bom bí mật.")}</li>
                <li>{t("Tấn Công (x2): Kết thúc lượt không cần bốc + ép người sau đi 2 lượt.")}</li>
                <li>{t("Bỏ Lượt: Kết thúc 1 lượt an toàn không cần bốc bài.")}</li>
                <li>{t("Xem Tương Lai: Nhìn lén 3 lá bài trên cùng xấp rút.")}</li>
                <li>{t("Xào Bài: Đảo tung vị trí các lá bài trong xấp.")}</li>
              </ul>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <b className="block text-sm text-[var(--brand)]">{t("Phản đòn & Cướp bài")}</b>
              <ul className="mt-1 list-disc pl-4 text-xs text-[var(--muted)] space-y-0.5">
                <li>{t("NOPE! (4s): Chặn hành động vừa đánh (Nope có thể chồng lên Nope!).")}</li>
                <li>{t("Đòi Bài: Bắt đối thủ tự chọn 1 lá đưa cho bạn.")}</li>
                <li>{t("Combo 2 Mèo giống nhau: Bốc trộm 1 lá ngẫu nhiên từ đối thủ.")}</li>
                <li>{t("Combo 3 Mèo giống nhau: Gọi tên chính xác lá bài muốn cướp.")}</li>
              </ul>
            </div>
          </div>
        </div>
      }
      minPlayers={2}
      maxPlayers={5}
      botCount={botCount}
      onBotCountChange={setBotCount}
      optionsPanel={
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={!!options.enableNope} onClick={() => setOptions(o => ({ ...o, enableNope: !o.enableNope }))} className="werewolf-chip-btn">
            {t("Bật lá phản đòn NOPE! (cửa sổ 4s)")}
          </button>
        </div>
      }
      onStartLocalBots={startLocalBots}
      rooms={list.data ?? []}
      roomsLoading={list.isPending}
      roomsError={list.isError ? "unavailable" : roomError}
      onCreateOnline={title => void createOnline(title)}
      creatingOnline={creating}
      openRoomBasePath="/games/meo-no"
    />
  );
}

function OnlineMeoNoRoom({ gameId, me }: { gameId: string; me: string }) {
  const repo = useCardGames();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const onlineRoom = useCardGameRoom<MeoNoOptions, MeoNoMove>(gameId);
  const [busy, setBusy] = useState(false);
  const [roomError, setRoomError] = useState("");
  const [soundOn, setSoundOn] = useState(readCardSoundPref);
  const [rulesOpen, setRulesOpen] = useState(false);

  const room = onlineRoom.data;
  const derived = useMemo(
    () => (room && room.status !== "lobby" ? replayMeoNo(room.seed, room.players, room.options, room.moves) : null),
    [room],
  );

  if (onlineRoom.isPending) return <div role="status" aria-label={t("Đang tải…")} className="space-y-3"><div className="skeleton h-16" /><div className="skeleton h-64" /></div>;
  if (!room) {
    return <div className="werewolf-panel text-center space-y-3">
      <p role="alert" className="font-bold text-[var(--danger)]">{errorMessage(onlineRoom.error, t("Không tìm thấy phòng Mèo Nổ này."))}</p>
      <Button variant="secondary" onClick={() => navigate("/games/meo-no")}>{t("Về sảnh Mèo Nổ")}</Button>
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
      <GameTopBar backTo="/games/meo-no" title={room.title} code={room.code} soundOn={soundOn}
        onToggleSound={() => { const next = !soundOn; setSoundOn(next); writeCardSoundPref(next); }}
        onOpenRules={() => setRulesOpen(true)} share={room} />
      <OnlineRoomWaiting
        room={room}
        me={me}
        minPlayers={2}
        maxPlayers={5}
        pending={busy}
        error={roomError}
        onJoin={() => void runRoom(() => repo.join(room.id))}
        onLeave={() => void runRoom(async () => { await repo.leave(room.id); navigate("/games/meo-no"); })}
        onCancel={() => void runRoom(async () => { await repo.cancel(room.id); await queries.invalidateQueries({ queryKey: [...cardGamesKey, "list"] }); navigate("/games/meo-no"); })}
        onAddBot={() => void runRoom(() => repo.addBot(room.id, botNameForSeat(room.players.length)))}
        onRemoveSeat={seat => void runRoom(() => repo.removeSeat(room.id, seat))}
        onStart={() => void runRoom(() => repo.start(room.id))}
      />
      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} title={t("Luật chơi Mèo Nổ")}>
        <MeoNoRulesBody />
      </RulesDialog>
    </div>;
  }

  const isHost = room.hostId === me;

  return <MeoNoArena
    title={room.title}
    code={room.code}
    backTo="/games/meo-no"
    state={derived}
    me={me}
    canDriveBots={isHost}
    onCommitMove={async (actorId, move) => {
      const next = applyMeoNoMove(derived, actorId, move, room.version + 1);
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

function MeoNoArena({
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
  state: MeoNoState;
  me: string;
  canDriveBots: boolean;
  onCommitMove(actorId: string, move: MeoNoMove): Promise<void>;
  onRematch?: () => void;
  onExitLocal?: () => void;
  share?: { kind: CardGameKind; id: string; title: string; code: string };
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [targetModal, setTargetModal] = useState<{ mode: "favor" | "combo2" | "combo3"; cardIds: string[] } | null>(null);
  const [wantedKind, setWantedKind] = useState<MeoNoCardKind>("defuse");
  const [defuseDepth, setDefuseDepth] = useState(0);
  const [showFutureModal, setShowFutureModal] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(readCardSoundPref);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const lastBannerId = useRef<number>(0);

  const myPlayer = state.players.find(p => p.id === me);
  const activePlayer = state.players[state.turnIndex];
  const isMyTurn = !state.finished && state.phase === "play" && activePlayer?.id === me;
  const opponents = state.players.filter(p => p.id !== me);
  const risk = bombRiskPercent(state);
  const bombsLeft = state.drawPile.filter(c => c.kind === "exploding").length;
  const topDiscard = state.discardPile[state.discardPile.length - 1];
  const prevDiscard = state.discardPile.length >= 2 ? state.discardPile[state.discardPile.length - 2] : undefined;
  const myNopeCard = myPlayer?.alive ? myPlayer.hand.find(c => c.kind === "nope") : undefined;

  // Auto-open See the Future modal whenever I just received a futurePeek!
  const futureKey = state.futurePeek?.viewerId === me ? state.futurePeek.cards.map(c => c.id).join(",") : "";
  useEffect(() => {
    if (futureKey) setShowFutureModal(true);
    else setShowFutureModal(false);
  }, [futureKey]);

  // Reset defuse depth when defuse modal opens
  useEffect(() => {
    if (state.phase === "defuse_place") setDefuseDepth(0);
  }, [state.phase]);

  // Sound cues on banner changes
  useEffect(() => {
    const b = state.lastBanner;
    if (!b || b.id === lastBannerId.current) return;
    lastBannerId.current = b.id;
    if (b.tone === "bomb") playCardSound("boom", soundOn);
    else if (b.tone === "defuse") playCardSound("defuse", soundOn);
    else if (b.tone === "nope") playCardSound("nope", soundOn);
    else if (b.tone === "win") playCardSound("win", soundOn);
    else if (isMyTurn) playCardSound("turn", soundOn);
    else playCardSound("play", soundOn);
  }, [state.lastBanner?.id, isMyTurn, soundOn]);

  // Clear invalid selection when hand changes
  const handKey = myPlayer?.hand.map(c => c.id).join(",") ?? "";
  useEffect(() => {
    setSelected(cur => cur.filter(id => myPlayer?.hand.some(c => c.id === id)));
    setFeedback("");
  }, [handKey]);

  // Auto-resolve Nope window after 4s (and let bots react with Nope after 950ms!)
  useEffect(() => {
    if (!canDriveBots || state.phase !== "nope_window" || !state.pending) return;

    const botReactor = state.players.find(p => p.isBot && p.alive && chooseMeoNoBotMove(state, p.id)?.type === "nope");
    const botTimer = botReactor
      ? window.setTimeout(() => {
          const reaction = chooseMeoNoBotMove(state, botReactor.id);
          if (reaction) void onCommitMove(botReactor.id, reaction).catch(() => undefined);
        }, 950)
      : undefined;

    const resolveTimer = window.setTimeout(() => {
      const aliveActor = state.players.find(p => p.alive);
      if (aliveActor) void onCommitMove(aliveActor.id, { type: "resolve_pending" }).catch(() => undefined);
    }, 4000);

    return () => {
      if (botTimer) window.clearTimeout(botTimer);
      window.clearTimeout(resolveTimer);
    };
  }, [canDriveBots, state.phase, state.pending?.nopeCount, state.pending?.actorId]);

  // Bot turns for play, favor_pick, and defuse_place
  useEffect(() => {
    if (!canDriveBots || state.finished) return;
    if (state.phase === "favor_pick" && state.favorPending) {
      const target = state.players.find(p => p.id === state.favorPending!.targetId);
      if (!target?.isBot) return;
      const timer = window.setTimeout(() => {
        const move = chooseMeoNoBotMove(state, target.id);
        if (move) void onCommitMove(target.id, move).catch(() => undefined);
      }, 750);
      return () => window.clearTimeout(timer);
    }
    if (state.phase === "defuse_place" && state.defusing) {
      const defuser = state.players.find(p => p.id === state.defusing!.playerId);
      if (!defuser?.isBot) return;
      const timer = window.setTimeout(() => {
        const move = chooseMeoNoBotMove(state, defuser.id);
        if (move) void onCommitMove(defuser.id, move).catch(() => undefined);
      }, 950);
      return () => window.clearTimeout(timer);
    }
    if (state.phase === "play" && activePlayer?.isBot) {
      const timer = window.setTimeout(() => {
        const move = chooseMeoNoBotMove(state, activePlayer.id);
        if (move) void onCommitMove(activePlayer.id, move).catch(() => undefined);
      }, 900);
      return () => window.clearTimeout(timer);
    }
  }, [canDriveBots, state, activePlayer?.id, activePlayer?.isBot]);

  async function commit(move: MeoNoMove) {
    if (submitting) return;
    setSubmitting(true);
    setFeedback("");
    try {
      await onCommitMove(me, move);
      setSelected([]);
      setTargetModal(null);
    } catch (cause) {
      setFeedback(errorMessage(cause, t("Không thực hiện được hành động.")));
    } finally {
      setSubmitting(false);
    }
  }

  const selectedCards = useMemo(
    () => (myPlayer ? myPlayer.hand.filter(c => selected.includes(c.id)) : []),
    [myPlayer, selected],
  );

  function toggleCard(id: string) {
    setFeedback("");
    setSelected(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
  }

  function tryPlaySelected() {
    if (!isMyTurn || selectedCards.length === 0) return;
    if (selectedCards.length === 1) {
      const k = selectedCards[0].kind;
      if (k === "favor") {
        setTargetModal({ mode: "favor", cardIds: selected });
        return;
      }
      const err = validateMeoNoMove(state, me, { type: "play_action", cardIds: selected });
      if (err) { setFeedback(err); return; }
      void commit({ type: "play_action", cardIds: selected });
      return;
    }
    if (selectedCards.length === 2 && isCatCard(selectedCards[0].kind) && selectedCards[1].kind === selectedCards[0].kind) {
      setTargetModal({ mode: "combo2", cardIds: selected });
      return;
    }
    if (selectedCards.length === 3 && isCatCard(selectedCards[0].kind) && selectedCards.every(c => c.kind === selectedCards[0].kind)) {
      setTargetModal({ mode: "combo3", cardIds: selected });
      return;
    }
    setFeedback(t("Hãy chọn 1 lá hành động, hoặc cặp 2–3 lá Mèo giống nhau."));
  }

  const stealableOpponents = opponents.filter(p => p.alive && p.hand.length > 0);
  const opponentInfos: SeatStatusInfo[] = opponents.map(p => ({
    seat: p.seat,
    id: p.id,
    name: p.name,
    avatarUrl: p.avatarUrl,
    isBot: p.isBot,
    cardCount: p.hand.length,
    active: !state.finished && activePlayer?.id === p.id,
    dead: !p.alive,
    finished: state.winnerId === p.id,
    roleBadge: !p.alive
      ? { text: t("Đã nổ"), tone: "danger" }
      : activePlayer?.id === p.id && state.turnsRemaining > 1
        ? { text: t("x{0} lượt", state.turnsRemaining), tone: "danger" }
        : activePlayer?.id === p.id
          ? { text: t("Đang đi"), tone: "turn" }
          : undefined,
  }));

  const isMyDefuse = state.phase === "defuse_place" && state.defusing?.playerId === me;
  const isMyFavorGive = state.phase === "favor_pick" && state.favorPending?.targetId === me;

  return (
    <div className="cg-arena">
      <GameTopBar
        backTo={backTo}
        onBack={onExitLocal}
        title={title}
        code={code}
        soundOn={soundOn}
        onToggleSound={() => { const next = !soundOn; setSoundOn(next); writeCardSoundPref(next); }}
        onOpenRules={() => setRulesOpen(true)}
        onRematch={onRematch}
        share={share}
      />

      <section
        className="cg-table"
        data-danger={risk >= 35 ? "high" : undefined}
        data-shake={state.lastBanner?.tone === "bomb"}
        aria-label={t("Bàn chơi Mèo Nổ")}
      >
        <div className="cg-seats">
          {opponentInfos.map(info => <SeatPill key={info.id} info={info} />)}
        </div>

        {state.lastBanner && (
          <TurnBanner
            bannerKey={state.lastBanner.id}
            tone={state.lastBanner.tone}
            title={state.lastBanner.title}
            detail={state.lastBanner.detail}
            showDirection={false}
          />
        )}

        {/* Live 4-second NOPE Counterplay Banner */}
        {state.phase === "nope_window" && state.pending && (
          <div className="cg-nope-panel space-y-2.5" role="alert">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert size={18} className="text-[var(--danger)]" />
                <b className="text-sm">
                  {state.pending.nopeCount % 2 === 1
                    ? t("Đang bị CHẶN bởi NOPE! (x{0})", state.pending.nopeCount)
                    : t("Cửa sổ phản đòn NOPE! (4 giây)")}
                </b>
              </div>
              <div className="flex flex-wrap gap-2">
                {myNopeCard && (
                  <Button
                    variant="danger"
                    disabled={submitting}
                    onClick={() => void commit({ type: "nope", cardId: myNopeCard.id })}
                  >
                    {state.pending.nopeCount % 2 === 1 ? t("TUNG YUP! (Chồng Nope)") : t("TUNG NOPE!")}
                  </Button>
                )}
                <Button variant="ghost" disabled={submitting} onClick={() => void commit({ type: "resolve_pending" })}>
                  {t("Cho qua luôn")}
                </Button>
              </div>
            </div>
            <div key={`${state.pending.actorId}-${state.pending.nopeCount}`} className="cg-nope-progress"><span /></div>
          </div>
        )}

        {/* Center Deck + Bomb Risk Meter + Discard */}
        <div className="cg-center">
          {state.finished ? (
            <div className="w-full max-w-md space-y-3 text-center">
              <div className="inline-grid size-14 place-items-center rounded-2xl border border-[color-mix(in_srgb,var(--ok)_30%,transparent)] bg-[var(--ok-bg)] text-[var(--ok)] shadow-[var(--e1)]">
                <Trophy size={28} />
              </div>
              <h2 className="text-2xl font-black">{t("{0} sống sót cuối cùng!", state.winnerName ?? "")}</h2>
              <p className="text-sm text-[var(--muted)]">{t("Tất cả những người khác đều đã bốc trúng Mèo Nổ!")}</p>
              {onRematch && <Button className="w-full" onClick={onRematch}><RefreshCw size={17} /> {t("Chơi ván mới")}</Button>}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="cg-role-tag" data-tone={risk >= 35 ? "danger" : risk >= 18 ? "warn" : "ok"}>
                  <Bomb size={12} /> {t("Tỉ lệ nổ: {0}% ({1} bom / {2} lá)", risk, bombsLeft, state.drawPile.length)}
                </span>
                {state.turnsRemaining > 1 && (
                  <span className="cg-role-tag" data-tone="danger">
                    <Flame size={12} /> {t("Bị tấn công: còn {0} lượt phải bốc", state.turnsRemaining)}
                  </span>
                )}
              </div>

              <div className="flex items-end justify-center gap-7 py-1">
                <button
                  type="button"
                  disabled={!isMyTurn || submitting}
                  onClick={() => void commit({ type: "draw" })}
                  className="pressable relative flex flex-col items-center gap-2 disabled:opacity-60"
                  aria-label={t("Bốc bài để kết thúc lượt")}
                >
                  <div
                    className="cg-deck-stack"
                    data-depth={state.drawPile.length > 8 ? "thick" : state.drawPile.length > 2 ? "med" : "thin"}
                  >
                    <MeoNoCardSvg faceDown size="md" />
                  </div>
                  <span className="cg-role-tag" data-tone={isMyTurn ? "turn" : undefined}>
                    {isMyTurn ? t("Bốc bài kết thúc lượt") : t("Xấp bài ({0})", state.drawPile.length)}
                  </span>
                </button>

                <div key={topDiscard?.id ?? "empty"} className="flex flex-col items-center gap-2">
                  {topDiscard ? (
                    <div className="cg-discard-stack">
                      {prevDiscard && (
                        <div className="cg-discard-prev" aria-hidden="true">
                          <MeoNoCardSvg kind={prevDiscard.kind} size="md" />
                        </div>
                      )}
                      <div className="cg-discard-top">
                        <MeoNoCardSvg kind={topDiscard.kind} size="md" />
                      </div>
                    </div>
                  ) : (
                    <div className="grid h-[6.65rem] w-[4.75rem] place-items-center rounded-xl border border-dashed border-[var(--border)] text-center text-xs font-bold text-[var(--muted)] sm:h-[7.7rem] sm:w-[5.5rem]">
                      {t("Bãi rác")}
                    </div>
                  )}
                  <span className="text-xs font-bold text-[var(--muted)]">
                    {topDiscard ? meoNoCardMeta(topDiscard.kind).name : t("Chưa có bài đánh")}
                  </span>
                </div>
              </div>

              {state.futurePeek?.viewerId === me && (
                <Button variant="secondary" onClick={() => setShowFutureModal(true)}>
                  <Eye size={16} /> {t("Xem lại 3 lá tương lai")}
                </Button>
              )}
            </>
          )}
        </div>
      </section>

      {/* Player Hand & Controls */}
      {myPlayer && !state.finished && (
        <section className="cg-hand-dock" data-my-turn={isMyTurn} aria-label={t("Bài Mèo Nổ trên tay bạn")}>
          {!myPlayer.alive ? (
            <div className="flex items-center justify-center gap-2 py-4 text-sm font-bold text-[var(--danger)]">
              <Skull size={18} /> {t("Bạn đã bị Mèo Nổ loại khỏi ván! Hãy theo dõi trận đấu tiếp.")}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="cg-role-tag" data-tone={isMyTurn ? "turn" : undefined}>
                    {isMyTurn
                      ? state.turnsRemaining > 1
                        ? t("Lượt bạn (còn {0} lượt!)", state.turnsRemaining)
                        : t("Tới lượt bạn!")
                      : t("Chờ {0}…", activePlayer?.name ?? "")}
                  </span>
                  <span className="text-xs font-bold text-[var(--muted)]">
                    {t("Gỡ Bom: {0} · Tổng: {1} lá", myPlayer.hand.filter(c => c.kind === "defuse").length, myPlayer.hand.length)}
                  </span>
                </div>
              </div>

              <div className="cg-hand-scroll" style={{ ["--overlap" as string]: myPlayer.hand.length > 7 ? "-1.85rem" : "-1.15rem" }}>
                {myPlayer.hand.map(card => {
                  const isSel = selected.includes(card.id);
                  const meta = meoNoCardMeta(card.kind);
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => toggleCard(card.id)}
                      data-selected={isSel}
                      aria-pressed={isSel}
                      aria-label={`${meta.name}: ${meta.shortDesc}`}
                      className="cg-card-btn"
                    >
                      <MeoNoCardSvg kind={card.kind} size="md" />
                    </button>
                  );
                })}
              </div>

              {selectedCards.length === 1 && (
                <p className="text-center text-xs font-semibold text-[var(--muted)]">
                  <b>{meoNoCardMeta(selectedCards[0].kind).name}:</b> {meoNoCardMeta(selectedCards[0].kind).shortDesc}
                </p>
              )}
              {feedback && <p role="alert" className="text-center text-xs font-bold text-[var(--danger)]">{feedback}</p>}

              <div className="flex flex-wrap items-center gap-2">
                {selected.length > 0 && (
                  <Button variant="ghost" onClick={() => setSelected([])}><X size={16} /> {t("Bỏ chọn")}</Button>
                )}
                <Button variant="secondary" disabled={!isMyTurn || selected.length === 0 || submitting} onClick={tryPlaySelected}>
                  <Sparkles size={16} /> {selected.length >= 2 ? t("Đánh Combo {0} lá", selected.length) : t("Dùng lá đã chọn")}
                </Button>
                <Button className="flex-1" disabled={!isMyTurn || submitting} onClick={() => void commit({ type: "draw" })}>
                  <Hand size={17} /> {t("Bốc 1 lá ({0}% nổ)", risk)}
                </Button>
              </div>
            </>
          )}
        </section>
      )}

      {/* See The Future 3-card peek modal */}
      {showFutureModal && state.futurePeek?.viewerId === me && (
        <DialogPanel open onOpenChange={setShowFutureModal} size="sm" title={t("3 lá trên cùng (Xem Tương Lai)")} description={t("Lá #1 sẽ được bốc tiếp theo. Chỉ mình bạn thấy thông tin này.")}>
          <div className="flex flex-wrap items-center justify-center gap-3 py-2">
            {state.futurePeek.cards.map((card, index) => (
              <div key={card.id} className="flex flex-col items-center gap-1.5">
                <span className="cg-role-tag" data-tone={card.kind === "exploding" ? "danger" : "ok"}>#{index + 1}</span>
                <MeoNoCardSvg kind={card.kind} size="md" />
                <span className="text-xs font-bold">{meoNoCardMeta(card.kind).name}</span>
              </div>
            ))}
          </div>
          <Button className="mt-3 w-full" onClick={() => setShowFutureModal(false)}>{t("Đã nhớ!")}</Button>
        </DialogPanel>
      )}

      {/* Defuse bomb re-insertion sheet */}
      {isMyDefuse && (
        <DialogPanel open dismissible={false} onOpenChange={() => undefined} size="sm" title={t("Gỡ Bom thành công! Giấu Mèo Nổ lại đâu?")} description={t("Chọn vị trí bí mật để đặt lại Mèo Nổ vào xấp bài ({0} lá).", state.drawPile.length)}>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <Button variant="danger" onClick={() => void commit({ type: "place_bomb", depth: 0 })}>{t("Đỉnh xấp (#1)")}</Button>
              <Button variant="secondary" onClick={() => void commit({ type: "place_bomb", depth: Math.min(1, state.drawPile.length) })}>{t("Vị trí thứ 2")}</Button>
              <Button variant="secondary" onClick={() => void commit({ type: "place_bomb", depth: Math.floor(state.drawPile.length / 2) })}>{t("Giữa xấp bài")}</Button>
              <Button variant="ghost" onClick={() => void commit({ type: "place_bomb", depth: state.drawPile.length })}>{t("Đáy xấp (an toàn)")}</Button>
            </div>
            <label className="block text-sm font-semibold">
              {t("Hoặc kéo chọn vị trí chính xác: #{0}", defuseDepth + 1)}
              <input type="range" min={0} max={state.drawPile.length} value={defuseDepth} onChange={e => setDefuseDepth(Number(e.target.value))} className="mt-2 h-11 w-full accent-[var(--brand)]" />
            </label>
            <Button className="w-full" disabled={submitting} onClick={() => void commit({ type: "place_bomb", depth: defuseDepth })}>
              {t("Giấu bom ở vị trí #{0}", defuseDepth + 1)}
            </Button>
          </div>
        </DialogPanel>
      )}

      {/* Favor give modal when an opponent plays Favor on me */}
      {isMyFavorGive && myPlayer && (
        <DialogPanel open dismissible={false} onOpenChange={() => undefined} size="sm" title={t("Bạn bị Đòi Bài!")} description={t("Chọn 1 lá bài trên tay để đưa cho {0}.", state.players.find(p => p.id === state.favorPending?.requesterId)?.name ?? "")}>
          <div className="flex flex-wrap justify-center gap-2 py-2">
            {myPlayer.hand.map(card => (
              <button key={card.id} type="button" onClick={() => void commit({ type: "favor_give", cardId: card.id })} className="pressable flex min-h-11 flex-col items-center gap-1">
                <MeoNoCardSvg kind={card.kind} size="sm" />
                <span data-dense className="max-w-[4.2rem] truncate text-[11px] font-bold">{meoNoCardMeta(card.kind).name}</span>
              </button>
            ))}
          </div>
        </DialogPanel>
      )}

      {/* Target Picker Modal for Favor / Combo 2 / Combo 3 */}
      {targetModal && (
        <DialogPanel
          open
          onOpenChange={open => { if (!open) setTargetModal(null); }}
          size="sm"
          title={targetModal.mode === "favor" ? t("Chọn người để Đòi Bài") : targetModal.mode === "combo2" ? t("Combo 2 Mèo · Chọn người cướp 1 lá") : t("Combo 3 Mèo · Chọn người & tên lá muốn cướp")}
          description={t("Chọn đối thủ đang cầm bài để thực hiện hành động này.")}
        >
          <div className="space-y-3">
            {targetModal.mode === "combo3" && (
              <label className="block text-sm font-semibold">
                {t("Loại lá muốn gọi tên cướp:")}
                <select className="field mt-1 w-full" value={wantedKind} onChange={e => setWantedKind(e.target.value as MeoNoCardKind)}>
                  {demandableKinds.map(k => <option key={k} value={k}>{meoNoCardMeta(k).name}</option>)}
                </select>
              </label>
            )}
            {stealableOpponents.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">{t("Không còn đối thủ nào cầm bài trên tay.")}</p>
            ) : (
              <div className="grid gap-2">
                {stealableOpponents.map(opp => (
                  <Button
                    key={opp.id}
                    variant="secondary"
                    className="w-full justify-between"
                    onClick={() => void commit({
                      type: "play_action",
                      cardIds: targetModal.cardIds,
                      targetId: opp.id,
                      wantedKind: targetModal.mode === "combo3" ? wantedKind : undefined,
                    })}
                  >
                    <span>{opp.name}</span>
                    <span className="inline-flex items-center gap-1 text-xs">
                      <CardStackIcon size={13} /> {opp.hand.length}
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        </DialogPanel>
      )}

      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} title={t("Luật chơi Mèo Nổ")}>
        <MeoNoRulesBody />
      </RulesDialog>
    </div>
  );
}
