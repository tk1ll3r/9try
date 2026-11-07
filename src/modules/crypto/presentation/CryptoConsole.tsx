import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BadgeCheck,
  Database,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useFeatures } from "../../../kernel/features";
import { useModule, useRegistry } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { useProfile } from "../../identity";
import { cryptoModule } from "../crypto.module";
import type { ChainVerification, CryptoConsoleApi, SecurityEvent, SiemDatasetRun } from "../domain/CryptoGateway";

const tabs = [
  { id: "overview", label: "Overview", to: "/crypto" },
  { id: "access", label: "Access", to: "/crypto/access" },
  { id: "telemetry", label: "Telemetry", to: "/crypto/telemetry" },
  { id: "detections", label: "Detections", to: "/crypto/detections" },
  { id: "lab", label: "Lab", to: "/crypto/lab" },
  { id: "datasets", label: "Attack data", to: "/crypto/datasets" },
  { id: "benchmarks", label: "Benchmarks", to: "/crypto/benchmarks" },
  { id: "traceability", label: "Traceability", to: "/crypto/traceability" },
  { id: "audit", label: "Audit", to: "/crypto/audit" },
  { id: "evidence", label: "Evidence", to: "/crypto/evidence" },
] as const;

const tabGroups = [
  { label: "Monitor", ids: ["overview", "telemetry", "detections"] },
  { label: "Control", ids: ["access", "audit"] },
  { label: "Research", ids: ["lab", "datasets", "benchmarks", "traceability", "evidence"] },
] as const;

type TabId = typeof tabs[number]["id"];

const key = (...parts: (string | number)[]) => ["crypto", ...parts] as const;
const days = { "24h": 1, "7d": 7, "30d": 30 } as const;
type Range = keyof typeof days;

function sectionFrom(pathname: string): TabId {
  const value = pathname.split("/")[2];
  return tabs.some(tab => tab.id === value) ? value as TabId : "overview";
}

function number(value: number | null | undefined, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);
}

function percent(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return `${number(value * 100, 2)}%`;
}

function short(value: string | null | undefined, length = 14) {
  if (!value) return "—";
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

function time(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "The request failed.";
}

type Tone = "green" | "red" | "amber" | "blue" | "slate" | "violet";

const tones: Record<Tone, string> = {
  green: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  red: "border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300",
  amber: "border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  blue: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  slate: "border-[var(--border)] bg-[var(--soft)] text-[var(--muted)]",
  violet: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
};

function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: Tone }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}>{children}</span>;
}

function toneFor(value: string): Tone {
  const normalized = value.toLowerCase();
  if (["pass", "allow", "active", "ok", "verified", "closed"].includes(normalized)) return "green";
  if (["fail", "deny", "critical", "revoked", "broken"].includes(normalized)) return "red";
  if (["open", "pending", "medium", "warn", "warning"].includes(normalized)) return "amber";
  if (["acknowledged", "high", "info"].includes(normalized)) return "blue";
  if (normalized === "crypto_admin") return "violet";
  return "slate";
}

function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[0_8px_28px_rgba(49,23,38,.035)]">
    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">{label}</p>
    <div className="mt-1 text-2xl font-black tracking-tight">{value}</div>
    {hint && <div className="mt-1 text-xs leading-5 text-[var(--muted)]">{hint}</div>}
  </div>;
}

function Table({ columns, children, empty = false, scroll = false }: { columns: string[]; children?: ReactNode; empty?: boolean; scroll?: boolean }) {
  return <div className={`${scroll ? "max-h-[32rem] overflow-auto" : "overflow-x-auto"} rounded-xl border border-[var(--border)]`}>
    <table className="w-full min-w-[42rem] border-collapse text-left text-xs">
      <thead className="sticky top-0 z-[1] bg-[var(--surface)] text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
        <tr>{columns.map(column => <th key={column} className="whitespace-nowrap border-b border-[var(--border)] px-3 py-2.5 font-bold">{column}</th>)}</tr>
      </thead>
      <tbody>
        {empty ? <tr><td colSpan={columns.length} className="px-3 py-8 text-center text-[var(--muted)]">No rows yet.</td></tr> : children}
      </tbody>
    </table>
  </div>;
}

function Row({ children }: { children: ReactNode }) {
  return <tr className="border-b border-[var(--border)] align-top last:border-0">{children}</tr>;
}

function Cell({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`px-3 py-2.5 ${className}`}>{children}</td>;
}

function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-[11px] break-all">{children}</span>;
}

function Json({ value }: { value: unknown }) {
  return <pre className="max-h-40 max-w-full overflow-auto rounded-lg bg-[var(--soft)] p-2 font-mono text-[10px] leading-4 text-[var(--muted)]">{JSON.stringify(value, null, 2) ?? "null"}</pre>;
}

function Loading() {
  return <Card><div className="space-y-3"><div className="skeleton h-5 w-40" /><div className="skeleton h-24" /><div className="skeleton h-16" /></div></Card>;
}

function QueryError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Card><div className="flex items-start gap-3"><TriangleAlert className="mt-0.5 text-amber-600" size={20} /><div className="min-w-0 flex-1"><p className="font-bold">The gateway could not answer.</p><p className="mt-1 text-sm text-[var(--muted)]">{errorText(error)}</p><Button className="mt-3" variant="secondary" onClick={retry}><RefreshCw size={15} /> Retry</Button></div></div></Card>;
}

function ChainResult({ result, error, pending }: { result?: ChainVerification; error: unknown; pending: boolean }) {
  if (pending) return <p className="text-xs text-[var(--muted)]">Checking every event hash…</p>;
  if (error) return <p className="text-xs text-red-600 dark:text-red-300">{errorText(error)}</p>;
  if (!result) return <p className="text-xs text-[var(--muted)]">The chain has not been checked in this view yet.</p>;
  return <div className={`rounded-xl border p-3 text-xs ${result.ok ? "border-emerald-500/25 bg-emerald-500/10" : "border-red-500/25 bg-red-500/10"}`}>
    <p className="font-bold">{result.ok ? "Chain verified" : `Chain broken at event ${result.first_bad_event_id ?? "?"}`}</p>
    <p className="mt-1 text-[var(--muted)]">{number(result.checked, 0)} events checked · stored head {short(result.stored_head, 18)}</p>
  </div>;
}

function ChainPanel({ chain, api }: { chain: { head_event_id: number; head_hash: string; updated_at: string } | null; api: CryptoConsoleApi }) {
  const verify = useMutation({ mutationFn: () => api.verifyChain() });
  return <Card title="Hash chain" action={<Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}><RefreshCw size={15} /> Verify</Button>}>
    {chain ? <div className="space-y-2 text-xs">
      <div className="flex justify-between gap-3"><span className="text-[var(--muted)]">Head event</span><b>#{chain.head_event_id}</b></div>
      <div><span className="text-[var(--muted)]">Head hash</span><div className="mt-1"><Mono>{chain.head_hash}</Mono></div></div>
      <div className="flex justify-between gap-3"><span className="text-[var(--muted)]">Updated</span><span>{time(chain.updated_at)}</span></div>
    </div> : <p className="text-sm text-[var(--muted)]">No chain head yet.</p>}
    <div className="mt-3"><ChainResult result={verify.data} error={verify.error} pending={verify.isPending} /></div>
  </Card>;
}

