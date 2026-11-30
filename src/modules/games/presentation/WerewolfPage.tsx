import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, CloudFog, Copy, Crown, Eye, EyeOff, FastForward,
  FlaskConical, Ghost, Lock, LogOut, Megaphone, MessageCircle, Moon, PawPrint, Play, Repeat2, ScrollText, Send,
  Shield, Skull, Sparkles, Sun, UserPlus, Users, Volume2, VolumeX, Vote, X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useUserId } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { MoreMenu } from "../../../kernel/ui/MoreMenu";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { ShareToChatButton } from "../../chat";
import {
  allRoles, eventLine, isWolf, minPlayers, phaseTitle, readableChannels, roleInfo, rolesFor,
  secondsLeft, seerInsights, sideName, speakChannel, taskOf, taskPrompt, tally,
  type ActionKind, type Channel, type GameState, type Player, type Role, type RoleCounts, type Task,
} from "../domain/Werewolf";
import { LobbySetup, startProblem } from "./LobbySetup";
import { ModeratorPanel } from "./ModeratorPanel";
import { PhaseIcon, RoleIcon } from "./RoleIcon";
import { TargetSheet } from "./TargetSheet";
import "./errors";
import { useWerewolf } from "../repository";
import "./werewolf.css";
import { getSharedAudioContext } from "./cardAudio";
import { gamesKey, useGame } from "./useWerewolf";

const channelName = (channel: Channel) => channel === "wolves" ? t("Bầy sói") : channel === "dead" ? t("Hồn ma") : t("Cả làng");

/** Gentle synthesized Web Audio chime on phase change; reuses a single unlocked AudioContext. */
function playChime(phase: GameState["status"]) {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = phase === "night" ? 392 : phase === "day" ? 587.33 : 523.25;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.29);
  } catch {
    // Ignore autoplay or unsupported Web Audio restrictions.
  }
}

function readSoundPref(): boolean {
  try { return window.localStorage.getItem("werewolf:sound") !== "off"; } catch { return true; }
}

/** Isolated 1-second phase countdown + auto-advance trigger so `Table` never re-renders twice a second. */
function PhaseTimer({ state, skew, onExpire }: { state: GameState; skew: number; onExpire(): void }) {
  const [now, setNow] = useState(() => Date.now());
  const running = state.status === "night" || state.status === "day";
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const expiredKey = useRef("");
  const phaseKey = `${state.status}:${state.round}`;

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        timer = window.setInterval(() => setNow(Date.now()), 1_000);
      }
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else { setNow(Date.now()); start(); }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [running, phaseKey]);

  const left = secondsLeft(state, now, skew);
  useEffect(() => {
    if (left !== 0 || expiredKey.current === phaseKey) return;
    expiredKey.current = phaseKey;
    onExpireRef.current();
  }, [left, phaseKey]);

  if (left === null) return null;
  const total = state.status === "night" ? state.nightSeconds : state.daySeconds;
  const share = Math.min(1, left / total);
  return <div className="werewolf-timer" role="timer" aria-label={t("Còn {0} giây", left)} style={{ "--share": share } as CSSProperties} data-low={left <= 10 || undefined}>
    <span>{left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : left}</span>
  </div>;
}

/** Whether the current player still needs to make a choice this turn. */
function isActionNeeded(task: Task): boolean {
  switch (task.kind) {
    case "bite": case "guard": case "see": return !task.chosen;
    case "vote": return task.chosen === undefined;
    case "witch": return !task.done && task.wolvesDone;
    default: return false;
  }
}

/** Ma sói: the stage of the night or the day, what to do now, the players, the talk and the log. */
export function WerewolfPage() {
  const { gameId = "" } = useParams();
  const me = useUserId();
  const game = useGame(gameId);
  const state = game.data;
  if (game.isPending) return <div role="status" aria-label={t("Đang tải…")} className="space-y-3"><div className="skeleton h-40" /><div className="skeleton h-56" /></div>;
  if (!state) return <div className="mx-auto max-w-md space-y-3 rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
    <CloudFog size={40} aria-hidden className="mx-auto text-[var(--muted)]" />
    <p role="alert" className="font-semibold">{errorMessage(game.error, t("Không mở được ván này."))}</p>
    <Link to="/games/werewolf" className="pressable inline-flex min-h-11 items-center rounded-xl bg-[var(--soft)] px-3 font-semibold">{t("Về danh sách ván")}</Link>
  </div>;
  return <Table state={state} me={me} serverAt={game.dataUpdatedAt} />;
}

