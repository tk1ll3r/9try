import { createElement, lazy, Suspense, type ComponentType, type LazyExoticComponent } from "react";
import type { RouteContribution } from "./module";

async function withRetry<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    await new Promise(resolve => setTimeout(resolve, 150));
    return await load();
  }
}

/** A screen loaded when it is opened, plus a way to start that download at the moment of a press. */
export function lazyRoute(load: () => Promise<{ default: ComponentType }>): Pick<RouteContribution, "component" | "preload"> {
  let started = false;
  return {
    component: lazy(() => withRetry(load)),
    preload: () => {
      if (started) return;
      started = true;
      void withRetry(load).catch(() => { started = false; });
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
  return lazy(() => withRetry(load).then(component => ({ default: component })));
}

/**
 * A cross-module UI component (dialog, picker, card) loaded only when actually rendered, wrapped in its
 * own Suspense boundary so importing another module's `index.ts` does not drag heavy dialogs onto Home.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- preserves exact component props.
export function lazyWidget<P extends Record<string, any>>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const Inner = lazyPart(load);
  return function LazyWidget(props: P) {
    return createElement(Suspense, { fallback: null }, createElement(Inner, props));
  };
}
