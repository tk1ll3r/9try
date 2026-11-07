import { Coins, Trophy } from "lucide-react";
import { lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import { t } from "../../kernel/i18n";
import { SupabaseTournamentRepository } from "./infrastructure/SupabaseTournamentRepository";

export const tournamentsModule: FeatureModule<SupabaseTournamentRepository> = {
  id: "tournaments",
  create: () => new SupabaseTournamentRepository(requireSupabase()),
  navigation: [
    { tab: "together", to: "/tournaments", label: t("Hội thao"), icon: Trophy, order: 26 },
    { tab: "together", to: "/tournaments/coins", label: t("Bảng xu"), icon: Coins, order: 27, parent: "/tournaments" },
  ],
  routes: [
    { path: "tournaments", ...lazyRoute(() => import("./presentation/TournamentPage").then(module => ({ default: module.TournamentPage }))) },
    { path: "tournaments/coins", ...lazyRoute(() => import("./presentation/CoinsPage").then(module => ({ default: module.CoinsPage }))) },
    // The admin's desk has no menu entry: the admin reaches it with the role switch on the Hội thao screens.
    { path: "tournaments/admin", ...lazyRoute(() => import("./presentation/AdminPage").then(module => ({ default: module.AdminPage }))) },
  ],
};
