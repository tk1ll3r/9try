// The only file other features may import from this module.
import { lazyWidget } from "../../kernel/lazyRoute";
export { onlineLabel } from "./domain/Online";
export { useFriendPresence } from "./presentation/useOnline";
export { useFriendModes } from "./presentation/useFriendModes";
// The top of the home screen: friends' modes, the person's own mode, then the photos of the day.
export { ModeNow } from "./presentation/ModeNow";
export { useCustomModes, useCreateCustomMode } from "./presentation/useCustomModes";
export const CustomModeDialog = lazyWidget(() => import("./presentation/CustomModeDialog").then(m => m.CustomModeDialog));
export type { CustomActivityMode, CustomModeIcon } from "./domain/ActivityMode";
// The catalog of activities: its name, icon and color by key, and the ones offered for one tap.
export { choiceOf, choices, modeInkColor, modeOnColor, quickDefaults, type ModeChoice } from "./presentation/modes";
