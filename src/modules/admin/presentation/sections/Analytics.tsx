import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { features, percent, type Feature, type Period } from "../../domain/Admin";
import { adminKey, dayLabel, Empty, Failed, Loading, useAdmin } from "../parts";
import { CohortTable, formatNumber, FunnelChart, HBars, Heatmap } from "../ui/charts";
import { DataTable } from "../ui/DataTable";
import { Badge, CsvButton, Panel } from "../ui/kit";

const featureNames: Record<Feature, string> = {
  mode: t("Bật mode"), moments: t("Khoảnh khắc"), chat: t("Nhắn riêng và nhóm"), channel: t("Kênh chung"), feed: t("Đăng bài Bảng tin"),
  reactions: t("Cảm xúc và bình luận"), meditation: t("Thiền và tập trung"), wishes: t("Treo điều ước"), calendar: t("Lịch"), groups: t("Vào nhóm"), games: t("Board game"),
};
const categoryNames: Record<string, string> = {
  chat_message: t("Tin nhắn"), chat_mention: t("Được nhắc tên"), public_chat: t("Kênh chung"), moment: t("Ảnh mới của bạn bè"), feed_post: t("Bạn bè đăng bài"),
  feed_comment: t("Bình luận"), moment_reaction: t("Cảm xúc vào ảnh"), feed_reaction: t("Cảm xúc vào bài"), friend_request: t("Kết bạn"), friend_mode: t("Bạn bè bật mode"),
  group: t("Nhóm"), weekly_recap: t("Tuần qua"), challenge: t("Thử thách"), announcement: t("Thông báo từ Gnouht"), admin_report: t("Báo cáo (admin)"),
  upcoming_event: t("Sắp diễn ra"), event_shared: t("Sự kiện được chia sẻ"), event_changed: t("Sự kiện thay đổi"), personal_reminder: t("Nhắc việc"),
};
const share = (part: number, whole: number) => { const value = percent(part, whole); return value === null ? "—" : `${Math.round(value)}%`; };

