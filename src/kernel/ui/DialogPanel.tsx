import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../i18n";
import { useSurface, type ConsoleSurface } from "./SurfaceContext";

// Original styling over Radix's maintained focus/keyboard primitives. `size="sm"` is for a short form.
export function DialogPanel({ open, onOpenChange, title, description, children, busy = false, alert = false, dismissible = true, returnFocusId, size = "lg", surface }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode; busy?: boolean; alert?: boolean; dismissible?: boolean; returnFocusId?: string; size?: "sm" | "lg";
  /** "ops" | "admin": applies Quiet Signal console tokens inside the Radix portal without forcing dark theme. */
  surface?: ConsoleSurface;
}) {
  const inheritedSurface = useSurface();
  const resolvedSurface = surface ?? inheritedSurface;
  const locked = busy || !dismissible;
  return <Dialog.Root open={open} onOpenChange={value => { if (!locked) onOpenChange(value); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay fixed inset-0 z-50 bg-[var(--overlay)]" />
      <Dialog.Content role={alert ? "alertdialog" : "dialog"} aria-busy={busy} data-surface={resolvedSurface}
        onEscapeKeyDown={event => { if (locked) event.preventDefault(); }}
        onPointerDownOutside={event => { if (locked) event.preventDefault(); }}
        onInteractOutside={event => { if (locked) event.preventDefault(); }}
        onOpenAutoFocus={event => {
          const field = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-dialog-initial-focus]");
          if (field) { event.preventDefault(); field.focus(); }
        }} onCloseAutoFocus={event => {
          const trigger = returnFocusId ? document.getElementById(returnFocusId) : null;
          if (trigger) { event.preventDefault(); trigger.focus(); }
        }} className={`dialog-content fixed left-1/2 top-[calc(var(--visual-viewport-top,0px)+var(--visual-viewport-height,100svh)/2)] z-50 max-h-[calc(var(--visual-viewport-height,100svh)-2rem)] w-[calc(100%-2rem)] ${size === "sm" ? "max-w-lg" : "max-w-3xl"} -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--ink)] shadow-[var(--e3)] sm:p-6`}>
        <div className="mb-2 flex items-start justify-between gap-4"><Dialog.Title className="break-words text-2xl font-bold tracking-tight">{title}</Dialog.Title>
          {dismissible && <Dialog.Close disabled={busy} aria-label={t("Đóng hộp thoại")} className="pressable grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--soft)] disabled:opacity-50"><X size={20} aria-hidden="true" /></Dialog.Close>}
        </div>
        <Dialog.Description className="mb-5 break-words text-sm leading-6 text-[var(--muted)]">{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
