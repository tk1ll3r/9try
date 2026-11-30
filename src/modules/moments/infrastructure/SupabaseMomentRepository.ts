import type { SupabaseClient } from "@supabase/supabase-js";
import { personName } from "../../../../supabase/functions/_shared/notificationTexts";
import { language } from "../../../kernel/i18n";
import { SignedFiles } from "../../../kernel/files";
import type { ArchivedMoment, GroupMoment, Moment, MomentArchiveCursor, MomentArchivePage, MomentArchivePerson, MomentDraft, MomentRepository, MomentViewer, Reaction } from "../domain/Moment";

/**
 * Photos in Supabase: the rows through SQL functions that ask on every call who may see what, the
 * files through a private bucket whose rule asks the same about the row that names the file.
 */
export class SupabaseMomentRepository implements MomentRepository {
  private readonly files: SignedFiles;

  constructor(private readonly db: SupabaseClient, private readonly userId: string) {
    this.files = new SignedFiles(db, "moments");
  }

  private async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  private async relationshipTags(ids: readonly string[]): Promise<Map<string, { userId: string; name: string; relationship: string }>> {
    if (!ids.length) return new Map();
    const rows = await this.call("list_moment_relationship_tags", { p_moment_ids: ids });
    return new Map((rows ?? []).map((row: any) => [row.moment_id, {
      userId: row.partner_id, name: personName(row.partner_name ?? "", language), relationship: row.relationship,
    }]));
  }

  async list(): Promise<Moment[]> {
    const rows = (await this.call("list_moments")) ?? [];
    const seenIds = new Set<string>();
    for (const row of rows as { id: string }[]) seenIds.add(row.id);
    const tags = await this.relationshipTags([...seenIds]);
    return rows.map((row: any): Moment => ({
      id: row.id, ownerId: row.owner_id, ownerName: personName(row.owner_name ?? "", language), ownerAvatarUrl: row.owner_avatar_url ?? null, path: row.path, mode: row.mode ?? null,
      modeLabel: row.mode_label ?? null, modeIcon: row.mode_icon ?? null, modeColor: row.mode_color ?? null,
      caption: row.caption ?? "", width: row.width, height: row.height, createdAt: row.created_at, expiresAt: row.expires_at, audience: row.audience,
      groupId: row.group_id ?? null, groupName: row.group_name ?? null,
      relationshipTag: tags.get(row.id) ?? null,
      mine: row.owner_id === this.userId, seen: row.seen, myReaction: row.my_reaction ?? null, views: row.views ?? 0, reactions: row.reactions ?? {},
      repostId: row.repost_id ?? null, reposterId: row.reposter_id ?? null, reposterName: row.reposter_name == null ? null : personName(row.reposter_name, language), mineRepost: !!row.mine_repost,
    }));
  }

  async archive(before?: MomentArchiveCursor, ownerId?: string): Promise<MomentArchivePage> {
    const limit = 30;
    const rows = (await this.call(ownerId ? "list_moment_archive_for_owner" : "list_moment_archive", {
      p_before_created_at: before?.createdAt ?? null,
      p_before_id: before?.id ?? null,
      p_limit: limit,
      ...(ownerId ? { p_owner_id: ownerId } : {}),
    })) ?? [];
    const tags = await this.relationshipTags(rows.map((row: any) => row.id));
    const items: ArchivedMoment[] = rows.map((row: any): ArchivedMoment => ({
      id: row.id, ownerId: row.owner_id, ownerName: personName(row.owner_name ?? "", language), ownerAvatarUrl: row.owner_avatar_url ?? null,
      path: row.path, mode: row.mode ?? null, modeLabel: row.mode_label ?? null, modeIcon: row.mode_icon ?? null,
      modeColor: row.mode_color ?? null, caption: row.caption ?? "", width: row.width, height: row.height,
      createdAt: row.created_at, audience: row.audience, relationshipTag: tags.get(row.id) ?? null, mine: row.owner_id === this.userId,
    }));
    const last = items.at(-1);
    return { items, next: items.length === limit && last ? { createdAt: last.createdAt, id: last.id } : null };
  }

