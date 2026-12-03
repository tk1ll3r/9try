import { ArrowLeft, BellOff, Flame, HeartHandshake, Hourglass, Megaphone, MessageCircle, Search, SlidersHorizontal, SquarePen, UsersRound } from "lucide-react";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useUserId } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { Avatar } from "../../../kernel/ui/Avatar";
import { RelationshipInviteDialog, useAcceptedFriends, useSharedRelationships } from "../../friends";
import { GroupBadgePill, useMyGroups } from "../../groups";
import { chatModule } from "../chat.module";
import { cleanChatTitle, publicFirst, roomTitle, tabUnread, type Conversation, type Room } from "../domain/Chat";
import "./channel.css";
import { ConversationInfo } from "./ConversationInfo";
import { RoomBar } from "./RoomBar";
import { roomTime } from "./roomTime";
import { Thread } from "./Thread";
import { useNoPagePan } from "./useNoPagePan";
import { realtimeEventHeard } from "../../../kernel/realtime";
import { dateFormat } from "../../../kernel/formats";
import { folded } from "../domain/mentions";
import { chatKey, useChatPermissions, useConversations, useNicknames, useRooms, useWarmThread } from "./useChat";
import { locale, t } from "../../../kernel/i18n";

// Opened now and then, so its code stays out of the chat screen's download.
const NewChatDialog = lazy(() => import("./NewChatDialog"));

/** When the last message came: the time today, the weekday this week, the date before that. */
function lastTime(at: string, now: Date) {
  const when = new Date(at);
  const days = (now.getTime() - when.getTime()) / 86_400_000;
  if (when.toDateString() === now.toDateString()) return dateFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(when);
  if (days < 6) return dateFormat(locale, { weekday: "short" }).format(when);
  return dateFormat(locale, { day: "numeric", month: "numeric" }).format(when);
}

