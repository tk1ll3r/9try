import { createContext, useContext, type ReactNode } from "react";

export type ConsoleSurface = "ops" | "admin";

const SurfaceContext = createContext<ConsoleSurface | undefined>(undefined);

/** Propagates the active console surface ("ops" or "admin") to portals like DialogPanel. */
export function SurfaceProvider({ value, children }: { value: ConsoleSurface; children: ReactNode }) {
  return <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>;
}

export function useSurface(): ConsoleSurface | undefined {
  return useContext(SurfaceContext);
}
