import { t } from "../../../kernel/i18n";

/**
 * Ma sói, as the app sees it. The server deals the roles, keeps the time and decides who dies
 * (migration 0097); this file only says what a person may know and do, from the state the server gave
 * them, and how to put what happened into words.
 */
export type Role = "wolf" | "alpha_wolf" | "seer" | "guard" | "witch" | "hunter" | "cupid" | "elder" | "idiot" | "villager";
/** Who runs the game: the server ("auto"), or a person, the game master ("moderated"). */
export type GameMode = "auto" | "moderated";
/** Every card the app can deal, in the order the host sees them. */
export const allRoles: readonly Role[] = ["wolf", "alpha_wolf", "seer", "guard", "witch", "hunter", "cupid", "elder", "idiot", "villager"];
/** The cards the server can run by itself, as game master. The others need a person to run the game. */
export const autoRoles: readonly Role[] = ["wolf", "seer", "guard", "witch", "villager"];
export const isWolf = (role: Role | null | undefined) => role === "wolf" || role === "alpha_wolf";
export type RoleCounts = Partial<Record<Role, number>>;
export type GameStatus = "lobby" | "night" | "day" | "ended";
export type Channel = "village" | "wolves" | "dead";
export type ActionKind = "bite" | "guard" | "see" | "heal" | "poison" | "skip_potion" | "vote";
export type Side = "village" | "wolves";
export type Winner = Side | "lovers" | "none";

export const minPlayers = 4;
export const maxPlayers = 16;
/** With chosen cards, a table can be larger. */
export const maxCards = 24;
/** Clock bounds enforced by the database (migration 0097). */
export const minNightSeconds = 20;
export const maxNightSeconds = 300;
export const minDaySeconds = 30;
export const maxDaySeconds = 600;
export type DeckPreset = "classic" | "dramatic" | "chaos";

export interface Player {
  userId: string;
  name: string;
  avatarUrl: string | null;
  seat: number;
  alive: boolean;
  /** Known to its holder, to a wolf about the wolves, for the dead, and to everyone at the end. */
  role: Role | null;
  diedRound: number | null;
  left: boolean;
  /** Only for the game master: the witch's potions and the guard's last choice. */
  healUsed?: boolean;
  poisonUsed?: boolean;
  lastGuarded?: string | null;
}

export interface GameEvent {
  id: number;
  round: number;
  phase: GameStatus;
  kind: string;
  payload: Record<string, unknown>;
  at: string;
  /** For this person only (what the seer learnt), or for the wolves. */
  private: boolean;
}

export interface GameMessage {
  id: string;
  senderId: string;
  senderName: string;
  channel: Channel;
  body: string;
  at: string;
}

export interface Me {
  role: Role | null;
  alive: boolean;
  healUsed: boolean;
  poisonUsed: boolean;
  lastGuarded: string | null;
  /** What this person chose in the current night or day, by kind; null is "nobody" or "no potion". */
  actions: Partial<Record<ActionKind, string | null>>;
}

export interface GameState {
  id: string;
  title: string;
  /** The room code people type to come in: "MS-K7Q2PX". Null from a server before 0105. */
  code: string | null;
  status: GameStatus;
  round: number;
  hostId: string;
  winner: Winner | null;
  mode: GameMode;
  /** The cards chosen by the host, or null for the usual dealing. */
  roles: RoleCounts | null;
  /** How many players the table takes. */
  capacity: number;
  /** The game that follows this one with the same table, once the host started it. */
  nextGameId: string | null;
  moderatorId: string | null;
  moderatorName: string | null;
  /** The person is this game's game master. */
  isModerator: boolean;
  /** For the game master: every choice made in the app this night or day. */
  choices: { actor: string; kind: ActionKind; targetId: string | null }[] | null;
  phaseEndsAt: string | null;
  nightSeconds: number;
  daySeconds: number;
  /** The server's clock when it answered, to count down by its time rather than the phone's. */
  serverNow: string;
  /** Null for someone who is only looking. */
  me: Me | null;
  players: Player[];
  /** For a wolf at night: which wolf chose whom. */
  pack: { userId: string; targetId: string | null }[] | null;
  /** For the witch at night: every wolf has chosen, and who would die. */
  wolvesDone: boolean | null;
  victim: string | null;
  /** By day: who voted for whom (null: for nobody). */
  votes: { voter: string; targetId: string | null }[] | null;
  events: GameEvent[];
  messages: GameMessage[];
}

