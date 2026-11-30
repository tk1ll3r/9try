import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dayTitle, localDateKey } from "../../../kernel/dates";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useUserId } from "../../../kernel/session";
import { missedEventMs, onRealtimeEvent } from "../../../kernel/realtime";
import { warmImages } from "../../../kernel/warmImages";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { chatModule } from "../chat.module";
import { withReaction } from "../../../kernel/reactions";
import { canEdit, canUnsend, layoutThread, readBy, withNewest, type ChatMessage, type Conversation, type MessageReaction, type TypingLine } from "../domain/Chat";
import { Composer, type Outgoing } from "./Composer";
import type { Nameable } from "../domain/mentions";
import { shareById } from "../../../kernel/shareById";
import { MessageBubble } from "./MessageBubble";
import type { MessageActions } from "./MessageMenu";
import { PinnedBar } from "./PinnedBar";
import { chatKey, threadKey, threadQuery, useNicknames, usePins, type ThreadPages } from "./useChat";
import { t } from "../../../kernel/i18n";

const ReportDialog = lazy(() => import("../../../kernel/ui/ReportDialog"));
const MuteWriterDialog = lazy(() => import("./MuteWriterDialog"));

type Pages = ThreadPages;
const noPhotos = new Map<string, string>();
/** Tracks offline outbox messages already dispatched in this session so StrictMode double-mounts never send twice. */
const inflightOutboxIds = new Set<string>();
/** The people of a group while they load: the same empty list each time, so the box to write is not drawn again for it. */
const nobody: Nameable[] = [];
const dayOf = (instant: string) => localDateKey(new Date(instant));
/**
 * Messages of words on their way, kept on the device for each conversation: one written while offline is not lost
 * when the app is closed before the network comes back, and goes when the conversation is opened again (with its
 * own id, so the server keeps it once). Photos are not kept: their pictures live only while the app is open.
 */
const outboxKey = (conversationId: string) => `gnouht-chat-outbox:${conversationId}`;
function storedOutbox(conversationId: string): ChatMessage[] {
  try {
    const items = JSON.parse(localStorage.getItem(outboxKey(conversationId)) ?? "[]");
    return Array.isArray(items) ? items.filter((item: ChatMessage) => typeof item?.id === "string" && typeof item.body === "string").map((item: ChatMessage) => ({ ...item, pending: true })) : [];
  } catch { return []; }
}
function storeOutbox(conversationId: string, items: ChatMessage[]) {
  const words = items.filter(item => !item.photos.length);
  try { if (words.length) localStorage.setItem(outboxKey(conversationId), JSON.stringify(words)); else localStorage.removeItem(outboxKey(conversationId)); } catch { /* Kept for this visit only. */ }
}
/** "Hôm nay", "Hôm qua", or the day by its name. */
function dayLabel(day: string): string {
  const now = new Date();
  if (day === localDateKey(now)) return t("Hôm nay");
  return day === localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)) ? t("Hôm qua") : dayTitle(day);
}

/**
 * The messages of one conversation, oldest at the top, with the box to write a new one.
 * - `closed` is what to say in place of the box when the conversation takes nothing new, as a closed room.
 * - `unread` is how many messages were unread when the conversation was opened: a line stands before them.
 * - `moderator`: the reader may take back anyone's message (a group's owner or admin, a room's owner).
 * - `jump` asks the thread to go to a message, as a search result does. A new `token` asks again.
 * - `publicChannel`: the channel everyone is in. Someone else's message can be reported there; a moderator
 *   (an app admin) can also keep its writer from writing for a while.
 */
