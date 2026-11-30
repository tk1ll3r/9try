import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LogOut, ShieldCheck, UserCheck, UserX } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../kernel/ui/Button";
import { markDemo } from "../../application/demoProgress";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import { nameOf, SUSPEND_CHOICES, type AccountChange } from "../../domain/Account";
import { CopyButton, Segmented } from "../parts";
import { Badge, Card, key, Loading, Metric, QueryError, time } from "../ui";
import { ActionDialog } from "./ActionDialog";
import { Initial } from "./AccountList";
import { ContentPanel, FriendsPanel, HistoryPanel, PermissionsPanel, ProfilePanel, type PanelProps } from "./panels";

const tabs = [
  { value: "profile", label: "Profile", Panel: ProfilePanel },
  { value: "permissions", label: "Permissions", Panel: PermissionsPanel },
  { value: "friends", label: "Friends", Panel: FriendsPanel },
  { value: "content", label: "Content", Panel: ContentPanel },
  { value: "history", label: "Admin history", Panel: HistoryPanel },
] as const;

type Tab = typeof tabs[number]["value"];

/** One account: who it is, what it may do, its friends and content, and what admins did to it. */
export function AccountDetail({ api, id, onBack }: { api: CryptoConsoleApi; id: string; onBack: () => void }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>("profile");
  const [change, setChange] = useState<AccountChange | null>(null);
  const [hours, setHours] = useState(24);
  const [done, setDone] = useState<string | null>(null);
  const detail = useQuery({ queryKey: key("account", id), queryFn: () => api.account(id), staleTime: 60_000 });
  const apply = useMutation({
    mutationFn: ({ next, reason }: { next: AccountChange; reason: string }) => api.accountAction(id, next.action, next.args ?? {}, reason),
    onSuccess: (result, { next }) => {
      setChange(null);
      markDemo("accounts");
      setDone(`${next.title}: done · event #${result.event_id}`);
      void client.invalidateQueries({ queryKey: key("account", id) });
      void client.invalidateQueries({ queryKey: key("accounts") });
      if (next.args?.other_id) void client.invalidateQueries({ queryKey: key("account", String(next.args.other_id)) });
    },
  });
  const ask = (next: AccountChange) => { apply.reset(); setDone(null); setChange(next); };

  if (detail.isPending) return <Loading />;
  if (detail.error) return <QueryError error={detail.error} retry={() => void detail.refetch()} />;
  const data = detail.data;
  const name = nameOf({ ...data.profile, email: data.auth?.email });
  const admin = data.roles.some(role => role.role === "crypto_admin" && !role.revoked_at);
  const suspended = data.auth?.suspended_until ?? null;
  const Panel = tabs.find(item => item.value === tab)!.Panel;
  const props: PanelProps = { detail: data, ask, api };

  return <div className="space-y-4">
    <Card>
      <button type="button" onClick={onBack} className="mb-3 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--muted)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] lg:hidden"><ArrowLeft size={14} aria-hidden /> All accounts</button>
      <div className="flex flex-wrap items-start gap-4">
        <Initial name={name} size="size-14" />
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-2 text-xl font-black tracking-tight">{name}
            {admin && <Badge tone="violet"><ShieldCheck size={12} className="mr-1" aria-hidden /> admin</Badge>}
            {suspended ? <Badge tone="red">suspended until {time(suspended)}</Badge> : <Badge tone="green">active</Badge>}
          </h3>
          <p className="mt-0.5 break-all text-sm text-[var(--muted)]">{data.profile.username ? `@${data.profile.username}` : "no username"} · {data.auth?.email ?? "no email"} <CopyButton value={data.profile.id} label="Copy id" /></p>
          <p className="mt-1 text-xs text-[var(--muted)]">Joined {time(data.profile.created_at)} · last sign-in {time(data.auth?.last_sign_in_at)} · {data.auth?.sessions ?? 0} sign-in sessions · {(data.auth?.providers ?? []).join(", ") || "email"}</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric label="Friends" value={data.counts.friends} hint={data.counts.pending ? `${data.counts.pending} pending` : undefined} />
        <Metric label="Posts" value={data.counts.posts} hint={`${data.counts.comments} comments`} />
        <Metric label="24-hour photos" value={data.counts.moments} />
        <Metric label="Groups" value={data.counts.groups} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border-2 border-[var(--border)] bg-[var(--soft)] p-3">
        <span className="mr-auto text-xs font-semibold text-[var(--muted)]">Sign-in</span>
        <Button variant="ghost" className="min-h-11 border-2 border-[var(--border)] bg-[var(--surface)] px-3 text-xs" disabled={!data.auth?.sessions}
          onClick={() => ask({ action: "account.sign_out", title: "Sign out everywhere", body: "Every sign-in session of this account ends. A page already open keeps working until its access token expires (at most an hour).", danger: true })}><LogOut size={13} /> Sign out everywhere</Button>
        {suspended
          ? <Button variant="secondary" className="min-h-11 px-3 text-xs" onClick={() => ask({ action: "account.unsuspend", title: "Lift suspension", body: "The account can sign in again at once." })}><UserCheck size={13} /> Lift suspension</Button>
          : <>
            <div className="w-full sm:w-auto"><Segmented label="Suspension length" value={String(hours)} onChange={value => setHours(Number(value))} options={SUSPEND_CHOICES.map(choice => ({ value: String(choice.hours), label: choice.label }))} /></div>
            <Button variant="danger" className="min-h-11 px-3 text-xs" disabled={admin} title={admin ? "Remove the admin role first" : undefined}
              onClick={() => ask({ action: "account.suspend", args: { hours }, title: "Suspend account", body: `${SUSPEND_CHOICES.find(choice => choice.hours === hours)?.label ?? `${hours} hours`}: sign-in and token refresh are refused and every session ends. Nothing is deleted.`, danger: true })}><UserX size={13} /> Suspend</Button>
          </>}
      </div>
      {done && <p role="status" className="mt-3 rounded-xl border-2 border-emerald-400/60 bg-emerald-500/10 p-2.5 text-xs font-semibold text-emerald-200">{done}</p>}
    </Card>

    <Card>
      <div className="mb-4"><Segmented label="Account sections" value={tab} onChange={setTab} options={tabs.map(item => ({ value: item.value, label: item.label }))} /></div>
      <Panel key={`${tab}-${data.generated_at}`} {...props} />
    </Card>

    <ActionDialog change={change} accountName={name} busy={apply.isPending} error={apply.error}
      onClose={() => { if (!apply.isPending) setChange(null); }}
      onConfirm={reason => change && apply.mutate({ next: change, reason })} />
  </div>;
}
