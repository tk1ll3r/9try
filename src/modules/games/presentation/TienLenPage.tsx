import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, Bot, Check, Copy, Flag, RefreshCw, Send, SkipForward, Trophy, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useUserId } from "../../../kernel/session";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useProfile } from "../../identity";
import { botNameForSeat, type CardGameKind, type CardGameSeat, type CardGameSummary } from "../domain/CardGame";
import {
  applyTienLenMove, cardLabel, chooseTienLenBotMove, comboTitle, evaluateCombo, findLegalTienLenPlays,
  initTienLen, isChopPlay, replayTienLen, sortCards, validateTienLenMove,
  type PlayingCard, type TienLenMove, type TienLenOptions, type TienLenState,
} from "../domain/TienLen";
import { useCardGames } from "../repository";
import { playCardSound, readCardSoundPref, writeCardSoundPref } from "./cardAudio";
import { PlayingCardSvg } from "./CardArt";
import { GameTopBar, OnlineRoomWaiting, RoomChatButton, RulesDialog } from "./CardTableUI";
import { CardStackIcon } from "./GameArtHero";
import { cardGamesKey, useCardGameList, useCardGameRoom } from "./useCardRoom";
import "./cards.css";
import "./werewolf.css";

const defaultTienLenOptions: TienLenOptions = {
  instantWin: true,
  cutWithoutRound: true,
  requireThreeSpades: true,
};

const heroPreviewCards: readonly PlayingCard[] = [
  { id: "preview-3s", rank: 3, suit: 0 },
  { id: "preview-ad", rank: 14, suit: 2 },
  { id: "preview-2h", rank: 15, suit: 3 },
];

function buildLocalSeats(meId: string, meName: string, meAvatar: string | null, total: number): CardGameSeat[] {
  return Array.from({ length: total }, (_, idx) => idx === 0
    ? { seat: 1, id: meId, userId: meId, name: meName || t("Bạn"), avatarUrl: meAvatar, isBot: false }
    : { seat: idx + 1, id: `bot:${idx + 1}`, userId: null, name: botNameForSeat(idx), avatarUrl: null, isBot: true });
}

function TienLenRulesBody() {
  return (
    <>
      <p><b>{t("Thứ tự quân bài:")}</b> {t("3 < 4 < … < K < A < 2 (Heo). Thứ tự chất: ♠ Bích < ♣ Chuồn < ♦ Rô < ♥ Cơ.")}</p>
      <p><b>{t("Các bộ hợp lệ:")}</b> {t("Rác (1 lá), Đôi (2 lá), Sám cô (3 lá), Sảnh (từ 3 lá liên tiếp, không có 2), Tứ quý và 3–4 đôi thông.")}</p>
      <p><b>{t("Luật Chặt:")}</b> {t("3 đôi thông chặt 1 Heo; Tứ quý chặt 1–2 Heo hoặc 3 đôi thông; 4 đôi thông chặt 1–2 Heo, 3 đôi thông, Tứ quý (chặt không cần vòng).")}</p>
      <p><b>{t("Tới trắng:")}</b> {t("Thắng ngay sau khi chia nếu có Sảnh rồng (3→A), 6 đôi, 5 đôi thông, Tứ quý 2 hoặc Tứ quý 3 (ván đầu).")}</p>
      <p><b>{t("Chịu thua:")}</b> {t("Đang chơi, bạn có thể chịu thua. Bạn xếp sau những người còn đánh. Còn một người thì người đó thắng.")}</p>
    </>
  );
}