const ConversationRow = memo(function ConversationRow({
  conversation,
  isActive,
  room,
  friend,
  groupRow,
  title,
  nowTime,
}: {
  conversation: Conversation;
  isActive: boolean;
  room?: Room;
  friend?: { displayName: string; avatarUrl: string | null };
  groupRow?: { avatarUrl: string | null; badgeTier: any };
  title: string;
  nowTime: string;
}) {
  const unread = conversation.unreadCount > 0;
  if (conversation.kind === "public") {
    return (
      <Link to={`/chat/${conversation.id}`} aria-current={isActive ? "page" : undefined} className="public-row">
        <span className="public-row-icon"><Megaphone size={20} aria-hidden /></span>
        <span className="min-w-0 flex-1 overflow-hidden">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-bold">{conversation.title}</span>
            {conversation.lastMessageAt && <time dateTime={conversation.lastMessageAt} className="shrink-0 text-xs font-semibold">{nowTime}</time>}
          </span>
          <span className="block truncate text-sm">{conversation.lastMessageBody ?? t("Nơi mọi người cùng trò chuyện")}</span>
        </span>
        {unread && <span aria-label={t("{0} tin chưa đọc", conversation.unreadCount)} className="grid min-w-6 shrink-0 place-items-center rounded-full bg-[#1f1524] px-1.5 text-xs font-bold leading-6 text-[#fff6fa]">{conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}</span>}
      </Link>
    );
  }
  const groupAvatar = conversation.avatarUrl ?? groupRow?.avatarUrl ?? null;
  const groupBadge = conversation.groupBadge ?? groupRow?.badgeTier ?? null;
  return (
    <Link to={`/chat/${conversation.id}`} aria-current={isActive ? "page" : undefined}
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 68px" }}
      className={`pressable flex min-h-16 items-center gap-3 overflow-hidden rounded-2xl border p-3 transition-colors ${isActive ? "border-[color-mix(in_srgb,var(--brand)_40%,var(--border))] bg-[var(--soft)] shadow-[var(--e1)]" : "border-[var(--border)] bg-[var(--surface)] shadow-[var(--e1)] hover:bg-[var(--soft)]"}`}>
      {friend ? <Avatar name={friend.displayName} src={friend.avatarUrl} className="size-11 shrink-0 bg-[var(--ink)] font-black text-[var(--paper)]" />
        : conversation.kind === "group" && groupAvatar ? <Avatar name={conversation.title} src={groupAvatar} className="size-11 shrink-0 bg-[var(--ink)] font-black text-[var(--paper)]" />
        : <span className={`grid size-11 shrink-0 place-items-center rounded-full font-bold ${conversation.kind === "room" ? "bg-[var(--lime)] text-[#2b1422]" : "bg-[var(--ink)] text-[var(--paper)]"}`}>
        {conversation.kind === "group" ? <UsersRound size={18} aria-hidden /> : conversation.kind === "room" ? <Hourglass size={18} aria-hidden /> : conversation.title.slice(0, 1).toUpperCase()}
      </span>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate font-bold">{title}</span>
          <GroupBadgePill tier={groupBadge} compact />
          {conversation.lastMessageAt && <time dateTime={conversation.lastMessageAt} className={`shrink-0 text-xs ${unread ? "font-bold text-[var(--brand-ink)]" : "text-[var(--muted)]"}`}>{nowTime}</time>}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={`min-w-0 flex-1 truncate text-sm ${unread ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)]"}`}>{room?.source.kind === "mode" ? t("Thảo luận mở bởi {0}", room.ownerName) : room?.closed ? roomTime(room, Date.now()) : conversation.lastMessageBody ?? t("Chưa có tin nhắn")}</span>
          {conversation.muted && <BellOff size={14} aria-label={t("Đang tắt thông báo")} className="shrink-0 text-[var(--muted)]" />}
        </span>
      </span>
      {conversation.unreadCount > 0 && <span aria-label={t("{0} tin chưa đọc", conversation.unreadCount)} className="grid min-w-6 shrink-0 place-items-center rounded-full bg-[var(--brand)] px-1.5 text-xs font-bold leading-6 text-[var(--on-brand)]">{conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}</span>}
    </Link>
  );
});

/**
 * Phone: the list, or one conversation filling the whole screen (the shell's bars step aside, as in a
 * messenger). Desktop: both side by side.
 */
export function ChatPage() {
  const { conversationId } = useParams();
  const me = useUserId();
  const chat = useModule(chatModule);
  const queries = useQueryClient();
  const warmThread = useWarmThread();
  // Opened at a conversation's address (a push, a link, the app started there): its messages are asked for at once,
  // beside the list and the rooms that the screen waits for before it draws the thread, not one round after them.
  useEffect(() => {
    if (conversationId && /^[A-Za-z0-9-]+$/.test(conversationId)) warmThread(conversationId);
  }, [conversationId, warmThread]);
  const friends = useAcceptedFriends();
  const sharedRelationships = useSharedRelationships();
  const groups = useMyGroups();
  const [infoOpen, setInfoOpen] = useState(false);
  const [relationshipInviteOpen, setRelationshipInviteOpen] = useState(false);
  const [jump, setJump] = useState<{ id: string; token: number } | null>(null);
  const [filter, setFilter] = useState("");
  const [starting, setStarting] = useState(false);
  const [retriedId, setRetriedId] = useState<string | null>(null);
  const conversations = useConversations();
  const rooms = useRooms();
  const friendsMap = useMemo(() => new Map(friends.map(f => [f.userId, f])), [friends]);
  const roomsMap = useMemo(() => new Map((rooms.data ?? []).map(r => [r.id, r])), [rooms.data]);
  const groupsMap = useMemo(() => new Map((groups.data ?? []).map(g => [g.id, g])), [groups.data]);
  const convMap = useMemo(() => new Map((conversations.data ?? []).map(c => [c.id, c])), [conversations.data]);
  const open = convMap.get(conversationId ?? "");
  const openFriend = open?.kind === "direct" && open.otherUserId ? friendsMap.get(open.otherUserId) : undefined;
  const openRelationship = openFriend ? sharedRelationships.data?.find(item => item.friendId === openFriend.userId) : undefined;
  const roomOf = useCallback((id: string | undefined) => id ? roomsMap.get(id) : undefined, [roomsMap]);
  const openRoom = roomOf(conversationId);
  // Open rooms the person may join and has not: an event's or a meetup's discussion, a friend's mode.
  const joinable = useMemo(() => (rooms.data ?? []).filter(room => !room.joined && !room.closed && !room.removed), [rooms.data]);
  // One-shot refetch per conversationId when a freshly created direct conversation is not yet in the list.
  const { isPending: convPending, isSuccess: convSuccess, isFetching: convFetching, refetch: refetchConversations } = conversations;
  useEffect(() => {
    if (conversationId && !open && !openRoom && convSuccess && !convFetching && retriedId !== conversationId) {
      setRetriedId(conversationId);
      void refetchConversations();
    }
  }, [conversationId, open, openRoom, convSuccess, convFetching, refetchConversations, retriedId]);
  const resolving = !!conversationId && !open && (convPending || rooms.isPending || (!openRoom && (convFetching || (convSuccess && retriedId !== conversationId))));
  // Once settled, show RoomDoor for unjoined rooms or expired/invalid addresses (never for a known open conversation).
  const atTheDoor = !!conversationId && !open && !resolving && convSuccess && rooms.isSuccess && (!openRoom || !openRoom.joined);
  // A direct chat is called by the nickname given to the other person there, as on Messenger.
  const nicknames = useNicknames();
  const nicknameOf = useCallback((conversation: { id: string; kind: string; otherUserId: string | null } | undefined) =>
    conversation?.kind === "direct" && conversation.otherUserId ? nicknames.get(conversation.id)?.get(conversation.otherUserId) : undefined, [nicknames]);
  const titleOf = useCallback((id: string, fallback: string) => {
    const room = roomsMap.get(id);
    const conversation = convMap.get(id);
    const friend = conversation?.kind === "direct" && conversation.otherUserId ? friendsMap.get(conversation.otherUserId) : undefined;
    return room ? roomTitle(room) : nicknameOf(conversation) ?? friend?.displayName ?? cleanChatTitle(fallback);
  }, [roomsMap, convMap, friendsMap, nicknameOf]);
  const orderedConversations = useMemo(() => publicFirst(conversations.data ?? []), [conversations.data]);
  const unread = useMemo(() => tabUnread(conversations.data ?? []), [conversations.data]);
  const filteredConversations = useMemo(() => {
    const q = filter.trim();
    if (!q) return orderedConversations;
    const fq = folded(q);
    return orderedConversations.filter(conversation => folded(titleOf(conversation.id, conversation.title)).includes(fq));
  }, [orderedConversations, filter, titleOf]);
  // Who may take back anyone's message in User mode: group owner/admins and discussion room owners.
  // Public Channel moderation & pinning live exclusively in /admin so User mode stays a pure user experience.
  const isPublic = open?.kind === "public";
  const role = open?.kind === "group" && open.groupId ? groupsMap.get(open.groupId)?.role : undefined;
  const permissions = useChatPermissions(open?.id ?? "", !!open && !isPublic);
  const moderator = !isPublic && (role === "owner" || role === "admin" || (open?.kind === "room" && open.ownerId === me) || !!permissions?.canModerate);
  const canPin = !isPublic && (open?.kind === "direct" || !!permissions?.canPin);

  // The public channel tells no one person of a new line; whoever has this screen open listens on its own topic.
  const publicId = conversations.data?.find(conversation => conversation.kind === "public")?.id;
  useEffect(() => {
    if (!publicId) return;
    let timer: number | undefined, stop: (() => void) | undefined, gone = false;
    void chat.watchPublic(publicId, () => {
      // A busy channel: one reload for the lines of a short moment.
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        for (const part of ["conversations", "pins"]) void queries.invalidateQueries({ queryKey: [...chatKey, part] });
        // The open thread reads its newest page (Thread), not every page it holds.
        void queries.invalidateQueries({ queryKey: [...chatKey, "messages"], refetchType: "none" });
        realtimeEventHeard("chat");
      }, 250);
    }).then(close => { if (gone) close(); else stop = close; }).catch(() => undefined);
    return () => { gone = true; stop?.(); window.clearTimeout(timer); };
  }, [publicId, chat, queries]);

  // On a phone the list scrolls with the page, as every other screen does, and an open conversation fills the screen
  // from y = 0. Where the list was is kept on the way in, and given back on the way out, as on Messenger.
  const listScroll = useRef(0);
  useEffect(() => {
    if (window.innerWidth >= 1024) return;
    if (conversationId) { if (window.scrollY > 0) window.scrollTo(0, 0); return; }
    if (listScroll.current > 0) { const y = listScroll.current; listScroll.current = 0; requestAnimationFrame(() => window.scrollTo(0, y)); }
  }, [conversationId]);

  const pane = useRef<HTMLDivElement>(null);
  useNoPagePan(pane, !!conversationId);
  const nowDate = new Date();

  return (
    <div ref={pane} data-chat-open={conversationId ? "" : undefined} className="chat-viewport grid gap-5 lg:grid-cols-[20rem_1fr]">
      <section className={`min-h-0 flex-col lg:h-full lg:overflow-hidden ${conversationId ? "hidden lg:flex" : "flex"}`}>
        {/* As Lịch and Mode: what is new above the title, the screen's action on the right. */}
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[var(--muted)]">{unread ? t("{0} tin nhắn chưa đọc", unread) : t("Với bạn bè và nhóm của bạn")}</p>
            <h1 className="mt-1 text-4xl font-black tracking-[-.045em]">{t("Trò chuyện")}</h1>
          </div>
          <Button id="new-chat" onClick={() => setStarting(true)}><SquarePen size={17} aria-hidden /> {t("Nhắn tin")}</Button>
        </header>
        {starting && <Suspense fallback={null}><NewChatDialog open={starting} onOpenChange={setStarting} /></Suspense>}
        {(conversations.data?.length ?? 0) > 5 && <label className="mt-3 flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-[var(--field-line)] bg-[var(--surface)] px-4 focus-within:border-[var(--focus)]">
          <Search size={17} aria-hidden className="shrink-0 text-[var(--muted)]" />
          <span className="sr-only">{t("Tìm cuộc trò chuyện")}</span>
          <input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder={t("Tìm cuộc trò chuyện")} className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-[var(--muted)]" />
        </label>}
        {/* A finger coming down on a conversation starts reading its messages, a moment before the tap opens it. */}
        <div className="mt-4 min-h-0 flex-1 space-y-2 lg:overflow-y-auto" onClickCapture={() => { listScroll.current = window.scrollY; }} onPointerDown={event => {
          const id = (event.target as Element).closest<HTMLAnchorElement>("a[href^='/chat/']")?.pathname.split("/")[2];
          if (id && /^[0-9a-f-]{36}$/.test(id)) warmThread(id);
        }}>
          {joinable.length > 0 && <section aria-label={t("Thảo luận đang mở")} className="mb-3 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Thảo luận đang mở · {0}", joinable.length)}</h2>
            {joinable.map(room => <Link key={room.id} to={`/chat/${room.id}`} className="pressable flex min-h-14 items-center gap-3 overflow-hidden rounded-2xl border border-dashed border-[var(--border)] p-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--lime)] text-[#1f1524]"><Hourglass size={18} aria-hidden /></span>
              <span className="min-w-0 flex-1 overflow-hidden"><span className="block truncate font-bold">{roomTitle(room)}</span><span className="block truncate text-sm text-[var(--muted)]">{room.source.kind === "mode" ? t("Thảo luận mở bởi {0}", room.ownerName) : t("{0} người · {1}", room.memberCount, roomTime(room, nowDate.getTime()))}</span></span>
              <span className="shrink-0 text-sm font-semibold underline">{t("Tham gia")}</span>
            </Link>)}
          </section>}
          {conversations.isPending && <div role="status" aria-label={t("Đang tải…")} className="space-y-2">{[0, 1, 2, 3].map(n => <div key={n} className="skeleton h-16 rounded-2xl" />)}</div>}
          {conversations.isError && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-sm text-[var(--danger)]">
            <span>{errorMessage(conversations.error, t("Không tải được các cuộc trò chuyện."))}</span>
            <Button variant="ghost" disabled={conversations.isFetching} onClick={() => void conversations.refetch()}>{t("Thử tải lại")}</Button>
          </div>}
          {conversations.data?.length === 0 && !joinable.length && <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4">
            <p className="font-semibold">{t("Chưa có cuộc trò chuyện nào.")}</p>
            <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{t("Mở danh sách bạn bè để nhắn tin, hoặc mở một nhóm để bắt đầu trò chuyện nhóm.")}</p>
            <Link className="pressable mt-3 inline-flex min-h-11 items-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold" to="/me/friends">{t("Mở danh sách bạn bè")}</Link>
          </div>}
          {filteredConversations.map(conversation => {
            const room = roomOf(conversation.id);
            const friend = conversation.kind === "direct" && conversation.otherUserId ? friendsMap.get(conversation.otherUserId) : undefined;
            const groupRow = conversation.kind === "group" && conversation.groupId ? groupsMap.get(conversation.groupId) : undefined;
            const title = titleOf(conversation.id, conversation.title);
            const nowTime = conversation.lastMessageAt ? lastTime(conversation.lastMessageAt, nowDate) : "";
            return <ConversationRow
              key={conversation.id}
              conversation={conversation}
              isActive={conversation.id === conversationId}
              room={room}
              friend={friend}
              groupRow={groupRow}
              title={title}
              nowTime={nowTime}
            />;
          })}
        </div>
      </section>

      <section className={`chat-pane h-full min-h-0 flex-col overflow-hidden rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-4 ${conversationId ? "flex" : "hidden lg:flex"}`}>
        {conversationId ? <>
          <header className="chat-pane-head flex items-center gap-2 overflow-hidden border-b border-[var(--border)] pb-3">
            <Link to="/chat" aria-label={t("Về danh sách trò chuyện")} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--soft)] lg:hidden"><ArrowLeft size={18} aria-hidden /></Link>
            {openFriend && <Avatar name={openFriend.displayName} src={openFriend.avatarUrl} className="size-10 shrink-0 bg-[var(--ink)] font-bold text-[var(--paper)]" />}
            {open?.kind === "group" && (() => {
              const g = groups.data?.find(item => item.id === open.groupId);
              const pic = open.avatarUrl ?? g?.avatarUrl ?? null;
              return <button type="button" onClick={() => setInfoOpen(true)} aria-label={t("Đổi tên và ảnh nhóm")} className="grid size-11 shrink-0 place-items-center rounded-full">
                {pic ? <Avatar name={open.title} src={pic} className="size-10 bg-[var(--ink)] font-bold text-[var(--paper)]" />
                  : <span className="grid size-10 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={18} aria-hidden /></span>}
              </button>;
            })()}
            {open?.kind === "public" && <span className="public-row-icon !size-10"><Megaphone size={18} aria-hidden /></span>}
            <span className="min-w-0 flex-1 overflow-hidden">
              <span className="flex items-center gap-1.5">
                <h2 className="min-w-0 truncate text-lg font-bold">{openRoom ? roomTitle(openRoom) : nicknameOf(open) ?? openFriend?.displayName ?? (open?.title ? cleanChatTitle(open.title) : undefined) ?? t("Cuộc trò chuyện")}</h2>
                {open?.kind === "group" && <GroupBadgePill tier={open.groupBadge ?? groups.data?.find(item => item.id === open.groupId)?.badgeTier} compact />}
              </span>
              {openRelationship
                ? <Link to="/me/relationships" className="-my-2.5 inline-flex min-h-11 max-w-full items-center gap-1 truncate text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">
                    <Flame size={13} aria-hidden className="shrink-0 text-orange-500" />
                    <span className="truncate">{openRelationship.currentStreak > 0
                      ? t("{0} · chuỗi {1} ngày", openRelationship.relationship, openRelationship.currentStreak)
                      : t("{0} · nhắn tin để bắt đầu chuỗi", openRelationship.relationship)}</span>
                  </Link>
                : openRoom?.source.kind === "mode" ? <span className="block truncate text-sm text-[var(--muted)]">{t("Thảo luận mở bởi {0}", openRoom.ownerName)}</span>
                : open?.kind === "public" && <span className="block truncate text-sm text-[var(--muted)]">{t("Mọi người trong Gnouht đều đọc được")}</span>}
            </span>
            {openFriend && !openRelationship && sharedRelationships.isSuccess && <button type="button" aria-label={t("Đề nghị quan hệ với {0}", openFriend.displayName)} title={t("Đề nghị quan hệ")}
              onClick={() => setRelationshipInviteOpen(true)} className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--lime-strong)] hover:bg-[var(--soft)]"><HeartHandshake size={19} aria-hidden /></button>}
            {open && !atTheDoor && <button id="conversation-info" type="button" aria-label={t("Tùy chọn cuộc trò chuyện")} onClick={() => setInfoOpen(true)} className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)]">
              {open.muted ? <BellOff size={18} aria-hidden /> : <SlidersHorizontal size={18} aria-hidden />}
            </button>}
          </header>
          {open && <ConversationInfo conversation={open} open={infoOpen} onOpenChange={setInfoOpen} onJump={id => setJump({ id, token: Date.now() })} />}
          {resolving ? <div role="status" aria-label={t("Đang tải…")} className="flex flex-1 flex-col justify-end space-y-2 py-4">
            <div className="skeleton h-10 w-2/5 !rounded-[20px]" />
            <div className="skeleton ml-auto h-10 w-1/2 !rounded-[20px]" />
            <div className="skeleton h-14 w-3/5 !rounded-[20px]" />
          </div>
            : atTheDoor ? <RoomDoor room={openRoom} />
            : <>
              {open?.kind === "room" && openRoom && <RoomBar room={openRoom} />}
              <Thread key={conversationId} conversationId={conversationId} showNames={open?.kind !== "direct"} mentionable={open?.kind === "group" || open?.kind === "room"} unread={open?.unreadCount} moderator={moderator} canPin={canPin} publicChannel={open?.kind === "public"} jump={jump} closed={open?.closed ? t("Phòng đã đóng. Không viết thêm được; tin nhắn sẽ bị xóa sau 7 ngày kể từ lúc đóng.") : ""} />
            </>}
        </> : <div className="m-auto text-center text-[var(--muted)]"><MessageCircle aria-hidden className="mx-auto mb-2" />{t("Chọn một cuộc trò chuyện.")}</div>}
      </section>
      {openFriend && open && relationshipInviteOpen && <RelationshipInviteDialog friendId={openFriend.userId} friendName={openFriend.displayName} open={relationshipInviteOpen} onOpenChange={setRelationshipInviteOpen}
        onSent={async (_inviteId, relationship) => {
          try {
            await chat.post({ id: crypto.randomUUID(), conversationId: open.id, body: t("Mình gửi bạn lời mời quan hệ: {0}.", relationship), card: { path: "/me/relationships", title: t("Lời mời quan hệ · {0}", relationship) } });
            void queries.invalidateQueries({ queryKey: [...chatKey, "messages", open.id] });
            void queries.invalidateQueries({ queryKey: [...chatKey, "conversations"] });
          } catch { /* The relationship notification still delivers the invitation if chat is unavailable. */ }
        }} />}
    </div>
  );
}

