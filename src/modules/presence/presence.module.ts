import { Users } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { browserPage } from "../../kernel/page";
import { requireSupabase, restApi } from "../../kernel/supabase";
import { OnlineHeartbeat } from "./application/OnlineHeartbeat";
import type { PresenceRepository } from "./domain/ActivityMode";
import type { OnlineRepository } from "./domain/Online";
import { PresenceBeacon } from "./presentation/PresenceBeacon";

const PresencePrivacy = lazyPart(() => import("./presentation/PresencePrivacy").then(m => m.PresencePrivacy));

export interface PresenceServices {
  /** What people say they are doing. */
  modes: PresenceRepository;
  /** Whether the app is open on a person's device, for the friends they share that with. */
  online: OnlineRepository;
  /** Lives as long as the session, so the server hears from this tab on every screen. */
  heartbeat: OnlineHeartbeat;
  dispose(): void;
}

export const presenceModule: FeatureModule<PresenceServices> = {
  id: "presence",
  create: ({ userId }) => {
    let loadedOnline: OnlineRepository | null = null;
    const onlineAsync = lazyService<OnlineRepository>(async () => {
      const { SupabaseOnlineRepository } = await import("./infrastructure/SupabaseOnlineRepository");
      loadedOnline = new SupabaseOnlineRepository(requireSupabase(), userId, restApi);
      return loadedOnline;
    });
    // `leave` runs synchronously on pagehide: fire immediately if the repository has already loaded and beaten.
    const online: OnlineRepository = {
      settings: () => onlineAsync.settings(),
      save: settings => onlineAsync.save(settings),
      friends: () => onlineAsync.friends(),
      beat: sessionId => onlineAsync.beat(sessionId),
      leave: sessionId => { loadedOnline?.leave(sessionId); },
    };
    const heartbeat = new OnlineHeartbeat({ sessionId: crypto.randomUUID(), beat: id => online.beat(id), leave: id => online.leave(id), page: browserPage(), everyMs: 45_000 });
    const modes = lazyService<PresenceRepository>(() => import("./infrastructure/SupabasePresenceRepository").then(m => new m.SupabasePresenceRepository(requireSupabase(), userId)));
    return { modes, online, heartbeat, dispose: () => heartbeat.dispose() };
  },
  // The board of every friend, a tab of the Mode screen. The person's own mode, the photo frame and the
  // friends who have one on are the Mode screen itself, which takes them from this module's index.
  navigation: [{ tab: "mode", to: "/mode", label: t("Mọi người"), icon: Users, order: 1, parent: "/" }],
  routes: [{ path: "mode", ...lazyRoute(() => import("./presentation/ModePage").then(m => ({ default: m.ModePage }))) }],
  // Draws nothing: it is on every screen so that the heartbeat runs on every screen.
  indicator: PresenceBeacon,
  privacy: PresencePrivacy,
};
