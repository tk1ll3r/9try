import { Crown, Flower2, Trophy } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { browserPage } from "../../kernel/page";
import { requireSupabase, restApi } from "../../kernel/supabase";
import { SitController } from "./application/SitController";
import { duration, type MeditationRepository } from "./domain/Meditation";
import { SupabaseMeditationRepository } from "./infrastructure/SupabaseMeditationRepository";
import { browserScreen, Sound } from "./presentation/device";
import { LivePill } from "./presentation/LivePill";

const MeditationPrivacy = lazyPart(() => import("./presentation/MeditationPrivacy").then(m => m.default));

export interface MeditationServices {
  repository: MeditationRepository;
  /** The one sit of this signed-in person, shared by every screen. */
  sit: SitController;
  sound: Sound;
  dispose(): void;
}

export const meditationModule: FeatureModule<MeditationServices> = {
  id: "meditation",
  create: () => {
    const repository = new SupabaseMeditationRepository(requireSupabase(), restApi);
    const sit = new SitController({ repository, page: browserPage(), screen: browserScreen });
    const sound = new Sound();
    return { repository, sit, sound, dispose: () => { sit.dispose(); sound.quiet(); } };
  },
  navigation: [
    { tab: "meditation", to: "/meditate", label: t("Thiền"), icon: Flower2, order: 1, primary: 3 },
    { tab: "meditation", to: "/meditate/board", label: t("Xếp hạng"), icon: Trophy, order: 2, parent: "/meditate" },
    { tab: "meditation", to: "/meditate/hall", label: t("Vinh danh"), icon: Crown, order: 3, parent: "/meditate" },
  ],
  routes: [
    { path: "meditate", ...lazyRoute(() => import("./presentation/MeditatePage").then(m => ({ default: m.MeditatePage }))) },
    { path: "meditate/board", ...lazyRoute(() => import("./presentation/BoardPage").then(m => ({ default: m.BoardPage }))) },
    { path: "meditate/hall", ...lazyRoute(() => import("./presentation/HallPage").then(m => ({ default: m.HallPage }))) },
    { path: "meditate/room/:id", ...lazyRoute(() => import("./presentation/RoomPage").then(m => ({ default: m.RoomPage }))) },
    { path: "meditate/session", layout: "standalone", ...lazyRoute(() => import("./presentation/SessionPage").then(m => ({ default: m.SessionPage }))) },
  ],
  indicator: LivePill,
  privacy: MeditationPrivacy,
  // Friends who sit right now move up on Mode, with how long they have sat.
  friendSignals: async ({ repository }) => (await repository.room(null))
    .filter(member => !member.isMe && member.state === "focus")
    .map(member => ({ userId: member.userId, kind: "meditating", strength: 1, label: t("Đang thiền · {0}", duration(member.creditedSeconds)), to: "/meditate/room/chung" })),
};
