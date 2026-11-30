import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { AlarmClock, AtSign, BellRing, Flag, Megaphone, Sparkles, Trophy, Bell, CalendarCheck2, CalendarClock, CalendarDays, Camera, Check, Coins, Flower2, Heart, HeartHandshake, MapPin, MessageCircle, MessageSquareText, Gamepad2, Newspaper, Radio, Repeat2, Settings, UserPlus, UsersRound, Wallet, type LucideIcon } from "lucide-react";
import { memo, useCallback, useMemo, useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useRegistry } from "../../../kernel/session";
import { useMinuteClock } from "../../../kernel/useMinuteClock";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { notificationTarget, type AppNotification } from "../domain/Notification";
import { shownText } from "../domain/serverTexts";
import { notificationsModule } from "../notifications.module";
import "./inbox.css";
import { dateFormat, dateTimeOptions } from "../../../kernel/formats";
import { unreadKey } from "./UnreadBadge";
import { PushStrip } from "./PushStrip";
import { shareById } from "../../../kernel/shareById";
import { locale, t } from "../../../kernel/i18n";

const pageSize = 20;

/** The look of each kind of notification: an icon, and the colour token of its block. */
const kinds: [match: (category: string) => boolean, Icon: LucideIcon, tone: string][] = [
  [c => c === "feed_post", Newspaper, "var(--brand-ink)"],
  [c => c === "feed_removed", Newspaper, "var(--danger)"],
  [c => c === "admin_report", Flag, "var(--danger)"],
  [c => c === "feed_comment", MessageSquareText, "var(--info)"],
  [c => c.endsWith("_reaction"), Heart, "var(--danger)"],
  [c => c.endsWith("_repost"), Repeat2, "var(--ok)"],
  [c => c === "public_chat", Megaphone, "var(--cta)"],
  [c => c === "announcement", BellRing, "var(--brand-ink)"],
  [c => c === "weekly_recap", Sparkles, "var(--brand-ink)"],
  [c => c === "challenge", Trophy, "var(--warn)"],
  [c => c === "chat_mention", AtSign, "var(--cta)"],
  [c => c.startsWith("chat"), MessageCircle, "var(--cta)"],
  [c => c.startsWith("moment"), Camera, "var(--brand-ink)"],
  [c => c.startsWith("friend_request"), UserPlus, "var(--warn)"],
  [c => c.startsWith("relationship"), HeartHandshake, "var(--brand-ink)"],
  [c => c === "friend_mode", Radio, "var(--brand-ink)"],
  [c => c.startsWith("meetup") || c.startsWith("rsvp"), CalendarCheck2, "var(--info)"],
  [c => c === "upcoming_event" || c.startsWith("event"), CalendarClock, "var(--info)"],
  [c => c.startsWith("schedule"), CalendarDays, "var(--info)"],
  [c => c.startsWith("expense"), Wallet, "var(--ok)"],
  [c => c.includes("coin") || c.includes("tournament") || c.includes("bet"), Coins, "var(--warn)"],
  [c => c === "werewolf", Gamepad2, "var(--cta)"],
  [c => c === "group", UsersRound, "var(--ok)"],
  [c => c.includes("meditation"), Flower2, "var(--ok)"],
  [c => c.includes("location"), MapPin, "var(--danger)"],
  [c => c === "personal_reminder", AlarmClock, "var(--warn)"],
];
const lookOf = (category: string) => kinds.find(([match]) => match(category)) ?? [() => true, Bell, "var(--muted)"] as const;

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
/** Today, yesterday, or earlier: the part of the inbox a notification is listed under. */
function dayOf(createdAt: string, now: Date): 0 | 1 | 2 {
  const days = Math.round((dayStart(now) - dayStart(new Date(createdAt))) / 86_400_000);
  return days <= 0 ? 0 : days === 1 ? 1 : 2;
}
/** How long ago, short: "vừa xong", "5 phút", "3 giờ", then the weekday, then the date. */
function shortAgo(createdAt: string, now: Date): string {
  const at = new Date(createdAt);
  const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
  if (minutes < 1) return t("Vừa xong");
  if (minutes < 60) return t("{0} phút", minutes);
  if (dayOf(createdAt, now) === 0) return t("{0} giờ", Math.floor(minutes / 60));
  if (minutes < 6 * 24 * 60) return dateFormat(locale, { weekday: "short" }).format(at);
  return dateFormat(locale, { day: "numeric", month: "numeric" }).format(at);
}
const listKey = ["notifications", "list"] as const;

