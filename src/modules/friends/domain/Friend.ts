/** Everything, the 7 days before the friendship and on, or only from the day of the friendship. */
export type NewFriendHistory = "all" | "week" | "none";

export interface FriendConnection {
  userId: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  direction: "incoming" | "outgoing";
  status: "pending" | "accepted" | "declined" | "canceled";
  createdAt: string;
}

export interface BlockedUser {
  userId: string;
  displayName: string;
  username: string | null;
}

/** A private inbox item for a mutual relationship proposal between the signed-in user and a friend. */
export interface RelationshipInvite {
  id: string;
  otherUserId: string;
  otherName: string;
  otherAvatarUrl: string | null;
  direction: "incoming" | "outgoing";
  /** The kind's name in the app's language. */
  relationship: string;
  kind: string;
  customLabel: string | null;
  /** "change" when the two already share a relationship and this proposes another kind. */
  purpose: "create" | "change";
  createdAt: string;
}

/** A line of the history between two friends. */
export interface RelationshipEvent {
  event: "started" | "changed" | "ended";
  kind: string | null;
  label: string;
  byMe: boolean;
  reason: "ended" | "unfriended" | "cleanup" | null;
  createdAt: string;
}

/** A relationship both friends have accepted. */
export interface SharedRelationship {
  friendId: string;
  friendName: string;
  friendAvatarUrl: string | null;
  /** The kind's name in the app's language. */
  relationship: string;
  kind: string;
  customLabel: string | null;
  /** When the current kind began; `createdAt` is when the relationship began. */
  kindSince: string;
  createdAt: string;
  /** Consecutive Vietnam calendar days with at least one direct message. */
  currentStreak: number;
  lastMessageAt: string | null;
}

/** The signed-in user's connections. Every method acts as that user. */
/** Someone offered as a friend: not connected with the person yet. */
export interface FriendSuggestion {
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  /** Friends the two already share. */
  mutual: number;
}

export interface FriendRepository {
  list(): Promise<FriendConnection[]>;
  /** A few people at random to befriend; some accounts are never offered. */
  suggest(count: number): Promise<FriendSuggestion[]>;
  sendRequest(username: string): Promise<void>;
  respond(requesterId: string, accept: boolean): Promise<void>;
  /** How far back a friend made from now on sees one's posts and photos. */
  newFriendHistory(): Promise<NewFriendHistory>;
  setNewFriendHistory(choice: NewFriendHistory): Promise<void>;
  cancelRequest(addresseeId: string): Promise<void>;
  remove(otherId: string): Promise<void>;
  block(otherId: string): Promise<void>;
  unblock(otherId: string): Promise<void>;
  listBlocked(): Promise<BlockedUser[]>;
  /** A new personal link token. Any earlier link stops working. */
  createInvite(): Promise<{ token: string; expiresAt: string }>;
  /** Claims the invite and returns the inviter's UUID. */
  claimInvite(token: string): Promise<string>;
  /** Ids of the friends who may see this user's busy times. */
  availabilitySharedWith(): Promise<Set<string>>;
  setAvailabilityShare(otherId: string, enabled: boolean): Promise<void>;
  /** Ids of the friends the user pinned. Pins are private to the user. */
  pinned(): Promise<Set<string>>;
  setPinned(otherId: string, pinned: boolean): Promise<void>;
  relationshipInvites(): Promise<RelationshipInvite[]>;
  sharedRelationships(): Promise<SharedRelationship[]>;
  /** A new relationship, or a change to the current one; the friend accepts or declines. */
  proposeRelationship(friendId: string, kind: string, customLabel: string | null): Promise<string>;
  /** Ends it at once; it needs nobody's consent. */
  endRelationship(friendId: string): Promise<void>;
  relationshipHistory(friendId: string): Promise<RelationshipEvent[]>;
  respondRelationshipInvite(inviteId: string, accept: boolean): Promise<void>;
  cancelRelationshipInvite(inviteId: string): Promise<void>;
}