function OverviewSection({ api }: { api: CryptoConsoleApi }) {
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview() });
  const siem = useQuery({ queryKey: key("siem", "summary", "24h"), queryFn: () => api.siemSummary() });
  const activity = useQuery({
    queryKey: key("telemetry", "chart", "7d"),
    queryFn: () => { const to = new Date(); return api.telemetry(new Date(to.getTime() - 7 * 86_400_000).toISOString(), to.toISOString()); },
  });
  const datasets = useQuery({ queryKey: key("siem", "datasets", "24h"), queryFn: () => api.siemDatasets({ limit: 20 }) });
  if (overview.isPending) return <Loading />;
  if (overview.error) return <QueryError error={overview.error} retry={() => void overview.refetch()} />;
  if (!overview.data) return <Loading />;
  const data = overview.data;
  const coverage = data.requirements.total ? data.requirements.pass / data.requirements.total : 0;

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Admin identity" value={<span className="text-base">{short(data.admin.user_id, 20)}</span>} hint={data.admin.roles.map(role => `${role.role} · ${role.scope}`).join(", ") || "No active role"} />
      <Metric label="Security events" value={data.security_events} hint={`${data.allow_last_24h} allow · ${data.deny_last_24h} deny in last 24h`} />
      <Metric label="Open detections" value={data.open_detections} hint="H1–H10 rules are ready for edge and database events" />
      <Metric label="Requirement coverage" value={`${Math.round(coverage * 100)}%`} hint={`${data.requirements.pass} pass · ${data.requirements.fail} fail · ${data.requirements.total} total`} />
    </div>

    <Card title="Research SIEM" action={<Badge tone={siem.data ? "green" : siem.error ? "amber" : "slate"}>{siem.data ? "connected" : siem.error ? "unavailable" : "connecting"}</Badge>}>
      {siem.isPending ? <p role="status" className="text-sm text-[var(--muted)]">Checking the lab SIEM…</p> : siem.error ? <p role="status" className="text-sm text-[var(--muted)]">The SIEM is unavailable or has not been configured. Runtime telemetry below remains separate.</p> : siem.data ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="Lab events · 24h" value={siem.data.total} />
        <Metric label="Allow" value={siem.data.allow} />
        <Metric label="Deny" value={siem.data.deny} />
        <Metric label="p95" value={siem.data.p95_ms === null ? "—" : `${number(siem.data.p95_ms, 1)} ms`} />
        <Metric label="p99" value={siem.data.p99_ms === null ? "—" : `${number(siem.data.p99_ms, 1)} ms`} />
      </div> : null}
      {siem.data?.by_source.length ? <p className="mt-3 text-xs text-[var(--muted)]">Sources: {siem.data.by_source.map(item => `${item.source} ${item.total}`).join(" · ")}</p> : null}
    </Card>

    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Security activity · 7 days" action={<Badge tone={activity.data ? "green" : activity.error ? "amber" : "slate"}>{activity.data ? `${activity.data.summary.total} events` : activity.error ? "unavailable" : "loading"}</Badge>}>
        {activity.isPending ? <p role="status" className="py-12 text-center text-sm text-[var(--muted)]">Loading event series…</p> : activity.error ? <p role="status" className="py-8 text-sm text-[var(--muted)]">Database activity chart unavailable.</p> : activity.data ? <ActivityChart items={activity.data.by_day} /> : null}
      </Card>
      <Card title="Latest attack dataset" action={<Link to="/crypto/datasets" className="text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300">Open generator →</Link>}>
        {datasets.isPending ? <p role="status" className="py-10 text-center text-sm text-[var(--muted)]">Loading synthetic run…</p> : datasets.error ? <p role="status" className="py-8 text-sm text-[var(--muted)]">Dataset index unavailable. Start the local GAN service to enable generated attack corpora.</p> : datasets.data?.items[0] ? <>
          <div className="mb-4 grid grid-cols-3 gap-2"><Metric label="Samples" value={number(datasets.data.items[0].sample_count, 0)} /><Metric label="Attack" value={number(datasets.data.items[0].attack_count, 0)} /><Metric label="Hunts" value={`${datasets.data.items[0].hunt_count}/10`} /></div>
          <ClassMix counts={datasets.data.items[0].class_counts} />
          <p className="mt-3 text-[10px] text-[var(--muted)]">{datasets.data.items[0].profile} · seed {datasets.data.items[0].seed} · synthetic-only</p>
        </> : <div className="py-8 text-center"><p className="text-sm font-semibold">No GAN run yet</p><p className="mt-1 text-xs text-[var(--muted)]">Train CTGAN and seed the local SIEM with a labeled attack corpus.</p></div>}
      </Card>
    </div>

    <div className="grid gap-4 xl:grid-cols-[1.1fr_.9fr]">
      <Card title="Enforcement chain">
        <ol className="space-y-2 text-sm">
          {[
            ["Supabase JWT", "The person is signed in."],
            ["admin_roles", "An unrevoked crypto_admin row exists in the database."],
            ["5-minute Worker token", "ES256, bound to a P-256 DPoP key and a database session id."],
            ["DPoP proof", "Fresh jti, htm/htu, and ath for every request; replay cache in a Durable Object."],
            ["Database RPC", "assert_crypto_admin checks the role, scope, and live session again."],
          ].map(([title, body], index) => <li key={title} className="flex gap-3 rounded-xl border border-[var(--border)] bg-[var(--soft)] p-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[11px] font-black text-[var(--paper)]">{index + 1}</span>
            <div><b>{title}</b><p className="mt-0.5 text-xs leading-5 text-[var(--muted)]">{body}</p></div>
          </li>)}
        </ol>
      </Card>
      <div className="space-y-4">
        <ChainPanel chain={data.chain} api={api} />
        <Card title="Sessions">
          <div className="grid grid-cols-2 gap-3">
            <Metric label="Active" value={data.sessions.active} />
            <Metric label="Total" value={data.sessions.total} />
          </div>
          <p className="mt-3 text-xs leading-5 text-[var(--muted)]">Every token names a server-side session. Revoking one stops its next RPC immediately.</p>
        </Card>
      </div>
    </div>

    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Public plane">
        <div className="grid grid-cols-2 gap-3">
          <Metric label="Users" value={data.public_metrics?.total_users ?? "—"} />
          <Metric label="Landing views" value={data.public_metrics?.landing_page_views ?? "—"} />
        </div>
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">The user plane is unchanged. This console only adds the admin evidence plane.</p>
      </Card>
      <Card title="Benchmarks">
        <p className="text-3xl font-black">{data.benchmarks.count}</p>
        <p className="mt-1 text-xs text-[var(--muted)]">Recorded samples</p>
        <p className="mt-3 text-xs text-[var(--muted)]">Last run: {time(data.benchmarks.last_at)}</p>
      </Card>
      <Card title="Last event">
        {data.last_event ? <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2"><Badge tone={toneFor(data.last_event.decision)}>{data.last_event.decision}</Badge><span className="text-[var(--muted)]">#{data.last_event.id}</span></div>
          <p className="font-bold">{data.last_event.event_type}</p>
          <p className="text-[var(--muted)]">{data.last_event.route ?? "internal"} · {time(data.last_event.event_time)}</p>
        </div> : <p className="text-sm text-[var(--muted)]">No events recorded.</p>}
      </Card>
    </div>
  </div>;
}

function AccessSection({ api }: { api: CryptoConsoleApi }) {
  const access = useQuery({ queryKey: key("access"), queryFn: () => api.access() });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me() });
  const confirm = useConfirm();
  const client = useQueryClient();
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSession(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("access") });
      void client.invalidateQueries({ queryKey: key("overview") });
      void client.invalidateQueries({ queryKey: key("me") });
    },
  });

  if (access.isPending) return <Loading />;
  if (access.error) return <QueryError error={access.error} retry={() => void access.refetch()} />;
  if (!access.data) return <Loading />;
  const data = access.data;

  async function askRevoke(id: string) {
    const yes = await confirm({
      title: "Revoke this admin session?",
      body: "The old token will fail on its next database RPC. If it is this console, the page will need to mint a new token.",
      action: "Revoke",
      danger: true,
    });
    if (yes) revoke.mutate(id);
  }

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Admin role" value={data.policy.admin_role} hint={`Scopes: ${data.policy.scopes.join(", ")}`} />
      <Metric label="Token TTL" value={`${data.policy.token_ttl_seconds}s`} hint="Short-lived and DPoP-bound" />
      <Metric label="Session TTL" value={`${data.policy.session_ttl_seconds}s`} hint="Checked on every RPC" />
      <Metric label="DPoP" value={data.policy.dpop_required ? "Required" : "Off"} hint="No bearer-only replay" />
    </div>

    <Card title="Roles">
      <Table columns={["Role", "Scope", "Granted", "Revoked"]} empty={!data.roles.length}>
        {data.roles.map(role => <Row key={`${role.role}-${role.granted_at}`}>
          <Cell><Badge tone={toneFor(role.role)}>{role.role}</Badge></Cell>
          <Cell><Mono>{role.scope}</Mono></Cell>
          <Cell>{time(role.granted_at)}</Cell>
          <Cell>{role.revoked_at ? <Badge tone="red">revoked</Badge> : <Badge tone="green">active</Badge>}</Cell>
        </Row>)}
      </Table>
    </Card>

    <Card title="Sessions" action={revoke.error ? <span className="text-xs text-red-600">{errorText(revoke.error)}</span> : null}>
      <Table columns={["Session", "DPoP key", "Created", "Last seen", "Expires", "State", ""]} empty={!data.sessions.length}>
        {data.sessions.map(session => {
          const current = me.data?.session_id === session.id;
          const expired = new Date(session.expires_at).getTime() <= Date.now();
          const state = session.revoked_at ? "revoked" : expired ? "expired" : "active";
          return <Row key={session.id}>
            <Cell><Mono>{short(session.id, 12)}</Mono>{current && <span className="ml-2"><Badge tone="violet">this console</Badge></span>}</Cell>
            <Cell><Mono>{short(session.jkt, 12)}</Mono></Cell>
            <Cell>{time(session.created_at)}</Cell>
            <Cell>{time(session.last_seen_at)}</Cell>
            <Cell>{time(session.expires_at)}</Cell>
            <Cell><Badge tone={toneFor(state)}>{state}</Badge></Cell>
            <Cell><Button className="min-h-8 px-2 py-1 text-xs" variant="ghost" disabled={state !== "active" || revoke.isPending} onClick={() => void askRevoke(session.id)}>Revoke</Button></Cell>
          </Row>;
        })}
      </Table>
    </Card>

    <div className="grid gap-4 xl:grid-cols-[.8fr_1.2fr]">
      <Card title="Policy">
        <dl className="space-y-2 text-xs">
          <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Admin role</dt><dd><Mono>{data.policy.admin_role}</Mono></dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Token TTL</dt><dd>{data.policy.token_ttl_seconds}s</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Session TTL</dt><dd>{data.policy.session_ttl_seconds}s</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">DPoP</dt><dd>{data.policy.dpop_required ? "required" : "disabled"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Scopes</dt><dd><Mono>{data.policy.scopes.join(", ")}</Mono></dd></div>
        </dl>
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">The Worker token is not enough on its own: the Supabase JWT must name the same subject, and the database session must still be live.</p>
      </Card>
      <Card title="Access events" action={<span className="text-xs text-[var(--muted)]">Latest {Math.min(data.events.length, 20)} of {data.events.length}</span>}>
        <Table columns={["Time", "Type", "Route", "Decision", "Reason"]} empty={!data.events.length} scroll>
          {data.events.slice(0, 20).map(event => <Row key={event.id}>
            <Cell>{time(event.event_time)}</Cell>
            <Cell>{event.event_type}</Cell>
            <Cell><Mono>{event.route ?? "—"}</Mono></Cell>
            <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
            <Cell>{event.reason ?? "—"}</Cell>
          </Row>)}
        </Table>
      </Card>
    </div>
  </div>;
}

function BarList({ items, label }: { items: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...items.map(item => item.value));
  return <div className="space-y-2">
    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">{label}</p>
    {items.length ? items.map(item => <div key={item.label} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2 text-xs">
      <span className="truncate text-[var(--muted)]">{item.label}</span>
      <span className="h-2 overflow-hidden rounded-full bg-[var(--soft)]"><span className="block h-full rounded-full bg-[var(--ink)]" style={{ width: `${Math.max(2, (item.value / max) * 100)}%` }} /></span>
      <b>{item.value}</b>
    </div>) : <p className="text-xs text-[var(--muted)]">No rows.</p>}
  </div>;
}

