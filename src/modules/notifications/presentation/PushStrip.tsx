import { useQuery } from "@tanstack/react-query";
import { Bell, Share } from "lucide-react";
import { t } from "../../../kernel/i18n";
import { isInstalled, isIos } from "../../../kernel/install";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { pushAskState } from "../domain/pushAsk";
import { notificationsModule } from "../notifications.module";
import { pushKey, useEnablePush } from "./useEnablePush";

/**
 * A thin strip above the inbox while this device gets no pushes and one tap (or, on an iPhone in Safari,
 * the Home Screen) would change that. Unlike the card that asks, it never goes away by itself.
 */
export function PushStrip() {
  const { push } = useModule(notificationsModule);
  const setup = useQuery({ queryKey: [...pushKey, "setup"], queryFn: () => push.setup(), retry: false });
  const { turnOn, busy, problem, done } = useEnablePush();
  const state = setup.data ? pushAskState(setup.data, { ios: isIos(), installed: isInstalled() }) : "hidden";
  if (state === "hidden" || done) return null;

  return <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2.5">
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--surface)] text-[var(--brand-ink)]">
        {state === "install-ios" ? <Share size={18} /> : <Bell size={18} />}
      </span>
      <p className="min-w-0 flex-1 text-sm font-semibold leading-5">
        {state === "install-ios"
          ? t("Thêm Gnouht vào Màn hình chính (Chia sẻ → Thêm vào Màn hình chính) để nhận thông báo trên iPhone.")
          : t("Thông báo đẩy đang tắt trên máy này.")}
      </p>
      {state === "enable" && <Button variant="secondary" className="shrink-0 !rounded-full !px-4" disabled={busy} onClick={turnOn}>{busy ? t("Đang bật…") : t("Bật")}</Button>}
    </div>
    {problem && <p role="alert" className="mt-2 rounded-xl bg-[var(--danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--danger)]">{problem}</p>}
  </div>;
}
