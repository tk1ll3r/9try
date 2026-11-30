import { useQuery } from "@tanstack/react-query";
import { Check, Shuffle, Sparkles, UserPlus } from "lucide-react";
import { useState } from "react";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { friendsModule } from "../friends.module";
import { friendsKey } from "./useFriends";

const shown = 3;
// Apart from the friends queries: a reload of the friend list (after a request, or a "friends" event from
// the server) must not draw new people while the card is read.
export const suggestionsKey = ["friend-suggestions"] as const;

/**
 * Three people at random the person is not connected with yet, each with a button that sends a friend
 * request in place; "Đổi người khác" draws three others. The draw stays put while the screen is open, so
 * a sent request reads "Đã gửi" instead of the person vanishing. Nothing shows when there is nobody to
 * offer, or on a server that cannot suggest yet.
 */
export function FriendSuggestions({ heading = "h2" }: { heading?: "h2" | "h3" }) {
  const friends = useModule(friendsModule);
  const list = useQuery({ queryKey: suggestionsKey, queryFn: () => friends.suggest(shown), staleTime: Infinity, refetchOnWindowFocus: false, retry: false });
  // Only the friend list reloads after a request: the people on the card stay where they are.
  const send = useAction([...friendsKey, "list"], { settle: "mutation" });
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const people = list.data ?? [];
  if (list.isError || (list.isSuccess && people.length === 0)) return null;
  const Heading = heading;

  return <section aria-labelledby="friend-suggestions-title" className="suggest-card">
    <div className="flex items-center justify-between gap-2">
      <Heading id="friend-suggestions-title" className="font-display flex min-w-0 items-center gap-2 text-lg font-black tracking-tight">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-xl border-[1.5px] border-[var(--pop-ink)] bg-[var(--lime)] text-[#2b1422] shadow-[2px_2px_0_var(--pop-shadow)]"><Sparkles size={16} /></span>
        <span className="truncate">{t("Gợi ý kết bạn")}</span>
      </Heading>
      <button type="button" onClick={() => { setSent(new Set()); void list.refetch(); }} disabled={list.isFetching}
        className="pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--soft)] disabled:opacity-60">
        <Shuffle size={16} aria-hidden className={list.isFetching ? "animate-spin" : ""} /> {t("Đổi người khác")}
      </button>
    </div>
    {send.error && <p role="alert" className="mt-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]">{send.error}</p>}
    {list.isPending ? (
      <div role="status" aria-label={t("Đang tải…")} className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-3">
        {Array.from({ length: shown }, (_, index) => <span key={index} aria-hidden className="skeleton block h-44 !rounded-[var(--r-md)]" />)}
      </div>
    ) : (
      <ul className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-3">
        {people.map(person => {
          const done = sent.has(person.userId);
          return <li key={person.userId} className="suggest-person animate-pop border border-[var(--border)]">
            <Avatar name={person.displayName} src={person.avatarUrl} className="size-14 border border-[var(--border)] bg-[var(--ink)] text-xl font-black text-[var(--paper)]" />
            <span className="w-full min-w-0 text-center leading-tight">
              <b className="block truncate text-sm">{person.displayName}</b>
              <span className="block truncate text-xs text-[var(--muted)]">{person.mutual > 0 ? t("{0} bạn chung", person.mutual) : `@${person.username}`}</span>
            </span>
            <button type="button" disabled={done || send.pending} aria-label={done ? t("Đã gửi lời mời tới {0}", person.displayName) : t("Kết bạn với {0}", person.displayName)}
              onClick={() => send.run(() => friends.sendRequest(person.username), () => setSent(current => new Set(current).add(person.userId)))}
              data-done={done} className="suggest-add pressable">
              {done ? <><Check size={15} aria-hidden /> {t("Đã gửi")}</> : <><UserPlus size={15} aria-hidden className="max-[359px]:hidden" /> {t("Kết bạn")}</>}
            </button>
          </li>;
        })}
      </ul>
    )}
  </section>;
}
