import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FilePlus2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { formatEvidenceCitation, sha256Hex } from "../../application/evidence";
import { rawControlId } from "../../domain/architecture";
import type { SecurityEvent } from "../../domain/CryptoGateway";
import { explain } from "../../domain/reasons";
import { toCsv } from "../../domain/Run";
import { ActivityChart, BarList, EventTable } from "../charts";
import { useNow } from "../live";
import { CopyButton, download, inputClass, Reason, Segmented } from "../parts";
import { Badge, Card, Cell, InlineSkeleton, Loading, Metric, Mono, QueryError, Range, Row, Table, Tabs, When, days, errorText, key, number, percent, short, toneFor } from "../ui";
import type { SectionProps } from ".";

type Tab = "gateway" | "chain" | "siem";

function useBounds(range: Range) {
  const now = useNow(15_000);
  // Quantize to 15-second buckets so the query window stays live without thrashing React Query keys.
  const toMs = Math.floor(now / 15_000) * 15_000;
  return useMemo(() => {
    const to = new Date(toMs);
    const from = new Date(toMs - days[range] * 86_400_000);
    return { from: from.toISOString(), to: to.toISOString(), fromMs: from.getTime(), toMs };
  }, [range, toMs]);
}

function eventsToCsv(items: readonly SecurityEvent[]): string {
  return toCsv(
    items.map(item => ({
      id: item.id,
      event_time: item.event_time,
      plane: item.plane ?? item.source ?? "",
      event_type: item.event_type,
      method: item.method ?? "",
      route: item.route ?? "",
      status: item.status ?? "",
      decision: item.decision,
      stage: item.stage ?? "",
      reason: item.reason ?? "",
      request_id: item.request_id ?? "",
      latency_ms: item.latency_ms ?? "",
      prev_hash: item.prev_hash ?? "",
      event_hash: item.event_hash ?? "",
    })),
  );
}

