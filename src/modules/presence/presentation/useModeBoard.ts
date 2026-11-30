import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { missedEventMs } from "../../../kernel/realtime";
import { useFriendSignals, useModule, useUserId } from "../../../kernel/session";
import { setAuroraTint } from "../../../kernel/theme";
import { useAction } from "../../../kernel/useAction";
import { useMinuteClock } from "../../../kernel/useMinuteClock";
import { chatSignals, useConversations, useRooms } from "../../chat";
import { relationshipEmoji, relationshipKindColor, useAcceptedFriends, useFriendPins, useRelationshipInvites, useSharedRelationships } from "../../friends";
import { momentSignals, useMomentPeople, useMoments } from "../../moments";
import type { ActiveMode, ActivityMode, CustomActivityMode } from "../domain/ActivityMode";
import { FriendRanking } from "../domain/FriendRanking";
import { presenceModule } from "../presence.module";
import { choiceOf, choices, presenceKey, quickDefaults } from "./modes";
import { useCustomModes } from "./useCustomModes";
import { useFriendPresence } from "./useOnline";

const ranking = new FriendRanking();
const minutesKey = "gnouht-mode-minutes";
const recentKey = "gnouht-mode-recent";
/** How many activities the one-tap row offers. */
const quickCount = 5;

function rememberedMinutes(): number {
  try { return Number(localStorage.getItem(minutesKey)) || 120; } catch { return 120; }
}
/** The activities this person turned on last, on this device. */
function rememberedRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(recentKey) ?? "[]") as string[]; } catch { return []; }
}

/**
 * What the home screen's Mode part and the board of all friends are both drawn from: the person's own
 * mode and how to change it, and the friends in the order they matter right now (a meetup soon, unread
 * messages, a photo, a pin), each with the reason.
 */
export function useModeBoard() {
  const presence = useModule(presenceModule).modes;
  const online = useFriendPresence();
  const userId = useUserId();
  const friends = useAcceptedFriends();
  const pins = useFriendPins();
  const shared = useSharedRelationships();
  const relationshipInvites = useRelationshipInvites();
  const waitingInvites = (relationshipInvites.data ?? []).filter(invite => invite.direction === "incoming").length;
  const relationshipOf = useMemo(() => new Map((shared.data ?? []).map(item => [item.friendId, { label: item.relationship, emoji: relationshipEmoji(item.kind), color: relationshipKindColor(item.kind) }])), [shared.data]);
  // Who has a photo of the day: their face gets a camera, and a tap on it opens the photos.
  const photos = useMomentPeople();
  const momentList = useMoments();
  const conversations = useConversations();
  const rooms = useRooms();
  const customModes = useCustomModes();
  const loadSignals = useFriendSignals();
  // Realtime reloads these when they change. The timers only cover an event that was missed.
  const list = useQuery({ queryKey: presenceKey, queryFn: () => presence.list(), refetchInterval: missedEventMs, staleTime: missedEventMs });
  const signals = useQuery({ queryKey: [...presenceKey, "signals"], queryFn: loadSignals, refetchInterval: missedEventMs, staleTime: missedEventMs });
  // The mode changes on screen at once; the server's answer and the reload follow.
  const { run, pending, error } = useAction(presenceKey, { settle: "mutation" });
  const queryClient = useQueryClient();
  const [minutes, setMinutes] = useState(rememberedMinutes);
  const [recent, setRecent] = useState(rememberedRecent);
  const [picking, setPicking] = useState(false);
  const now = useMinuteClock();

  const mine = useMemo(() => (list.data ?? []).find(item => item.userId === userId && Date.parse(item.expiresAt) > now), [list.data, userId, now]);
  // The lights behind every screen take the color of what the person is doing.
  const mineColor = mine ? choiceOf(mine.mode, mine)?.color ?? null : null;
  useEffect(() => { if (list.isSuccess) setAuroraTint(mineColor); }, [mineColor, list.isSuccess]);
  const reasons = useMemo(() => [
    ...chatSignals(conversations.data ?? [], new Date(now), rooms.data ?? []),
    ...momentSignals(momentList.data ?? [], new Date(now)),
    ...(signals.data ?? []),
  ], [conversations.data, rooms.data, momentList.data, signals.data, now]);
  const ranked = useMemo(() => ranking.rank(friends, list.data ?? [], reasons, pins.pinned, new Date(now)),
    [friends, list.data, reasons, pins.pinned, now]);
  const active = useMemo(() => ranked.filter(item => item.mode), [ranked]);
  // The activities offered for one tap: the ones used last on this device, then the usual ones.
  const quick = useMemo(() => [...new Set([...recent, ...quickDefaults])].flatMap(id => {
    const builtin = choices.find(choice => choice.id === id);
    if (builtin) return [builtin];
    const custom = customModes.data?.find(mode => mode.mode === id);
    return custom ? [choiceOf(custom.mode, custom)!] : [];
  }).slice(0, quickCount), [recent, customModes.data]);
  const problem = error || pins.error || (list.isError ? errorMessage(list.error, t("Không tải được mode.")) : customModes.isError ? errorMessage(customModes.error, t("Không tải được mode.")) : "");

  const remember = useCallback((mode: string) => {
    setRecent(current => {
      const next = [mode, ...current.filter(id => id !== mode)].slice(0, quickCount);
      try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch { /* The row then keeps the usual activities. */ }
      return next;
    });
  }, []);
  const latestRef = useRef({ customModes: customModes.data, minutes, presence, run, userId, queryClient, remember });
  latestRef.current = { customModes: customModes.data, minutes, presence, run, userId, queryClient, remember };
  const setMode = useCallback((mode: ActivityMode | null) => {
    const { customModes: modes, minutes: mins, presence: api, run: runAct, userId: uid, queryClient: qc, remember: keep } = latestRef.current;
    const custom = mode ? modes?.find(item => item.mode === mode) : undefined;
    const previous = qc.getQueryData<ActiveMode[]>(presenceKey);
    qc.setQueryData<ActiveMode[]>(presenceKey, items => {
      const others = (items ?? []).filter(item => item.userId !== uid);
      if (!mode) return others;
      const at = Date.now();
      return [...others, { userId: uid, mode, startedAt: new Date(at).toISOString(), expiresAt: new Date(at + mins * 60_000).toISOString(),
        ...(custom ? { modeLabel: custom.label, modeIcon: custom.icon, modeColor: custom.color } : {}) }];
    });
    runAct(async () => {
      try { await api.set(mode, mins); }
      catch (err) { qc.setQueryData(presenceKey, previous); throw err; }
    }, () => {
      setPicking(false);
      if (mode) keep(mode);
    });
  }, []);
  const chooseMinutes = useCallback((value: number) => {
    setMinutes(value);
    try { localStorage.setItem(minutesKey, String(value)); } catch { /* The choice then lasts for this visit only. */ }
  }, []);

  return {
    friends, pins, online, photos, relationshipOf, waitingInvites, customModes: customModes.data ?? [],
    /** The person's own mode, when one is on. */
    mine, now, minutes, quick, pending, picking, setPicking, setMode, chooseMinutes,
    /** A mode the person just made joins the ones offered for one tap. */
    rememberCreated: (mode: CustomActivityMode) => remember(mode.mode),
    /** Every friend, the ones who matter most right now first; `active` are those with a mode on. */
    ranked, active,
    loading: list.isPending, problem,
    retrying: list.isFetching || customModes.isFetching,
    retry: () => { void list.refetch(); void customModes.refetch(); },
  };
}