  async archivePeople(): Promise<MomentArchivePerson[]> {
    return ((await this.call("list_moment_archive_people")) ?? []).map((row: any): MomentArchivePerson => ({
      ownerId: row.owner_id, ownerName: personName(row.owner_name ?? "", language), ownerAvatarUrl: row.owner_avatar_url ?? null,
      photoCount: Number(row.photo_count), mine: row.owner_id === this.userId,
    }));
  }

  addresses(paths: readonly string[]): Promise<Map<string, string>> { return this.files.addresses(paths); }

  async download(path: string): Promise<Blob> {
    return this.files.download(path);
  }

  async post(draft: MomentDraft): Promise<void> {
    const id = draft.id ?? crypto.randomUUID();
    const path = `${this.userId}/${id}.jpg`;
    try { await this.files.put(path, draft.blob, 86_400); }
    catch (cause) {
      // Trying again after a lost answer: the file is there already, from the first try.
      const failure = cause as { statusCode?: unknown; message?: unknown } | null;
      if (!(String(failure?.statusCode) === "409" || /already exists/i.test(String(failure?.message ?? "")))) throw cause;
    }
    try {
      await this.call("post_moment", {
        p_id: id, p_width: draft.width, p_height: draft.height, p_mode: draft.mode, p_caption: draft.caption,
        p_viewer_ids: draft.viewerIds, p_activate_mode: draft.activateMode, p_mode_minutes: draft.modeMinutes,
        p_relationship_user_id: draft.relationshipUserId,
        // Only when there is one: a server before 0100 knows no such parameter.
        ...(draft.groupId ? { p_group_id: draft.groupId } : {}),
      });
    } catch (cause) {
      // The server refused the photo: its file, which nobody else can read, is taken back at once.
      // When no answer came the photo may be posted all the same, so the file stays; if it is not,
      // the server's worker removes it within the hour.
      if ((cause as { code?: string } | null)?.code) await this.files.remove([path]);
      throw cause;
    }
  }

  async groupPhotos(groupId: string): Promise<GroupMoment[]> {
    return ((await this.call("list_group_moments", { p_group_id: groupId })) ?? []).map((row: any): GroupMoment => ({
      id: row.id, ownerId: row.owner_id, ownerName: personName(row.owner_name ?? "", language), path: row.path, caption: row.caption ?? "",
      width: row.width, height: row.height, createdAt: row.created_at,
    }));
  }

  async see(id: string): Promise<void> { await this.call("see_moment", { p_id: id }); }
  async react(id: string, reaction: Reaction | null): Promise<void> { await this.call("react_to_moment", { p_id: id, p_reaction: reaction }); }
  async repost(id: string, momentId: string): Promise<void> { await this.call("repost_moment", { p_id: id, p_moment_id: momentId }); }
  async unrepost(momentId: string): Promise<void> { await this.call("unrepost_moment", { p_moment_id: momentId }); }

  async remove(id: string): Promise<void> {
    await this.files.remove([await this.call("delete_moment", { p_id: id }) as string]);
  }

  async viewers(id: string): Promise<MomentViewer[]> {
    return ((await this.call("list_moment_views", { p_id: id })) ?? []).map((row: any): MomentViewer => ({
      userId: row.user_id, name: personName(row.display_name ?? "", language), avatarUrl: row.avatar_url ?? null, seenAt: row.seen_at, reaction: row.reaction ?? null,
    }));
  }

  async streakBadges(): Promise<Map<string, number>> {
    const rows = (await this.call("list_moment_streak_badges")) ?? [];
    return new Map(rows.map((row: any) => [row.user_id, Number(row.streak_days)]));
  }
}
