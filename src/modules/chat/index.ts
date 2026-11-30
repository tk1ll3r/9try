// The only file other features may import from this module.
import { lazyWidget } from "../../kernel/lazyRoute";
export { chatSignals } from "./domain/Chat";
export { DiscussionButton } from "./presentation/DiscussionButton";
export const ShareToChatButton = lazyWidget(() => import("./presentation/ShareToChatButton").then(m => m.ShareToChatButton));
export { chatKey, useConversations, useRooms } from "./presentation/useChat";
