import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { reactionNames, reactionSign } from "../../../kernel/reactions";
import { useUserId } from "../../../kernel/session";
import { Avatar } from "../../../kernel/ui/Avatar";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useReactors } from "./useFeed";

/** Who reacted to a post, each with their sign. Asked for when the reader opens it. */
export function Reactors({ postId, face, open, onOpenChange }: { postId: string; face(userId: string): string | null; open: boolean; onOpenChange(open: boolean): void }) {
  const me = useUserId();
  const list = useReactors(postId, open);
  return <DialogPanel open={open} onOpenChange={onOpenChange} size="sm" title={t("Cảm xúc")} description={t("Những người đã thả cảm xúc vào bài viết này.")}>
    {list.isPending && <div role="status" aria-label={t("Đang tải…")} className="space-y-2"><div className="skeleton h-12" /><div className="skeleton h-12" /></div>}
    {list.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(list.error, t("Chưa tải được danh sách."))}</p>}
    {list.data?.length === 0 && <p className="text-sm text-[var(--muted)]">{t("Chưa ai thả cảm xúc.")}</p>}
    <ul className="max-h-[60dvh] space-y-1 overflow-y-auto">
      {list.data?.map(person => <li key={person.userId} className="flex min-h-12 items-center gap-3 rounded-2xl px-1">
        <Avatar name={person.name || "?"} src={face(person.userId)} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
        <span className="min-w-0 flex-1 truncate font-semibold">{person.userId === me ? t("Bạn") : person.name}</span>
        <span aria-label={reactionNames[person.reaction]} className="text-xl leading-none">{reactionSign(person.reaction)}</span>
      </li>)}
    </ul>
  </DialogPanel>;
}
