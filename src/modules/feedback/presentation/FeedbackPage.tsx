import { Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { t } from "../../../kernel/i18n";
import { useAction } from "../../../kernel/useAction";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { feedbackModule } from "../feedback.module";
import { feedbackKey } from "./useFeedback";

/** User-facing feedback composer. Reading, marking and replying to feedback live exclusively in /admin/feedback. */
export function FeedbackPage() {
  const feedback = useModule(feedbackModule);
  const { run, pending, error } = useAction(feedbackKey);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = message.trim();
    if (!cleaned) return;
    run(() => feedback.submit(cleaned), () => {
      setMessage("");
      setNotice(t("Đã gửi góp ý đến đội ngũ Gnouht Together."));
    });
  }

  return <div className="mx-auto max-w-3xl space-y-5">
    <header className="space-y-2">
      <div className="grid size-12 place-items-center rounded-2xl border border-[var(--border)] bg-[var(--lime)] text-[#160f14]"><Send size={21} /></div>
      <p className="text-sm font-semibold text-[var(--muted)]">{t("Giúp app tốt hơn mỗi ngày")}</p>
      <h1 className="text-3xl font-black tracking-tight sm:text-4xl">{t("Góp ý với admin")}</h1>
      <p className="text-sm leading-6 text-[var(--muted)]">{t("Góp ý được gửi riêng đến đội ngũ Gnouht Together. Chỉ quản trị viên đọc được nội dung.")}</p>
    </header>

    {error && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-4 text-sm font-semibold text-[var(--danger)]">{error}</p>}
    {notice && <p role="status" className="rounded-2xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] p-4 text-sm font-semibold text-[var(--ok)]">{notice}</p>}

    <Card title={t("Gửi góp ý")}>
      <form className="space-y-3" onSubmit={submit}>
        <label htmlFor="admin-feedback-message" className="block text-sm font-semibold">{t("Nội dung góp ý")}</label>
        <textarea id="admin-feedback-message" className="field min-h-40 w-full resize-y" value={message} onChange={event => setMessage(event.target.value)} placeholder={t("Chia sẻ lỗi bạn gặp hoặc điều bạn muốn app cải thiện…")} maxLength={3000} required />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[var(--muted)]">{t("{0}/3000 ký tự", message.length)}</span>
          <Button type="submit" disabled={pending || !message.trim()}><Send size={17} /> {pending ? t("Đang gửi…") : t("Gửi góp ý")}</Button>
        </div>
      </form>
    </Card>
  </div>;
}
