import { Plus, UsersRound } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import type { GroupRole } from "../domain/Group";
import { groupsModule } from "../groups.module";
import { GroupBadgePill } from "./GroupBadge";
import { groupsKey, useMyGroups } from "./useGroups";
import { t } from "../../../kernel/i18n";

export const roleLabel: Record<GroupRole, string> = { owner: t("Chủ nhóm"), admin: t("Quản trị"), member: t("Thành viên") };

export function GroupsPage() {
  const groups = useModule(groupsModule);
  const list = useMyGroups();
  const { run, pending, error } = useAction(groupsKey);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState("");
  const problem = error || (list.isError ? errorMessage(list.error, t("Không thể tải nhóm.")) : "");

  function create(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    run(() => groups.create(name, description), () => { setName(""); setDescription(""); setMessage(t("Đã tạo nhóm.")); });
  }

  return (
    <div className="space-y-5">
      <header>
        <p className="text-sm font-semibold text-[var(--muted)]">{t("Những vòng tròn thân thiết")}</p>
        <h1 className="mt-1 text-4xl font-black tracking-[-.045em]">{t("Nhóm")}</h1>
      </header>

      <Card title={t("Tạo nhóm")}>
        <form onSubmit={create} className="grid gap-3 md:grid-cols-[1fr_1.5fr_auto]">
          <label className="grid gap-1 text-sm font-semibold">{t("Tên nhóm")}<input className="field" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Tên nhóm")} /></label>
          <label className="grid gap-1 text-sm font-semibold">{t("Mô tả (tùy chọn)")}<input className="field" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("Mô tả")} /></label>
          <Button type="submit" className="self-end" disabled={pending}><Plus size={18} /> {pending ? t("Đang lưu…") : t("Tạo")}</Button>
        </form>
      </Card>

      {problem && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-4 text-sm font-semibold text-[var(--danger)]"><span>{problem}</span> <Button variant="ghost" disabled={list.isFetching} onClick={() => void list.refetch()}>{t("Thử tải lại")}</Button></div>}
      {message && <div role="status" className="rounded-2xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] p-4 text-sm font-semibold text-[var(--ok)]">{message}</div>}
      {list.isPending && <div role="status" aria-label={t("Đang tải nhóm…")} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map(index => <div key={index} className="rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-5">
          <span aria-hidden className="skeleton block size-12 rounded-2xl" />
          <span aria-hidden className="skeleton mt-4 block h-6 w-2/3 rounded-lg" />
          <span aria-hidden className="skeleton mt-2 block h-4 w-4/5 rounded-lg" />
          <span aria-hidden className="skeleton mt-5 block h-3.5 w-1/2 rounded-lg" />
        </div>)}
      </div>}
      {list.data?.length === 0 ? (
        <Card><div className="py-10 text-center text-[var(--muted)]"><UsersRound className="mx-auto mb-2" />{t("Chưa có nhóm nào. Tạo nhóm để lên kế hoạch chung.")}</div></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(list.data ?? []).map((group) => (
            <Link key={group.id} to={`/groups/${group.id}`} className="pressable block rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-5 [content-visibility:auto] [contain-intrinsic-size:auto_200px]">
              <div className="flex items-start justify-between gap-2">
                {group.avatarUrl
                  ? <Avatar name={group.name} src={group.avatarUrl} className="size-12 shrink-0 bg-[var(--ink)] text-xl font-black text-[var(--paper)]" />
                  : <div className="grid size-12 place-items-center rounded-2xl border border-[var(--border)] bg-[var(--soft)] text-xl font-black">{group.name[0]?.toUpperCase()}</div>}
                <GroupBadgePill tier={group.badgeTier} />
              </div>
              <p className="mt-4 break-words text-xl font-bold">{group.name}</p>
              <p className="mt-1 min-h-10 text-sm text-[var(--muted)]">{group.description || t("Một nơi để lên lịch cùng nhau.")}</p>
              <p className="mt-4 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("{0} thành viên · {1}", group.memberCount, roleLabel[group.role])}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
