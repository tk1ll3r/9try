import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, UserMinus, UserPlus, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { useModule, useUserId } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { AddMembersDialog, useRemoveGroupMember } from "../../groups";
import { chatModule } from "../chat.module";
import type { Conversation, ConversationPerson } from "../domain/Chat";
import { chatKey } from "./useChat";
import { t } from "../../../kernel/i18n";

const roleNames = { owner: t("Chủ nhóm"), admin: t("Quản trị"), member: t("Thành viên") } as const;

/**
 * The people of a conversation, as in Messenger's chat settings: everyone with the nickname they have
 * here, a way for anyone to give or change one (their own too), and for the owner and the admins of a
 * group, adding friends and taking people out.
 */
export function PeopleSection({ conversation }: { conversation: Conversation }) {
  const chat = useModule(chatModule);
  const me = useUserId();
  const confirm = useConfirm();
  const queries = useQueryClient();
  const removeMember = useRemoveGroupMember();
  const people = useQuery({ queryKey: [...chatKey, "people", conversation.id], queryFn: () => chat.people(conversation.id) });
  const { run, pending, error } = useAction(chatKey);
  const [naming, setNaming] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState("");
  const group = conversation.kind === "group" ? conversation.groupId : null;
  const myRole = people.data?.find(person => person.userId === me)?.role ?? null;
  const manages = !!group && (myRole === "owner" || myRole === "admin");
  // As on the group's page: the owner takes out anyone but themselves; an admin takes out members.
  const canRemove = (person: ConversationPerson) => manages && person.userId !== me && person.role !== "owner" && (myRole === "owner" || person.role === "member");
  const shownName = (person: ConversationPerson) => person.nickname ?? person.name;

  const startNaming = (person: ConversationPerson) => { setNaming(person.userId); setTyped(person.nickname ?? ""); setSaid(""); };
  const saveName = (event: FormEvent, person: ConversationPerson) => {
    event.preventDefault();
    const nickname = typed.trim() || null;
    run(() => chat.setNickname(conversation.id, person.userId, nickname), () => {
      setNaming(null);
      setSaid(nickname ? t("Đã đặt biệt danh {0} cho {1}.", nickname, person.name) : t("Đã xóa biệt danh của {0}.", person.name));
    });
  };
  const remove = async (person: ConversationPerson) => {
    if (!group || !await confirm({ title: t("Xóa khỏi nhóm?"), body: t("{0} sẽ không còn là thành viên của nhóm này và không đọc được chat nhóm nữa.", person.name), action: t("Xóa khỏi nhóm") })) return;
    run(() => removeMember(group, person.userId), () => setSaid(t("Đã xóa {0} khỏi nhóm.", person.name)));
  };

  return <section aria-label={conversation.kind === "direct" ? t("Biệt danh") : t("Thành viên")}>
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="flex min-w-0 flex-1 items-center gap-2 font-bold"><UsersRound size={17} aria-hidden className="shrink-0" /> <span className="truncate">{conversation.kind === "direct" ? t("Biệt danh") : t("Thành viên · {0}", people.data?.length ?? "…")}</span></h3>
      {manages && <Button id="chat-add-members" variant="secondary" onClick={() => setAdding(true)}><UserPlus size={16} aria-hidden /> {t("Thêm người")}</Button>}
    </div>
    {people.isPending && <div role="status" aria-label={t("Đang tải…")} className="skeleton mt-2 h-14 rounded-2xl" />}
    {people.isError && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[var(--danger)]">
      <span>{errorMessage(people.error, t("Chưa tải được danh sách."))}</span>
      <Button variant="ghost" disabled={people.isFetching} onClick={() => void people.refetch()}>{t("Thử tải lại")}</Button>
    </div>}
    <ul className="mt-2 max-h-[45svh] space-y-1.5 overflow-y-auto">
      {people.data?.map(person => <li key={person.userId} className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2">
        <div className="flex items-center gap-2.5">
          <Avatar name={shownName(person)} src={person.avatarUrl} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-bold text-[var(--paper)]" />
          <span className="min-w-0 flex-1">
            <b className="block truncate">{shownName(person)}{person.userId === me ? t(" · Bạn") : ""}</b>
            <span className="block truncate text-xs text-[var(--muted)]">
              {person.nickname ? t("{0} · đặt bởi {1}", person.name, person.nicknameSetBy ?? t("ai đó")) : person.role ? roleNames[person.role] : person.username ? `@${person.username}` : ""}
            </span>
          </span>
          <button type="button" aria-label={t("Đặt biệt danh cho {0}", person.name)} aria-expanded={naming === person.userId} onClick={() => naming === person.userId ? setNaming(null) : startNaming(person)}
            className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--surface)]"><Pencil size={16} aria-hidden /></button>
          {canRemove(person) && <button type="button" aria-label={t("Xóa {0} khỏi nhóm", person.name)} disabled={pending} onClick={() => void remove(person)}
            className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--danger)] hover:bg-[var(--surface)]"><UserMinus size={16} aria-hidden /></button>}
        </div>
        {naming === person.userId && <form onSubmit={event => saveName(event, person)} className="mt-2 flex flex-wrap gap-2">
          <input className="field min-w-0 flex-1" aria-label={t("Biệt danh của {0}", person.name)} maxLength={40} autoFocus value={typed} onChange={event => setTyped(event.target.value)} placeholder={person.name} />
          <Button type="submit" disabled={pending}>{typed.trim() ? t("Lưu") : t("Xóa biệt danh")}</Button>
        </form>}
      </li>)}
    </ul>
    <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{t("Biệt danh chỉ dùng trong cuộc trò chuyện này, và mọi người ở đây đều thấy.")}</p>
    {said && <p role="status" className="mt-2 text-sm">{said}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
    {group && <Link to={`/groups/${group}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-[var(--lime-strong)]">{t("Mở trang nhóm")}</Link>}
    {manages && group && <AddMembersDialog groupId={group} open={adding} onOpenChange={setAdding} returnFocusId="chat-add-members" memberIds={new Set((people.data ?? []).map(person => person.userId))}
      onAdded={count => { setSaid(count ? t("Đã thêm {0} người vào nhóm.", count) : t("Những người này đã ở trong nhóm.")); void queries.invalidateQueries({ queryKey: [...chatKey, "people", conversation.id] }); }} />}
  </section>;
}
