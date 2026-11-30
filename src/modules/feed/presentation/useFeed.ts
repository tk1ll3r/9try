import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { errorMessage } from "../../../kernel/errors";
import { missedEventMs, onRealtimeEvent } from "../../../kernel/realtime";
import { refreshNewestPage, type NewestPageRule } from "../../../kernel/newestPage";
import { shareById } from "../../../kernel/shareById";
import { withReaction, type Reaction } from "../../../kernel/reactions";
import { useModule, useUserId } from "../../../kernel/session";
import { useAcceptedFriends } from "../../friends";
import { useProfile } from "../../identity";
import { newPostCount, nextCursor, pageSize, type FeedCursor, type Post, type PostComment, type PostDraft } from "../domain/Feed";
import { feedModule } from "../feed.module";
import { t } from "../../../kernel/i18n";

export const feedKey = ["feed"] as const;
const postsKey = [...feedKey, "posts"] as const;
const pinsKey = [...feedKey, "pins"] as const;
const postKey = (id: string) => [...feedKey, "post", id] as const;
const commentsKey = (postId: string) => [...feedKey, "comments", postId] as const;
const reactorsKey = (postId: string) => [...feedKey, "reactors", postId] as const;
type Pages = InfiniteData<Post[], FeedCursor | undefined>;
const none = new Map<string, string>();
/** A photo the device just posted, kept until its signed address is ready so the picture does not vanish in between. */
const heldPreviews = new Map<string, string>();

/** The local picture of a post that was just published, if the signed address is not ready yet. */
export function heldPreview(postId: string): string | undefined {
  return heldPreviews.get(postId);
}

/** Drops that picture once the signed address is on screen, or when the post never went out. */
export function releaseHeldPreview(postId: string) {
  const url = heldPreviews.get(postId);
  if (!url) return;
  heldPreviews.delete(postId);
  URL.revokeObjectURL(url);
}

/** A post and its share carry the same id; the feed tells them apart by this. */
const postKeyOf = (post: Post) => `${post.repostId ?? "post"}-${post.id}`;
const newestRule: NewestPageRule<Post> = { pageSize, keyOf: postKeyOf, timeOf: post => post.createdAt, waiting: post => !!post.pending };
/** How many screens hold the feed now: the realtime event is listened to once, whatever their number. */
let feedListeners = 0;
let stopFeedListener: (() => void) | null = null;

/**
 * The feed, a page at a time. The realtime "feed" event (a friend posts, reacts, comments) reads its newest page
 * at once and puts it in place: one request however far down the reader has scrolled, where every page was read
 * again before, one after another (refreshNewestPage). The timer covers a missed event.
 */
export function useFeedPages() {
  const { repository } = useModule(feedModule);
  const queries = useQueryClient();
  useEffect(() => {
    feedListeners += 1;
    if (feedListeners === 1) stopFeedListener = onRealtimeEvent("feed", () => void refreshNewestPage(queries, postsKey, () => repository.page(undefined), newestRule));
    return () => {
      feedListeners -= 1;
      if (feedListeners === 0) { stopFeedListener?.(); stopFeedListener = null; }
    };
  }, [queries, repository]);
  return useInfiniteQuery({
    queryKey: postsKey,
    queryFn: ({ pageParam }) => repository.page(pageParam),
    initialPageParam: undefined as FeedCursor | undefined,
    getNextPageParam: nextCursor,
    refetchInterval: missedEventMs,
    staleTime: missedEventMs,
    // Posts that did not change stay the same objects, so their cards (memo) are not drawn again when a new post
    // comes on top. A post and its repost share an id; the key tells them apart, as the feed's own list does.
    structuralSharing: (old, next) => shareById(old as Pages | undefined, next as Pages, postKeyOf),
  });
}

/** The pinned posts at the top of the feed. */
export function useFeedPins() {
  const { repository } = useModule(feedModule);
  return useQuery({ queryKey: pinsKey, queryFn: () => repository.pins(), refetchInterval: missedEventMs, staleTime: 60_000 });
}

