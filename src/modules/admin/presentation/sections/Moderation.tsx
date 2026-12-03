import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BellRing, Flag, Image as ImageIcon, Megaphone, MicOff, Music, Pin, PinOff, Send, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import { Chip } from "../../../../kernel/ui/Chip";
import type { AdminFeedPost, PublicItem, PublicKind, Report, ReportState } from "../../domain/Admin";
import { adminKey, ConfirmButton, Empty, Failed, Loading, useAct, useAdmin, when } from "../parts";
import { Badge, Panel } from "../ui/kit";

type View = "reports" | "feed" | "message" | "wish" | "mutes";
const views: [View, string][] = [
  ["reports", t("Báo cáo")],
  ["feed", t("Bảng tin")],
  ["message", t("Kênh chung")],
  ["wish", t("Cây Điều Ước")],
  ["mutes", t("Đang tắt tiếng")],
];
const kindNames: Record<Report["kind"], string> = {
  message: t("Tin nhắn ở Kênh chung"),
  wish: t("Điều ước"),
  feed_post: t("Bài viết"),
};
const reasonNames: Record<string, string> = {
  spam: t("Spam hoặc quảng cáo"),
  harassment: t("Quấy rối hoặc bắt nạt"),
  inappropriate: t("Nội dung không phù hợp"),
  other: t("Lý do khác"),
};
const states: [ReportState, string][] = [
  ["open", t("Đang chờ")],
  ["removed", t("Đã gỡ")],
  ["dismissed", t("Đã bỏ qua")],
];
const muteChoices: [number, string][] = [
  [0, t("Không tắt tiếng")],
  [60, t("Tắt tiếng 1 giờ")],
  [1440, t("Tắt tiếng 24 giờ")],
  [10080, t("Tắt tiếng 7 ngày")],
];

/**
 * Unified Moderation Desk in /admin: reports with flexible mute duration, Feed posts (pin globally / remove),
 * Public Channel (post official announcement, pin/unpin, remove, mute), Wishing Tree, and active mutes.
 */
export default function Moderation() {
  const [view, setView] = useState<View>("reports");
  const { run, busy } = useAct();
  return <div className="admin-grid">
    <div role="group" aria-label={t("Loại nội dung")} className="admin-chips">
      {views.map(([value, label]) => <Chip key={value} pressed={view === value} onClick={() => setView(value)}>{label}</Chip>)}
    </div>
    {view === "reports" ? <Reports run={run} busy={busy} />
      : view === "feed" ? <RecentFeed run={run} busy={busy} />
      : view === "mutes" ? <Mutes run={run} busy={busy} />
      : <Recent kind={view} run={run} busy={busy} />}
  </div>;
}

type Act = { run(job: () => Promise<string>, done?: () => void): void; busy: boolean };

function Reports({ run, busy }: Act) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const [state, setState] = useState<ReportState>("open");
  const [muteMinutes, setMuteMinutes] = useState<Record<string, number>>({});
  const reports = useQuery({ queryKey: [...adminKey, "reports", state], queryFn: () => admin.reports(state) });
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  return <Panel title={t("Báo cáo vi phạm")} hint={t("Bài viết Bảng tin chỉ tới đây khi bị báo cáo; khoảnh khắc và điều ước riêng không bao giờ.")}>
    <div role="group" aria-label={t("Trạng thái báo cáo")} className="mb-3 flex flex-wrap gap-2">
      {states.map(([value, label]) => <Chip key={value} pressed={state === value} onClick={() => setState(value)}>{label}</Chip>)}
    </div>
    {reports.isError ? <Failed error={reports.error} /> : reports.isPending ? <Loading /> : !reports.data?.length
      ? <Empty>{state === "open" ? t("Không có báo cáo nào đang chờ.") : t("Chưa có báo cáo nào ở đây.")}</Empty>
      : <ul className="grid gap-3">{reports.data.map(item => {
        const key = `${item.kind}:${item.id}`;
        const chosenMute = muteMinutes[key] ?? 0;
        return <li key={key} className="admin-row block">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="danger"><Flag size={11} aria-hidden="true" />{t("{0} báo cáo", item.reports)}</Badge>
            <Badge>{kindNames[item.kind]}</Badge>
            <span className="text-[var(--a-muted)]">{when(item.lastAt)}</span>
          </div>
          <p className="mt-1.5 break-words font-semibold text-[var(--a-ink)]">“{item.excerpt || t("(không có chữ)")}”</p>
          <p className="mt-1 text-sm text-[var(--a-muted)]">
            {t("Người viết:")}{" "}
            {item.ownerId ? (
              <button type="button" onClick={() => openMember(item.ownerId!)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
                {item.ownerName || "—"}
              </button>
            ) : <b>{item.ownerName || "—"}</b>}
            {" · "}{item.reasons.map(reason => reasonNames[reason] ?? reason).join(", ")}{item.note ? ` · “${item.note}”` : ""}
          </p>
          {item.mutedUntil && <p className="mt-1 text-xs font-semibold text-[var(--danger)]">{t("Đang bị tắt tiếng tới {0}", when(item.mutedUntil))}</p>}
          {state === "open" && <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-[var(--a-muted)]">
              <span>{t("Tắt tiếng Kênh chung")}</span>
              <select className="field !min-h-11 !w-auto !py-1.5 text-sm" value={chosenMute}
                aria-label={t("Thời hạn tắt tiếng người viết ở Kênh chung")}
                onChange={event => setMuteMinutes({ ...muteMinutes, [key]: Number(event.target.value) })}>
                {muteChoices.map(([mins, label]) => <option key={mins} value={mins}>{label}</option>)}
              </select>
            </label>
            <Button variant="danger" disabled={busy} onClick={() => run(async () => { await admin.resolve(item.kind, item.id, "remove", chosenMute); return t("Đã gỡ nội dung."); })}>{t("Gỡ nội dung")}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await admin.resolve(item.kind, item.id, "dismiss", chosenMute); return t("Đã bỏ qua báo cáo."); })}>{t("Bỏ qua")}</Button>
          </div>}
        </li>;
      })}</ul>}
  </Panel>;
}

