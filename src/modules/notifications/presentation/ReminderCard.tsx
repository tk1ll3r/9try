import { AlarmClock } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { useMinuteClock } from "../../../kernel/useMinuteClock";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { notificationsModule } from "../notifications.module";
import { t } from "../../../kernel/i18n";

function localDateTimeMinute(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "Remind me at…": the server sends a notification at the chosen time, which opens the screen this card is on. */
export function ReminderCard() {
  const { inbox } = useModule(notificationsModule);
  const { pathname } = useLocation();
  const { run, pending, error } = useAction(["notifications"]);
  const nowMs = useMinuteClock();
  const minAt = useMemo(() => localDateTimeMinute(nowMs + 60_000), [nowMs]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [at, setAt] = useState("");
  const [message, setMessage] = useState("");
  const [validationError, setValidationError] = useState("");

  function schedule(event: FormEvent) {
    event.preventDefault();
    const dueAt = new Date(at);
    if (!title.trim() || !Number.isFinite(dueAt.getTime())) return;
    if (dueAt <= new Date()) { setMessage(""); setValidationError(t("Thời gian nhắc phải ở tương lai.")); return; }
    setMessage("");
    setValidationError("");
    run(() => inbox.scheduleReminder({ dueAt, title, body, actionPath: pathname }), () => {
      setTitle(""); setBody(""); setAt("");
      setMessage(t("Đã lưu nhắc việc. Tới giờ, nó sẽ hiện trong Thông báo."));
    });
  }

  const alertText = validationError || error;

  return <Card title={t("Nhắc việc")}>
    <form onSubmit={schedule} className="space-y-3">
      <label className="grid gap-1 text-sm font-semibold">{t("Nội dung nhắc")}<input className="field w-full" value={title} onChange={event => setTitle(event.target.value)} placeholder={t("Nội dung nhắc")} maxLength={200} required /></label>
      <label className="grid gap-1 text-sm font-semibold">{t("Ghi chú (tùy chọn)")}<textarea className="field min-h-20 w-full" value={body} onChange={event => setBody(event.target.value)} placeholder={t("Ghi chú thêm")} /></label>
      <label className="grid gap-1 text-sm font-semibold">{t("Thời gian nhắc")}<input className="field w-full" type="datetime-local" min={minAt} value={at} onChange={event => { setAt(event.target.value); setValidationError(""); }} required /></label>
      <Button type="submit" disabled={pending}><AlarmClock size={17} /> {pending ? t("Đang lưu…") : t("Lên lịch")}</Button>
    </form>
    {message && <p role="status" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] px-3 py-2 text-sm font-semibold text-[var(--ok)]">{message}</p>}
    {alertText && <p role="alert" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger)]">{alertText}</p>}
    <p className="mt-3 text-xs leading-5 text-[var(--muted)]">{t("Máy chủ gửi lời nhắc, nên bạn không cần mở ứng dụng. Thông báo đẩy có thể tới chậm hoặc không tới, tùy thiết bị.")}</p>
  </Card>;
}
