import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { Card } from "../../../kernel/ui/Card";
import { StatTile } from "../../../kernel/ui/Stat";
import { useConversations } from "./useChat";
import { t } from "../../../kernel/i18n";

/**
 * The statistics card of chat: how much was said, and with whom most. The server counts the messages
 * of the last 14 days for each conversation, so this card keeps to 14 days whatever period is chosen.
 */
export function ChatStatsCard() {
  const conversations = useConversations();
  const all = conversations.data ?? [];
  const busiest = all.filter(conversation => conversation.recentMessages > 0).sort((a, b) => b.recentMessages - a.recentMessages).slice(0, 4);
  const total = all.reduce((sum, conversation) => sum + conversation.recentMessages, 0);
  return <Card title={t("Trò chuyện · 14 ngày qua")} action={<Link to="/chat" className="card-link">{t("Mở trò chuyện")}</Link>}>
    {conversations.isPending ? <div role="status" aria-label={t("Đang tải…")} className="space-y-3">
      <div className="grid grid-cols-3 gap-2">{[0, 1, 2].map(n => <div key={n} className="skeleton h-16 rounded-2xl" />)}</div>
      <div className="skeleton h-12 rounded-2xl" />
    </div> : conversations.isError ? <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(conversations.error, t("Không tải được các cuộc trò chuyện."))}</p> : <>
      <div className="grid grid-cols-3 gap-2">
        <StatTile value={total} label={t("tin nhắn")} />
        <StatTile value={all.length} label={t("cuộc trò chuyện")} />
        <StatTile value={all.reduce((sum, conversation) => sum + conversation.unreadCount, 0)} label={t("tin chưa đọc")} />
      </div>
      {busiest.length > 0 && <>
        <p className="mb-2 mt-4 text-xs font-bold text-[var(--muted)]">{t("Trò chuyện nhiều nhất")}</p>
        <ul className="space-y-3">
          {busiest.map(conversation => <li key={conversation.id}>
            <p className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate font-semibold">{conversation.title}</span>
              <span className="shrink-0 text-xs tabular-nums text-[var(--muted)]">{t("{0} tin", conversation.recentMessages)}</span></p>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--soft)]"><i className="block h-full origin-left rounded-full bg-[var(--tone-class)]" style={{ transform: `scaleX(${conversation.recentMessages / busiest[0].recentMessages})` }} /></div>
          </li>)}
        </ul>
      </>}
    </>}
  </Card>;
}
