import { useLayoutEffect, useRef, type RefObject } from "react";

const supportsFieldSizing = () => typeof CSS !== "undefined" && !!CSS.supports?.("field-sizing", "content");

/**
 * Auto-grows a `<textarea>` up to `maxPx` in browsers without CSS `field-sizing: content` (Safari, Firefox).
 * Avoids forcing a full layout reset on single-line backspaces when the field is already at minimum height.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxPx = 128) {
  const previousLength = useRef(value.length);
  useLayoutEffect(() => {
    if (supportsFieldSizing()) return;
    const el = ref.current;
    if (!el) return;
    const shorter = value.length < previousLength.current;
    previousLength.current = value.length;
    if (!shorter && el.scrollHeight <= el.clientHeight + 1) return;
    if (shorter && el.clientHeight <= 48 && !value.includes("\n")) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxPx)}px`;
  }, [ref, value, maxPx]);
}