function Table({ state, me, serverAt }: { state: GameState; me: string; serverAt: number }) {
  const games = useWerewolf();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { run, pending, error } = useAction(gamesKey, { settle: "mutation" });
  const playing = state.status === "night" || state.status === "day";
  const [deckOpen, setDeckOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(readSoundPref);
  // The server's clock minus the phone's, when it answered: the countdown follows the server.
  const skew = useMemo(() => Date.parse(state.serverNow) - serverAt, [state.serverNow, serverAt]);
  const byId = useMemo(() => new Map(state.players.map(player => [player.userId, player])), [state.players]);
  const seenMap = useMemo(() => seerInsights(state.events), [state.events]);
  const mine = byId.get(me);
  const host = state.hostId === me;
  const task = useMemo(() => taskOf(state, me), [state, me]);
  const phaseKey = `${state.status}:${state.round}`;

  // Play gentle chime on phase changes when sound is enabled.
  const prevPhase = useRef(phaseKey);
  useEffect(() => {
    if (prevPhase.current === phaseKey) return;
    prevPhase.current = phaseKey;
    if (soundOn && !document.hidden) playChime(state.status);
  }, [phaseKey, soundOn, state.status]);

  const toggleSound = () => {
    setSoundOn(on => {
      const next = !on;
      try { window.localStorage.setItem("werewolf:sound", next ? "on" : "off"); } catch { /* ignore */ }
      if (next) playChime(state.status);
      return next;
    });
  };

  const expire = useCallback(() => { void games.tick(state.id).catch(() => undefined); }, [games, state.id]);
  const act = useCallback((kind: ActionKind, target: string | null) => run(() => games.act(state.id, kind, target)), [games, run, state.id]);
  const kick = useCallback((userId: string) => run(() => games.kick(state.id, userId)), [games, run, state.id]);
  const leave = async () => {
    const ok = state.status === "lobby" || await (state.isModerator
      ? confirm({ title: t("Rời ván?"), body: t("Bạn là quản trò: ván sẽ dừng lại cho cả bàn."), action: t("Rời ván") })
      : confirm({ title: t("Bỏ cuộc?"), body: t("Bạn sẽ ra khỏi ván như người đã chết, và vai của bạn được lộ cho mọi người."), action: t("Bỏ cuộc") }));
    if (ok) run(() => games.leave(state.id), () => { if (state.status === "lobby" || state.isModerator) navigate("/games/werewolf"); });
  };

  const activeDeck = useMemo<RoleCounts>(() => {
    if (state.roles) return state.roles;
    const counts: RoleCounts = {};
    for (const role of rolesFor(Math.max(state.players.length, minPlayers))) counts[role] = (counts[role] ?? 0) + 1;
    return counts;
  }, [state.roles, state.players.length]);

  return <div className="werewolf" data-phase={state.status}>
    <PhaseCurtain state={state} byId={byId} />
    <div className="mb-3 flex items-center justify-between gap-2">
      <Link to="/games/werewolf" className="inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--soft)]"><ArrowLeft size={17} /> {t("Các ván Ma sói")}</Link>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => setDeckOpen(true)} className="werewolf-toolbar-btn" aria-label={t("Xem bộ bài trong ván")}>
          <BookOpen size={16} aria-hidden /> <span className="hidden sm:inline">{t("Bộ bài")}</span>
        </button>
        <button type="button" onClick={toggleSound} aria-pressed={soundOn} className="werewolf-toolbar-btn"
          aria-label={soundOn ? t("Tắt âm báo chuyển lượt") : t("Bật âm báo chuyển lượt")}>
          {soundOn ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
        </button>
        {/* What a player rarely needs is behind "…", so the table stays the card, the task and the people. */}
        {playing && (mine?.alive || state.isModerator || (host && state.mode === "auto")) && <MoreMenu label={t("Thao tác khác trong ván")}>
          {host && state.mode === "auto" && <button type="button" disabled={pending} onClick={async () => { if (await confirm({ title: state.status === "night" ? t("Kết thúc đêm ngay?") : t("Kết thúc ngày ngay?"), body: t("Những ai chưa chọn sẽ bị bỏ qua lượt này."), action: t("Chuyển ngay"), danger: false })) run(() => games.tick(state.id, true)); }}>
            <FastForward size={16} /> {state.status === "night" ? t("Kết thúc đêm ngay") : t("Kết thúc ngày ngay")}</button>}
          {mine?.alive && !state.isModerator && <button type="button" disabled={pending} className="text-[var(--danger)]" onClick={() => void leave()}><LogOut size={16} /> {t("Bỏ cuộc")}</button>}
          {state.isModerator && <button type="button" disabled={pending} className="text-[var(--danger)]" onClick={() => void leave()}><LogOut size={16} /> {t("Rời ván")}</button>}
        </MoreMenu>}
      </div>
    </div>

    <Stage state={state} skew={skew} onExpire={expire} task={task} />
    {playing && <LatestNews state={state} byId={byId} />}

    {error && <p role="alert" className="mt-3 rounded-xl bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}

    <div className="werewolf-grid mt-4">
      <div className="space-y-4">
        {state.me && playing && <RoleCard state={state} me={me} />}
        {state.status === "lobby" && <Lobby state={state} me={me} host={host} pending={pending} onJoin={() => run(() => games.join(state.id))} onStart={() => run(() => games.start(state.id))} onLeave={() => void leave()} />}
        {state.status === "lobby" && <LobbySetup state={state} me={me} host={host} pending={pending}
          onConfigure={(mode, roles, night, day) => run(() => games.configure(state.id, mode, roles, night, day))} onModerator={userId => run(() => games.setModerator(state.id, userId))} />}
        {state.status !== "lobby" && (state.isModerator && playing
          ? <ModeratorPanel state={state} pending={pending} onModerate={(action, target, text) => run(() => games.moderate(state.id, action, target, text))} />
          : <TaskPanel state={state} task={task} byId={byId} seenMap={seenMap} pending={pending} onAct={act} />)}
        {!(state.isModerator && playing) && <Players state={state} me={me} task={task} seenMap={seenMap} pending={pending} host={host} onAct={act} onKick={kick} />}
        {/* The choice of a turn rises above the table; the seats above still work for those who prefer them. */}
        {playing && !state.isModerator && !!state.me?.alive && <TargetSheet task={task} turnKey={phaseKey} pending={pending} onAct={act} />}
        {state.status === "ended" && (state.nextGameId
          ? <Link to={`/games/werewolf/${state.nextGameId}`} className="werewolf-next pressable"><Repeat2 size={18} aria-hidden /> <span className="flex-1">{t("Ván tiếp theo đã mở với cả bàn")}</span> <ArrowRight size={18} aria-hidden /></Link>
          : (host || state.isModerator)
            ? <Button className="w-full" disabled={pending} onClick={() => run(() => games.rematch(state.id), id => navigate(`/games/werewolf/${id}`))}><Repeat2 size={17} /> {t("Chơi ván tiếp với bàn này")}</Button>
            : <Button variant="ghost" className="w-full" disabled={pending} onClick={() => run(() => games.create(null, state.nightSeconds, state.daySeconds), id => navigate(`/games/werewolf/${id}`))}><Play size={17} /> {t("Mở ván mới")}</Button>)}
      </div>
      <div className="space-y-4">
        {/* A table that plays together talks aloud: for its players the box starts folded. */}
        <GameChat state={state} me={me} folded={state.mode === "moderated" && !state.isModerator && state.status !== "ended"} />
        <GameLog state={state} byId={byId} />
      </div>
    </div>

    <DialogPanel open={deckOpen} onOpenChange={setDeckOpen} title={t("Bộ bài trong ván")} description={t("Danh sách các vai và chức năng áp dụng cho bàn này.")} size="sm">
      <ul className="space-y-2">
        {allRoles.filter(role => (activeDeck[role] ?? 0) > 0).map(role => {
          const info = roleInfo(role);
          const count = activeDeck[role] ?? 0;
          return <li key={role} className="flex items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
            <RoleIcon role={role} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <b>{info.name}</b>
                <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-black tabular-nums">×{count}</span>
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-[var(--muted)]">{info.power}</span>
            </span>
          </li>;
        })}
      </ul>
    </DialogPanel>
  </div>;
}

/** The top of the game: night or day, live HUD badges, and the time left as a ring that empties. */
function Stage({ state, skew, onExpire, task }: { state: GameState; skew: number; onExpire(): void; task: Task }) {
  const playing = state.status === "night" || state.status === "day";
  const needsAction = isActionNeeded(task);

  // Only what the player needs at a glance: the phase is the title, the living are counted, and a turn is called out.
  const yourTurn = playing && !state.isModerator && !!state.me?.alive && needsAction;

  return <section aria-label={t("Ván đang chơi")} className="werewolf-stage" data-winner={state.status === "ended" ? state.winner ?? undefined : undefined} key={`${state.status}:${state.round}`}>
    <div className="flex items-center gap-4">
      <PhaseIcon status={state.status} winner={state.winner} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[var(--muted)]">{state.title}</p>
        <h1 className="text-3xl font-black tracking-[-.03em]">{phaseTitle(state)}</h1>
        {state.status === "lobby" && <p className="text-sm text-[var(--muted)]">{t("{0}/{1} người · cần ít nhất {2}", state.players.length, state.capacity, minPlayers)}</p>}
        {yourTurn && <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-bold">
          <span className="ww-hud-pill" data-tone="action"><Sparkles size={12} aria-hidden />{t("Đến lượt bạn!")}</span>
        </div>}
      </div>
      <PhaseTimer state={state} skew={skew} onExpire={onExpire} />
    </div>
  </section>;
}

/** Persistent compact banner showing the latest round outcome or moderator announcement so players never miss who died. */
function LatestNews({ state, byId }: { state: GameState; byId: ReadonlyMap<string, Player> }) {
  const recent = state.events
    .filter(event => !event.private && (event.kind === "died" || event.kind === "lynched" || event.kind === "quiet_night" || event.kind === "no_lynch" || event.kind === "eliminated" || event.kind === "revived" || event.kind === "announce"))
    .slice(-2);
  if (recent.length === 0) return null;
  const who = (id: unknown) => byId.get(String(id ?? ""))?.name ?? t("Một người");
  const roleLabel = (r: unknown) => typeof r === "string" ? roleInfo(r as Role).name : "";

  return <section aria-label={t("Diễn biến mới nhất")} className="werewolf-news mt-3">
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-black uppercase tracking-wide text-[var(--brand-ink)]">
      <Megaphone size={14} aria-hidden /> {t("Tin mới")}
    </span>
    <ul className="min-w-0 flex-1 space-y-1 text-sm font-semibold">
      {recent.map(event => {
        let text = "";
        if (event.kind === "died" || event.kind === "eliminated") text = t("{0} đã bị loại ({1})", who(event.payload.user_id), roleLabel(event.payload.role));
        else if (event.kind === "lynched") text = t("{0} bị treo cổ ({1} phiếu · {2})", who(event.payload.user_id), Number(event.payload.votes ?? 0), roleLabel(event.payload.role));
        else if (event.kind === "quiet_night") text = t("Đêm {0} yên bình, không ai chết", event.round);
        else if (event.kind === "no_lynch") text = t("Ngày {0}: không ai bị treo cổ", event.round);
        else if (event.kind === "revived") text = t("{0} được cho sống lại", who(event.payload.user_id));
        else if (event.kind === "announce") text = String(event.payload.text ?? "");
        return <li key={event.id} className="truncate">{text}</li>;
      })}
    </ul>
  </section>;
}

/**
 * The person's role as a card: face down until they tap it, turned over with a flip, and down again with
 * another tap (a phone on a table is seen by others). Large enough to read at arm's length.
 */
const RoleCard = memo(function RoleCard({ state, me }: { state: GameState; me: string }) {
  const [shown, setShown] = useState(false);
  const role = state.me?.role;
  if (!role) return null;
  const info = roleInfo(role);
  const mates = isWolf(role) ? state.players.filter(player => isWolf(player.role) && player.userId !== me) : [];
  return <button type="button" aria-pressed={shown} onClick={() => setShown(!shown)} className="werewolf-card" data-shown={shown || undefined} data-side={info.side}
    aria-label={shown ? t("Vai của bạn: {0}. Chạm để úp lại.", info.name) : t("Chạm để xem vai của bạn")}>
    <span className="werewolf-card-inner">
      <span className="werewolf-card-face werewolf-card-back">
        <EyeOff size={34} aria-hidden />
        <b className="text-lg">{t("Chạm để xem vai")}</b>
        <span className="text-sm opacity-80">{t("Che màn hình khỏi người bên cạnh nhé")}</span>
      </span>
      <span className="werewolf-card-face werewolf-card-front">
        <RoleIcon role={role} size="lg" />
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-xs font-bold uppercase tracking-wide opacity-75">{t("Bạn là · phe {0}", sideName(info.side))}</span>
          <b className="block text-2xl leading-tight">{info.name}</b>
          <span className="mt-0.5 block text-sm leading-5 opacity-90">{info.power}</span>
          {mates.length > 0 && <span className="mt-1 block text-sm font-bold">{t("Bầy: {0}", mates.map(mate => mate.name).join(", "))}</span>}
        </span>
      </span>
    </span>
  </button>;
});

function Lobby({ state, me, host, pending, onJoin, onStart, onLeave }: {
  state: GameState; me: string; host: boolean; pending: boolean; onJoin(): void; onStart(): void; onLeave(): void;
}) {
  const [copied, setCopied] = useState(false);
  const joined = state.players.some(player => player.userId === me);
  const master = state.moderatorId === me;
  const count = state.players.length;
  const full = count >= state.capacity;
  const blocked = startProblem(state);
  // The room code is what people at the table type; a link is the fallback of an old server.
  const invite = state.code ?? `${window.location.origin}/games/werewolf/${state.id}`;

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(invite);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be restricted in some contexts.
    }
  };

  return <section aria-label={t("Phòng chờ")} className="werewolf-panel space-y-3">
    {state.code && <div className="werewolf-room-code">
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{t("Mã phòng")}</span>
        <b className="block font-mono text-2xl tracking-[.12em]" aria-label={t("Mã phòng {0}", state.code.split("").join(" "))}>{state.code}</b>
      </span>
      <Button variant="ghost" onClick={() => void copyInvite()} aria-label={copied ? t("Đã chép mã") : t("Chép mã phòng")}>
        {copied ? <Check size={17} /> : <Copy size={17} />} <span className="hidden sm:inline">{copied ? t("Đã chép") : t("Chép mã")}</span>
      </Button>
    </div>}
    <p className="text-sm leading-6">{master ? t("Bạn là quản trò của ván này. Chủ phòng bắt đầu khi đủ người.")
      : joined ? host ? t("Bạn là chủ phòng. Gửi mã cho mọi người, đủ người thì bấm Bắt đầu.") : t("Bạn đã vào ván. Chờ chủ phòng bắt đầu nhé.")
      : t("Ván đang chờ người. Vào để được chia vai khi ván bắt đầu.")}</p>
    <div className="flex flex-wrap gap-2">
      {!joined && !master && <Button disabled={pending || full} onClick={onJoin}><UserPlus size={17} /> {full ? t("Ván đã đủ người") : t("Vào ván")}</Button>}
      {host && <Button disabled={pending || !!blocked} onClick={onStart}><Play size={17} /> {t("Bắt đầu")}</Button>}
      <ShareToChatButton stay path={`/games/werewolf/${state.id}`} title={state.code ? t("Ma sói · {0} · mã {1}", state.title, state.code) : t("Ma sói · {0}", state.title)} />
      {!state.code && <Button variant="ghost" onClick={() => void copyInvite()}>
        {copied ? <><Check size={16} /> {t("Đã chép link")}</> : <><Copy size={16} /> {t("Chép link mời")}</>}
      </Button>}
      {(joined || master) && <Button variant="ghost" disabled={pending} onClick={onLeave}><LogOut size={16} /> {t("Rời phòng")}</Button>}
    </div>
    {host && blocked && <p className="rounded-xl bg-[var(--warn-bg)] px-3 py-2 text-sm font-semibold text-[var(--warn)]">{blocked}</p>}
  </section>;
}

