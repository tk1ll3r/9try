import { useQuery } from "@tanstack/react-query";
import { Check, CheckCheck, MailOpen, Reply, Send } from "lucide-react";
import { useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import type { FeedbackItem, FeedbackState } from "../../domain/Admin";
import { adminKey, Empty, Failed, Loading, number, useAct, useAdmin, when } from "../parts";
import { Badge, Panel } from "../ui/kit";

const states: [FeedbackState, string][] = [
  ["unread", t("Chưa đọc")],
  ["read", t("Đã đọc")],
  ["all", t("Tất cả")],
];

/** Integrated Feedback Inbox: read user suggestions, mark read in bulk, and send a direct reply notification. */
export default function FeedbackInbox() {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const [state, setState] = useState<FeedbackState>("unread");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [replying, setReplying] = useState<FeedbackItem | null>(null);
  const [replyText, setReplyText] = useState("");
  const replyField = useId();
  const { run, busy } = useAct();

  const feedback = useQuery({ queryKey: [...adminKey, "feedback", state], queryFn: () => admin.feedback(state) });
  const items = feedback.data ?? [];
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const unreadVisible = items.filter(item => !item.readAt);
  const selectedIds = Array.from(selected).filter(id => items.some(item => item.id === id));

  return <div className="admin-grid">
    <Panel
      title={t("Hộp thư góp ý")}
      hint={t("Đọc góp ý từ thành viên, đánh dấu đã xử lý và gửi phản hồi thẳng vào hộp thư thông báo của họ.")}
      actions={<>
        {unreadVisible.length > 0 && (
          <Button variant="secondary" disabled={busy} onClick={() => run(async () => {
            const count = await admin.markFeedback(unreadVisible.map(item => item.id), true);
            setSelected(new Set());
            return t("Đã đánh dấu đọc {0} góp ý.", count);
          })}>
            <CheckCheck size={16} aria-hidden="true" />{t("Đọc tất cả ({0})", unreadVisible.length)}
          </Button>
        )}
      </>}
    >
      <div className="admin-toolbar">
        <div role="group" aria-label={t("Trạng thái góp ý")} className="admin-chips">
          {states.map(([value, label]) => (
            <Chip key={value} pressed={state === value} onClick={() => { setState(value); setSelected(new Set()); }}>
              {label}
            </Chip>
          ))}
        </div>
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[var(--a-muted)]">{t("Đã chọn {0}", selectedIds.length)}</span>
            <Button variant="secondary" disabled={busy} onClick={() => run(async () => {
              const count = await admin.markFeedback(selectedIds, true);
              setSelected(new Set());
              return t("Đã đánh dấu đọc {0} góp ý.", count);
            })}>
              <Check size={15} aria-hidden="true" />{t("Đánh dấu đã đọc")}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => run(async () => {
              const count = await admin.markFeedback(selectedIds, false);
              setSelected(new Set());
              return t("Đã đánh dấu chưa đọc {0} góp ý.", count);
            })}>
              <MailOpen size={15} aria-hidden="true" />{t("Chưa đọc")}
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4">
        {feedback.isError ? <Failed error={feedback.error} /> : feedback.isPending ? <Loading className="h-48" /> : items.length === 0 ? (
          <Empty>{state === "unread" ? t("Không còn góp ý nào chưa đọc.") : t("Chưa có góp ý nào ở mục này.")}</Empty>
        ) : (
          <ul className="grid gap-3">
            {items.map(item => {
              const checked = selected.has(item.id);
              return <li key={item.id} className="admin-row">
                <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input type="checkbox" className="size-4" checked={checked} onChange={() => toggle(item.id)}
                    aria-label={t("Chọn góp ý của {0}", item.senderName)} />
                </label>
                <Avatar name={item.senderName || "?"} src={item.senderAvatar} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <button type="button" onClick={() => openMember(item.senderId)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
                      {item.senderName}
                    </button>
                    {item.senderUsername && <span className="font-mono text-xs text-[var(--a-muted)]">@{item.senderUsername}</span>}
                    <span className="text-xs text-[var(--a-muted)]">{when(item.createdAt)}</span>
                    {item.readAt ? <Badge tone="ok">{t("Đã đọc")}</Badge> : <Badge tone="warn">{t("Chưa đọc")}</Badge>}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--a-ink)]">{item.message}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="primary" disabled={busy} onClick={() => { setReplying(item); setReplyText(""); }}>
                      <Reply size={15} aria-hidden="true" />{t("Phản hồi")}
                    </Button>
                    {!item.readAt ? (
                      <Button variant="secondary" disabled={busy} onClick={() => run(async () => {
                        await admin.markFeedback([item.id], true);
                        return t("Đã đánh dấu đã đọc.");
                      })}>
                        <Check size={15} aria-hidden="true" />{t("Đánh dấu đã đọc")}
                      </Button>
                    ) : (
                      <Button variant="ghost" disabled={busy} onClick={() => run(async () => {
                        await admin.markFeedback([item.id], false);
                        return t("Đã chuyển về chưa đọc.");
                      })}>
                        <MailOpen size={15} aria-hidden="true" />{t("Đánh dấu chưa đọc")}
                      </Button>
                    )}
                  </div>
                </div>
              </li>;
            })}
          </ul>
        )}
      </div>

      {items.length > 0 && (
        <p className="mt-3 text-xs text-[var(--a-muted)]">{t("Hiển thị {0} góp ý gần nhất.", number(items.length))}</p>
      )}
    </Panel>

    <DialogPanel
      open={Boolean(replying)}
      onOpenChange={open => { if (!open) setReplying(null); }}
      size="sm"
      busy={busy}
      title={replying ? t("Phản hồi {0}", replying.senderName) : ""}
      description={t("Lời nhắn sẽ gửi thẳng vào hộp thư thông báo của người dùng và tự đánh dấu góp ý là đã đọc.")}
    >
      {replying && (
        <form className="grid gap-3" onSubmit={event => {
          event.preventDefault();
          if (replyText.trim().length < 2) return;
          const target = replying;
          const message = replyText.trim();
          run(async () => {
            await admin.replyFeedback(target.id, message);
            return t("Đã gửi phản hồi tới {0}.", target.senderName);
          }, () => { setReplying(null); setReplyText(""); });
        }}>
          <div className="rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] p-3 text-xs text-[var(--a-muted)]">
            <p className="font-bold text-[var(--a-ink)]">{t("Góp ý gốc")}</p>
            <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words">{replying.message}</p>
          </div>
          <label htmlFor={replyField} className="grid gap-1 text-sm font-semibold">
            {t("Nội dung phản hồi")}
            <textarea id={replyField} data-dialog-initial-focus className="field min-h-28" required minLength={2} maxLength={500}
              placeholder={t("Cảm ơn bạn đã góp ý! Đội ngũ đã ghi nhận và…")}
              value={replyText} onChange={event => setReplyText(event.target.value)} />
            <span className="text-xs font-normal text-[var(--a-muted)]">{t("{0}/500 ký tự", replyText.length)}</span>
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setReplying(null)}>{t("Thôi")}</Button>
            <Button type="submit" disabled={busy || replyText.trim().length < 2}>
              <Send size={15} aria-hidden="true" />{t("Gửi phản hồi")}
            </Button>
          </div>
        </form>
      )}
    </DialogPanel>
  </div>;
}
