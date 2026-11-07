import { Coins, ShieldCheck, Trophy } from "lucide-react";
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
    { tab: "together", to: "/tournaments/admin", label: t("Quản trị"), icon: ShieldCheck, order: 28, parent: "/tournaments", feature: "app_admin" },
  ],
  routes: [
    { path: "tournaments", ...lazyRoute(() => import("./presentation/TournamentPage").then(module => ({ default: module.TournamentPage }))) },
    { path: "tournaments/coins", ...lazyRoute(() => import("./presentation/CoinsPage").then(module => ({ default: module.CoinsPage }))) },
    { path: "tournaments/admin", ...lazyRoute(() => import("./presentation/AdminPage").then(module => ({ default: module.AdminPage }))) },
  ],
};