/** What the person does now, in words, with the buttons that are not a choice of a player. */
function TaskPanel({ state, task, byId, seenMap, pending, onAct }: {
  state: GameState; task: Task; byId: ReadonlyMap<string, Player>; seenMap: ReadonlyMap<string, boolean>;
  pending: boolean; onAct(kind: ActionKind, target: string | null): void;
}) {
  if (state.status === "ended") {
    const side = state.winner ?? "village";
    return <section aria-label={t("Kết quả")} className="werewolf-panel werewolf-win" data-side={side}>
      <span className="inline-flex"><PhaseIcon status="ended" winner={side} size="lg" /></span>
      <h2 className="mt-1 text-2xl font-black">{side === "none" ? t("Ván đã kết thúc") : t("{0} thắng!", sideName(side))}</h2>
      <p className="mt-1 text-sm">{t("Mọi vai đã được lật. Xem lại nhật ký và những gì bầy sói đã bàn.")}</p>
    </section>;
  }
  if (!state.me) return <section className="werewolf-panel"><p className="text-sm">{t("Bạn đang xem ván này. Ván sau nhớ vào sớm nhé!")}</p></section>;

  // Asleep: the title already says it is night, there is nothing to do and nothing to read.
  if (task.kind === "sleep") return null;
  const chosen = "chosen" in task && task.chosen ? byId.get(task.chosen)?.name : undefined;
  const active = isActionNeeded(task);
  const TaskIcon = task.kind === "bite" ? PawPrint : task.kind === "guard" ? Shield : task.kind === "see" ? Eye
    : task.kind === "witch" ? FlaskConical : task.kind === "vote" ? Vote : task.kind === "dead" ? Ghost : Moon;

  return <section aria-label={t("Lượt của bạn")} className="werewolf-panel werewolf-task space-y-3" data-task={task.kind} data-active={active || undefined}>
    <div className="flex items-start gap-3">
      <span className="ww-task-badge" data-active={active || undefined} aria-hidden><TaskIcon size={20} strokeWidth={2.25} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-base font-bold leading-6">{taskPrompt(task)}{task.kind === "witch" && !task.done && task.canPoison && task.wolvesDone ? ` ${t("Chạm một người để dùng bình độc.")}` : ""}</p>
        {chosen && task.kind !== "witch" && <p className="mt-1 text-sm font-semibold text-[var(--brand-ink)]">{task.kind === "vote" ? t("Phiếu của bạn: {0}", chosen) : task.kind === "see" ? t("Bạn đã soi {0}.", chosen) : t("Bạn chọn: {0}", chosen)}</p>}
      </div>
    </div>

    {/* Wolf pack live coordination */}
    {task.kind === "bite" && state.pack && state.pack.length > 0 && <div className="flex flex-wrap gap-1.5 rounded-xl bg-[var(--soft)] p-2.5 text-xs font-semibold">
      <span className="text-[var(--muted)]">{t("Bầy đang chọn:")}</span>
      {state.pack.map(item => (
        <span key={item.userId} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-2 py-0.5">
          {byId.get(item.userId)?.name} → <b>{item.targetId ? byId.get(item.targetId)?.name : t("chưa chọn")}</b>
        </span>
      ))}
    </div>}

    {/* Guard reminder of previous night */}
    {task.kind === "guard" && state.me.lastGuarded && <p className="rounded-xl bg-[var(--soft)] px-3 py-2 text-xs font-semibold text-[var(--muted)]">
      {t("Đêm trước bạn đã che chở {0} (không thể chọn liên tiếp).", byId.get(state.me.lastGuarded)?.name ?? "")}
    </p>}

    {/* Witch potion inventory + action buttons */}
    {task.kind === "witch" && <div className="flex flex-wrap gap-2 text-xs font-bold">
      <span className={`rounded-full px-2.5 py-1 ${state.me.healUsed ? "bg-[var(--soft)] text-[var(--muted)] line-through" : "bg-[var(--ok-bg)] text-[var(--ok)]"}`}>
        {t("Bình cứu: {0}", state.me.healUsed ? t("Đã dùng") : t("Còn"))}
      </span>
      <span className={`rounded-full px-2.5 py-1 ${state.me.poisonUsed ? "bg-[var(--soft)] text-[var(--muted)] line-through" : "bg-[var(--danger-bg)] text-[var(--danger)]"}`}>
        {t("Bình độc: {0}", state.me.poisonUsed ? t("Đã dùng") : t("Còn"))}
      </span>
    </div>}

    {/* Seer accumulated inspection results right inside the panel */}
    {state.me.role === "seer" && seenMap.size > 0 && <div className="space-y-1.5 rounded-xl bg-[var(--soft)] p-2.5">
      <p className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{t("Kết quả đã soi")}</p>
      <div className="flex flex-wrap gap-1.5">
        {[...seenMap].map(([uid, wolf]) => (
          <span key={uid} className={`inline-flex items-center gap-1 rounded-full border-2 px-2.5 py-0.5 text-xs font-bold ${wolf ? "border-[var(--brand)] bg-[var(--danger-bg)] text-[var(--danger)]" : "border-[var(--ok)] bg-[var(--ok-bg)] text-[var(--ok)]"}`}>
            {byId.get(uid)?.name ?? t("Một người")}: {wolf ? t("Ma sói!") : t("Không phải sói")}
          </span>
        ))}
      </div>
    </div>}

    {task.kind === "vote" && <Button variant={task.chosen === null ? "secondary" : "ghost"} disabled={pending} aria-pressed={task.chosen === null} onClick={() => onAct("vote", null)}>{t("Không treo cổ ai")}</Button>}
    {task.kind === "witch" && !task.done && task.wolvesDone && <div className="flex flex-wrap gap-2">
      {task.canHeal && task.victim && <Button disabled={pending} onClick={() => onAct("heal", task.victim!.userId)}><FlaskConical size={17} /> {t("Cứu {0}", task.victim.name)}</Button>}
      <Button variant="ghost" disabled={pending} onClick={() => onAct("skip_potion", null)}>{t("Không dùng bình nào")}</Button>
    </div>}
  </section>;
}

