import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { browserPage } from "../../../kernel/page";
import { missedEventMs } from "../../../kernel/realtime";
import { useModule } from "../../../kernel/session";
import { SitController } from "../application/SitController";
import type { ChantTempo, SutraId } from "../domain/Chanting";
import { meditationKey, type BoardPeriod, type BoardScope } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { browserScreen, Sound } from "./device";

/** The sit going on and audio synth, lazily created once on first visit and shared across every screen. */
export function useSit() {
  const service = useModule(meditationModule);
  const { sit, sound } = service.attachRuntime(repository => {
    const controller = new SitController({ repository, page: browserPage(), screen: browserScreen });
    const audio = new Sound();
    return { sit: controller, sound: audio, dispose: () => { controller.dispose(); audio.quiet(); } };
  });
  return { sit, sound, view: useSyncExternalStore(sit.subscribe, sit.snapshot) };
}

// The database sends "meditation" when someone starts, pauses or ends a sit, so these reload at once;
// the timers only cover an event that was missed. Between events the screens tick on the phone.
export function useBoard(period: BoardPeriod, scope: BoardScope, groupId: string | null) {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "board", period, scope, groupId], queryFn: () => repository.board(period, scope, groupId),
    enabled: scope !== "group" || !!groupId, refetchInterval: missedEventMs, staleTime: 60_000, placeholderData: previous => previous });
}

export function useRoom(groupId: string | null) {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "room", groupId], queryFn: () => repository.room(groupId), refetchInterval: missedEventMs, staleTime: 60_000 });
}

export function useSanctuarySeats(groupId: string | null) {
  const { repository } = useModule(meditationModule);
  return useQuery({
    queryKey: [...meditationKey, "sanctuary", groupId],
    queryFn: () => repository.sanctuarySeats(groupId),
    refetchInterval: missedEventMs,
    staleTime: 60_000,
  });
}

export function useBodhiTree(limit = 60) {
  const { repository } = useModule(meditationModule);
  return useQuery({
    queryKey: [...meditationKey, "bodhi-tree", limit],
    queryFn: () => repository.bodhiTree(limit),
    refetchInterval: missedEventMs,
    staleTime: 60_000,
  });
}

/** The time now, again every second while the screen shows something that ticks. Pauses when hidden. */
export function useNow(on = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        setNow(Date.now());
        timer = window.setInterval(() => setNow(Date.now()), 1000);
      }
    };
    const stop = () => {
      if (timer !== null) { window.clearInterval(timer); timer = null; }
    };
    const onVisibility = () => { if (document.hidden) stop(); else start(); };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [on]);
  return now;
}

/** How far this phone's clock is from the server's, from the rows of a room. */
export function useSkew(rows: readonly { serverNow: string }[] | undefined) {
  return useMemo(() => rows?.[0] ? Date.now() - Date.parse(rows[0].serverNow) : 0, [rows]);
}

export function useMeditationProfile() {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "profile"], queryFn: () => repository.profile(), staleTime: 60_000 });
}

export function useHall() {
  const { repository } = useModule(meditationModule);
  return useQuery({ queryKey: [...meditationKey, "hall"], queryFn: () => repository.hall(), staleTime: 300_000 });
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

/** Preferences for Chanting Hall sessions, kept locally on this device. */
export interface ChantChoices { sutra: SutraId; minutes: number; tempo: ChantTempo; woodSound: boolean }
const chantChoicesKey = "gnouht-meditation-chant";
export function loadChantChoices(): ChantChoices {
  const fallback: ChantChoices = { sutra: "bat_nha", minutes: 10, tempo: "manual", woodSound: true };
  try { return { ...fallback, ...(JSON.parse(localStorage.getItem(chantChoicesKey) ?? "{}") as Partial<ChantChoices>) }; } catch { return fallback; }
}
export function saveChantChoices(choices: ChantChoices) {
  try { localStorage.setItem(chantChoicesKey, JSON.stringify(choices)); } catch { /* kept for this visit */ }
}
