import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { RouteContribution } from "./module";

/** A screen loaded when it is opened, plus a way to start that download at the moment of a press. */
export function lazyRoute(load: () => Promise<{ default: ComponentType }>): Pick<RouteContribution, "component" | "preload"> {
  let started = false;
  return {
    component: lazy(load),
    preload: () => {
      if (started) return;
      started = true;
      void load().catch(() => { started = false; });
    },
  };
}

/**
 * A part a module adds to another screen (a privacy section, a settings section, a card on Today or on the
 * statistics screen), loaded when that screen shows it rather than with the signed-in app. Render it inside
 * a `Suspense`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any component; its props are kept by `Component`.
export function lazyPart<Component extends ComponentType<any>>(load: () => Promise<Component>): LazyExoticComponent<Component> {
  return lazy(() => load().then(component => ({ default: component })));
}
