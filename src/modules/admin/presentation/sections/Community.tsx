import { useQuery } from "@tanstack/react-query";
import { Archive, ArchiveRestore, MessageSquare, Pin, PinOff, Search, Users } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Avatar } from "../../../../kernel/ui/Avatar";
import { Chip } from "../../../../kernel/ui/Chip";
import type { GroupFilter, PinKind } from "../../domain/Admin";
import { adminKey, ConfirmButton, Empty, Failed, Loading, number, useAct, useAdmin, when } from "../parts";
import { Badge, Panel } from "../ui/kit";

type Tab = "groups" | "pins";

const groupFilters: [GroupFilter, string][] = [
  ["active", t("Đang hoạt động")],
  ["empty", t("Nhóm trống (≤ 1)")],
  ["archived", t("Đã lưu trữ")],
  ["all", t("Tất cả")],
];

const pinKindLabel: Record<PinKind, string> = {
  feed_post: t("Bài viết Bảng tin"),
  channel_message: t("Tin nhắn Kênh chung"),
};

/** Community Oversight: inspect and archive/restore groups, and audit/unpin globally pinned posts & channel messages. */
export default function Community() {
  const [tab, setTab] = useState<Tab>("groups");
  const { run, busy } = useAct();

  return <div className="admin-grid">
    <div role="group" aria-label={t("Mục cộng đồng")} className="admin-chips">
      <Chip pressed={tab === "groups"} onClick={() => setTab("groups")}>{t("Nhóm cộng đồng")}</Chip>
      <Chip pressed={tab === "pins"} onClick={() => setTab("pins")}>{t("Nội dung đang ghim")}</Chip>
    </div>
    {tab === "groups" ? <GroupsPanel run={run} busy={busy} /> : <PinsPanel run={run} busy={busy} />}
  </div>;
}

type Act = { run(job: () => Promise<string>, done?: () => void): void; busy: boolean };

