import { useState } from "react";
import { Button } from "../../../../kernel/ui/Button";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import type { AccountChange } from "../../domain/Account";
import { errorText } from "../ui";

/**
 * Confirms one change to an account and asks why. The reason goes into the chained security log
 * with the change, so it is required, as the database requires it.
 */
export function ActionDialog({ change, accountName, busy, error, onConfirm, onClose }: {
  change: AccountChange | null;
  accountName: string;
  busy: boolean;
  error: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  const valid = trimmed.length >= 3 && trimmed.length <= 300;
  return <DialogPanel size="sm" surface="ops" open={Boolean(change)} busy={busy} alert={change?.danger}
    onOpenChange={open => { if (!open) { setReason(""); onClose(); } }}
    title={change?.title ?? ""} description={`${accountName} · ${change?.body ?? ""}`}>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (valid) onConfirm(trimmed); }}>
      <label className="block text-xs font-semibold">
        <span className="text-[var(--muted)]">Reason, kept in the security log</span>
        <textarea data-dialog-initial-focus rows={3} maxLength={300} value={reason} onChange={event => setReason(event.target.value)}
          placeholder="For example: reported for spam on 14/11; asked by the owner"
          className="mt-1 w-full rounded-xl border-2 border-[var(--field-line)] bg-[var(--surface)] p-3 text-sm text-[var(--ink)] transition-colors focus-visible:border-[var(--focus)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]" />
        <span className="mt-1 block text-xs font-normal text-[var(--muted)]">{trimmed.length}/300 · at least 3 characters</span>
      </label>
      {error ? <p role="alert" className="text-sm text-rose-300">{errorText(error)}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" className="border-2 border-[var(--border)]" onClick={() => { setReason(""); onClose(); }} disabled={busy}>Cancel</Button>
        <Button type="submit" variant={change?.danger ? "danger" : "primary"} disabled={!valid || busy}>{busy ? "Applying…" : change?.title}</Button>
      </div>
    </form>
  </DialogPanel>;
}
