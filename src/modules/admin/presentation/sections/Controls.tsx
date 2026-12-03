import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Info, Megaphone, Save, ShieldAlert, Sparkles } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import type { BannerTone, PublicChatMode, RuntimeConfig, SlowSeconds } from "../../domain/Admin";
import { adminKey, Failed, Loading, useAct, useAdmin, when } from "../parts";
import { Badge, Panel } from "../ui/kit";

const tones: { value: BannerTone; label: string; desc: string }[] = [
  { value: "info", label: t("Thông tin"), desc: t("Nền xanh dương dịu cho thông báo hệ thống.") },
  { value: "warn", label: t("Cảnh báo"), desc: t("Nền vàng cam nổi bật cho bảo trì hoặc lưu ý.") },
  { value: "promo", label: t("Sự kiện / Mới"), desc: t("Nền hồng thương hiệu cho tính năng mới hoặc mùa thử thách.") },
];

const chatModes: { value: PublicChatMode; label: string; desc: string }[] = [
  { value: "open", label: t("Mở tự do"), desc: t("Mọi thành viên (không bị tắt tiếng) đều có thể gửi tin.") },
  { value: "username_only", label: t("Chỉ người có @username"), desc: t("Chặn tài khoản mới chưa đặt @username gửi tin vào Kênh chung.") },
  { value: "locked", label: t("Khóa tạm thời"), desc: t("Chỉ quản trị viên mới gửi được tin vào Kênh chung (chống spam khẩn cấp).") },
];

const slowOptions: { value: SlowSeconds; label: string }[] = [
  { value: 0, label: t("Tắt (0s)") },
  { value: 10, label: t("10 giây") },
  { value: 30, label: t("30 giây") },
  { value: 60, label: t("60 giây") },
];

type Draft = Omit<RuntimeConfig, "updatedAt" | "updatedByName">;

const emptyDraft: Draft = {
  bannerEnabled: false,
  bannerTone: "info",
  bannerTitle: "",
  bannerBody: "",
  bannerPath: "",
  publicChatMode: "open",
  publicChatSlowSeconds: 0,
  publicWelcomeEnabled: true,
};

