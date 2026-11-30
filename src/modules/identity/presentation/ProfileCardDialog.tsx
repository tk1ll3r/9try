import { useQuery } from "@tanstack/react-query";
import { Flame } from "lucide-react";
import type { ReactNode } from "react";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { Avatar } from "../../../kernel/ui/Avatar";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { identityModule } from "../identity.module";
import { birthdayText } from "../domain/Profile";
import { profileKey } from "./useProfile";
import { t } from "../../../kernel/i18n";
import { useMomentStreaks } from "../../moments";

/**
 * A friend's card: their picture, name, and the parts of the profile they show to friends. `name` is
 * shown until the card has loaded. `children` are the things to do with this person, such as a link
 * to the conversation.
 */
export function ProfileCardDialog({ userId, name, open, onOpenChange, children }: {
  userId: string; name: string; open: boolean; onOpenChange(open: boolean): void; children?: ReactNode;
}) {
  const profiles = useModule(identityModule);
  const streak = useMomentStreaks(open).get(userId) ?? 0;
  const card = useQuery({ queryKey: [...profileKey, "card", userId], queryFn: () => profiles.card(userId), enabled: open });
  const shown = card.data;
  return <DialogPanel size="sm" open={open} onOpenChange={onOpenChange} title={shown?.displayName || name} description={shown?.username ? `@${shown.username}` : t("Hồ sơ bạn bè")}>
    <div className="flex items-start gap-4">
      <Avatar name={shown?.displayName || name} src={shown?.avatarUrl} className="size-16 shrink-0 border border-[var(--border)] bg-[var(--ink)] text-2xl font-black text-[var(--paper)] sm:size-20 sm:text-3xl" />
      <div className="min-w-0 flex-1 text-sm leading-6">
        {card.isPending && <div role="status" aria-label={t("Đang tải hồ sơ…")} className="space-y-2 py-1">
          <span aria-hidden className="skeleton block h-4 w-4/5 rounded-lg" />
          <span aria-hidden className="skeleton block h-4 w-3/5 rounded-lg" />
        </div>}
        {card.isError && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 font-semibold text-[var(--danger)]">{errorMessage(card.error, t("Không thể tải hồ sơ."))}</p>}
        {streak >= 3 && <p className="mb-2 inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--lime)] px-2.5 py-1 text-xs font-bold text-[#160f14]"><Flame size={14} aria-hidden /> {t("Chuỗi đăng tin {0} ngày", streak)}</p>}
        {card.isSuccess && !shown && <p className="text-[var(--muted)]">{t("Chỉ bạn bè mới xem được hồ sơ của nhau.")}</p>}
        {shown && (shown.bio ? <p className="whitespace-pre-wrap break-words">{shown.bio}</p> : <p className="text-[var(--muted)]">{t("Chưa có lời giới thiệu.")}</p>)}
        {shown?.birthday && <p className="mt-1 text-[var(--muted)]">{t("Sinh nhật {0}", birthdayText(shown.birthday))}</p>}
      </div>
    </div>
    {children && <div className="mt-5 flex flex-wrap gap-2">{children}</div>}
  </DialogPanel>;
}