export function Thread({ conversationId, showNames, closed = "", unread, moderator = false, canPin = false, jump, mentionable = false, publicChannel = false }: {
  conversationId: string; showNames: boolean; closed?: string; unread?: number; moderator?: boolean; publicChannel?: boolean;
  /** A group or a room: people can be named with "@" (0107). */
  mentionable?: boolean;
  /** The reader may pin messages here (see private.can_pin). */
  canPin?: boolean;
  jump?: { id: string; token: number } | null;
}) {
  const chat = useModule(chatModule);
  const me = useUserId();
  const queries = useQueryClient();
  const confirm = useConfirm();
  const key = useMemo(() => threadKey(conversationId), [conversationId]);
  const pinsKey = useMemo(() => [...chatKey, "pins", conversationId] as const, [conversationId]);
  const [pinError, setPinError] = useState("");
  const pinMutation = useMutation({
    mutationFn: ({ messageId, pinned }: { messageId: string; pinned: boolean }) => chat.pin(messageId, pinned),
    onSuccess: () => {
      setPinError("");
      void queries.invalidateQueries({ queryKey: pinsKey });
    },
    onError: cause => {
      setPinError(errorMessage(cause, t("Thao tác chưa thành công. Hãy thử lại.")));
      void queries.invalidateQueries({ queryKey: pinsKey });
    },
  });
  const pinMutate = pinMutation.mutate;
  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [away, setAway] = useState(0);
  const [far, setFar] = useState(false);
  const [replying, setReplying] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [muting, setMuting] = useState<{ id: string; name: string } | null>(null);
  const [lit, setLit] = useState("");
  const [restore, setRestore] = useState<(Outgoing & { token: number }) | null>(null);
  const [typers, setTypers] = useState<Record<string, number>>({});
  const line = useRef<TypingLine | null>(null);
  // The count is taken once, the first time it is known: reading the thread then brings it to zero.
  const unreadAtOpen = useRef<number | null>(null);
  if (unreadAtOpen.current === null && unread !== undefined) unreadAtOpen.current = unread;

  // A conversation opened again starts from its newest page: it draws its last 50 messages at once, not every page read
  // the time before. Done as the thread is made, before its first drawing, and not as it goes: the chat screen is kept
  // alive under another tab (Activity), and a reader who was further up must find their place when they come back.
  // Marked old again if it was, so that it is read again.
  useState(() => {
    const query = queries.getQueryCache().find({ queryKey: threadKey(conversationId), exact: true });
    const data = query?.state.data as Pages | undefined;
    if (!query || !data || data.pages.length <= 1 || query.state.fetchStatus === "fetching") return;
    const old = query.state.isInvalidated;
    queries.setQueryData<Pages>(threadKey(conversationId), { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) }, { updatedAt: query.state.dataUpdatedAt });
    if (old) void queries.invalidateQueries({ queryKey: threadKey(conversationId), exact: true, refetchType: "none" });
  });
  const pages = useInfiniteQuery(threadQuery(chat, conversationId));
  // Messages on their way: drawn at the end of the thread at once, apart from what the server said, so that no
  // reading of the thread (a page further back, every page again, the newest page) can take one away before the
  // server has it. One leaves this box when the server's copy is in the thread.
  const [outbox, setOutbox] = useState<ChatMessage[]>(() => storedOutbox(conversationId));
  useEffect(() => { storeOutbox(conversationId, outbox); }, [outbox]);
  // A nickname given in this conversation stands for the person's own name, as on Messenger.
  const nicknames = useNicknames().get(conversationId);
  const renamed = useRef({ nicknames: undefined as unknown, copies: new WeakMap<ChatMessage, { name?: string; quoted?: string | false | null; message: ChatMessage }>() });
  const messages = useMemo(() => {
    const sent = (pages.data?.pages.flat() ?? []).slice().reverse();
    const known = outbox.length ? new Set(sent.map(message => message.id)) : null;
    const all = known ? [...sent, ...outbox.filter(message => !known.has(message.id))] : sent;
    if (!nicknames) return all;
    // A quoted message names its sender only, so its sender is found among the messages on screen.
    const senderOf = new Map(all.map(message => [message.id, message.senderId] as const));
    const named = (id: string | undefined) => (id && nicknames.get(id)) || undefined;
    // A message renamed once stays the same object until it or the names change, so its bubble (memo) is not drawn
    // again each time another message arrives: before, every message of someone with a nickname was copied anew.
    if (renamed.current.nicknames !== nicknames) renamed.current = { nicknames, copies: new WeakMap() };
    return all.map(message => {
      const name = named(message.senderId);
      const quoted = message.replyTo && named(senderOf.get(message.replyTo.id));
      if (!name && !quoted) return message;
      const kept = renamed.current.copies.get(message);
      if (kept && kept.name === name && kept.quoted === quoted) return kept.message;
      const copy = { ...message, senderName: name ?? message.senderName, replyTo: quoted ? { ...message.replyTo!, senderName: quoted } : message.replyTo };
      renamed.current.copies.set(message, { name, quoted, message: copy });
      return copy;
    });
  }, [pages.data, nicknames, outbox]);
  useEffect(() => {
    if (!outbox.length || !pages.data) return;
    const arrived = new Set(pages.data.pages.flatMap(page => page.map(message => message.id)));
    if (outbox.some(message => arrived.has(message.id))) setOutbox(current => current.filter(message => !arrived.has(message.id)));
  }, [pages.data]);
  const newest = messages[messages.length - 1];
  // A server that does not know who read what simply shows no "Đã xem".
  const pins = usePins(conversationId);
  const pinnedIds = useMemo(() => new Set((pins.data ?? []).map(pin => pin.id)), [pins.data]);
  // The pins' senders by their nickname here too, when their message is on screen.
  const pinsNamed = useMemo(() => (pins.data ?? []).map(pin => {
    const sender = messages.find(message => message.id === pin.id);
    return sender && sender.senderName !== pin.senderName && nicknames?.has(sender.senderId) ? { ...pin, senderName: sender.senderName } : pin;
  }), [pins.data, messages, nicknames]);
  const readsAsSent = useQuery({ queryKey: [...chatKey, "reads", conversationId], queryFn: () => chat.reads(conversationId).catch(() => []), refetchInterval: missedEventMs, staleTime: missedEventMs });
  const reads = useMemo(() => ({ data: readsAsSent.data?.map(mark => nicknames?.has(mark.userId) ? { ...mark, name: nicknames.get(mark.userId)! } : mark) }), [readsAsSent.data, nicknames]);
  // One's own photos sent from here are drawn from the device, at once and under the names the server keeps them by,
  // until the thread closes: no grey box while they upload, and no second download (and flash) once they are there.
  const [ownPhotos, setOwnPhotos] = useState<Map<string, string>>(noPhotos);
  const ownPhotosNow = useRef(ownPhotos);
  ownPhotosNow.current = ownPhotos;
  useEffect(() => () => { for (const preview of ownPhotosNow.current.values()) URL.revokeObjectURL(preview); }, []);
  // Only what the server has and the device does not: the photos of a message on its way are not there yet, and one's
  // own sent from here are drawn from the device.
  const paths = useMemo(() => messages.flatMap(message => message.pending ? [] : message.photos.flatMap(photo => ownPhotos.has(photo.path) ? [] : [photo.path])), [messages, ownPhotos]);
  const pathsKey = useMemo(() => paths.join(), [paths]);
  const addresses = useQuery({
    queryKey: [...chatKey, "photos", conversationId, pathsKey], queryFn: () => chat.photoAddresses(paths), enabled: paths.length > 0,
    staleTime: 6 * 60 * 60_000, placeholderData: keepPreviousData,
  }).data ?? noPhotos;
  const shownPhotos = useMemo(() => ownPhotos.size ? new Map([...addresses, ...ownPhotos]) : addresses, [addresses, ownPhotos]);
  // The newest photos are the ones on screen when a chat opens. Start those files before the scroll settles.
  const recentPhotos = useMemo(() => paths.slice(-6).map(path => addresses.get(path) ?? "").join("\n"), [paths, addresses]);
  useEffect(() => { warmImages(recentPhotos.split("\n")); }, [recentPhotos]);

  // The line the people of the conversation tell each other on that they are writing. A name stays for five seconds.
  useEffect(() => {
    let opened: TypingLine | null = null, gone = false;
    void chat.typing(conversationId, userId => setTypers(current => ({ ...current, [userId]: Date.now() + 5_000 })))
      .then(joined => { if (gone) joined.close(); else { opened = joined; line.current = joined; } }).catch(() => undefined);
    return () => {
      gone = true;
      opened?.close();
      line.current = null;
    };
  }, [conversationId]);

  const hasTypers = Object.keys(typers).length > 0;
  useEffect(() => {
    if (!hasTypers) return;
    let timer: number | null = null;
    const tick = () => {
      setTypers(current => {
        if (Object.keys(current).length === 0) return current;
        const now = Date.now();
        const kept = Object.fromEntries(Object.entries(current).filter(([, until]) => until > now));
        return Object.keys(kept).length === Object.keys(current).length ? current : kept;
      });
    };
    const start = () => {
      if (timer === null && !document.hidden) {
        tick();
        timer = window.setInterval(tick, 1_000);
      }
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasTypers]);
  const personNameMap = useMemo(() => new Map((reads.data ?? []).map(mark => [mark.userId, mark.name] as const)), [reads.data]);
  const writing = useMemo(() => Object.keys(typers).flatMap(id => {
    const name = personNameMap.get(id);
    return name ? [name] : [];
  }), [typers, personNameMap]);

  // The people who can be named with "@": asked for the first time someone types an "@" here, then kept.
  const [naming, setNaming] = useState(false);
  const peopleHere = useQuery({ queryKey: [...chatKey, "people", conversationId], queryFn: () => chat.people(conversationId), enabled: mentionable && naming, staleTime: 5 * 60_000 });
  const nameable = useMemo<Nameable[] | undefined>(() => peopleHere.data && [
    { id: null, name: t("mọi người") },
    ...peopleHere.data.filter(person => person.userId !== me).map(person => ({ id: person.userId, name: person.nickname || person.name, avatarUrl: person.avatarUrl })),
  ], [peopleHere.data, me]);

  // The newest page, read on its own when a message comes or goes out and put in place of the one on screen
  // (withNewest): one request however far back the reader has gone, where every page was read again before, one
  // after another. A call while one runs makes it run once more after it, so the last one always sees the newest
  // message; a change made here meanwhile (a reaction, an edit) makes it read again rather than put back what the
  // server said before the change.
  const refreshing = useRef({ running: false, again: false });
  const changedHere = useRef(0);
  const refreshNewest = useCallback(async () => {
    const state = refreshing.current;
    if (state.running) { state.again = true; return; }
    state.running = true;
    const query = () => queries.getQueryCache().find({ queryKey: key, exact: true });
    try {
      do {
        state.again = false;
        // A page further back on its way, or every page read again, would put back what it read when it began: it finishes first.
        await query()?.promise?.catch(() => undefined);
        const before = changedHere.current;
        const newest = await chat.messages(conversationId);
        if (changedHere.current !== before || query()?.state.fetchStatus === "fetching") { state.again = true; continue; }
        const data = queries.getQueryData<Pages>(key);
        const merged = data ? withNewest(data.pages, newest) : [newest];
        if (!merged) { await queries.refetchQueries({ queryKey: key, exact: true }); continue; }
        queries.setQueryData<Pages>(key, shareById(data, { pages: merged, pageParams: (data?.pageParams ?? [undefined]).slice(0, merged.length) }) as Pages);
      } while (state.again);
    } catch {
      // Out of reach for now: the next message, the screen coming back or the timer reads them again.
    } finally {
      state.running = false;
    }
  }, [chat, conversationId, key, queries]);
  useEffect(() => onRealtimeEvent("chat", () => void refreshNewest()), [refreshNewest]);

  const send = useMutation({
    mutationFn: async ({ message, out }: { message: ChatMessage; out: Outgoing }) => {
      const photos = out.photos.length ? await chat.uploadPhotos(conversationId, message.id, out.photos) : [];
      await chat.post({ id: message.id, conversationId, body: message.body, replyToId: message.replyTo?.id ?? null, photos, card: message.card, mentions: message.mentions });
    },
    onSuccess: () => { void refreshNewest(); },
    onError: (_error, { message, out }) => {
      // Take the unsent message back out and return its words, its photos and its card to the box.
      setOutbox(current => current.filter(item => item.id !== message.id));
      setRestore({ ...out, token: Date.now() });
    },
    // The pictures of a message that went out stay in use (ownPhotos) and are let go with the thread; those of one that
    // did not are back in the box.
    onSettled: (_data, _error, { message }) => {
      inflightOutboxIds.delete(message.id);
      return Promise.all([
        queries.invalidateQueries({ queryKey: [...chatKey, "conversations"] }),
        queries.invalidateQueries({ queryKey: [...chatKey, "reads"] }),
      ]);
    },
  });
  // A reaction, an edit or a message taken back shows at once and goes on its own, several at once if need be: it
  // never holds the box to write, and one made while another is on its way is not dropped. One the server did not
  // take comes off when the thread is read again, and says so.
  const [changeProblem, setChangeProblem] = useState("");
  const change = useMutation({
    mutationFn: (job: () => Promise<unknown>) => job(),
    onSuccess: () => setChangeProblem(""),
    onError: cause => {
      setChangeProblem(errorMessage(cause, t("Thao tác chưa thành công. Hãy thử lại.")));
      void queries.invalidateQueries({ queryKey: key, exact: true });
    },
  });
  /** Changes the messages on screen at once, before the server has the change. */
  const changeHere = (edit: (message: ChatMessage) => ChatMessage | null, id: string) => {
    changedHere.current += 1;
    queries.setQueryData<Pages>(key, data => data && { ...data, pages: data.pages.map(page => page.map(item => item.id !== id ? item : edit(item) ?? item)) });
  };

  // Seeing the newest message marks the conversation as read. A thread left open in a tab nobody is looking at has not
  // been seen: the sender reads "Đã xem" only once the page is on screen again. The first time at once; then once after
  // a run of messages that come close together (each mark tells the server, which tells every screen of the reader to
  // read the conversation again). One still waiting goes as the thread closes.
  const markTimer = useRef(0);
  const markWaiting = useRef<(() => void) | null>(null);
  const markedOnce = useRef(false);
  useEffect(() => {
    if (!newest || newest.pending || newest.senderId === me) return;
    const markNow = () => {
      markWaiting.current = null;
      markedOnce.current = true;
      // The count is already at zero here (below); the server's own event brings the list up to date afterwards.
      void chat.markRead(conversationId).catch(() => undefined);
    };
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", mark);
      queries.setQueryData<Conversation[]>([...chatKey, "conversations"], old =>
        old?.map(c => c.id === conversationId ? { ...c, unreadCount: 0 } : c)
      );
      window.clearTimeout(markTimer.current);
      if (!markedOnce.current) { markNow(); return; }
      markWaiting.current = markNow;
      markTimer.current = window.setTimeout(markNow, 700);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [newest?.id]);
  useEffect(() => () => { window.clearTimeout(markTimer.current); markWaiting.current?.(); }, []);


  const assignScrollTop = useCallback((box: HTMLElement, target: number) => {
    const prev = box.scrollTop;
    box.scrollTop = target;
    if (Math.abs(box.scrollTop - prev) > 0.5) programmaticTop.current = box.scrollTop;
  }, []);

  const toEnd = useCallback(() => {
    const box = list.current;
    if (!box) return;
    const sh = box.scrollHeight;
    const ch = box.clientHeight;
    assignScrollTop(box, sh);
    atEnd.current = true;
    fromEnd.current = 0;
    setAway(0);
    setFar(false);
    lastClientHeight.current = ch;
    lastScrollHeight.current = sh;
  }, [assignScrollTop]);
  // The thread is held by its bottom edge, as on Messenger. When the box gets shorter or taller (the keyboard, a reply
  // or pin bar, the box to write growing a line), what was right above the box to write stays right above it; at the
  // end, the newest message does. When the messages grow (a photo that finishes loading, "đang nhập…", a reaction)
  // someone at the end stays at the end, and someone reading further up stays where they are.
  const fromEnd = useRef(0);
  const content = useRef<HTMLDivElement>(null);
  const lastClientHeight = useRef(0);
  const lastScrollHeight = useRef(0);
  const programmaticTop = useRef<number | null>(null);

  useEffect(() => {
    const box = list.current;
    const inner = content.current;
    if (!box || !inner || typeof ResizeObserver === "undefined") return;
    lastClientHeight.current = box.clientHeight;
    lastScrollHeight.current = box.scrollHeight;

    const ro = new ResizeObserver(() => {
      // An older page being put in place is the layout effect's to settle.
      if (heightBefore.current !== null) return;
      const newHeight = box.clientHeight;
      const newScrollHeight = box.scrollHeight;
      const heightChanged = Math.abs(newHeight - lastClientHeight.current) > 1;
      const contentChanged = Math.abs(newScrollHeight - lastScrollHeight.current) > 1;

      if (atEnd.current) {
        assignScrollTop(box, newScrollHeight);
        fromEnd.current = 0;
        lastClientHeight.current = newHeight;
        lastScrollHeight.current = newScrollHeight;
      } else if (heightChanged) {
        assignScrollTop(box, newScrollHeight - newHeight - fromEnd.current);
        lastClientHeight.current = newHeight;
        lastScrollHeight.current = newScrollHeight;
      } else if (contentChanged) {
        lastScrollHeight.current = newScrollHeight;
        fromEnd.current = Math.max(0, newScrollHeight - box.scrollTop - newHeight);
      }
    });
    ro.observe(box);
    ro.observe(inner);

    const vv = window.visualViewport;
    const onVvResize = () => {
      const target = list.current;
      if (atEnd.current && target) {
        const sh = target.scrollHeight;
        const ch = target.clientHeight;
        assignScrollTop(target, sh);
        lastClientHeight.current = ch;
        lastScrollHeight.current = sh;
      }
    };
    vv?.addEventListener("resize", onVvResize);

    return () => {
      ro.disconnect();
      vv?.removeEventListener("resize", onVvResize);
    };
  }, [assignScrollTop]);
  // What a screen reader is told: someone else's message that came in while the thread is open.
  // Every message that came after the newest one known, from someone else (two may come in one reload); never the
  // older ones a scroll up loads.
  const [heard, setHeard] = useState("");
  const known = useRef<{ ids: Set<string>; latest: string } | null>(null);
  useEffect(() => {
    if (!pages.isSuccess) return;
    if (!known.current) { known.current = { ids: new Set(messages.map(item => item.id)), latest: newest?.createdAt ?? "" }; return; }
    const seen = known.current;
    const came = messages.filter(item => !seen.ids.has(item.id) && item.createdAt > seen.latest);
    for (const item of messages) seen.ids.add(item.id);
    if (newest && newest.createdAt > seen.latest) seen.latest = newest.createdAt;
    const said = came.filter(item => item.senderId !== me && !item.pending).at(-1);
    if (said) setHeard(t("{0}: {1}", said.senderName, said.body || (said.photos.length ? t("Ảnh") : said.card?.title ?? "")));
    // Their message is here: they are no longer shown writing it (the line said so for five more seconds).
    const wrote = new Set(came.filter(item => item.senderId !== me).map(item => item.senderId));
    if (wrote.size) setTypers(current => {
      if (!Object.keys(current).some(id => wrote.has(id))) return current;
      return Object.fromEntries(Object.entries(current).filter(([id]) => !wrote.has(id)));
    });
  }, [messages]);
  // A new message brings the thread to its end for someone who is there, or who wrote it. Someone reading further up is told that it arrived.
  const opened = useRef(false);
  // A message newer than the moment the thread was opened grows into place; the ones that were there stand still.
  const openedAt = useRef(Date.now());
  useEffect(() => {
    if (!newest) return;
    if (!opened.current) {
      opened.current = true;
      const mark = document.getElementById("unread-line");
      if (mark) {
        const box = list.current;
        const prevTop = box?.scrollTop ?? 0;
        mark.scrollIntoView({ block: "center" });
        if (box) {
          if (Math.abs(box.scrollTop - prevTop) > 0.5) programmaticTop.current = box.scrollTop;
          const left = Math.max(0, box.scrollHeight - box.scrollTop - box.clientHeight);
          fromEnd.current = left;
          atEnd.current = left < 120;
          lastClientHeight.current = box.clientHeight;
          lastScrollHeight.current = box.scrollHeight;
        } else {
          atEnd.current = false;
        }
        return;
      }
      toEnd(); return;
    }
    if (atEnd.current || newest.senderId === me) toEnd(); else setAway(count => count + 1);
  }, [newest?.id]);
  // Older messages come by themselves as the reader nears the top; what was on screen stays where it was.
  const heightBefore = useRef<number | null>(null);
  const oldest = messages[0]?.id;
  const oldestRef = useRef(oldest);
  oldestRef.current = oldest;
  const older = () => {
    if (!pages.hasNextPage || pages.isFetchingNextPage) return;
    const prevOldest = oldestRef.current;
    heightBefore.current = list.current?.scrollHeight ?? null;
    void pages.fetchNextPage().then(result => {
      const nextPages = result.data?.pages;
      const fetchedOldest = nextPages?.[nextPages.length - 1]?.[nextPages[nextPages.length - 1].length - 1]?.id;
      if (result.isError || !fetchedOldest || fetchedOldest === prevOldest) {
        heightBefore.current = null;
      }
    }).catch(() => {
      heightBefore.current = null;
    });
  };
  useLayoutEffect(() => {
    const box = list.current;
    if (box && heightBefore.current !== null) {
      const sh = box.scrollHeight;
      const ch = box.clientHeight;
      const nextTop = box.scrollTop + (sh - heightBefore.current);
      assignScrollTop(box, nextTop);
      lastScrollHeight.current = sh;
      lastClientHeight.current = ch;
      fromEnd.current = Math.max(0, sh - nextTop - ch);
    }
    heightBefore.current = null;
  }, [oldest, assignScrollTop]);
  const farRef = useRef(false);
  function onScroll() {
    const box = list.current;
    if (!box) return;
    if (programmaticTop.current !== null) {
      const expected = programmaticTop.current;
      programmaticTop.current = null;
      if (Math.abs(box.scrollTop - expected) <= 2) return;
    }
    // A scroll the browser made by itself because the box has just changed size (the keyboard came or went) and the
    // ResizeObserver has not settled it yet: taken for the reader's, it made "at the end" true, and the thread jumped
    // to its end when the keyboard went (the place a reader had further up was lost, about one run in two).
    if (Math.abs(box.clientHeight - lastClientHeight.current) > 1) return;
    const left = box.scrollHeight - box.scrollTop - box.clientHeight;
    fromEnd.current = Math.max(0, left);
    atEnd.current = left < 120;
    const isFar = left > 400;
    if (isFar !== farRef.current) {
      farRef.current = isFar;
      setFar(isFar);
    }
    if (atEnd.current && away) setAway(0);
    if (opened.current && box.scrollTop < 240) older();
  }

  const jumpRafRef = useRef(0);
  const jumpTimerRef = useRef(0);
  useEffect(() => () => {
    if (jumpRafRef.current) cancelAnimationFrame(jumpRafRef.current);
    if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
  }, []);

  /** Goes to a message and lights it for a moment. One that is further back than what is loaded is fetched first, ten pages at most. */
  async function goTo(messageId: string) {
    for (let page = 0; page < 10 && !document.getElementById(`msg-${messageId}`); page++) {
      heightBefore.current = null;
      const more = await pages.fetchNextPage();
      if (!more.hasNextPage) break;
    }
    if (jumpRafRef.current) cancelAnimationFrame(jumpRafRef.current);
    jumpRafRef.current = requestAnimationFrame(() => {
      jumpRafRef.current = 0;
      const found = document.getElementById(`msg-${messageId}`);
      if (!found) return;
      found.scrollIntoView({ block: "center" });
      setLit(messageId);
      if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = window.setTimeout(() => setLit(current => current === messageId ? "" : current), 1_600);
    });
  }
  useEffect(() => { if (jump) void goTo(jump.id); }, [jump?.token]);
  const goToRef = useRef(goTo);
  goToRef.current = goTo;

  // What the box to write and the bubbles call. They are the same functions from one drawing to the next (the box and
  // the bubbles are not drawn again for them) and read what they need when called.
  const latest = useRef({ replying, conversationId });
  latest.current = { replying, conversationId };
  const sendMutate = send.mutate;
  // What was still on its way when the app was last closed goes now.
  useEffect(() => {
    for (const message of storedOutbox(conversationId)) {
      if (inflightOutboxIds.has(message.id)) continue;
      inflightOutboxIds.add(message.id);
      sendMutate({ message, out: { body: message.body, photos: [], card: message.card, mentions: message.mentions } });
    }
  }, []);
  const post = useCallback((out: Outgoing) => {
    const replyingTo = latest.current.replying;
    const id = crypto.randomUUID();
    const message: ChatMessage = {
      id, senderId: me, senderName: "", body: out.body, createdAt: new Date().toISOString(), pending: true,
      replyTo: replyingTo ? { id: replyingTo.id, senderName: replyingTo.senderName, body: replyingTo.body, deleted: false } : null,
      reactions: {}, myReaction: null, edited: false, deleted: false, card: out.card, mentions: out.mentions?.length ? out.mentions : undefined,
      // The names uploadPhotos gives them (SupabaseChatRepository), so the server's copy draws the same pictures.
      photos: out.photos.map((photo, index) => ({ path: `${latest.current.conversationId}/${id}/${index}.jpg`, width: photo.width, height: photo.height })),
    };
    if (message.photos.length) setOwnPhotos(current => new Map([...current, ...message.photos.map((photo, index) => [photo.path, out.photos[index].preview] as const)]));
    setReplying(null);
    setOutbox(current => [...current, message]);
    // The list of conversations says it at once too, with this one at the top.
    queries.setQueryData<Conversation[]>([...chatKey, "conversations"], old => {
      const target = old?.find(c => c.id === latest.current.conversationId);
      if (!old || !target) return old;
      const updated: Conversation = { ...target, lastMessageAt: message.createdAt, lastMessageBody: message.body || (out.photos.length ? t("Đã gửi ảnh") : message.card?.title ?? null) };
      return [updated, ...old.filter(c => c.id !== target.id)];
    });
    sendMutate({ message, out });
  }, [me, queries, sendMutate]);
  const changeMutate = change.mutate;
  const react = (message: ChatMessage, reaction: MessageReaction | null) => {
    changeHere(item => ({ ...item, myReaction: reaction, reactions: withReaction(item.reactions, item.myReaction, reaction) }), message.id);
    changeMutate(() => chat.react(message.id, reaction));
  };
  const editMessage = useCallback((id: string, body: string) => {
    run.current.changeHere(item => ({ ...item, body, edited: true }), id);
    queries.setQueryData<Conversation[]>([...chatKey, "conversations"], old =>
      old?.map(c => c.id === latest.current.conversationId && c.lastMessageBody !== null ? { ...c, lastMessageBody: body } : c)
    );
    setEditing(null);
    changeMutate(() => chat.edit(id, body));
  }, [queries, changeMutate, chat]);
  const unsendMessage = async (message: ChatMessage) => {
    if (!await confirm({ title: t("Thu hồi tin nhắn?"), body: t("Tin nhắn biến mất với mọi người trong cuộc trò chuyện. Việc này không hoàn tác được."), action: t("Thu hồi tin nhắn") })) return;
    changeHere(item => ({ ...item, deleted: true, body: "", photos: [] }), message.id);
    changeMutate(() => chat.unsend(message));
  };

  const run = useRef({ react, pinMutate, changeHere, unsendMessage });
  run.current = { react, pinMutate, changeHere, unsendMessage };
  // What can be done with each message, kept per message so that a bubble that did not change is not drawn again.
  // What depends on the reader's role, on the pins and on the clock is read when the menu opens: a role or pins that
  // load after the thread no longer draw every bubble again, and "Sửa" goes when the 15 minutes are over.
  const offer = useRef({ moderator, canPin, pinnedIds, publicChannel });
  offer.current = { moderator, canPin, pinnedIds, publicChannel };
  const kept = useRef({ closed, map: new WeakMap<ChatMessage, MessageActions>() });
  if (kept.current.closed !== closed) kept.current = { closed, map: new WeakMap() };
  const actionsOf = (message: ChatMessage): MessageActions | undefined => {
    if (closed || message.pending || message.deleted) return undefined;
    let actions = kept.current.map.get(message);
    if (!actions) {
      const edit = () => { setReplying(null); setEditing(message); };
      const pin = () => run.current.pinMutate({ messageId: message.id, pinned: !offer.current.pinnedIds.has(message.id) });
      const unsend = () => void run.current.unsendMessage(message);
      actions = {
        react: reaction => run.current.react(message, reaction),
        reply: () => { setEditing(null); setReplying(message); },
        copy: message.body ? () => void navigator.clipboard?.writeText(message.body).catch(() => undefined) : undefined,
        get edit() { return canEdit(message, me, Date.now()) ? edit : undefined; },
        get pin() { return offer.current.canPin ? pin : undefined; },
        get pinned() { return offer.current.pinnedIds.has(message.id); },
        get unsend() { return canUnsend(message, me, offer.current.moderator) ? unsend : undefined; },
        get report() { return offer.current.publicChannel && message.senderId !== me ? () => setReporting(message.id) : undefined; },
        get mute() { return offer.current.publicChannel && offer.current.moderator && message.senderId !== me ? () => setMuting({ id: message.senderId, name: message.senderName }) : undefined; },
      };
      kept.current.map.set(message, actions);
    }
    return actions;
  };
  const jumpTo = useCallback((id: string) => void goToRef.current(id), []);
  // The faces beside the messages of a group or a room.
  const faces = useMemo(() => new Map((reads.data ?? []).map(mark => [mark.userId, mark.avatarUrl] as const)), [reads.data]);

  const items = useMemo(() => layoutThread(messages, me, unreadAtOpen.current ?? 0, dayOf), [messages, me]);
  // Under one's own newest message: who has read that far.
  const mineLast = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.senderId === me && !msg.pending && !msg.deleted) return msg;
    }
    return undefined;
  }, [messages, me]);
  const seen = useMemo(() => mineLast ? readBy(reads.data ?? [], mineLast) : [], [mineLast, reads.data]);
  const seenLine = useMemo(() => {
    if (seen.length === 0) return undefined;
    return <p aria-label={showNames ? t("Đã xem: {0}", seen.map(mark => mark.name).join(", ")) : undefined} className="mt-0.5 flex items-center justify-end gap-1 pr-1 text-xs text-[var(--muted)]">
      {showNames ? <span aria-hidden="true" data-dense className="flex items-center gap-1">{seen.slice(0, 5).map(mark => <Avatar key={mark.userId} name={mark.name} src={mark.avatarUrl} className="size-5 bg-[var(--soft)] text-[11px] font-black" />)}{seen.length > 5 && <span>+{seen.length - 5}</span>}</span> : t("Đã xem")}
    </p>;
  }, [seen, showNames]);

  const cancelReply = useCallback(() => setReplying(null), []);
  const cancelEdit = useCallback(() => setEditing(null), []);
  const onTyping = useCallback(() => line.current?.send(), []);
  const onNaming = useCallback(() => setNaming(true), []);
  const onUnpin = useCallback((id: string) => pinMutate({ messageId: id, pinned: false }), [pinMutate]);

  return <>
    {(pins.data?.length ?? 0) > 0 && <PinnedBar pins={pinsNamed} canPin={canPin} onJump={jumpTo} onUnpin={onUnpin} />}
    {/* A screen reader hears a message that comes in, as on Messenger, and not the 50 older ones a scroll up brings
        (the whole list was a live region). */}
    <p className="sr-only" role="status">{heard}</p>
    <div className="relative min-h-0 flex-1" data-thread>
      <div ref={list} data-chat-scroll onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden overscroll-contain px-1 py-3 [overflow-anchor:none]">
        <div ref={content}>
        {pages.hasNextPage && <div className="text-center"><Button variant="ghost" disabled={pages.isFetchingNextPage} onClick={older}>{pages.isFetchingNextPage ? t("Đang tải…") : t("Tải tin cũ hơn")}</Button></div>}
        {pages.isPending && <div role="status" aria-label={t("Đang tải tin nhắn…")} className="space-y-2 py-2"><div className="skeleton h-9 w-2/5 !rounded-[20px]" /><div className="skeleton ml-auto h-9 w-1/2 !rounded-[20px]" /><div className="skeleton h-14 w-3/5 !rounded-[20px]" /></div>}
        {pages.isError && <div role="alert" className="flex flex-wrap items-center gap-2 py-2 text-sm text-[var(--danger)]">
          <span>{errorMessage(pages.error, t("Không tải được tin nhắn."))}</span>
          <Button variant="ghost" disabled={pages.isFetching} onClick={() => void pages.refetch()}>{t("Thử tải lại")}</Button>
        </div>}
        {pages.isSuccess && messages.length === 0 && <p className="py-10 text-center text-sm text-[var(--muted)]">{t("Chưa có tin nhắn. Viết lời chào đầu tiên.")}</p>}
        {items.map(item => item.kind === "day" ? <p key={item.key} className="mb-2 mt-5 text-center text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{dayLabel(item.day)}</p>
          : item.kind === "unread" ? <p key={item.key} id="unread-line" className="my-3 flex items-center gap-3 text-xs font-bold text-[var(--focus)] before:h-px before:flex-1 before:bg-[var(--lime-strong)] after:h-px after:flex-1 after:bg-[var(--lime-strong)]">{t("Chưa đọc từ đây")}</p>
          : <MessageBubble key={item.key} message={item.message} mine={item.message.senderId === me} me={me} showName={showNames} first={item.first} last={item.last} addresses={shownPhotos}
            avatarUrl={showNames && item.last && item.message.senderId !== me ? faces.get(item.message.senderId) ?? item.message.senderAvatar ?? undefined : undefined} fresh={Date.parse(item.message.createdAt) > openedAt.current}
            lit={lit === item.message.id} actions={actionsOf(item.message)} onJump={jumpTo} below={item.message.id === mineLast?.id ? seenLine : undefined} />)}
        {writing.length > 0 && <div role="status" aria-label={writing.length === 1 ? t("{0} đang nhập…", writing[0]) : t("{0} người đang nhập…", writing.length)} className="bubble-new mt-3 flex items-end gap-2">
          <span className="bubble bubble-them !py-3 text-[var(--muted)]"><span className="typing-dots"><i /><i /><i /></span></span>
          <span className="pb-1 text-xs text-[var(--muted)]">{writing.length === 1 ? t("{0} đang nhập…", writing[0]) : t("{0} người đang nhập…", writing.length)}</span>
        </div>}
        </div>
      </div>
      {(far || away > 0) && <button type="button" onClick={toEnd} aria-label={away ? t("{0} tin mới, tới tin mới nhất", away) : t("Tới tin mới nhất")}
        className="animate-pop glass-pill absolute bottom-3 left-1/2 inline-flex min-h-11 -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold text-[var(--lime-strong)]">
        <ArrowDown size={16} aria-hidden />{away > 0 && away}
      </button>}
    </div>
    {(send.isError || pinError || changeProblem) && <p role="alert" className="pb-2 text-sm text-[var(--danger)]">{send.isError ? errorMessage(send.error, t("Chưa gửi được tin nhắn. Hãy thử lại.")) : pinError || changeProblem}</p>}
    {closed ? <p role="status" className="rounded-2xl bg-[var(--soft)] p-3 text-sm leading-6 text-[var(--muted)]">{closed}</p>
      : <div onFocusCapture={() => { if (atEnd.current) toEnd(); }}>
          <Composer people={mentionable ? nameable ?? nobody : undefined} onNaming={onNaming} conversationId={conversationId} replying={replying} onCancelReply={cancelReply} editing={editing} onCancelEdit={cancelEdit}
            onSend={post} onEdit={editMessage} onTyping={onTyping} busy={false} restore={restore} />
        </div>}
    {reporting && <Suspense fallback={null}><ReportDialog kind="message" id={reporting} onClose={() => setReporting(null)} /></Suspense>}
    {muting && <Suspense fallback={null}><MuteWriterDialog userId={muting.id} name={muting.name} onClose={() => setMuting(null)} /></Suspense>}
  </>;
}
