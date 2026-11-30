import * as Dialog from "@radix-ui/react-dialog";
import { Bell, CalendarClock, Camera, Check, Download, Heart, MessageCircle, Share, SquarePlus, X, type LucideIcon } from "lucide-react";
import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { t } from "../../../kernel/i18n";
import { installOffer } from "../../../kernel/install";
import { useUserId } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { askLater } from "../domain/pushAsk";
import { useEnablePush } from "./useEnablePush";

const spots = [{ left: "12%", top: "22%" }, { left: "80%", top: "16%" }, { left: "76%", top: "62%" }, { left: "16%", top: "64%" }];
const orbit: LucideIcon[] = [MessageCircle, Camera, Heart, CalendarClock];

/**
 * The card that asks, once, a moment after the app opens (PushSync decides when). One tap turns push on;
 * "Để sau" puts it away for three days, twice at most. On an iPhone in Safari it shows the way to the Home
 * Screen instead, since only an installed app gets pushes there. Loaded only when it is due.
 */
export default function PushPrompt({ variant, onClose }: { variant: "enable" | "install-ios"; onClose: () => void }) {
  const userId = useUserId();
  const [open, setOpen] = useState(true);
  const { turnOn, busy, problem, done } = useEnablePush();
  const canInstall = useSyncExternalStore(installOffer.subscribe, installOffer.available);

  const close = () => {
    if (!done) askLater(userId, Date.now());
    setOpen(false);
    onClose();
  };

  const ios = variant === "install-ios";
  const title = done ? t("Đã bật thông báo") : ios ? t("Nhận thông báo trên iPhone") : t("Bật thông báo");
  const body = done ? t("Máy này sẽ nhận tin nhắn, khoảnh khắc và lời rủ của bạn bè, kể cả khi đã đóng app.")
    : ios ? t("iPhone và iPad chỉ gửi thông báo cho ứng dụng đã thêm vào Màn hình chính. Ba bước, chưa tới một phút.")
    : t("Biết ngay khi bạn bè nhắn tin, đăng khoảnh khắc hay rủ đi chơi, kể cả khi đã đóng app.");

  return <Dialog.Root open={open} onOpenChange={value => { if (!value && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay fixed inset-0 z-50 bg-[var(--overlay)]" />
      <Dialog.Content data-push-prompt={variant} style={{ "--hue": done ? "var(--ok)" : "#d62872", "--dir": 1 } as CSSProperties}
        onOpenAutoFocus={event => {
          const first = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-prompt-main]");
          if (first) { event.preventDefault(); first.focus(); }
        }}
        className="dialog-content guide-sheet fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom,0px)+.75rem)] z-50 mx-auto max-h-[calc(100svh-1.5rem)] max-w-md overflow-y-auto rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-3 text-[var(--ink)] shadow-[var(--e3)] sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2">
        <div className="flex justify-end">
          <Dialog.Close disabled={busy} aria-label={t("Đóng")} className="pressable -mr-1 grid size-11 place-items-center rounded-xl hover:bg-[var(--soft)] disabled:opacity-50"><X size={20} aria-hidden="true" /></Dialog.Close>
        </div>
        <div aria-hidden="true" className="guide-art guide-art-compact -mt-2">
          {!done && orbit.map((Icon, i) => <span key={i} className="guide-chip" style={{ ...spots[i], animationDelay: `${0.12 + i * 0.08}s, ${i * 0.7}s` }}><Icon size={16} /></span>)}
          <span className="guide-tile">{done ? <Check size={32} strokeWidth={2.4} /> : <Bell size={32} strokeWidth={1.8} />}</span>
        </div>

        <div className="px-2 pb-1 pt-4">
          <Dialog.Title className="font-display text-[1.375rem] font-extrabold leading-tight">{title}</Dialog.Title>
          <Dialog.Description className="mt-1.5 text-[.9375rem] leading-6 text-[var(--muted)]">{body}</Dialog.Description>
        </div>

        {ios && !done && <ol className="mt-3 grid gap-2 px-1">
          {[
            [Share, t("Chạm nút Chia sẻ của Safari (ô vuông có mũi tên lên).")],
            [SquarePlus, t("Chọn “Thêm vào Màn hình chính”, rồi chạm “Thêm”.")],
            [Bell, t("Mở Gnouht từ Màn hình chính và chạm “Bật thông báo”.")],
          ].map(([Icon, text], index) => {
            const StepIcon = Icon as LucideIcon;
            return <li key={index} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2.5 text-sm font-semibold leading-5">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--surface)] text-[var(--brand-ink)]"><StepIcon size={18} /></span>
              <span><span className="sr-only">{t("Bước {0}: ", index + 1)}</span>{text as string}</span>
            </li>;
          })}
        </ol>}

        {problem && <p role="alert" className="mx-1 mt-3 rounded-2xl bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger)]">{problem}</p>}

        <div className="mt-4 grid gap-2 px-1 pb-1">
          {done ? <>
            {canInstall && <Button data-prompt-main variant="secondary" className="w-full" onClick={() => void installOffer.accept().finally(close)}><Download size={17} /> {t("Cài lên màn hình chính")}</Button>}
            <Button data-prompt-main={canInstall ? undefined : true} className="w-full" onClick={close}>{t("Xong")}</Button>
          </> : ios ? <>
            <Button data-prompt-main className="w-full" onClick={close}>{t("Đã hiểu")}</Button>
          </> : <>
            <Button data-prompt-main className="w-full" disabled={busy} onClick={turnOn}><Bell size={17} /> {busy ? t("Đang bật…") : t("Bật thông báo")}</Button>
            <Button variant="ghost" className="w-full" disabled={busy} onClick={close}>{t("Để sau")}</Button>
          </>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
