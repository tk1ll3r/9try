import { ModuleRegistry, type FeatureModule } from "../kernel/module";
import { adminModule } from "../modules/admin/admin.module";
import { calendarModule } from "../modules/calendar/calendar.module";
import { chatModule } from "../modules/chat/chat.module";
import { cryptoModule } from "../modules/crypto/crypto.module";
import { expensesModule } from "../modules/expenses/expenses.module";
import { feedModule } from "../modules/feed/feed.module";
import { feedbackModule } from "../modules/feedback/feedback.module";
import { friendsModule } from "../modules/friends/friends.module";
import { groupsModule } from "../modules/groups/groups.module";
import { gamesModule, tienLenModule } from "../modules/games/games.module";
import { homeModule } from "../modules/home/home.module";
import { identityModule } from "../modules/identity/identity.module";
import { meditationModule } from "../modules/meditation/meditation.module";
import { meetupsModule } from "../modules/meetups/meetups.module";
import { menuModule } from "../modules/menu/menu.module";
import { momentsModule } from "../modules/moments/moments.module";
import { notificationsModule } from "../modules/notifications/notifications.module";
import { presenceModule } from "../modules/presence/presence.module";
import { statsModule } from "../modules/stats/stats.module";
import { tasksModule } from "../modules/tasks/tasks.module";
import { todayModule } from "../modules/today/today.module";

/** Every feature of the app. Adding a feature means adding its module to this list. */
// Hội thao stays hidden. Ma sói, UNO and Mèo Nổ stay on a local dev server
// (VITE_BOARD_GAMES=1 in .env.development.local, which only vite reads). A build never loads that hub.
// Tiến Lên is in every build: its screen, and the tables from 0109.
const boardGames: FeatureModule[] = import.meta.env.DEV && import.meta.env.VITE_BOARD_GAMES === "1"
  ? [gamesModule as FeatureModule]
  : [tienLenModule as FeatureModule];
const modules = [homeModule, feedModule, todayModule, calendarModule, tasksModule, notificationsModule, chatModule, friendsModule, groupsModule, meetupsModule, presenceModule, meditationModule, momentsModule, statsModule, expensesModule, ...boardGames, feedbackModule, adminModule, cryptoModule, identityModule, menuModule];

// Keep existing routes and data available for notifications and old links, while removing these
// screens from the Menu/navigation and global-search entry points.
const hiddenNavigation = new Set(["today", "tasks", "stats", "meetups", "expenses"]);
export const registry = new ModuleRegistry(modules.map(module => hiddenNavigation.has(module.id)
  ? { ...module, navigation: [], searchItems: undefined }
  : module));