function GroupsPanel({ run, busy }: Act) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<GroupFilter>("active");
  const groups = useQuery({ queryKey: [...adminKey, "groups", query.trim(), filter], queryFn: () => admin.groups(query.trim(), filter) });
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  return <Panel
    title={t("Quản lý Nhóm")}
    hint={t("Xem thống kê hoạt động của các nhóm, phát hiện nhóm trống và lưu trữ hoặc khôi phục nhóm khi cần.")}
  >
    <div className="admin-toolbar">
      <label className="relative flex-1 min-w-[14rem]">
        <span className="sr-only">{t("Tìm theo tên nhóm hoặc trưởng nhóm")}</span>
        <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--a-muted)]" />
        <input type="search" className="field pl-9" placeholder={t("Tìm theo tên nhóm hoặc trưởng nhóm…")}
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <div role="group" aria-label={t("Lọc nhóm")} className="admin-chips">
        {groupFilters.map(([value, label]) => (
          <Chip key={value} pressed={filter === value} onClick={() => setFilter(value)}>{label}</Chip>
        ))}
      </div>
    </div>

    <div className="mt-4">
      {groups.isError ? <Failed error={groups.error} /> : groups.isPending ? <Loading className="h-48" /> : !groups.data?.length ? (
        <Empty>{t("Không có nhóm nào khớp bộ lọc.")}</Empty>
      ) : (
        <ul className="grid gap-3">
          {groups.data.map(group => (
            <li key={group.id} className="admin-row">
              <Avatar name={group.name || "?"} src={group.avatarUrl} className="size-11 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-bold text-[var(--a-ink)]">{group.name}</p>
                  {group.archivedAt ? <Badge tone="warn">{t("Đã lưu trữ")}</Badge> : <Badge tone="ok">{t("Hoạt động")}</Badge>}
                  {group.badgeTier && group.badgeTier !== "none" && <Badge tone="info">{group.badgeTier}</Badge>}
                </div>
                {group.description && <p className="mt-1 line-clamp-2 text-xs text-[var(--a-muted)]">{group.description}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--a-muted)]">
                  <span>
                    {t("Trưởng nhóm:")}{" "}
                    <button type="button" onClick={() => openMember(group.ownerId)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
                      {group.ownerName}
                    </button>
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono"><Users size={13} aria-hidden="true" />{t("{0} thành viên", number(group.memberCount))}</span>
                  <span className="inline-flex items-center gap-1 font-mono"><MessageSquare size={13} aria-hidden="true" />{t("{0} tin nhắn · {1} khoảnh khắc", number(group.messageCount), number(group.momentCount))}</span>
                  <span>{t("Tạo {0}", when(group.createdAt))}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center">
                {group.archivedAt ? (
                  <ConfirmButton
                    label={t("Khôi phục")}
                    icon={<ArchiveRestore size={15} aria-hidden="true" />}
                    variant="secondary"
                    busy={busy}
                    reason
                    title={t("Khôi phục nhóm “{0}”?", group.name)}
                    description={t("Nhóm sẽ hiện lại với thành viên và hoạt động bình thường.")}
                    confirm={t("Khôi phục")}
                    onConfirm={reason => run(async () => {
                      await admin.archiveGroup(group.id, false, reason);
                      return t("Đã khôi phục nhóm.");
                    })}
                  />
                ) : (
                  <ConfirmButton
                    label={t("Lưu trữ")}
                    icon={<Archive size={15} aria-hidden="true" />}
                    variant="danger"
                    busy={busy}
                    reason
                    title={t("Lưu trữ nhóm “{0}”?", group.name)}
                    description={t("Nhóm sẽ chuyển sang trạng thái lưu trữ. Có thể khôi phục lại sau.")}
                    confirm={t("Lưu trữ nhóm")}
                    onConfirm={reason => run(async () => {
                      await admin.archiveGroup(group.id, true, reason);
                      return t("Đã lưu trữ nhóm.");
                    })}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  </Panel>;
}

function PinsPanel({ run, busy }: Act) {
  const admin = useAdmin();
  const [, setParams] = useSearchParams();
  const pins = useQuery({ queryKey: [...adminKey, "pins"], queryFn: () => admin.pins() });
  const openMember = (id: string) => setParams(current => { const next = new URLSearchParams(current); next.set("user", id); return next; });

  return <Panel
    title={t("Nội dung đang ghim")}
    hint={t("Tất cả bài viết Bảng tin và tin nhắn Kênh chung đang được ghim hiển thị nổi bật.")}
  >
    {pins.isError ? <Failed error={pins.error} /> : pins.isPending ? <Loading className="h-40" /> : !pins.data?.length ? (
      <Empty>{t("Hiện không có nội dung nào đang được ghim.")}</Empty>
    ) : (
      <ul className="grid gap-3">
        {pins.data.map(pin => (
          <li key={`${pin.kind}:${pin.id}`} className="admin-row">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--a-soft)] text-[var(--chart-1)]" aria-hidden="true">
              <Pin size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="info">{pinKindLabel[pin.kind]}</Badge>
                <span className="text-[var(--a-muted)]">
                  {t("Tác giả:")}{" "}
                  <button type="button" onClick={() => openMember(pin.authorId)} className="font-bold text-[var(--a-ink)] underline-offset-4 hover:underline">
                    {pin.authorName}
                  </button>
                </span>
                {pin.pinnedByName && <span className="text-[var(--a-muted)]">{t("Ghim bởi {0}", pin.pinnedByName)}</span>}
                <span className="text-[var(--a-muted)]">{when(pin.pinnedAt)}</span>
              </div>
              <p className="mt-1.5 whitespace-pre-wrap break-words text-sm font-medium text-[var(--a-ink)]">
                “{pin.excerpt || t("(không có chữ)")}”
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              <ConfirmButton
                label={t("Bỏ ghim")}
                icon={<PinOff size={15} aria-hidden="true" />}
                variant="danger"
                busy={busy}
                reason
                title={t("Bỏ ghim nội dung này?")}
                description={t("Nội dung không bị xóa, chỉ không còn hiển thị ghim nổi bật.")}
                confirm={t("Bỏ ghim")}
                onConfirm={reason => run(async () => {
                  await admin.unpin(pin.kind, pin.id, reason);
                  return t("Đã bỏ ghim nội dung.");
                })}
              />
            </div>
          </li>
        ))}
      </ul>
    )}
  </Panel>;
}