/** The players, around the table. In a turn that asks for someone, a tap chooses them. */
const Players = memo(function Players({ state, me, task, seenMap, pending, host, onAct, onKick }: {
  state: GameState; me: string; task: Task; seenMap: ReadonlyMap<string, boolean>; pending: boolean; host: boolean;
  onAct(kind: ActionKind, target: string | null): void; onKick(userId: string): void;
}) {
  const confirm = useConfirm();
  const byId = useMemo(() => new Map(state.players.map(player => [player.userId, player])), [state.players]);
  const counts = tally(state.votes);
  const bites = new Map<string, number>();
  for (const bite of state.pack ?? []) if (bite.targetId) bites.set(bite.targetId, (bites.get(bite.targetId) ?? 0) + 1);
  const pickable = "targets" in task && (task.kind !== "witch" ? task.kind !== "see" || !task.chosen : task.canPoison && !task.done);
  const targets = new Set("targets" in task ? task.targets.map(player => player.userId) : []);
  const chosen = "chosen" in task ? task.chosen : undefined;

  // Group day votes by target so players can see WHO voted for WHOM.
  const votersByTarget = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const v of state.votes ?? []) {
      const key = v.targetId ?? "";
      const list = map.get(key) ?? [];
      list.push(byId.get(v.voter)?.name ?? t("Một người"));
      map.set(key, list);
    }
    return [...map].sort((a, b) => b[1].length - a[1].length);
  }, [state.votes, byId]);

  async function pick(player: Player) {
    if (task.kind === "bite" || task.kind === "guard" || task.kind === "vote") return onAct(task.kind, player.userId);
    if (task.kind === "see" && await confirm({ title: t("Soi {0}?", player.name), body: t("Mỗi đêm bạn soi được một người."), action: t("Soi"), danger: false })) onAct("see", player.userId);
    if (task.kind === "witch" && await confirm({ title: t("Đầu độc {0}?", player.name), body: t("Bình độc chỉ dùng được một lần mỗi ván."), action: t("Đầu độc") })) onAct("poison", player.userId);
  }

  return <section aria-label={t("Người chơi")} className="werewolf-panel">
    <h2 className="mb-2.5 text-sm font-bold uppercase tracking-wide text-[var(--muted)]">
      {state.status === "lobby" ? t("Người chơi · {0}", state.players.length) : t("Còn sống · {0}/{1}", state.players.filter(player => player.alive).length, state.players.length)}
    </h2>
    <ul className="werewolf-seats">
      {/* The living first, in their seats; those out of the game after them. */}
      {[...state.players].sort((a, b) => Number(b.alive) - Number(a.alive)).map(player => {
        const can = pickable && targets.has(player.userId) && !pending;
        const votes = counts.get(player.userId) ?? 0;
        const info = player.role ? roleInfo(player.role) : null;
        const inspected = state.me?.role === "seer" ? seenMap.get(player.userId) : undefined;
        const blockedGuard = task.kind === "guard" && state.me?.lastGuarded === player.userId;
        const isChosen = chosen === player.userId;
        const label = [player.name, player.userId === me ? t("bạn") : "", !player.alive ? (player.left ? t("đã bỏ cuộc") : t("đã chết")) : "", info ? info.name : "", votes ? t("{0} phiếu", votes) : ""].filter(Boolean).join(" · ");
        const body = <>
          <span className="relative">
            <Avatar name={player.name} src={player.avatarUrl} className="werewolf-seat-face" />
            {!player.alive && <span className="werewolf-seat-dead" aria-hidden><Skull size={16} /></span>}
            {player.role && <span className="werewolf-seat-role"><RoleIcon role={player.role} size="xs" /></span>}
            {state.hostId === player.userId && <span className="werewolf-seat-host" aria-hidden><Crown size={11} /></span>}
            {isChosen && <span className="werewolf-seat-check" aria-hidden><Check size={12} strokeWidth={3} /></span>}
          </span>
          <span className="werewolf-seat-name">{player.userId === me ? t("Bạn") : player.name}</span>
          {inspected !== undefined && <span className="werewolf-seat-tag" data-wolf={inspected || undefined} aria-hidden>{inspected ? t("Sói") : t("Dân")}</span>}
          {blockedGuard && <span className="werewolf-seat-tag" aria-hidden>{t("Đêm trước")}</span>}
          {votes > 0 && <span className="werewolf-seat-count" aria-hidden key={votes}>{votes}</span>}
          {(bites.get(player.userId) ?? 0) > 0 && <span className="werewolf-seat-count" data-wolf aria-hidden><PawPrint size={11} className="inline align-[-1px]" />{bites.get(player.userId)}</span>}
        </>;
        return <li key={player.userId} className="relative">
          {can
            ? <button type="button" aria-label={label} aria-pressed={isChosen} onClick={() => void pick(player)} className="werewolf-seat" data-alive={player.alive} data-chosen={isChosen || undefined}>{body}</button>
            : <div aria-label={label} role="img" className="werewolf-seat" data-alive={player.alive} data-chosen={isChosen || undefined} data-idle>{body}</div>}
          {host && state.status === "lobby" && player.userId !== me && <button type="button" aria-label={t("Mời {0} ra khỏi phòng", player.name)} onClick={() => onKick(player.userId)} className="werewolf-kick"><X size={14} /></button>}
        </li>;
      })}
    </ul>
    {state.votes && state.votes.length > 0 && <div className="mt-3 space-y-1.5 border-t border-[var(--border)] pt-2.5">
      <p className="text-xs font-semibold text-[var(--muted)]">{t("{0}/{1} người đã bỏ phiếu · {2} phiếu trắng", state.votes.length, state.players.filter(player => player.alive).length, counts.get("") ?? 0)}</p>
      <ul className="flex flex-wrap gap-1.5 text-xs">
        {votersByTarget.map(([targetKey, voters]) => (
          <li key={targetKey || "nobody"} className="rounded-lg bg-[var(--soft)] px-2 py-1">
            <b>{targetKey ? (byId.get(targetKey)?.name ?? t("Một người")) : t("Phiếu trắng")}</b> ({voters.length}): <span className="text-[var(--muted)]">{voters.join(", ")}</span>
          </li>
        ))}
      </ul>
    </div>}
  </section>;
});

