import { Trophy } from "lucide-react";
import { lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import { t } from "../../kernel/i18n";
import { SupabaseTournamentRepository } from "./infrastructure/SupabaseTournamentRepository";

export const tournamentsModule: FeatureModule<SupabaseTournamentRepository> = {
  id: "tournaments",
  create: () => new SupabaseTournamentRepository(requireSupabase()),
  navigation: [{ tab: "together", to: "/tournaments", label: t("Hội thao"), icon: Trophy, order: 26 }],
  routes: [{ path: "tournaments", ...lazyRoute(() => import("./presentation/TournamentPage").then(module => ({ default: module.TournamentPage }))) }],
};
