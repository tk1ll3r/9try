import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Link2Off, MessageCircle } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { Card } from "../../../kernel/ui/Card";
import { friendsModule } from "../friends.module";
import { friendsKey } from "./useFriends";
import { chatKey } from "../../chat";
import { t } from "../../../kernel/i18n";

/** Opened from a personal link: makes the signed-in user a friend of the link's owner. */
export function FriendInvitePage() {
  const { token = "" } = useParams();
  const friends = useModule(friendsModule);
  const queries = useQueryClient();
  // Using a link twice changes nothing, so a repeated call is harmless.
  // Returns the inviter's UUID so we can offer an immediate message CTA.
  const claim = useQuery({
    queryKey: [...friendsKey, "claim", token],
    queryFn: async () => {
      const inviterId = await friends.claimInvite(token);
      void queries.invalidateQueries({ queryKey: [...friendsKey] });
      void queries.invalidateQueries({ queryKey: [...chatKey] });
      return inviterId;
    },
    staleTime: Infinity,
  });

  return (
    <div className="mx-auto max-w-xl pt-10">
      <Card>
        <div className="py-8 text-center">
          {claim.isSuccess ? <CheckCircle2 className="mx-auto text-[var(--ok)]" size={42} /> : claim.isError ? <Link2Off className="mx-auto text-[var(--danger)]" size={42} /> : <div aria-hidden className="skeleton mx-auto size-11 rounded-full" />}
          <h1 className="mt-5 text-2xl font-black">{claim.isSuccess ? t("Hai bạn đã là bạn bè") : claim.isError ? t("Liên kết không dùng được") : t("Đang kết bạn…")}</h1>
          {claim.isError && <p role="alert" className="mt-2 text-sm font-semibold text-[var(--danger)]">{errorMessage(claim.error, t("Không dùng được liên kết này."))}</p>}
          {claim.isSuccess && (
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {typeof claim.data === "string" && claim.data && (
                <Link to={`/chat/with/${claim.data}`} className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--ink)] px-4 text-sm font-semibold text-[var(--paper)]">
                  <MessageCircle size={16} /> {t("Nhắn tin ngay")}
                </Link>
              )}
              <Link to="/me/friends" className="pressable inline-flex min-h-11 items-center rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-4 text-sm font-semibold">{t("Mở danh sách bạn bè")}</Link>
            </div>
          )}
          {claim.isError && <Link to="/me/friends" className="pressable mt-6 inline-flex min-h-11 items-center rounded-2xl border border-[var(--border)] bg-[var(--ink)] px-4 text-sm font-semibold text-[var(--paper)]">{t("Mở danh sách bạn bè")}</Link>}
        </div>
      </Card>
    </div>
  );
}
