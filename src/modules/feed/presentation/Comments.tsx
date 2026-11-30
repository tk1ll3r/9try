import { CornerUpLeft, Heart, SendHorizontal, Trash2, X } from "lucide-react";
import { memo, useCallback, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { errorMessage } from "../../../kernel/errors";
import { useFeatures } from "../../../kernel/features";
import { locale, t } from "../../../kernel/i18n";
import { useUserId } from "../../../kernel/session";
import { useAutoGrow } from "../../../kernel/useAutoGrow";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { commentLength, postTime, threadOrder, type Post, type PostComment } from "../domain/Feed";
import { useComments } from "./useFeed";

const CommentRow = memo(function CommentRow({ comment, avatarSrc, now, canDelete, onHeart, onReply, onDelete }: {
  comment: PostComment;
  avatarSrc: string | null;
  now: number;
  canDelete: boolean;
  onHeart(comment: PostComment): void;
  onReply(comment: PostComment): void;
  onDelete(comment: PostComment): void;
}) {
  return <li style={{ contentVisibility: "auto", containIntrinsicSize: "auto 84px" }} className={`flex items-start gap-2 ${comment.pending ? "bubble-new opacity-70" : ""} ${comment.replyTo ? "ml-6" : ""}`}>
    <Avatar name={comment.authorName} src={avatarSrc} className="mt-0.5 size-8 shrink-0 bg-[var(--ink)] text-xs font-black text-[var(--paper)]" />
    <div className="min-w-0 flex-1">
      <div className="bubble bubble-them inline-block max-w-full !text-sm">
        <b className="block text-xs">{comment.authorName}</b>
        {comment.replyAuthor && <span className="block text-xs font-semibold text-[var(--lime-strong)]">{t("Đang trả lời {0}", comment.replyAuthor)}</span>}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{comment.body}</p>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-1 px-1 text-xs text-[var(--muted)]">
        <span>{comment.pending ? t("Đang gửi…") : postTime(comment.createdAt, now, locale)}</span>
        {!comment.pending && <>
          <button type="button" aria-pressed={comment.mineHeart} aria-label={comment.mineHeart ? t("Bỏ tim") : t("Tim")} onClick={() => onHeart(comment)}
            className={`pressable inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 font-semibold ${comment.mineHeart ? "text-[var(--danger)]" : "hover:bg-[var(--soft)]"}`}>
            <Heart size={13} aria-hidden="true" className={comment.mineHeart ? "fill-current" : ""} />{comment.hearts > 0 ? comment.hearts : t("Tim")}
          </button>
          <button type="button" onClick={() => onReply(comment)} className="pressable inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 font-semibold hover:bg-[var(--soft)]"><CornerUpLeft size={13} aria-hidden="true" /> {t("Trả lời")}</button>
        </>}
      </div>
    </div>
    {canDelete && <button type="button" aria-label={t("Xóa bình luận của {0}", comment.authorName)} onClick={() => onDelete(comment)}
      className="pressable grid size-11 shrink-0 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--danger)]"><Trash2 size={16} aria-hidden="true" /></button>}
  </li>;
});

/** The comments under a post, oldest first with each answer under the comment it answers, and the box to write one. */
export function Comments({ post, face, autoFocus = false }: { post: Post; face(userId: string): string | null; autoFocus?: boolean }) {
  const me = useUserId();
  // An app admin takes down any comment under a post they can see.
  const admin = useFeatures().has("app_admin");
  const { list, add, heart, remove, sending, error } = useComments(post.id, true);
  const [text, setText] = useState("");
  const [replying, setReplying] = useState<PostComment | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, text, 140);
  const confirm = useConfirm();
  const now = useMemo(() => Date.now(), [list.dataUpdatedAt]);
  const comments = useMemo(() => threadOrder(list.data ?? []), [list.data]);
  const heartRef = useRef(heart);
  heartRef.current = heart;
  const onHeart = useCallback((comment: PostComment) => heartRef.current(comment), []);
  const onReply = useCallback((comment: PostComment) => setReplying(comment), []);
  // One's own comment goes with one tap less to lose; someone else's words are asked about first.
  const removeRef = useRef(remove);
  removeRef.current = remove;
  const onDelete = useCallback((comment: PostComment) => {
    const mine = comment.authorId === me;
    void confirm({ title: t("Xóa bình luận?"), body: mine ? t("Bình luận của bạn biến mất với mọi người.") : t("Bình luận của {0} biến mất với mọi người. Việc này không hoàn tác được.", comment.authorName), action: t("Xóa bình luận") })
      .then(ok => { if (ok) removeRef.current(comment.id); });
  }, [confirm, me]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    const reply = replying;
    setText("");
    setReplying(null);
    // Words that did not go out come back into the box, unless something else was written meanwhile.
    if (!await add(body, reply)) { setText(current => current || body); setReplying(current => current ?? reply); }
  }
  // Enter sends with a keyboard; on a touch screen it starts a new line.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Not while an input method is putting a letter together: that Enter finishes the letter (Safari: 229).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey && !window.matchMedia("(pointer: coarse)").matches) { event.preventDefault(); void submit(); }
  }

  return <section aria-label={t("Bình luận")} className="animate-slide-up border-t border-[var(--border)] px-4 pb-4 pt-3">
    {list.isPending && <div role="status" aria-label={t("Đang tải bình luận…")} className="space-y-2"><div className="skeleton h-10 w-3/5 !rounded-[20px]" /><div className="skeleton h-10 w-2/5 !rounded-[20px]" /></div>}
    {list.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(list.error, t("Không tải được bình luận."))} <Button variant="ghost" disabled={list.isFetching} onClick={() => void list.refetch()}>{t("Thử tải lại")}</Button></p>}
    {list.data?.length === 0 && <p className="pb-1 text-sm text-[var(--muted)]">{t("Chưa có bình luận. Viết lời đầu tiên.")}</p>}
    <ul className="space-y-2">
      {comments.map(comment => <CommentRow key={comment.id} comment={comment} avatarSrc={face(comment.authorId)} now={now}
        canDelete={!comment.pending && (comment.authorId === me || post.mine || admin)} onHeart={onHeart} onReply={onReply} onDelete={onDelete} />)}
    </ul>
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
    {replying && <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--soft)] px-3 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate font-semibold">{t("Đang trả lời {0}", replying.authorName)}</span>
      <button type="button" aria-label={t("Bỏ trả lời")} onClick={() => setReplying(null)} className="pressable grid size-11 place-items-center rounded-full text-[var(--muted)]"><X size={16} aria-hidden="true" /></button>
    </p>}
    <form onSubmit={submit} className="mt-3 flex items-end gap-2">
      <label className="sr-only" htmlFor={`comment-${post.id}`}>{t("Viết bình luận")}</label>
      <textarea ref={box} id={`comment-${post.id}`} autoFocus={autoFocus} className="composer-field min-w-0 flex-1" rows={1} maxLength={commentLength} value={text} onChange={event => setText(event.target.value)} onKeyDown={onKeyDown} placeholder={t("Viết bình luận…")} />
      <button type="submit" disabled={!text.trim() || sending} aria-label={t("Gửi bình luận")} className="send-button"><SendHorizontal size={19} aria-hidden="true" /></button>
    </form>
  </section>;
}
