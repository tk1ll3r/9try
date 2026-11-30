import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import type { NewFriendHistory } from "../domain/Friend";
import { friendsModule } from "../friends.module";
import { friendsKey, useAcceptedFriends } from "./useFriends";
import { t } from "../../../kernel/i18n";

const historyChoices: [NewFriendHistory, string, string][] = [
  ["week", t("7 ngày trước đó"), t("Bạn mới thấy tin và ảnh của bạn từ 7 ngày trước khi kết bạn trở đi.")],
  ["all", t("Tất cả"), t("Bạn mới thấy mọi tin và ảnh bạn từng chia sẻ với bạn bè.")],
  ["none", t("Chỉ từ hôm nay"), t("Bạn mới chỉ thấy tin và ảnh từ ngày kết bạn trở đi.")],
];

/** How far back a new friend sees one's posts and photos. Friends made before this setting existed see everything. */
function NewFriendHistoryCard() {
  const friends = useModule(friendsModule);
  const choice = useQuery({ queryKey: [...friendsKey, "history"], queryFn: () => friends.newFriendHistory() });
  const { run, pending, error } = useAction(friendsKey);
  const current = historyChoices.find(([id]) => id === choice.data);
  return <Card title={t("Bạn mới xem được tin cũ")}>
    {choice.isPending ? <div role="status" aria-label={t("Đang tải…")} className="flex flex-wrap gap-2">
      <span aria-hidden className="skeleton block h-11 w-32 rounded-full" />
      <span aria-hidden className="skeleton block h-11 w-24 rounded-full" />
      <span aria-hidden className="skeleton block h-11 w-32 rounded-full" />
    </div> : <div role="radiogroup" aria-label={t("Bạn mới xem được tin cũ")} className="flex flex-wrap gap-2">
      {historyChoices.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={choice.data === id} disabled={pending || choice.isPending}
        onClick={() => run(() => friends.setNewFriendHistory(id))}
        className={`pressable inline-flex min-h-11 items-center rounded-full border-2 px-4 text-sm font-semibold ${choice.data === id ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--border)] bg-[var(--soft)]"}`}>{label}</button>)}
    </div>}
    <p className="mt-3 text-sm leading-6 text-[var(--muted)]">{current?.[2] ?? ""} {t("Áp dụng cho bảng tin và ảnh, với mọi người kết bạn từ nay. Bạn bè cũ vẫn thấy như trước.")}</p>
    {choice.isError && <p role="alert" className="mt-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{t("Chưa tải được lựa chọn này.")}</p>}
    {error && <p role="alert" className="mt-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
  </Card>;
}

export function FriendsPrivacy() {
  const friends = useModule(friendsModule);
  const accepted = useAcceptedFriends();
  const shares = useQuery({ queryKey: [...friendsKey, "shares"], queryFn: () => friends.availabilitySharedWith() });
  const blocked = useQuery({ queryKey: [...friendsKey, "blocked"], queryFn: () => friends.listBlocked() });
  const { run, pending, error } = useAction(friendsKey);
  const seeing = useMemo(() => accepted.filter(friend => shares.data?.has(friend.userId)), [accepted, shares.data]);

  return <>
  <NewFriendHistoryCard />
  <Card title={t("Lịch bận/rảnh")} action={<Link to="/me/friends" className="card-link">{t("Mở Bạn bè")}</Link>}>
    {shares.isPending ? <div role="status" aria-label={t("Đang tải…")} className="space-y-2">
      <span aria-hidden className="skeleton block h-14 rounded-2xl" />
      <span aria-hidden className="skeleton block h-14 rounded-2xl" />
    </div> : seeing.length ? <>
      <p className="mb-3 text-sm leading-6">{t("Những người bạn này thấy lúc nào bạn bận. Họ không thấy bạn bận việc gì.")}</p>
      <ul className="space-y-2">{seeing.map(friend => <li key={friend.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
        <span className="min-w-0 flex-1 truncate font-semibold">{friend.displayName}</span>
        <Button variant="ghost" disabled={pending} onClick={() => run(() => friends.setAvailabilityShare(friend.userId, false))}>{t("Ngừng chia sẻ")}</Button>
      </li>)}</ul>
    </> : shares.isError ? <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{t("Chưa tải được danh sách chia sẻ.")}</p>
      : <p className="text-sm leading-6 text-[var(--muted)]">{t("Bạn không chia sẻ lịch bận/rảnh với ai.")}</p>}
    {error && <p role="alert" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
    <p className="mt-4 text-sm text-[var(--muted)]">{t("Đã chặn {0} người. Người bị chặn không thể kết bạn, nhắn tin hay mời bạn.", blocked.data?.length ?? 0)}</p>
  </Card>
  </>;
}
