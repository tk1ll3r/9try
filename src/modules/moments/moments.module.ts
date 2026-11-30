import { Camera } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import { type MomentRepository } from "./domain/Moment";

const MomentPrivacy = lazyPart(() => import("./presentation/MomentPrivacy").then(m => m.MomentPrivacy));
const momentsPage = lazyRoute(() => import("./presentation/MomentsPage").then(m => ({ default: m.MomentsPage })));
const momentArchivePage = lazyRoute(() => import("./presentation/MomentArchivePage").then(m => ({ default: m.MomentArchivePage })));

/**
 * Photos of the day ("Khoảnh khắc"). The frame that shows them is on the Mode screen, which gets it
 * from this module's index; these routes are where one person's photos are looked at. Posting from
 * a phone starts at the middle of the bottom bar, not from this screen.
 */
export const momentsModule: FeatureModule<MomentRepository> = {
  id: "moments",
  create: ({ userId }) => lazyService(() => import("./infrastructure/SupabaseMomentRepository").then(m => new m.SupabaseMomentRepository(requireSupabase(), userId))),
  // The home screen reads these through useMoments, so opening Mode does not ask again.
  privacy: MomentPrivacy,
  navigation: [
    { tab: "mode", to: "/moments", label: t("Khoảnh khắc"), icon: Camera, order: 2, parent: "/" },
  ],
  routes: [
    { path: "moments", ...momentsPage },
    { path: "moments/archive", ...momentArchivePage },
    { path: "moments/:userId", ...momentsPage },
    { path: "moments/:userId/:momentId", ...momentsPage },
  ],
};
