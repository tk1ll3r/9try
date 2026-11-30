import { Check, Hourglass, MessagesSquare, Send, UsersRound } from "lucide-react";
import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { chatModule } from "../chat.module";
import { publicFirst } from "../domain/Chat";
import { useConversations } from "./useChat";
import { t } from "../../../kernel/i18n";

/**
 * "Gửi vào trò chuyện" for something that has a screen of its own: a meetup, a friend's calendar, a game,
 * a person's photos. The person picks a conversation and lands in it with the thing attached as a card,
 * to send with a line of their own or without. With `stay` (a game in progress, a room someone is
 * waiting in) the card is sent at once and the person stays where they are. `path` is a plain path of
 * the app; whether the reader may open it is decided by the screen it leads to.
 */
export function ShareToChatButton({ path, title, className = "", stay = false }: { path: string; title: string; className?: string; stay?: boolean }) {
  const navigate = useNavigate();
  const buttonId = useId();
  const chat = useModule(chatModule);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const conversations = useConversations();
  const usable = publicFirst(conversations.data ?? []).filter(conversation => !conversation.closed);

  async function sendHere(conversationId: string) {
    setSending(conversationId);
    setProblem("");
    try {
      await chat.post({ id: crypto.randomUUID(), conversationId, body: "", card: { path, title } });
      setSent(current => [...current, conversationId]);
    } catch (cause) {
      setProblem(errorMessage(cause, t("Chưa gửi được. Hãy thử lại.")));
    } finally {
      setSending(null);
    }
  }

  return <>
    <Button id={buttonId} variant="ghost" className={className} onClick={() => { setSent([]); setProblem(""); setOpen(true); }}><Send size={16} /> {t("Gửi vào trò chuyện")}</Button>
    <DialogPanel open={open} onOpenChange={setOpen} size="sm" returnFocusId={buttonId} title={t("Gửi vào trò chuyện")}
      description={stay ? t("Chọn nơi gửi “{0}”. Gửi ngay, bạn vẫn ở lại đây.", title) : t("Chọn cuộc trò chuyện để gửi “{0}”. Bạn viết thêm một dòng rồi mới gửi.", title)}>
      {conversations.isPending && <div role="status" aria-label={t("Đang tải…")} className="space-y-1.5">{[0, 1, 2].map(n => <div key={n} className="skeleton h-14 rounded-2xl" />)}</div>}
      {conversations.isSuccess && usable.length === 0 && <p className="text-sm text-[var(--muted)]">{t("Bạn chưa có cuộc trò chuyện nào. Mở Bạn bè và bấm “Nhắn tin” với một người trước.")}</p>}
      {problem && <p role="alert" className="mb-2 text-sm text-[var(--danger)]">{problem}</p>}
      <ul className="max-h-80 space-y-1.5 overflow-y-auto">{usable.map(conversation => {
        const done = sent.includes(conversation.id);
        return <li key={conversation.id}>
          <button type="button" disabled={stay && (done || sending !== null)}
            onClick={() => stay ? void sendHere(conversation.id) : navigate(`/chat/${conversation.id}?ref=${encodeURIComponent(path)}&title=${encodeURIComponent(title)}`)}
            className="pressable flex min-h-14 w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-left hover:bg-[color-mix(in_srgb,var(--ink)_9%,transparent)] disabled:opacity-80">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--ink)] font-bold text-[var(--paper)]">{conversation.kind === "group" ? <UsersRound size={17} /> : conversation.kind === "room" ? <Hourglass size={17} /> : conversation.kind === "public" ? <MessagesSquare size={17} /> : conversation.title.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">{conversation.title}</span>
            {stay && (done ? <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-[var(--ok)]"><Check size={16} aria-hidden /> {t("Đã gửi")}</span>
              : sending === conversation.id ? <span role="status" className="shrink-0 text-sm text-[var(--muted)]">{t("Đang gửi…")}</span>
              : <Send size={16} aria-hidden className="shrink-0 text-[var(--muted)]" />)}
          </button>
        </li>;
      })}</ul>
    </DialogPanel>
  </>;
}