/** One post, for its own screen. It starts from the feed's copy when the feed has one. */
export function usePost(id: string) {
  const { repository } = useModule(feedModule);
  const queries = useQueryClient();
  return useQuery({
    queryKey: postKey(id), queryFn: () => repository.post(id), staleTime: missedEventMs,
    initialData: () => queries.getQueryData<Pages>(postsKey)?.pages.flat().find(post => post.id === id && !post.repostId),
    initialDataUpdatedAt: () => queries.getQueryState(postsKey)?.dataUpdatedAt,
  });
}

/** Where to load these photos from, by the name of the file. Empty until the server has answered. */
export function usePhotoAddresses(paths: readonly string[]): Map<string, string> {
  const { repository } = useModule(feedModule);
  const key = [...paths].sort().join();
  return useQuery({
    queryKey: [...feedKey, "addresses", key], queryFn: () => repository.addresses(paths), enabled: paths.length > 0,
    // An address works for a week; the repository signs again only what is about to stop working.
    staleTime: 6 * 60 * 60_000, placeholderData: keepPreviousData,
  }).data ?? none;
}

/** A face for everyone the feed can show: the person's friends and the person. */
export function useFaces(): (userId: string) => string | null {
  const friends = useAcceptedFriends();
  const me = useUserId();
  const mine = useProfile().data?.avatarUrl ?? null;
  return useMemo(() => {
    const faces = new Map(friends.map(friend => [friend.userId, friend.avatarUrl] as const));
    faces.set(me, mine);
    return userId => faces.get(userId) ?? null;
  }, [friends, me, mine]);
}

/** Applies `change` to a post wherever the cache holds it: in the feed's pages and on its own screen. */
function useEditCachedPost() {
  const queries = useQueryClient();
  return (id: string, change: (post: Post) => Post) => {
    queries.setQueryData<Pages>(postsKey, data => data && { ...data, pages: data.pages.map(page => page.map(post => post.id === id ? change(post) : post)) });
    queries.setQueryData<Post>(postKey(id), post => post && change(post));
  };
}

/** Posting. The post is on screen at once, marked as on its way; a refusal takes it out again and says why. */
export function usePublish(onFailed: (draft: PostDraft, reason: string) => void) {
  const { repository } = useModule(feedModule);
  const queries = useQueryClient();
  const me = useUserId();
  const name = useProfile().data?.displayName ?? "";
  return useMutation({
    mutationFn: (draft: PostDraft) => repository.publish(draft),
    onMutate: async draft => {
      await queries.cancelQueries({ queryKey: postsKey });
      const preview = draft.photo ? URL.createObjectURL(draft.photo.blob) : undefined;
      if (preview) heldPreviews.set(draft.id, preview);
      const now = new Date().toISOString();
      const post: Post = {
        id: draft.id, authorId: me, authorName: name, body: draft.body.trim(), music: draft.music, createdAt: now, postedAt: now, editedAt: null, mine: true,
        photo: draft.photo ? { path: "", width: draft.photo.width, height: draft.photo.height } : null,
        preview,
        reactions: {}, myReaction: null, commentCount: 0, pending: true,
        repostId: null, reposterId: null, reposterName: null, mineRepost: false,
      };
      queries.setQueryData<Pages>(postsKey, data => data ? { ...data, pages: [[post, ...data.pages[0] ?? []], ...data.pages.slice(1)] } : { pages: [[post]], pageParams: [undefined] });
      return post;
    },
    onError: (cause, draft) => {
      queries.setQueryData<Pages>(postsKey, data => data && { ...data, pages: data.pages.map(page => page.filter(item => item.id !== draft.id)) });
      releaseHeldPreview(draft.id);
      onFailed(draft, errorMessage(cause, t("Chưa đăng được bài. Hãy thử lại.")));
    },
    onSuccess: () => queries.invalidateQueries({ queryKey: postsKey }),
  });
}

