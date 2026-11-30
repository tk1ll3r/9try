import { useQuery } from "@tanstack/react-query";
import { Bell, Check, Settings, Smartphone } from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { isInstalled, isIos } from "../../../kernel/install";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { notificationsModule } from "../notifications.module";
import { pushKey, useEnablePush } from "./useEnablePush";

/**
 * Compact one-tap Web Push activation row for the Mode onboarding guide.
 * Calls `push.enable()` synchronously inside the tap handler so iOS Safari / PWA grants permission.
 */
export function QuickPushSetup({ onNavigate }: { onNavigate?: () => void }) {
  const { push } = useModule(notificationsModule);
  const { turnOn, busy, problem, done } = useEnablePush();

  const state = useQuery({
    queryKey: [...pushKey, "quick"],
    queryFn: async () => ({ prefs: await push.preferences(), setup: await push.setup() }),
    retry: false,
  });

  const setup = state.data?.setup;
  const prefs = state.data?.prefs;
  const active = done || (!!prefs?.pushEnabled && !!setup?.subscribed);
  const needsInstall = isIos() && !isInstalled();
  const denied = setup?.permission === "denied";
  const canEnable = !!setup && setup.supported && setup.configured && !denied && !active;

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2.5">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full ${active ? "bg-[var(--ok-bg)] text-[var(--ok)]" : "bg-[var(--surface)] text-[var(--brand-ink)]"}`}>
          {active ? <Check size={18} strokeWidth={2.8} /> : needsInstall ? <Smartphone size={18} /> : <Bell size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">{t("Thông báo đẩy")}</p>
          <p className="text-xs leading-5 text-[var(--muted)]">
            {active
              ? t("Đang bật trên thiết bị này")
              : needsInstall
                ? t("Trên iPhone/iPad: mở Safari → Chia sẻ → Thêm vào Màn hình chính để nhận thông báo.")
                : denied
                  ? t("Trình duyệt đang chặn thông báo. Bật lại ở biểu tượng ổ khóa cạnh thanh địa chỉ.")
                  : t("Nhận báo ngay khi bạn bè nhắn tin hoặc đăng khoảnh khắc.")}
          </p>
        </div>
        {!active && (
          canEnable ? (
            <Button variant="secondary" disabled={busy} onClick={turnOn} className="shrink-0 !rounded-full !px-3.5 !text-xs">
              {busy ? t("Đang bật…") : t("Bật ngay")}
            </Button>
          ) : (
            <Link to="/me/settings" onClick={onNavigate} className="pressable inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-bold text-[var(--ink)]">
              <Settings size={14} aria-hidden="true" /> {t("Cài đặt")}
            </Link>
          )
        )}
      </div>
      {problem && <p role="alert" className="mt-2 rounded-xl bg-[var(--danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--danger)]">{problem}</p>}
    </div>
  );
}
