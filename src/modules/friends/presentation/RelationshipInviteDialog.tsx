import { Briefcase, Heart, HeartHandshake, Home, Sparkles, Users, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { relationshipKinds, relationshipName, type RelationshipKind } from "../domain/relationshipKinds";
import { friendsModule } from "../friends.module";
import { friendsKey } from "./useFriends";

const kindIcons: Record<RelationshipKind, LucideIcon> = {
  close_friend: HeartHandshake,
  friend: Users,
  love: Heart,
  babe: Heart,
  family: Home,
  work: Briefcase,
  custom: Sparkles,
};

/**
 * Proposes a relationship to one friend, or a change to the one the two share (`current`). Nothing changes
 * until the friend accepts.
 */
export function RelationshipInviteDialog({
  friendId, friendName, open, onOpenChange, onSent, current,
}: {
  friendId: string;
  friendName: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSent?(inviteId: string, relationship: string): Promise<void> | void;
  current?: { kind: string; customLabel: string | null } | null;
}) {
  const repository = useModule(friendsModule);
  const { run, pending, error } = useAction(friendsKey);
  const [kind, setKind] = useState<RelationshipKind>(current ? (current.kind === "close_friend" ? "love" : "close_friend") : "close_friend");
  const [label, setLabel] = useState(current?.kind === "custom" ? current.customLabel ?? "" : "");
  const changing = !!current;
  const same = changing && current.kind === kind && (kind !== "custom" || (current.customLabel ?? "") === label.trim());
  const ready = (kind !== "custom" || label.trim().length > 0) && !same;

  function send(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const name = relationshipName(kind, label);
    run(async () => {
      const inviteId = await repository.proposeRelationship(friendId, kind, kind === "custom" ? label.trim() : null);
      try { await onSent?.(inviteId, name); } catch { /* The inbox invitation remains valid if posting its chat card fails. */ }
      return inviteId;
    }, () => onOpenChange(false));
  }

  return <DialogPanel open={open} onOpenChange={onOpenChange} busy={pending} size="sm" title={changing ? t("Đổi quan hệ") : t("Đề nghị quan hệ")}
    description={changing
      ? t("Gửi cho {0}. Quan hệ chỉ đổi khi người ấy đồng ý; tới lúc đó vẫn là {1}.", friendName, relationshipName(current.kind, current.customLabel))
      : t("Gửi cho {0}. Mối quan hệ chỉ được tạo khi người ấy đồng ý.", friendName)}>
    <form onSubmit={send} className="space-y-4">
      <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--lime-strong)]"><HeartHandshake size={21} /></span>
        <p className="text-sm leading-5 text-[var(--muted)]">{t("Bạn có thể hủy lời mời khi người ấy chưa trả lời.")}</p>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{changing ? t("Đổi thành") : t("Bạn muốn đề nghị kiểu quan hệ nào?")}</legend>
        <div className="flex flex-wrap gap-2">
          {relationshipKinds.map(item => {
            const Icon = kindIcons[item.kind];
            return <button key={item.kind} type="button" aria-pressed={kind === item.kind} onClick={() => setKind(item.kind)}
              className={`relationship-kind-option pressable inline-flex min-h-11 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-semibold transition-colors ${kind === item.kind ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
              <Icon size={15} aria-hidden /> {item.label}</button>;
          })}
        </div>
        {kind === "custom" && <label className="block space-y-1.5 text-sm font-semibold" htmlFor="relationship-invite-label">{t("Tên quan hệ")}
          <input id="relationship-invite-label" data-dialog-initial-focus className="field mt-1 w-full" value={label} onChange={event => setLabel(event.target.value)} maxLength={40} placeholder={t("Ví dụ: Bạn cùng phòng")} />
        </label>}
      </fieldset>
      {same && <p className="text-sm text-[var(--muted)]">{t("Đây đang là quan hệ của hai bạn.")}</p>}
      {error && <p role="alert" className="rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{error}</p>}
      <Button className="w-full" type="submit" disabled={pending || !ready}>{pending ? t("Đang gửi…") : changing ? t("Gửi đề nghị đổi") : t("Gửi lời mời quan hệ")}</Button>
    </form>
  </DialogPanel>;
}