export interface GameSummary {
  id: string;
  mode: GameMode;
  capacity: number;
  moderatorName: string | null;
  title: string;
  status: GameStatus;
  round: number;
  hostId: string;
  hostName: string;
  players: number;
  joined: boolean;
  createdAt: string;
  /** Who won, once it is over. Undefined from a server before 0105. */
  winner?: Winner | null;
  /** The room code ("MS-K7Q2PX"). Undefined from a server before 0105. */
  code?: string | null;
}

export type BoardGameKind = "werewolf" | "tien_len" | "uno" | "meo_no";

/** A room found by its code on the board game screen. */
export interface FoundRoom { game: BoardGameKind; id: string; status: string; title: string }

/** A code as people type it, tidied: upper case, the game's letters and a dash. Null when it cannot be one. */
export function tidyRoomCode(typed: string): string | null {
  const raw = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.length === 8) {
    const prefix = raw.slice(0, 2);
    const room = raw.slice(2);
    if ((prefix === "MS" || prefix === "TL" || prefix === "UN" || prefix === "MN") && /^[A-Z0-9]{6}$/.test(room)) {
      return `${prefix}-${room}`;
    }
    return null;
  }
  return /^[A-Z0-9]{6}$/.test(raw) ? `MS-${raw}` : null;
}

export interface WerewolfRepository {
  list(): Promise<GameSummary[]>;
  create(title: string | null, nightSeconds: number, daySeconds: number): Promise<string>;
  /** For the host, in the lobby: who runs the game, which cards (null: the usual dealing), and the clock. */
  configure(gameId: string, mode: GameMode, roles: RoleCounts | null, nightSeconds?: number, daySeconds?: number): Promise<void>;
  /** For the host, in the lobby: the game master, or nobody. */
  setModerator(gameId: string, userId: string | null): Promise<void>;
  /** For the game master. */
  moderate(gameId: string, action: "next" | "kill" | "revive" | "announce" | "end", targetId?: string | null, text?: string | null): Promise<void>;
  /** The next game with the same table; resolves with its id. */
  rematch(gameId: string): Promise<string>;
  join(gameId: string): Promise<void>;
  leave(gameId: string): Promise<void>;
  kick(gameId: string, userId: string): Promise<void>;
  start(gameId: string): Promise<void>;
  act(gameId: string, kind: ActionKind, targetId: string | null): Promise<void>;
  /** Asks the server to move on when the time is up; the host may move on at once (`force`). */
  tick(gameId: string, force?: boolean): Promise<void>;
  say(id: string, gameId: string, channel: Channel, body: string): Promise<void>;
  state(gameId: string): Promise<GameState>;
  /** Which game and room a typed code names; throws "room not found". */
  findByCode(code: string): Promise<FoundRoom>;
  /** Listens for changes to one game; resolves with the way to stop. */
  watch(gameId: string, onChange: () => void): Promise<() => void>;
}

/** A role's name, its side and what it does, in the reader's language. Its icon is drawn by the screens (RoleIcon). */
export function roleInfo(role: Role): { name: string; side: Side; power: string } {
  switch (role) {
    case "wolf": return { name: t("Ma sói"), side: "wolves", power: t("Mỗi đêm cùng bầy chọn một người để cắn. Ban ngày giả làm dân.") };
    case "alpha_wolf": return { name: t("Sói đầu đàn"), side: "wolves", power: t("Thức cùng bầy sói. Một lần mỗi ván có thể biến người bị cắn thành sói, theo lời quản trò.") };
    case "seer": return { name: t("Tiên tri"), side: "village", power: t("Mỗi đêm soi một người để biết người đó có phải sói không.") };
    case "guard": return { name: t("Bảo vệ"), side: "village", power: t("Mỗi đêm che chở một người khỏi sói, không chọn một người hai đêm liền.") };
    case "witch": return { name: t("Phù thủy"), side: "village", power: t("Có một bình cứu người bị cắn và một bình độc, mỗi bình dùng một lần.") };
    case "hunter": return { name: t("Thợ săn"), side: "village", power: t("Khi chết được bắn chết một người bất kỳ.") };
    case "cupid": return { name: t("Thần tình yêu"), side: "village", power: t("Đêm đầu ghép đôi hai người. Một người chết thì người kia chết theo.") };
    case "elder": return { name: t("Già làng"), side: "village", power: t("Sống sót qua lần đầu bị sói cắn.") };
    case "idiot": return { name: t("Thằng ngốc"), side: "village", power: t("Bị treo cổ thì lật bài và sống tiếp, nhưng mất quyền bỏ phiếu.") };
    default: return { name: t("Dân làng"), side: "village", power: t("Không có phép. Ban ngày lắng nghe, suy luận và bỏ phiếu.") };
  }
}

