import { t } from "../../../kernel/i18n";
import type { BoardGameKind } from "./Werewolf";

export type CardGameKind = "tien_len" | "uno" | "meo_no";
export type CardRoomStatus = "lobby" | "playing" | "ended";

export interface CardGameSeat {
  seat: number;
  id: string;
  userId: string | null;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

export interface CardGameMoveRecord<M = Record<string, unknown>> {
  seq: number;
  actorId: string;
  move: M;
  at: string;
}

export interface CardGameSummary {
  id: string;
  kind: CardGameKind;
  code: string;
  title: string;
  status: CardRoomStatus;
  hostId: string;
  hostName: string;
  players: number;
  bots: number;
  capacity: number;
  joined: boolean;
  winnerName: string | null;
  createdAt: string;
}

export interface CardGameRoom<O = Record<string, unknown>, M = Record<string, unknown>> {
  id: string;
  kind: CardGameKind;
  code: string;
  title: string;
  status: CardRoomStatus;
  hostId: string;
  seed: number;
  options: O;
  version: number;
  winnerName: string | null;
  serverNow: string;
  players: CardGameSeat[];
  moves: CardGameMoveRecord<M>[];
}

export interface CardGameRepository {
  list(kind: CardGameKind): Promise<CardGameSummary[]>;
  create(kind: CardGameKind, title: string | null, options: Record<string, unknown>): Promise<string>;
  join(gameId: string): Promise<void>;
  leave(gameId: string): Promise<void>;
  /** Host closes a lobby. The room, its seats and its code are removed. */
  cancel(gameId: string): Promise<void>;
  addBot(gameId: string, name?: string | null): Promise<number>;
  removeSeat(gameId: string, seat: number): Promise<void>;
  configure(gameId: string, options: Record<string, unknown>): Promise<void>;
  start(gameId: string): Promise<void>;
  move(gameId: string, expectedVersion: number, actorId: string, move: Record<string, unknown>, finished?: boolean, winnerName?: string | null): Promise<number>;
  state<O = Record<string, unknown>, M = Record<string, unknown>>(gameId: string): Promise<CardGameRoom<O, M>>;
  watch(gameId: string, onChange: () => void): Promise<() => void>;
}

/** Route path for every board game kind. */
export function boardGamePath(game: BoardGameKind, id: string): string {
  switch (game) {
    case "tien_len": return `/games/tien-len/${id}`;
    case "uno": return `/games/uno/${id}`;
    case "meo_no": return `/games/meo-no/${id}`;
    default: return `/games/werewolf/${id}`;
  }
}

export function cardGameLobbyPath(kind: CardGameKind): string {
  switch (kind) {
    case "tien_len": return "/games/tien-len";
    case "uno": return "/games/uno";
    case "meo_no": return "/games/meo-no";
  }
}

export function cardGameLimits(kind: CardGameKind): { min: number; max: number; prefix: string } {
  switch (kind) {
    case "tien_len": return { min: 2, max: 4, prefix: "TL" };
    case "uno": return { min: 2, max: 10, prefix: "UN" };
    case "meo_no": return { min: 2, max: 5, prefix: "MN" };
  }
}

/** Deterministic Mulberry32 PRNG so every client replays the exact same shuffle from a room's seed. */
export function createRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let r = Math.imul(state ^ (state >>> 15), 1 | state);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle returning a new array. */
export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Playful Vietnamese bot names for instant solo tables and filling open lobby seats. */
export function botNameForSeat(seatIndex: number): string {
  const pool = [
    t("Bot Mèo Mướp"),
    t("Bot Cáo Lửa"),
    t("Bot Sóc Nâu"),
    t("Bot Gấu Trúc"),
    t("Bot Vịt Vàng"),
    t("Bot Cú Đêm"),
    t("Bot Thỏ Trắng"),
    t("Bot Rồng Con"),
    t("Bot Hổ Vằn"),
  ];
  return pool[(Math.max(0, seatIndex - 1)) % pool.length];
}