/** Edge Gateway decision log (Durable Object): every allow/deny decision with latency & refusal reasoning. */
function GatewayTab({ api, range, requestId, setRequestId }: SectionProps & { range: Range; requestId: string; setRequestId: (value: string) => void }) {
  const client = useQueryClient();
  const bounds = useBounds(range);
  const [plane, setPlane] = useState("");
  const [decision, setDecision] = useState("");
  const [live, setLive] = useState(true);
  const [draft, setDraft] = useState(requestId);
  const stats = useQuery({ queryKey: key("edge-telemetry", range), queryFn: () => api.edgeTelemetry(bounds.fromMs, bounds.toMs), refetchInterval: live ? 10_000 : false, refetchIntervalInBackground: false, staleTime: 8000 });
  const events = useQuery({
    queryKey: key("edge-events", plane, decision, requestId),
    queryFn: () => api.edgeEvents({ plane: plane || undefined, decision: decision || undefined, requestId: requestId || undefined, limit: 200 }),
    refetchInterval: live && !requestId ? 5000 : false,
    refetchIntervalInBackground: false,
    staleTime: 3000,
  });

  const rows = events.data?.items ?? [];

  const logSnapshot = useMutation({
    mutationFn: async () => {
      const csv = eventsToCsv(rows);
      const checksum = await sha256Hex(csv);
      const recordedAt = new Date().toISOString();
      const title = `Gateway decisions snapshot (${rows.length} events · ${range})`;
      const path = `telemetry:gateway:${range}:${recordedAt.replace(/[-:]/g, "").slice(0, 15)}.csv`;
      const metadata: Record<string, unknown> = {
        source: "edge-telemetry",
        range,
        plane: plane || "all",
        decision: decision || "all",
        request_id: requestId || null,
        rows: rows.length,
        requirements: [rawControlId("SR-09"), rawControlId("SR-10")],
      };
      const res = await api.recordEvidence({
        kind: "export",
        title: title.slice(0, 200),
        path: path.slice(0, 300),
        checksum,
        metadata,
      });
      return {
        eventId: res.event_id,
        item: {
          kind: "export",
          title,
          path,
          checksum,
          created_at: recordedAt,
          metadata: { ...metadata, event_id: res.event_id },
        },
      };
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("evidence") });
      void client.invalidateQueries({ queryKey: key("audit") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });

  return <div className="space-y-4">
    {stats.isPending ? <Loading /> : stats.error ? <QueryError error={stats.error} retry={() => void stats.refetch()} /> : <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label={t("Tổng yêu cầu")} value={number(stats.data.summary.total, 0)} hint={range} />
        <Metric label={t("Cho phép (Allow)")} value={number(stats.data.summary.allow, 0)} />
        <Metric label={t("Từ chối (Deny)")} value={number(stats.data.summary.deny, 0)} hint={t("đợt tràn tính 1 lần khi bắt đầu")} />
        <Metric label="p50 Edge" value={`${number(stats.data.summary.p50_ms, 1)} ms`} />
        <Metric label="p95 Edge" value={`${number(stats.data.summary.p95_ms, 1)} ms`} hint={`p99 ${number(stats.data.summary.p99_ms, 1)} ms`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Phân tích lý do từ chối")}>
          {!stats.data.by_reason?.length ? <p className="text-sm text-[var(--q-muted)]">{t("Không có yêu cầu nào bị từ chối trong khoảng thời gian này.")}</p> : <ul className="space-y-2.5">
            {stats.data.by_reason.map(item => {
              const meaning = explain(item.reason);
              const share = stats.data.summary.deny ? item.total / stats.data.summary.deny : 0;
              return <li key={item.reason} className="text-xs">
                <div className="flex items-baseline justify-between gap-3"><Mono>{item.reason}</Mono><b className="tabular-nums">{item.total}</b></div>
                <div className="mt-1 h-2 overflow-hidden rounded-[3px] border border-[var(--q-line)] bg-[var(--q-soft)]">
                  <div className="h-full w-full origin-left rounded-[2px] bg-[var(--q-sig-ink)] transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, share))})` }} />
                </div>
                {meaning && <p className="mt-1 leading-4 text-[var(--q-muted)]">{meaning.text} <span>· {meaning.step}{meaning.basis ? ` · ${meaning.basis}` : ""}</span></p>}
              </li>;
            })}
          </ul>}
        </Card>
        <Card title={t("Lưu lượng theo đường dẫn")}><BarList label={t("Yêu cầu")} items={stats.data.by_route.map(route => ({ label: route.route, value: route.total }))} /></Card>
      </div>
    </>}

    <Card
      title={requestId ? t("Truy vết một yêu cầu") : t("Chi tiết quyết định Gateway")}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            disabled={!rows.length}
            onClick={() => download(`gateway-decisions-${range}.csv`, eventsToCsv(rows), "text/csv;charset=utf-8")}
          >
            <Download size={14} aria-hidden="true" /> {t("Xuất CSV")}
          </Button>
          <Button
            variant="secondary"
            disabled={!rows.length || logSnapshot.isPending}
            onClick={() => logSnapshot.mutate()}
          >
            <FilePlus2 size={14} aria-hidden="true" /> {logSnapshot.isPending ? t("Đang ghi…") : t("Lưu bằng chứng SHA-256")}
          </Button>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-2 text-xs font-bold">
            <input type="checkbox" className="size-4 accent-[var(--q-ink)]" checked={live} onChange={event => setLive(event.target.checked)} /> {t("Trực tiếp")}
          </label>
        </div>
      }
    >
      {logSnapshot.error && (
        <p role="alert" className="mb-3 text-xs font-bold text-[var(--q-sig-ink)]">
          {errorText(logSnapshot.error)}
        </p>
      )}
      {logSnapshot.data && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--q-ink)_45%,transparent)] bg-[var(--q-soft)] p-3 text-xs"
        >
          <span className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--q-ink)]">
            <CheckCircle2 size={15} aria-hidden="true" /> {t("Đã neo ảnh chụp vào chuỗi Audit (#{0})", logSnapshot.data.eventId)} · SHA-256 <Mono>{short(logSnapshot.data.item.checksum, 18)}</Mono>
          </span>
          <CopyButton value={formatEvidenceCitation(logSnapshot.data.item)} label={t("Chép trích dẫn")} />
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--q-muted)] sm:flex-initial">{t("Mặt phẳng")}
          <select className={`${inputClass} sm:min-w-32`} value={plane} onChange={event => setPlane(event.target.value)}>
            <option value="">{t("Tất cả")}</option><option value="admin">admin</option><option value="sandbox">sandbox</option><option value="mint">mint</option><option value="public">public</option><option value="unknown">{t("đường dẫn lạ")}</option>
          </select>
        </label>
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--q-muted)] sm:flex-initial">{t("Quyết định")}
          <select className={`${inputClass} sm:min-w-32`} value={decision} onChange={event => setDecision(event.target.value)}>
            <option value="">{t("Tất cả")}</option><option value="allow">allow</option><option value="deny">deny</option>
          </select>
        </label>
        <form className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto" onSubmit={event => { event.preventDefault(); setRequestId(draft.trim()); }}>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--q-muted)] sm:flex-initial">{t("Mã yêu cầu (Request ID)")}
            <input className={`${inputClass} sm:min-w-56`} value={draft} onChange={event => setDraft(event.target.value)} maxLength={128} placeholder={t("Dán request_id từ cảnh báo hoặc PEP…")} />
          </label>
          <Button type="submit" variant="secondary">{t("Tìm")}</Button>
          {requestId && <Button variant="ghost" onClick={() => { setDraft(""); setRequestId(""); }}>{t("Xóa lọc")}</Button>}
        </form>
      </div>
      {events.isPending ? <InlineSkeleton lines={4} label={t("Đang đọc nhật ký Edge…")} /> : events.error ? <p role="alert" className="text-sm text-[var(--q-sig-ink)]">{errorText(events.error)}</p> : <Table columns={[t("Thời điểm"), t("Quyết định"), t("Yêu cầu"), t("Tầng"), t("Lý do"), "Request ID", "ms"]} empty={!events.data.items.length} emptyText={requestId ? t("Không tìm thấy sự kiện mang mã yêu cầu này.") : t("Chưa có sự kiện nào khớp bộ lọc.")} scroll>
        {events.data.items.map(item => <Row key={`${item.id}-${item.request_id}`}>
          <Cell><When value={item.event_time} /></Cell>
          <Cell><Badge tone={item.status === 429 ? "alert" : toneFor(item.decision)}>{item.status ?? "—"} {item.decision}</Badge></Cell>
          <Cell><Mono>{item.method} {item.route ?? "—"}</Mono><div className="text-[var(--q-muted)]">{item.plane} · {item.event_type.replace(/_/g, " ")}</div></Cell>
          <Cell>{item.stage ?? (item.decision === "allow" ? "backend" : "—")}</Cell>
          <Cell className="max-w-[22rem]">{item.decision === "deny" ? <Reason code={item.reason} compact /> : <span className="text-[var(--q-muted)]">—</span>}</Cell>
          <Cell>{item.request_id ? <span className="inline-flex items-center"><Mono>{short(item.request_id, 12)}</Mono><CopyButton value={item.request_id} label={t("Chép")} /></span> : "—"}</Cell>
          <Cell>{item.latency_ms == null ? "—" : number(item.latency_ms, 0)}</Cell>
        </Row>)}
      </Table>}
      <p className="mt-3 text-xs leading-5 text-[var(--q-muted)]">{t("Chỉ lưu định danh băm và quyết định: tuyệt đối không lưu token thô, proof, nội dung hay địa chỉ IP gốc (SR-10). Lưu 7 ngày, tối đa 5.000 dòng.")}</p>
    </Card>
  </div>;
}

