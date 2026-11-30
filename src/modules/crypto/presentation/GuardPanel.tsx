import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import type { BlockEntry } from "../domain/Exchange";
import { Badge, Card, Cell, errorText, InlineSkeleton, key, Mono, Row, Table } from "./ui";

const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString();

function remaining(block: BlockEntry) {
  const seconds = Math.max(0, block.until - Math.floor(Date.now() / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
}

/** The callers the guard is refusing right now, with the action that lifts a block. */
export function GuardPanel({ api, live = false }: { api: CryptoConsoleApi; live?: boolean }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard(), refetchInterval: live ? 2000 : 15000, refetchIntervalInBackground: false, staleTime: live ? 1500 : 10000 });
  const lift = useMutation({
    mutationFn: (blockKey: string) => api.unblock(blockKey),
    onSettled: () => void client.invalidateQueries({ queryKey: key("guard") }),
  });
  const items = guard.data?.items ?? [];

  return <Card title="Blocked callers" action={<div className="flex items-center gap-2">
    <Badge tone={items.length ? "red" : "green"}>{items.length ? `${items.length} blocked` : "none blocked"}</Badge>
    <Button variant="ghost" className="min-h-11 border-2 border-[var(--border)] px-3" onClick={() => void guard.refetch()} aria-label="Refresh blocked callers"><RefreshCw size={14} className={guard.isFetching ? "animate-spin" : ""} /></Button>
  </div>}>
    {guard.error ? <p role="alert" className="text-sm text-rose-300">{errorText(guard.error)}</p>
      : guard.isPending ? <InlineSkeleton lines={3} label="Asking the guard…" />
        : !items.length ? <p className="flex items-center gap-2 text-sm text-[var(--muted)]"><ShieldCheck size={16} aria-hidden /> Nobody is blocked. A caller is blocked after repeated failed token or proof checks.</p>
          : <Table columns={["Caller (hashed)", "Why", "Level", "Refused while blocked", "Ends", ""]}>
            {items.map(block => <Row key={block.key}>
              <Cell><Mono>{block.key}</Mono><div className="text-[var(--muted)]">{block.key.startsWith("sandbox:") ? "sandbox plane" : "API plane"}</div></Cell>
              <Cell>{block.reason === "auto_failed_checks" ? "Repeated failed checks" : block.reason}<div className="text-[var(--muted)]">by {block.by === "gateway" ? "the gateway" : "an admin"} at {clock(block.created)}</div></Cell>
              <Cell>{block.level}</Cell>
              <Cell>{block.refused} requests</Cell>
              <Cell>{clock(block.until)}<div className="text-[var(--muted)]">in {remaining(block)}</div></Cell>
              <Cell><Button variant="secondary" className="min-h-11 px-3" disabled={lift.isPending} onClick={async () => {
                if (await confirm({ title: "Lift this block?", body: "The caller may send requests again at once. The action is written to the security log.", action: "Lift block", danger: false })) lift.mutate(block.key);
              }}>Lift</Button></Cell>
            </Row>)}
          </Table>}
    {lift.error && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-300">{errorText(lift.error)}</p>}
  </Card>;
}