/** Tiến Lên Miền Nam: Minimalist Lobby + Serenity Tabletop Arena. */
export function TienLenPage() {
  const { gameId } = useParams();
  const me = useUserId();
  const profile = useProfile().data;
  const repo = useCardGames();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [botCount, setBotCount] = useState(4);
  const [localGame, setLocalGame] = useState<TienLenState | null>(null);
  const [creating, setCreating] = useState(false);
  const [roomError, setRoomError] = useState("");

  const list = useCardGameList("tien_len");

  function startLocalBots() {
    const seats = buildLocalSeats(me, profile?.displayName ?? t("Bạn"), profile?.avatarUrl ?? null, botCount);
    const seed = Math.floor(Math.random() * 2_000_000_000) + 1;
    setLocalGame(initTienLen(seed, seats, defaultTienLenOptions));
  }

  async function createOnline(title: string) {
    setCreating(true);
    setRoomError("");
    try {
      const id = await repo.create("tien_len", title || null, { ...defaultTienLenOptions });
      void queries.invalidateQueries({ queryKey: [...cardGamesKey, "list", "tien_len"] });
      navigate(`/games/tien-len/${id}`);
    } catch (cause) {
      setRoomError(errorMessage(cause, t("Chưa tạo được phòng online.")));
    } finally {
      setCreating(false);
    }
  }

  if (gameId) {
    return <OnlineTienLenRoom gameId={gameId} me={me} />;
  }

  // Instant local bot match active
  if (localGame) {
    return (
      <TienLenArena
        title={t("Tiến Lên")}
        backTo="/games/tien-len"
        state={localGame}
        me={me}
        canDriveBots
        onCommitMove={async (actorId, move) => {
          setLocalGame(prev => prev ? applyTienLenMove(prev, actorId, move, prev.log.length + 1) : prev);
        }}
        onRematch={startLocalBots}
        onExitLocal={() => setLocalGame(null)}
      />
    );
  }

  return (
    <TienLenLobby
      botCount={botCount}
      onBotCountChange={setBotCount}
      onStartBots={startLocalBots}
      rooms={list.data ?? []}
      roomsLoading={list.isPending}
      roomsError={list.isError ? "unavailable" : roomError}
      onCreateOnline={title => void createOnline(title)}
      creatingOnline={creating}
    />
  );
}

