import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { clock, meditationName, memberSeconds, type RoomMember } from "../domain/Meditation";
import { RankAvatar } from "./rank";

export interface OnlinePerson { userId: string; name: string; avatarUrl: string | null }

/**
 * The residents of a room: who sits now, with the ring of their level and the time ticking, and, in the shared
 * room, the friends whose app is open but who are not sitting. `online` is null where it does not apply.
 */
export function Residents({ members, now, skew, online }: { members: readonly RoomMember[]; now: number; skew: number; online: readonly OnlinePerson[] | null }) {
  const sitting = members.filter(member => member.state === "focus").length;
  return <section aria-label={t("Cư dân trong phòng")} className="space-y-4">
    <div>
      <h2 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{sitting > 0 && <span className="live-dot" aria-hidden />}{t("Đang thiền · {0}", sitting)}</h2>
      {members.length ? <ul aria-label={t("Đang thiền")} className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-5">
        {members.map(member => <li key={member.userId} className={`flex min-w-0 flex-col items-center gap-1.5 text-center ${member.state === "focus" ? "" : "opacity-60"}`}>
          <RankAvatar name={member.name} src={member.avatarUrl} level={member.level} />
          <b className="w-full truncate text-xs">{meditationName(member)}</b>
          {(member.dharmaName || member.isMe) && <small className="-mt-1 w-full truncate text-[11px] text-[var(--muted)]">{member.isMe ? t("Bạn") : member.name}</small>}
          <span className="text-[11px] font-semibold tabular-nums text-[var(--muted)]">{member.state === "focus" ? clock(memberSeconds(member, now, skew)) : t("tạm dừng")}</span>
        </li>)}
      </ul> : <p className="text-sm text-[var(--muted)]">{t("Chưa ai ngồi. Bạn mở đầu nhé.")}</p>}
    </div>
    {online && <div>
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Đang online · {0}", online.length)}</h2>
      {online.length ? <ul aria-label={t("Đang online")} className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {online.map(person => <li key={person.userId} className="flex w-16 shrink-0 flex-col items-center gap-1 text-center">
          <span className="relative"><Avatar name={person.name} src={person.avatarUrl} className="size-11 bg-[var(--soft)] text-sm font-bold text-[var(--ink)] opacity-75" />
            <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-[var(--paper)] bg-emerald-400" aria-hidden /></span>
          <b className="w-full truncate text-[11px]">{person.name}</b>
          <small className="text-[10px] text-[var(--muted)]">{t("chưa vào thiền")}</small>
        </li>)}
      </ul> : <p className="text-sm text-[var(--muted)]">{t("Bạn bè chia sẻ trạng thái online sẽ hiện ở đây khi mở app.")}{" "}
        <Link to="/me/privacy" className="inline-flex min-h-11 items-center font-semibold text-[var(--ink)] underline">{t("Chia sẻ của tôi")}</Link></p>}
    </div>}
  </section>;
}
