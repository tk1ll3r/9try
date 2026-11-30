import { MessageSquareText } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { FeedbackRepository } from "./domain/Feedback";

export const feedbackModule: FeatureModule<FeedbackRepository> = {
  id: "feedback",
  create: () => lazyService(() => import("./infrastructure/SupabaseFeedbackRepository").then(m => new m.SupabaseFeedbackRepository(requireSupabase()))),
  navigation: [{ tab: "together", to: "/feedback", label: t("Góp ý admin"), icon: MessageSquareText, order: 60 }],
  routes: [{ path: "feedback", ...lazyRoute(() => import("./presentation/FeedbackPage").then(module => ({ default: module.FeedbackPage }))) }],
};
