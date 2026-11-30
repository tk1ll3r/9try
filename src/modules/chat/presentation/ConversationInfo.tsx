import { useQuery } from "@tanstack/react-query";
import { BellOff, BellRing, Camera, Pencil, Search, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { EditGroupProfileDialog, GroupBadgePill, GroupBadgeProgressCard, useMyGroups } from "../../groups";
import { chatModule } from "../chat.module";
import type { Conversation } from "../domain/Chat";
import { PeopleSection } from "./PeopleSection";
import { chatKey } from "./useChat";
import { locale, t } from "../../../kernel/i18n";

const lengths: [minutes: number, label: string][] = [[60, t("1 giờ")], [480, t("8 giờ")], [0, t("Tới khi tôi bật lại")]];

/** What a person sets for one conversation, and where they look for an old message: group name/avatar & badge, its people and their nicknames, notifications off for a while, and a search of the text. */
export function ConversationInfo({ conversation, open, onOpenChange, onJump }: { conversation: Conversation; open: boolean; onOpenChange(open: boolean): void; onJump(messageId: string): void }) {
  const chat = useModule(chatModule);
  const { run, pending, error } = useAction(chatKey);
  const groups = useMyGroups();
  const group = conversation.kind === "group" && conversation.groupId ? groups.data?.find(item => item.id === conversation.groupId) : undefined;
  const [editingGroup, setEditingGroup] = useState(false);
  const [groupNotice, setGroupNotice] = useState("");
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const hits = useQuery({ queryKey: [...chatKey, "search", conversation.id, asked], queryFn: () => chat.search(conversation.id, asked), enabled: open && asked.length >= 2 });
  const until = conversation.mutedUntil && conversation.mutedUntil !== "infinity" ? new Date(conversation.mutedUntil).toLocaleString(locale, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";

  function search(event: FormEvent) {
    event.preventDefault();
    setAsked(typed.trim());
  }

  const groupAvatar = group?.avatarUrl ?? conversation.avatarUrl ?? null;
  const groupTitle = group?.name ?? conversation.title;
  const groupBadge = group?.badgeTier ?? conversation.groupBadge ?? "none";

  return <>
    <DialogPanel open={open && !editingGroup} onOpenChange={onOpenChange} size="sm" returnFocusId="conversation-info" title={t("Tùy chọn cuộc trò chuyện")} description={groupTitle}>
      {conversation.kind === "group" && conversation.groupId && (
        <section aria-label={t("Thông tin nhóm")} className="mb-6 space-y-3">
          {/* The name and the badge have the row to themselves; the button goes under them (beside them it covered the
              badge and cut the name to "Lớp K…" on a phone). */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--soft)] p-3">
            <button
              type="button"
              id="chat-edit-group-profile"
              onClick={() => { setGroupNotice(""); setEditingGroup(true); }}
              aria-label={t("Đổi tên và ảnh nhóm")}
              className="group relative shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
            >
              {groupAvatar
                ? <Avatar name={groupTitle} src={groupAvatar} className="size-14 bg-[var(--ink)] text-xl font-black text-[var(--paper)]" />
                : <span className="grid size-14 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)]"><UsersRound size={24} /></span>}
              <span aria-hidden className="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full border-2 border-[var(--surface)] bg-[var(--brand)] text-[var(--on-brand)]"><Camera size={12} /></span>
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-black">{groupTitle}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <GroupBadgePill tier={groupBadge} />
                {group && <span className="whitespace-nowrap text-xs font-semibold text-[var(--muted)]">{t("{0} thành viên", group.memberCount)}</span>}
              </div>
            </div>
            <Button variant="secondary" className="w-full justify-center" onClick={() => { setGroupNotice(""); setEditingGroup(true); }}>
              <Pencil size={15} /> {t("Đổi tên / ảnh")}
            </Button>
          </div>
          {groupNotice && <p role="status" className="text-sm text-[var(--ok)]">{groupNotice}</p>}
          {group && <GroupBadgeProgressCard group={group} />}
        </section>
      )}
      {conversation.kind !== "public" && <div className="mb-6"><PeopleSection conversation={conversation} /></div>}
      <section aria-label={t("Thông báo")}>
        <h3 className="flex items-center gap-2 font-bold">{conversation.muted ? <BellOff size={17} /> : <BellRing size={17} />} {t("Thông báo")}</h3>
        {conversation.muted
          ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--soft)] p-3 text-sm">
            <p>{until ? t("Đang tắt thông báo tới {0}.", until) : t("Đang tắt thông báo của cuộc trò chuyện này.")}</p>
            <Button variant="secondary" disabled={pending} onClick={() => run(() => chat.mute(conversation.id, null))}>{t("Bật lại thông báo")}</Button>
          </div>
          : <div className="mt-2">
            <p className="text-sm text-[var(--muted)]">{t("Tắt thông báo của cuộc trò chuyện này trong:")}</p>
            <div className="mt-2 flex flex-wrap gap-2">{lengths.map(([minutes, label]) => <Button key={minutes} variant="ghost" className="bg-[var(--soft)]" disabled={pending} onClick={() => run(() => chat.mute(conversation.id, minutes))}>{label}</Button>)}</div>
          </div>}
        {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
      </section>

      <section aria-label={t("Tìm trong cuộc trò chuyện")} className="mt-6">
        <h3 className="flex items-center gap-2 font-bold"><Search size={17} /> {t("Tìm trong cuộc trò chuyện")}</h3>
        <form onSubmit={search} className="mt-2 flex gap-2">
          <input type="search" aria-label={t("Từ cần tìm")} className="field min-w-0 flex-1" value={typed} onChange={event => setTyped(event.target.value)} placeholder={t("Ít nhất 2 ký tự")} />
          <Button type="submit" disabled={typed.trim().length < 2}>{t("Tìm")}</Button>
        </form>
        {hits.isFetching && <div role="status" aria-label={t("Đang tìm…")} className="mt-2 space-y-1.5">{[0, 1].map(n => <div key={n} className="skeleton h-14 rounded-2xl" />)}</div>}
        {hits.isError && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{errorMessage(hits.error, t("Chưa tìm được. Hãy thử lại."))}</p>}
        {hits.data?.length === 0 && <p className="mt-2 text-sm text-[var(--muted)]">{t("Không có tin nhắn nào chứa “{0}”.", asked)}</p>}
        <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">{hits.data?.map(hit => <li key={hit.id}>
          <button type="button" onClick={() => { onOpenChange(false); onJump(hit.id); }} className="pressable block w-full rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-left text-sm hover:bg-[color-mix(in_srgb,var(--ink)_9%,transparent)]">
            <span className="flex justify-between gap-2 text-xs text-[var(--muted)]"><b className="text-[var(--ink)]">{hit.senderName}</b>{new Date(hit.createdAt).toLocaleString(locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
            <span className="mt-0.5 line-clamp-2 break-words">{hit.body}</span>
          </button>
        </li>)}</ul>
      </section>
    </DialogPanel>
    {conversation.kind === "group" && conversation.groupId && (
      <EditGroupProfileDialog
        groupId={conversation.groupId}
        initialName={groupTitle}
        initialAvatarUrl={groupAvatar}
        open={editingGroup}
        onOpenChange={setEditingGroup}
        returnFocusId="chat-edit-group-profile"
        onSaved={() => setGroupNotice(t("Đã cập nhật tên và ảnh nhóm."))}
      />
    )}
  </>;
}
