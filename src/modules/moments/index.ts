// The only file other features may import from this module.
import { lazyWidget } from "../../kernel/lazyRoute";
export { momentSignals } from "./domain/Moment";
export { MomentFrame } from "./presentation/MomentFrame";
export const GroupPhotos = lazyWidget(() => import("./presentation/GroupPhotos").then(m => m.GroupPhotos));
export const MomentCard = lazyWidget(() => import("./presentation/GroupPhotos").then(m => m.MomentCard));
export { useMomentPeople, useMoments, useMomentStreaks } from "./presentation/useMoments";
