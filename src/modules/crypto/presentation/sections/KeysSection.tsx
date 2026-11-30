import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, RotateCw, ShieldOff } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../kernel/ui/Button";
import { useConfirm } from "../../../../kernel/ui/Confirm";
import { markDemo } from "../../application/demoProgress";
import { rotationRun } from "../../application/rotation";
import { KeyLifecycleSchematic, SectionGlyph } from "../CryptoGlyphs";
import { useNow } from "../live";
import { RunActions, Segmented } from "../parts";
import { Badge, Cell, errorText, key, LabModule, Loading, Mono, QueryError, relative, Row, Table } from "../ui";
import type { SectionProps } from ".";

const statusNote = { active: "signs new tokens", verify: "verifies the tokens it signed until the overlap ends", retired: "no longer accepted" } as const;
const statusTone = { active: "green", verify: "amber", retired: "slate" } as const;
const originText = (origin: string) => (origin === "env" ? "Worker secret" : origin === "rotated" ? "Rotated in the key store" : "Temporary (not configured)");

export default function KeysSection({ api }: SectionProps) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const now = useNow(5000);
  const [alg, setAlg] = useState("EdDSA");
  const [drill, setDrill] = useState(false);
  const [auditAlg, setAuditAlg] = useState("ES256");
  const keys = useQuery({ queryKey: key("keys"), queryFn: () => api.keys(), refetchInterval: 20000, refetchIntervalInBackground: false, staleTime: 15000 });
  const auditKeys = useQuery({ queryKey: key("audit-keys"), queryFn: () => api.auditKeys() });
  const refresh = () => { void client.invalidateQueries({ queryKey: key("keys") }); void client.invalidateQueries({ queryKey: key("overview") }); void client.invalidateQueries({ queryKey: key("audit") }); };
  const rotate = useMutation({ mutationFn: () => rotationRun(api, alg, { retirePrevious: drill }), onSuccess: () => markDemo("rotate"), onSettled: refresh });
  const retire = useMutation({ mutationFn: (kid: string) => api.retireKey(kid), onSuccess: () => markDemo("rotate"), onSettled: refresh });
  const rotateAudit = useMutation({ mutationFn: () => api.rotateAuditKey(auditAlg), onSettled: () => void client.invalidateQueries({ queryKey: key("audit-keys") }) });

  if (keys.isPending) return <Loading />;
  if (keys.error) return <QueryError error={keys.error} retry={() => void keys.refetch()} />;
  const state = keys.data;
  const configured = !state.items.some(item => item.origin === "ephemeral" && item.status === "active");

  async function askRetire(kid: string) {
    if (await confirm({ title: `Retire ${kid} now?`, body: "Tokens signed by this key are refused from the next request on, instead of when the overlap ends. Use it when the key may be compromised. The action is written to the security log first.", action: "Retire now", danger: true })) retire.mutate(kid);
  }

  return (
    <div className="space-y-5">
      {/* Asymmetric Key Lifecycle Schematic */}
      <KeyLifecycleSchematic
        activeKid={state.active_kid}
        activeAlg={state.items.find(k => k.kid === state.active_kid)?.alg}
        overlapCount={state.items.filter(k => k.status === "verify").length}
        overlapSeconds={state.overlap_seconds}
      />

      <LabModule
        code="MOD-KEYS-1"
        title="Token signing keys"
        subtitle="RFC 8725 key-to-algorithm directory and public JWKS lifecycle (/crypto/api/.well-known/jwks.json)."
        icon={<SectionGlyph id="keys" size={20} />}
        badge={<Badge tone="green">{state.items.filter(item => item.status !== "retired").length} accepted now</Badge>}
        defaultOpen={true}
      >
        <Table columns={["Key id", "Algorithm", "Status", "Origin", "Overlap ends", ""]} empty={!state.items.length}>
          {state.items.map(item => (
            <Row key={item.kid}>
              <Cell><Mono>{item.kid}</Mono></Cell>
              <Cell>{item.alg}</Cell>
              <Cell><Badge tone={statusTone[item.status]}>{item.status}</Badge><div className="mt-1 text-[var(--muted)]">{statusNote[item.status]}</div></Cell>
              <Cell>{originText(item.origin)}</Cell>
              <Cell>{item.verify_until ? <span title={new Date(item.verify_until * 1000).toLocaleString()}>{relative(item.verify_until * 1000, now)}</span> : "—"}</Cell>
              <Cell>{item.status === "verify" && <Button variant="ghost" className="min-h-11 border-2 border-red-500/40 px-3 text-xs text-red-700 dark:text-red-300" disabled={retire.isPending} onClick={() => void askRetire(item.kid)}><ShieldOff size={14} /> Retire now</Button>}</Cell>
            </Row>
          ))}
        </Table>
        {retire.error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">{errorText(retire.error)}</p>}
        {retire.data && <p role="status" className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">{retire.data.kid} is retired; its tokens are refused from now on.</p>}
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">A token names its key by id, and the algorithm belongs to the key record, never to the token header (RFC 8725). The public halves are published at <Mono>/crypto/api/.well-known/jwks.json</Mono>; a retired key is withdrawn from it.</p>
      </LabModule>

      <LabModule
        code="MOD-KEYS-2"
        title="Rotate & Compromise Drill"
        subtitle="Zero-downtime ES256/EdDSA key rotation with overlap verification or immediate emergency retirement (Experiment E9)."
        icon={<SectionGlyph id="control" size={20} />}
        defaultOpen={true}
      >
        {!configured ? (
          <p className="text-sm text-amber-700 dark:text-amber-300">Rotation needs a configured signing key: set the Worker secrets CRYPTO_ADMIN_PRIVATE_JWK and CRYPTO_ADMIN_KID first.</p>
        ) : (
          <>
            <p className="text-sm leading-6 text-[var(--muted)]">A new key signs at once. The key in use now keeps verifying for {Math.round(state.overlap_seconds / 60)} minutes, the lifetime of the tokens it signed, then retires. The console checks both sides and records the run (experiment E9).</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="w-full max-w-56"><Segmented label="Algorithm of the new key" value={alg} onChange={setAlg} options={state.supported_algorithms.map(value => ({ value, label: value }))} /></div>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-semibold"><input type="checkbox" className="size-4 accent-red-600" checked={drill} onChange={event => setDrill(event.target.checked)} /> Then retire the previous key at once (compromise drill)</label>
              <Button disabled={rotate.isPending} onClick={async () => {
                if (await confirm({ title: `Rotate to a new ${alg} key?`, body: drill ? "Tokens issued from now on are signed by the new key, and the previous key is retired right after: its tokens are refused at once. Both steps are written to the security log." : "Tokens issued from now on are signed by the new key. Tokens already issued stay valid until they expire. The rotation is written to the security log.", action: "Rotate", danger: drill })) rotate.mutate();
              }}><RotateCw size={16} className={rotate.isPending ? "animate-spin" : ""} /> {rotate.isPending ? "Rotating and checking…" : "Rotate key"}</Button>
            </div>
          </>
        )}
        {rotate.error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">{errorText(rotate.error)}</p>}
        {rotate.data && (
          <div className="mt-4 space-y-3">
            <ul className="space-y-1.5 text-xs">
              {rotate.data.checks.map(check => (
                <li key={check.test_id} className="flex flex-wrap items-center gap-2">
                  <Badge tone={check.status === "pass" ? "green" : "red"}>{check.status}</Badge>
                  <span><b>{check.expected}</b> — <span className="text-[var(--muted)]">{check.observed}</span></span>
                </li>
              ))}
            </ul>
            <RunActions api={api} run={rotate.data} />
          </div>
        )}
      </LabModule>

      <LabModule
        code="MOD-KEYS-3"
        title="Audit key"
        subtitle="Dedicated key pair for signing RFC 6962 Merkle audit batches (/crypto/api/.well-known/audit-keys.json)."
        icon={<SectionGlyph id="audit" size={20} />}
        badge={<Badge tone="violet"><KeyRound size={11} className="mr-1" aria-hidden />signs sealed batches</Badge>}
        defaultOpen={true}
      >
        <p className="mb-3 text-xs leading-5 text-[var(--muted)]">A separate key that never signs tokens. It lives in the gateway's key store, is created on the first seal, and its public half is kept for good at <Mono>/crypto/api/.well-known/audit-keys.json</Mono> so an old batch can always be checked again.</p>
        {auditKeys.error ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-300">{errorText(auditKeys.error)}</p>
        ) : (
          <Table columns={["Key id", "Algorithm", "Status"]} empty={!auditKeys.data?.keys.length} emptyText="No audit key yet: it is made when the log is first sealed (Audit → Seal now).">
            {(auditKeys.data?.keys ?? []).map(item => (
              <Row key={item.kid}>
                <Cell><Mono>{item.kid}</Mono></Cell>
                <Cell>{item.alg}</Cell>
                <Cell><Badge tone={item.status === "active" ? "green" : "slate"}>{item.status === "active" ? "signs new batches" : "verifies old batches"}</Badge></Cell>
              </Row>
            ))}
          </Table>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="w-full max-w-56"><Segmented label="Algorithm of the new audit key" value={auditAlg} onChange={setAuditAlg} options={["ES256", "EdDSA"].map(value => ({ value, label: value }))} /></div>
          <Button variant="secondary" disabled={rotateAudit.isPending} onClick={async () => {
            if (await confirm({ title: "Rotate the audit key?", body: "New batches are signed by a new key. Batches already sealed keep verifying with the old public key, which stays published.", action: "Rotate audit key", danger: false })) rotateAudit.mutate();
          }}><RotateCw size={15} /> Rotate audit key</Button>
        </div>
        {rotateAudit.error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">{errorText(rotateAudit.error)}</p>}
      </LabModule>
    </div>
  );
}