/** A room the person is not in. When they may join, this is where they do; otherwise it says there is nothing here for them. */
function RoomDoor({ room }: { room: Room | undefined }) {
  const chat = useModule(chatModule);
  const navigate = useNavigate();
  const { run, pending, error } = useAction(chatKey);
  if (!room || room.removed || room.closed) return <div className="m-auto max-w-sm space-y-3 p-4 text-center text-sm leading-6">
    <p className="text-[var(--muted)]">{room?.removed ? t("Người mở phòng đã mời bạn ra khỏi phòng này.") : room?.closed ? t("Phòng này đã đóng trước khi bạn tham gia.") : t("Không mở được cuộc trò chuyện này. Có thể nó đã hết hạn, hoặc không dành cho bạn.")}</p>
    <Link to="/chat" className="pressable inline-flex min-h-11 items-center rounded-xl bg-[var(--soft)] px-3 font-semibold">{t("Về danh sách trò chuyện")}</Link>
  </div>;
  return <div className="m-auto max-w-sm space-y-3 p-4 text-center">
    <p className="truncate text-lg font-bold">{roomTitle(room)}</p>
    <p className="break-words text-sm leading-6 text-[var(--muted)]">{t("{0} mở thảo luận này. {1} người đang ở trong phòng. {2}.", room.ownerName, room.memberCount, roomTime(room, Date.now()))}</p>
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    <Button disabled={pending} onClick={() => run(() => chat.joinRoom(room.id), () => navigate(`/chat/${room.id}`, { replace: true }))}>{pending ? t("Đang vào…") : t("Tham gia thảo luận")}</Button>
  </div>;
}