const quickPhrases = (status: GameState["status"], channel: Channel): string[] => {
  if (status === "lobby") return [t("Sẵn sàng rồi!"), t("Chờ thêm người nhé")];
  if (channel === "wolves") return [t("Cắn người này đi"), t("Đổi mục tiêu nhé"), t("Đồng ý!")];
  if (channel === "dead") return [t("Chúc phe dân thắng!"), t("Bất ngờ thật!")];
  if (status === "day") return [t("Mình là dân"), t("Bỏ qua lượt này"), t("Mình tin người này"), t("Ai là Tiên tri?")];
  return [];
};

/** The words of the game: the village, the wolves at night, the dead. Each person sees the channels they may read. */
/** The words of the game. `folded`: a table that plays together talks aloud, so the box starts closed. */
const GameChat = memo(function GameChat({ state, me, folded = false }: { state: GameState; me: string; folded?: boolean }) {
  const games = useWerewolf();
  const { run, pending, error } = useAction(gamesKey, { settle: "mutation" });
  const readable = readableChannels(state);
  const speak = speakChannel(state);
  const [chosen, setChosen] = useState<Channel>(speak ?? "village");
  // Track message counts seen per channel to show unread dot on inactive tabs.
  const [seenCounts, setSeenCounts] = useState<Partial<Record<Channel, number>>>({});
  // When the night or day changes, the box follows where the person may speak.
  useEffect(() => { if (speak) setChosen(speak); }, [speak]);
  const channel = readable.includes(chosen) ? chosen : "village";
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const lines = state.messages.filter(message => message.channel === channel);

  useEffect(() => {
    setSeenCounts(prev => (prev[channel] === lines.length ? prev : { ...prev, [channel]: lines.length }));
  }, [channel, lines.length]);

  useEffect(() => { const box = list.current; if (box) box.scrollTop = box.scrollHeight; }, [lines.length, channel]);

  const sendBody = (raw: string) => {
    const body = raw.trim();
    if (!body || speak !== channel) return;
    run(() => games.say(crypto.randomUUID(), state.id, channel, body));
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || speak !== channel) return;
    const body = text;
    setText("");
    sendBody(body);
  };

  const phrases = speak === channel ? quickPhrases(state.status, channel) : [];
  const why = channel === "village" && state.status === "night" ? t("Ban đêm cả làng đang ngủ.") : !state.me ? t("Chỉ người chơi mới nói được.") : t("Lúc này bạn chỉ đọc được kênh này.");

  const body = <>
    {readable.length > 1 && <div role="tablist" aria-label={t("Kênh")} className="mb-2 flex flex-wrap gap-2">
      {readable.map(item => {
        const count = state.messages.filter(m => m.channel === item).length;
        const unread = item !== channel && count > (seenCounts[item] ?? 0);
        return <button key={item} type="button" role="tab" aria-selected={item === channel} onClick={() => setChosen(item)} className="werewolf-channel">
          {item === "wolves" ? <PawPrint size={15} aria-hidden /> : item === "dead" ? <Ghost size={15} aria-hidden /> : <Users size={15} aria-hidden />}
          {channelName(item)}
          {unread && <span className="size-2 rounded-full bg-[var(--brand)]" aria-label={t("Có tin mới")} />}
        </button>;
      })}
    </div>}
    <div ref={list} className="werewolf-messages" aria-live="polite">
      {lines.length === 0 ? <p className="py-6 text-center text-sm opacity-80">{t("Chưa ai nói gì ở đây.")}</p>
        : lines.map(message => <p key={message.id} className="werewolf-line" data-mine={message.senderId === me || undefined}><b>{message.senderId === me ? t("Bạn") : message.senderName}</b> {message.body}</p>)}
    </div>
    {phrases.length > 0 && <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
      {phrases.map(phrase => (
        <button key={phrase} type="button" disabled={pending} onClick={() => sendBody(phrase)} className="werewolf-chip-btn shrink-0">
          {phrase}
        </button>
      ))}
    </div>}
    {speak === channel ? <form onSubmit={send} className="mt-2 flex items-end gap-2">
      <label className="sr-only" htmlFor="werewolf-say">{t("Nói với {0}", channelName(channel))}</label>
      <input id="werewolf-say" className="composer-field" maxLength={500} value={text} onChange={event => setText(event.target.value)} placeholder={t("Nói với {0}…", channelName(channel).toLocaleLowerCase())} autoComplete="off" enterKeyHint="send" />
      <button type="submit" className="send-button" aria-label={t("Gửi")} disabled={pending || !text.trim()}><Send size={18} /></button>
    </form> : <p className="mt-2 rounded-xl bg-[var(--soft)] p-2.5 text-sm text-[var(--muted)]">{why}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
  </>;
  if (folded) return <details className="werewolf-panel group" data-channel={channel}>
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-bold [&::-webkit-details-marker]:hidden">
      <MessageCircle size={17} aria-hidden /> <span className="flex-1">{t("Trò chuyện trong ván · {0}", state.messages.length)}</span>
      <ChevronDown size={18} aria-hidden className="transition-transform group-open:rotate-180" />
    </summary>
    <div className="mt-2">{body}</div>
  </details>;
  return <section aria-label={t("Trò chuyện trong ván")} className="werewolf-panel" data-channel={channel}>{body}</section>;
});

