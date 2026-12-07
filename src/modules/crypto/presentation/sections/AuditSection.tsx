import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Lock, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { Card } from "../../../../kernel/ui/Card";
import { markDemo } from "../../application/demoProgress";
import { formatEvidenceCitation } from "../../application/evidence";
import { rawControlId } from "../../domain/architecture";
import type { AuditBatch, BatchCheck } from "../../domain/CryptoGateway";
import { MerkleChainSchematic, SectionGlyph } from "../CryptoGlyphs";
import { CopyButton, download } from "../parts";
import { Badge, Cell, ChainPanel, Json, LabModule, Loading, Metric, Mono, QueryError, Row, Table, When, errorText, key, number, short, toneFor } from "../ui";
import type { SectionProps } from ".";

function CheckList({ result, batch }: { result: BatchCheck; batch?: AuditBatch }) {
  const verifiedAt = new Date().toISOString();
  const checks: { id: keyof BatchCheck["checks"]; label: string; what: string }[] = [
    { id: "signature", label: t("Chữ ký số"), what: t("được ký bởi khóa Audit trong Key Store ngoài DB") },
    { id: "range", label: t("Phạm vi sự kiện"), what: t("đúng dãy sự kiện, không thêm bớt bản ghi") },
    { id: "root", label: t("Gốc Merkle RFC 6962"), what: t("tính lại từ các mã băm hiện tại trùng khớp tuyệt đối") },
    { id: "head", label: t("Đầu chuỗi (Head)"), what: t("sự kiện cuối lô trùng khớp với lúc niêm phong") },
  ];
  const proof = {
    batch_id: result.batch_id,
    from_event_id: result.from_event_id,
    to_event_id: result.to_event_id,
    count: result.count,
    root_hash: batch?.root_hash ?? null,
    kid: result.kid ?? batch?.kid ?? null,
    signature: batch?.signature ?? null,
    ok: result.ok,
    checks: result.checks,
    problem: result.problem,
    detection_id: result.detection_id,
    verified_at: verifiedAt,
  };
  const citation = formatEvidenceCitation({
    kind: "report",
    title: `Audit batch #${result.from_event_id}–#${result.to_event_id} (${result.ok ? "verified" : "failed"})`,
    path: `audit:batch:${result.batch_id}`,
    checksum: batch?.root_hash ?? null,
    created_at: verifiedAt,
    metadata: {
      requirements: [rawControlId("SR-09"), rawControlId("CR-05")],
      notes: `Events #${result.from_event_id}–#${result.to_event_id} (${result.count} events) · kid ${result.kid ?? "—"} · checks: signature=${result.checks.signature}, range=${result.checks.range}, root=${result.checks.root}, head=${result.checks.head}`,
    },
  });

  return (
    <div role={result.ok ? "status" : "alert"} className={`rounded-[8px] border p-3 text-xs ${result.ok ? "border-[color-mix(in_srgb,var(--ops-ok)_45%,transparent)] bg-[var(--ops-ok-bg)]" : "border-[color-mix(in_srgb,var(--ops-danger)_45%,transparent)] bg-[var(--ops-danger-bg)]"}`}>
      <p className="font-bold">
        {result.ok
          ? t("Lô #{0}–#{1} xác minh toàn vẹn 4/4 điểm", result.from_event_id, result.to_event_id)
          : t("CẢNH BÁO: Lô #{0}–#{1} không còn khớp nhật ký trong DB!", result.from_event_id, result.to_event_id)}
      </p>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {checks.map(check => (
          <li key={check.id} className="flex items-baseline gap-2">
            <Badge tone={result.checks[check.id] ? "quiet" : "critical"}>{result.checks[check.id] ? t("đạt") : t("lỗi")}</Badge>
            <span><b>{check.label}</b> <span className="text-[var(--ops-muted)]">— {check.what}</span></span>
          </li>
        ))}
      </ul>
      {!result.ok && (
        <p className="mt-2">
          {result.problem ? <Mono>{result.problem}</Mono> : null}{" "}
          {result.detection_id ? <Link to="/crypto/detections" className="inline-flex min-h-11 items-center font-semibold text-[var(--ops-danger)] underline">{t("Đã mở cảnh báo H6 #{0}", result.detection_id)}</Link> : null}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          className="min-h-11 px-3 text-xs"
          onClick={() => download(`audit-proof-${result.from_event_id}-${result.to_event_id}.json`, JSON.stringify(proof, null, 2), "application/json")}
        >
          <Download size={14} aria-hidden="true" /> {t("Tải bằng chứng (.json)")}
        </Button>
        <CopyButton value={citation} label={t("Chép trích dẫn")} />
      </div>
    </div>
  );
}

const isSealed = (batch: AuditBatch) => batch.metadata.format === "crypto-audit-batch-v1";

export default function AuditSection({ api }: SectionProps) {
  const client = useQueryClient();
  const audit = useQuery({ queryKey: key("audit"), queryFn: () => api.audit() });
  const refresh = () => { void client.invalidateQueries({ queryKey: key("audit") }); void client.invalidateQueries({ queryKey: key("overview") }); };
  const seal = useMutation({ mutationFn: () => api.sealAudit(), onSettled: refresh });
  const exportLog = useMutation({
    mutationFn: () => api.exportAudit ? api.exportAudit(0, 5000) : Promise.reject(new Error("export_unavailable")),
    onSuccess: payload => download(`crypto-audit-export-v2-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), "application/json"),
  });
  const verify = useMutation({
    mutationFn: (id: string) => api.verifyBatch(id),
    onSuccess: result => { if (result.ok) markDemo("seal"); void client.invalidateQueries({ queryKey: key("detections") }); },
    onSettled: refresh,
  });

  if (audit.isPending) return <Loading />;
  if (audit.error) return <QueryError error={audit.error} retry={() => void audit.refetch()} />;
  const data = audit.data;
  const sealedBatches = data.batches.filter(isSealed);
  const otherBatches = data.batches.filter(batch => !isSealed(batch));
  const pending = data.pending;
  const chainOk = !data.batches.some(b => (b.metadata.last_check as { ok?: boolean } | undefined)?.ok === false);

  return (
    <div className="space-y-4">
      <MerkleChainSchematic
        headEventId={data.chain?.head_event_id}
        pendingEvents={pending?.events}
        sealedBatches={sealedBatches.length}
        chainOk={chainOk}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label={t("Sự kiện băm liên kết")} value={number(data.counts.events, 0)} hint={`head #${data.chain?.head_event_id ?? "—"}`} />
        <Metric label={t("Lô Merkle đã ký")} value={sealedBatches.length} hint={sealedBatches[0] ? <When value={sealedBatches[0].created_at} /> : t("chưa niêm phong")} />
        <Metric label={t("Đang chờ niêm phong")} value={pending?.events ?? "—"} hint={pending?.oldest_at ? <When value={pending.oldest_at} /> : t("đã ký hết")} />
        <Metric label={t("Khóa công khai đăng ký")} value={data.counts.keys} hint={t("chỉ lưu khóa công khai")} />
      </div>

      <LabModule
        code="AUDIT · SEAL"
        title={t("Niêm phong lô Merkle & Kiểm chứng toàn chuỗi")}
        subtitle={t("Gom các sự kiện mới vào cây Merkle RFC 6962 và ký bằng khóa Audit nằm ngoài cơ sở dữ liệu.")}
        icon={<SectionGlyph id="audit" size={20} />}
        badge={<Badge tone={pending?.events ? "ink" : "quiet"}>{t("{0} chờ ký", pending?.events ?? 0)}</Badge>}
        defaultOpen={true}
      >
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title={t("1 · Niêm phong lô Merkle")} action={<Button variant="primary" onClick={() => seal.mutate()} disabled={seal.isPending || !pending?.events}><Lock size={15} aria-hidden="true" /> {seal.isPending ? t("Đang niêm phong…") : t("Niêm phong ngay")}</Button>}>
            <p className="text-sm leading-6 text-[var(--ops-muted)]">
              {t("Chuỗi băm SHA-256 chỉ phát hiện sửa đổi khi giữ được mã băm gốc tin cậy; nếu ai có quyền ghi DB có thể tính lại cả chuỗi. Việc niêm phong tính gốc Merkle RFC 6962 rồi ký bằng khóa Audit nằm hoàn toàn ngoài PostgreSQL.")}
            </p>
            {seal.error ? <p role="alert" className="mt-3 text-sm text-[var(--ops-danger)]">{errorText(seal.error)}</p> : null}
            {seal.data && <p role="status" className="mt-3 text-xs font-semibold text-[var(--ops-ok)]">{seal.data.sealed ? seal.data.batches.map(batch => t("Đã niêm phong #{0}–#{1} ({2} sự kiện)", batch.from_event_id, batch.to_event_id, batch.count)).join(" · ") : t("Không có sự kiện nào đang chờ.")}</p>}
            {data.sth ? (
              <div className="mt-3 rounded-[7px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-2.5 text-xs">
                <span className="font-semibold text-[var(--ops-muted)]">{t("Đầu cây STH mới nhất")}</span>{" "}
                <b className="font-mono tabular-nums">{t("{0} lá", number(data.sth.tree_size, 0))}</b>{" · "}
                <Mono>{short(data.sth.root_hash, 16)}</Mono>{" · "}
                <Mono>{data.sth.kid}</Mono>
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {api.exportAudit ? (
                <Button variant="secondary" className="min-h-11 px-3 text-xs" disabled={exportLog.isPending} onClick={() => exportLog.mutate()}>
                  <Download size={14} aria-hidden="true" /> {exportLog.isPending ? t("Đang xuất nhật ký…") : t("Xuất gói kiểm chứng (.json)")}
                </Button>
              ) : null}
              {exportLog.error ? <p role="alert" className="text-xs text-[var(--ops-danger)]">{errorText(exportLog.error)}</p> : null}
            </div>
            <p className="mt-3 text-xs text-[var(--ops-muted)]">{t("Hệ thống cũng tự động niêm phong khi tích lũy đủ 200 sự kiện hoặc quá 1 giờ.")}</p>
          </Card>
          <ChainPanel chain={data.chain} api={api} />
        </div>
      </LabModule>

      <LabModule
        code="AUDIT · BATCHES"
        title={t("Các lô Merkle đã ký số")}
        subtitle={t("Xác minh 4 điểm độc lập: chữ ký khóa công khai Audit, phạm vi sự kiện, gốc Merkle và đầu chuỗi.")}
        icon={<SectionGlyph id="evidence" size={20} />}
        badge={<Badge tone={sealedBatches.length ? "ink" : "quiet"}>{t("{0} lô", sealedBatches.length)}</Badge>}
        defaultOpen={true}
      >
        {verify.data && <div className="mb-4"><CheckList result={verify.data} batch={sealedBatches.find(item => item.id === verify.data.batch_id)} /></div>}
        {verify.error ? <p role="alert" className="mb-3 text-sm text-[var(--ops-danger)]">{errorText(verify.error)}</p> : null}
        <Table columns={[t("Phạm vi sự kiện"), t("Gốc Merkle"), t("Khóa Audit"), t("Niêm phong lúc"), t("Kiểm tra cuối"), ""]} empty={!sealedBatches.length} emptyText={t("Chưa có lô nào. Hãy bấm Niêm phong ngay rồi bấm Xác minh.")}>
          {sealedBatches.map(batch => {
            const last = batch.metadata.last_check as { ok?: boolean; at?: string } | undefined;
            return (
              <Row key={batch.id}>
                <Cell className="whitespace-nowrap"><b>#{batch.from_event_id}–#{batch.to_event_id}</b><div className="text-[var(--ops-muted)]">{t("{0} sự kiện", String(batch.metadata.count ?? ""))}</div></Cell>
                <Cell><span className="inline-flex items-center gap-1"><Mono>{short(batch.root_hash, 16)}</Mono><CopyButton value={batch.root_hash} label={t("Chép")} /></span></Cell>
                <Cell><Mono>{batch.kid ?? "—"}</Mono><div className="text-[var(--ops-muted)]">{String(batch.metadata.alg ?? "")}</div></Cell>
                <Cell><When value={batch.created_at} /></Cell>
                <Cell>{last ? <><Badge tone={last.ok ? "quiet" : "critical"}>{last.ok ? t("toàn vẹn") : t("lỗi")}</Badge><div className="mt-1 text-[var(--ops-muted)]"><When value={last.at} /></div></> : <span className="text-[var(--ops-muted)]">{t("chưa kiểm tra")}</span>}</Cell>
                <Cell><Button variant="secondary" className="min-h-11 px-3 text-xs" disabled={verify.isPending} onClick={() => verify.mutate(batch.id)}><ShieldCheck size={14} aria-hidden="true" /> {verify.isPending && verify.variables === batch.id ? t("Đang kiểm tra…") : t("Xác minh")}</Button></Cell>
              </Row>
            );
          })}
        </Table>
        {otherBatches.length > 0 && <p className="mt-3 text-xs text-[var(--ops-muted)]">{t("Ẩn {0} lô khởi tạo ban đầu chưa qua chữ ký Gateway.", otherBatches.length)}</p>}
      </LabModule>

      <LabModule
        code="AUDIT · KEYS"
        title={t("Khóa công khai đã đăng ký")}
        subtitle={t("Bản sao khóa công khai JWK được đồng bộ từ Key Store sau mỗi lần xoay khóa hoặc niêm phong.")}
        icon={<SectionGlyph id="keys" size={20} />}
        badge={<Badge>{data.keys.length}</Badge>}
        defaultOpen={false}
      >
        <Table columns={[t("Mã khóa"), t("Thuật toán"), t("Mục đích"), t("Trạng thái"), t("Thời điểm"), "Public JWK"]} empty={!data.keys.length} emptyText={t("Chưa có khóa công khai nào.")}>
          {data.keys.map(item => (
            <Row key={item.kid}>
              <Cell><Mono>{item.kid}</Mono></Cell>
              <Cell>{item.algorithm}</Cell>
              <Cell>{item.purpose}</Cell>
              <Cell><Badge tone={toneFor(String(item.metadata.state ?? item.status))}>{String(item.metadata.state ?? item.status)}</Badge></Cell>
              <Cell><When value={item.retired_at ?? item.activated_at ?? item.created_at} /></Cell>
              <Cell><details><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--ops-muted)]">{t("xem")}</summary><Json value={item.public_jwk} /></details></Cell>
            </Row>
          ))}
        </Table>
      </LabModule>

      <LabModule
        code="AUDIT · EVENTS"
        title={t("Sự kiện băm liên kết (Append-Only)")}
        subtitle={t("{0} sự kiện gần nhất mang liên kết prev_hash → event_hash.", data.events.length)}
        icon={<SectionGlyph id="telemetry" size={20} />}
        badge={<Badge>{data.events.length}</Badge>}
        defaultOpen={false}
      >
        <Table columns={["#", t("Thời điểm"), t("Sự kiện"), "Request", t("Quyết định"), "Prev → hash", ""]} scroll>
          {data.events.map(event => (
            <Row key={event.id}>
              <Cell className="whitespace-nowrap">#{event.id}{pending && event.id > pending.sealed_until ? <div className="text-xs text-[var(--ops-warn)]">{t("chờ ký")}</div> : <div className="text-xs text-[var(--ops-ok)]">{t("đã ký")}</div>}</Cell>
              <Cell><When value={event.event_time} /></Cell>
              <Cell><b>{event.event_type}</b><div className="text-[var(--ops-muted)]">{event.source}{event.reason ? ` · ${event.reason}` : ""}</div></Cell>
              <Cell>{event.request_id ? <Link to={`/crypto/telemetry?request=${encodeURIComponent(event.request_id)}`} className="inline-flex min-h-11 items-center font-mono text-xs text-[var(--ops-accent)] hover:underline">{short(event.request_id, 12)}</Link> : <span className="text-[var(--ops-muted)]">—</span>}</Cell>
              <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
              <Cell><Mono>{short(event.prev_hash, 8)} → {short(event.event_hash, 8)}</Mono></Cell>
              <Cell><details><summary className="list-item min-h-11 cursor-pointer py-3 text-xs text-[var(--ops-muted)]">{t("chi tiết")}</summary><Json value={event.metadata} /></details></Cell>
            </Row>
          ))}
        </Table>
      </LabModule>
    </div>
  );
}