function ActivityChart({ items }: { items: { day: string; total: number; allow: number; deny: number }[] }) {
  const rows = items.slice(-14);
  const max = Math.max(1, ...rows.map(item => item.total));
  if (!rows.length) return <p className="py-10 text-center text-sm text-[var(--muted)]">No activity in this window.</p>;
  const plotHeight = 148;
  const barWidth = Math.min(32, 520 / rows.length - 8);
  const gap = (650 - rows.length * barWidth) / (rows.length + 1);
  return <div className="overflow-x-auto">
    <svg role="img" aria-label="Daily allow and deny security events" viewBox="0 0 720 205" className="h-52 min-w-[34rem] w-full">
      {[0, 0.5, 1].map(tick => <g key={tick}>
        <line x1="42" x2="710" y1={20 + plotHeight * (1 - tick)} y2={20 + plotHeight * (1 - tick)} stroke="currentColor" opacity=".1" />
        <text x="4" y={24 + plotHeight * (1 - tick)} fill="currentColor" opacity=".55" fontSize="10">{Math.round(max * tick)}</text>
      </g>)}
      {rows.map((item, index) => {
        const x = 48 + gap * (index + 1) + barWidth * index;
        const allowHeight = item.allow / max * plotHeight;
        const denyHeight = item.deny / max * plotHeight;
        const y = 20 + plotHeight - allowHeight - denyHeight;
        return <g key={item.day}>
          <rect x={x} y={20 + plotHeight - allowHeight} width={barWidth} height={Math.max(0, allowHeight)} rx="4" fill="#84cc16"><title>{`${item.day}: ${item.allow} allowed`}</title></rect>
          <rect x={x} y={y} width={barWidth} height={Math.max(0, denyHeight)} rx="4" fill="#f87171"><title>{`${item.day}: ${item.deny} denied`}</title></rect>
          <text x={x + barWidth / 2} y="187" textAnchor="middle" fill="currentColor" opacity=".62" fontSize="9">{item.day.slice(5)}</text>
        </g>;
      })}
    </svg>
    <div className="flex gap-4 px-2 text-[11px] text-[var(--muted)]"><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-lime-500" />Allowed</span><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-red-400" />Denied</span></div>
  </div>;
}

function ClassMix({ counts }: { counts: Record<string, number> }) {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map(([, count]) => count));
  return <div className="space-y-2.5">
    {rows.length ? rows.map(([label, count]) => <div key={label} className="grid grid-cols-[minmax(7rem,1.2fr)_2fr_auto] items-center gap-2 text-xs">
      <span className="truncate text-[var(--muted)]" title={label}>{label}</span>
      <span className="h-2 overflow-hidden rounded-full bg-[var(--soft)]"><span className={`block h-full rounded-full ${label === "benign" ? "bg-lime-500" : "bg-rose-500"}`} style={{ width: `${Math.max(2, count / max * 100)}%` }} /></span>
      <b className="tabular-nums">{number(count, 0)}</b>
    </div>) : <p className="py-6 text-center text-xs text-[var(--muted)]">Generate a dataset to see its scenario distribution.</p>}
  </div>;
}

function ClassUtilityChart({ synthetic, reference }: { synthetic: Record<string, number>; reference: Record<string, number> }) {
  const rows = Object.entries(synthetic).sort((a, b) => a[1] - b[1]);
  const width = (value: number) => `${Math.max(0, Math.min(100, value * 100))}%`;
  return <div>
    <div className="mb-2 flex flex-wrap gap-4 text-[10px] text-[var(--muted)]">
      <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-violet-500" />TSTR · synthetic training</span>
      <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-lime-500" />TRTR · reference training</span>
    </div>
    <div role="img" aria-label="Per-class recall comparing synthetic-trained and reference-trained classifiers" className="space-y-2">
      {rows.map(([label, value]) => {
        const baseline = reference[label] ?? 0;
        return <div key={label} className="grid grid-cols-[minmax(7rem,1fr)_minmax(0,2fr)_3.5rem] items-center gap-2 text-[10px] sm:grid-cols-[minmax(9rem,1fr)_minmax(0,2fr)_4rem]">
          <span className="truncate text-[var(--muted)]" title={label}>{label}</span>
          <div className="space-y-1" aria-hidden="true">
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--soft)]"><span className="block h-full rounded-full bg-violet-500" style={{ width: width(value) }} /></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--soft)]"><span className="block h-full rounded-full bg-lime-500" style={{ width: width(baseline) }} /></div>
          </div>
          <span className="text-right tabular-nums">{percent(value)}</span>
        </div>;
      })}
    </div>
  </div>;
}

function DetectionUtility({ run }: { run: SiemDatasetRun }) {
  const utility = run.utility;
  return <Card title="Downstream detection utility" action={<Badge tone={utility?.status === "evaluated" ? "violet" : "amber"}>{utility?.status === "evaluated" ? "TSTR evaluated" : "mixed condition required"}</Badge>}>
    {utility?.status === "evaluated" && utility.synthetic_train && utility.reference_train ? <>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Synthetic TSTR · macro F1" value={percent(utility.synthetic_train.macro_f1)} hint={`${utility.synthetic_train_rows} synthetic training rows`} />
        <Metric label="Reference TRTR · macro F1" value={percent(utility.reference_train.macro_f1)} hint={`${utility.reference_train_rows} simulator training rows`} />
        <Metric label="Attack recall · TSTR" value={percent(utility.synthetic_train.attack_recall)} hint={`attack F1 ${percent(utility.synthetic_train.attack_f1)}`} />
        <Metric label="Benign false-positive rate" value={percent(utility.synthetic_train.attack_false_positive_rate)} hint={`${utility.test_rows} held-out test rows`} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,.8fr)] lg:items-start">
        <div><h3 className="mb-2 text-xs font-bold">Per-class recall</h3><ClassUtilityChart synthetic={utility.synthetic_train.per_class_recall} reference={utility.reference_train.per_class_recall} /></div>
        <div className="rounded-xl bg-[var(--soft)] p-3 text-xs leading-5 text-[var(--muted)]">
          <b className="text-[var(--ink)]">TSTR / TRTR comparison</b>
          <p className="mt-1">The same LogisticRegression classifier trains once on generated rows and once on the simulator training partition. Both are tested on the same untouched 20% holdout. `attack_label` is excluded from inputs; event type, source, decision, decision reason, and status are withheld to reduce direct outcome leakage.</p>
          <p className="mt-2">This measures utility only against the parameterized simulator. It does not establish real-world detection performance or privacy.</p>
        </div>
      </div>
    </> : <div className="rounded-xl bg-[var(--soft)] p-4 text-sm leading-6 text-[var(--muted)]">
      {utility?.reason ?? "This historical run predates downstream utility scoring. Generate a mixed corpus to run the comparison."}
    </div>}
  </Card>;
}

function TrainingLossChart({ items }: { items: { epoch: number; generator_loss: number; discriminator_loss: number }[] }) {
  if (!items.length) return <p className="py-8 text-center text-xs text-[var(--muted)]">No training trace was recorded for this run.</p>;
  const values = items.flatMap(item => [item.generator_loss, item.discriminator_loss]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1e-9);
  const x = (index: number) => 42 + (items.length < 2 ? 0 : index / (items.length - 1) * 610);
  const y = (value: number) => 176 - ((value - min) / span) * 140;
  const pathFor = (field: "generator_loss" | "discriminator_loss") => items.map((item, index) => `${index ? "L" : "M"}${x(index)},${y(item[field])}`).join(" ");
  const last = items.at(-1)!;
  return <div>
    <svg role="img" aria-label="CTGAN generator and discriminator training losses by epoch" viewBox="0 0 680 210" className="h-52 w-full">
      {[0, 0.5, 1].map(tick => {
        const value = min + span * tick;
        const yy = y(value);
        return <g key={tick}><line x1="42" x2="654" y1={yy} y2={yy} stroke="currentColor" opacity=".12" /><text x="36" y={yy - 5} textAnchor="end" fill="currentColor" opacity=".55" fontSize="9">{number(value, 2)}</text></g>;
      })}
      <path d={pathFor("generator_loss")} fill="none" stroke="#a78bfa" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      <path d={pathFor("discriminator_loss")} fill="none" stroke="#fb923c" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {[0, items.length - 1].filter((value, index, all) => all.indexOf(value) === index).map(index => <text key={index} x={x(index)} y="198" textAnchor={index === 0 ? "start" : "end"} fill="currentColor" opacity=".6" fontSize="9">epoch {items[index].epoch}</text>)}
    </svg>
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-2 text-[11px] text-[var(--muted)]">
      <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-violet-400" />Generator {number(last.generator_loss, 3)}</span>
      <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-orange-400" />Discriminator {number(last.discriminator_loss, 3)}</span>
      <span className="ml-auto">{items.length} epochs</span>
    </div>
  </div>;
}

function EventTable({ events, empty = false }: { events: SecurityEvent[]; empty?: boolean }) {
  return <Table columns={["Time", "Type", "Route", "Status", "Decision", "Latency", "Reason"]} empty={empty} scroll>
    {events.map(event => <Row key={event.id}>
      <Cell>{time(event.event_time)}</Cell>
      <Cell>{event.event_type}</Cell>
      <Cell><Mono>{event.route ?? "—"}</Mono></Cell>
      <Cell>{event.status ?? "—"}</Cell>
      <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
      <Cell>{event.latency_ms === null || event.latency_ms === undefined ? "—" : `${number(event.latency_ms, 1)} ms`}</Cell>
      <Cell>{event.reason ?? "—"}</Cell>
    </Row>)}
  </Table>;
}