/** Calm, distraction-free Tiến Lên lobby. */
function OnlineTienLenRoom({ gameId, me }: { gameId: string; me: string }) {
  const repo = useCardGames();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const confirm = useConfirm();
  const onlineRoom = useCardGameRoom<TienLenOptions, TienLenMove>(gameId);
  const [busy, setBusy] = useState(false);
  const [roomError, setRoomError] = useState("");
  const [soundOn, setSoundOn] = useState(readCardSoundPref);
  const [lobbyRulesOpen, setLobbyRulesOpen] = useState(false);

  const room = onlineRoom.data;
  const derived = useMemo(
    () => (room && room.status !== "lobby" ? replayTienLen(room.seed, room.players, room.options, room.moves) : null),
    [room],
  );

  if (onlineRoom.isPending) {
    return <div role="status" aria-label={t("Đang tải…")} className="mx-auto max-w-3xl space-y-3"><div className="skeleton h-14 rounded-2xl" /><div className="skeleton h-64 rounded-3xl" /></div>;
  }
  if (!room) {
    return (
      <div className="tl-card mx-auto max-w-md space-y-3 text-center">
        <p role="alert" className="text-sm font-bold text-[var(--danger)]">{errorMessage(onlineRoom.error, t("Không tìm thấy phòng Tiến Lên này."))}</p>
        <Button variant="secondary" onClick={() => navigate("/games/tien-len")}>{t("Về sảnh Tiến Lên")}</Button>
      </div>
    );
  }

  if (room.status === "lobby" || !derived) {
    const runRoom = async (fn: () => Promise<unknown>) => {
      setBusy(true); setRoomError("");
      try { await fn(); await queries.invalidateQueries({ queryKey: [...cardGamesKey, "room", gameId] }); }
      catch (cause) { setRoomError(errorMessage(cause, t("Thao tác chưa thành công."))); }
      finally { setBusy(false); }
    };
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <GameTopBar
          backTo="/games/tien-len"
          title={room.title}
          code={room.code}
          soundOn={soundOn}
          onToggleSound={() => { const next = !soundOn; setSoundOn(next); writeCardSoundPref(next); }}
          onOpenRules={() => setLobbyRulesOpen(true)}
          share={room}
        />
        <OnlineRoomWaiting
          room={room}
          me={me}
          minPlayers={2}
          maxPlayers={4}
          pending={busy}
          error={roomError}
          onJoin={() => void runRoom(() => repo.join(room.id))}
          onLeave={() => void runRoom(async () => { await repo.leave(room.id); navigate("/games/tien-len"); })}
          onCancel={() => void runRoom(async () => { await repo.cancel(room.id); await queries.invalidateQueries({ queryKey: [...cardGamesKey, "list"] }); navigate("/games/tien-len"); })}
          onAddBot={() => void runRoom(() => repo.addBot(room.id, botNameForSeat(room.players.length)))}
          onRemoveSeat={seat => void runRoom(() => repo.removeSeat(room.id, seat))}
          onStart={() => void runRoom(() => repo.start(room.id))}
        />
        <RulesDialog open={lobbyRulesOpen} onOpenChange={setLobbyRulesOpen} title={t("Luật Tiến Lên Miền Nam")}>
          <TienLenRulesBody />
        </RulesDialog>
      </div>
    );
  }

  const isHost = room.hostId === me;

  return (
    <TienLenArena
      title={room.title}
      code={room.code}
      backTo="/games/tien-len"
      state={derived}
      me={me}
      canDriveBots={isHost}
      onCommitMove={async (actorId, move) => {
        const next = applyTienLenMove(derived, actorId, move, room.version + 1);
        await repo.move(room.id, room.version, actorId, move as unknown as Record<string, unknown>, next.finished, next.winnerName);
        await queries.invalidateQueries({ queryKey: [...cardGamesKey, "room", gameId] });
      }}
      onRematch={isHost ? async () => {
        await repo.start(room.id);
        await queries.invalidateQueries({ queryKey: [...cardGamesKey, "room", gameId] });
      } : undefined}
      share={room}
      onCloseRoom={derived.finished ? async () => {
        if (isHost) {
          const ok = await confirm({
            title: t("Hủy phòng?"),
            body: t("Ván đã xong. Đóng phòng thì không đánh tiếp."),
            action: t("Hủy phòng"),
          });
          if (!ok) return false;
          await repo.cancel(room.id);
        } else {
          await repo.leave(room.id);
        }
        await queries.invalidateQueries({ queryKey: [...cardGamesKey, "list"] });
        navigate("/games/tien-len");
        return true;
      } : undefined}
    />
  );
}

