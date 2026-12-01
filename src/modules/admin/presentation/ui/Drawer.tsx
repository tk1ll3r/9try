import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../../../kernel/i18n";

/** A panel that slides in from the right over the page (the whole screen on a phone), on Radix's focus and keyboard handling. */
export function Drawer({ open, onClose, title, description, children }: { open: boolean; onClose(): void; title: string; description: string; children: ReactNode }) {
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="admin-drawer-overlay" />
      <Dialog.Content className="admin-drawer" data-surface="admin">
        <div className="admin-drawer-head">
          <div className="min-w-0">
            <Dialog.Title className="break-words text-xl font-black tracking-tight">{title}</Dialog.Title>
            <Dialog.Description className="mt-0.5 break-words text-sm text-[var(--a-muted)]">{description}</Dialog.Description>
          </div>
          <Dialog.Close aria-label={t("Đóng")} className="admin-icon-button !size-11"><X size={18} aria-hidden="true" /></Dialog.Close>
        </div>
        <div className="admin-drawer-body">{children}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
