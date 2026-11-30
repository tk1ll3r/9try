import { Check, MessageCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { useModule } from "../../../kernel/session";
import { useQueryClient } from "@tanstack/react-query";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { friendsModule } from "../friends.module";
import { friendsKey, useFriendConnections } from "./useFriends";
import { chatKey } from "../../chat";
import { useMemo, useState } from "react";
import { t } from "../../../kernel/i18n";

/** Today's card: friend requests waiting for an answer, answered in place. */
export function FriendRequestsCard() {
  const friends = useModule(friendsModule);
  const queries = useQueryClient();
  const connections = useFriendConnections();
  const incoming = useMemo(() => (connections.data ?? []).filter(item => item.status === "pending" && item.direction === "incoming"), [connections.data]);
  const { run, pending, error } = useAction(friendsKey);
  const [justAccepted, setJustAccepted] = useState<{ userId: string; name: string } | null>(null);
  if (!incoming.length && !justAccepted) return null;

  return <Card title={t("Lời mời kết bạn · {0}", incoming.length)} action={<Link to="/me/friends" className="card-link">{t("Bạn bè")}</Link>}>
    {justAccepted && (
      <div role="status" className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] p-3 text-sm">
        <span className="font-semibold text-[var(--ok)]">{t("Hai bạn đã là bạn bè")}</span>
        <Link to={`/chat/with/${justAccepted.userId}`} className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--ink)] px-3 text-sm font-semibold text-[var(--paper)]">
          <MessageCircle size={16} /> {t("Nhắn tin ngay")}
        </Link>
      </div>
    )}
    <ul className="space-y-2">
      {incoming.map(item => <li key={item.userId} className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 [content-visibility:auto] [contain-intrinsic-size:auto_72px]">
        <span className="min-w-32 flex-1">
          <b className="block truncate">{item.displayName}</b>
          {item.username && <span className="text-xs text-[var(--muted)]">@{item.username}</span>}
        </span>
        <Button className="px-3" disabled={pending} aria-label={t("Chấp nhận {0}", item.displayName)} onClick={() => run(
          () => friends.respond(item.userId, true),
          () => {
            void queries.invalidateQueries({ queryKey: [...chatKey] });
            setJustAccepted({ userId: item.userId, name: item.displayName });
          }
        )}><Check size={16} /> {t("Chấp nhận")}</Button>
        <Button variant="ghost" className="px-3" disabled={pending} aria-label={t("Từ chối {0}", item.displayName)} onClick={() => run(() => friends.respond(item.userId, false))}>{t("Từ chối")}</Button>
      </li>)}
    </ul>
    {error && <p role="alert" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
  </Card>;
}