/**
 * One notification in the list. On its own and kept (memo): a notification that comes in on top draws its own line,
 * not every line under it; the list keeps the lines that did not change as the same objects (shareById). `minute` is
 * the time of the drawing to the minute, so "5 phút" moves on without drawing every line each time the page does.
 */
const InboxRow = memo(function InboxRow({ item, minute, disabled, onOpen, opens }: { item: AppNotification; minute: number; disabled: boolean; onOpen(item: AppNotification): void; opens: boolean }) {
  const [brokenIcon, setBrokenIcon] = useState<string | null>(null);
  const now = new Date(minute * 60_000);
  const [, Icon, tone] = lookOf(item.category);
  const body = shownText(item.body, item.category, "body");
  const title = shownText(item.title, item.category, "title");
  const showFace = !!item.icon && brokenIcon !== item.icon;
  return <li className="[content-visibility:auto] [contain-intrinsic-size:auto_84px]">
    <button type="button" onClick={() => onOpen(item)} disabled={disabled} data-unread={!item.readAt}
      aria-label={`${title}. ${opens ? t("Mở nội dung") : t("Đánh dấu đã đọc")}`}
      className="inbox-item pressable disabled:opacity-60" style={{ "--tone": tone } as CSSProperties}>
      {/* A message: the sender's face, with the kind of notification as a small badge on it, as on Messenger. */}
      {showFace
        ? <span aria-hidden className="inbox-face"><img src={item.icon ?? undefined} alt="" loading="lazy" decoding="async" onError={() => setBrokenIcon(item.icon ?? null)} /><span className="inbox-face-badge"><Icon size={11} strokeWidth={2.6} /></span></span>
        : <span aria-hidden className="inbox-icon"><Icon size={20} strokeWidth={2.2} /></span>}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex w-full items-start justify-between gap-2.5">
          <b className="min-w-0 flex-1 break-words text-sm leading-snug">{title}</b>
          <time dateTime={item.createdAt} title={dateFormat(locale, dateTimeOptions).format(new Date(item.createdAt))} className="shrink-0 pt-0.5 text-xs font-semibold text-[var(--muted)]">{shortAgo(item.createdAt, now)}</time>
        </span>
        {body && (item.category === "feed_post"
          ? <span className="inbox-quote"><span className="line-clamp-3">{body}</span></span>
          : <span className="line-clamp-2 text-sm leading-5 text-[var(--muted)]">{body}</span>)}
      </span>
      {!item.readAt ? <span aria-hidden className="mt-1.5 size-2.5 shrink-0 rounded-full bg-[var(--brand)]" /> : <Check size={16} aria-hidden className="mt-1 shrink-0 text-[var(--muted)]" />}
    </button>
  </li>;
});

