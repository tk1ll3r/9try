import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useAction } from "../../../kernel/useAction";
import { meditationKey } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { Halo } from "./Halo";

// Outside meditationKey: taking a name reloads the screens, and the suggestions must not ask again then.
const namesKey = ["meditation-names"] as const;

/** Vào tu: three free Dharma names, one chosen and confirmed, and the name for good. */
export function DharmaNameSheet({ onClose }: { onClose(): void }) {
  const { repository } = useModule(meditationModule);
  const names = useQuery({ queryKey: namesKey, queryFn: () => repository.suggestNames(), staleTime: Infinity, gcTime: 0 });
  const { run, pending, error } = useAction(meditationKey);
  const [chosen, setChosen] = useState<string | null>(null);
  const [step, setStep] = useState<"pick" | "confirm" | "done">("pick");
  const again = () => { setChosen(null); setStep("pick"); void names.refetch(); };

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={pending} size="sm"
    title={step === "done" ? t("Lễ vào tu") : t("Chọn pháp danh")}
    description={step === "done" ? t("Pháp danh hiện trên các màn Thiền, cùng tên thường của bạn.") : t("Bạn đã đủ 10 giờ thiền. Chọn một pháp danh; chọn rồi thì không đổi được.")}>
    {step === "done" && chosen ? <div className="grid justify-items-center gap-3 text-center">
      <span className="sit-screen grid place-items-center rounded-full p-2"><Halo glow={1} label={t("Hào quang")} className="h-32 w-32" /></span>
      <p className="text-sm text-[var(--muted)]">{t("Từ nay bạn là")}</p>
      <p className="animate-pop text-2xl font-black">{chosen}</p>
      <Button className="w-full" onClick={onClose}>{t("Xong")}</Button>
    </div>
      : step === "confirm" && chosen ? <div className="space-y-4 text-center">
        <p className="text-2xl font-black">{chosen}</p>
        <p className="text-sm text-[var(--muted)]">{t("Pháp danh không đổi được sau khi chọn.")}</p>
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" disabled={pending} onClick={error ? again : () => setStep("pick")}>{error ? t("Gợi ý khác") : t("Chọn lại")}</Button>
          <Button disabled={pending} onClick={() => run(() => repository.takeName(chosen), () => setStep("done"))}>{t("Nhận pháp danh")}</Button>
        </div>
      </div>
      : <div className="space-y-3">
        {names.isPending && <div role="status" aria-label={t("Đang gợi ý pháp danh")} className="space-y-2"><div className="skeleton h-14" /><div className="skeleton h-14" /><div className="skeleton h-14" /></div>}
        {names.isError && <p role="alert" className="text-sm text-[var(--danger)]">{errorMessage(names.error, t("Chưa gợi ý được pháp danh."))}</p>}
        <div role="radiogroup" aria-label={t("Pháp danh gợi ý")} className="grid gap-2">
          {(names.data ?? []).map(name => <button key={name} type="button" role="radio" aria-checked={chosen === name} onClick={() => setChosen(name)}
            className={`pressable min-h-14 rounded-2xl border-2 px-4 text-left text-lg font-black ${chosen === name ? "border-amber-500 bg-amber-500/10" : "border-[var(--border)] bg-[var(--surface)]"}`}>{name}</button>)}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" disabled={names.isFetching} onClick={again}><RefreshCw size={16} /> {t("Gợi ý khác")}</Button>
          <Button disabled={!chosen} onClick={() => setStep("confirm")}>{t("Chọn tên này")}</Button>
        </div>
      </div>}
  </DialogPanel>;
}