/** The order a game master wakes the roles at night. Cupid only on the first night. */
export const nightOrder: readonly Role[] = ["cupid", "guard", "wolf", "alpha_wolf", "witch", "seer"];

/** The cards to deal, from chosen counts: how many, and how many on each side. */
export function deckSize(roles: RoleCounts): { total: number; wolves: number; others: number } {
  let wolves = 0, others = 0;
  for (const role of allRoles) { const n = roles[role] ?? 0; if (isWolf(role)) wolves += n; else others += n; }
  return { total: wolves + others, wolves, others };
}

/** What is wrong with chosen cards, or null when they can be dealt. */
export function deckProblem(roles: RoleCounts, mode: GameMode, seated: number): string | null {
  const { total, wolves, others } = deckSize(roles);
  if (mode === "auto" && allRoles.some(role => !autoRoles.includes(role) && (roles[role] ?? 0) > 0)) return t("Chỉ khi có quản trò mới dùng được các vai này.");
  if (wolves < 1) return t("Cần ít nhất một con sói.");
  if (others < 1) return t("Cần ít nhất một người phe dân.");
  if (total < minPlayers) return t("Cần ít nhất {0} lá bài.", minPlayers);
  if (total > maxCards) return t("Tối đa {0} lá bài.", maxCards);
  if (seated > total) return t("Đang có {0} người ngồi, nhiều hơn số lá bài.", seated);
  return null;
}

export const sideName = (side: Winner) => side === "wolves" ? t("Ma sói") : side === "lovers" ? t("Cặp đôi") : side === "none" ? t("Không ai") : t("Dân làng");

/** The roles a game of `count` players is dealt, as the server deals them. */
export function rolesFor(count: number): Role[] {
  const wolves = count <= 5 ? 1 : count <= 8 ? 2 : count <= 11 ? 3 : 4;
  const roles: Role[] = [...Array<Role>(wolves).fill("wolf"), "seer"];
  if (count >= 5) roles.push("guard");
  if (count >= 6) roles.push("witch");
  while (roles.length < count) roles.push("villager");
  return roles;
}

/** Ready-made decks for a table of `count` players: classic, dramatic (hunter/cupid/alpha), or chaos (elder/idiot). */
export function presetDeck(preset: DeckPreset, count: number, mode: GameMode): RoleCounts {
  const total = Math.max(minPlayers, Math.min(maxCards, count));
  const counts: RoleCounts = {};
  if (mode === "auto" || preset === "classic") {
    for (const role of rolesFor(total)) counts[role] = (counts[role] ?? 0) + 1;
    return counts;
  }
  const wolves = total <= 5 ? 1 : total <= 8 ? 2 : total <= 11 ? 3 : 4;
  if (total >= 8) {
    counts.alpha_wolf = 1;
    if (wolves > 1) counts.wolf = wolves - 1;
  } else {
    counts.wolf = wolves;
  }
  const specials: Role[] = ["seer"];
  if (total >= 5) specials.push("guard");
  if (total >= 6) specials.push("witch");
  if (total >= 6) specials.push("hunter");
  if (total >= 7) specials.push("cupid");
  if (preset === "chaos") {
    if (total >= 7) specials.push("elder");
    if (total >= 8) specials.push("idiot");
  }
  let used = wolves;
  for (const role of specials) {
    if (used >= total) break;
    counts[role] = (counts[role] ?? 0) + 1;
    used++;
  }
  if (total > used) counts.villager = total - used;
  return counts;
}

/** Adjusts a custom deck to match `target` seated players by adding/removing villagers first, then spare cards. */
export function fitDeckToCount(counts: RoleCounts, target: number): RoleCounts {
  const wanted = Math.max(minPlayers, Math.min(maxCards, target));
  const next: RoleCounts = {};
  for (const role of allRoles) {
    const n = counts[role] ?? 0;
    if (n > 0) next[role] = n;
  }
  let { total, wolves, others } = deckSize(next);
  if (wolves === 0) { next.wolf = 1; total++; wolves = 1; }
  if (others === 0) { next.villager = 1; total++; others = 1; }
  if (total < wanted) {
    next.villager = (next.villager ?? 0) + (wanted - total);
    return next;
  }
  const trimOrder: Role[] = ["villager", "idiot", "elder", "cupid", "hunter", "witch", "guard", "seer", "wolf", "alpha_wolf"];
  while (total > wanted) {
    let trimmed = false;
    for (const role of trimOrder) {
      const n = next[role] ?? 0;
      if (n <= 0) continue;
      if (isWolf(role) && wolves <= 1) continue;
      if (!isWolf(role) && others <= 1) continue;
      if (n === 1) delete next[role]; else next[role] = n - 1;
      total--;
      if (isWolf(role)) wolves--; else others--;
      trimmed = true;
      break;
    }
    if (!trimmed) break;
  }
  return next;
}