function TienLenLobby({
  botCount,
  onBotCountChange,
  onStartBots,
  rooms,
  roomsLoading,
  roomsError,
  onCreateOnline,
  creatingOnline,
}: {
  botCount: number;
  onBotCountChange(count: number): void;
  onStartBots(): void;
  rooms: CardGameSummary[];
  roomsLoading: boolean;
  roomsError: string;
  onCreateOnline(title: string): void;
  creatingOnline: boolean;
}) {
  const [mode, setMode] = useState<"bots" | "online">("bots");
  const [roomTitle, setRoomTitle] = useState("");
  const [rulesOpen, setRulesOpen] = useState(false);

  function submitCreate(event: FormEvent) {
    event.preventDefault();
    onCreateOnline(roomTitle.trim());
    setRoomTitle("");
  }

  return (
    <div className="tl-lobby mx-auto max-w-lg space-y-5">
      <header className="flex items-center justify-between gap-2">
        {import.meta.env.DEV && import.meta.env.VITE_BOARD_GAMES === "1" ? (
          <Link to="/games" className="tl-nav-link">
            <ArrowLeft size={17} aria-hidden />
            <span>{t("Board game")}</span>
          </Link>
        ) : <span className="tl-nav-link">{t("Tiến Lên")}</span>}
        <button type="button" onClick={() => setRulesOpen(true)} className="tl-nav-btn">
          <BookOpen size={16} aria-hidden />
          <span>{t("Luật chơi")}</span>
        </button>
      </header>

      <div className="flex flex-col items-center gap-3 pt-1 text-center">
        <div className="tl-hero-fan" aria-hidden="true">
          {heroPreviewCards.map(card => (
            <div key={card.id} className="tl-hero-fan-card">
              <PlayingCardSvg card={card} size="sm" />
            </div>
          ))}
        </div>
        <h1 className="text-3xl font-black tracking-[-.04em] text-[var(--ink)]">
          {t("Tiến Lên Miền Nam")}
        </h1>
      </div>

      <section className="tl-card space-y-5">
        <div className="tl-segmented" role="tablist" aria-label={t("Chế độ chơi")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bots"}
            onClick={() => setMode("bots")}
            className="tl-seg-tab"
          >
            {t("Đấu với máy")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "online"}
            onClick={() => setMode("online")}
            className="tl-seg-tab"
          >
            <span>{t("Chơi cùng bạn")}</span>
            {rooms.length > 0 && <span className="tl-seg-count">{rooms.length}</span>}
          </button>
        </div>

        {mode === "bots" ? (
          <div role="tabpanel" className="space-y-5">
            <div className="space-y-2">
              <p id="tl-seat-label" className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                {t("Số người chơi")}
              </p>
              <div role="radiogroup" aria-labelledby="tl-seat-label" className="grid grid-cols-3 gap-2">
                {[2, 3, 4].map(n => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={botCount === n}
                    onClick={() => onBotCountChange(n)}
                    className="tl-choice"
                  >
                    {t("{0} người", n)}
                  </button>
                ))}
              </div>
            </div>

            <button type="button" onClick={onStartBots} className="tl-btn-primary min-h-12 w-full">
              {t("Bắt đầu")}
            </button>
          </div>
        ) : (
          <div role="tabpanel" className="space-y-4">
            <form onSubmit={submitCreate} className="flex flex-wrap gap-2">
              <input
                className="field min-h-11 min-w-0 flex-1"
                maxLength={60}
                value={roomTitle}
                onChange={e => setRoomTitle(e.target.value)}
                placeholder={t("Tên bàn (tùy chọn)…")}
                aria-label={t("Tên bàn")}
              />
              <button type="submit" disabled={creatingOnline} className="tl-btn-primary shrink-0 px-4">
                {creatingOnline ? t("Đang tạo…") : t("Tạo phòng")}
              </button>
            </form>

            {roomsLoading && <div role="status" aria-label={t("Đang tải…")} className="skeleton h-14 rounded-xl" />}
            {roomsError && (
              <p className="text-xs text-[var(--muted)]">
                {t("Phòng online cần kết nối máy chủ. Bạn có thể đấu với máy ngay lập tức.")}
              </p>
            )}
            {!roomsLoading && !roomsError && rooms.length === 0 && (
              <p className="text-xs text-[var(--muted)]">{t("Chưa có phòng nào đang mở.")}</p>
            )}
            {rooms.length > 0 && (
              <ul className="space-y-2">
                {rooms.map(room => (
                  <li key={room.id} className="space-y-2">
                    <Link to={`/games/tien-len/${room.id}`} className="tl-room-row">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-[var(--ink)]">{room.title}</p>
                        <p className="truncate text-xs text-[var(--muted)]">
                          {room.code} · {t("{0}/{1} người", room.players, room.capacity)}
                        </p>
                      </div>
                      <span className="text-xs font-semibold text-[var(--muted)]">
                        {room.status === "lobby" ? t("Đang chờ") : room.status === "playing" ? t("Đang chơi") : t("Đã xong")}
                      </span>
                    </Link>
                    <RoomChatButton room={room} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} title={t("Luật Tiến Lên Miền Nam")}>
        <TienLenRulesBody />
      </RulesDialog>
    </div>
  );
}

/** Serenity tabletop arena for Tiến Lên Miền Nam. */
function TienLenArena({
  title,
  code,
  backTo,
  state,
  me,
  canDriveBots,
  onCommitMove,
  onRematch,
  onCloseRoom,
  onExitLocal,
  share,
}: {
  title: string;
  code?: string | null;
  backTo: string;
  state: TienLenState;
  me: string;
  canDriveBots: boolean;
  onCommitMove(actorId: string, move: TienLenMove): Promise<void>;
  onRematch?: () => void;
  /** Host closes the room, or a guest leaves, once the match is over. */
  onCloseRoom?: () => Promise<boolean>;
  onExitLocal?: () => void;
  share?: { kind: CardGameKind; id: string; title: string; code: string };
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(readCardSoundPref);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [copied, setCopied] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState("");
  const confirm = useConfirm();

  const myPlayer = state.players.find(p => p.id === me);
  const activePlayer = state.players[state.turnIndex];
  const isMyTurn = !state.finished && activePlayer?.id === me;
  const opponents = state.players.filter(p => p.id !== me);

  // Canonical sort: 3♠ → 2♥
  const sortedHand = useMemo(
    () => (myPlayer ? sortCards(myPlayer.hand) : []),
    [myPlayer],
  );

  const legalPlays = useMemo(
    () => (myPlayer ? findLegalTienLenPlays(state, myPlayer.id) : []),
    [state, myPlayer],
  );
  const playableCardIds = useMemo(() => {
    const ids = new Set<string>();
    for (const combo of legalPlays) for (const card of combo.cards) ids.add(card.id);
    return ids;
  }, [legalPlays]);

  // Subtle sound cues on turn/chop/win updates
  useEffect(() => {
    const b = state.lastBanner;
    if (!b) return;
    if (b.tone === "chop") playCardSound("chop", soundOn);
    else if (b.tone === "win" || b.tone === "instant") playCardSound("win", soundOn);
    else if (b.tone === "pass") playCardSound("pass", soundOn);
    else if (isMyTurn) playCardSound("turn", soundOn);
    else playCardSound("play", soundOn);
  }, [state.lastBanner?.id, isMyTurn, soundOn]);

  // Clear invalid selected cards when hand changes
  const myHandKey = myPlayer?.hand.map(c => c.id).join(",") ?? "";
  useEffect(() => {
    setSelected(cur => cur.filter(id => myPlayer?.hand.some(c => c.id === id)));
    setFeedback("");
  }, [myHandKey]);

  // Bot turn driver
  useEffect(() => {
    if (!canDriveBots || state.finished || !activePlayer?.isBot) return;
    const timer = window.setTimeout(() => {
      const botMove = chooseTienLenBotMove(state, activePlayer.id);
      void onCommitMove(activePlayer.id, botMove).catch(() => undefined);
    }, 760);
    return () => window.clearTimeout(timer);
  }, [canDriveBots, state, activePlayer?.id, activePlayer?.isBot]);

  const selectedCards = useMemo(
    () => (myPlayer ? myPlayer.hand.filter(c => selected.includes(c.id)) : []),
    [myPlayer, selected],
  );
  const selectedCombo = useMemo(() => evaluateCombo(selectedCards), [selectedCards]);
  const playError = useMemo(
    () => (selected.length > 0 ? validateTienLenMove(state, me, { type: "play", cardIds: selected }) : null),
    [state, me, selected],
  );
  const canPlaySelected = selected.length > 0 && playError === null;
  const isSelectedChop = !!(selectedCombo && state.table && isChopPlay(selectedCombo, state.table.combo));

  function toggleCard(id: string) {
    setFeedback("");
    setSelected(cur => cur.includes(id) ? cur.filter(item => item !== id) : [...cur, id]);
  }

  async function copyCode() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  }

  async function doPlay() {
    if (submitting || !canPlaySelected) {
      if (playError) setFeedback(playError);
      return;
    }
    setSubmitting(true);
    try {
      await onCommitMove(me, { type: "play", cardIds: selected });
      setSelected([]);
    } catch (cause) {
      setFeedback(errorMessage(cause, t("Chưa đánh được bài.")));
    } finally {
      setSubmitting(false);
    }
  }

  async function doPass() {
    if (submitting || !isMyTurn || !state.table) return;
    setSubmitting(true);
    try {
      await onCommitMove(me, { type: "pass" });
      setSelected([]);
    } catch (cause) {
      setFeedback(errorMessage(cause, t("Chưa bỏ lượt được.")));
    } finally {
      setSubmitting(false);
    }
  }

  async function doResign() {
    if (submitting || !myPlayer || myPlayer.resigned || myPlayer.finishRank !== null) return;
    setSubmitting(true);
    try {
      const ok = await confirm({
        title: t("Chịu thua?"),
        body: t("Bạn thua ván này. Ai còn lại thì đánh tiếp."),
        action: t("Chịu thua"),
      });
      if (!ok) return;
      await onCommitMove(me, { type: "resign" });
      setSelected([]);
    } catch (cause) {
      setFeedback(errorMessage(cause, t("Chưa chịu thua được.")));
    } finally {
      setSubmitting(false);
    }
  }

  const rankLabels = [t("Hạng 1"), t("Hạng 2"), t("Hạng 3"), t("Hạng 4")];

  return (
    <div className="tl-arena mx-auto flex max-w-3xl flex-col gap-3">
      {/* Sleek single-row header */}
      <header className="tl-topbar flex-wrap">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {onExitLocal ? (
            <button type="button" onClick={onExitLocal} className="tl-icon-btn" aria-label={t("Quay lại sảnh Tiến Lên")}>
              <ArrowLeft size={18} aria-hidden />
            </button>
          ) : (
            <Link to={backTo} className="tl-icon-btn" aria-label={t("Quay lại sảnh Tiến Lên")}>
              <ArrowLeft size={18} aria-hidden />
            </Link>
          )}
          <h1 className="truncate text-lg font-extrabold tracking-[-.02em] text-[var(--ink)]">{title}</h1>
          {code && (
            <button type="button" onClick={() => void copyCode()} className="tl-code-pill font-mono" aria-label={t("Sao chép mã phòng")}>
              <span>{code}</span>
              {copied ? <Check size={14} className="text-[var(--ok)]" aria-hidden /> : <Copy size={13} aria-hidden />}
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={() => setRulesOpen(true)} className="tl-icon-btn" aria-label={t("Luật chơi")}>
            <BookOpen size={17} aria-hidden />
          </button>
          <button
            type="button"
            aria-pressed={soundOn}
            onClick={() => { const next = !soundOn; setSoundOn(next); writeCardSoundPref(next); }}
            className="tl-icon-btn"
            aria-label={soundOn ? t("Tắt âm thanh") : t("Bật âm thanh")}
          >
            {soundOn ? <Volume2 size={17} aria-hidden /> : <VolumeX size={17} aria-hidden />}
          </button>
          {state.finished && onRematch && (
            <button type="button" onClick={onRematch} className="tl-icon-btn" aria-label={t("Ván mới")}>
              <RefreshCw size={16} aria-hidden />
            </button>
          )}
        </div>
      </header>
      {share && <RoomChatButton room={share} />}

      {/* Calm matte tabletop */}
      <section className="tl-table" aria-label={t("Bàn Tiến Lên Miền Nam")}>
        {/* Opponents row */}
        <div className="tl-opponents" data-count={opponents.length}>
          {opponents.map(p => {
            const active = !state.finished && activePlayer?.id === p.id;
            const finished = p.finishRank !== null;
            return (
              <div
                key={p.id}
                className="tl-seat"
                data-active={active}
                data-passed={p.passed}
                data-finished={finished}
              >
                <div className="tl-seat-avatar">
                  {p.isBot
                    ? <Bot size={16} aria-hidden />
                    : <Avatar name={p.name} src={p.avatarUrl} className="size-8 text-xs font-bold" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {active && <span className="tl-active-dot" aria-hidden />}
                    <p className="truncate text-xs font-bold text-[var(--ink)]">{p.name}</p>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
                      <CardStackIcon size={12} /> {p.hand.length}
                    </span>
                    {finished && <span className="font-semibold text-[var(--ok)]">{rankLabels[(p.finishRank ?? 1) - 1]}</span>}
                    {!finished && p.resigned && <span className="font-semibold text-[var(--danger)]">{t("Chịu thua")}</span>}
                    {!finished && !p.resigned && p.passed && <span>{t("Bỏ lượt")}</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Quiet 1-line status pill */}
        {state.lastBanner && !state.finished && (
          <div className="flex justify-center">
            <p className="tl-status-pill" data-tone={state.lastBanner.tone} role="status" aria-live="polite">
              <span>{state.lastBanner.title}</span>
              <span className="text-[var(--muted)]"> · {state.lastBanner.detail}</span>
            </p>
          </div>
        )}

        {/* Open center play area */}
        <div className="tl-center">
          {state.finished ? (
            <div className="tl-podium w-full max-w-md space-y-3 text-center">
              <div className="inline-grid size-11 place-items-center rounded-full bg-[var(--ok-bg)] text-[var(--ok)]">
                <Trophy size={22} aria-hidden />
              </div>
              <h2 className="text-xl font-black text-[var(--ink)]">{t("{0} Về Nhất!", state.winnerName ?? "")}</h2>
              {state.instantWinReason && (
                <p className="text-sm font-semibold text-[var(--ok)]">{state.instantWinReason}</p>
              )}
              <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] text-left">
                {state.finishOrder.map((id, idx) => {
                  const p = state.players.find(item => item.id === id);
                  if (!p) return null;
                  return (
                    <li key={id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm">
                      <span className="font-semibold text-[var(--ink)]">{rankLabels[idx] ?? `#${idx + 1}`} · {p.name}</span>
                      <span className="flex flex-wrap items-center gap-2 text-xs">
                        {p.penalties.map(pen => <span key={pen} className="font-semibold text-[var(--danger)]">{pen}</span>)}
                        {p.hand.length > 0 && <span className="text-[var(--muted)]">{t("Còn {0} lá", p.hand.length)}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {onRematch && (
                <button type="button" onClick={onRematch} disabled={closing} className="tl-btn-primary min-h-12 w-full">
                  <RefreshCw size={17} aria-hidden /> {t("Chơi ván mới")}
                </button>
              )}
              {onCloseRoom && (
                <button
                  type="button"
                  disabled={closing}
                  onClick={() => {
                    setClosing(true);
                    setCloseError("");
                    void onCloseRoom()
                      .then(closed => { if (!closed) setClosing(false); })
                      .catch(cause => {
                        setClosing(false);
                        setCloseError(errorMessage(cause, t("Thao tác chưa thành công.")));
                      });
                  }}
                  className="tl-btn-outline min-h-12 w-full text-[var(--danger)]"
                >
                  <X size={17} aria-hidden /> {onRematch ? t("Hủy phòng") : t("Rời bàn")}
                </button>
              )}
              {closeError && <p role="alert" className="text-sm font-semibold text-[var(--danger)]">{closeError}</p>}
            </div>
          ) : state.table ? (
            <div className="flex flex-col items-center gap-2">
              <div key={`${state.table.byId}-${state.table.combo.cards.map(c => c.id).join("-")}`} className="cg-played-row">
                {state.table.combo.cards.map(card => <PlayingCardSvg key={card.id} card={card} size="md" />)}
              </div>
              <p className="text-xs font-semibold text-[var(--muted)]">
                {state.table.byName} · {comboTitle(state.table.combo)}
                {state.chopCount > 0 && <span className="ml-2 text-[var(--danger)]">{t("Chặt x{0}", state.chopCount)}</span>}
              </p>
            </div>
          ) : (
            <p className="text-center text-sm font-medium text-[var(--muted)]">
              {state.isFirstMove && state.options.requireThreeSpades
                ? t("Lượt đầu tiên phải kẹp lá 3♠.")
                : t("Vòng mới — Đánh tự do!")}
            </p>
          )}
        </div>
      </section>

      {/* Player Hand & Clean 2-Button Action Dock */}
      {myPlayer && !state.finished && (
        <section className="tl-hand-dock" data-my-turn={isMyTurn} aria-label={t("Bài trên tay bạn")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="tl-turn-dot" data-active={isMyTurn} aria-hidden />
              <span className="truncate text-sm font-bold text-[var(--ink)]">
                {isMyTurn ? t("Tới lượt bạn") : myPlayer.passed ? t("Bạn đã bỏ lượt") : t("Chờ {0}…", activePlayer?.name ?? "")}
              </span>
              <span className="shrink-0 text-xs font-medium text-[var(--muted)]">
                · {t("Còn {0} lá", myPlayer.hand.length)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {feedback ? (
                <span role="alert" className="text-xs font-semibold text-[var(--danger)]">{feedback}</span>
              ) : selected.length > 0 ? (
                <span className="text-xs font-semibold text-[var(--muted)]">
                  {selectedCombo ? comboTitle(selectedCombo) : t("Tổ hợp chưa hợp lệ")}
                </span>
              ) : null}
              {selected.length > 0 && (
                <button type="button" onClick={() => setSelected([])} className="tl-clear-btn">
                  <X size={15} aria-hidden /> {t("Bỏ chọn")}
                </button>
              )}
            </div>
          </div>

          <div className="tl-hand-scroll" style={{ ["--overlap" as string]: sortedHand.length > 7 ? "-1.95rem" : "-1.5rem" }}>
            {sortedHand.map(card => {
              const isSelected = selected.includes(card.id);
              const playable = !isMyTurn || playableCardIds.has(card.id) || isSelected;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => toggleCard(card.id)}
                  data-selected={isSelected}
                  data-playable={isMyTurn ? playable : undefined}
                  aria-pressed={isSelected}
                  aria-label={cardLabel(card)}
                  className="tl-card-btn"
                >
                  <PlayingCardSvg card={card} size="md" />
                </button>
              );
            })}
          </div>

          {myPlayer.resigned ? (
            <p className="text-sm font-semibold text-[var(--danger)]">{t("Bạn đã chịu thua. Ván vẫn tiếp tục.")}</p>
          ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void doResign()}
              className="tl-btn-outline min-h-12 px-4 text-[var(--danger)]"
            >
              <Flag size={17} aria-hidden /> {t("Chịu thua")}
            </button>
            <button
              type="button"
              disabled={!isMyTurn || !state.table || submitting}
              onClick={() => void doPass()}
              className="tl-btn-outline min-h-12 px-5"
            >
              <SkipForward size={17} aria-hidden /> {t("Bỏ lượt")}
            </button>
            <button
              type="button"
              disabled={!canPlaySelected || submitting}
              onClick={() => void doPlay()}
              className="tl-btn-primary min-h-12 flex-1"
            >
              <Send size={17} aria-hidden />
              <span>
                {isSelectedChop
                  ? t("Chặt ngay")
                  : selectedCombo && canPlaySelected
                    ? t("Đánh {0}", comboTitle(selectedCombo))
                    : t("Đánh bài")}
              </span>
            </button>
          </div>
          )}
        </section>
      )}

      <RulesDialog open={rulesOpen} onOpenChange={setRulesOpen} title={t("Luật Tiến Lên Miền Nam")}>
        <TienLenRulesBody />
      </RulesDialog>
    </div>
  );
}
