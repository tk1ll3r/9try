import { ShieldCheck } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyRoute, lazyWidget } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { AdminRepository } from "./domain/Admin";

const AppAnnouncementBanner = lazyWidget(() => import("./presentation/AppAnnouncementBanner").then(m => m.AppAnnouncementBanner));

/** The app admin's standalone command center: overview, analytics, members, moderation, feedback, community, push, challenge, controls, system, and audit log. */
export const adminModule: FeatureModule<AdminRepository> = {
  id: "admin",
  create: () => lazyService(() => import("./infrastructure/SupabaseAdminRepository").then(m => new m.SupabaseAdminRepository(requireSupabase()))),
  navigation: [{ tab: "me", to: "/admin", label: t("Quản trị"), icon: ShieldCheck, order: 61, feature: "app_admin" }],
  indicator: AppAnnouncementBanner,
  routes: [{ path: "admin/*", layout: "standalone", ...lazyRoute(() => import("./presentation/AdminPage").then(m => ({ default: m.AdminPage }))) }],
};
