// The only file other features may import from this module.
import { lazyPart } from "../../kernel/lazyRoute";

/** The feed itself: the box to write a post and the posts. Its code loads when a screen shows it; render it inside a `Suspense`. */
export const FeedSection = lazyPart(() => import("./presentation/FeedSection").then(m => m.FeedSection));
export { useFeedNews } from "./presentation/useFeed";