/** Database hash-chained security events. */
function ChainTab({ api, range }: SectionProps & { range: Range }) {
  const bounds = useBounds(range);
  const db = useQuery({ queryKey: key("telemetry", range), queryFn: () => api.telemetry(bounds.from, bounds.to) });
  if (db.isPending) return <Loading />;
  if (db.error) return <QueryError error={db.error} retry={() => void db.refetch()} />;
  const data = db.data;
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label={t("Sự kiện chuỗi Audit")} value={number(data.summary.total, 0)} hint={range} />
      <Metric label="Allow" value={data.summary.allow} />
      <Metric label="Deny" value={data.summary.deny} />
      <Metric label="Info" value={data.summary.info} hint={t("thao tác quản trị & niêm phong")} />
      <Metric label={t("Tỷ lệ lỗi")} value={percent(data.summary.error_rate)} />
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t("Allow và Deny theo ngày")}><ActivityChart items={data.by_day} /></Card>
      <Card title={t("Phân bổ theo tuyến")}><BarList label={t("Sự kiện")} items={data.by_route.map(route => ({ label: route.route, value: route.total }))} /></Card>
    </div>
    <Card
      title={t("Sự kiện chuỗi Audit gần nhất")}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--q-muted)]">{t("{0} dòng", data.recent.length)}</span>
          <Button
            variant="secondary"
            disabled={!data.recent.length}
            onClick={() => download(`chained-events-${range}.csv`, eventsToCsv(data.recent), "text/csv;charset=utf-8")}
          >
            <Download size={14} aria-hidden="true" /> {t("Xuất CSV")}
          </Button>
        </div>
      }
    >
      <EventTable events={data.recent} empty={!data.recent.length} />
    </Card>
  </div>;
}

