import { useEffect, type RefObject } from "react";

/**
 * An open chat on a phone holds still under the finger. With the keyboard up, Safari lets a drag move the whole
 * screen (the part above the keyboard slides over the page), so a drag that reaches the top or the end of the
 * messages, or starts on the bar at the top or the box to write, carried the chat away with it. Here a drag up or
 * down moves only something inside that can still scroll that way (the messages, the pinned list, a long message
 * being written); any other is stopped. Sideways drags (a swipe to answer), two fingers and taps are left alone.
 */
export function useNoPagePan(element: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const pane = element.current;
    if (!on || !pane || !window.matchMedia("(pointer: coarse)").matches) return;
    let lastX = 0, lastY = 0;
    let scroller: Element | null = null;
    const findScroller = (target: EventTarget | null): Element | null => {
      for (let node = target instanceof Element ? target : null; node && node !== pane; node = node.parentElement) {
        if (node.scrollHeight <= node.clientHeight + 1) continue;
        if (node.hasAttribute("data-chat-scroll") || node.tagName === "TEXTAREA" || node.classList.contains("pinned-list")) return node;
        if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
      }
      return null;
    };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      lastX = touch?.clientX ?? 0;
      lastY = touch?.clientY ?? 0;
      scroller = findScroller(event.target);
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (event.touches.length !== 1 || !touch || !event.cancelable) return;
      const dx = touch.clientX - lastX, dy = touch.clientY - lastY;
      lastX = touch.clientX; lastY = touch.clientY;
      if (Math.abs(dy) <= Math.abs(dx)) return;
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
        // A finger going down shows what is above; going up, what is below.
        if (dy > 0 ? scroller.scrollTop > 0 : scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1) return;
      }
      event.preventDefault();
    };
    const end = () => { scroller = null; };
    const clampScroll = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      if (pane.scrollTop !== 0) pane.scrollTop = 0;
    };
    let focusRaf = 0;
    const focusTimers: number[] = [];
    const clearFocusTimers = () => {
      if (focusRaf) { cancelAnimationFrame(focusRaf); focusRaf = 0; }
      while (focusTimers.length) window.clearTimeout(focusTimers.pop());
    };
    const onFocusIn = () => {
      clearFocusTimers();
      clampScroll();
      focusRaf = requestAnimationFrame(() => { focusRaf = 0; clampScroll(); });
      focusTimers.push(
        window.setTimeout(clampScroll, 50),
        window.setTimeout(clampScroll, 150),
        window.setTimeout(clampScroll, 300),
      );
    };
    const onWindowScroll = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };

    pane.addEventListener("touchstart", start, { passive: true });
    pane.addEventListener("touchmove", move, { passive: false });
    pane.addEventListener("touchend", end, { passive: true });
    pane.addEventListener("touchcancel", end, { passive: true });
    pane.addEventListener("focusin", onFocusIn, { passive: true });
    window.addEventListener("scroll", onWindowScroll, { passive: true });
    return () => {
      clearFocusTimers();
      pane.removeEventListener("touchstart", start);
      pane.removeEventListener("touchmove", move);
      pane.removeEventListener("touchend", end);
      pane.removeEventListener("touchcancel", end);
      pane.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("scroll", onWindowScroll);
    };
  }, [element, on]);
}
