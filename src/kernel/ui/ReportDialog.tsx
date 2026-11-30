import { useState } from "react";
import { errorMessage } from "../errors";
import { t } from "../i18n";
import { requireSupabase } from "../supabase";
import { Button } from "./Button";
import { DialogPanel } from "./DialogPanel";

export type ReportKind = "message" | "wish" | "feed_post";
const reasons = [["spam", () => t("Spam hoặc quảng cáo")], ["harassment", () => t("Quấy rối hoặc bắt nạt")], ["inappropriate", () => t("Nội dung không phù hợp")], ["other", () => t("Lý do khác")]] as const;

/**
 * "Báo cáo" on something in a shared space: a message of the public channel, a wish on the Bodhi tree, a post.
 * The report goes to the admins (public.report_content); the person is told it was sent. Loaded when opened.
 */
export default function ReportDialog({ kind, id, onClose }: { kind: ReportKind; id: string; onClose(): void }) {
  const [reason, setReason] = useState<(typeof reasons)[number][0] | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState(false);

  async function send() {
    if (!reason || busy) return;
    setBusy(true); setProblem("");
    const { error } = await requireSupabase().rpc("report_content", { p_kind: kind, p_id: id, p_reason: reason, p_note: note.trim() || null });
    setBusy(false);
    if (error) setProblem(errorMessage(error, t("Chưa gửi được báo cáo. Hãy thử lại.")));
    else setSent(true);
  }

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={busy} size="sm" title={t("Báo cáo nội dung")}
    description={sent ? t("Đã gửi. Quản trị viên sẽ xem và xử lý; người kia không biết ai đã báo cáo.") : t("Điều gì không ổn? Quản trị viên sẽ xem xét, người kia không biết ai báo cáo.")}>
    {sent ? <Button className="w-full" onClick={onClose}>{t("Xong")}</Button> : <>
      <fieldset className="grid gap-2">
        <legend className="sr-only">{t("Lý do")}</legend>
        {reasons.map(([value, label]) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-3 text-sm font-semibold has-[:checked]:border-[var(--ink)]">
          <input type="radio" name="report-reason" value={value} checked={reason === value} onChange={() => setReason(value)} className="size-4" />
          {label()}
        </label>)}
      </fieldset>
      <label className="mt-3 grid gap-1 text-sm font-semibold">{t("Thêm vài chữ (không bắt buộc)")}
        <textarea className="field min-h-20" maxLength={300} value={note} onChange={event => setNote(event.target.value)} />
      </label>
      {problem && <p role="alert" className="mt-3 rounded-2xl bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{problem}</p>}
      <Button className="mt-4 w-full" disabled={!reason || busy} onClick={() => void send()}>{busy ? t("Đang gửi…") : t("Gửi báo cáo")}</Button>
    </>}
  </DialogPanel>;
}
