import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { missedEventMs } from "../../../kernel/realtime";
import { useModule } from "../../../kernel/session";
import { meditationKey, type BoardPeriod, type BoardScope } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";

/** The sit going on, from the controller every screen shares. */
export function useSit() {
  const { sit } = useModule(meditationModule);
  return { sit, view: useSyncExternalStore(sit.subscribe, sit.snapshot) };
}

// The database sends "meditation" when someone starts, pauses or ends a sit, so these reload at once;
// the timers only cover an event that was missed. Between events the screens tick on the phone.
export function useBoard(period: BoardPeriod, scope: BoardScope, groupId: string | null) {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "board", period, scope, groupId], queryFn: () => repository.board(period, scope, groupId),
    enabled: scope !== "group" || !!groupId, refetchInterval: missedEventMs, staleTime: 20_000, placeholderData: previous => previous });
}

export function useRoom(groupId: string | null) {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "room", groupId], queryFn: () => repository.room(groupId), refetchInterval: missedEventMs, staleTime: 20_000 });
}

/** The time now, again every second while the screen shows something that ticks. */
export function useNow(on = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

/** How far this phone's clock is from the server's, from the rows of a room. */
export function useSkew(rows: readonly { serverNow: string }[] | undefined) {
  return useMemo(() => rows?.[0] ? Date.now() - Date.parse(rows[0].serverNow) : 0, [rows]);
}

export function useMeditationProfile() {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "profile"], queryFn: () => repository.profile(), staleTime: 30_000 });
}

export function useHall() {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "hall"], queryFn: () => repository.hall(), staleTime: 60_000 });
}

/** What the person chose last time, kept on this device. */
export interface SitChoices { minutes: number; breath: string; sound: "none" | "rain" | "brown"; bell: boolean }
const choicesKey = "gnouht-meditation";
export function loadChoices(): SitChoices {
  const fallback: SitChoices = { minutes: 10, breath: "calm", sound: "none", bell: true };
  try { return { ...fallback, ...(JSON.parse(localStorage.getItem(choicesKey) ?? "{}") as Partial<SitChoices>) }; } catch { return fallback; }
}
export function saveChoices(choices: SitChoices) {
  try { localStorage.setItem(choicesKey, JSON.stringify(choices)); } catch { /* kept for this visit */ }
}
