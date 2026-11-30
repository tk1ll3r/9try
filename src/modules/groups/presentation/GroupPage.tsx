import { useQuery } from "@tanstack/react-query";
import { Archive, ArrowLeft, Copy, Crown, Link2, LogOut, MessageCircle, Pencil, Share2, ShieldCheck, UserMinus, UserPlus, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useUserId } from "../../../kernel/session";
import { matchesSearch } from "../../../kernel/text";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { Avatar } from "../../../kernel/ui/Avatar";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { MoreMenu } from "../../../kernel/ui/MoreMenu";
import { GroupBookLink } from "../../expenses";
import { GroupPhotos } from "../../moments";
import { GroupBadgePill, GroupBadgeProgressCard } from "./GroupBadge";
import { AddMembersDialog, EditGroupDialog, EditGroupProfileDialog } from "./GroupDialogs";
import { Membership } from "../domain/Group";
import { groupsModule } from "../groups.module";
import { roleLabel } from "./GroupsPage";
import { groupsKey, useMyGroups } from "./useGroups";
import { locale, t } from "../../../kernel/i18n";

/** One group: its avatar & badge, its photos, its members (added by name or by a link), what the user shares with it, and leaving or archiving. */
export function GroupPage() {
  const { groupId = "" } = useParams();
  const userId = useUserId();
  const groups = useModule(groupsModule);
  const confirm = useConfirm();
  const navigate = useNavigate();
  const group = useMyGroups().data?.find(item => item.id === groupId);
  const members = useQuery({ queryKey: [...groupsKey, "members", groupId], queryFn: () => groups.members(groupId) });
  const me = new Membership(members.data?.find(member => member.userId === userId));
  const invites = useQuery({ queryKey: [...groupsKey, "invites", groupId], queryFn: () => groups.listInvites(groupId), enabled: me.isAdmin });
  const sharing = useQuery({ queryKey: [...groupsKey, "sharing", groupId], queryFn: () => groups.sharesAvailability(groupId) });
  const { run, pending, error } = useAction(groupsKey);
  const [maxUses, setMaxUses] = useState(1);
  const [inviteUrl, setInviteUrl] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const memberIds = useMemo(() => new Set((members.data ?? []).map(member => member.userId)), [members.data]);
  const problem = error || (members.isError ? errorMessage(members.error, t("Không thể tải nhóm.")) : "");
  const shown = useMemo(() => {
    const query = search.trim();
    const list = members.data ?? [];
    return query ? list.filter(member => matchesSearch(`${member.displayName} ${member.username ?? ""}`, query)) : list;
  }, [members.data, search]);

  function act(job: () => Promise<unknown>, success = "", after?: () => void) {
    setMessage("");
    run(job, () => { after?.(); setMessage(success); });
  }

  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl); setMessage(t("Đã sao chép liên kết mời.")); }
    catch { setMessage(t("Không sao chép tự động được. Hãy chọn và sao chép liên kết.")); }
  }

  return (
    <div className="space-y-5">
      <header>
        <Link to="/groups" className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[var(--muted)]"><ArrowLeft size={16} /> {t("Quay lại nhóm")}</Link>
        <div className="flex items-start gap-3">
          {group?.avatarUrl
            ? <Avatar name={group.name} src={group.avatarUrl} className="size-16 shrink-0 bg-[var(--ink)] text-2xl font-black text-[var(--paper)]" />
            : <span className="grid size-16 shrink-0 place-items-center rounded-2xl border border-[var(--border)] bg-[var(--soft)] text-[var(--ink)]"><UsersRound size={28} /></span>}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="min-w-0 break-words text-3xl font-black tracking-[-.04em] sm:text-4xl">{group?.name ?? t("Nhóm")}</h1>
              <GroupBadgePill tier={group?.badgeTier} />
            </div>
            {group?.description && <p className="mt-1.5 text-[var(--muted)]">{group.description}</p>}
          </div>
          {me.isAdmin && group && <Button id="edit-group" variant="ghost" aria-label={t("Sửa tên, ảnh và mô tả nhóm")} onClick={() => setEditing(true)}><Pencil size={17} /></Button>}
          {!me.isAdmin && me.canEditProfile && group && <Button id="edit-group-profile" variant="ghost" aria-label={t("Đổi tên và ảnh nhóm")} onClick={() => setEditingProfile(true)}><Pencil size={17} /></Button>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link to={`/chat/group/${groupId}`} className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--lime)] px-4 text-sm font-semibold text-[#160f14]"><MessageCircle size={17} /> {t("Trò chuyện nhóm")}</Link>
          <GroupBookLink groupId={groupId} />
        </div>
      </header>

      {problem && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-4 text-sm font-semibold text-[var(--danger)]"><span>{problem}</span> <Button variant="ghost" disabled={members.isFetching} onClick={() => void members.refetch()}>{t("Thử tải lại")}</Button></div>}
      {message && <div role="status" className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm font-semibold">{message}</div>}

      {group && <GroupBadgeProgressCard group={group} />}

      <GroupPhotos groupId={groupId} />

      <Card title={t("Thành viên · {0}", members.data?.length ?? 0)}
        action={me.isAdmin ? <Button id="add-group-members" variant="secondary" onClick={() => setAdding(true)}><UserPlus size={17} /> {t("Thêm")}</Button> : undefined}>
        {members.isPending && <div role="status" aria-label={t("Đang tải thành viên…")} className="space-y-2">
          {[0, 1, 2].map(index => <div key={index} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
            <span aria-hidden className="skeleton size-11 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <span aria-hidden className="skeleton block h-4 w-2/5 rounded-lg" />
              <span aria-hidden className="skeleton block h-3 w-1/3 rounded-lg" />
            </div>
          </div>)}
        </div>}
        <div className="space-y-2">
          {(members.data?.length ?? 0) > 8 && <input type="search" className="field mb-1 w-full" aria-label={t("Tìm thành viên")} placeholder={t("Tìm thành viên…")} value={search} onChange={event => setSearch(event.target.value)} />}
          {shown.map((member) => (
            <div key={member.userId} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
              <Avatar name={member.displayName} src={member.avatarUrl} className="size-11 shrink-0 bg-[var(--ink)] font-bold text-[var(--paper)]" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{member.displayName}{member.userId === userId ? t(" · Bạn") : ""}</p>
                <p className="truncate text-xs text-[var(--muted)]">{member.username ? `@${member.username}` : t("Chưa có username")} · {roleLabel[member.role]}</p>
              </div>
              {/* What an owner or an admin can do to a member is behind "…": a row is a name, and a class has forty of them. */}
              {(me.canManageRole(member) || me.canRemove(member)) && <MoreMenu label={t("Thao tác khác với {0}", member.displayName)}>
                {me.canManageRole(member) && <button type="button" disabled={pending} onClick={() => act(() => groups.setRole(groupId, member.userId, member.role === "admin" ? "member" : "admin"))}>
                  <ShieldCheck size={16} /> {member.role === "admin" ? t("Bỏ quản trị") : t("Cho làm quản trị")}
                </button>}
                {me.canManageRole(member) && <button type="button" disabled={pending} onClick={async () => {
                  if (await confirm({ title: t("Chuyển quyền chủ nhóm?"), body: t("{0} sẽ là chủ nhóm. Bạn ở lại nhóm với vai trò quản trị.", member.displayName), action: t("Chuyển quyền"), danger: false })) act(() => groups.transferOwnership(groupId, member.userId), t("Đã chuyển quyền chủ nhóm cho {0}.", member.displayName));
                }}><Crown size={16} /> {t("Chuyển chủ nhóm")}</button>}
                {me.canRemove(member) && <button type="button" disabled={pending} className="text-[var(--danger)]" onClick={async () => {
                  if (await confirm({ title: t("Xóa khỏi nhóm?"), body: t("{0} sẽ không còn là thành viên của nhóm này.", member.displayName), action: t("Xóa khỏi nhóm") })) act(() => groups.removeMember(groupId, member.userId));
                }}><UserMinus size={16} /> {t("Xóa khỏi nhóm")}</button>}
              </MoreMenu>}
            </div>
          ))}
          {search.trim() && !shown.length && <p className="py-4 text-center text-sm text-[var(--muted)]">{t("Không có thành viên nào tên như vậy.")}</p>}
        </div>
      </Card>

      {me.isAdmin && (
        <Card title={t("Liên kết mời")} action={<Link2 size={18} className="text-[var(--muted)]" />}>
          <p className="text-sm leading-6 text-[var(--muted)]">{t("Ai có liên kết đều vào được nhóm cho tới khi hết lượt hoặc hết hạn sau 7 ngày. Không đăng liên kết ở nơi công khai.")}</p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm font-semibold">{t("Số lượt dùng")}
              <select className="field" value={maxUses} onChange={e => setMaxUses(Number(e.target.value))}>
                <option value={1}>{t("1 người")}</option><option value={5}>{t("5 người")}</option><option value={20}>{t("20 người")}</option>
              </select>
            </label>
            <Button variant="secondary" disabled={pending} onClick={() => act(() => groups.createInvite(groupId, maxUses).then(invite => setInviteUrl(`${window.location.origin}/invite/group/${invite.token}`)))}>
              <Link2 size={17} /> {t("Tạo liên kết mời")}
            </Button>
          </div>
          {inviteUrl && (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input className="field min-w-0 flex-1" aria-label={t("Liên kết mời")} readOnly value={inviteUrl} onFocus={e => e.target.select()} />
              <Button variant="secondary" onClick={() => void copyInvite()}><Copy size={17} /> {t("Sao chép")}</Button>
              {"share" in navigator && <Button variant="ghost" onClick={() => void navigator.share({ title: "Gnouht Together", text: t("Vào nhóm của mình trên Gnouht Together nhé:"), url: inviteUrl }).catch(() => undefined)}><Share2 size={17} /> {t("Gửi qua ứng dụng")}</Button>}
            </div>
          )}
          {(invites.data?.length ?? 0) > 0 && (
            <ul className="mt-4 space-y-2">
              {invites.data!.map(invite => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-sm">
                  <span>{t("Còn {0} lượt · hết hạn {1}", invite.usesLeft, new Date(invite.expiresAt).toLocaleString(locale))}</span>
                  <Button variant="ghost" className="shrink-0" disabled={pending} onClick={() => act(() => groups.revokeInvite(invite.id), t("Đã thu hồi liên kết."))}>{t("Thu hồi")}</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title={t("Chia sẻ với nhóm")}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm leading-6 text-[var(--muted)]">{t("Cho thành viên nhóm thấy lúc bạn bận hay rảnh. Tên, mô tả và địa điểm sự kiện không được chia sẻ.")}</p>
          <Button variant={sharing.data ? "secondary" : "ghost"} aria-pressed={!!sharing.data} disabled={pending || sharing.isPending}
            onClick={() => act(() => groups.setAvailabilityShare(groupId, !sharing.data))}>
            <Share2 size={16} /> {sharing.data ? t("Đang chia sẻ bận/rảnh") : t("Chia sẻ bận/rảnh")}
          </Button>
        </div>
      </Card>

      {me.isAdmin && <AddMembersDialog groupId={groupId} open={adding} onOpenChange={setAdding} memberIds={memberIds}
        onAdded={count => setMessage(count ? t("Đã thêm {0} người vào nhóm.", count) : t("Những người này đã ở trong nhóm."))} />}
      {me.isAdmin && group && <EditGroupDialog group={group} open={editing} onOpenChange={setEditing} onSaved={() => setMessage(t("Đã lưu thông tin nhóm."))} />}
      {!me.isAdmin && me.canEditProfile && group && (
        <EditGroupProfileDialog groupId={group.id} initialName={group.name} initialAvatarUrl={group.avatarUrl} open={editingProfile} onOpenChange={setEditingProfile} onSaved={() => setMessage(t("Đã cập nhật tên và ảnh nhóm."))} />
      )}

      <Card title={t("Rời hoặc lưu trữ")}>
        <div className="flex flex-wrap gap-3">
          {me.canLeave && <Button variant="ghost" disabled={pending} onClick={async () => {
            if (await confirm({ title: t("Rời nhóm?"), body: t("Bạn sẽ không còn thấy nhóm này và cuộc trò chuyện của nhóm. Muốn quay lại, bạn cần một lời mời mới."), action: t("Rời nhóm") })) act(() => groups.leave(groupId), "", () => navigate("/groups"));
          }}><LogOut size={17} /> {t("Rời nhóm")}</Button>}
          {me.isOwner && <Button variant="danger" disabled={pending} onClick={async () => {
            if (await confirm({ title: t("Lưu trữ nhóm?"), body: t("Nhóm sẽ biến mất khỏi danh sách của mọi thành viên."), action: t("Lưu trữ nhóm") })) act(() => groups.archive(groupId), "", () => navigate("/groups"));
          }}><Archive size={17} /> {t("Lưu trữ nhóm")}</Button>}
        </div>
        {me.isOwner && (members.data?.length ?? 0) > 1 && <p className="mt-3 text-xs text-[var(--muted)]">{t("Muốn rời nhóm hoặc xóa tài khoản, hãy chuyển quyền chủ nhóm cho thành viên khác trước.")}</p>}
      </Card>
    </div>
  );
}
