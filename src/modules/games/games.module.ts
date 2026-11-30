import { Gamepad2 } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { lazyService } from "../../kernel/lazyService";
import { requireSupabase } from "../../kernel/supabase";
import type { WerewolfRepository } from "./domain/Werewolf";

const boardGamesPage = lazyRoute(() => import("./presentation/BoardGamesPage").then(m => ({ default: m.BoardGamesPage })));
const werewolfGamesPage = lazyRoute(() => import("./presentation/GamesPage").then(m => ({ default: m.WerewolfGamesPage })));
const werewolfHistoryPage = lazyRoute(() => import("./presentation/GamesPage").then(m => ({ default: m.WerewolfHistoryPage })));
const werewolfPage = lazyRoute(() => import("./presentation/WerewolfPage").then(m => ({ default: m.WerewolfPage })));
const tienLenPage = lazyRoute(() => import("./presentation/TienLenPage").then(m => ({ default: m.TienLenPage })));
const unoPage = lazyRoute(() => import("./presentation/UnoPage").then(m => ({ default: m.UnoPage })));
const meoNoPage = lazyRoute(() => import("./presentation/MeoNoPage").then(m => ({ default: m.MeoNoPage })));

/** Tiến Lên on the live app. Ma sói, UNO and Mèo Nổ stay on the local hub. */
export const tienLenModule: FeatureModule = {
  id: "tien-len",
  navigation: [{ tab: "together", to: "/games/tien-len", label: t("Tiến Lên"), icon: Gamepad2, order: 55 }],
  routes: [
    { path: "games/tien-len", ...tienLenPage },
    { path: "games/tien-len/:gameId", ...tienLenPage },
  ],
};

/** Every board game. A local dev server shows this while VITE_BOARD_GAMES=1. */
export const gamesModule: FeatureModule<WerewolfRepository> = {
  id: "games",
  // The game's code downloads with its first call, not with the signed-in app.
  create: () => lazyService(() => import("./infrastructure/SupabaseWerewolfRepository").then(m => new m.SupabaseWerewolfRepository(requireSupabase()))),
  navigation: [{ tab: "together", to: "/games", label: t("Board game"), icon: Gamepad2, order: 55 }],
  routes: [
    { path: "games", ...boardGamesPage },
    { path: "games/werewolf", ...werewolfGamesPage },
    { path: "games/werewolf/history", ...werewolfHistoryPage },
    { path: "games/werewolf/:gameId", ...werewolfPage },
    { path: "games/tien-len", ...tienLenPage },
    { path: "games/tien-len/:gameId", ...tienLenPage },
    { path: "games/uno", ...unoPage },
    { path: "games/uno/:gameId", ...unoPage },
    { path: "games/meo-no", ...meoNoPage },
    { path: "games/meo-no/:gameId", ...meoNoPage },
  ],
};
