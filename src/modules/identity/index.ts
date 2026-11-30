// The only file other features may import from this module.
import { lazyWidget } from "../../kernel/lazyRoute";
export const ProfileReminder = lazyWidget(() => import("./presentation/ProfileReminder").then(m => m.ProfileReminder));
export { AccountMenu } from "./presentation/AccountMenu";
export const ProfileCardDialog = lazyWidget(() => import("./presentation/ProfileCardDialog").then(m => m.ProfileCardDialog));
export const QuickProfileSetup = lazyWidget(() => import("./presentation/QuickProfileSetup").then(m => m.QuickProfileSetup));
export { useProfile } from "./presentation/useProfile";
