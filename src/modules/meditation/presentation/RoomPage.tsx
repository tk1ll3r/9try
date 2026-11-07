import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Avatar } from "../../../kernel/ui/Avatar";
import { useMyGroups } from "../../groups";
import { clock, sharedRoom } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { buzz } from "./device";
import { Lotus } from "./Lotus";
import { loadChoices, useRoom, useSit } from "./useMeditation";

/**
 * A room: the shared one or a group's. Everyone sitting in it is a lotus on the pond; a folded one has stepped
 * away. While two or more sit at once, the room's own bloom grows; it starts again when someone leaves.
 */
export function RoomPage() {
  const { id = sharedRoom } = useParams();
  const groupId = id === sharedRoom ? null : id;
  const { sound } = useModule(meditationModule);
  const { sit, view } = useSit();
  const navigate = useNavigate();
  const room = useRoom(groupId);
  const groups = useMyGroups();
  const [now, setNow] = useState(Date.now());
  const [problem, setProblem] = useState("");
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  const members = room.data ?? [];
  const sitting = members.filter(member => member.state === "focus");
  const skew = members[0] ? Date.now() - Date.parse(members[0].serverNow) : 0;
  const shown = (member: (typeof members)[number]) => member.creditedSeconds + (member.state === "focus" ? Math.max(0, (now - skew - Date.parse(member.liveSince)) / 1000) : 0);
  // The room bloom: how long everyone sitting now has sat together, from the latest of their starts.
  const together = sitting.length >= 2 ? Math.max(0, (now - skew - Math.max(...sitting.map(member => Date.parse(member.startedAt)))) / 1000) : 0;
  const name = groupId ? groups.data?.find(group => group.id === groupId)?.name ?? t("Phòng nhóm") : t("Phòng chung");
  const mine = view.sessionId && (view.groupId ?? null) === groupId;

  async function join() {
    setProblem("");
    const choices = loadChoices();
    if (choices.sound !== "none" || choices.bell) sound.unlock();
    buzz(18);
    try { await sit.start(choices.minutes * 60, groupId); navigate("/meditate/session"); }
    catch (error) { setProblem(errorMessage(error, t("Chưa bắt đầu được. Hãy thử lại."))); }
  }

  return <div className="space-y-4">
    <header>
      <p className="text-sm font-semibold text-[var(--muted)]">{sitting.length ? t("{0} người đang thiền", sitting.length) : t("Phòng đang yên lặng")}</p>
      <h1 className="mt-1 text-3xl font-black tracking-[-.04em]">{name}</h1>
    </header>
    <section aria-label={t("Hồ sen của phòng")} className="sit-screen relative overflow-hidden rounded-[var(--r-xl)] p-5 shadow-e3">
      <div className="flex items-center justify-between text-sm text-pink-100/80">
        <span>{together ? t("Cùng nhau {0}", clock(together)) : t("Hai người cùng ngồi thì hồ sen chung nở")}</span>
      </div>
      <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
        {members.map(member => <li key={member.userId} className="flex flex-col items-center text-center">
          <Lotus open={member.state === "focus" ? 0.75 : 0} folded={member.state !== "focus"} bloom={Math.min(1, shown(member) / Math.max(1, member.plannedSeconds))} className={`h-20 w-20 ${member.state === "focus" ? "animate-float" : ""}`} />
          <span className="-mt-2 flex items-center gap-1.5"><Avatar name={member.name} src={member.avatarUrl} className="size-6 bg-pink-200 text-[10px] font-black text-[#3b1230]" /><b className="max-w-[5.5rem] truncate text-xs">{member.isMe ? t("Bạn") : member.name}</b></span>
          <span className="text-[11px] tabular-nums text-pink-100/70">{member.state === "focus" ? clock(shown(member)) : t("tạm dừng")}</span>
        </li>)}
      </ul>
      {members.length === 0 && room.isSuccess && <p className="py-6 text-center text-sm text-pink-100/70">{t("Chưa ai ngồi. Bạn mở đầu nhé.")}</p>}
      {room.isError && <p role="alert" className="mt-3 text-sm text-rose-200">{errorMessage(room.error, t("Không tải được phòng."))}</p>}
      <div className="mt-5 flex justify-center">
        {mine ? <Link to="/meditate/session" className="pressable inline-flex min-h-12 items-center gap-2 rounded-full bg-pink-100 px-6 font-bold text-[#3b1230]"><Play size={18} /> {t("Quay lại phiên thiền")}</Link>
          : <button type="button" onClick={() => void join()} className="pressable inline-flex min-h-12 items-center gap-2 rounded-full bg-gradient-to-r from-pink-300 to-rose-300 px-6 font-black text-[#3b1230]"><Play size={18} /> {t("Ngồi cùng")}</button>}
      </div>
      {problem && <p role="alert" className="mt-2 text-center text-sm text-rose-200">{problem}</p>}
    </section>
  </div>;
}