/** All private seer inspection results learned so far, keyed by target userId (true = wolf). */
export function seerInsights(events: readonly GameEvent[]): Map<string, boolean> {
  const seen = new Map<string, boolean>();
  for (const event of events) {
    if (event.kind === "seen" && typeof event.payload.user_id === "string") {
      seen.set(event.payload.user_id, !!event.payload.wolf);
    }
  }
  return seen;
}

/** Suggested spoken prompt for the game master when waking each role at night. */
export function nightCallScript(role: Role): string {
  switch (role) {
    case "cupid": return t("Thần tình yêu ơi dậy đi, hãy chọn 2 người để ghép đôi.");
    case "guard": return t("Bảo vệ ơi dậy đi, đêm nay bạn muốn che chở ai?");
    case "wolf": return t("Bầy sói ơi dậy đi, hãy thống nhất chọn một người để cắn.");
    case "alpha_wolf": return t("Sói đầu đàn có muốn dùng quyền hóa sói đêm nay không?");
    case "witch": return t("Phù thủy ơi dậy đi, đêm nay người này bị cắn — bạn có cứu hay dùng độc không?");
    case "seer": return t("Tiên tri ơi dậy đi, đêm nay bạn muốn soi ai?");
    default: return "";
  }
}

/** What the person is asked to do right now. */
export type Task =
  | { kind: "wait" }
  | { kind: "moderate" }
  | { kind: "sleep" }
  | { kind: "dead" }
  | { kind: "bite" | "guard" | "see" | "vote"; targets: Player[]; chosen: string | null | undefined }
  | { kind: "witch"; victim: Player | null; wolvesDone: boolean; canHeal: boolean; canPoison: boolean; targets: Player[]; done: boolean };

export function taskOf(state: GameState, userId: string): Task {
  const me = state.me;
  if (state.isModerator && (state.status === "night" || state.status === "day")) return { kind: "moderate" };
  if (!me || state.status === "lobby" || state.status === "ended") return { kind: "wait" };
  if (!me.alive) return { kind: "dead" };
  const alive = state.players.filter(player => player.alive);
  const others = alive.filter(player => player.userId !== userId);
  if (state.status === "day") return { kind: "vote", targets: others, chosen: me.actions.vote };
  switch (me.role) {
    case "wolf": case "alpha_wolf": return { kind: "bite", targets: alive.filter(player => !isWolf(player.role)), chosen: me.actions.bite };
    case "guard": return { kind: "guard", targets: alive.filter(player => player.userId !== me.lastGuarded), chosen: me.actions.guard };
    case "seer": return { kind: "see", targets: others, chosen: me.actions.see };
    case "witch": {
      const done = "heal" in me.actions || "poison" in me.actions || "skip_potion" in me.actions;
      return {
        kind: "witch", victim: alive.find(player => player.userId === state.victim) ?? null, wolvesDone: !!state.wolvesDone,
        canHeal: !me.healUsed && !done, canPoison: !me.poisonUsed && !done, targets: others, done: done || (me.healUsed && me.poisonUsed),
      };
    }
    default: return { kind: "sleep" };
  }
}

/** Where the person may speak now: the village by day and before and after the game, the wolves by night, the dead among themselves. */
export function speakChannel(state: GameState): Channel | null {
  if (state.isModerator) return "village";
  const me = state.me;
  if (!me) return null;
  if (state.status === "lobby" || state.status === "ended") return "village";
  if (!me.alive) return "dead";
  if (state.status === "day") return "village";
  return isWolf(me.role) ? "wolves" : null;
}

/** The channels whose words this person may read. */
export function readableChannels(state: GameState): Channel[] {
  if (state.status === "ended" || state.isModerator) return ["village", "wolves", "dead"];
  const channels: Channel[] = ["village"];
  if (isWolf(state.me?.role)) channels.push("wolves");
  if (state.me && !state.me.alive) channels.push("dead");
  return channels;
}

/** Votes for each person (and for nobody, under ""), from the open votes of the day. */
export function tally(votes: GameState["votes"]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const vote of votes ?? []) counts.set(vote.targetId ?? "", (counts.get(vote.targetId ?? "") ?? 0) + 1);
  return counts;
}

