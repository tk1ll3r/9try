import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { t } from "../../../kernel/i18n";
import { missedEventMs } from "../../../kernel/realtime";
import { useModule } from "../../../kernel/session";
import { chatModule } from "../chat.module";

/**
 * Unread messages across all conversations, shown on the chat tab. The public channel's count stays on its
 * own row, or the tab would always be lit (the same rule as `tabUnread` in domain/Chat.ts, written here so the
 * tab does not pull the chat's domain or notificationTexts into the signed-in shell).
 */
export function ChatUnreadBadge() {
  const chat = useModule(chatModule);
  const { data } = useQuery({
    queryKey: ["chat", "conversations"] as const,
    queryFn: () => chat.conversations(),
    refetchInterval: missedEventMs,
    staleTime: missedEventMs,
  });
  const count = useMemo(() => (data ?? []).reduce((sum, conversation) => sum + (conversation.kind === "public" ? 0 : conversation.unreadCount), 0), [data]);
  if (!count) return null;
  return <span aria-label={t("{0} tin nhắn chưa đọc", count)} data-dense className="absolute -right-2 -top-1.5 grid min-w-4.5 place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-4.5 text-white">{count > 9 ? "9+" : count}</span>;
}
