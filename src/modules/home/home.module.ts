import { Radio } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { HomeRepository } from "./domain/Week";

/**
 * The screen the app opens on. Of its own it has only the week in numbers on Sunday evening: the photos and
 * the person's mode come from the presence module, the feed from the feed module. Mode is the first tab because looking at the
 * moment is what the app is for; the friend board and one person's photos are tabs on this screen.
 */
export const homeModule: FeatureModule<HomeRepository> = {
  id: "home",
  create: () => lazyService(() => import("./infrastructure/SupabaseHomeRepository").then(m => new m.SupabaseHomeRepository(requireSupabase()))),
  navigation: [{ tab: "mode", to: "/", label: t("Mode"), icon: Radio, order: 0, primary: 1 }],
  routes: [{ path: "", ...lazyRoute(() => import("./presentation/HomePage").then(m => ({ default: m.HomePage }))) }],
};
