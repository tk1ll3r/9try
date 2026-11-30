import { Camera, Check, Trash2, UserPlus, UsersRound } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useModule } from "../../../kernel/session";
import { matchesSearch } from "../../../kernel/text";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useAcceptedFriends } from "../../friends";
import type { GroupSummary } from "../domain/Group";
import { groupsModule } from "../groups.module";
import { groupsKey } from "./useGroups";
import { t } from "../../../kernel/i18n";

const loadGroupErrors = () => { void import("./errors").catch(() => undefined); };

const AvatarEditor = lazy(() => import("../../../kernel/ui/AvatarEditor").then(m => ({ default: m.AvatarEditor })));

/**
 * Adding friends to a group by name: one's friends who are not in it yet, a search over them, a tick
 * for each. They are in at once; each is told, and the group's chat says who came in.
 */
export function AddMembersDialog({ groupId, open, onOpenChange, memberIds, onAdded, returnFocusId = "add-group-members" }: {
  groupId: string; open: boolean; onOpenChange(open: boolean): void; memberIds: ReadonlySet<string>; onAdded(count: number): void; returnFocusId?: string;
}) {
  const groups = useModule(groupsModule);
  const acceptedFriends = useAcceptedFriends();
  const friends = useMemo(() => acceptedFriends.filter(friend => !memberIds.has(friend.userId)), [acceptedFriends, memberIds]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const { run, pending, error } = useAction(groupsKey);
  useEffect(() => { if (open) loadGroupErrors(); else { setChosen([]); setSearch(""); } }, [open]);
  const shown = useMemo(() => {
    const query = search.trim();
    return query ? friends.filter(friend => matchesSearch(`${friend.displayName} ${friend.username ?? ""}`, query)) : friends;
  }, [friends, search]);
  const toggle = (id: string) => setChosen(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);

  return <DialogPanel open={open} onOpenChange={onOpenChange} busy={pending} size="sm" returnFocusId={returnFocusId} title={t("Thêm thành viên")}
    description={t("Chọn bạn bè để thêm thẳng vào nhóm. Họ nhận thông báo, và chat nhóm báo ai vừa vào.")}>
    {friends.length === 0 ? <p className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm leading-6 text-[var(--muted)]">
      {t("Mọi người bạn của bạn đã ở trong nhóm, hoặc bạn chưa có bạn bè.")} <Link to="/me/friends" className="font-semibold text-[var(--lime-strong)] underline">{t("Mở Bạn bè")}</Link>
    </p> : <div className="space-y-3">
      {friends.length > 6 && <input type="search" className="field w-full" aria-label={t("Tìm bạn")} placeholder={t("Tìm bạn…")} value={search} onChange={event => setSearch(event.target.value)} />}
      <ul className="max-h-[50svh] space-y-1.5 overflow-y-auto" aria-label={t("Bạn bè chưa ở trong nhóm")}>
        {shown.map(friend => { const on = chosen.includes(friend.userId); return <li key={friend.userId} className="[content-visibility:auto] [contain-intrinsic-size:auto_60px]">
          <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(friend.userId)}
            className={`pressable flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 p-2 text-left ${on ? "border-[var(--edge)] bg-[var(--lime)] text-[#160f14]" : "border-[var(--border)] bg-[var(--soft)] text-[var(--ink)]"}`}>
            <Avatar name={friend.displayName} src={friend.avatarUrl} className={`size-10 shrink-0 text-sm font-bold ${on ? "bg-[#160f14] text-[#fff6fa]" : "bg-[var(--ink)] text-[var(--paper)]"}`} />
            <span className="min-w-0 flex-1"><b className="block truncate">{friend.displayName}</b>{friend.username && <span className={`block truncate text-xs ${on ? "text-[#160f14]" : "text-[var(--muted)]"}`}>@{friend.username}</span>}</span>
            <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full border-2 ${on ? "border-[#160f14] bg-[#160f14] text-[#fff6fa]" : "border-[var(--field-line)] bg-[var(--surface)]"}`}>{on && <Check size={15} />}</span>
          </button>
        </li>; })}
        {search.trim() && shown.length === 0 && <li className="py-4 text-center text-sm text-[var(--muted)]">{t("Không có bạn nào tên như vậy.")}</li>}
      </ul>
      {error && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
      <Button className="w-full" disabled={pending || chosen.length === 0}
        onClick={() => run(() => groups.addMembers(groupId, chosen), count => { onAdded(Number(count)); onOpenChange(false); })}>
        <UserPlus size={17} /> {chosen.length ? t("Thêm {0} người", chosen.length) : t("Chọn người để thêm")}
      </Button>
    </div>}
  </DialogPanel>;
}

/**
 * Any active group member may rename the group and/or add, replace, or remove its avatar directly from
 * Group Chat settings or the Group page.
 */
export function EditGroupProfileDialog({
  groupId,
  initialName,
  initialAvatarUrl,
  open,
  onOpenChange,
  onSaved,
  returnFocusId = "edit-group-profile",
}: {
  groupId: string;
  initialName: string;
  initialAvatarUrl: string | null;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSaved?(): void;
  returnFocusId?: string;
}) {
  const groups = useModule(groupsModule);
  const queries = useQueryClient();
  const [name, setName] = useState(initialName);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const [avatarChanged, setAvatarChanged] = useState(false);
  const [pickingFile, setPickingFile] = useState<File | null>(null);
  const { run, pending, error } = useAction(groupsKey);

  useEffect(() => {
    if (open) {
      loadGroupErrors();
      setName(initialName);
      setAvatarUrl(initialAvatarUrl);
      setAvatarChanged(false);
      setPickingFile(null);
    }
  }, [open, initialName, initialAvatarUrl]);

  function onPickFile(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (picked) setPickingFile(picked);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    run(
      async () => {
        await groups.updateProfile(groupId, { name: trimmed, avatarUrl, avatarChanged });
        await queries.invalidateQueries({ queryKey: ["chat"] });
      },
      () => {
        onSaved?.();
        onOpenChange(false);
      },
    );
  }

  return <>
    <DialogPanel open={open && !pickingFile} onOpenChange={onOpenChange} busy={pending} size="sm" returnFocusId={returnFocusId}
      title={t("Đổi tên và ảnh nhóm")}
      description={t("Mọi thành viên trong nhóm đều thấy tên và ảnh mới ngay lập tức.")}>
      <form onSubmit={save} className="space-y-4">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4">
          {avatarUrl
            ? <Avatar name={name || "?"} src={avatarUrl} className="size-20 bg-[var(--ink)] text-3xl font-black text-[var(--paper)]" />
            : <span className="grid size-20 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={32} /></span>}
          <div className="flex flex-wrap justify-center gap-2">
            <label className="pressable inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-bold focus-within:ring-2 focus-within:ring-[var(--focus)]">
              <Camera size={16} /> {avatarUrl ? t("Đổi ảnh nhóm") : t("Thêm ảnh nhóm")}
              <input type="file" accept="image/*" className="sr-only" onChange={onPickFile} />
            </label>
            {avatarUrl && (
              <Button variant="ghost" onClick={() => { setAvatarUrl(null); setAvatarChanged(true); }}>
                <Trash2 size={16} /> {t("Gỡ ảnh")}
              </Button>
            )}
          </div>
        </div>

        <label className="block text-sm font-semibold">
          {t("Tên nhóm")}
          <input className="field mt-1 w-full" required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
        </label>

        {error && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
        <Button type="submit" className="w-full" disabled={pending || !name.trim()}>{pending ? t("Đang lưu…") : t("Lưu")}</Button>
      </form>
    </DialogPanel>

    {pickingFile && (
      <Suspense fallback={null}>
        <AvatarEditor
          file={pickingFile}
          title={t("Cắt ảnh nhóm")}
          onCancel={() => setPickingFile(null)}
          onDone={picture => {
            setAvatarUrl(picture);
            setAvatarChanged(true);
            setPickingFile(null);
          }}
        />
      </Suspense>
    )}
  </>;
}

/** The owner or an admin edits the group's description, name, and avatar. */
export function EditGroupDialog({ group, open, onOpenChange, onSaved }: { group: GroupSummary; open: boolean; onOpenChange(open: boolean): void; onSaved(): void }) {
  const groups = useModule(groupsModule);
  const queries = useQueryClient();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(group.avatarUrl);
  const [avatarChanged, setAvatarChanged] = useState(false);
  const [pickingFile, setPickingFile] = useState<File | null>(null);
  const { run, pending, error } = useAction(groupsKey);

  useEffect(() => {
    if (open) {
      loadGroupErrors();
      setName(group.name);
      setDescription(group.description);
      setAvatarUrl(group.avatarUrl);
      setAvatarChanged(false);
      setPickingFile(null);
    }
  }, [open, group.name, group.description, group.avatarUrl]);

  function onPickFile(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (picked) setPickingFile(picked);
  }

  const save = (event: FormEvent) => {
    event.preventDefault();
    run(
      async () => {
        await groups.update(group.id, name, description);
        if (avatarChanged) {
          await groups.updateProfile(group.id, { avatarUrl, avatarChanged: true });
        }
        await queries.invalidateQueries({ queryKey: ["chat"] });
      },
      () => { onSaved(); onOpenChange(false); },
    );
  };

  return <>
    <DialogPanel open={open && !pickingFile} onOpenChange={onOpenChange} busy={pending} size="sm" returnFocusId="edit-group" title={t("Sửa nhóm")} description={t("Mọi thành viên thấy tên, ảnh và mô tả mới ngay.")}>
      <form onSubmit={save} className="space-y-3">
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
          {avatarUrl
            ? <Avatar name={name || "?"} src={avatarUrl} className="size-16 shrink-0 bg-[var(--ink)] text-2xl font-black text-[var(--paper)]" />
            : <span className="grid size-16 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={26} /></span>}
          <div className="flex flex-wrap gap-2">
            <label className="pressable inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-bold focus-within:ring-2 focus-within:ring-[var(--focus)]">
              <Camera size={16} /> {avatarUrl ? t("Đổi ảnh nhóm") : t("Thêm ảnh nhóm")}
              <input type="file" accept="image/*" className="sr-only" onChange={onPickFile} />
            </label>
            {avatarUrl && <Button variant="ghost" onClick={() => { setAvatarUrl(null); setAvatarChanged(true); }}><Trash2 size={16} /> {t("Gỡ ảnh")}</Button>}
          </div>
        </div>
        <label className="block text-sm font-semibold">{t("Tên nhóm")}<input className="field mt-1 w-full" required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="block text-sm font-semibold">{t("Mô tả (tùy chọn)")}<textarea className="field mt-1 min-h-24 w-full" maxLength={300} value={description} onChange={event => setDescription(event.target.value)} /></label>
        {error && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
        <Button type="submit" className="w-full" disabled={pending || !name.trim()}>{pending ? t("Đang lưu…") : t("Lưu")}</Button>
      </form>
    </DialogPanel>

    {pickingFile && (
      <Suspense fallback={null}>
        <AvatarEditor
          file={pickingFile}
          title={t("Cắt ảnh nhóm")}
          onCancel={() => setPickingFile(null)}
          onDone={picture => {
            setAvatarUrl(picture);
            setAvatarChanged(true);
            setPickingFile(null);
          }}
        />
      </Suspense>
    )}
  </>;
}

/** Takes someone out of a group, for screens outside this module (the options of a group chat). The server checks who may. */
export function useRemoveGroupMember() {
  const groups = useModule(groupsModule);
  return (groupId: string, userId: string) => groups.removeMember(groupId, userId);
}
