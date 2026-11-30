// The only file other features may import from this module.
import { lazyWidget } from "../../kernel/lazyRoute";
export type { FriendConnection } from "./domain/Friend";
export const InviteFriends = lazyWidget(() => import("./presentation/InviteFriends").then(m => m.InviteFriends));
export const FriendSuggestions = lazyWidget(() => import("./presentation/FriendSuggestions").then(m => m.FriendSuggestions));
export const PeoplePicker = lazyWidget(() => import("./presentation/PeoplePicker").then(m => m.PeoplePicker));
export const RelationshipInviteDialog = lazyWidget(() => import("./presentation/RelationshipInviteDialog").then(m => m.RelationshipInviteDialog));
export { useAcceptedFriends, useFriendPins, useRelationshipInvites, useSharedRelationships } from "./presentation/useFriends";
export { relationshipEmoji, relationshipKindColor } from "./domain/relationshipKinds";