/** External OpenSearch SIEM stream when connected on an isolated deployment. */
function SiemTab({ api, range }: SectionProps & { range: Range }) {
  const bounds = useBounds(range);
  const [source, setSource] = useState("");
  const [decision, setDecision] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const summary = useQuery({ queryKey: key("siem", "summary", range), queryFn: () => api.siemSummary(bounds.from, bounds.to), retry: false });
  const events = useQuery({
    queryKey: key("siem", "events", range, source, decision, cursors.at(-1) ?? "first"),
    queryFn: () => api.siemEvents({ from: bounds.from, to: bounds.to, source: source || undefined, decision: decision || undefined, after: cursors.at(-1), limit: 50 }),
    enabled: summary.isSuccess,
  });
  if (summary.isPending) return <Loading />;
  if (summary.error) {
    return (
      <Card>
        <p className="text-sm text-[var(--q-muted)]">
          {t("Cụm SIEM mở rộng (OpenSearch) chưa kết nối trên môi trường cloud; dữ liệu quyết định Edge Gateway và chuỗi Audit phía trên vẫn đang hoạt động trực tiếp.")}
        </p>
      </Card>
    );
  }
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Metric label={t("Sự kiện SIEM")} value={number(summary.data.total, 0)} />
      <Metric label="Allow" value={summary.data.allow} />
      <Metric label="Deny" value={summary.data.deny} />
      <Metric label="p95" value={summary.data.p95_ms === null ? "—" : `${number(summary.data.p95_ms, 1)} ms`} />
      <Metric label="p99" value={summary.data.p99_ms === null ? "—" : `${number(summary.data.p99_ms, 1)} ms`} />
    </div>
    <Card title={t("Nhật ký cụm SIEM")} action={<span className="text-xs text-[var(--q-muted)]">{summary.data.by_source.map(item => `${item.source} ${item.total}`).join(" · ")}</span>}>
      <div className="mb-4 flex flex-wrap gap-3">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--q-muted)] sm:flex-initial">{t("Nguồn")}
          <select className={`${inputClass} sm:min-w-36`} value={source} onChange={event => { setSource(event.target.value); setCursors([undefined]); }}>
            <option value="">{t("Tất cả nguồn")}</option>{summary.data.by_source.map(item => <option key={item.source} value={item.source}>{item.source}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-[var(--q-muted)] sm:flex-initial">{t("Quyết định")}
          <select className={`${inputClass} sm:min-w-36`} value={decision} onChange={event => { setDecision(event.target.value); setCursors([undefined]); }}>
            <option value="">{t("Tất cả")}</option><option value="allow">allow</option><option value="deny">deny</option><option value="info">info</option>
          </select>
        </label>
      </div>
      {events.isPending ? <InlineSkeleton lines={4} label={t("Đang tải sự kiện SIEM…")} /> : events.error ? <p role="alert" className="text-sm text-[var(--q-sig-ink)]">{errorText(events.error)}</p> : events.data ? <>
        <Table columns={[t("Thời điểm"), t("Nguồn"), t("Sự kiện"), "Request", t("Quyết định"), t("Tuyến"), t("Độ trễ")]} empty={!events.data.items.length} scroll>
          {events.data.items.map(event => <Row key={event.event_id}>
            <Cell><When value={event.event_time} /></Cell><Cell><Badge tone="quiet">{event.source}</Badge></Cell><Cell><b>{event.event_type}</b><div className="text-[var(--q-muted)]">{event.policy_id ?? event.authn_method ?? "—"}</div></Cell>
            <Cell><Mono>{short(event.request_id, 14)}</Mono></Cell><Cell><Badge tone={toneFor(event.decision ?? "info")}>{event.decision ?? "info"}</Badge></Cell>
            <Cell><Mono>{event.route_template ?? "—"}</Mono></Cell><Cell>{event.latency_ms == null ? "—" : `${number(event.latency_ms, 1)} ms`}</Cell>
          </Row>)}
        </Table>
        <div className="mt-3 flex items-center justify-between gap-3 text-xs text-[var(--q-muted)]">
          <span>{t("{0} khớp · trang {1}", events.data.total, cursors.length)}</span>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={cursors.length <= 1} onClick={() => setCursors(current => current.slice(0, -1))}>{t("Trước")}</Button>
            <Button variant="secondary" disabled={!events.data.next_cursor} onClick={() => events.data?.next_cursor && setCursors(current => [...current, events.data!.next_cursor!])}>{t("Sau")}</Button>
          </div>
        </div>
      </> : null}
    </Card>
  </div>;
}

export default function TelemetrySection({ api }: SectionProps) {
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: Tab = rawTab === "chain" || rawTab === "siem" ? rawTab : "gateway";
  const setTab = (nextTab: Tab) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextTab === "gateway") next.delete("tab"); else next.set("tab", nextTab);
      return next;
    }, { replace: true });
  };
  const [range, setRange] = useState<Range>("7d");
  const requestId = params.get("request") ?? "";
  const setRequestId = (value: string) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (value) next.set("request", value); else next.delete("request");
      return next;
    }, { replace: true });
  };

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <Tabs label={t("Nguồn dữ liệu lưu lượng")} value={tab} onChange={setTab} panelId="telemetry-tabpanel" tabs={[
          { id: "gateway", label: t("Quyết định Gateway") },
          { id: "chain", label: t("Chuỗi Audit DB") },
          { id: "siem", label: t("SIEM mở rộng") },
        ]} />
      </div>
      <div className="w-full max-w-60">
        <Segmented<Range> label={t("Khoảng thời gian")} value={range} onChange={setRange} options={[{ value: "24h", label: t("24 giờ") }, { value: "7d", label: t("7 ngày") }, { value: "30d", label: t("30 ngày") }]} />
      </div>
    </div>
    <div role="tabpanel" id="telemetry-tabpanel" aria-label={t("Nguồn dữ liệu lưu lượng")}>
      {tab === "gateway" && <GatewayTab api={api} range={range} requestId={requestId} setRequestId={setRequestId} />}
      {tab === "chain" && <ChainTab api={api} range={range} />}
      {tab === "siem" && <SiemTab api={api} range={range} />}
    </div>
  </div>;
}
