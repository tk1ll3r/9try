import { Search, UserPlus, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { locale, t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useAcceptedFriends } from "../../friends";
import { useMyGroups } from "../../groups";
import { folded } from "../domain/mentions";

const row = "pressable flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left hover:bg-[var(--soft)]";
const heading = "mb-1 mt-3 px-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]";

/**
 * "Nhắn tin": a friend or a group to write to, found by name (marks or not, as the list's search). Opening one goes
 * through `/chat/with/…` or `/chat/group/…`, which find the conversation or start it. Loaded when the button is pressed.
 */
export default function NewChatDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const friends = useAcceptedFriends();
  const groups = useMyGroups();
  const [query, setQuery] = useState("");
  const wanted = folded(query.trim());
  const people = useMemo(() => friends
    .filter(friend => !wanted || folded(friend.displayName).includes(wanted) || folded(friend.username ?? "").includes(wanted))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, locale)), [friends, wanted]);
  const teams = useMemo(() => (groups.data ?? []).filter(group => !wanted || folded(group.name).includes(wanted)), [groups.data, wanted]);
  const close = () => onOpenChange(false);
  const nobody = friends.length === 0 && (groups.data?.length ?? 0) === 0;

  return <DialogPanel open={open} onOpenChange={onOpenChange} size="sm" title={t("Nhắn tin mới")} description={t("Chọn một người bạn hoặc một nhóm để nhắn.")}>
    {!nobody && <label className="flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-[var(--field-line)] bg-[var(--surface)] px-4 focus-within:border-[var(--focus)]">
      <Search size={17} aria-hidden className="shrink-0 text-[var(--muted)]" />
      <span className="sr-only">{t("Tìm bạn bè hoặc nhóm")}</span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Tìm bạn bè hoặc nhóm")}
        className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-[var(--muted)]" />
    </label>}
    <div className="-mx-2 mt-1 max-h-[min(55svh,26rem)] overflow-y-auto overscroll-contain">
      {people.length > 0 && <section aria-label={t("Bạn bè")}>
        <h3 className={heading}>{t("Bạn bè")}</h3>
        <ul>{people.map(friend => <li key={friend.userId}>
          <Link to={`/chat/with/${friend.userId}`} onClick={close} className={row}>
            <Avatar name={friend.displayName} src={friend.avatarUrl} className="size-11 shrink-0 bg-[var(--ink)] font-black text-[var(--paper)]" />
            <span className="min-w-0 flex-1 truncate font-semibold">{friend.displayName}</span>
          </Link>
        </li>)}</ul>
      </section>}
      {teams.length > 0 && <section aria-label={t("Nhóm")}>
        <h3 className={heading}>{t("Nhóm")}</h3>
        <ul>{teams.map(group => <li key={group.id}>
          <Link to={`/chat/group/${group.id}`} onClick={close} className={row}>
            {group.avatarUrl ? <Avatar name={group.name} src={group.avatarUrl} className="size-11 shrink-0 bg-[var(--ink)] font-black text-[var(--paper)]" />
              : <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={18} aria-hidden /></span>}
            <span className="min-w-0 flex-1 truncate font-semibold">{group.name}</span>
          </Link>
        </li>)}</ul>
      </section>}
      {nobody ? <div className="px-2 py-3">
        <p className="text-sm text-[var(--muted)]">{t("Kết bạn để nhắn tin với nhau.")}</p>
        <Link to="/me/friends" onClick={close} className="pressable mt-3 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--lime)] px-4 font-semibold text-[#2b1422]"><UserPlus size={17} aria-hidden /> {t("Thêm bạn bè")}</Link>
      </div>
        : !people.length && !teams.length && <p role="status" className="px-2 py-3 text-sm text-[var(--muted)]">{t("Không thấy gì khớp.")}</p>}
    </div>
  </DialogPanel>;
}
