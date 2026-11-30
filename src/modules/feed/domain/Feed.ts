import { t } from "../../../kernel/i18n";
import type { Reaction, ReactionCounts } from "../../../kernel/reactions";
import type { Music } from "./music";

/** A post's photo is redrawn to this before it leaves the device. The bucket takes 512 kB at most. */
export const photoLimits = { maxSide: 1440, maxBytes: 380_000 } as const;
export const bodyLength = 1000;
export const commentLength = 500;
export const pageSize = 12;

export interface PostPhoto { path: string; width: number; height: number }

/** Something a person shared with their friends: words, a photo, a piece of music, or any mix of them. */
export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  photo: PostPhoto | null;
  music: Music | null;
  /** The time that sorts the row: when the post was written, or for someone's share of it, when it was shared. */
  createdAt: string;
  /** When the post itself was written. The same as `createdAt` unless the row is a share. */
  postedAt: string;
  /** When its words were last corrected, or null when they never were. */
  editedAt: string | null;
  mine: boolean;
  reactions: ReactionCounts;
  myReaction: Reaction | null;
  commentCount: number;
  /** Set when this row is someone sharing the post again. The post's own id stays `id`. */
  repostId: string | null;
  reposterId: string | null;
  reposterName: string | null;
  /** The signed-in person has already shared this post again. */
  mineRepost: boolean;
  /** Shown already, but the server has not confirmed it yet. */
  pending?: boolean;
  /** For a post that is still on its way: its photo as the device holds it. */
  preview?: string;
  /** Pinned at the top of the feed: by an app admin for everyone, and/or by this person for themselves. */
  pin?: { everyone: boolean; me: boolean };
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  /** The comment this one answers, and that person's name, when it answers one. */
  replyTo: string | null;
  replyAuthor: string | null;
  hearts: number;
  mineHeart: boolean;
  pending?: boolean;
}

/** One person's reaction to a post, for the list of who reacted. */
export interface PostReactor { userId: string; name: string; reaction: Reaction }

export interface PostDraft {
  /** Made by the caller, so posting again after a lost answer posts nothing twice. */
  id: string;
  body: string;
  photo: { blob: Blob; width: number; height: number } | null;
  music: Music | null;
}

export interface FeedCursor { createdAt: string; id: string }

/** The signed-in person's feed: their own posts and their friends'. */
export interface FeedRepository {
  /** One page, newest first, older than `before` when given. */
  page(before?: FeedCursor): Promise<Post[]>;
  /** One post by its id. Rejects when it is gone or not for this person. */
  post(id: string): Promise<Post>;
  publish(draft: PostDraft): Promise<void>;
  /** Corrects the words of one's own post. A post of words alone cannot be emptied. */
  edit(id: string, body: string): Promise<void>;
  /** Removes one's own post for everyone, and its photo. */
  remove(id: string): Promise<void>;
  /** One reaction per person per post; null takes it back. */
  react(id: string, reaction: Reaction | null): Promise<void>;
  /** Who reacted to the post and with what, newest first. */
  reactors(id: string): Promise<PostReactor[]>;
  comments(postId: string): Promise<PostComment[]>;
  /** `replyTo` is the comment this one answers, or null when it stands on its own. */
  comment(id: string, postId: string, body: string, replyTo: string | null): Promise<void>;
  /** One heart per person. `on` false takes it back. */
  heartComment(id: string, on: boolean): Promise<void>;
  removeComment(id: string): Promise<void>;
  /** Shares a friend's post onto one's own board. `id` is chosen by the device, so a repeat adds nothing. */
  repost(id: string, postId: string): Promise<void>;
  /** Takes that share back. */
  unrepost(postId: string): Promise<void>;
  /** Where the photos can be loaded from, by the name of the file. */
  addresses(paths: readonly string[]): Promise<Map<string, string>>;
  /** The pinned posts at the top of the person's feed: those for everyone first, then their own. */
  pins(): Promise<Post[]>;
  /** Pins a post for oneself, or (for an app admin) for everyone; `on` false takes the pin off. */
  pin(id: string, forEveryone: boolean, on: boolean): Promise<void>;
  /** The feed has been looked at: the inbox lines about friends' new posts are read, a push still waiting is not sent. */
  markSeen(): Promise<void>;
}

/** Whether there is anything to post. */
export const canPublish = (draft: Pick<PostDraft, "body" | "photo" | "music">) => draft.body.trim().length > 0 || !!draft.photo || !!draft.music;

/** "vừa xong", "12 phút", "3 giờ", "Hôm qua", then the date. */
export function postTime(createdAt: string, now: number, locale: string): string {
  const then = Date.parse(createdAt);
  const minutes = Math.max(0, Math.floor((now - then) / 60_000));
  if (minutes < 1) return t("vừa xong");
  if (minutes < 60) return t("{0} phút trước", minutes);
  if (minutes < 24 * 60) return t("{0} giờ trước", Math.floor(minutes / 60));
  if (minutes < 48 * 60) return t("Hôm qua");
  const date = new Date(then);
  return date.toLocaleDateString(locale, { day: "numeric", month: "numeric", ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

/** The cursor that asks for the page after `posts`, or undefined when that page was the last. */
export function nextCursor(posts: readonly Post[]): FeedCursor | undefined {
  const last = posts[posts.length - 1];
  return posts.length >= pageSize && last ? { createdAt: last.createdAt, id: last.repostId ?? last.id } : undefined;
}

/**
 * The comments in the order they are read: each comment that stands on its own, oldest first, followed
 * by the answers to it and to its answers, oldest first. An answer whose comment is gone, or is not in
 * the list, stands on its own.
 */
export function threadOrder<Comment extends Pick<PostComment, "id" | "replyTo">>(comments: readonly Comment[]): Comment[] {
  const byId = new Map(comments.map(comment => [comment.id, comment] as const));
  const rootOf = (comment: Comment): string => {
    let at = comment;
    // A chain is as long as the list at most; the counter also ends a loop that bad data could make.
    for (let steps = 0; steps < comments.length; steps++) {
      const parent = at.replyTo ? byId.get(at.replyTo) : undefined;
      if (!parent) break;
      at = parent;
    }
    return at.id;
  };
  const threads = new Map<string, Comment[]>();
  for (const comment of comments) {
    const root = rootOf(comment);
    const thread = threads.get(root);
    if (thread) thread.push(comment); else threads.set(root, [comment]);
  }
  // A thread starts where its first comment stands in the list; that comment is its root unless the data loops.
  return [...threads.entries()].flatMap(([root, thread]) => [...thread.filter(comment => comment.id === root), ...thread.filter(comment => comment.id !== root)]);
}

/** How many posts of other people are newer than `seenAt`, among the ones the screen holds. */
export function newPostCount(posts: readonly Pick<Post, "mine" | "createdAt" | "reposterId" | "pending">[], seenAt: number, me: string): number {
  return posts.filter(post => !post.pending && (post.reposterId ? post.reposterId !== me : !post.mine) && Date.parse(post.createdAt) > seenAt).length;
}
