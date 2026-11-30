import { Crown, Flower2, Leaf, Trophy } from "lucide-react";
import { createElement, Suspense, useSyncExternalStore } from "react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { useModule } from "../../kernel/session";
import { requireSupabase, restApi } from "../../kernel/supabase";
import type { SitController } from "./application/SitController";
import type { MeditationRepository } from "./domain/Meditation";
import type { Sound } from "./presentation/device";

const MeditationPrivacy = lazyPart(() => import("./presentation/MeditationPrivacy").then(m => m.default));
const LivePill = lazyPart(() => import("./presentation/LivePill").then(m => m.LivePill));

export interface MeditationRuntime {
  /** The one sit of this signed-in person, shared by every screen. */
  sit: SitController;
  sound: Sound;
  dispose(): void;
}

export interface MeditationServices {
  repository: MeditationRepository;
  /** Live sit controller & audio synth, attached when a meditation screen first mounts. */
  getRuntime(): MeditationRuntime | null;
  attachRuntime(create: (repository: MeditationRepository) => MeditationRuntime): MeditationRuntime;
  subscribeRuntime(listener: () => void): () => void;
  dispose(): void;
}

/** Stays zero-cost until a meditation session actually starts, then mounts LivePill lazily. */
function LivePillHost() {
  const service = useModule(meditationModule);
  const runtime = useSyncExternalStore(service.subscribeRuntime, service.getRuntime);
  if (!runtime) return null;
  return createElement(Suspense, { fallback: null }, createElement(LivePill));
}

export const meditationModule: FeatureModule<MeditationServices> = {
  id: "meditation",
  create: () => {
    const repository = lazyService<MeditationRepository>(() =>
      import("./infrastructure/SupabaseMeditationRepository").then(m => new m.SupabaseMeditationRepository(requireSupabase(), restApi)),
    );
    let runtime: MeditationRuntime | null = null;
    const listeners = new Set<() => void>();
    return {
      repository,
      getRuntime: () => runtime,
      attachRuntime: factory => {
        if (!runtime) {
          runtime = factory(repository);
          queueMicrotask(() => { for (const listener of listeners) listener(); });
        }
        return runtime;
      },
      subscribeRuntime: listener => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      dispose: () => {
        runtime?.dispose();
        runtime = null;
      },
    };
  },
  navigation: [
    // Reached from the Mode screen's header and from the Menu; it is not one of the five screens of the bottom bar.
    { tab: "meditation", to: "/meditate", label: t("Thiền"), icon: Flower2, order: 1 },
    { tab: "meditation", to: "/meditate/tree", label: t("Cây ước"), icon: Leaf, order: 2, parent: "/meditate" },
    { tab: "meditation", to: "/meditate/board", label: t("Xếp hạng"), icon: Trophy, order: 3, parent: "/meditate" },
    { tab: "meditation", to: "/meditate/hall", label: t("Vinh danh"), icon: Crown, order: 4, parent: "/meditate" },
  ],
  routes: [
    { path: "meditate", ...lazyRoute(() => import("./presentation/MeditatePage").then(m => ({ default: m.MeditatePage }))) },
    { path: "meditate/chant", ...lazyRoute(() => import("./presentation/ChantPage").then(m => ({ default: m.ChantPage }))) },
    { path: "meditate/tree", ...lazyRoute(() => import("./presentation/BodhiTreePage").then(m => ({ default: m.BodhiTreePage }))) },
    { path: "meditate/board", ...lazyRoute(() => import("./presentation/BoardPage").then(m => ({ default: m.BoardPage }))) },
    { path: "meditate/hall", ...lazyRoute(() => import("./presentation/HallPage").then(m => ({ default: m.HallPage }))) },
    { path: "meditate/room/:id", ...lazyRoute(() => import("./presentation/RoomPage").then(m => ({ default: m.RoomPage }))) },
    { path: "meditate/session", layout: "standalone", ...lazyRoute(() => import("./presentation/SessionPage").then(m => ({ default: m.SessionPage }))) },
  ],
  indicator: LivePillHost,
  privacy: MeditationPrivacy,
  // Friends who sit or chant right now move up on Mode, with how long they have practiced.
  friendSignals: async ({ repository }) => {
    const active = (await repository.room(null)).filter(member => !member.isMe && member.state === "focus");
    if (!active.length) return [];
    const { duration } = await import("./domain/Meditation");
    return active.map(member => ({
      userId: member.userId,
      kind: "meditating",
      strength: 1,
      label: member.kind === "chant"
        ? t("Đang tụng kinh · {0}", duration(member.creditedSeconds))
        : t("Đang thiền · {0}", duration(member.creditedSeconds)),
      to: "/meditate",
    }));
  },
};
