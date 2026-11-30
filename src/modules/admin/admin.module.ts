import { ShieldCheck } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { AdminRepository } from "./domain/Admin";

/** The app admin's pages: the overview, members, content, push, the challenge, the system, and the log. */
export const adminModule: FeatureModule<AdminRepository> = {
  id: "admin",
  create: () => lazyService(() => import("./infrastructure/SupabaseAdminRepository").then(m => new m.SupabaseAdminRepository(requireSupabase()))),
  navigation: [{ tab: "together", to: "/admin", label: t("Quản trị"), icon: ShieldCheck, order: 61, feature: "app_admin" }],
  routes: [{ path: "admin/*", ...lazyRoute(() => import("./presentation/AdminPage").then(m => ({ default: m.AdminPage }))) }],
};