const GameLog = memo(function GameLog({ state, byId }: { state: GameState; byId: ReadonlyMap<string, Player> }) {
  const lines = state.events.flatMap(event => { const line = eventLine(event, byId); return line ? [{ event, line }] : []; });
  return <details className="werewolf-panel werewolf-log" open={state.status === "ended" || undefined}>
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-bold"><ScrollText size={17} aria-hidden /> {t("Nhật ký · {0}", lines.length)}</summary>
    <ol className="mt-2 space-y-1.5 text-sm">
      {lines.slice(-40).map(({ event, line }) => <li key={event.id} className="flex gap-2" data-kind={event.kind}>
        <span className="flex w-10 shrink-0 items-center gap-0.5 text-xs font-bold text-[var(--muted)]">{event.phase === "night" ? <><Moon size={12} aria-hidden />{event.round}</> : event.phase === "day" ? <><Sun size={12} aria-hidden />{event.round}</> : ""}</span>
        <span className="min-w-0 flex-1">{line}{event.private && <Lock size={12} aria-label={t("Chỉ bạn thấy")} className="ml-1 inline align-[-1px]" />}</span>
      </li>)}
    </ol>
  </details>;
});

/** A curtain over the screen for a moment when night falls or the day breaks, with who died. */
function PhaseCurtain({ state, byId }: { state: GameState; byId: ReadonlyMap<string, Player> }) {
  const key = `${state.status}:${state.round}`;
  const seen = useRef(key);
  const [shown, setShown] = useState<{ key: string; status: GameState["status"]; lines: string[] } | null>(null);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const fresh = state.events.filter(event => (event.kind === "died" || event.kind === "lynched" || event.kind === "quiet_night" || event.kind === "no_lynch" || event.kind === "ended") && !event.private).slice(-3);
    const lines = fresh.flatMap(event => { const line = eventLine(event, byId); return line ? [line] : []; });
    setShown({ key, status: state.status, lines });
    const timer = window.setTimeout(() => setShown(null), 2600);
    return () => window.clearTimeout(timer);
  }, [key]);
  if (!shown) return null;
  return <div className="werewolf-curtain" data-phase={shown.status} role="status" aria-live="polite" onClick={() => setShown(null)}>
    <PhaseIcon status={shown.status} winner={state.winner} size="lg" />
    <h2 className="mt-2 text-3xl font-black">{phaseTitle({ status: shown.status, round: state.round, winner: state.winner })}</h2>
    {shown.lines.map(line => <p key={line} className="mt-2 max-w-sm text-center text-base font-semibold">{line}</p>)}
  </div>;
}
