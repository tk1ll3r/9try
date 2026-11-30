import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../../../kernel/ui/Button";
import { useConfirm } from "../../../../kernel/ui/Confirm";
import { SectionGlyph } from "../CryptoGlyphs";
import { Badge, Cell, LabModule, Loading, Metric, Mono, QueryError, Row, Table, When, errorText, key, short, toneFor } from "../ui";
import type { AdminSession, CryptoConsoleApi } from "../../domain/CryptoGateway";

function SessionTable({ sessions, current, busy, onRevoke, empty }: { sessions: AdminSession[]; current?: string; busy: boolean; onRevoke: (id: string) => void; empty: string }) {
  return (
    <Table columns={["Session", "DPoP key", "Created", "Last seen", "Expires", "State", ""]} empty={!sessions.length} emptyText={empty}>
      {sessions.map(session => {
        const state = session.revoked_at ? "revoked" : new Date(session.expires_at).getTime() <= Date.now() ? "expired" : "active";
        return (
          <Row key={session.id}>
            <Cell><Mono>{short(session.id, 12)}</Mono>{current === session.id && <span className="ml-2"><Badge tone="violet">this console</Badge></span>}</Cell>
            <Cell><Mono>{short(session.jkt, 12)}</Mono></Cell>
            <Cell><When value={session.created_at} /></Cell>
            <Cell><When value={session.last_seen_at} /></Cell>
            <Cell><When value={session.revoked_at ?? session.expires_at} /></Cell>
            <Cell><Badge tone={toneFor(state)}>{state}</Badge></Cell>
            <Cell>{state === "active" && <Button className="min-h-11 border-2 border-[var(--border)] px-2 py-1 text-xs" variant="ghost" disabled={busy} onClick={() => onRevoke(session.id)}>Revoke</Button>}</Cell>
          </Row>
        );
      })}
    </Table>
  );
}

