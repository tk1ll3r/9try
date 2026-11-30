import { Sun, UserPlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { Button } from "../../../kernel/ui/Button";
import { FriendSuggestions, useAcceptedFriends } from "../../friends";
import { useProfile } from "../../identity";
import type { PostDraft } from "../domain/Feed";
import { PostCard } from "./PostCard";
import { PostComposer } from "./PostComposer";
import { heldPreview, releaseHeldPreview, useFaces, useFeedPages, useFeedPins, usePhotoAddresses, usePostActions, usePublish } from "./useFeed";

/**
 * The feed on the home screen, under the Mode part: the box to share something oneself, then what the
 * person's friends shared, newest first. More of it loads as the reader nears the end. `showAddFriends`
 * is false where the screen above already asks a person without friends to add some.
 */
export function FeedSection({ showAddFriends = true }: { showAddFriends?: boolean }) {
  const profile = useProfile().data;
  const friends = useAcceptedFriends();
  const pages = useFeedPages();
  const face = useFaces();
  const actions = usePostActions();
  const [restore, setRestore] = useState<(PostDraft & { reason: string }) | null>(null);
  const publish = usePublish((draft, reason) => setRestore({ ...draft, reason }));
  const pinned = useFeedPins().data ?? [];
  // A pinned post stands once, at the top, not again further down.
  const pinnedIds = useMemo(() => new Map(pinned.map(post => [post.id, post.pin])), [pinned]);
  const posts = useMemo(() => (pages.data?.pages.flat() ?? []).filter(post => post.repostId || !pinnedIds.has(post.id)), [pages.data, pinnedIds]);
  const addresses = usePhotoAddresses(useMemo(() => [...pinned, ...posts].flatMap(post => post.photo?.path ? [post.photo.path] : []), [posts, pinned]));
  // A post newer than the moment the screen was opened rises into place; the ones that were there stand still.
  const openedAt = useRef(Date.now());
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(() => undefined as unknown);
  more.current = () => { if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage(); };
  useEffect(() => {
    for (const post of posts) {
      const path = post.photo?.path;
      if (path && addresses.get(path)) releaseHeldPreview(post.id);
    }
  }, [posts, addresses]);
  useEffect(() => {
    const mark = end.current;
    if (!mark || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) more.current(); }, { rootMargin: "600px 0px" });
    watcher.observe(mark);
    return () => watcher.disconnect();
  }, []);

  return <div className="space-y-4">
    <PostComposer name={profile?.displayName ?? ""} avatarUrl={profile?.avatarUrl ?? null} onPublish={draft => { setRestore(null); publish.mutate(draft); }} restore={restore} />
    {actions.error && <p role="alert" className="rounded-2xl bg-[var(--soft)] p-3 text-sm text-[var(--danger)]">{actions.error}</p>}
    <FriendSuggestions heading="h3" />

    {pinned.length > 0 && <section aria-label={t("Bài đã ghim")} className="feed-pinned space-y-4">
      {pinned.map(post => <PostCard key={`pin-${post.id}`} post={post} face={face} photoAddress={post.photo?.path ? addresses.get(post.photo.path) : undefined}
        onReact={actions.react} onRemove={actions.remove} onEdit={actions.edit} onRepost={actions.repost} onPin={actions.pin} />)}
    </section>}

    {/* The screen that shows this names the region; here are only its posts. */}
    <div aria-busy={pages.isPending} className="space-y-4">
      {pages.isPending && <div role="status" aria-label={t("Đang tải bảng tin")} className="space-y-4"><div className="skeleton h-40 !rounded-[var(--r-lg)]" /><div className="skeleton h-72 !rounded-[var(--r-lg)]" /></div>}
      {pages.isError && <div role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{errorMessage(pages.error, t("Không tải được bảng tin."))} <Button variant="ghost" disabled={pages.isFetching} onClick={() => void pages.refetch()}>{t("Thử tải lại")}</Button></div>}
      {posts.map(post => <PostCard key={`${post.repostId ?? "post"}-${post.id}`} post={post} face={face}
        photoAddress={post.photo?.path ? addresses.get(post.photo.path) ?? heldPreview(post.id) : undefined}
        fresh={post.pending || Date.parse(post.createdAt) > openedAt.current} onReact={actions.react} onRemove={actions.remove} onEdit={actions.edit} onRepost={actions.repost} onPin={post.pending ? undefined : actions.pin} />)}
      {pages.isSuccess && posts.length === 0 && <div className="feed-card px-5 py-10 text-center">
        <span className="mx-auto inline-grid size-14 place-items-center rounded-2xl border border-[var(--border)] bg-[var(--warn-bg)] text-[var(--warn)]" aria-hidden><Sun size={28} strokeWidth={2.25} /></span>
        <p className="mt-3 text-lg font-bold">{t("Bảng tin còn trống")}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-[var(--muted)]">{friends.length ? t("Hãy là người mở đầu: một dòng chữ, một tấm ảnh, hay bài hát bạn đang nghe.") : t("Kết bạn để thấy bài viết của nhau. Chỉ bạn bè đã kết nối mới thấy bài của bạn.")}</p>
        {friends.length === 0 && showAddFriends && <Link to="/me/friends" className="pressable mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--cta)] px-4 text-sm font-semibold text-[var(--on-cta)]"><UserPlus size={17} /> {t("Thêm bạn bè")}</Link>}
      </div>}
      <div ref={end} aria-hidden className="h-px" />
      {pages.isFetchingNextPage && <div role="status" aria-label={t("Đang tải thêm")} className="skeleton h-40 !rounded-[var(--r-lg)]" />}
      {pages.hasNextPage && !pages.isFetchingNextPage && <Button variant="ghost" className="w-full" onClick={() => void pages.fetchNextPage()}>{t("Xem bài cũ hơn")}</Button>}
      {pages.isSuccess && posts.length > 0 && !pages.hasNextPage && <p className="py-4 text-center text-xs text-[var(--muted)]">{t("Bạn đã xem hết bài viết.")}</p>}
    </div>
  </div>;
}
