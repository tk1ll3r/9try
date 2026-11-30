import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { adminModule } from "../admin.module";

/** Every query of the admin pages starts with this key; "Tải lại" reads them all again. */
export const adminKey = ["admin"] as const;

export const useAdmin = () => useModule(adminModule);

export const number = (value: number) => new Intl.NumberFormat(locale).format(value);
export const when = (instant: string) => new Date(instant).toLocaleString(locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
export const dayLabel = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric" });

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
  return <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
    <p className="text-xs font-semibold text-[var(--muted)]">{label}</p>
    <p className={`mt-0.5 text-2xl font-black tabular-nums ${tone === "danger" ? "text-[var(--danger)]" : tone === "ok" ? "text-[var(--ok)]" : ""}`}>{value}</p>
    {note && <p className="text-xs text-[var(--muted)]">{note}</p>}
  </div>;
}

/**
 * A number a day over a few days: one series, so no legend (the title names it), a readout of the day under the
 * pointer (the last day otherwise), and a table that says the same in words. Colours from the landing page's chart.
 */
export function MiniBars({ title, days, format = number }: { title: string; days: { day: string; value: number }[]; format?: (value: number) => string }) {
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const top = Math.max(1, ...days.map(item => item.value));
  const shown = active ?? days.length - 1;
  return <figure className="hours-chart min-w-0" aria-labelledby={id}>
    <figcaption>
      <p id={id} className="text-sm font-semibold text-[var(--muted)]">{title}</p>
      {days[shown] && <p aria-live="polite" className="mt-0.5 font-bold tabular-nums">{t("{0}: {1}", dayLabel(days[shown]!.day), format(days[shown]!.value))}</p>}
    </figcaption>
    <div className="hours-plot !h-24" style={{ gridTemplateColumns: `repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))` }} aria-hidden="true" onPointerLeave={() => setActive(null)}>
      {days.map((item, index) => <div key={item.day} className="hours-col" data-active={active === index || undefined}
        onPointerEnter={() => setActive(index)} onPointerDown={() => setActive(index)}>
        <span className="hours-bar" style={{ height: item.value ? `max(3px, ${(item.value / top) * 100}%)` : "0" }} />
      </div>)}
    </div>
    <table className="sr-only">
      <caption>{title}</caption>
      <tbody>{days.map(item => <tr key={item.day}><th scope="row">{dayLabel(item.day)}</th><td>{format(item.value)}</td></tr>)}</tbody>
    </table>
  </figure>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-[var(--border)] p-4 text-sm text-[var(--muted)]">{children}</p>;
}

export function Loading({ className = "h-24" }: { className?: string }) {
  return <div role="status" aria-label={t("Đang tải…")} className={`skeleton !rounded-2xl ${className}`} />;
}

export function Failed({ error }: { error: unknown }) {
  return <p role="alert" className="rounded-2xl bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{errorMessage(error, t("Chưa tải được số liệu."))}</p>;
}

/**
 * One admin action at a time: what it did, or why it did not, said once under the page's title; every admin query
 * read again after it.
 */
export function useAct() {
  const queries = useQueryClient();
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const run = useMutation({
    mutationFn: (job: () => Promise<string>) => job(),
    onMutate: () => setNotice(null),
    onSuccess: text => setNotice({ text, failed: false }),
    onError: cause => setNotice({ text: errorMessage(cause, t("Chưa làm được. Hãy thử lại.")), failed: true }),
    onSettled: () => queries.invalidateQueries({ queryKey: adminKey }),
  });
  const view = notice && <p role={notice.failed ? "alert" : "status"} className={`rounded-2xl p-3 text-sm font-semibold ${notice.failed ? "bg-[var(--danger-bg)] text-[var(--danger)]" : "border border-[var(--border)] bg-[var(--soft)]"}`}>{notice.text}</p>;
  return { run: (job: () => Promise<string>) => run.mutate(job), busy: run.isPending, notice: view };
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