/** What a reader does with a post: react, share it again, and for one's own, remove. A reaction shows before the server answers. */
export function usePostActions() {
  const { repository } = useModule(feedModule);
  const queries = useQueryClient();
  const me = useUserId();
  const name = useProfile().data?.displayName ?? "";
  const editCached = useEditCachedPost();
  const lock = useRef(false);
  const react = useMutation({
    mutationFn: ({ post, reaction }: { post: Post; reaction: Reaction | null }) => repository.react(post.id, reaction),
    onMutate: ({ post, reaction }) => { editCached(post.id, item => ({ ...item, myReaction: reaction, reactions: withReaction(item.reactions, item.myReaction, reaction) })); },
    // The count is put right by the reload either way.
    onSettled: (_done, _cause, { post }) => Promise.all([queries.invalidateQueries({ queryKey: postsKey }), queries.invalidateQueries({ queryKey: reactorsKey(post.id) })]),
  });
  const edit = useMutation({
    mutationFn: ({ post, body }: { post: Post; body: string }) => repository.edit(post.id, body),
    onMutate: async ({ post, body }) => {
      await queries.cancelQueries({ queryKey: postsKey });
      const previous = { body: post.body, editedAt: post.editedAt };
      editCached(post.id, item => ({ ...item, body, editedAt: new Date().toISOString() }));
      return previous;
    },
    onError: (_cause, { post }, previous) => { if (previous) editCached(post.id, item => ({ ...item, ...previous })); },
    onSettled: () => queries.invalidateQueries({ queryKey: postsKey }),
  });
  const remove = useMutation({
    mutationFn: (post: Post) => repository.remove(post.id),
    onMutate: async post => {
      await queries.cancelQueries({ queryKey: postsKey });
      const previous = queries.getQueryData<Pages>(postsKey);
      const previousPins = queries.getQueryData<Post[]>(pinsKey);
      queries.setQueryData<Pages>(postsKey, data => data && { ...data, pages: data.pages.map(page => page.filter(item => item.id !== post.id)) });
      queries.setQueryData<Post[]>(pinsKey, items => items?.filter(item => item.id !== post.id));
      return { previous, previousPins };
    },
    onError: (_cause, _post, context) => {
      if (context?.previous) queries.setQueryData(postsKey, context.previous);
      if (context?.previousPins) queries.setQueryData(pinsKey, context.previousPins);
    },
    onSuccess: (_done, post) => {
      queries.removeQueries({ queryKey: postKey(post.id) });
    },
    onSettled: () => Promise.all([
      queries.invalidateQueries({ queryKey: pinsKey }),
      queries.invalidateQueries({ queryKey: postsKey }),
    ]),
  });
  const sharing = useMutation({
    mutationFn: ({ post, id, on }: { post: Post; id: string; on: boolean }) => on ? repository.repost(id, post.id) : repository.unrepost(post.id),
    onMutate: async ({ post, id, on }) => {
      await queries.cancelQueries({ queryKey: postsKey });
      const previous = queries.getQueryData<Pages>(postsKey);
      const previousPost = queries.getQueryData<Post>(postKey(post.id));
      queries.setQueryData<Post>(postKey(post.id), item => item && { ...item, mineRepost: on });
      if (on) {
        const banner: Post = {
          ...post, repostId: id, reposterId: me, reposterName: name || t("Bạn"), mineRepost: true, createdAt: new Date().toISOString(), preview: undefined,
        };
        queries.setQueryData<Pages>(postsKey, data => data && {
          ...data, pages: data.pages.map((page, index) => {
            const marked = page.map(item => item.id === post.id ? { ...item, mineRepost: true } : item);
            return index === 0 ? [banner, ...marked] : marked;
          }),
        });
      } else {
        queries.setQueryData<Pages>(postsKey, data => data && {
          ...data, pages: data.pages.map(page => page
            .filter(item => !(item.id === post.id && item.reposterId === me))
            .map(item => item.id === post.id ? { ...item, mineRepost: false } : item)),
        });
      }
      return { previous, previousPost };
    },
    onError: (_cause, vars, context) => {
      if (context?.previous) queries.setQueryData(postsKey, context.previous);
      queries.setQueryData(postKey(vars.post.id), context?.previousPost);
    },
    onSettled: () => queries.invalidateQueries({ queryKey: postsKey }),
  });
  const pinning = useMutation({
    mutationFn: ({ post, forEveryone, on }: { post: Post; forEveryone: boolean; on: boolean }) => repository.pin(post.id, forEveryone, on),
    onSettled: () => queries.invalidateQueries({ queryKey: pinsKey }),
  });
  // The steps a card is given stay the same functions from one drawing to the next, so a card (memo) is drawn again
  // only when its own post changes: new functions each time made every card of the feed draw again on any change.
  const latest = useRef({ pinning, react, sharing, remove, edit });
  latest.current = { pinning, react, sharing, remove, edit };
  const steps = useMemo(() => ({
    pin: (post: Post, forEveryone: boolean, on: boolean) => latest.current.pinning.mutate({ post, forEveryone, on }),
    react: (post: Post, reaction: Reaction | null) => { if (!post.pending) latest.current.react.mutate({ post, reaction }); },
    repost: (post: Post) => {
      if (post.mine || post.pending || lock.current) return;
      lock.current = true;
      latest.current.sharing.mutate({ post, id: crypto.randomUUID(), on: !post.mineRepost }, { onSettled: () => { lock.current = false; } });
    },
    remove: (post: Post) => latest.current.remove.mutateAsync(post),
    /** Corrects the words. Rejects with the reason, ready to show, when the server refuses; the old words are back by then. */
    edit: (post: Post, body: string) => latest.current.edit.mutateAsync({ post, body }).catch(cause => { throw new Error(errorMessage(cause, t("Chưa lưu được bài. Hãy thử lại."))); }),
  }), []);
  return {
    ...steps,
    removing: remove.isPending,
    error: react.isError || sharing.isError || pinning.isError ? errorMessage(react.error ?? sharing.error ?? pinning.error, t("Thao tác chưa thành công. Hãy thử lại.")) : remove.isError ? errorMessage(remove.error, t("Chưa xóa được bài. Hãy thử lại.")) : "",
  };
}

