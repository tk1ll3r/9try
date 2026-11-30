import { CircleUserRound, Settings, ShieldCheck } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { ProfileRepository } from "./domain/Profile";
import { AvatarThumbSync } from "./presentation/AvatarThumbSync";

const AccountSettings = lazyPart(() => import("./presentation/AccountSettings").then(m => m.AccountSettings));
const InstallCard = lazyPart(() => import("./presentation/InstallCard").then(m => m.InstallCard));

export const identityModule: FeatureModule<ProfileRepository> = {
  id: "identity",
  create: ({ userId }) => lazyService(() => import("./infrastructure/SupabaseProfileRepository").then(m => new m.SupabaseProfileRepository(requireSupabase(), userId))),
  navigation: [
    { tab: "me", to: "/me", label: t("Hồ sơ"), icon: CircleUserRound, order: 10 },
    { tab: "me", to: "/me/privacy", label: t("Quyền riêng tư"), icon: ShieldCheck, order: 20, parent: "/me" },
    { tab: "me", to: "/me/settings", label: t("Cài đặt"), icon: Settings, order: 30, parent: "/me" },
  ],
  today: { order: 2, card: InstallCard },
  indicator: AvatarThumbSync,
  settings: AccountSettings,
  routes: [
    { path: "me", ...lazyRoute(() => import("./presentation/ProfilePage").then(m => ({ default: m.ProfilePage }))) },
    { path: "me/privacy", ...lazyRoute(() => import("./presentation/PrivacyPage").then(m => ({ default: m.PrivacyPage }))) },
    { path: "me/settings", ...lazyRoute(() => import("./presentation/SettingsPage").then(m => ({ default: m.SettingsPage }))) },
  ],
};
