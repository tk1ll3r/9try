import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BellRing, Flag, Image as ImageIcon, MicOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { Chip } from "../../../../kernel/ui/Chip";
import type { PublicItem, PublicKind, Report, ReportState } from "../../domain/Admin";
import { adminKey, ConfirmButton, Empty, Failed, Loading, useAct, useAdmin, when } from "../parts";

type View = "reports" | "message" | "wish" | "mutes";
const views: [View, string][] = [["reports", t("Báo cáo")], ["message", t("Kênh chung")], ["wish", t("Cây Điều Ước")], ["mutes", t("Đang tắt tiếng")]];
const kindNames: Record<Report["kind"], string> = { message: t("Tin nhắn ở Kênh chung"), wish: t("Điều ước"), feed_post: t("Bài viết") };
const reasonNames: Record<string, string> = { spam: t("Spam hoặc quảng cáo"), harassment: t("Quấy rối hoặc bắt nạt"), inappropriate: t("Nội dung không phù hợp"), other: t("Lý do khác") };
const states: [ReportState, string][] = [["open", t("Đang chờ")], ["removed", t("Đã gỡ")], ["dismissed", t("Đã bỏ qua")]];

/**
 * What is written where everyone reads, and what people reported. Feed posts are for friends: they come here only
 * when reported. Moments and private wishes never do.
 */
export default function Content() {
  const [view, setView] = useState<View>("reports");
  const { run, busy, notice } = useAct();
  return <div className="space-y-4">
    <div role="group" aria-label={t("Loại nội dung")} className="flex gap-2 overflow-x-auto pb-1">
      {views.map(([value, label]) => <Chip key={value} pressed={view === value} onClick={() => setView(value)}>{label}</Chip>)}
    </div>
    {notice}
    {view === "reports" ? <Reports run={run} busy={busy} /> : view === "mutes" ? <Mutes run={run} busy={busy} /> : <Recent kind={view} run={run} busy={busy} />}
  </div>;
}

type Act = { run(job: () => Promise<string>): void; busy: boolean };

function Reports({ run, busy }: Act) {
  const admin = useAdmin();
  const [state, setState] = useState<ReportState>("open");
  const [muteWriter, setMuteWriter] = useState<Record<string, boolean>>({});
  const reports = useQuery({ queryKey: [...adminKey, "reports", state], queryFn: () => admin.reports(state) });
  return <Card title={t("Báo cáo vi phạm")} action={<Flag size={18} aria-hidden="true" className="text-[var(--muted)]" />}>
    <div role="group" aria-label={t("Trạng thái báo cáo")} className="mb-3 flex flex-wrap gap-2">
      {states.map(([value, label]) => <Chip key={value} pressed={state === value} onClick={() => setState(value)}>{label}</Chip>)}
    </div>
    {reports.isError ? <Failed error={reports.error} /> : reports.isPending ? <Loading /> : !reports.data?.length
      ? <Empty>{state === "open" ? t("Không có báo cáo nào đang chờ.") : t("Chưa có báo cáo nào ở đây.")}</Empty>
      : <ul className="grid gap-3">{reports.data.map(item => {
        const key = `${item.kind}:${item.id}`;
        return <li key={key} className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{kindNames[item.kind]} · {t("{0} báo cáo", item.reports)} · {when(item.lastAt)}</p>
          <p className="mt-1 break-words font-semibold">“{item.excerpt || t("(không có chữ)")}”</p>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("Người viết: {0}", item.ownerName || "—")} · {item.reasons.map(reason => reasonNames[reason] ?? reason).join(", ")}{item.note ? ` · “${item.note}”` : ""}</p>
          {item.mutedUntil && <p className="mt-1 text-xs font-semibold text-[var(--danger)]">{t("Đang bị tắt tiếng tới {0}", when(item.mutedUntil))}</p>}
          {state === "open" && <>
            <label className="mt-2 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={!!muteWriter[key]} onChange={event => setMuteWriter({ ...muteWriter, [key]: event.target.checked })} /> {t("Tắt tiếng người viết ở Kênh chung 24 giờ")}</label>
            <div className="mt-1 flex flex-wrap gap-2">
              <Button variant="danger" disabled={busy} onClick={() => run(async () => { await admin.resolve(item.kind, item.id, "remove", muteWriter[key] ? 1440 : 0); return t("Đã gỡ nội dung."); })}>{t("Gỡ nội dung")}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await admin.resolve(item.kind, item.id, "dismiss", muteWriter[key] ? 1440 : 0); return t("Đã bỏ qua báo cáo."); })}>{t("Bỏ qua")}</Button>
            </div>
          </>}
        </li>;
      })}</ul>}
  </Card>;
}