/** The comments under one post, and writing or removing one. A new comment shows before the server answers. */
export function useComments(postId: string, enabled: boolean) {
  const { repository } = useModule(feedModule);
  const queries = useQueryClient();
  const me = useUserId();
  const name = useProfile().data?.displayName ?? "";
  const edit = useEditCachedPost();
  const key = commentsKey(postId);
  const list = useQuery({ queryKey: key, queryFn: () => repository.comments(postId), enabled, staleTime: missedEventMs });
  const settle = () => Promise.all([queries.invalidateQueries({ queryKey: key }), queries.invalidateQueries({ queryKey: postsKey })]);
  const add = useMutation({
    mutationFn: (comment: PostComment) => repository.comment(comment.id, postId, comment.body, comment.replyTo),
    onMutate: async comment => {
      await queries.cancelQueries({ queryKey: key });
      queries.setQueryData<PostComment[]>(key, items => [...items ?? [], comment]);
      edit(postId, post => ({ ...post, commentCount: post.commentCount + 1 }));
    },
    onError: (_cause, comment) => {
      queries.setQueryData<PostComment[]>(key, items => items?.filter(item => item.id !== comment.id));
      edit(postId, post => ({ ...post, commentCount: Math.max(0, post.commentCount - 1) }));
    },
    onSettled: settle,
  });
  const heart = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => repository.heartComment(id, on),
    onMutate: async ({ id, on }) => {
      await queries.cancelQueries({ queryKey: key });
      const previous = queries.getQueryData<PostComment[]>(key);
      queries.setQueryData<PostComment[]>(key, items => items?.map(item => item.id !== id ? item : { ...item, mineHeart: on, hearts: Math.max(0, item.hearts + (on ? 1 : -1)) }));
      return { previous };
    },
    onError: (_cause, _next, context) => { if (context?.previous) queries.setQueryData(key, context.previous); },
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: (id: string) => repository.removeComment(id),
    onMutate: id => {
      queries.setQueryData<PostComment[]>(key, items => items?.filter(item => item.id !== id));
      edit(postId, post => ({ ...post, commentCount: Math.max(0, post.commentCount - 1) }));
    },
    onSettled: settle,
  });
  return {
    list,
    /** Sends the comment. Resolves to false when it did not go out, so the box can keep the words. */
    add: (body: string, reply?: { id: string; authorName: string } | null) => add.mutateAsync({
      id: crypto.randomUUID(), authorId: me, authorName: name, body, createdAt: new Date().toISOString(), pending: true,
      replyTo: reply?.id ?? null, replyAuthor: reply?.authorName ?? null, hearts: 0, mineHeart: false,
    }).then(() => true, () => false),
    heart: (comment: PostComment) => { if (!comment.pending) heart.mutate({ id: comment.id, on: !comment.mineHeart }); },
    remove: (id: string) => remove.mutate(id),
    sending: add.isPending,
    error: add.isError ? errorMessage(add.error, t("Chưa gửi được bình luận. Hãy thử lại.")) : heart.isError || remove.isError ? errorMessage(heart.error ?? remove.error, t("Thao tác chưa thành công. Hãy thử lại.")) : "",
  };
}