/** Seconds left in the current night or day, by the server's clock: `skew` is the server's time minus the phone's. */
export function secondsLeft(state: Pick<GameState, "phaseEndsAt" | "status">, now: number, skew: number): number | null {
  if (!state.phaseEndsAt || (state.status !== "night" && state.status !== "day")) return null;
  return Math.max(0, Math.ceil((Date.parse(state.phaseEndsAt) - (now + skew)) / 1000));
}

export function phaseTitle(state: Pick<GameState, "status" | "round" | "winner">): string {
  switch (state.status) {
    case "lobby": return t("Phòng chờ");
    case "night": return t("Đêm {0}", state.round);
    case "day": return t("Ngày {0}", state.round);
    default: return state.winner && state.winner !== "none" ? t("{0} thắng!", sideName(state.winner)) : t("Ván đã kết thúc");
  }
}

/** One line of the game's log, or null for an event the log does not show. */
export function eventLine(event: GameEvent, players: ReadonlyMap<string, Player>): string | null {
  const who = (key: string) => players.get(String(event.payload[key] ?? ""))?.name ?? t("Một người");
  const role = typeof event.payload.role === "string" ? roleInfo(event.payload.role as Role).name : "";
  switch (event.kind) {
    case "joined": return t("{0} vào phòng.", who("user_id"));
    case "left": return event.payload.kicked ? t("{0} được mời ra khỏi phòng.", who("user_id")) : event.phase === "lobby" ? t("{0} rời phòng.", who("user_id")) : t("{0} bỏ cuộc. Vai: {1}.", who("user_id"), role);
    case "phase": return event.phase === "night" ? t("Đêm {0} buông xuống. Cả làng đi ngủ.", event.round) : event.phase === "day" ? t("Trời sáng, ngày {0} bắt đầu.", event.round) : null;
    case "died": return t("{0} đã chết trong đêm. Vai: {1}.", who("user_id"), role);
    case "quiet_night": return t("Đêm qua yên bình, không ai chết.");
    case "lynched": return t("Dân làng treo cổ {0} với {1} phiếu. Vai: {2}.", who("user_id"), Number(event.payload.votes ?? 0), role);
    case "no_lynch": return t("Không ai bị treo cổ hôm nay.");
    case "seen": return event.payload.wolf ? t("Bạn soi {0}: là Ma sói!", who("user_id")) : t("Bạn soi {0}: không phải sói.", who("user_id"));
    case "eliminated": return t("{0} bị loại. Vai: {1}.", who("user_id"), role);
    case "revived": return t("{0} được quản trò cho sống lại.", who("user_id"));
    case "announce": return t("Quản trò: {0}", String(event.payload.text ?? ""));
    case "moderator": return event.payload.user_id ? t("{0} làm quản trò.", who("user_id")) : t("Ván không còn quản trò.");
    case "abandoned": return t("Quản trò đã rời đi, ván dừng lại.");
    case "ended": return event.payload.winner === "none" ? t("Ván kết thúc, không ai thắng.") : t("{0} thắng!", sideName((event.payload.winner as Winner) ?? "village"));
    default: return null;
  }
}

/** What the person is asked, in a line, for the panel of the current task. */
export function taskPrompt(task: Task): string {
  switch (task.kind) {
    case "bite": return task.chosen ? t("Bầy đã nghe lựa chọn của bạn. Có thể đổi trước khi trời sáng.") : t("Chọn một người để cắn đêm nay.");
    case "guard": return task.chosen ? t("Bạn đang che chở người đã chọn. Có thể đổi trước khi trời sáng.") : t("Chọn một người để che chở đêm nay.");
    case "see": return task.chosen ? t("Bạn đã soi xong đêm nay.") : t("Chọn một người để soi.");
    case "vote": return task.chosen === undefined ? t("Bàn bạc rồi bỏ phiếu treo cổ một người.") : t("Đã bỏ phiếu. Có thể đổi trước khi hết giờ.");
    case "witch": return task.done ? t("Bạn đã quyết định đêm nay.") : !task.wolvesDone ? t("Chờ bầy sói chọn xong…") : task.victim ? t("Đêm nay {0} bị cắn.", task.victim.name) : t("Đêm nay sói chưa cắn ai.");
    case "sleep": return t("Bạn đang ngủ. Chờ trời sáng nhé.");
    case "dead": return t("Bạn đã chết. Hãy xem tiếp và trò chuyện với những hồn ma khác.");
    case "moderate": return t("Bạn là quản trò: gọi từng vai, rồi chuyển đêm và ngày.");
    default: return "";
  }
}