function Recent({ kind, run, busy }: Act & { kind: PublicKind }) {
  const admin = useAdmin();
  const lines = useInfiniteQuery({
    queryKey: [...adminKey, "recent", kind],
    queryFn: ({ pageParam }) => admin.recent(kind, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: PublicItem[]) => last.length >= 40 ? last.at(-1)!.createdAt : undefined,
  });
  const items = lines.data?.pages.flat() ?? [];
  const title = kind === "message" ? t("Tin mới ở Kênh chung") : t("Điều ước mới trên cây");
  return <Card title={title}>
    {lines.isError ? <Failed error={lines.error} /> : lines.isPending ? <Loading className="h-48" /> : items.length === 0 ? <Empty>{t("Chưa có gì.")}</Empty> :
      <ul className="grid gap-2">{items.map(item => <li key={item.id} className="admin-row">
        <Avatar name={item.authorName || "?"} src={item.authorAvatar} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <b>{item.authorName}</b>
            <span className="text-[var(--muted)]">{when(item.createdAt)}</span>
            {item.anonymous && <span className="admin-badge">{t("Ẩn danh với mọi người")}</span>}
            {kind === "message" && item.detail === "photo" && <span className="admin-badge"><ImageIcon size={12} aria-hidden="true" />{t("Ảnh")}</span>}
            {item.reports > 0 && <span className="admin-badge" data-tone="danger"><Flag size={12} aria-hidden="true" />{t("{0} báo cáo", item.reports)}</span>}
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words">{item.body || t("(không có chữ)")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <ConfirmButton label={t("Gỡ")} icon={<Trash2 size={16} aria-hidden="true" />} variant="danger" busy={busy} reason
              title={kind === "message" ? t("Gỡ tin nhắn này?") : t("Gỡ điều ước này?")}
              description={kind === "message" ? t("Tin nhắn biến khỏi Kênh chung và khỏi thông báo của mọi người.") : t("Điều ước biến khỏi cây.")}
              confirm={t("Gỡ")} onConfirm={reason => run(async () => { await admin.remove(kind, item.id, reason); return kind === "message" ? t("Đã gỡ tin nhắn.") : t("Đã gỡ điều ước."); })} />
            {kind === "message" && <ConfirmButton label={t("Tắt tiếng 24 giờ")} icon={<MicOff size={16} aria-hidden="true" />} busy={busy} reason
              title={t("Tắt tiếng {0}?", item.authorName)} description={t("Người này vẫn đọc được Kênh chung nhưng không gửi được tin cho tới khi hết hạn.")}
              confirm={t("Tắt tiếng 24 giờ")} onConfirm={reason => run(async () => { await admin.mute(item.authorId, 1440, reason); return t("Đã tắt tiếng ở Kênh chung."); })} />}
          </div>
        </div>
      </li>)}</ul>}
    {lines.hasNextPage && <Button variant="ghost" className="mt-3" disabled={lines.isFetchingNextPage} onClick={() => void lines.fetchNextPage()}>{t("Xem thêm")}</Button>}
  </Card>;
}

function Mutes({ run, busy }: Act) {
  const admin = useAdmin();
  const mutes = useQuery({ queryKey: [...adminKey, "mutes"], queryFn: () => admin.mutes() });
  return <Card title={t("Đang tắt tiếng ở Kênh chung")}>
    {mutes.isError ? <Failed error={mutes.error} /> : mutes.isPending ? <Loading /> : !mutes.data?.length ? <Empty>{t("Không ai đang bị tắt tiếng.")}</Empty> :
      <ul className="grid gap-2">{mutes.data.map(mute => <li key={mute.userId} className="admin-row items-center">
        <Avatar name={mute.name || "?"} src={mute.avatarUrl} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
        <div className="min-w-0 flex-1 text-sm">
          <p><b>{mute.name}</b>{mute.username && <span className="text-[var(--muted)]"> @{mute.username}</span>}</p>
          <p className="text-[var(--muted)]">{t("Tới {0}", when(mute.mutedUntil))}{mute.reason ? ` · ${mute.reason}` : ""}{mute.mutedBy ? ` · ${t("bởi {0}", mute.mutedBy)}` : ""}</p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await admin.mute(mute.userId, 0, ""); return t("Đã bỏ tắt tiếng."); })}><BellRing size={16} aria-hidden="true" />{t("Bỏ tắt tiếng")}</Button>
      </li>)}</ul>}
  </Card>;
}
