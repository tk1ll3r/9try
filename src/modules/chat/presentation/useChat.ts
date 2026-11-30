import { infiniteQueryOptions, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { missedEventMs } from "../../../kernel/realtime";
import { useModule } from "../../../kernel/session";
import { shareById } from "../../../kernel/shareById";
import { chatModule } from "../chat.module";
import { messagePageSize, nicknameBook, type ChatMessage, type ChatRepository } from "../domain/Chat";

export const chatKey = ["chat"] as const;

export type ThreadPages = InfiniteData<ChatMessage[], string | undefined>;
export const threadKey = (conversationId: string) => [...chatKey, "messages", conversationId] as const;

/** One conversation's messages, the newest page first: the thread reads them, and the list starts them under a finger. */
export const threadQuery = (chat: ChatRepository, conversationId: string) => infiniteQueryOptions({
  queryKey: threadKey(conversationId),
  queryFn: ({ pageParam }) => chat.messages(conversationId, pageParam),
  initialPageParam: undefined as string | undefined,
  // The first page grows past a page as messages come in (withNewest): a page as long as one or longer may have older ones.
  getNextPageParam: (last: ChatMessage[]) => last.length >= messagePageSize ? last[last.length - 1].createdAt : undefined,
  // A message that comes reads the newest page at once (Thread). The timer only covers an event that was missed.
  refetchInterval: missedEventMs,
  staleTime: missedEventMs,
  // Messages that did not change stay the same objects, so their bubbles are not drawn again (shareById.ts).
  structuralSharing: (old: unknown, next: unknown) => shareById(old as ThreadPages | undefined, next as ThreadPages),
});

/**
 * Starts reading a conversation's newest messages as a finger comes down on it in the list, so that they are
 * there, or nearly, when the thread opens a moment later. Nothing is asked again when they are already fresh.
 */
export function useWarmThread() {
  const chat = useModule(chatModule);
  const queries = useQueryClient();
  return useCallback((conversationId: string) => { void queries.prefetchInfiniteQuery(threadQuery(chat, conversationId)).catch(() => undefined); }, [chat, queries]);
}

/** The rooms the user is in or may join. A server without rooms simply has none. */
export function useRooms() {
  const chat = useModule(chatModule);
  return useQuery({ queryKey: [...chatKey, "rooms"], queryFn: () => chat.rooms().catch(() => []), refetchInterval: missedEventMs, staleTime: missedEventMs });
}

/** Every nickname of the caller's conversations, by conversation and then by person. */
export function useNicknames(): Map<string, Map<string, string>> {
  const chat = useModule(chatModule);
  const { data } = useQuery({ queryKey: [...chatKey, "nicknames"], queryFn: () => chat.nicknames().catch(() => []), staleTime: missedEventMs });
  return useMemo(() => nicknameBook(data ?? []), [data]);
}

export function useConversations() {
  const chat = useModule(chatModule);
  // The realtime "chat" event reloads this at once. The timer only covers an event that was missed.
  return useQuery({ queryKey: [...chatKey, "conversations"], queryFn: () => chat.conversations(), refetchInterval: missedEventMs, staleTime: missedEventMs });
}

/** The pinned messages of a conversation. The realtime "chat" event, or the public channel's own, reloads them. */
export function usePins(conversationId: string) {
  const chat = useModule(chatModule);
  return useQuery({ queryKey: [...chatKey, "pins", conversationId], queryFn: () => chat.pins(conversationId).catch(() => []), refetchInterval: missedEventMs, staleTime: missedEventMs });
}

/** Whether the reader may pin, and take back other people's messages, in a conversation. */
export function useChatPermissions(conversationId: string, enabled = true) {
  const chat = useModule(chatModule);
  return useQuery({ queryKey: [...chatKey, "permissions", conversationId], queryFn: () => chat.permissions(conversationId), enabled, staleTime: 5 * 60_000 }).data;
}
