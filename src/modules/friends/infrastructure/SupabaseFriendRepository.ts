import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlockedUser, FriendConnection, FriendRepository, FriendSuggestion, NewFriendHistory, RelationshipEvent, RelationshipInvite, SharedRelationship } from "../domain/Friend";
import { relationshipName } from "../domain/relationshipKinds";
import { t } from "../../../kernel/i18n";

/** Friend connections through SQL functions, which act as the signed-in user. */
export class SupabaseFriendRepository implements FriendRepository {
  constructor(private readonly db: SupabaseClient) {}

  async list(): Promise<FriendConnection[]> {
    const { data, error } = await this.db.rpc("list_friend_connections");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      userId: row.user_id,
      displayName: row.display_name || row.username || t("Người dùng"),
      username: row.username,
      avatarUrl: row.avatar_url,
      direction: row.direction,
      status: row.status,
      createdAt: row.created_at,
    }));
  }

  async suggest(count: number): Promise<FriendSuggestion[]> {
    const { data, error } = await this.db.rpc("suggest_friends", { p_count: count });
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      userId: row.user_id,
      displayName: row.display_name || row.username,
      username: row.username,
      avatarUrl: row.avatar_url,
      mutual: row.mutual ?? 0,
    }));
  }

  sendRequest(username: string) { return this.call("send_friend_request", { p_username: username.trim() }); }
  respond(requesterId: string, accept: boolean) { return this.call("respond_friend_request", { p_requester_id: requesterId, p_accept: accept }); }
  cancelRequest(addresseeId: string) { return this.call("cancel_friend_request", { p_addressee_id: addresseeId }); }
  remove(otherId: string) { return this.call("remove_friend", { p_other_id: otherId }); }
  block(otherId: string) { return this.call("block_user", { p_user_id: otherId }); }
  unblock(otherId: string) { return this.call("unblock_user", { p_user_id: otherId }); }
  claimInvite(token: string) { return this.callReturning<string>("claim_friend_invite", { p_token: token }); }
  setAvailabilityShare(otherId: string, enabled: boolean) { return this.call("set_user_availability_share", { p_user_id: otherId, p_enabled: enabled }); }

  async listBlocked(): Promise<BlockedUser[]> {
    const { data, error } = await this.db.rpc("list_blocked_users");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({ userId: row.user_id, displayName: row.display_name || row.username || t("Người dùng"), username: row.username }));
  }

  async createInvite() {
    const { data, error } = await this.db.rpc("create_friend_invite");
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error(t("Không tạo được liên kết kết bạn."));
    return { token: row.token as string, expiresAt: row.expires_at as string };
  }

  async availabilitySharedWith(): Promise<Set<string>> {
    const { data, error } = await this.db.from("availability_shares").select("user_id").not("user_id", "is", null);
    if (error) throw error;
    return new Set((data ?? []).map(row => row.user_id as string));
  }

  async pinned(): Promise<Set<string>> {
    const { data, error } = await this.db.from("friend_pins").select("friend_id");
    if (error) throw error;
    return new Set((data ?? []).map(row => row.friend_id as string));
  }

  setPinned(otherId: string, pinned: boolean) { return this.call("set_friend_pin", { p_friend_id: otherId, p_pinned: pinned }); }

  async relationshipInvites(): Promise<RelationshipInvite[]> {
    const { data, error } = await this.db.rpc("list_friend_relationship_invites");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      id: row.id, otherUserId: row.other_user_id, otherName: row.other_name || t("Người dùng"),
      otherAvatarUrl: row.other_avatar_url ?? null, direction: row.direction,
      relationship: relationshipName(row.kind, row.custom_label, row.relationship), kind: row.kind ?? "custom", customLabel: row.custom_label ?? null,
      purpose: row.purpose === "change" ? "change" : "create", createdAt: row.created_at,
    }));
  }

  async sharedRelationships(): Promise<SharedRelationship[]> {
    const { data, error } = await this.db.rpc("list_my_friend_relationships");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      friendId: row.friend_id, friendName: row.friend_name || t("Người dùng"), friendAvatarUrl: row.friend_avatar_url ?? null,
      relationship: relationshipName(row.kind, row.custom_label, row.relationship), kind: row.kind ?? "custom", customLabel: row.custom_label ?? null,
      kindSince: row.kind_since ?? row.created_at, createdAt: row.created_at, currentStreak: row.current_streak ?? 0, lastMessageAt: row.last_message_at ?? null,
    }));
  }

  async proposeRelationship(friendId: string, kind: string, customLabel: string | null): Promise<string> {
    const { data, error } = await this.db.rpc("propose_relationship", { p_friend_id: friendId, p_kind: kind, p_custom_label: customLabel?.trim() || null });
    if (error) throw error;
    return data as string;
  }

  endRelationship(friendId: string) { return this.call("end_relationship", { p_friend_id: friendId }); }

  async relationshipHistory(friendId: string): Promise<RelationshipEvent[]> {
    const { data, error } = await this.db.rpc("list_relationship_history", { p_friend_id: friendId });
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      event: row.event, kind: row.kind ?? null, label: relationshipName(row.kind, row.custom_label, row.label), byMe: row.by_me === true,
      reason: row.reason ?? null, createdAt: row.created_at,
    }));
  }

  respondRelationshipInvite(inviteId: string, accept: boolean) { return this.call("respond_friend_relationship_invite", { p_invite_id: inviteId, p_accept: accept }); }
  cancelRelationshipInvite(inviteId: string) { return this.call("cancel_friend_relationship_invite", { p_invite_id: inviteId }); }

  private async call(name: string, args: Record<string, unknown>): Promise<void> {
    const { error } = await this.db.rpc(name, args);
    if (error) throw error;
  }

  /** Calls a Supabase RPC and returns the scalar result it emits. */
  private async callReturning<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }

  async newFriendHistory(): Promise<NewFriendHistory> {
    const { data, error } = await this.db.rpc("my_new_friend_history");
    if (error) throw error;
    return (data as NewFriendHistory | null) ?? "week";
  }

  async setNewFriendHistory(choice: NewFriendHistory): Promise<void> {
    const { error } = await this.db.rpc("set_new_friend_history", { p_choice: choice });
    if (error) throw error;
  }
}
