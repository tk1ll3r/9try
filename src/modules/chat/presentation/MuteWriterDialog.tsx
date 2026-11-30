import { useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { chatModule } from "../chat.module";

const lengths = [[60, () => t("1 giờ")], [24 * 60, () => t("24 giờ")], [7 * 24 * 60, () => t("7 ngày")]] as const;

/** For an app admin in the public channel: keep the writer of a message from writing there for a while. */
export default function MuteWriterDialog({ userId, name, onClose }: { userId: string; name: string; onClose(): void }) {
  const chat = useModule(chatModule);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");

  async function mute(minutes: number, label: string) {
    setBusy(true); setProblem("");
    const error = await chat.mutePublicWriter(userId, minutes).then(() => null, (cause: unknown) => cause);
    setBusy(false);
    if (error) setProblem(errorMessage(error, t("Chưa tắt tiếng được. Hãy thử lại.")));
    else setDone(minutes ? t("{0} không gửi được tin ở Kênh chung trong {1}.", name, label) : t("{0} lại gửi được tin ở Kênh chung.", name));
  }

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={busy} size="sm" title={t("Tắt tiếng {0} ở Kênh chung", name)}
    description={done || t("Người này vẫn đọc được Kênh chung và dùng mọi chỗ khác của ứng dụng.")}>
    {done ? <Button className="w-full" onClick={onClose}>{t("Xong")}</Button> : <div className="grid gap-2">
      {lengths.map(([minutes, label]) => <Button key={minutes} variant="ghost" className="w-full border border-[var(--border)]" disabled={busy} onClick={() => void mute(minutes, label())}>{label()}</Button>)}
      <Button variant="ghost" className="w-full" disabled={busy} onClick={() => void mute(0, "")}>{t("Bỏ tắt tiếng")}</Button>
      {problem && <p role="alert" className="rounded-2xl bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{problem}</p>}
    </div>}
  </DialogPanel>;
}
