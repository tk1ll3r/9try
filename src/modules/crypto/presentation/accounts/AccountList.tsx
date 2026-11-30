import { Search, ShieldCheck, UserX } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../kernel/ui/Button";
import { nameOf, type AccountFilter, type AccountList as List } from "../../domain/Account";
import { inputClass, Segmented } from "../parts";
import { Badge, errorText, InlineSkeleton } from "../ui";

export const FILTERS: { value: AccountFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "admins", label: "Admins" },
  { value: "suspended", label: "Suspended" },
  { value: "new", label: "New · 7 days" },
];

export function Initial({ name, size = "size-10" }: { name: string; size?: string }) {
  return <span aria-hidden className={`grid ${size} shrink-0 place-items-center rounded-full bg-violet-500/15 text-sm font-black text-violet-800 dark:text-violet-200`}>{name.replace(/^@/, "").slice(0, 1).toUpperCase() || "?"}</span>;
}

/** Search, filter and pick an account. The search runs on Enter or Search, not on every key. */
export function AccountList({ data, pending, error, query, filter, selected, onSearch, onFilter, onSelect, onMore }: {
  data?: List;
  pending: boolean;
  error: unknown;
  query: string;
  filter: AccountFilter;
  selected: string | null;
  onSearch: (query: string) => void;
  onFilter: (filter: AccountFilter) => void;
  onSelect: (id: string) => void;
  onMore?: () => void;
}) {
  const [draft, setDraft] = useState(query);
  const items = data?.items ?? [];
  return <div className="space-y-3">
    <form role="search" className="flex gap-2" onSubmit={event => { event.preventDefault(); onSearch(draft.trim()); }}>
      <label className="sr-only" htmlFor="account-search">Search accounts</label>
      <input id="account-search" className={inputClass} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Name, @username, email or id" />
      <Button type="submit" variant="secondary" className="shrink-0 px-3" aria-label="Search"><Search size={16} /></Button>
    </form>
    <Segmented label="Filter accounts" value={filter} onChange={onFilter} options={FILTERS.map(item => ({ ...item, label: data && item.value !== "all" ? `${item.label} ${data.totals[item.value]}` : item.label }))} />
    {error ? <p role="alert" className="text-sm text-rose-300">{errorText(error)}</p>
      : pending ? <InlineSkeleton lines={4} label="Loading accounts…" />
        : !items.length ? <p className="py-6 text-center text-sm text-[var(--muted)]">No account matches.</p>
          : <ul className="space-y-1.5" aria-label="Accounts">
            {items.map(account => <li key={account.id}>
              <button type="button" onClick={() => onSelect(account.id)} aria-current={selected === account.id ? "true" : undefined}
                className={`flex w-full min-h-11 min-w-0 items-center gap-3 rounded-xl border-2 p-2.5 text-left transition-[transform,box-shadow,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${selected === account.id ? "border-[var(--edge)] bg-[var(--soft)] shadow-[2px_2px_0_var(--edge)] font-semibold" : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)] hover:bg-[var(--soft)] shadow-[1px_1px_0_var(--edge)]"}`}>
                <Initial name={nameOf(account)} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <b className="truncate text-sm">{nameOf(account)}</b>
                    {account.roles.includes("crypto_admin") && <ShieldCheck size={14} className="text-violet-300" aria-label="admin" />}
                    {account.suspended_until && <UserX size={14} className="text-rose-400" aria-label="suspended" />}
                  </span>
                  <span className="block truncate text-xs text-[var(--muted)]">{account.username ? `@${account.username}` : "no username"} · {account.email ?? "no email"}</span>
                </span>
                <span className="hidden shrink-0 text-right text-xs leading-4 text-[var(--muted)] sm:block">{account.friends} friends<br />{account.posts} posts</span>
              </button>
            </li>)}
          </ul>}
    {data && items.length < data.total && onMore && <Button variant="ghost" className="w-full border-2 border-[var(--border)]" onClick={onMore}>Show more ({items.length} of {data.total})</Button>}
    {data && <p className="text-center text-xs text-[var(--muted)]"><Badge>{data.totals.accounts} accounts</Badge></p>}
  </div>;
}
