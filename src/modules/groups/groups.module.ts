import { UsersRound } from "lucide-react";
import { lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { GroupRepository } from "./domain/Group";
import { t } from "../../kernel/i18n";

export const groupsModule: FeatureModule<GroupRepository> = {
  id: "groups",
  create: ({ userId }) => lazyService(() => import("./infrastructure/SupabaseGroupRepository").then(m => new m.SupabaseGroupRepository(requireSupabase(), userId))),
  searchItems: async groups => (await groups.list()).map(group => ({ title: group.name, kind: t("Nhóm"), to: `/groups/${group.id}`, keywords: group.description })),
  navigation: [{ tab: "together", to: "/groups", label: t("Nhóm"), icon: UsersRound, order: 20 }],
  routes: [
    { path: "groups", ...lazyRoute(() => import("./presentation/GroupsPage").then(m => ({ default: m.GroupsPage }))) },
    { path: "groups/:groupId", ...lazyRoute(() => import("./presentation/GroupPage").then(m => ({ default: m.GroupPage }))) },
    { path: "invite/group/:token", ...lazyRoute(() => import("./presentation/GroupInvitePage").then(m => ({ default: m.GroupInvitePage }))) },
  ],
};
