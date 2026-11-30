import { MessageCircle } from "lucide-react";
import { lazyPart, lazyRoute } from "../../kernel/lazyRoute";
import type { FeatureModule } from "../../kernel/module";
import { lazyService } from "../../kernel/lazyService";
import { requireSupabase } from "../../kernel/supabase";
import { type ChatRepository } from "./domain/Chat";
import { ChatUnreadBadge } from "./presentation/ChatUnreadBadge";
import { t } from "../../kernel/i18n";
const ChatStatsCard = lazyPart(() => import("./presentation/ChatStatsCard").then(m => m.ChatStatsCard));

const chatPage = lazyRoute(() => import("./presentation/ChatPage").then(m => ({ default: m.ChatPage })));
const openChatPage = lazyRoute(() => import("./presentation/OpenChatPage").then(m => ({ default: m.OpenChatPage })));

export const chatModule: FeatureModule<ChatRepository> = {
  id: "chat",
  // The repository downloads with the first chat call (the chat list asks soon after sign-in), not with the app.
  create: ({ userId }) => lazyService(() => import("./infrastructure/SupabaseChatRepository").then(m => new m.SupabaseChatRepository(requireSupabase(), userId))),
  // The home screen reads these through useConversations and useRooms, so opening Mode does not ask again.
  searchItems: async chat => (await chat.conversations()).map(conversation => ({ title: conversation.title, kind: t("Trò chuyện"), to: `/chat/${conversation.id}` })),
  navigation: [{ tab: "chat", to: "/chat", label: t("Trò chuyện"), icon: MessageCircle, order: 10, badge: ChatUnreadBadge, primary: 4 }],
  stats: { order: 70, card: ChatStatsCard },
  routes: [
    { path: "chat", ...chatPage },
    { path: "chat/:conversationId", ...chatPage },
    // Links from a friend or a group: find or create the conversation, then show it.
    { path: "chat/with/:userId", ...openChatPage },
    { path: "chat/group/:groupId", ...openChatPage },
  ],
};