export default function AccessSection({ api }: { api: CryptoConsoleApi }) {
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

  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview() });
  const others = useMutation({
    mutationFn: () => api.revokeOtherSessions(),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("access") });
      void client.invalidateQueries({ queryKey: key("overview") });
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

  async function askOthers() {
    const yes = await confirm({
      title: "End every other admin session?",
      body: "Every session of your account except this console is revoked: their tokens fail on the next request. Use it when a device may be lost or compromised.",
      action: "End other sessions",
      danger: true,
    });
    if (yes) others.mutate();
  }
  const isLive = (session: AdminSession) => !session.revoked_at && new Date(session.expires_at).getTime() > Date.now();
  const live = data.sessions.filter(isLive);
  const ended = data.sessions.filter(session => !isLive(session));
  const activeOthers = live.filter(session => session.id !== me.data?.session_id).length;
  const attestation = overview.data?.attestation;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Admin role" value={data.policy.admin_role} hint={`Scopes: ${data.policy.scopes.join(", ")}`} />
        <Metric label="Token TTL" value={`${data.policy.token_ttl_seconds}s`} hint="Short-lived and DPoP-bound" />
        <Metric label="Session TTL" value={`${data.policy.session_ttl_seconds}s`} hint="Checked on every RPC" />
        <Metric label="DPoP" value={data.policy.dpop_required ? "Required" : "Off"} hint="No bearer-only replay" />
      </div>

      <LabModule
        code="MOD-ACCESS-1"
        title="Roles & Active DPoP Sessions"
        subtitle="Server-granted administrative roles and live P-256 sender-constrained browser sessions."
        icon={<SectionGlyph id="access" size={20} />}
        badge={<Badge tone="green">{live.length} active</Badge>}
        action={<Button variant="ghost" className="min-h-11 border-2 border-red-500/40 px-3 text-xs text-red-700 dark:text-red-300" disabled={!activeOthers || others.isPending} onClick={() => void askOthers()}>End {activeOthers || "no"} other session{activeOthers === 1 ? "" : "s"}</Button>}
        defaultOpen={true}
      >
        <div className="space-y-4">
          <Table columns={["Role", "Scope", "Granted", "Revoked"]} empty={!data.roles.length}>
            {data.roles.map(role => (
              <Row key={`${role.role}-${role.granted_at}`}>
                <Cell><Badge tone={toneFor(role.role)}>{role.role}</Badge></Cell>
                <Cell><Mono>{role.scope}</Mono></Cell>
                <Cell><When value={role.granted_at} /></Cell>
                <Cell>{role.revoked_at ? <Badge tone="red">revoked</Badge> : <Badge tone="green">active</Badge>}</Cell>
              </Row>
            ))}
          </Table>

          {(revoke.error || others.error) ? <p role="alert" className="text-xs text-red-600 dark:text-red-300">{errorText(revoke.error ?? others.error)}</p> : null}
          {others.data && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{others.data.revoked} session{others.data.revoked === 1 ? "" : "s"} ended.</p>}
          <SessionTable sessions={live} current={me.data?.session_id} busy={revoke.isPending} onRevoke={id => void askRevoke(id)} empty="No live session." />
        </div>
      </LabModule>

      <LabModule
        code="MOD-ACCESS-2"
        title="Gateway attestation"
        subtitle="HMAC-SHA256 Edge-to-Postgres RPC attestation (X-Crypto-Gateway · T9-SR-15)."
        icon={<SectionGlyph id="keys" size={20} />}
        badge={<Badge tone={attestation === "enforced" ? "green" : attestation === "off" ? "amber" : "slate"}>{attestation ?? "…"}</Badge>}
        defaultOpen={true}
      >
        <p className="text-xs leading-5 text-[var(--muted)]">{attestation === "enforced"
          ? "The database refuses every crypto function call that does not carry a fresh gateway attestation: an HMAC over the account, the function and the time, good for sixty seconds. A stolen sign-in token and session id are not enough on their own."
          : "Off: the database checks the admin role and the session, but not that the call came through the gateway. Someone holding an admin's sign-in token and a session id could call the evidence functions directly, without DPoP, the guard or the policy."}</p>
        {attestation !== "enforced" && (
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs leading-5">
            <li>Give the Worker a random secret of 32+ characters: <Mono>npx wrangler secret put CRYPTO_DB_GATEWAY_SECRET</Mono>, then deploy.</li>
            <li>Give the database the same value, as the service role (SQL editor): <Mono>select public.crypto_set_gateway_secret('…');</Mono></li>
            <li>Reload this page: this card turns green. To turn it off: <Mono>select public.crypto_set_gateway_secret(null);</Mono></li>
          </ol>
        )}
        <p className="mt-3 text-xs text-[var(--muted)]">Every chained event also carries the gateway request id it was written under; rule H10 compares the two logs.</p>
      </LabModule>

      {ended.length > 0 && (
        <LabModule
          code="MOD-ACCESS-ENDED"
          title="Ended sessions"
          subtitle={`${ended.length} expired or revoked administrative session${ended.length === 1 ? "" : "s"}.`}
          icon={<SectionGlyph id="accounts" size={20} />}
          badge={<Badge>{ended.length} ended</Badge>}
          defaultOpen={false}
        >
          <SessionTable sessions={ended} current={me.data?.session_id} busy onRevoke={() => undefined} empty="" />
        </LabModule>
      )}

      <LabModule
        code="MOD-ACCESS-EVENTS"
        title="Access events"
        subtitle={`Latest ${Math.min(data.events.length, 20)} of ${data.events.length} session issuance and authorization events.`}
        icon={<SectionGlyph id="telemetry" size={20} />}
        badge={<Badge>{Math.min(data.events.length, 20)} shown</Badge>}
        defaultOpen={false}
      >
        <Table columns={["Time", "Type", "Route", "Decision", "Reason"]} empty={!data.events.length} scroll>
          {data.events.slice(0, 20).map(event => (
            <Row key={event.id}>
              <Cell><When value={event.event_time} /></Cell>
              <Cell>{event.event_type}</Cell>
              <Cell><Mono>{event.route ?? "—"}</Mono></Cell>
              <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
              <Cell>{event.reason ?? "—"}</Cell>
            </Row>
          ))}
        </Table>
      </LabModule>
    </div>
  );
}
