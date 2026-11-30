import { Bell } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { NotificationRepository } from "./domain/Notification";
import type { PushData } from "./infrastructure/PushData";
import { PushSync } from "./presentation/PushSync";
import { UnreadBadge } from "./presentation/UnreadBadge";

const NotificationSettings = lazyPart(() => import("./presentation/NotificationSettings").then(m => m.NotificationSettings));

export interface NotificationServices {
  inbox: NotificationRepository;
  push: PushData;
}

export const notificationsModule: FeatureModule<NotificationServices> = {
  id: "notifications",
  create: ({ userId }) => {
    const inbox = lazyService<NotificationRepository>(() =>
      import("./infrastructure/SupabaseNotificationRepository").then(m => new m.SupabaseNotificationRepository(requireSupabase(), userId)),
    );
    const pushAsync = lazyService<PushData>(() =>
      import("./infrastructure/PushData").then(m => new m.PushData(requireSupabase(), userId)),
    );
    // Keep the two synchronous browser/build checks inline so PushData itself loads only when needed.
    const push = new Proxy(pushAsync, {
      get(target, key, receiver) {
        if (key === "supported") return () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
        if (key === "configured") return () => Boolean(import.meta.env.VITE_WEB_PUSH_VAPID_PUBLIC_KEY);
        return Reflect.get(target, key, receiver);
      },
    });
    return { inbox, push };
  },
  navigation: [{ tab: "inbox", to: "/notifications", label: t("Thông báo"), icon: Bell, order: 10, badge: UnreadBadge }],
  settings: NotificationSettings,
  indicator: PushSync,
  routes: [
    { path: "notifications", ...lazyRoute(() => import("./presentation/NotificationsPage").then(m => ({ default: m.NotificationsPage }))) },
  ],
};