/** Deep product analytics: Funnel with drop-off highlight, weekly cohorts, feature adoption, 7×24 peak heatmap, top members & invites. */
export default function Analytics({ days }: { days: Period }) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const analysis = useQuery({ queryKey: [...adminKey, "analytics", days], queryFn: () => admin.analytics(days), placeholderData: previous => previous });
  const cohorts = useQuery({ queryKey: [...adminKey, "cohorts"], queryFn: () => admin.cohorts(8) });
  if (analysis.isError) return <Failed error={analysis.error} />;
  if (!analysis.data) return <Loading className="h-96" />;

  const data = analysis.data;
  const funnel = data.funnel;
  const steps: [keyof typeof funnel, string][] = [
    ["joined", t("Đăng ký")], ["username", t("Đặt @username")], ["avatar", t("Có ảnh đại diện")], ["friend", t("Có ít nhất một bạn")],
    ["made", t("Đăng hoặc nhắn lần đầu")], ["push", t("Bật thông báo đẩy")], ["returned", t("Quay lại sau ngày đầu")], ["active7", t("Còn dùng trong 7 ngày qua")],
  ];
  const reach = features.map(feature => ({ feature, users: data.reach[feature] ?? 0 })).sort((a, b) => b.users - a.users);
  const friendRows: [keyof typeof data.friends, string][] = [["none", t("Chưa có bạn")], ["few", t("1–2 bạn")], ["some", t("3–5 bạn")], ["many", t("6–10 bạn")], ["lots", t("Hơn 10 bạn")]];
  const open = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  return <div className="admin-grid">
    <Panel className="span-6" title={t("Phễu kích hoạt")} hint={t("{0} người đăng ký trong {1} ngày qua · tự động đánh dấu bước rớt mạnh nhất", funnel.joined, days)}
      actions={<CsvButton name={`pheu-${days}-ngay`} what={t("Phễu kích hoạt")} rows={() => [[t("Bước"), t("Số người"), t("Tỷ lệ")], ...steps.map(([key, label]) => [label, funnel[key], share(funnel[key], funnel.joined)])]} />}>
      {funnel.joined === 0 ? <Empty>{t("Chưa có ai đăng ký trong kỳ này.")}</Empty>
        : <FunnelChart label={t("Phễu kích hoạt")} steps={steps.map(([key, label]) => ({ key, label, value: funnel[key] }))} />}
    </Panel>

    <Panel className="span-6" title={t("Giữ chân theo tuần tham gia")}
      hint={cohorts.data?.known ? t("Phần trăm người mới mở app trong từng tuần sau đó · đếm từ {0}", dayLabel(cohorts.data.known)) : t("Phần trăm người mới mở app trong từng tuần sau đó")}
      actions={cohorts.data && <CsvButton name="giu-chan-theo-tuan" what={t("Giữ chân theo tuần tham gia")}
        rows={() => [[t("Tuần tham gia"), t("Người mới"), ...cohorts.data!.cohorts[0]!.weeks.map((_, week) => t("Tuần {0}", week))],
          ...cohorts.data!.cohorts.map(cohort => [cohort.start, cohort.size, ...cohort.weeks])]} />}>
      {cohorts.isError ? <Failed error={cohorts.error} /> : !cohorts.data ? <Loading className="h-48" />
        : <CohortTable label={t("Giữ chân theo tuần tham gia")} cohorts={cohorts.data.cohorts} />}
    </Panel>

    <Panel className="span-6" title={t("Tính năng được dùng")} hint={t("Trên {0} người mở app trong kỳ", data.active)}
      actions={<CsvButton name={`tinh-nang-${days}-ngay`} what={t("Tính năng được dùng")} rows={() => [[t("Tính năng"), t("Số người"), t("Tỷ lệ")], ...reach.map(row => [featureNames[row.feature], row.users, share(row.users, data.active)])]} />}>
      <HBars label={t("Tính năng được dùng")} max={Math.max(1, data.active)} rows={reach.map(row => ({ key: row.feature, label: featureNames[row.feature], value: row.users, note: share(row.users, data.active) }))} />
    </Panel>

    <Panel className="span-6" title={t("Giờ cao điểm")} hint={t("Hành động theo thứ và giờ, giờ Việt Nam")}>
      <Heatmap label={t("Hành động theo thứ và giờ")} cells={data.hours} />
    </Panel>

    <Panel className="span-5" title={t("Mạng lưới bạn bè")}
      hint={t("Người mở app trong kỳ · trung bình {0} bạn · {1} nhóm, cỡ giữa {2} người", data.friends.average === null ? "—" : formatNumber(data.friends.average), data.friends.groups,
        data.friends.groupMedian === null ? "—" : formatNumber(data.friends.groupMedian))}>
      <HBars label={t("Số bạn của mỗi người")} rows={friendRows.map(([key, label]) => ({ key, label, value: data.friends[key] as number, note: share(data.friends[key] as number, data.active) }))} />
    </Panel>

    <Panel className="span-7" title={t("Thông báo theo loại")} hint={t("Tin nhắn và ảnh rời hộp thư khi đã xem, nên tỷ lệ đọc của chúng thấp hơn thực tế.")}
      actions={<CsvButton name={`thong-bao-${days}-ngay`} what={t("Thông báo theo loại")}
        rows={() => [[t("Loại"), t("Trong hộp thư"), t("Đã đọc"), t("Đã đẩy"), t("Lỗi"), t("Người tắt")], ...data.notifications.map(row => [categoryNames[row.category] ?? row.category, row.inbox, row.read, row.pushed, row.failed, row.turnedOff])]} />}>
      {data.notifications.length === 0 ? <Empty>{t("Chưa có thông báo nào trong kỳ.")}</Empty>
        : <DataTable label={t("Thông báo theo loại")} rows={data.notifications} rowKey={row => row.category} columns={[
          { key: "category", label: t("Loại"), cell: row => <b>{categoryNames[row.category] ?? row.category}</b> },
          { key: "inbox", label: t("Trong hộp thư"), align: "end", cell: row => formatNumber(row.inbox) },
          { key: "read", label: t("Đã đọc"), align: "end", cell: row => share(row.read, row.inbox) },
          { key: "pushed", label: t("Đã đẩy"), align: "end", cell: row => formatNumber(row.pushed) },
          { key: "failed", label: t("Lỗi"), align: "end", cell: row => row.failed ? <span className="font-bold text-[var(--danger)]">{formatNumber(row.failed)}</span> : "0" },
          { key: "off", label: t("Người tắt"), align: "end", cell: row => formatNumber(row.turnedOff) },
        ]} />}
    </Panel>

    <Panel className="span-8" title={t("Thành viên tích cực nhất")} hint={t("Ảnh, tin nhắn, bài, bình luận, cảm xúc, điều ước, sự kiện và ván bài trong kỳ; bấm dòng để mở hồ sơ.")}
      actions={<CsvButton name={`tich-cuc-${days}-ngay`} what={t("Thành viên tích cực nhất")}
        rows={() => [[t("Thành viên"), "@username", t("Hành động"), t("Khoảnh khắc"), t("Tin nhắn"), t("Bài viết"), t("Phút thiền")], ...data.top.map(row => [row.name, row.username, row.actions, row.moments, row.messages, row.posts, row.minutes])]} />}>
      {data.top.length === 0 ? <Empty>{t("Chưa có ai hoạt động trong kỳ.")}</Empty>
        : <DataTable label={t("Thành viên tích cực nhất")} rows={data.top} rowKey={row => row.id} onOpen={row => open(row.id)} openLabel={row => t("Mở {0}", row.name)} columns={[
          { key: "name", label: t("Thành viên"), cell: row => {
            const rank = data.top.indexOf(row) + 1;
            return <>
              <span aria-hidden="true" className="relative">
                <Avatar name={row.name || "?"} src={row.avatarUrl} className="size-8 bg-[var(--a-ink)] text-xs font-black text-[var(--a-panel)]" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <b className="truncate">{row.name}</b>
                  {rank <= 3 && <Badge tone={rank === 1 ? "warn" : "info"}>#{rank}</Badge>}
                </span>
                {row.username && <span className="block text-xs text-[var(--a-muted)]">@{row.username}</span>}
              </span>
            </>;
          } },
          { key: "actions", label: t("Hành động"), align: "end", cell: row => <b>{formatNumber(row.actions)}</b> },
          { key: "moments", label: t("Khoảnh khắc"), align: "end", wide: true, cell: row => formatNumber(row.moments) },
          { key: "messages", label: t("Tin nhắn"), align: "end", wide: true, cell: row => formatNumber(row.messages) },
          { key: "posts", label: t("Bài viết"), align: "end", wide: true, cell: row => formatNumber(row.posts) },
          { key: "minutes", label: t("Phút thiền"), align: "end", cell: row => formatNumber(row.minutes) },
        ]} />}
    </Panel>

    <Panel className="span-4" title={t("Lời mời")} hint={data.invites.since ? t("Đếm từ {0}", dayLabel(data.invites.since)) : t("Bắt đầu đếm từ hôm nay.")}>
      <div className="grid grid-cols-3 gap-2">
        <div className="admin-stat"><p className="admin-kpi-label">{t("Link kết bạn")}</p><p className="admin-stat-value">{formatNumber(data.invites.friend)}</p></div>
        <div className="admin-stat"><p className="admin-kpi-label">{t("Link nhóm")}</p><p className="admin-stat-value">{formatNumber(data.invites.group)}</p></div>
        <div className="admin-stat"><p className="admin-kpi-label">{t("Người mới qua link")}</p><p className="admin-stat-value">{formatNumber(data.invites.newcomers)}</p></div>
      </div>
      {data.invites.inviters.length > 0 && <ol className="mt-3 grid gap-1 text-sm">{data.invites.inviters.map(inviter =>
        <li key={inviter.id}><button type="button" onClick={() => open(inviter.id)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-2.5 hover:bg-[var(--a-hover)]">
          <span className="truncate font-semibold">{inviter.name}</span><span className="font-mono text-xs text-[var(--a-muted)]">{t("{0} lượt", inviter.n)}</span>
        </button></li>)}</ol>}
    </Panel>
  </div>;
}