function RecentFeed({ run, busy }: Act) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });
  const posts = useInfiniteQuery({
    queryKey: [...adminKey, "recent-feed"],
    queryFn: ({ pageParam }) => admin.recentFeedPosts(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: AdminFeedPost[]) => last.length >= 30 ? last.at(-1)!.createdAt : undefined,
  });
  const items = posts.data?.pages.flat() ?? [];

  return <Panel
    title={t("Bài viết mới trên Bảng tin")}
    hint={t("Ghim bài viết nổi bật cho tất cả thành viên (tối đa 3 bài) hoặc gỡ bài vi phạm ngay tại đây.")}
  >
    {posts.isError ? <Failed error={posts.error} /> : posts.isPending ? <Loading className="h-48" /> : items.length === 0 ? <Empty>{t("Chưa có bài viết nào.")}</Empty> : (
      <ul className="grid gap-2.5">{items.map(post => (
        <li key={post.id} className="admin-row">
          <Avatar name={post.authorName || "?"} src={post.authorAvatar} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <button type="button" onClick={() => openMember(post.authorId)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
                {post.authorName}
              </button>
              <span className="text-[var(--a-muted)]">{when(post.createdAt)}</span>
              {post.pinnedEveryone && <Badge tone="info"><Pin size={11} aria-hidden="true" />{t("Ghim chung")}</Badge>}
              {post.hasPhoto && <Badge><ImageIcon size={12} aria-hidden="true" />{t("Ảnh")}</Badge>}
              {post.musicTitle && <Badge><Music size={12} aria-hidden="true" />{post.musicTitle}</Badge>}
              {post.reports > 0 && <Badge tone="danger"><Flag size={12} aria-hidden="true" />{t("{0} báo cáo", post.reports)}</Badge>}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words">{post.body || t("(không có chữ)")}</p>
            <p className="mt-1 font-mono text-xs text-[var(--a-muted)]">{t("{0} cảm xúc · {1} bình luận", post.reactions, post.comments)}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <ConfirmButton
                label={post.pinnedEveryone ? t("Bỏ ghim chung") : t("Ghim cho mọi người")}
                icon={post.pinnedEveryone ? <PinOff size={15} aria-hidden="true" /> : <Megaphone size={15} aria-hidden="true" />}
                variant="secondary"
                busy={busy}
                reason
                title={post.pinnedEveryone ? t("Bỏ ghim chung bài viết này?") : t("Ghim bài viết cho mọi người?")}
                description={post.pinnedEveryone ? t("Bài viết không còn ghim nổi bật ở đầu Bảng tin.") : t("Bài viết sẽ hiển thị nổi bật trên đầu Bảng tin của tất cả thành viên.")}
                confirm={post.pinnedEveryone ? t("Bỏ ghim chung") : t("Ghim cho mọi người")}
                onConfirm={reason => run(async () => {
                  await admin.pinContent("feed_post", post.id, !post.pinnedEveryone, reason);
                  return post.pinnedEveryone ? t("Đã bỏ ghim chung bài viết.") : t("Đã ghim bài viết cho mọi người.");
                })}
              />
              <ConfirmButton
                label={t("Gỡ bài viết")}
                icon={<Trash2 size={15} aria-hidden="true" />}
                variant="danger"
                busy={busy}
                reason
                title={t("Gỡ bài của {0}?", post.authorName)}
                description={t("Bài viết biến mất với mọi người và tác giả được báo là admin đã gỡ nó.")}
                confirm={t("Gỡ bài viết")}
                onConfirm={reason => run(async () => {
                  await admin.remove("feed_post", post.id, reason);
                  return t("Đã gỡ bài viết.");
                })}
              />
            </div>
          </div>
        </li>
      ))}</ul>
    )}
    {posts.hasNextPage && <Button variant="ghost" className="mt-3" disabled={posts.isFetchingNextPage} onClick={() => void posts.fetchNextPage()}>{t("Xem thêm")}</Button>}
  </Panel>;
}