export function NotificationsPage() {
  const { inbox } = useModule(notificationsModule);
  const { safePath } = useRegistry();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [openingId, setOpeningId] = useState<string | null>(null);

  const list = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam }) => inbox.list(pageParam, pageSize),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => last.length === pageSize ? pages.length * pageSize : undefined,
    structuralSharing: (old, next) => shareById(old as InfiniteData<AppNotification[], number> | undefined, next as InfiniteData<AppNotification[], number>),
  });
  const items = useMemo(() => list.data?.pages.flat() ?? [], [list.data]);
  const minute = Math.floor(useMinuteClock() / 60_000);

  const { buckets, unreadCount } = useMemo(() => {
    const nowDate = new Date(minute * 60_000);
    const grouped: [AppNotification[], AppNotification[], AppNotification[]] = [[], [], []];
    let unread = 0;
    for (const item of items) {
      if (!item.readAt) unread += 1;
      grouped[dayOf(item.createdAt, nowDate)].push(item);
    }
    return { buckets: grouped, unreadCount: unread };
  }, [items, minute]);

  const markRead = useMutation({
    mutationFn: async (item: AppNotification) => {
      await inbox.markRead(item.id);
      return item;
    },
    onMutate: async (item: AppNotification) => {
      const readAt = new Date().toISOString();
      const previousList = queries.getQueryData<InfiniteData<AppNotification[]>>(listKey);
      const previousUnread = queries.getQueryData<number>(unreadKey);
      queries.setQueryData<InfiniteData<AppNotification[]>>(listKey, data => data && {
        ...data,
        pages: data.pages.map(page => page.map(row => row.id === item.id ? { ...row, readAt: row.readAt ?? readAt } : row)),
      });
      queries.setQueryData<number>(unreadKey, count => typeof count === "number" ? Math.max(0, count - 1) : count);
      return { previousList, previousUnread };
    },
    onError: (_error, _item, context) => {
      if (context?.previousList) queries.setQueryData(listKey, context.previousList);
      if (context?.previousUnread !== undefined) queries.setQueryData(unreadKey, context.previousUnread);
    },
    onSettled: () => {
      setOpeningId(null);
      void queries.invalidateQueries({ queryKey: unreadKey });
    },
  });

  const { mutate: markReadMutate } = markRead;
  const openItem = useCallback((item: AppNotification) => {
    const target = notificationTarget(item.actionPath, safePath);
    if (!item.readAt) {
      if (!target) setOpeningId(item.id);
      markReadMutate(item);
    }
    if (target) navigate(target);
  }, [markReadMutate, navigate, safePath]);

  const readAll = useMutation({
    mutationFn: () => inbox.markAllRead(),
    onMutate: () => {
      const stamp = new Date().toISOString();
      const previousList = queries.getQueryData<InfiniteData<AppNotification[]>>(listKey);
      const previousUnread = queries.getQueryData<number>(unreadKey);
      queries.setQueryData<InfiniteData<AppNotification[]>>(listKey, data => data && { ...data, pages: data.pages.map(page => page.map(row => ({ ...row, readAt: row.readAt ?? stamp }))) });
      queries.setQueryData<number>(unreadKey, 0);
      return { previousList, previousUnread };
    },
    onError: (_error, _variables, context) => {
      if (context?.previousList) queries.setQueryData(listKey, context.previousList);
      if (context?.previousUnread !== undefined) queries.setQueryData(unreadKey, context.previousUnread);
    },
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: unreadKey });
    },
  });

  const listProblem = markRead.isError ? errorMessage(markRead.error, t("Không thể mở thông báo."))
    : list.isError ? errorMessage(list.error, t("Không thể tải thông báo.")) : "";

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[var(--muted)]">{t("Những gì cần bạn biết")}</p>
          <h1 className="mt-1 text-4xl font-black tracking-[-.045em]">{t("Thông báo")}</h1>
        </div>
        <Link to="/me/settings" className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--soft)]"><Settings size={17} /> {t("Cài đặt thông báo đẩy")}</Link>
      </header>

      <PushStrip />

      <Card title={t("Trung tâm thông báo · {0} chưa đọc", unreadCount)}
        action={unreadCount > 0 ? <Button variant="ghost" disabled={readAll.isPending} onClick={() => readAll.mutate()}><Check size={16} /> {t("Đánh dấu đã đọc hết")}</Button> : undefined}>
        {readAll.isError && <p role="alert" className="mb-3 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger)]">{errorMessage(readAll.error, t("Chưa đánh dấu được. Hãy thử lại."))}</p>}
        {listProblem && <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] px-3 py-2 text-sm font-semibold text-[var(--danger)]"><span>{listProblem}</span> <Button variant="ghost" disabled={list.isFetching}
          onClick={() => void (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())}>{t("Thử lại")}</Button></div>}
        {list.isPending && <div role="status" aria-label={t("Đang tải thông báo…")} className="space-y-2">
          {[0, 1, 2, 3].map(index => <div key={index} className="flex items-start gap-3 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--surface)] p-3">
            <span aria-hidden className="skeleton size-11 shrink-0 rounded-[14px]" />
            <div className="min-w-0 flex-1 space-y-2 pt-0.5">
              <span aria-hidden className="skeleton block h-4 w-3/4 rounded-lg" />
              <span aria-hidden className="skeleton block h-3.5 w-1/2 rounded-lg" />
            </div>
          </div>)}
        </div>}
        {items.length ? (
          <div className="space-y-5">
            {([0, 1, 2] as const).map(day => {
              const part = buckets[day];
              if (!part.length) return null;
              return <section key={day} aria-labelledby={`inbox-day-${day}`}>
                <h3 id={`inbox-day-${day}`} className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{[t("Hôm nay"), t("Hôm qua"), t("Trước đó")][day]}</h3>
                <ul className="space-y-2">
                  {part.map(item => <InboxRow key={item.id} item={item} minute={minute} disabled={openingId === item.id} onOpen={openItem} opens={!!notificationTarget(item.actionPath, safePath)} />)}
                </ul>
              </section>;
            })}
          </div>
        ) : !list.isPending && !listProblem ? (
          <div className="py-12 text-center text-[var(--muted)]">
            <Bell className="mx-auto mb-2" />
            {t("Chưa có thông báo mới.")}
          </div>
        ) : null}
        {list.hasNextPage && <Button className="mt-3" variant="ghost" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? t("Đang tải…") : t("Xem thêm")}</Button>}
      </Card>
    </div>
  );
}
