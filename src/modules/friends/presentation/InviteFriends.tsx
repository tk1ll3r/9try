import { Flower2, Megaphone, Send, UserPlus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { friendsModule } from "../friends.module";

/**
 * For someone with no friends in the app yet: one tap makes the friend link and opens the phone's share sheet
 * (Zalo, Messenger…), so three close friends can join at once; and two places where people already are.
 */
export function InviteFriends() {
  const friends = useModule(friendsModule);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");

  const share = async (url: string) => {
    const text = t("Vào Gnouht Together kết bạn với mình nhé, xem mình đang làm gì và chụp ảnh 24 giờ cùng nhau:");
    if ("share" in navigator) {
      try { await navigator.share({ title: "Gnouht Together", text, url }); return; }
      catch (cause) { if ((cause as Error)?.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(`${text} ${url}`); setNote(t("Đã sao chép lời mời. Dán vào Zalo hay Messenger để gửi.")); }
    catch { setNote(t("Gửi liên kết này cho bạn bè:")); }
  };

  async function invite() {
    if (link) return void share(link);
    setBusy(true); setNote("");
    try {
      const result = await friends.createInvite();
      const url = `${window.location.origin}/invite/friend/${result.token}`;
      setLink(url);
      await share(url);
    } catch (cause) {
      setNote(errorMessage(cause, t("Chưa tạo được liên kết mời. Hãy thử lại.")));
    } finally { setBusy(false); }
  }

  return <div className="grid gap-3 rounded-[var(--r-md)] border border-dashed border-[var(--border)] p-3">
    <p className="text-sm text-[var(--muted)]">{t("Kết bạn để thấy mode và ảnh của nhau. Mời ba người bạn thân, cả nhóm vui hơn ngay từ hôm nay.")}</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => void invite()} className="!rounded-2xl"><Send size={17} aria-hidden="true" /> {busy ? t("Đang tạo…") : t("Mời 3 bạn thân")}</Button>
      <Link to="/me/friends" className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-semibold"><UserPlus size={17} aria-hidden="true" /> {t("Tìm theo username")}</Link>
    </div>
    {note && <p role="status" className="text-sm font-semibold">{note}{link && note === t("Gửi liên kết này cho bạn bè:") && <span className="mt-1 block break-all font-normal">{link}</span>}</p>}
    <div className="flex flex-wrap gap-2 text-sm">
      <Link to="/chat" className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--soft)] px-3 font-semibold"><Megaphone size={16} aria-hidden="true" /> {t("Chào mọi người ở Kênh chung")}</Link>
      <Link to="/meditate/tree" className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--soft)] px-3 font-semibold"><Flower2 size={16} aria-hidden="true" /> {t("Treo một điều ước")}</Link>
    </div>
  </div>;
}