function PublicChannelComposer({ run, busy }: Act) {
  const admin = useAdmin();
  const [body, setBody] = useState("");
  const [pin, setPin] = useState(true);
  const [reason, setReason] = useState("");
  const ready = body.trim().length >= 2 && !busy;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    run(async () => {
      await admin.postPublicMessage(body.trim(), pin, reason.trim());
      return pin ? t("Đã đăng và ghim thông báo ở Kênh chung.") : t("Đã đăng tin nhắn vào Kênh chung.");
    }, () => { setBody(""); setReason(""); });
  };

  return <Panel
    title={t("Đăng thông báo vào Kênh chung")}
    hint={t("Gửi thông báo chính thức từ /admin và tùy chọn ghim ngay lên đầu Kênh chung (tự động ghi nhật ký).")}
  >
    <form onSubmit={submit} className="grid gap-3">
      <label className="grid gap-1 text-sm font-semibold">
        {t("Nội dung thông báo")}
        <textarea className="field min-h-20" maxLength={2000} value={body} onChange={event => setBody(event.target.value)}
          placeholder={t("Nhập nội quy, lịch hoạt động hoặc thông báo gửi cả Kênh chung…")} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="size-5 accent-[var(--chart-1)]" checked={pin} onChange={event => setPin(event.target.checked)} />
          {t("Ghim ngay lên đầu Kênh chung")}
        </label>
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <input aria-label={t("Lý do (tùy chọn)")} className="field min-w-[12rem] max-w-xs" maxLength={200}
            value={reason} onChange={event => setReason(event.target.value)} placeholder={t("Lý do ghi nhật ký (tùy chọn)")} />
          <Button type="submit" disabled={!ready}><Send size={15} aria-hidden="true" />{t("Đăng vào Kênh chung")}</Button>
        </div>
      </div>
    </form>
  </Panel>;
}