/** Who reacted to a post, asked for when the reader opens that list. */
export function useReactors(postId: string, enabled: boolean) {
  const { repository } = useModule(feedModule);
  return useQuery({ queryKey: reactorsKey(postId), queryFn: () => repository.reactors(postId), enabled, staleTime: 30_000 });
}

const seenKey = (userId: string) => `gnouht-feed-seen:${userId}`;
const seenListeners = new Set<() => void>();
/** Kept for a device whose storage is closed: the mark then lasts for this visit. */
const seenHere = new Map<string, number>();
function readSeen(userId: string): number {
  const here = seenHere.get(userId);
  if (here !== undefined) return here;
  try { return Number(localStorage.getItem(seenKey(userId))) || 0; } catch { return 0; }
}

/**
 * How many posts of friends came in since the person last looked at the feed on this device, among the
 * newest page, and the way to say "looked now". Someone who has never looked is told about none: a first
 * visit is not twelve pieces of news.
 */
// The server hears "looked" at most twice a minute, whatever the screen does.
let toldServerAt = 0;

export function useFeedNews(): { count: number; markSeen(): void } {
  const me = useUserId();
  const { repository } = useModule(feedModule);
  const pages = useFeedPages();
  const seenAt = useSyncExternalStore(
    useCallback(listener => { seenListeners.add(listener); return () => { seenListeners.delete(listener); }; }, []),
    () => readSeen(me), () => 0);
  const markSeen = useCallback(() => {
    const now = Date.now();
    seenHere.set(me, now);
    try { localStorage.setItem(seenKey(me), String(now)); } catch { /* The mark then lasts for this visit only. */ }
    for (const listener of seenListeners) listener();
    // The inbox's lines about new posts are read too (0120), so the bell does not count what the feed showed.
    if (now - toldServerAt > 30_000) { toldServerAt = now; void repository.markSeen().catch(() => { toldServerAt = 0; }); }
  }, [me, repository]);
  const first = pages.data?.pages[0];
  const count = useMemo(() => seenAt && first ? newPostCount(first, seenAt, me) : 0, [first, seenAt, me]);
  return { count, markSeen };
}
