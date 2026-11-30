// The only file other features may import from this module.
import { lazyWidget } from "../../kernel/lazyRoute";
export { ReminderCard } from "./presentation/ReminderCard";
export const QuickPushSetup = lazyWidget(() => import("./presentation/QuickPushSetup").then(m => m.QuickPushSetup));
