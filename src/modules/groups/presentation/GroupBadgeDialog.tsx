import { MessageCircle, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import type { GroupSummary } from "../domain/Group";
import { GroupBadgePill, GroupBadgeProgressCard } from "./GroupBadge";

/** Detail modal opened only when a user taps a group badge chip on the badge strip. */
export function GroupBadgeDialog({ group, onClose }: { group: GroupSummary; onClose(): void }) {
  return (
    <DialogPanel
      open
      onOpenChange={open => { if (!open) onClose(); }}
      size="sm"
      title={group.name}
      description={t("{0} thành viên", group.memberCount)}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          {group.avatarUrl
            ? <Avatar name={group.name} src={group.avatarUrl} className="size-14 shrink-0 bg-[var(--ink)] text-xl font-black text-[var(--paper)]" />
            : <span className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={24} /></span>}
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-black">{group.name}</p>
            <div className="mt-1"><GroupBadgePill tier={group.badgeTier} /></div>
          </div>
        </div>
        <GroupBadgeProgressCard group={group} />
        <div className="flex flex-wrap gap-2">
          <Link to={`/chat/group/${group.id}`} onClick={onClose} className="pressable inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--cta)] px-4 text-sm font-bold text-[var(--on-cta)]">
            <MessageCircle size={17} /> {t("Mở chat nhóm")}
          </Link>
          <Link to={`/groups/${group.id}`} onClick={onClose} className="pressable inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-4 text-sm font-bold">
            <UsersRound size={17} /> {t("Trang nhóm")}
          </Link>
        </div>
      </div>
    </DialogPanel>
  );
}
