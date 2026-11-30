import { Flag, Megaphone, MessageCircle, Pencil, Pin, Repeat2, Send, Trash2 } from "lucide-react";
import { lazy, memo, Suspense, useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { locale, t } from "../../../kernel/i18n";
import { reactionSummary, type Reaction } from "../../../kernel/reactions";
import { useUserId } from "../../../kernel/session";
import { useAutoGrow } from "../../../kernel/useAutoGrow";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { Lightbox } from "../../../kernel/ui/Lightbox";
import { Linkified } from "../../../kernel/ui/Linkified";
import { MoreMenu } from "../../../kernel/ui/MoreMenu";
import { SmoothImage } from "../../../kernel/ui/SmoothImage";
import { bodyLength, postTime, type Post, type PostPhoto } from "../domain/Feed";
import { Comments } from "./Comments";
import { MusicCard } from "./MusicCard";
import { ReactButton } from "./ReactButton";

// Opened now and then, so the dialog stays out of the feed's own download.
const Reactors = lazy(() => import("./Reactors").then(m => ({ default: m.Reactors })));
const ReportDialog = lazy(() => import("../../../kernel/ui/ReportDialog"));

/** Words longer than this are folded until the reader asks for the rest. */
const foldAfter = 420;

/** Words this short, with no photo and no music, are shown as a coloured block in large type. */
const quoteUpTo = 160;
/** One of four colours for a block of words, the same for a post every time. */
const toneOf = (id: string) => [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4;

/** A missing or zero size would collapse the photo. A portrait taller than 4:5 is cropped to that. */
function photoFrame(photo: PostPhoto): string {
  if (!(photo.width > 0) || !(photo.height > 0)) return "4 / 5";
  return `${photo.width} / ${Math.min(photo.height, photo.width * 1.35)}`;
}

interface Props {
  post: Post;
  /** The picture of a person, by id. */
  face(userId: string): string | null;
  /** Where the post's photo loads from, once signed. */
  photoAddress?: string;
  /** Came in while the screen was open: it rises into place. */
  fresh?: boolean;
  /** The comments are open from the start, as on the post's own screen. */
  commentsOpen?: boolean;
  onReact(post: Post, reaction: Reaction | null): void;
  onRemove(post: Post): Promise<unknown>;
  /** Correct the words of one's own post. Rejects with the reason, ready to show. */
  onEdit(post: Post, body: string): Promise<unknown>;
  /** Share a friend's post onto one's own board, or take that share back. */
  onRepost(post: Post): void;
  /** Pin the post for oneself, or for everyone (an app admin), or take that pin off. */
  onPin?(post: Post, forEveryone: boolean, on: boolean): void;
}

/**
 * One post: who and when, the words, the photo, the music, how people reacted, and the comments. Two quick
 * taps on the photo give a heart; one tap opens it full screen.
 */
export const PostCard = memo(function PostCard({ post, face, photoAddress, fresh = false, commentsOpen = false, onReact, onRemove, onEdit, onRepost, onPin }: Props) {
  // An app admin takes down any post and pins one for everyone.
  const admin = useFeatures().has("app_admin");
  const confirm = useConfirm();
  const me = useUserId();
  const [open, setOpen] = useState(commentsOpen);
  const [unfolded, setUnfolded] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [burst, setBurst] = useState(0);
  const [reactorsOpen, setReactorsOpen] = useState(false);
  /** The words being corrected, or null while the post is only read. */
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editProblem, setEditProblem] = useState("");
  const editBox = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(editBox, draft ?? "", 220);
  const tapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tapTimer.current), []);
  const now = Date.now();
  const summary = reactionSummary(post.reactions);
  const photoSource = post.preview ?? photoAddress;
  const long = post.body.length > foldAfter || post.body.split("\n").length > 9;
  const quote = !post.photo && !post.music && !!post.body && post.body.length <= quoteUpTo && post.body.split("\n").length <= 5;

  // On desktop mouse, open immediately with zero 260ms lag; on touch, wait briefly for double-tap heart.
  const tapPhoto = (event: MouseEvent<HTMLButtonElement>) => {
    const pointerType = (event.nativeEvent as PointerEvent | undefined)?.pointerType;
    if (pointerType === "mouse" && event.detail === 1) {
      if (photoSource) setViewing(true);
      return;
    }
    if (tapTimer.current !== undefined) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = undefined;
      setBurst(Date.now());
      if (post.myReaction !== "heart") onReact(post, "heart");
      return;
    }
    tapTimer.current = window.setTimeout(() => { tapTimer.current = undefined; if (photoSource) setViewing(true); }, 240);
  };
  const remove = async () => {
    if (await (post.mine
      ? confirm({ title: t("Xóa bài viết?"), body: t("Bài viết, ảnh và bình luận của nó biến mất với mọi người. Việc này không hoàn tác được."), action: t("Xóa bài viết") })
      : confirm({ title: t("Gỡ bài của {0}?", post.authorName), body: t("Bài viết biến mất với mọi người, và {0} được báo là admin đã gỡ nó.", post.authorName), action: t("Gỡ bài viết") }))) void onRemove(post).catch(() => undefined);
  };

  const canEmpty = !!post.photo || !!post.music;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (draft === null || saving) return;
    const words = draft.trim();
    if (words === post.body) { setDraft(null); return; }
    if (!words && !canEmpty) return;
    setSaving(true); setEditProblem("");
    try { await onEdit(post, words); setDraft(null); }
    catch (cause) { setEditProblem(cause instanceof Error && cause.message ? cause.message : t("Chưa lưu được bài. Hãy thử lại.")); }
    finally { setSaving(false); }
  }
  const header = <header className={`flex items-center gap-3 px-4 ${quote ? "pt-3" : "pt-4"}`}>
      <Avatar name={post.authorName || "?"} src={face(post.authorId)} className="size-11 shrink-0 bg-[var(--ink)] font-black text-[var(--paper)]" />
      <div className="min-w-0 flex-1 leading-tight">
        <b className="block truncate">{post.authorName}</b>
        <span className="text-xs text-[var(--muted)]">{post.pending ? t("Đang đăng…") : <><time dateTime={post.postedAt}>{postTime(post.postedAt, now, locale)}</time>{post.editedAt && <> · {t("đã sửa")}</>}</>}</span>
      </div>
      {post.pin && <span className="feed-pin-badge" title={post.pin.everyone ? t("Admin ghim cho mọi người") : t("Bạn đã ghim")}><Pin size={12} aria-hidden="true" /> {post.pin.everyone ? t("Ghim chung") : t("Đã ghim")}</span>}
      {!post.pending && <MoreMenu label={t("Thao tác với bài viết")}>
        {post.mine && <button type="button" onClick={() => { setEditProblem(""); setDraft(post.body); }}><Pencil size={16} aria-hidden="true" /> {t("Sửa bài viết")}</button>}
        {onPin && <button type="button" onClick={() => onPin(post, false, !post.pin?.me)}><Pin size={16} aria-hidden="true" /> {post.pin?.me ? t("Bỏ ghim của tôi") : t("Ghim lên đầu bảng tin của tôi")}</button>}
        {onPin && admin && <button type="button" onClick={() => onPin(post, true, !post.pin?.everyone)}><Megaphone size={16} aria-hidden="true" /> {post.pin?.everyone ? t("Bỏ ghim cho mọi người") : t("Ghim cho mọi người")}</button>}
        {!post.mine && <button type="button" onClick={() => setReporting(true)}><Flag size={16} aria-hidden="true" /> {t("Báo cáo bài viết")}</button>}
        {(post.mine || admin) && <button type="button" className="text-[var(--danger)]" onClick={() => void remove()}><Trash2 size={16} aria-hidden="true" /> {post.mine ? t("Xóa bài viết") : t("Gỡ bài viết")}</button>}
      </MoreMenu>}
      {reporting && <Suspense fallback={null}><ReportDialog kind="feed_post" id={post.id} onClose={() => setReporting(false)} /></Suspense>}
    </header>;
  const sharedAt = post.repostId ? postTime(post.createdAt, now, locale) : "";
  const chatLink = `/chat/with/${post.authorId}?ref=${encodeURIComponent(`/feed/${post.id}`)}&title=${encodeURIComponent(t("Bài viết của {0}", post.authorName))}`;

  return <article aria-label={t("Bài viết của {0}", post.mine ? t("bạn") : post.authorName)} data-kind={quote ? "quote" : undefined} data-tone={quote ? toneOf(post.id) : undefined} data-photo={post.photo ? "true" : undefined} className={`feed-card ${fresh ? "feed-card-new" : ""} ${post.pending ? "opacity-80" : ""}`}>
    {post.repostId && <p className="flex items-center gap-1.5 border-b border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--muted)]">
      <Repeat2 size={15} aria-hidden />
      <span className="min-w-0 truncate">{t("{0} đã đăng lại", post.reposterId === me ? t("Bạn") : post.reposterName || "")}</span>
      <time dateTime={post.createdAt} className="shrink-0 font-normal">· {sharedAt}</time>
    </p>}
    {!quote && header}

    {draft !== null && <form onSubmit={save} aria-label={t("Sửa bài viết")} className="px-4 pt-3">
      <label className="sr-only" htmlFor={`edit-${post.id}`}>{t("Nội dung bài viết")}</label>
      <textarea ref={editBox} id={`edit-${post.id}`} autoFocus rows={2} maxLength={bodyLength} value={draft} onChange={event => setDraft(event.target.value)} disabled={saving}
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setDraft(null); } }}
        className="composer-field w-full [field-sizing:content]" />
      {editProblem && <p role="alert" className="mt-1 text-sm text-[var(--danger)]">{editProblem}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="ghost" disabled={saving} onClick={() => setDraft(null)}>{t("Hủy")}</Button>
        <Button type="submit" disabled={saving || (!draft.trim() && !canEmpty)}>{saving ? t("Đang lưu…") : t("Lưu")}</Button>
      </div>
    </form>}

    {draft === null && post.body && (quote
      ? <div className="px-5 pt-5"><p data-size={post.body.length <= 60 ? "xl" : undefined} className="feed-quote whitespace-pre-wrap [overflow-wrap:anywhere]"><Linkified text={post.body} /></p></div>
      : <div className="px-4 pt-3">
      <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed ${long && !unfolded ? "line-clamp-6" : ""}`}><Linkified text={post.body} /></p>
      {long && !unfolded && <button type="button" onClick={() => setUnfolded(true)} className="-mb-2 inline-flex min-h-11 items-center text-sm font-semibold text-[var(--lime-strong)]">{t("Xem thêm")}</button>}
    </div>)}
    {/* A block of words names its author at its foot, like a note signed under it. */}
    {quote && header}

    {post.photo && <button type="button" onClick={tapPhoto} aria-label={t("Mở ảnh của {0}", post.authorName)}
      className="feed-photo pressable focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]" style={{ aspectRatio: photoFrame(post.photo) }}>
      <SmoothImage src={photoSource} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
      {burst > 0 && <span key={burst} aria-hidden className="heart-burst" onAnimationEnd={() => setBurst(0)}>❤️</span>}
    </button>}
    {photoSource && viewing && <Lightbox src={photoSource} alt={post.body ? t("Ảnh của {0}: {1}", post.authorName, post.body.slice(0, 80)) : t("Ảnh của {0}", post.authorName)} open onOpenChange={setViewing} />}

    {post.music && <div className="px-4 pt-3"><MusicCard music={post.music} /></div>}

    {(summary.total > 0 || post.commentCount > 0) && <div className="flex items-center justify-between gap-3 px-4 pt-3 text-sm text-[var(--muted)]">
      {summary.total > 0 ? <button type="button" aria-haspopup="dialog" aria-label={t("{0} lượt cảm xúc. Xem ai đã thả", summary.total)} onClick={() => setReactorsOpen(true)}
        className="pressable -my-2 -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 hover:bg-[var(--soft)]">
        <span aria-hidden className="flex -space-x-1 text-base leading-none">{summary.signs.slice(0, 3).map(sign => <span key={sign} className="reaction-land">{sign}</span>)}</span>{summary.total}
      </button> : <span />}
      {post.commentCount > 0 && <span>{t("{0} bình luận", post.commentCount)}</span>}
    </div>}

    <div className="flex flex-wrap items-center gap-1 px-2 pb-1.5 pt-1">
      <ReactButton mine={post.myReaction} disabled={post.pending} onReact={reaction => onReact(post, reaction)} />
      <button type="button" disabled={post.pending} aria-expanded={open} onClick={() => setOpen(value => !value)} className="feed-action disabled:opacity-50"><MessageCircle size={19} /> <span>{t("Bình luận")}</span></button>
      {!post.mine && !post.pending && <button type="button" aria-pressed={post.mineRepost} onClick={() => onRepost(post)} className="feed-action"><Repeat2 size={18} /> <span>{post.mineRepost ? t("Bỏ đăng lại") : t("Đăng lại")}</span></button>}
      {!post.mine && !post.pending && <Link to={chatLink} aria-label={t("Nhắn riêng cho {0} về bài này", post.authorName)} className="feed-action ml-auto"><Send size={18} /></Link>}
    </div>
    {reactorsOpen && <Suspense fallback={null}><Reactors postId={post.id} face={face} open onOpenChange={setReactorsOpen} /></Suspense>}

    {open && !post.pending && <Comments post={post} face={face} autoFocus={!commentsOpen} />}
  </article>;
});
