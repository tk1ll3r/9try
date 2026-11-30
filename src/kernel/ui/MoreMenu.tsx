import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** A list of choices inside a `Popover`: each child is one row. */
export const menuRows = "grid gap-0.5 text-sm *:flex *:min-h-11 *:w-full *:items-center *:justify-start *:gap-2.5 *:rounded-xl *:px-3 *:text-left *:font-semibold *:hover:bg-[var(--soft)]";

/**
 * A button that opens a small panel under its right edge. The panel closes after a click inside it,
 * on a click elsewhere and on Escape. A part that should keep it open stops the click from reaching the panel.
 */
export function Popover({ label, trigger, triggerClassName, panelClassName = "", children }: {
  label: string; trigger: ReactNode; triggerClassName: string; panelClassName?: string; children: ReactNode;
}) {
  const box = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) {
        box.current?.removeAttribute("open");
        setOpen(false);
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <details
      ref={box}
      className="relative"
      onToggle={e => setOpen(e.currentTarget.open)}
      // Escape right after opening: the document listener above comes one "toggle" later, this one is always here.
      onKeyDown={event => {
        if (event.key !== "Escape" || !box.current?.open) return;
        box.current.removeAttribute("open");
        setOpen(false);
        box.current.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={label} className={`pressable cursor-pointer list-none [&::-webkit-details-marker]:hidden ${triggerClassName}`}>{trigger}</summary>
      <div onClick={() => { box.current?.removeAttribute("open"); setOpen(false); }} className={`glass-sheet animate-pop absolute right-0 z-50 mt-1.5 min-w-56 origin-top-right rounded-[var(--r-md)] p-1.5 ${panelClassName}`}>
        {children}
      </div>
    </details>
  );
}

/** A "…" button that opens the actions people need less often, so a row can show one main action. */
export function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  return <Popover label={label} trigger={<MoreHorizontal size={19} />} panelClassName={menuRows}
    triggerClassName="grid size-11 place-items-center rounded-2xl text-[var(--muted)] hover:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]">{children}</Popover>;
}
