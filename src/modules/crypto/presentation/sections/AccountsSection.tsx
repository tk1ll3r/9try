import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AccountFilter } from "../../domain/Account";
import { AccountDetail } from "../accounts/AccountDetail";
import { AccountList } from "../accounts/AccountList";
import { Card, key } from "../ui";
import type { SectionProps } from ".";

const PAGE = 50;

/**
 * Every account of the app. The open account lives in the address (?user=<id>), so a link to it
 * can be shared between admins and the back button returns to the list.
 */
export default function AccountsSection({ api }: SectionProps) {
  const [params, setParams] = useSearchParams();
  const selected = params.get("user");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AccountFilter>("all");
  const [limit, setLimit] = useState(PAGE);
  const list = useQuery({ queryKey: key("accounts", query, filter, limit), queryFn: () => api.accounts({ query, filter, limit }), placeholderData: previous => previous });
  const detailTop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected && window.matchMedia("(max-width: 1023px)").matches) detailTop.current?.scrollIntoView({ block: "start" });
  }, [selected]);

  const select = (id: string | null) => setParams(current => {
    const next = new URLSearchParams(current);
    if (id) next.set("user", id); else next.delete("user");
    return next;
  });

  return <div className="grid min-w-0 gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
    <div className={selected ? "hidden lg:block" : ""}>
      <Card className="lg:sticky lg:top-5">
        <AccountList data={list.data} pending={list.isPending} error={list.error} query={query} filter={filter} selected={selected}
          onSearch={value => { setQuery(value); setLimit(PAGE); }} onFilter={value => { setFilter(value); setLimit(PAGE); }}
          onSelect={id => select(id)} onMore={() => setLimit(value => Math.min(value + PAGE, 200))} />
      </Card>
    </div>
    <div ref={detailTop} className="min-w-0 scroll-mt-4">
      {selected
        ? <AccountDetail key={selected} api={api} id={selected} onBack={() => select(null)} />
        : <Card><div className="py-10 text-center"><p className="font-bold">Choose an account</p><p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted)]">Its profile, roles and features, friends, posts and sign-in can be changed from here. Every change asks for a reason and is written to the chained security log with its before and after.</p></div></Card>}
    </div>
  </div>;
}