/** Live Runtime Controls: Global Announcement Banner + Public Channel Guardrails (Mode, Slow Mode, Welcome Toggle). */
export default function Controls() {
  const admin = useAdmin();
  const config = useQuery({ queryKey: [...adminKey, "runtime-config"], queryFn: () => admin.runtimeConfig() });
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { run, busy } = useAct();

  const titleId = useId();
  const bodyId = useId();
  const pathId = useId();
  const reasonId = useId();

  useEffect(() => {
    if (!config.data) return;
    setDraft({
      bannerEnabled: config.data.bannerEnabled,
      bannerTone: config.data.bannerTone,
      bannerTitle: config.data.bannerTitle,
      bannerBody: config.data.bannerBody,
      bannerPath: config.data.bannerPath,
      publicChatMode: config.data.publicChatMode,
      publicChatSlowSeconds: config.data.publicChatSlowSeconds,
      publicWelcomeEnabled: config.data.publicWelcomeEnabled,
    });
  }, [config.data]);

  const validPath = !draft.bannerPath.trim() || (/^\/[A-Za-z0-9_\-/]*$/.test(draft.bannerPath.trim()) && !draft.bannerPath.includes("//"));
  const bannerReady = !draft.bannerEnabled || draft.bannerTitle.trim().length >= 2;
  const dirty = Boolean(config.data) && (
    draft.bannerEnabled !== config.data!.bannerEnabled
    || draft.bannerTone !== config.data!.bannerTone
    || draft.bannerTitle !== config.data!.bannerTitle
    || draft.bannerBody !== config.data!.bannerBody
    || draft.bannerPath !== config.data!.bannerPath
    || draft.publicChatMode !== config.data!.publicChatMode
    || draft.publicChatSlowSeconds !== config.data!.publicChatSlowSeconds
    || draft.publicWelcomeEnabled !== config.data!.publicWelcomeEnabled
  );
  const canSave = dirty && validPath && bannerReady && !busy;

  const submitSave = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setConfirmOpen(true);
  };

  const applySave = (event: FormEvent) => {
    event.preventDefault();
    run(async () => {
      await admin.updateRuntimeConfig({
        ...draft,
        bannerTitle: draft.bannerTitle.trim(),
        bannerBody: draft.bannerBody.trim(),
        bannerPath: draft.bannerPath.trim(),
      }, reason.trim());
      return t("Đã cập nhật cấu hình vận hành.");
    }, () => { setConfirmOpen(false); setReason(""); });
  };

  const ToneIcon = draft.bannerTone === "warn" ? AlertTriangle : draft.bannerTone === "promo" ? Sparkles : Info;
  const previewToneClass = draft.bannerTone === "warn"
    ? "border-[var(--a-warn)]/40 bg-[var(--a-warn-bg)] text-[var(--a-ink)]"
    : draft.bannerTone === "promo"
      ? "border-[var(--chart-1)]/40 bg-[var(--a-brand-soft)] text-[var(--a-ink)]"
      : "border-[var(--chart-2)]/40 bg-[var(--a-info-bg)] text-[var(--a-ink)]";

  if (config.isError) return <Failed error={config.error} />;
  if (config.isPending) return <Loading className="h-64" />;

  return <form onSubmit={submitSave} className="admin-grid">
    {/* Status Bar */}
    <div className="span-12 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--a-line)] bg-[var(--a-panel)] px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--a-muted)]">
        <Badge tone={draft.publicChatMode === "locked" ? "danger" : draft.publicChatMode === "username_only" ? "warn" : "ok"}>
          {draft.publicChatMode === "locked" ? t("Kênh chung đang khóa") : draft.publicChatMode === "username_only" ? t("Kênh chung: cần @username") : t("Kênh chung: mở")}
        </Badge>
        {draft.publicChatSlowSeconds > 0 && <Badge tone="info">{t("Chế độ chậm {0}s", draft.publicChatSlowSeconds)}</Badge>}
        {draft.bannerEnabled && <Badge tone="info">{t("Banner đang bật")}</Badge>}
        {config.data?.updatedAt && (
          <span>{t("Sửa lần cuối {0}{1}", when(config.data.updatedAt), config.data.updatedByName ? ` · ${config.data.updatedByName}` : "")}</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {dirty && <Button type="button" variant="ghost" onClick={() => config.data && setDraft({
          bannerEnabled: config.data.bannerEnabled,
          bannerTone: config.data.bannerTone,
          bannerTitle: config.data.bannerTitle,
          bannerBody: config.data.bannerBody,
          bannerPath: config.data.bannerPath,
          publicChatMode: config.data.publicChatMode,
          publicChatSlowSeconds: config.data.publicChatSlowSeconds,
          publicWelcomeEnabled: config.data.publicWelcomeEnabled,
        })}>{t("Hoàn tác")}</Button>}
        <Button type="submit" disabled={!canSave}>
          <Save size={16} aria-hidden="true" />{t("Lưu cấu hình")}
        </Button>
      </div>
    </div>

    {/* Global Announcement Banner */}
    <Panel
      className="span-7"
      title={t("Banner thông báo toàn ứng dụng")}
      hint={t("Hiển thị ngay phía trên màn hình của mọi thành viên đang mở app (có nút ẩn tạm trên thiết bị).")}
    >
      <div className="grid gap-4">
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] px-3.5 py-2">
          <span className="flex items-center gap-2 text-sm font-bold">
            <Megaphone size={16} aria-hidden="true" className="text-[var(--chart-1)]" />
            {t("Bật banner thông báo toàn app")}
          </span>
          <input type="checkbox" className="size-5 accent-[var(--chart-1)]" checked={draft.bannerEnabled}
            onChange={event => setDraft(d => ({ ...d, bannerEnabled: event.target.checked }))} />
        </label>

        <fieldset className="grid gap-2 sm:grid-cols-3">
          <legend className="mb-1 text-sm font-semibold">{t("Mức độ hiển thị")}</legend>
          {tones.map(option => (
            <label key={option.value} className={`flex min-h-11 cursor-pointer flex-col gap-1 rounded-xl border p-3 text-xs transition ${draft.bannerTone === option.value ? "border-[var(--chart-1)] bg-[var(--a-brand-soft)]" : "border-[var(--a-line)] bg-[var(--a-soft)]"}`}>
              <span className="flex items-center gap-2 font-bold text-[var(--a-ink)]">
                <input type="radio" name="banner-tone" className="size-4" checked={draft.bannerTone === option.value}
                  onChange={() => setDraft(d => ({ ...d, bannerTone: option.value }))} />
                {option.label}
              </span>
              <span className="text-[var(--a-muted)]">{option.desc}</span>
            </label>
          ))}
        </fieldset>

        <label htmlFor={titleId} className="grid gap-1 text-sm font-semibold">
          {t("Tiêu đề banner")}
          <input id={titleId} className="field" maxLength={100} placeholder={t("Ví dụ: Bảo trì nhanh lúc 23:00 hôm nay")}
            value={draft.bannerTitle} onChange={event => setDraft(d => ({ ...d, bannerTitle: event.target.value }))} />
          {draft.bannerEnabled && draft.bannerTitle.trim().length < 2 && (
            <span className="text-xs font-semibold text-[var(--danger)]">{t("Cần tiêu đề ít nhất 2 ký tự khi bật banner.")}</span>
          )}
        </label>

        <label htmlFor={bodyId} className="grid gap-1 text-sm font-semibold">
          {t("Nội dung ngắn (tùy chọn)")}
          <textarea id={bodyId} className="field min-h-20" maxLength={240} placeholder={t("Mô tả ngắn gọn điều thành viên cần biết…")}
            value={draft.bannerBody} onChange={event => setDraft(d => ({ ...d, bannerBody: event.target.value }))} />
          <span className="text-xs font-normal text-[var(--a-muted)]">{t("{0}/240 ký tự", draft.bannerBody.length)}</span>
        </label>

        <label htmlFor={pathId} className="grid gap-1 text-sm font-semibold">
          {t("Đường dẫn mở khi bấm (tùy chọn)")}
          <input id={pathId} className="field font-mono text-sm" placeholder="/meditate"
            value={draft.bannerPath} onChange={event => setDraft(d => ({ ...d, bannerPath: event.target.value }))} aria-invalid={!validPath} />
          {!validPath && <span className="text-xs font-semibold text-[var(--danger)]">{t("Một trang trong app, bắt đầu bằng /, ví dụ /meditate.")}</span>}
        </label>

        {/* Real-time Banner Preview */}
        <div className="space-y-1.5">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--a-muted)]">{t("Xem trước trực tiếp")}</p>
          <div className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 text-sm ${previewToneClass} ${draft.bannerEnabled ? "" : "opacity-55"}`}>
            <ToneIcon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">{draft.bannerTitle.trim() || t("Tiêu đề banner sẽ hiện ở đây")}</p>
              {draft.bannerBody.trim() && <p className="mt-0.5 text-xs text-[var(--a-muted)]">{draft.bannerBody.trim()}</p>}
              {draft.bannerPath.trim() && validPath && <p className="mt-1 font-mono text-xs font-semibold text-[var(--chart-1)]">{draft.bannerPath.trim()} →</p>}
            </div>
            {!draft.bannerEnabled && <Badge>{t("Đang tắt")}</Badge>}
          </div>
        </div>
      </div>
    </Panel>

    {/* Public Channel Guardrails */}
    <Panel
      className="span-5"
      title={t("Điều phối Kênh chung")}
      hint={t("Hiệu lực tức thì ở máy chủ PostgreSQL đối với mọi tin nhắn mới (quản trị viên không bị giới hạn).")}
    >
      <div className="grid gap-4">
        <fieldset className="grid gap-2">
          <legend className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
            <ShieldAlert size={15} aria-hidden="true" className="text-[var(--chart-1)]" />
            {t("Chế độ gửi tin Kênh chung")}
          </legend>
          {chatModes.map(mode => (
            <label key={mode.value} className={`flex min-h-11 cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-xs transition ${draft.publicChatMode === mode.value ? "border-[var(--chart-1)] bg-[var(--a-brand-soft)]" : "border-[var(--a-line)] bg-[var(--a-soft)]"}`}>
              <span className="flex items-center gap-2 text-sm font-bold text-[var(--a-ink)]">
                <input type="radio" name="public-chat-mode" className="size-4" checked={draft.publicChatMode === mode.value}
                  onChange={() => setDraft(d => ({ ...d, publicChatMode: mode.value }))} />
                {mode.label}
              </span>
              <span className="pl-6 text-[var(--a-muted)]">{mode.desc}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold">{t("Chế độ chậm (Slow Mode)")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {slowOptions.map(opt => (
              <label key={opt.value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm font-semibold transition ${draft.publicChatSlowSeconds === opt.value ? "border-[var(--chart-1)] bg-[var(--a-brand-soft)] text-[var(--a-ink)]" : "border-[var(--a-line)] bg-[var(--a-soft)] text-[var(--a-muted)]"}`}>
                <input type="radio" name="slow-mode" className="size-4" checked={draft.publicChatSlowSeconds === opt.value}
                  onChange={() => setDraft(d => ({ ...d, publicChatSlowSeconds: opt.value }))} />
                {opt.label}
              </label>
            ))}
          </div>
          <p className="text-xs text-[var(--a-muted)]">{t("Giới hạn khoảng cách tối thiểu giữa 2 tin nhắn liên tiếp của cùng một người trong Kênh chung.")}</p>
        </fieldset>

        <label className="flex min-h-11 cursor-pointer items-start justify-between gap-3 rounded-xl border border-[var(--a-line)] bg-[var(--a-soft)] px-3.5 py-2.5">
          <span className="grid gap-0.5">
            <span className="text-sm font-bold text-[var(--a-ink)]">{t("Tự động chào thành viên mới")}</span>
            <span className="text-xs text-[var(--a-muted)]">{t("Gửi tin chào mừng vào Kênh chung khi có tài khoản mới tạo hồ sơ.")}</span>
          </span>
          <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[var(--chart-1)]" checked={draft.publicWelcomeEnabled}
            onChange={event => setDraft(d => ({ ...d, publicWelcomeEnabled: event.target.checked }))} />
        </label>
      </div>
    </Panel>

    <DialogPanel
      open={confirmOpen}
      onOpenChange={setConfirmOpen}
      size="sm"
      busy={busy}
      title={t("Áp dụng cấu hình vận hành?")}
      description={t("Thay đổi sẽ có hiệu lực ngay lập tức với toàn bộ người dùng và được ghi vào Nhật ký quản trị.")}
    >
      <form className="grid gap-3" onSubmit={applySave}>
        <label htmlFor={reasonId} className="grid gap-1 text-sm font-semibold">
          {t("Lý do (ghi vào nhật ký)")}
          <input id={reasonId} data-dialog-initial-focus className="field" maxLength={200}
            placeholder={t("Ví dụ: Bật banner thông báo sự kiện cuối tuần")}
            value={reason} onChange={event => setReason(event.target.value)} />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setConfirmOpen(false)}>{t("Thôi")}</Button>
          <Button type="submit" disabled={busy}><Save size={15} aria-hidden="true" />{t("Áp dụng ngay")}</Button>
        </div>
      </form>
    </DialogPanel>
  </form>;
}
