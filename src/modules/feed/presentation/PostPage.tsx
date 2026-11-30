import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { PostCard } from "./PostCard";
import { heldPreview, releaseHeldPreview, useFaces, usePhotoAddresses, usePost, usePostActions } from "./useFeed";

/** Tells the home screen to open at its feed, where this post came from. */
const toFeed = { feed: true } as const;

/** One post with its comments open: where a notification about a reaction or a comment leads. */
export function PostPage() {
  const { postId = "" } = useParams();
  const navigate = useNavigate();
  const post = usePost(postId);
  const face = useFaces();
  const actions = usePostActions();
  const addresses = usePhotoAddresses(post.data?.photo?.path ? [post.data.photo.path] : []);
  const path = post.data?.photo?.path;
  const signed = path ? addresses.get(path) : undefined;
  useEffect(() => { if (path && signed && post.data) releaseHeldPreview(post.data.id); }, [path, signed, post.data]);

  return <div className="mx-auto max-w-xl space-y-4">
    <header className="flex items-center gap-2">
      <Link to="/" state={toFeed} aria-label={t("Về Bảng tin")} className="pressable grid size-11 shrink-0 place-items-center rounded-full bg-[var(--soft)]"><ArrowLeft size={18} /></Link>
      <h1 className="text-2xl font-black tracking-tight">{t("Bài viết")}</h1>
    </header>
    {post.isPending && <div role="status" aria-label={t("Đang tải bài viết")} className="skeleton h-72 !rounded-[26px]" />}
    {post.isError && <div className="feed-card px-5 py-10 text-center">
      <p className="font-bold">{t("Không mở được bài viết này.")}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-[var(--muted)]">{t("Có thể bài đã bị xóa, hoặc không dành cho bạn.")}</p>
      <Link to="/" state={toFeed} className="pressable mt-4 inline-flex min-h-11 items-center rounded-full bg-[var(--soft)] px-4 text-sm font-semibold">{t("Về Bảng tin")}</Link>
    </div>}
    {actions.error && <p role="alert" className="rounded-2xl bg-[var(--soft)] p-3 text-sm text-[var(--danger)]">{actions.error}</p>}
    {post.data && <PostCard post={post.data} face={face} photoAddress={signed ?? (post.data ? heldPreview(post.data.id) : undefined)} commentsOpen
      onReact={actions.react} onEdit={actions.edit} onRemove={async item => { await actions.remove(item); navigate("/", { replace: true, state: toFeed }); }} onRepost={actions.repost} />}
  </div>;
}
