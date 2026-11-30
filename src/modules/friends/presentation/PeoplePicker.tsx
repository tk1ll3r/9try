import { useMemo } from "react";
import { useAcceptedFriends } from "./useFriends";
import { t } from "../../../kernel/i18n";

const emptyFirst: readonly string[] = [];

/** Tick friends from a list. `value` holds their user ids. The friends in `first` are listed before the others. */
export function PeoplePicker({ legend, value, onChange, first = emptyFirst }: { legend: string; value: string[]; onChange(ids: string[]): void; first?: readonly string[] }) {
  const all = useAcceptedFriends();
  const friends = useMemo(() => {
    if (!first.length) return all;
    const rank = new Map(first.map((id, index) => [id, index]));
    return [...all].sort((a, b) => (rank.get(a.userId) ?? first.length) - (rank.get(b.userId) ?? first.length));
  }, [all, first]);
  return (
    <fieldset className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
      <legend className="px-1 text-xs font-bold text-[var(--muted)]">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {friends.length === 0 && <span className="text-sm text-[var(--muted)]">{t("Chưa có bạn bè để chọn.")}</span>}
        {friends.map(friend => {
          const checked = value.includes(friend.userId);
          return (
            <label key={friend.userId} className={`pressable flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border-2 px-3 py-2 text-sm font-semibold ${checked ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink)]"}`}>
              <input type="checkbox" className="size-4" checked={checked}
                onChange={() => onChange(checked ? value.filter(id => id !== friend.userId) : [...value, friend.userId])} />
              {friend.displayName}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
