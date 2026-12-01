import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { daysSince } from "../domain/Admin";
import { adminModule } from "../admin.module";
import { useToast } from "./ui/Toast";

/** Every query of the admin pages starts with this key; "Tải lại" reads them all again. */
export const adminKey = ["admin"] as const;

export const useAdmin = () => useModule(adminModule);

export const number = (value: number) => new Intl.NumberFormat(locale).format(value);
export const when = (instant: string) => new Date(instant).toLocaleString(locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
export const dayLabel = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric" });

/** "hôm nay", "hôm qua", "3 ngày trước", or "chưa mở app": when someone last opened the app. */
export function seen(day: string | null): string {
  const days = daysSince(day, new Date());
  if (days === null) return t("chưa mở app");
  return days <= 0 ? t("hôm nay") : days === 1 ? t("hôm qua") : t("{0} ngày trước", days);
}

/** The push services by the key the server gives. */
export function serviceName(key: string): string {
  switch (key) {
    case "google": return "Google (Chrome, Android)";
    case "apple": return "Apple (iPhone, Mac)";
    case "mozilla": return "Mozilla (Firefox)";
    case "microsoft": return "Microsoft (Edge)";
    default: return t("Dịch vụ khác");
  }
}

export function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "danger" | "ok" }) {
  return <div className="admin-stat">
    <p className="admin-kpi-label">{label}</p>
    <p className={`admin-stat-value ${tone === "danger" ? "text-[var(--danger)]" : tone === "ok" ? "text-[var(--ok)]" : ""}`}>{value}</p>
    {note && <p className="admin-kpi-note">{note}</p>}
  </div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="admin-empty">{children}</p>;
}

export function Loading({ className = "h-24" }: { className?: string }) {
  return <div role="status" aria-label={t("Đang tải…")} className={`skeleton !rounded-2xl ${className}`} />;
}

export function Failed({ error }: { error: unknown }) {
  return <p role="alert" className="rounded-2xl bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{errorMessage(error, t("Chưa tải được số liệu."))}</p>;
}

/**
 * One admin action at a time: what it did, or why it did not, said in a toast; every admin query read again after it.
 * `done` runs after a success (to close a dialog, a drawer).
 */
export function useAct() {
  const queries = useQueryClient();
  const toast = useToast();
  const run = useMutation({
    mutationFn: ({ job }: { job: () => Promise<string>; done?: () => void }) => job(),
    onSuccess: (text, { done }) => { toast(text); done?.(); },
    onError: cause => toast(errorMessage(cause, t("Chưa làm được. Hãy thử lại.")), true),
    onSettled: () => queries.invalidateQueries({ queryKey: adminKey }),
  });
  return { run: (job: () => Promise<string>, done?: () => void) => run.mutate({ job, done }), busy: run.isPending };
}

/** A button that asks first; the question and what happens are said in a dialog. An optional reason goes along. */
export function ConfirmButton({ label, title, description, confirm, onConfirm, busy, variant = "ghost", reason, icon }: {
  label: string; title: string; description: string; confirm: string; onConfirm(reason: string): void; busy: boolean;
  variant?: "ghost" | "danger" | "secondary" | "primary"; reason?: boolean; icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const field = useId();
  return <>
    <Button variant={variant} disabled={busy} onClick={() => setOpen(true)}>{icon}{label}</Button>
    <DialogPanel open={open} onOpenChange={setOpen} title={title} description={description} size="sm" busy={busy}>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); onConfirm(why.trim()); setOpen(false); setWhy(""); }}>
        {reason && <label htmlFor={field} className="grid gap-1 text-sm font-semibold">{t("Lý do (ghi vào nhật ký)")}
          <input id={field} data-dialog-initial-focus className="field" maxLength={200} value={why} onChange={event => setWhy(event.target.value)} />
        </label>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("Thôi")}</Button>
          <Button type="submit" variant={variant === "ghost" ? "primary" : variant}>{confirm}</Button>
        </div>
      </form>
    </DialogPanel>
  </>;
}