function Recent({ kind, run, busy }: Act & { kind: PublicKind }) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });
  const pins = useQuery({ queryKey: [...adminKey, "pins"], queryFn: () => admin.pins(), enabled: kind === "message" });
  const pinnedIds = new Set((pins.data ?? []).filter(p => p.kind === "channel_message").map(p => p.id));

  const lines = useInfiniteQuery({
    queryKey: [...adminKey, "recent", kind],
    queryFn: ({ pageParam }) => admin.recent(kind, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: PublicItem[]) => last.length >= 40 ? last.at(-1)!.createdAt : undefined,
  });
  const items = lines.data?.pages.flat() ?? [];
  const title = kind === "message" ? t("Tin mới ở Kênh chung") : t("Điều ước mới trên cây");

  return <>
    {kind === "message" && <PublicChannelComposer run={run} busy={busy} />}
    <Panel title={title}>
      {lines.isError ? <Failed error={lines.error} /> : lines.isPending ? <Loading className="h-48" /> : items.length === 0 ? <Empty>{t("Chưa có gì.")}</Empty> :
        <ul className="grid gap-2">{items.map(item => {
          const isPinned = kind === "message" && pinnedIds.has(item.id);
          return <li key={item.id} className="admin-row">
            <Avatar name={item.authorName || "?"} src={item.authorAvatar} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <button type="button" onClick={() => openMember(item.authorId)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
                  {item.authorName}
                </button>
                <span className="text-[var(--a-muted)]">{when(item.createdAt)}</span>
                {isPinned && <Badge tone="info"><Pin size={11} aria-hidden="true" />{t("Đang ghim")}</Badge>}
                {item.anonymous && <Badge>{t("Ẩn danh với mọi người")}</Badge>}
                {kind === "message" && item.detail === "photo" && <Badge><ImageIcon size={12} aria-hidden="true" />{t("Ảnh")}</Badge>}
                {item.reports > 0 && <Badge tone="danger"><Flag size={12} aria-hidden="true" />{t("{0} báo cáo", item.reports)}</Badge>}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words">{item.body || t("(không có chữ)")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {kind === "message" && (
                  <ConfirmButton
                    label={isPinned ? t("Bỏ ghim") : t("Ghim tin nhắn")}
                    icon={isPinned ? <PinOff size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />}
                    variant="secondary"
                    busy={busy}
                    reason
                    title={isPinned ? t("Bỏ ghim tin nhắn này?") : t("Ghim tin nhắn ở Kênh chung?")}
                    description={isPinned ? t("Tin nhắn không còn hiển thị ở thanh ghim đầu Kênh chung.") : t("Tin nhắn sẽ xuất hiện nổi bật ở đầu Kênh chung cho mọi thành viên.")}
                    confirm={isPinned ? t("Bỏ ghim") : t("Ghim tin nhắn")}
                    onConfirm={reason => run(async () => {
                      await admin.pinContent("channel_message", item.id, !isPinned, reason);
                      return isPinned ? t("Đã bỏ ghim tin nhắn.") : t("Đã ghim tin nhắn ở Kênh chung.");
                    })}
                  />
                )}
                <ConfirmButton label={t("Gỡ")} icon={<Trash2 size={16} aria-hidden="true" />} variant="danger" busy={busy} reason
                  title={kind === "message" ? t("Gỡ tin nhắn này?") : t("Gỡ điều ước này?")}
                  description={kind === "message" ? t("Tin nhắn biến khỏi Kênh chung và khỏi thông báo của mọi người.") : t("Điều ước biến khỏi cây.")}
                  confirm={t("Gỡ")} onConfirm={reason => run(async () => { await admin.remove(kind, item.id, reason); return kind === "message" ? t("Đã gỡ tin nhắn.") : t("Đã gỡ điều ước."); })} />
                {kind === "message" && <ConfirmButton label={t("Tắt tiếng 24 giờ")} icon={<MicOff size={16} aria-hidden="true" />} busy={busy} reason
                  title={t("Tắt tiếng {0}?", item.authorName)} description={t("Người này vẫn đọc được Kênh chung nhưng không gửi được tin cho tới khi hết hạn.")}
                  confirm={t("Tắt tiếng 24 giờ")} onConfirm={reason => run(async () => { await admin.mute(item.authorId, 1440, reason); return t("Đã tắt tiếng ở Kênh chung."); })} />}
              </div>
            </div>
          </li>;
        })}</ul>}
      {lines.hasNextPage && <Button variant="ghost" className="mt-3" disabled={lines.isFetchingNextPage} onClick={() => void lines.fetchNextPage()}>{t("Xem thêm")}</Button>}
    </Panel>
  </>;
}

function Mutes({ run, busy }: Act) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });
  const mutes = useQuery({ queryKey: [...adminKey, "mutes"], queryFn: () => admin.mutes() });
  return <Panel title={t("Đang tắt tiếng ở Kênh chung")}>
    {mutes.isError ? <Failed error={mutes.error} /> : mutes.isPending ? <Loading /> : !mutes.data?.length ? <Empty>{t("Không ai đang bị tắt tiếng.")}</Empty> :
      <ul className="grid gap-2">{mutes.data.map(mute => <li key={mute.userId} className="admin-row items-center">
        <Avatar name={mute.name || "?"} src={mute.avatarUrl} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
        <div className="min-w-0 flex-1 text-sm">
          <p>
            <button type="button" onClick={() => openMember(mute.userId)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
              {mute.name}
            </button>
            {mute.username && <span className="font-mono text-xs text-[var(--a-muted)]"> @{mute.username}</span>}
          </p>
          <p className="text-[var(--a-muted)]">{t("Tới {0}", when(mute.mutedUntil))}{mute.reason ? ` · ${mute.reason}` : ""}{mute.mutedBy ? ` · ${t("bởi {0}", mute.mutedBy)}` : ""}</p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await admin.mute(mute.userId, 0, ""); return t("Đã bỏ tắt tiếng."); })}><BellRing size={16} aria-hidden="true" />{t("Bỏ tắt tiếng")}</Button>
      </li>)}</ul>}
  </Panel>;
}
