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
import { dharmaNameProblem, dharmaPrefix, dharmaRest, toDharmaName } from "../domain/dharmaNames";
import { meditationModule } from "../meditation.module";
import { Halo } from "./Halo";

// Outside meditationKey: taking a name reloads the screens, and the suggestions must not ask again then.
const namesKey = ["meditation-names"] as const;

/**
 * Quy y: the person writes a Dharma name of their own after "Thích" (the app's three suggestions fill the field
 * when tapped), confirms it, and has it for good.
 */
export function DharmaNameSheet({ onClose }: { onClose(): void }) {
  const { repository } = useModule(meditationModule);
  const names = useQuery({ queryKey: namesKey, queryFn: () => repository.suggestNames(), staleTime: Infinity, gcTime: 0 });
  const { run, pending, error } = useAction(meditationKey);
  const [typed, setTyped] = useState("");
  const [step, setStep] = useState<"pick" | "confirm" | "done">("pick");
  const chosen = toDharmaName(typed);
  const problem = dharmaNameProblem(chosen);
  const problemText = problem === "shape" ? t("Pháp danh gồm 1 đến 3 chữ sau \"Thích\", mỗi chữ chỉ có chữ cái.")
    : problem === "not allowed" ? t("Pháp danh này không dùng được. Hãy đặt tên khác.") : "";
  const again = () => { setStep("pick"); void names.refetch(); };

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={pending} size="sm"
    title={step === "done" ? t("Lễ quy y") : t("Chọn pháp danh")}
    description={step === "done" ? t("Pháp danh hiện trên các màn Thiền, cùng tên thường của bạn.") : t("Bạn đã quy y Tam bảo. Tự đặt pháp danh của mình; đặt rồi thì không đổi được.")}>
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
          <Button variant="ghost" disabled={pending} onClick={() => setStep("pick")}>{t("Sửa tên")}</Button>
          <Button disabled={pending} onClick={() => run(() => repository.takeName(chosen), () => setStep("done"))}>{t("Nhận pháp danh")}</Button>
        </div>
      </div>
      : <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (!problem) setStep("confirm"); }}>
        <div>
          <label htmlFor="dharma-name" className="text-sm font-semibold">{t("Pháp danh của bạn")}</label>
          <div className="mt-1.5 flex min-h-12 items-center overflow-hidden rounded-[var(--r-sm)] border-[1.5px] border-[var(--field-line)] bg-[var(--surface)] focus-within:border-[var(--focus)] focus-within:shadow-[0_0_0_2px_var(--focus)]">
            <span aria-hidden className="self-stretch border-r-2 border-[var(--field-line)] bg-amber-500/15 px-3 py-3 text-base font-black text-amber-800 dark:text-amber-200">{dharmaPrefix}</span>
            <input id="dharma-name" value={typed} onChange={event => setTyped(event.target.value)} autoComplete="off" autoCapitalize="words" spellCheck={false} maxLength={40}
              aria-describedby="dharma-name-hint" aria-invalid={!!problemText || undefined} placeholder={t("Tâm An")}
              className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base font-semibold outline-none placeholder:font-normal placeholder:text-[var(--muted)]" />
          </div>
          <p id="dharma-name-hint" aria-live="polite" className={`mt-1.5 text-sm ${problemText ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
            {problemText || t("1 đến 3 chữ, ví dụ \"Tâm An\". Chữ đầu mỗi từ tự viết hoa.")}
          </p>
        </div>
        <div className="rounded-2xl border-2 border-dashed border-amber-500/40 bg-amber-500/10 p-4 text-center">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Pháp danh sẽ là")}</p>
          <p className="mt-1 min-h-8 break-words text-2xl font-black">{chosen || `${dharmaPrefix} …`}</p>
        </div>
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[var(--muted)]">{t("Chưa nghĩ ra? Chạm để dùng")}</p>
            <Button variant="ghost" className="shrink-0 whitespace-nowrap" disabled={names.isFetching} onClick={again}><RefreshCw size={16} /> {t("Gợi ý khác")}</Button>
          </div>
          {names.isPending && <div role="status" aria-label={t("Đang gợi ý pháp danh")} className="mt-2 flex gap-2"><div className="skeleton h-11 w-28 !rounded-full" /><div className="skeleton h-11 w-28 !rounded-full" /><div className="skeleton h-11 w-28 !rounded-full" /></div>}
          {names.isError && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{errorMessage(names.error, t("Chưa gợi ý được pháp danh."))}</p>}
          <div aria-label={t("Pháp danh gợi ý")} role="group" className="mt-2 flex flex-wrap gap-2">
            {(names.data ?? []).map(name => <button key={name} type="button" aria-pressed={chosen === name} onClick={() => setTyped(dharmaRest(name))}
              className={`pressable min-h-11 rounded-full border-2 px-3.5 text-sm font-bold ${chosen === name ? "border-amber-500 bg-amber-500/15" : "border-[var(--border)] bg-[var(--surface)]"}`}>{name}</button>)}
          </div>
        </div>
        <Button type="submit" className="w-full" disabled={!!problem}>{t("Đặt tên này")}</Button>
      </form>}
  </DialogPanel>;
}