function TelemetrySection({ api }: { api: CryptoConsoleApi }) {
  const [range, setRange] = useState<Range>("7d");
  const [siemSource, setSiemSource] = useState("");
  const [siemDecision, setSiemDecision] = useState("");
  const [siemRequestId, setSiemRequestId] = useState("");
  const [siemRequestIdDraft, setSiemRequestIdDraft] = useState("");
  const [siemCursors, setSiemCursors] = useState<(string | undefined)[]>([undefined]);
  const bounds = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - days[range] * 86_400_000);
    return { from: from.toISOString(), to: to.toISOString(), fromMs: from.getTime(), toMs: to.getTime() };
  }, [range]);
  const db = useQuery({ queryKey: key("telemetry", range), queryFn: () => api.telemetry(bounds.from, bounds.to) });
  const edge = useQuery({ queryKey: key("edge-telemetry", range), queryFn: () => api.edgeTelemetry(bounds.fromMs, bounds.toMs) });
  const siem = useQuery({ queryKey: key("siem", "summary", range), queryFn: () => api.siemSummary(bounds.from, bounds.to) });
  const siemEvents = useQuery({
    queryKey: key("siem", "events", range, siemSource, siemDecision, siemRequestId, siemCursors.at(-1) ?? "first"),
    queryFn: () => api.siemEvents({
      from: bounds.from, to: bounds.to, source: siemSource || undefined,
      decision: siemDecision || undefined, requestId: siemRequestId.trim() || undefined,
      after: siemCursors.at(-1), limit: 50,
    }),
  });

  function resetSiemPages() { setSiemCursors([undefined]); }

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-bold">Request telemetry</h2><p className="text-xs text-[var(--muted)]">Database audit events and the Worker Durable Object counter.</p></div>
      <div className="flex gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1">
        {(["24h", "7d", "30d"] as Range[]).map(value => <button key={value} type="button" onClick={() => { setRange(value); resetSiemPages(); }} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${range === value ? "bg-[var(--ink)] text-[var(--paper)]" : "text-[var(--muted)]"}`}>{value}</button>)}
      </div>
    </div>

    <Card title="Research SIEM events" action={<Badge tone={siem.data ? "green" : siem.error || siemEvents.error ? "amber" : "slate"}>{siem.data ? "connected" : siem.error || siemEvents.error ? "unavailable" : "connecting"}</Badge>}>
      <p className="mb-4 text-xs leading-5 text-[var(--muted)]">Lab telemetry is queried through the admin Worker. It is separate from the Worker counter and the database evidence chain.</p>
      {siem.isPending ? <p role="status" className="text-sm text-[var(--muted)]">Loading SIEM summary…</p> : siem.error ? <p role="status" className="text-sm text-[var(--muted)]">The SIEM is unavailable or has not been configured. No zero-count result is inferred.</p> : siem.data ? <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Metric label="Events" value={siem.data.total} />
          <Metric label="Allow" value={siem.data.allow} />
          <Metric label="Deny" value={siem.data.deny} />
          <Metric label="p95" value={siem.data.p95_ms === null ? "—" : `${number(siem.data.p95_ms, 1)} ms`} />
          <Metric label="p99" value={siem.data.p99_ms === null ? "—" : `${number(siem.data.p99_ms, 1)} ms`} />
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs font-semibold text-[var(--muted)]">Source
            <select className="field min-w-36" value={siemSource} onChange={event => { setSiemSource(event.target.value); resetSiemPages(); }}>
              <option value="">All sources</option>{siem.data.by_source.map(item => <option key={item.source} value={item.source}>{item.source}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-[var(--muted)]">Decision
            <select className="field min-w-36" value={siemDecision} onChange={event => { setSiemDecision(event.target.value); resetSiemPages(); }}>
              <option value="">All decisions</option><option value="allow">Allow</option><option value="deny">Deny</option><option value="info">Info</option>
            </select>
          </label>
          <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setSiemRequestId(siemRequestIdDraft.trim()); resetSiemPages(); }}>
            <label className="grid gap-1 text-xs font-semibold text-[var(--muted)]">Request ID
              <input className="field min-w-56" value={siemRequestIdDraft} onChange={event => setSiemRequestIdDraft(event.target.value)} maxLength={128} placeholder="Exact correlation ID" />
            </label>
            <Button type="submit" variant="secondary">Apply</Button>
          </form>
        </div>
        {siemEvents.isPending ? <p role="status" className="mt-4 text-sm text-[var(--muted)]">Loading matching events…</p> : siemEvents.error ? <p role="alert" className="mt-4 text-sm text-[var(--danger)]">Could not load lab events: {errorText(siemEvents.error)}</p> : siemEvents.data ? <>
          <div className="mt-4"><Table columns={["Time", "Source", "Event", "Request", "Decision", "Route", "Latency"]} empty={!siemEvents.data.items.length} scroll>
            {siemEvents.data.items.map(event => <Row key={event.event_id}>
              <Cell>{time(event.event_time)}</Cell><Cell><Badge tone="violet">{event.source}</Badge></Cell><Cell><b>{event.event_type}</b><div className="text-[var(--muted)]">{event.policy_id ?? event.authn_method ?? "—"}</div></Cell>
              <Cell><Mono>{short(event.request_id, 14)}</Mono></Cell><Cell><Badge tone={toneFor(event.decision ?? "info")}>{event.decision ?? "info"}</Badge></Cell>
              <Cell><Mono>{event.route_template ?? "—"}</Mono></Cell><Cell>{event.latency_ms == null ? "—" : `${number(event.latency_ms, 1)} ms`}</Cell>
            </Row>)}
          </Table></div>
          <div className="mt-3 flex items-center justify-between gap-3 text-xs text-[var(--muted)]">
            <span>{siemEvents.data.total} matching events · page {siemCursors.length}</span>
            <div className="flex gap-2">
              <Button variant="ghost" disabled={siemCursors.length <= 1} onClick={() => setSiemCursors(current => current.slice(0, -1))}>Previous</Button>
              <Button variant="secondary" disabled={!siemEvents.data.next_cursor} onClick={() => siemEvents.data?.next_cursor && setSiemCursors(current => [...current, siemEvents.data!.next_cursor!])}>Next</Button>
            </div>
          </div>
        </> : null}
      </> : null}
    </Card>

    {db.isPending ? <Loading /> : db.error ? <QueryError error={db.error} retry={() => void db.refetch()} /> : db.data ? <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <Metric label="Requests" value={db.data.summary.total} />
        <Metric label="Allow" value={db.data.summary.allow} />
        <Metric label="Deny" value={db.data.summary.deny} />
        <Metric label="p50" value={`${number(db.data.summary.p50_ms, 1)} ms`} />
        <Metric label="p95" value={`${number(db.data.summary.p95_ms, 1)} ms`} />
        <Metric label="Errors" value={percent(db.data.summary.error_rate)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Allow vs deny trend"><ActivityChart items={db.data.by_day} /></Card>
        <Card title="By route"><BarList label="Requests" items={db.data.by_route.map(route => ({ label: route.route, value: route.total }))} /></Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Status codes">
          <Table columns={["Status", "Count"]} empty={!db.data.by_status.length}>
            {db.data.by_status.map(row => <Row key={row.status}><Cell><Badge tone={row.status >= 400 ? "red" : "green"}>{row.status}</Badge></Cell><Cell>{row.total}</Cell></Row>)}
          </Table>
        </Card>
        <Card title="TLS">
          <Table columns={["Version", "Cipher", "Count"]} empty={!db.data.by_tls.length}>
            {db.data.by_tls.map(row => <Row key={`${row.tls_version}-${row.tls_cipher}`}><Cell>{row.tls_version}</Cell><Cell><Mono>{row.tls_cipher}</Mono></Cell><Cell>{row.total}</Cell></Row>)}
          </Table>
        </Card>
      </div>

      <Card title="Recent database events" action={<span className="text-xs text-[var(--muted)]">{db.data.recent.length} shown</span>}>
        <EventTable events={db.data.recent} empty={!db.data.recent.length} />
      </Card>
    </> : null}

    <Card title="Edge counter (Durable Object)" action={<span className="text-xs text-[var(--muted)]">Operational, not the evidence chain</span>}>
      {edge.isPending ? <p className="text-xs text-[var(--muted)]">Loading edge counter…</p> : edge.error ? <p className="text-xs text-red-600 dark:text-red-300">{errorText(edge.error)}</p> : edge.data ? <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Metric label="Edge requests" value={edge.data.summary.total} />
          <Metric label="Allow" value={edge.data.summary.allow} />
          <Metric label="Deny" value={edge.data.summary.deny} />
          <Metric label="p50 edge" value={`${number(edge.data.summary.p50_ms, 1)} ms`} />
          <Metric label="p95 edge" value={`${number(edge.data.summary.p95_ms, 1)} ms`} />
        </div>
        <div className="mt-4"><EventTable events={edge.data.recent} empty={!edge.data.recent.length} /></div>
      </> : null}
    </Card>
  </div>;
}

function DetectionsSection({ api }: { api: CryptoConsoleApi }) {
  const [filter, setFilter] = useState("all");
  const [huntStatus, setHuntStatus] = useState("");
  const [huntSeverity, setHuntSeverity] = useState("");
  const client = useQueryClient();
  const detections = useQuery({ queryKey: key("detections", filter), queryFn: () => api.detections(filter === "all" ? undefined : filter) });
  const siemHunts = useQuery({
    queryKey: key("siem", "detections", "24h", huntStatus, huntSeverity),
    queryFn: () => api.siemDetections({ status: huntStatus || undefined, severity: huntSeverity || undefined, limit: 50 }),
  });
  const ack = useMutation({
    mutationFn: (id: number) => api.ackDetection(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("detections") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });

  if (detections.isPending) return <Loading />;
  if (detections.error) return <QueryError error={detections.error} retry={() => void detections.refetch()} />;
  if (!detections.data) return <Loading />;
  const data = detections.data;

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label="Total" value={data.counts.total} />
      <Metric label="Open" value={data.counts.open} />
      <Metric label="Acknowledged" value={data.counts.acknowledged} />
      <Metric label="Critical" value={data.counts.critical} />
      <Metric label="Closed" value={data.counts.closed} />
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-bold">Detection queue</h2><p className="text-xs text-[var(--muted)]">Rules H1–H10 from the local evaluation schema.</p></div>
      <div className="flex gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1">
        {["all", "open", "acknowledged", "closed"].map(value => <button key={value} type="button" onClick={() => setFilter(value)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === value ? "bg-[var(--ink)] text-[var(--paper)]" : "text-[var(--muted)]"}`}>{value}</button>)}
      </div>
    </div>
    {ack.error && <p className="text-xs text-red-600 dark:text-red-300">{errorText(ack.error)}</p>}
    <Card title="Detection records" action={<span className="text-xs text-[var(--muted)]">{data.items.length} shown</span>}>
      <Table columns={["Severity", "Rule", "Title", "Confidence", "Status", "Event", "Created", ""]} empty={!data.items.length} scroll>
        {data.items.map(item => <Row key={item.id}>
          <Cell><Badge tone={toneFor(item.severity)}>{item.severity}</Badge></Cell>
          <Cell><Mono>{item.rule_id}</Mono><div className="mt-1 text-[var(--muted)]">{item.rule_title ?? ""}</div></Cell>
          <Cell><b>{item.title}</b><details className="mt-1"><summary className="cursor-pointer text-[10px] text-[var(--muted)]">evidence</summary><Json value={item.evidence} /></details></Cell>
          <Cell>{number(item.confidence, 2)}</Cell>
          <Cell><Badge tone={toneFor(item.status)}>{item.status}</Badge></Cell>
          <Cell><Mono>{item.event_type ?? "—"}</Mono><div className="mt-1 text-[var(--muted)]">{time(item.event_time)}</div></Cell>
          <Cell>{time(item.created_at)}</Cell>
          <Cell>{item.status === "open" ? <Button className="min-h-8 px-2 py-1 text-xs" variant="secondary" disabled={ack.isPending} onClick={() => ack.mutate(item.id)}>Ack</Button> : null}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Rule catalogue" action={<span className="text-xs text-[var(--muted)]">{data.rules.length} rules</span>}>
      <Table columns={["Rule", "Severity", "Enabled", "Description", "Source"]} empty={!data.rules.length}>
        {data.rules.map(rule => <Row key={rule.id}>
          <Cell><Mono>{rule.id}</Mono><div className="mt-1 font-bold">{rule.title}</div></Cell>
          <Cell><Badge tone={toneFor(rule.severity)}>{rule.severity}</Badge></Cell>
          <Cell><Badge tone={rule.enabled ? "green" : "slate"}>{rule.enabled ? "yes" : "no"}</Badge></Cell>
          <Cell className="max-w-[34rem]">{rule.description}</Cell>
          <Cell><Mono>{String(rule.config.source ?? "—")}</Mono></Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Topic 09 lab hunts" action={<Badge tone={siemHunts.data ? "violet" : siemHunts.error ? "amber" : "slate"}>{siemHunts.data ? `${siemHunts.data.total} SIEM results` : siemHunts.error ? "SIEM unavailable" : "loading"}</Badge>}>
      <p className="mb-3 text-xs leading-5 text-[var(--muted)]">LAB-H01–LAB-H10 are evaluated from the isolated research corpus and remain separate from runtime rules above.</p>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="grid gap-1 text-xs font-semibold text-[var(--muted)]">Status
          <select className="field min-w-36" value={huntStatus} onChange={event => setHuntStatus(event.target.value)}>
            <option value="">All statuses</option><option value="open">Open</option><option value="acknowledged">Acknowledged</option><option value="closed">Closed</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-[var(--muted)]">Severity
          <select className="field min-w-36" value={huntSeverity} onChange={event => setHuntSeverity(event.target.value)}>
            <option value="">All severities</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option>
          </select>
        </label>
      </div>
      {siemHunts.isPending ? <p role="status" className="text-sm text-[var(--muted)]">Loading lab hunts…</p> : siemHunts.error ? <p role="status" className="text-sm text-[var(--muted)]">The lab SIEM is unavailable or has not been configured.</p> : siemHunts.data ? <Table columns={["Severity", "Rule", "Hunt", "Status", "Events", "Attack ID", "Created"]} empty={!siemHunts.data.items.length} scroll>
        {siemHunts.data.items.map(item => <Row key={item.detection_id}>
          <Cell><Badge tone={toneFor(item.severity)}>{item.severity}</Badge></Cell>
          <Cell><Mono>{item.rule_id}</Mono></Cell>
          <Cell><b>{item.title}</b><div className="mt-1 text-[var(--muted)]">{item.evidence_summary ?? "No evidence summary"}</div></Cell>
          <Cell><Badge tone={toneFor(item.status)}>{item.status}</Badge></Cell>
          <Cell>{item.event_count ?? "—"}</Cell>
          <Cell><Mono>{item.attack_id ?? "—"}</Mono></Cell>
          <Cell>{time(item.created_at)}</Cell>
        </Row>)}
      </Table> : null}
    </Card>
  </div>;
}

function LabSection({ api }: { api: CryptoConsoleApi }) {
  const lab = useQuery({ queryKey: key("lab"), queryFn: () => api.lab() });
  if (lab.isPending) return <Loading />;
  if (lab.error) return <QueryError error={lab.error} retry={() => void lab.refetch()} />;
  if (!lab.data) return <Loading />;
  const data = lab.data;
  const latestLab = data.runs.find(run => run.suite === "lab");

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label="Runs" value={data.summary.runs} />
      <Metric label="Scenarios (all)" value={data.summary.scenarios} />
      <Metric label="Passed (all)" value={data.summary.passed} />
      <Metric label="Failed (all)" value={data.summary.failed} />
      <Metric label="Latest lab run" value={latestLab ? `${latestLab.passed}/${latestLab.total}` : "—"} />
    </div>
    <p className="text-xs leading-5 text-[var(--muted)]">These totals include superseded local runs kept as an audit trail. The newest lab run is the current result; requirement coverage uses the latest test result per requirement.</p>
    <Card title="Runs">
      <Table columns={["Suite", "Environment", "Commit", "Started", "Passed", "Failed", "Total", "Notes"]} empty={!data.runs.length} scroll>
        {data.runs.map(run => <Row key={run.id}>
          <Cell><b>{run.suite}</b></Cell>
          <Cell>{run.environment}</Cell>
          <Cell><Mono>{run.commit_sha ?? "—"}</Mono></Cell>
          <Cell>{time(run.started_at)}</Cell>
          <Cell><Badge tone="green">{run.passed}</Badge></Cell>
          <Cell><Badge tone={run.failed ? "red" : "slate"}>{run.failed}</Badge></Cell>
          <Cell>{run.total}</Cell>
          <Cell className="max-w-[18rem]">{run.notes ?? "—"}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Scenarios">
      <Table columns={["Test", "Expected", "Observed", "Result", "Created"]} empty={!data.scenarios.length} scroll>
        {data.scenarios.map(scenario => <Row key={scenario.id}>
          <Cell><b>{scenario.scenario}</b><details className="mt-1"><summary className="cursor-pointer text-[10px] text-[var(--muted)]">evidence</summary><Json value={scenario.evidence} /></details></Cell>
          <Cell className="max-w-[18rem]">{scenario.expected}</Cell>
          <Cell className="max-w-[18rem]">{scenario.observed}</Cell>
          <Cell><Badge tone={scenario.passed ? "green" : "red"}>{scenario.passed ? "pass" : "fail"}</Badge></Cell>
          <Cell>{time(scenario.created_at)}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Requirement results">
      <Table columns={["Requirement", "Test", "Status", "Evidence", "Created"]} empty={!data.results.length} scroll>
        {data.results.map(result => <Row key={result.id}>
          <Cell className="whitespace-nowrap"><Mono>{result.requirement_id ?? "—"}</Mono></Cell>
          <Cell>{result.test_id}</Cell>
          <Cell><Badge tone={toneFor(result.status)}>{result.status}</Badge></Cell>
          <Cell><details><summary className="cursor-pointer text-[10px] text-[var(--muted)]">view</summary><Json value={result.evidence} /></details></Cell>
          <Cell>{time(result.created_at)}</Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}

const attackConditions = [
  ["mixed", "Mixed: benign + all attack classes"],
  ["benign", "Benign baseline"],
  ["proof-jti-replay", "DPoP proof replay"],
  ["token-binding-mismatch", "Token binding mismatch"],
  ["invalid-signature-or-algorithm", "Invalid JWT signature / algorithm"],
  ["unapproved-role-change", "Unapproved role escalation"],
  ["object-enumeration", "Object enumeration / BOLA"],
  ["untrusted-workload-certificate", "Untrusted workload certificate"],
  ["kms-policy-denied", "KMS policy denial"],
  ["unexpected-cloud-role", "Unexpected cloud role assumption"],
  ["telemetry-integrity-gap", "SIEM integrity gap"],
  ["signature-failure-burst", "Burst of signature failures"],
] as const;

function DatasetSection({ api }: { api: CryptoConsoleApi }) {
  const client = useQueryClient();
  const [condition, setCondition] = useState("mixed");
  const [sampleCount, setSampleCount] = useState(500);
  const [seed, setSeed] = useState(20261023);
  const [jobId, setJobId] = useState<string | null>(null);
  const datasets = useQuery({
    queryKey: key("siem", "datasets", "30d"),
    queryFn: () => api.siemDatasets({ limit: 50 }),
    refetchInterval: query => query.state.data?.items.some(item => item.status === "running") ? 3000 : false,
  });
  const job = useQuery({
    queryKey: key("gan", "job", jobId ?? "none"),
    queryFn: () => api.datasetJob(jobId!),
    enabled: !!jobId,
    refetchInterval: query => query.state.data?.status === "running" ? 2500 : false,
  });
  const generate = useMutation({
    mutationFn: () => api.generateDataset({ sample_count: sampleCount, seed, condition }),
    onSuccess: result => setJobId(result.job_id),
  });
  useEffect(() => {
    if (job.data?.status === "completed") {
      void client.invalidateQueries({ queryKey: key("siem", "datasets") });
      void client.invalidateQueries({ queryKey: key("siem", "summary") });
      void client.invalidateQueries({ queryKey: key("siem", "events") });
      void client.invalidateQueries({ queryKey: key("siem", "detections") });
    }
  }, [client, job.data?.status]);

  const latest = datasets.data?.items[0];
  const completed = job.data?.status === "completed" ? job.data.manifest : latest;
  const generatorUnavailable = generate.error instanceof Error && /gan_not_configured|gan_unavailable|gan_credentials_not_configured/.test(generate.error.message);

  return <div className="space-y-5">
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-violet-950 via-slate-900 to-slate-950 p-5 text-white shadow-xl sm:p-7">
      <div aria-hidden className="absolute -right-12 -top-16 size-64 rounded-full border-[28px] border-fuchsia-400/10" />
      <div className="relative grid gap-5 lg:grid-cols-[1.2fr_.8fr] lg:items-end">
        <div><p className="text-[10px] font-bold uppercase tracking-[.24em] text-violet-200">Synthetic attack telemetry · research profile P2</p>
          <h2 className="mt-2 text-2xl font-black sm:text-3xl">Conditional GAN dataset studio</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">Train CTGAN on the lab's parameterized event simulator, target rare attack classes, enforce scenario invariants, then index the resulting telemetry and run independent SIEM hunts.</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-white/8 p-3 ring-1 ring-white/10"><b className="block text-xl">11</b><span className="text-[10px] text-white/60">classes</span></div>
          <div className="rounded-2xl bg-white/8 p-3 ring-1 ring-white/10"><b className="block text-xl">10</b><span className="text-[10px] text-white/60">hunts</span></div>
          <div className="rounded-2xl bg-white/8 p-3 ring-1 ring-white/10"><b className="block text-xl">CPU</b><span className="text-[10px] text-white/60">Docker</span></div>
        </div>
      </div>
    </div>

    <div className="grid gap-4 xl:grid-cols-[.9fr_1.1fr]">
      <Card title="Generate a corpus" action={<Badge tone="violet">CTGAN · CPU</Badge>}>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); setJobId(null); generate.mutate(); }}>
          <label className="grid gap-1.5 text-xs font-semibold text-[var(--muted)]">Condition / attack scenario
            <select className="field" value={condition} onChange={event => setCondition(event.target.value)} disabled={generate.isPending || job.data?.status === "running"}>
              {attackConditions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-semibold text-[var(--muted)]">Rows to synthesize
              <input className="field" type="number" min={100} max={5000} step={100} value={sampleCount} onChange={event => setSampleCount(Number(event.target.value))} />
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-[var(--muted)]">Reproducible seed
              <input className="field" type="number" min={0} max={4294967295} step={1} value={seed} onChange={event => setSeed(Number(event.target.value))} />
            </label>
          </div>
          <Button type="submit" disabled={generate.isPending || job.data?.status === "running" || !Number.isInteger(seed) || sampleCount < 100 || sampleCount > 5000}>
            <RefreshCw size={15} className={generate.isPending || job.data?.status === "running" ? "animate-spin" : ""} />
            {generate.isPending ? "Queueing…" : job.data?.status === "running" ? "Training model…" : "Train CTGAN & generate"}
          </Button>
        </form>
        {generatorUnavailable ? <p role="status" className="mt-4 rounded-xl bg-amber-500/10 p-3 text-xs leading-5 text-amber-800 dark:text-amber-200">GAN generation is available in the isolated Docker lab. Start the local `gan` service and configure the local Worker proxy to run it. The hosted product has no public GAN endpoint.</p> : generate.error ? <p role="alert" className="mt-4 text-xs text-red-600 dark:text-red-300">{errorText(generate.error)}</p> : null}
        {job.data?.status === "running" && <p role="status" className="mt-4 rounded-xl bg-violet-500/10 p-3 text-xs leading-5">Job {short(jobId, 14)} is training on the held-out-safe simulator corpus, then indexing events and evaluating hunts. CPU training may take a few minutes.</p>}
        {job.data?.status === "failed" && <p role="alert" className="mt-4 rounded-xl bg-red-500/10 p-3 text-xs leading-5 text-red-700 dark:text-red-300">Generation failed: {job.data.error}</p>}
        <p className="mt-4 text-[10px] leading-4 text-[var(--muted)]">Synthetic-only. No production logs, credentials, network targets, or real user events are used. A GAN sample is telemetry simulation, not a live exploit.</p>
      </Card>

      <Card title="Class distribution" action={completed ? <Badge tone="green">{completed.sample_count} generated</Badge> : <Badge>awaiting run</Badge>}>
        {completed ? <ClassMix counts={completed.class_counts} /> : <div className="grid min-h-56 place-items-center text-center"><div><Database className="mx-auto text-[var(--muted)]" size={26} /><p className="mt-2 text-sm font-semibold">No generated corpus yet</p><p className="mt-1 max-w-sm text-xs leading-5 text-[var(--muted)]">Choose a balanced mix or condition on one attack type. The chart will show labels from the evaluation manifest.</p></div></div>}
      </Card>
    </div>

    {completed && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="Events indexed" value={completed.indexed_events} hint={`requested ${completed.sample_count}`} />
        <Metric label="Attack rows" value={completed.attack_count} hint={`${percent(completed.sample_count ? completed.attack_count / completed.sample_count : 0)} of corpus`} />
        <Metric label="Hunt rules fired" value={`${completed.hunt_count}/10`} hint="queries exclude the ground-truth label" />
        <Metric label="Conditioned JS · macro" value={number(completed.quality.conditioned_categorical_js_distance_mean, 3)} hint="categorical drift within class" />
        <Metric label="Conditioned W₁ · macro" value={number(completed.quality.conditioned_normalized_wasserstein_mean, 3)} hint="scaled continuous drift within class" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Synthetic data quality">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Metric label="Duplicate rate" value={percent(completed.quality.duplicate_rate)} />
            <Metric label="Distinct rows" value={completed.quality.distinct_rows} />
            <Metric label="Semantic constraints" value={completed.constraints.all_rows_valid ? "pass" : "fail"} />
            <Metric label="Train / holdout" value={`${completed.train_rows} / ${completed.holdout_rows}`} />
            <Metric label="Pairwise category JSD ↓" value={number(completed.quality.conditioned_pairwise_categorical_js_distance_mean, 3)} hint="joint 2-column distributions" />
            <Metric label="Numeric correlation MAE ↓" value={number(completed.quality.conditioned_numeric_pairwise_correlation_mae_mean, 3)} hint="mean absolute Pearson error" />
          </div>
          <p className="mt-3 text-[10px] leading-4 text-[var(--muted)]">Class-matched marginal JS/Wasserstein distances and pairwise dependency errors compare generated rows with the held-out simulator partition. Category JSD is √JS in bits; correlation MAE is |rsynthetic − rreference|. The chosen output class mix and ground-truth label are excluded. These are not privacy guarantees or proof of attack realism.</p>
        </Card>
        <Card title="Training loss trace" action={<Badge tone="violet">CTGAN · {completed.batch_size} / PAC {completed.pac}</Badge>}>
          <TrainingLossChart items={completed.loss_curve} />
          <p className="mt-2 text-[10px] leading-4 text-[var(--muted)]">Losses are mean batch losses within each epoch. They are optimization diagnostics; falling loss is not a substitute for held-out distribution checks.</p>
        </Card>
      </div>
      <DetectionUtility run={completed} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Conditioned fidelity by attack class">
          <Table columns={["Class", "Generated / holdout", "JS distance", "Scaled W₁", "Joint JS", "Corr. MAE"]} empty={!Object.keys(completed.quality.conditioned_by_class).length} scroll>
            {Object.entries(completed.quality.conditioned_by_class).sort((a, b) => a[0].localeCompare(b[0])).map(([label, score]) => <Row key={label}>
              <Cell><Mono>{label}</Mono></Cell><Cell>{score.generated_rows} / {score.reference_rows}</Cell>
              <Cell>{number(score.categorical_js_distance, 3)}</Cell><Cell>{number(score.normalized_wasserstein, 3)}</Cell>
              <Cell>{number(score.pairwise_categorical_js_distance, 3)}</Cell><Cell>{number(score.numeric_pairwise_correlation_mae, 3)}</Cell>
            </Row>)}
          </Table>
        </Card>
        <Card title="Hunt coverage" action={<Badge tone={completed.hunt_count ? "violet" : "amber"}>{completed.hunt_count} triggered</Badge>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {completed.hunts.map(hunt => <div key={hunt.rule_id} className="rounded-xl border border-[var(--border)] bg-[var(--soft)] p-3"><div className="flex items-center justify-between gap-2"><Mono>{hunt.rule_id}</Mono><Badge tone={toneFor(hunt.severity)}>{hunt.severity}</Badge></div><p className="mt-2 text-lg font-black">{hunt.event_count}</p><p className="text-[10px] text-[var(--muted)]">matched events</p></div>)}
          </div>
          {!completed.hunts.length && <p className="text-sm text-[var(--muted)]">No hunt matched this conditioned sample.</p>}
        </Card>
      </div>
      <Card title="Run provenance">
        <dl className="grid gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
          <div><dt className="text-[var(--muted)]">Run ID</dt><dd className="mt-1"><Mono>{completed.run_id}</Mono></dd></div>
          <div><dt className="text-[var(--muted)]">Generator / profile</dt><dd className="mt-1">{completed.generator} {completed.generator_version} · {completed.profile}</dd></div>
          <div><dt className="text-[var(--muted)]">Seed / epochs</dt><dd className="mt-1">{completed.seed} / {completed.epochs}</dd></div>
          <div><dt className="text-[var(--muted)]">Dataset source</dt><dd className="mt-1">{completed.training_data}</dd></div>
        </dl>
      </Card>
    </>}

    <Card title="Dataset run history" action={<Badge tone={datasets.data ? "blue" : datasets.error ? "amber" : "slate"}>{datasets.data ? `${datasets.data.total} runs` : datasets.error ? "SIEM unavailable" : "loading"}</Badge>}>
      {datasets.isPending ? <p role="status" className="text-sm text-[var(--muted)]">Loading generation history…</p> : datasets.error ? <p role="status" className="text-sm text-[var(--muted)]">The dataset index is unavailable. The local GAN service may not be running.</p> : datasets.data ? <Table columns={["Created", "Run", "Profile", "Condition", "Rows", "Attack", "Hunts", "Quality", "Seed"]} empty={!datasets.data.items.length} scroll>
        {datasets.data.items.map(run => <Row key={run.dataset_id}>
          <Cell>{time(run.created_at)}</Cell><Cell><Mono>{short(run.run_id, 18)}</Mono></Cell><Cell><Badge tone="violet">{run.profile}</Badge></Cell>
          <Cell>{run.condition}</Cell><Cell>{run.sample_count}</Cell><Cell>{run.attack_count}</Cell><Cell>{run.hunt_count}/10</Cell>
          <Cell>JS {number(run.quality.conditioned_categorical_js_distance_mean, 3)} · W₁ {number(run.quality.conditioned_normalized_wasserstein_mean, 3)} · TSTR {percent(run.utility?.synthetic_train?.macro_f1)}</Cell><Cell>{run.seed}</Cell>
        </Row>)}
      </Table> : null}
    </Card>
  </div>;
}

function BenchmarksSection({ api }: { api: CryptoConsoleApi }) {
  const benchmarks = useQuery({ queryKey: key("benchmarks"), queryFn: () => api.benchmarks() });
  const siemBenchmarks = useQuery({ queryKey: key("siem", "benchmarks", "24h"), queryFn: () => api.siemBenchmarks({ limit: 50 }) });
  if (benchmarks.isPending) return <Loading />;
  if (benchmarks.error) return <QueryError error={benchmarks.error} retry={() => void benchmarks.refetch()} />;
  if (!benchmarks.data) return <Loading />;
  const data = benchmarks.data;

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Samples" value={data.rows.length} />
      <Metric label="Experiments" value={new Set(data.summary.map(row => row.experiment)).size} />
      <Metric label="Algorithms" value={new Set(data.summary.map(row => row.algorithm)).size} />
      <Metric label="Runs" value={data.runs.length} />
    </div>
    <Card title="Summary">
      <Table columns={["Experiment", "Algorithm", "Operation", "Samples", "p50", "p95", "p99", "Ops/s"]} empty={!data.summary.length} scroll>
        {data.summary.map(row => <Row key={`${row.experiment}-${row.algorithm}-${row.operation}`}>
          <Cell><b>{row.experiment}</b></Cell>
          <Cell><Mono>{row.algorithm}</Mono></Cell>
          <Cell>{row.operation}</Cell>
          <Cell>{row.samples}</Cell>
          <Cell>{number(row.p50_ms, 3)} ms</Cell>
          <Cell>{number(row.p95_ms, 3)} ms</Cell>
          <Cell>{number(row.p99_ms, 3)} ms</Cell>
          <Cell>{number(row.ops_per_sec, 0)}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Topic 09 gateway profiles" action={<Badge tone={siemBenchmarks.data ? "violet" : siemBenchmarks.error ? "amber" : "slate"}>{siemBenchmarks.data ? `${siemBenchmarks.data.total} SIEM records` : siemBenchmarks.error ? "SIEM unavailable" : "loading"}</Badge>}>
      <p className="mb-3 text-xs leading-5 text-[var(--muted)]">Local mTLS baseline compared with Envoy, OPA authorization, and workload mTLS. CPU time is process-level; hardware cycles remain empty unless collected separately with host performance counters.</p>
      {siemBenchmarks.isPending ? <p role="status" className="text-sm text-[var(--muted)]">Loading local profile results…</p> : siemBenchmarks.error ? <p role="status" className="text-sm text-[var(--muted)]">The lab SIEM is unavailable or has not been configured. Existing CryptoTrust benchmarks remain available below.</p> : siemBenchmarks.data ? <Table columns={["Run", "Profile", "Mode", "Operation", "Samples", "p50", "p95", "p99", "Ops/s", "Cycles"]} empty={!siemBenchmarks.data.items.length} scroll>
        {siemBenchmarks.data.items.map(item => <Row key={item.benchmark_id}>
          <Cell><Mono>{short(item.run_id, 18)}</Mono><div className="mt-1 text-[var(--muted)]">{time(item.created_at)}</div></Cell>
          <Cell><Badge tone="violet">{item.profile}</Badge></Cell>
          <Cell><b>{item.mode}</b><div className="mt-1 max-w-56 text-[var(--muted)]">{item.algorithm}</div></Cell>
          <Cell>{item.operation}</Cell><Cell>{item.sample_count}</Cell>
          <Cell>{number(item.p50_ms, 3)} ms</Cell><Cell>{number(item.p95_ms, 3)} ms</Cell><Cell>{number(item.p99_ms, 3)} ms</Cell>
          <Cell>{number(item.ops_per_sec, 0)}</Cell><Cell>{item.hardware_cycles == null ? "—" : number(item.hardware_cycles, 0)}</Cell>
        </Row>)}
      </Table> : null}
    </Card>
    <Card title="Raw samples" action={<span className="text-xs text-[var(--muted)]">Reproduce with `node scripts/bench-crypto.mjs`.</span>}>
      <Table columns={["Experiment", "Algorithm", "Operation", "Iterations", "p50", "p95", "p99", "Ops/s", "Environment", "Commit"]} empty={!data.rows.length} scroll>
        {data.rows.map(row => <Row key={row.id}>
          <Cell><b>{row.experiment}</b></Cell>
          <Cell><Mono>{row.algorithm}</Mono></Cell>
          <Cell>{row.operation}</Cell>
          <Cell>{row.iterations ?? "—"}</Cell>
          <Cell>{number(row.p50_ms, 3)}</Cell>
          <Cell>{number(row.p95_ms, 3)}</Cell>
          <Cell>{number(row.p99_ms, 3)}</Cell>
          <Cell>{number(row.ops_per_sec, 0)}</Cell>
          <Cell><details><summary className="cursor-pointer text-[10px] text-[var(--muted)]">view</summary><Json value={row.environment} /></details></Cell>
          <Cell><Mono>{row.commit_sha ?? "—"}</Mono></Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}

function TraceabilitySection({ api }: { api: CryptoConsoleApi }) {
  const traceability = useQuery({ queryKey: key("traceability"), queryFn: () => api.traceability() });
  if (traceability.isPending) return <Loading />;
  if (traceability.error) return <QueryError error={traceability.error} retry={() => void traceability.refetch()} />;
  if (!traceability.data) return <Loading />;
  const data = traceability.data;
  const coverage = data.coverage.total ? data.coverage.pass / data.coverage.total : 0;

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
      <Metric label="Requirements" value={data.coverage.total} />
      <Metric label="Pass" value={data.coverage.pass} />
      <Metric label="Fail" value={data.coverage.fail} />
      <Metric label="Pending" value={data.coverage.pending} />
      <Metric label="With test" value={data.coverage.with_test} />
      <Metric label="Coverage" value={`${Math.round(coverage * 100)}%`} />
    </div>
    <Card title="Threat and control matrix">
      <Table columns={["ID", "Requirement", "Threat", "Control and test", "Status", "Latest result"]} scroll>
        {data.items.map(item => <Row key={item.id}>
          <Cell className="whitespace-nowrap"><Mono>{item.id}</Mono></Cell>
          <Cell className="max-w-[22rem]"><b>{item.title}</b><details className="mt-1"><summary className="cursor-pointer text-[10px] text-[var(--muted)]">more</summary><p className="mt-1 leading-5">{item.security_requirement}</p></details></Cell>
          <Cell className="max-w-[20rem]">{item.threat}</Cell>
          <Cell className="max-w-[24rem]">{item.control}<details className="mt-1"><summary className="cursor-pointer text-[10px] text-[var(--muted)]">test method</summary><p className="mt-1 leading-5">{item.test_method}</p></details></Cell>
          <Cell><Badge tone={toneFor(item.status)}>{item.status}</Badge></Cell>
          <Cell>{item.latest_test ? <><Badge tone={toneFor(item.latest_test.status)}>{item.latest_test.status}</Badge><div className="mt-1 text-[var(--muted)]">{item.latest_test.test_id}</div></> : <span className="text-[var(--muted)]">no test</span>}</Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}

function AuditSection({ api }: { api: CryptoConsoleApi }) {
  const audit = useQuery({ queryKey: key("audit"), queryFn: () => api.audit() });
  const verify = useMutation({ mutationFn: () => api.verifyChain() });
  if (audit.isPending) return <Loading />;
  if (audit.error) return <QueryError error={audit.error} retry={() => void audit.refetch()} />;
  if (!audit.data) return <Loading />;
  const data = audit.data;

  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Events" value={data.counts.events} />
      <Metric label="Batches" value={data.counts.batches} />
      <Metric label="Keys" value={data.counts.keys} />
      <Metric label="Chain head" value={`#${data.chain?.head_event_id ?? "—"}`} hint={short(data.chain?.head_hash, 22)} />
    </div>
    <div className="grid gap-4 xl:grid-cols-[1.1fr_.9fr]">
      <Card title="Verify the append-only chain" action={<Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}><RefreshCw size={15} /> Verify</Button>}>
        <p className="text-sm leading-6 text-[var(--muted)]">The verifier recomputes every event hash from the previous hash, the event payload, and SHA-256. It reports the first event that no longer matches.</p>
        <div className="mt-3"><ChainResult result={verify.data} error={verify.error} pending={verify.isPending} /></div>
      </Card>
      <Card title="Chain head">
        {data.chain ? <div className="space-y-2 text-xs"><div className="flex justify-between gap-3"><span className="text-[var(--muted)]">Event</span><b>#{data.chain.head_event_id}</b></div><div><span className="text-[var(--muted)]">Hash</span><div className="mt-1"><Mono>{data.chain.head_hash}</Mono></div></div><div className="flex justify-between gap-3"><span className="text-[var(--muted)]">Updated</span><span>{time(data.chain.updated_at)}</span></div></div> : <p className="text-sm text-[var(--muted)]">No events yet.</p>}
      </Card>
    </div>
    <Card title="Signing keys">
      <Table columns={["Kid", "Algorithm", "Purpose", "Status", "Created", "Public JWK"]} empty={!data.keys.length}>
        {data.keys.map(item => <Row key={item.kid}>
          <Cell><Mono>{item.kid}</Mono></Cell>
          <Cell>{item.algorithm}</Cell>
          <Cell>{item.purpose}</Cell>
          <Cell><Badge tone={toneFor(item.status)}>{item.status}</Badge></Cell>
          <Cell>{time(item.created_at)}</Cell>
          <Cell><details><summary className="cursor-pointer text-[10px] text-[var(--muted)]">view</summary><Json value={item.public_jwk} /></details></Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Audit batches">
      <Table columns={["From", "To", "Root hash", "Kid", "Signature", "Created", "Verified"]} empty={!data.batches.length}>
        {data.batches.map(batch => <Row key={batch.id}>
          <Cell>#{batch.from_event_id}</Cell>
          <Cell>#{batch.to_event_id}</Cell>
          <Cell><Mono>{short(batch.root_hash, 20)}</Mono></Cell>
          <Cell>{batch.kid ?? "—"}</Cell>
          <Cell>{batch.signature ? <Mono>{short(batch.signature, 20)}</Mono> : "—"}</Cell>
          <Cell>{time(batch.created_at)}</Cell>
          <Cell>{batch.verified_at ? <Badge tone="green">verified</Badge> : "—"}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="Security events" action={<span className="text-xs text-[var(--muted)]">Latest {data.events.length}</span>}>
      <Table columns={["ID", "Time", "Type", "Route", "Decision", "Reason", "Prev hash", "Event hash", "Metadata"]} scroll>
        {data.events.map(event => <Row key={event.id}>
          <Cell>#{event.id}</Cell>
          <Cell>{time(event.event_time)}</Cell>
          <Cell>{event.event_type}</Cell>
          <Cell><Mono>{event.route ?? "—"}</Mono></Cell>
          <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
          <Cell>{event.reason ?? "—"}</Cell>
          <Cell><Mono>{short(event.prev_hash, 12)}</Mono></Cell>
          <Cell><Mono>{short(event.event_hash, 12)}</Mono></Cell>
          <Cell><details><summary className="cursor-pointer text-[10px] text-[var(--muted)]">view</summary><Json value={event.metadata} /></details></Cell>
        </Row>)}
      </Table>
    </Card>
  </div>;
}

function EvidenceSection({ api }: { api: CryptoConsoleApi }) {
  const evidence = useQuery({ queryKey: key("evidence"), queryFn: () => api.evidence() });
  if (evidence.isPending) return <Loading />;
  if (evidence.error) return <QueryError error={evidence.error} retry={() => void evidence.refetch()} />;
  if (!evidence.data) return <Loading />;
  const data = evidence.data;

  return <div className="space-y-5">
    <div className="flex flex-wrap gap-2">{data.counts.map(item => <Badge key={item.kind} tone="violet">{item.kind}: {item.total}</Badge>)}</div>
    <Card title="Evidence index" action={<span className="text-xs text-[var(--muted)]">Files live under docs/evidence/</span>}>
      <Table columns={["Kind", "Title", "Path", "Checksum", "Created"]} empty={!data.items.length} scroll>
        {data.items.map(item => <Row key={item.id}>
          <Cell><Badge tone="blue">{item.kind}</Badge></Cell>
          <Cell><b>{item.title}</b><details className="mt-1"><summary className="cursor-pointer text-[10px] text-[var(--muted)]">metadata</summary><Json value={item.metadata} /></details></Cell>
          <Cell><Mono>{item.path}</Mono></Cell>
          <Cell><Mono>{item.checksum ?? "—"}</Mono></Cell>
          <Cell>{time(item.created_at)}</Cell>
        </Row>)}
      </Table>
    </Card>
    <Card title="What this proves">
      <ul className="space-y-2 text-sm leading-6 text-[var(--muted)]">
        <li className="flex gap-2"><BadgeCheck className="mt-1 shrink-0 text-emerald-600" size={16} /> The admin gate is enforced by the database, not only by the hidden navigation entry.</li>
        <li className="flex gap-2"><BadgeCheck className="mt-1 shrink-0 text-emerald-600" size={16} /> Every gateway request carries a fresh DPoP proof and a five-minute token tied to a revocable session.</li>
        <li className="flex gap-2"><BadgeCheck className="mt-1 shrink-0 text-emerald-600" size={16} /> The hash chain makes edits to the security log detectable through the audit verifier.</li>
        <li className="flex gap-2"><BadgeCheck className="mt-1 shrink-0 text-emerald-600" size={16} /> Lab scenarios and benchmark rows are joined back to the requirements they support.</li>
      </ul>
    </Card>
  </div>;
}

function Denied() {
  return <Card><div className="flex items-start gap-4">
    <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-red-500/10 text-red-600"><LockKeyhole size={24} /></div>
    <div><h2 className="text-lg font-black">Admin access only</h2><p className="mt-1 max-w-2xl text-sm leading-6 text-[var(--muted)]">This console is for the <b>tk1ll3r</b> cryptography administrator. A normal account receives no data even if it opens this address directly: the Worker and the database reject every RPC without an active <b>crypto_admin</b> role and a live DPoP session.</p></div>
  </div></Card>;
}

export function CryptoConsole() {
  const api = useModule(cryptoModule);
  const features = useFeatures();
  const { pathname, state } = useLocation();
  const registry = useRegistry();
  const profile = useProfile();
  const section = sectionFrom(pathname);
  const requestedReturn = (state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo = typeof requestedReturn === "string" && !requestedReturn.startsWith("/crypto")
    ? registry.safePath(requestedReturn)
    : "/";
  const adminName = profile.data?.username || "tk1ll3r";

  return <main className="min-h-dvh bg-[var(--paper)] px-4 py-5 text-[var(--ink)] sm:px-6 sm:py-7 lg:px-8">
    <div className="mx-auto w-full max-w-7xl space-y-5">
    <header className="relative overflow-hidden rounded-[28px] bg-[var(--ink)] p-5 text-[var(--paper)] shadow-[0_20px_60px_-24px_var(--lime-strong)] sm:p-6">
      <div className="absolute -right-10 -top-16 size-56 rounded-full bg-gradient-to-br from-pink-500/40 to-transparent blur-2xl" aria-hidden />
      <div className="relative flex flex-wrap items-start justify-between gap-5">
        <div className="flex gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/15"><ShieldCheck size={26} /></div>
          <div><p className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/60">Topic 09 · admin evidence plane</p><h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">CryptoTrust Gateway</h1><p className="mt-1 max-w-2xl text-sm leading-6 text-white/70">Cryptographic enforcement, DPoP sessions, hash-chained security events, detection rules, lab evidence, and benchmarks.</p><p className="mt-2 text-xs font-semibold text-white/85">Admin: @{adminName}</p></div>
        </div>
        <div className="flex flex-col items-start gap-3 sm:items-end">
          <Link to={returnTo} className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition hover:bg-white/15">Back to app</Link>
          <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/10"><Fingerprint size={13} /> JWT + admin_roles</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/10"><KeyRound size={13} /> ES256 DPoP</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/10"><Activity size={13} /> 5 min token</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/10"><Database size={13} /> append-only</span>
          </div>
        </div>
      </div>
    </header>

    {!features.ready ? <Loading /> : !features.has("crypto_admin") ? <Denied /> : <>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-6">
        <nav aria-label="CryptoTrust sections" className="flex gap-1 overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-sm lg:hidden">
          {tabs.map(tab => <NavLink key={tab.id} to={tab.to} end={tab.to === "/crypto"} className={({ isActive }) => `inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl px-3 text-xs font-semibold transition-colors ${isActive ? "bg-[var(--ink)] text-[var(--paper)] shadow" : "text-[var(--muted)] hover:bg-[var(--soft)]"}`}>{tab.label}</NavLink>)}
        </nav>
        <aside className="hidden self-start rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-sm lg:sticky lg:top-5 lg:block">
          <nav aria-label="CryptoTrust sections" className="space-y-4">
            {tabGroups.map(group => <div key={group.label}>
              <h2 className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">{group.label}</h2>
              <div className="space-y-1">{group.ids.map(id => {
                const tab = tabs.find(item => item.id === id)!;
                return <NavLink key={tab.id} to={tab.to} end={tab.to === "/crypto"} className={({ isActive }) => `flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold transition-colors ${isActive ? "bg-[var(--ink)] text-[var(--paper)] shadow" : "text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--ink)]"}`}>{tab.label}</NavLink>;
              })}</div>
            </div>)}
          </nav>
        </aside>

        <section className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]"><ShieldAlert size={14} /><span>Server-side enforcement: the dashboard is a view, never the authority.</span><span className="hidden sm:inline">·</span><span className="inline-flex items-center gap-1"><Terminal size={13} /> local evidence only</span></div>

          {section === "overview" && <OverviewSection api={api} />}
          {section === "access" && <AccessSection api={api} />}
          {section === "telemetry" && <TelemetrySection api={api} />}
          {section === "detections" && <DetectionsSection api={api} />}
          {section === "lab" && <LabSection api={api} />}
          {section === "datasets" && <DatasetSection api={api} />}
          {section === "benchmarks" && <BenchmarksSection api={api} />}
          {section === "traceability" && <TraceabilitySection api={api} />}
          {section === "audit" && <AuditSection api={api} />}
          {section === "evidence" && <EvidenceSection api={api} />}

          <footer className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[11px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5"><ShieldCheck size={14} /> CryptoTrust Gateway · Topic 09</span>
            <span>Role-gated admin workspace · local lab data is isolated from production</span>
          </footer>
        </section>
      </div>
    </>}
    </div>
  </main>;
}
