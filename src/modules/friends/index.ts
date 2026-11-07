// The only file other features may import from this module.
export type { FriendConnection } from "./domain/Friend";
export { PeoplePicker } from "./presentation/PeoplePicker";
export { RelationshipInviteDialog } from "./presentation/RelationshipInviteDialog";
export { useAcceptedFriends, useFriendPins, useRelationshipInvites, useSharedRelationships } from "./presentation/useFriends";
export { relationshipEmoji, relationshipKindColor } from "./domain/relationshipKinds";
