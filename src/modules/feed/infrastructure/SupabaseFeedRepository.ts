import type { SupabaseClient } from "@supabase/supabase-js";
import { personName } from "../../../../supabase/functions/_shared/notificationTexts";
import { language } from "../../../kernel/i18n";
import { SignedFiles } from "../../../kernel/files";
import type { Reaction } from "../../../kernel/reactions";
import { pageSize, type FeedCursor, type FeedRepository, type Post, type PostComment, type PostDraft, type PostReactor } from "../domain/Feed";
import { musicFrom } from "../domain/music";

/**
 * The feed in Supabase: the rows through SQL functions that ask on every call who may see what, a
 * post's photo through a private bucket whose rule asks the same about the post that names the file.
 */
export class SupabaseFeedRepository implements FeedRepository {
  private readonly files: SignedFiles;

  constructor(private readonly db: SupabaseClient, private readonly userId: string) {
    this.files = new SignedFiles(db, "feed");
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows as the database gives them.
  private async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toPost = (row: any): Post => ({
    id: row.id, authorId: row.author_id, authorName: personName(row.author_name ?? "", language), body: row.body ?? "",
    photo: row.photo_path ? { path: row.photo_path, width: row.photo_width, height: row.photo_height } : null,
    music: musicFrom(row.music), createdAt: row.created_at, postedAt: row.posted_at ?? row.created_at, editedAt: row.edited_at ?? null, mine: row.author_id === this.userId,
    reactions: row.reactions ?? {}, myReaction: row.my_reaction ?? null, commentCount: row.comment_count ?? 0,
    repostId: row.repost_id ?? null, reposterId: row.reposter_id ?? null, reposterName: row.reposter_name == null ? null : personName(row.reposter_name, language), mineRepost: !!row.mine_repost,
  });

  async page(before?: FeedCursor): Promise<Post[]> {
    const rows = await this.call("list_feed", { p_before_created_at: before?.createdAt ?? null, p_before_id: before?.id ?? null, p_limit: pageSize });
    return (rows ?? []).map(this.toPost);
  }

  async post(id: string): Promise<Post> {
    const rows = await this.call("get_feed_post", { p_id: id });
    if (!rows?.length) throw new Error("post not found");
    return this.toPost(rows[0]);
  }

  async publish(draft: PostDraft): Promise<void> {
    const path = `${this.userId}/${draft.id}.jpg`;
    if (draft.photo) await this.files.put(path, draft.photo.blob, 31_536_000);
    try {
      await this.call("post_to_feed", {
        p_id: draft.id, p_body: draft.body, p_photo_width: draft.photo?.width ?? null, p_photo_height: draft.photo?.height ?? null,
        p_music: draft.music ? { provider: draft.music.provider, kind: draft.music.kind, id: draft.music.id, title: draft.music.title, cover: draft.music.cover, ...(draft.music.artist ? { artist: draft.music.artist } : {}) } : null,
      });
    } catch (cause) {
      // The server refused the post: its file, which nobody else can read, is taken back at once. When no
      // answer came the post may stand all the same, so the file stays; the server's worker removes a file
      // that no post names.
      if (draft.photo && (cause as { code?: string } | null)?.code) await this.files.remove([path]).catch(() => undefined);
      throw cause;
    }
  }

  async edit(id: string, body: string): Promise<void> { await this.call("edit_feed_post", { p_id: id, p_body: body }); }

  async remove(id: string): Promise<void> {
    const file = await this.call("delete_feed_post", { p_id: id }) as string | null;
    if (file) await this.files.remove([file]).catch(() => undefined);
  }

  async react(id: string, reaction: Reaction | null): Promise<void> { await this.call("react_to_feed_post", { p_id: id, p_reaction: reaction }); }

  async reactors(id: string): Promise<PostReactor[]> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ((await this.call("list_feed_reactions", { p_id: id })) ?? []).map((row: any): PostReactor => ({ userId: row.user_id, name: row.name ?? "", reaction: row.reaction }));
  }

  async comments(postId: string): Promise<PostComment[]> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ((await this.call("list_feed_comments", { p_post_id: postId })) ?? []).map((row: any): PostComment => ({
      id: row.id, authorId: row.author_id, authorName: personName(row.author_name ?? "", language), body: row.body, createdAt: row.created_at,
      replyTo: row.reply_to ?? null, replyAuthor: row.reply_author ?? null, hearts: row.hearts ?? 0, mineHeart: row.mine_heart ?? false,
    }));
  }

  async comment(id: string, postId: string, body: string, replyTo: string | null): Promise<void> {
    await this.call("comment_on_feed_post", { p_id: id, p_post_id: postId, p_body: body, p_reply_to: replyTo });
  }
  async heartComment(id: string, on: boolean): Promise<void> { await this.call("react_to_feed_comment", { p_id: id, p_on: on }); }
  async removeComment(id: string): Promise<void> { await this.call("delete_feed_comment", { p_id: id }); }
  async repost(id: string, postId: string): Promise<void> { await this.call("repost_feed_post", { p_id: id, p_post_id: postId }); }
  async unrepost(postId: string): Promise<void> { await this.call("unrepost_feed_post", { p_post_id: postId }); }

  addresses(paths: readonly string[]): Promise<Map<string, string>> { return this.files.addresses(paths); }

  async pins(): Promise<Post[]> {
    // A server without pins has none.
    const rows = await this.call("list_feed_pins").catch(() => []);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (rows ?? []).map((row: any) => ({ ...this.toPost(row), pin: { everyone: !!row.for_everyone, me: !!row.for_me } }));
  }
  async pin(id: string, forEveryone: boolean, on: boolean): Promise<void> {
    await this.call("pin_feed_post", { p_id: id, p_for_everyone: forEveryone, p_pinned: on });
  }

  async markSeen(): Promise<void> {
    await this.call("mark_feed_seen");
  }
}
