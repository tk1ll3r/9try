import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { chatModule } from "../chat.module";
import { chatKey } from "./useChat";
import { t } from "../../../kernel/i18n";

/** `/chat/with/:userId` and `/chat/group/:groupId`: find or create the conversation, then go to it. */
export function OpenChatPage() {
  const { userId, groupId } = useParams();
  // What another screen handed over for the first message (a line to write, a card) goes on to the conversation.
  const handed = useSearchParams()[0].toString();
  const chat = useModule(chatModule);
  const queries = useQueryClient();
  const opened = useQuery({
    queryKey: [...chatKey, "open", userId ?? groupId],
    queryFn: async () => {
      const id = userId ? await chat.openDirect(userId) : await chat.openGroup(groupId!);
      // Ensure conversations list is fresh so ChatPage finds it immediately.
      await queries.refetchQueries({ queryKey: [...chatKey, "conversations"] });
      return id;
    },
    staleTime: 0,
    gcTime: 0,
  });
  if (opened.data) return <Navigate to={`/chat/${opened.data}${handed ? `?${handed}` : ""}`} replace />;
  if (!opened.isFetching && opened.isError) return <div role="alert" className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm">
    <p className="text-[var(--danger)]">{errorMessage(opened.error, t("Không mở được cuộc trò chuyện."))}</p>
    <Link to="/chat" className="pressable inline-flex min-h-11 items-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 font-semibold">{t("Về danh sách trò chuyện")}</Link>
  </div>;
  return <div role="status" aria-label={t("Đang mở cuộc trò chuyện…")} className="mx-auto max-w-xl space-y-3 py-6">
    <div className="skeleton h-12 rounded-2xl" />
    <div className="skeleton h-10 w-2/5 !rounded-[20px]" />
    <div className="skeleton ml-auto h-10 w-1/2 !rounded-[20px]" />
  </div>;
}
