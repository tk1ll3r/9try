import { ListChecks } from "lucide-react";
import { t } from "../../kernel/i18n";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import { lazyService } from "../../kernel/lazyService";
import type { FeatureModule } from "../../kernel/module";
import { requireSupabase } from "../../kernel/supabase";
import type { TaskService } from "./application/TaskService";

const TaskStatsCard = lazyPart(() => import("./presentation/TaskStatsCard").then(m => m.TaskStatsCard));
const TodayTasksCard = lazyPart(() => import("./presentation/TodayTasksCard").then(m => m.TodayTasksCard));

export const tasksModule: FeatureModule<TaskService> = {
  id: "tasks",
  create: ({ userId }) => lazyService(async () => {
    const [{ TaskService: Service }, { SupabaseTaskRepository }] = await Promise.all([
      import("./application/TaskService"),
      import("./infrastructure/SupabaseTaskRepository"),
    ]);
    return new Service(new SupabaseTaskRepository(requireSupabase(), userId));
  }),
  today: { order: 20, card: TodayTasksCard },
  stats: { order: 10, card: TaskStatsCard },
  navigation: [{ tab: "plan", to: "/me/organizer", label: t("Việc"), icon: ListChecks, order: 20 }],
  // The address keeps its old name: reminders that were already sent link to it.
  routes: [{ path: "me/organizer", ...lazyRoute(() => import("./presentation/TasksPage").then(m => ({ default: m.TasksPage }))) }],
};
