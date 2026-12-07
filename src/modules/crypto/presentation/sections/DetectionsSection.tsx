import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, ScanSearch, X } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { markDemo } from "../../application/demoProgress";
import type { Detection, DetectionEvidence, DetectionRule } from "../../domain/CryptoGateway";
import { SectionGlyph } from "../CryptoGlyphs";
import { GuardPanel } from "../GuardPanel";
import { refreshAfterSweep, useSocOrg } from "../live";
import { inputClass, Reason } from "../parts";
import { Badge, Button, Card, Cell, Json, LabModule, Loading, Mono, QueryError, Row, Table, Tabs, When, errorText, key, number, severityTone, short, toneFor } from "../ui";
import type { SectionProps } from ".";

export type ThreatLaneId = "privilege" | "token" | "tamper" | "flood" | "other";

export const THREAT_LANES: readonly {
  id: ThreatLaneId;
  label: string;
  rules: readonly string[];
  summary: string;
}[] = [
  {
    id: "privilege",
    label: t("Leo thang & Lạm quyền"),
    rules: ["H3", "H4", "H10"],
    summary: t("Tài khoản thường đòi token admin (H3), dùng lại phiên đã hủy (H4), ghi thẳng DB né Gateway (H10)."),
  },
  {
    id: "token",
    label: t("Đánh cắp / Giả mạo Token"),
    rules: ["H1", "H2", "H11", "H13"],
    summary: t("Sai khóa DPoP (H1), thiếu/lỗi proof (H2), phát lại DPoP (H11), giả mạo chữ ký / hạ cấp thuật toán (H13)."),
  },
  {
    id: "tamper",
    label: t("Xâm phạm Log Kiểm toán"),
    rules: ["H6"],
    summary: t("Đứt chuỗi băm SHA-256 hoặc lô Merkle ký số không khớp — dấu hiệu sửa xóa log trong DB (H6)."),
  },
  {
    id: "flood",
    label: t("Dò quét & Tấn công tràn"),
    rules: ["H5", "H8", "H12"],
    summary: t("Quá tải endpoint cấp token (H5), dò đường dẫn bí mật (H8), tự động khóa nguồn sau nhiều lần sai (H12)."),
  },
  {
    id: "other",
    label: t("Khác"),
    rules: ["H7", "H9", "H14"],
    summary: t("Từ chối bất thường (H7), sự kiện ngoài chuẩn (H9), tự duyệt thao tác nguy hiểm sau 30 phút (H14)."),
  },
];

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
const RESOLUTIONS = [
  t("Phát sinh từ phiên tự kiểm thử bảo mật"),
  t("Đã xử lý: đã khóa nguồn tấn công ở Edge Guard"),
  t("Cảnh báo nhầm: lưu lượng hợp lệ đã xác minh"),
];
type Filter = "open" | "acknowledged" | "closed" | "all";
type LaneFilter = "all" | ThreatLaneId;
type PageTab = "alerts" | "guard" | "rules";

const evidenceOf = (item: Detection) => item.evidence as DetectionEvidence;

function CloseForm({ count, busy, onClose, onCancel }: { count: number; busy: boolean; onClose: (resolution: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const ok = text.trim().length >= 3 && text.trim().length <= 300;
  return (
    <form className="mt-3 space-y-2 rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-3" onSubmit={event => { event.preventDefault(); if (ok) onClose(text.trim()); }}>
      <label className="block text-xs font-semibold">
        {t("Lý do đóng {0} cảnh báo này?", count)} <span className="font-normal text-[var(--q-muted)]">{t("Ghi lại cùng cảnh báo và neo vào chuỗi Audit.")}</span>
        <input className={`${inputClass} mt-1`} value={text} onChange={event => setText(event.target.value)} maxLength={300} placeholder={t("Ví dụ: Đã khóa nguồn tấn công ở Edge Guard")} autoFocus />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {RESOLUTIONS.map(item => (
          <button key={item} type="button" onClick={() => setText(item)} className="min-h-11 cursor-pointer rounded-[6px] border border-[var(--q-line)] bg-[var(--q-panel)] px-2.5 text-xs font-bold transition-colors hover:bg-[var(--q-hover)]">
            {item}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={!ok || busy}><Check size={14} aria-hidden="true" /> {t("Đóng ({0})", count)}</Button>
        <Button variant="ghost" onClick={onCancel}>{t("Hủy")}</Button>
      </div>
    </form>
  );
}

function DetectionCard({ item, rule, blocked, own, selected, onSelect, actions }: {
  item: Detection;
  rule?: DetectionRule;
  blocked: boolean;
  own: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  actions: { ack: () => void; block: () => void; close: (resolution: string) => void; busy: boolean };
}) {
  const [closing, setClosing] = useState(false);
  const evidence = evidenceOf(item);
  const done = item.status === "closed";
  return (
    <li className={`rounded-[8px] border border-l-[3px] bg-[var(--q-panel)] p-3.5 ${
      item.status === "open" && item.severity === "critical"
        ? "border-[var(--q-line)] border-l-[var(--q-sig)]"
        : item.status === "open" && item.severity === "high"
          ? "border-[var(--q-line)] border-l-[var(--q-sig-ink)]"
          : item.status === "open"
            ? "border-[var(--q-line)] border-l-[var(--q-ink)]"
            : "border-[var(--q-line)] border-l-[var(--q-line-strong)]"
    }`}>
      <div className="flex flex-wrap items-start gap-3">
        {!done && <label className="-m-2 grid size-11 shrink-0 cursor-pointer place-items-center"><input type="checkbox" className="size-5 accent-[var(--q-ink)]" checked={selected} onChange={event => onSelect(event.target.checked)} aria-label={t("Chọn cảnh báo #{0}", item.id)} /></label>}
        <div className="min-w-0 flex-1 basis-52 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={severityTone(item.severity)}>{item.severity}</Badge>
            <Mono>{item.rule_id}</Mono>
            <b className="text-sm text-[var(--q-ink)]">{item.title}</b>
            <Badge tone={toneFor(item.status)}>{item.status}</Badge>
          </div>
          <p className="text-xs leading-5 text-[var(--q-muted)]">{rule?.description ?? item.rule_title}</p>
          {evidence.reasons?.[0] && (
            <div className="rounded-[6px] border border-[var(--q-line)] bg-[var(--q-soft)] p-2">
              <Reason code={evidence.reasons[0]} compact />
              {evidence.reasons.length > 1 && <span className="mt-1 block text-xs text-[var(--q-muted)]">+ {evidence.reasons.slice(1).join(", ")}</span>}
            </div>
          )}
          <dl className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs">
            {evidence.count !== undefined && <div><dt className="inline text-[var(--q-muted)]">{t("Số lần:")} </dt><dd className="inline font-semibold">{evidence.count}×{evidence.threshold ? ` (${t("ngưỡng")} ${evidence.threshold} / ${Math.round((evidence.window_seconds ?? 0) / 60)}p)` : ""}</dd></div>}
            <div><dt className="inline text-[var(--q-muted)]">{t("Đầu tiên:")} </dt><dd className="inline font-semibold"><When value={evidence.first_seen ?? item.created_at} /></dd></div>
            {evidence.last_seen && <div><dt className="inline text-[var(--q-muted)]">{t("Gần nhất:")} </dt><dd className="inline font-semibold"><When value={evidence.last_seen} /></dd></div>}
            {evidence.group && <div><dt className="inline text-[var(--q-muted)]">{t("Nguồn:")} </dt><dd className="inline font-mono">{short(evidence.group, 28)}</dd></div>}
            {(evidence.technique || evidence.owasp) && <div><dt className="inline text-[var(--q-muted)]">{t("Ánh xạ:")} </dt><dd className="inline font-semibold">{[evidence.technique && `ATT&CK ${evidence.technique}`, evidence.owasp && `OWASP ${evidence.owasp}`].filter(Boolean).join(" · ")}</dd></div>}
          </dl>
          {evidence.request_ids?.length ? (
            <p className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[var(--q-muted)]">{t("Truy vết yêu cầu:")}</span>
              {evidence.request_ids.slice(0, 3).map(id => (
                <Link key={id} to={`/crypto/telemetry?request=${encodeURIComponent(id)}`} className="inline-flex min-h-11 items-center rounded-[6px] border border-[var(--q-line)] bg-[var(--q-soft)] px-2 font-mono text-[var(--q-ink)] hover:underline">
                  {short(id, 12)}
                </Link>
              ))}
            </p>
          ) : null}
          {item.resolution && <p className="text-xs"><span className="text-[var(--q-muted)]">{t("Đã đóng")} <When value={item.closed_at} />: </span>{item.resolution}</p>}
          <details className="text-xs"><summary className="list-item min-h-11 cursor-pointer py-3 text-[var(--q-muted)]">{t("Xem chi tiết bằng chứng JSON")}</summary><Json value={item.evidence} /></details>
        </div>
        {!done && (
          <div className="flex w-full flex-wrap gap-1.5 sm:w-auto sm:shrink-0 sm:flex-col">
            {item.status === "open" && <Button variant="secondary" disabled={actions.busy} onClick={actions.ack}><Check size={14} aria-hidden="true" /> {t("Xác nhận")}</Button>}
            {evidence.guard_key && (own
              ? <span className="max-w-[11rem] text-xs leading-4 text-[var(--q-muted)]">{t("Trùng địa chỉ trình duyệt hiện tại: không tự chặn tại đây.")}</span>
              : <Button variant="danger" disabled={actions.busy || blocked} onClick={actions.block}><Ban size={14} aria-hidden="true" /> {blocked ? t("Đã chặn nguồn") : t("Chặn nguồn")}</Button>)}
            <Button variant="ghost" disabled={actions.busy} onClick={() => setClosing(value => !value)}><X size={14} aria-hidden="true" /> {t("Đóng…")}</Button>
          </div>
        )}
      </div>
      {closing && <CloseForm count={1} busy={actions.busy} onCancel={() => setClosing(false)} onClose={resolution => { actions.close(resolution); setClosing(false); }} />}
    </li>
  );
}

function GuardLimitsTab({ api }: SectionProps) {
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const limits = Object.entries(guard.data?.limits ?? {});

  return (
    <div className="space-y-4">
      <GuardPanel api={api} />
      <Card title={t("Hạn mức bảo vệ tại Edge Guard")}>
        <p className="mb-3 text-xs leading-5 text-[var(--q-muted)]">
          {t("Mọi địa chỉ gửi sai token, sai proof DPoP hoặc vượt tốc độ đều bị đếm trong bộ nhớ Durable Object và chặn ngay ở tầng 1 (0 µs mật mã) trước khi chạy xác minh chữ ký.")}
        </p>
        <Table columns={[t("Nhóm hạn mức"), t("Giới hạn"), t("Cửa sổ thời gian"), t("Thời gian khóa")]} empty={!limits.length} emptyText={t("Chưa có cấu hình hạn mức.")}>
          {limits.map(([name, limit]) => (
            <Row key={name}>
              <Cell><Mono>{name}</Mono></Cell>
              <Cell>{limit.limit}</Cell>
              <Cell>{limit.windowSeconds}s</Cell>
              <Cell>{limit.baseSeconds ? `${limit.baseSeconds}s → ${limit.maxSeconds ?? limit.baseSeconds}s` : "—"}</Cell>
            </Row>
          ))}
        </Table>
      </Card>
    </div>
  );
}

export default function DetectionsSection({ api }: SectionProps) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("open");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState(false);

  const rawTab = params.get("tab");
  const pageTab: PageTab = rawTab === "guard" || rawTab === "rules" ? rawTab : "alerts";
  const setPageTab = (nextTab: PageTab) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextTab === "alerts") next.delete("tab"); else next.set("tab", nextTab);
      return next;
    }, { replace: true });
  };

  const paramLane = params.get("lane") as LaneFilter | null;
  const lane: LaneFilter = paramLane && THREAT_LANES.some(item => item.id === paramLane) ? paramLane : "all";
  const setLane = (nextLane: LaneFilter) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextLane === "all") next.delete("lane"); else next.set("lane", nextLane);
      return next;
    }, { replace: true });
  };

  const { org } = useSocOrg();
  const detections = useQuery({
    queryKey: key("detections", filter),
    queryFn: () => api.detections(filter === "all" ? undefined : filter),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me() });
  const socJobs = useQuery({
    queryKey: key("soc-jobs", org),
    queryFn: () => api.socJobs!(org),
    enabled: Boolean(api.socJobs),
    staleTime: 30_000,
    retry: false,
  });
  const hunts = useQuery({ queryKey: key("siem", "detections", "24h"), queryFn: () => api.siemDetections({ limit: 50 }), retry: false });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: key("detections") });
    void client.invalidateQueries({ queryKey: key("overview") });
  };
  const runNow = useMutation({
    mutationFn: () => (api.runSocHunts ? api.runSocHunts(org) : api.sweepDetections()),
    onSuccess: result => { client.setQueryData(key("sweep"), result); refreshAfterSweep(client, result); },
  });
  const ack = useMutation({ mutationFn: (id: number) => api.ackDetection(id), onSuccess: () => { markDemo("detect"); refresh(); } });
  const close = useMutation({
    mutationFn: ({ ids, resolution }: { ids: number[]; resolution: string }) => api.closeDetections(ids, resolution),
    onSuccess: () => { markDemo("detect"); setSelected(new Set()); setBulk(false); refresh(); },
  });
  const block = useMutation({
    mutationFn: (item: Detection) => api.block(evidenceOf(item).guard_key!, 900, `detection ${item.rule_id} #${item.id}`.slice(0, 80)),
    onSuccess: () => { markDemo("detect"); void client.invalidateQueries({ queryKey: key("guard") }); },
  });
  const rule = useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.setRule(id, enabled), onSuccess: refresh });

  const blockedCount = guard.data?.items.length ?? 0;

  return (
    <Tabs
      label={t("Chế độ phát hiện và chặn")}
      value={pageTab}
      onChange={setPageTab}
      tabs={[
        { id: "alerts", label: t("Hàng đợi"), count: detections.data?.counts.open ?? null },
        { id: "guard", label: t("Nguồn bị chặn"), count: blockedCount || null },
        { id: "rules", label: t("Luật (H1–H14)"), count: detections.data?.rules.length ?? null },
      ]}
    >
      {pageTab === "guard" ? (
        <GuardLimitsTab api={api} />
      ) : detections.isPending ? (
        <Loading />
      ) : detections.error ? (
        <QueryError error={detections.error} retry={() => void detections.refetch()} />
      ) : pageTab === "rules" ? (() => {
        const data = detections.data;
        const enabledCount = data.rules.filter(r => r.enabled).length;
        return (
          <div className="space-y-4">
            <Card
              title={t("Bộ quy tắc phát hiện (H1–H14)")}
              action={<Badge tone="quiet">{t("{0}/{1} đang bật", enabledCount, data.rules.length)}</Badge>}
            >
              <p className="mb-3 text-xs leading-5 text-[var(--q-muted)]">
                {t("Ánh xạ trực tiếp sang MITRE ATT&CK và OWASP API Security Top 10 (2023).")}
              </p>
              {rule.error ? <p role="alert" className="mb-3 text-xs text-[var(--q-sig-ink)]">{errorText(rule.error)}</p> : null}
              <Table columns={[t("Mã"), t("Quy tắc"), t("Tín hiệu kích hoạt"), t("Ngưỡng"), t("Mức độ"), t("Trạng thái"), ""]} empty={!data.rules.length} scroll>
                {data.rules.map(item => {
                  const config = item.config as { signal?: string; threshold?: number; window_seconds?: number };
                  return (
                    <Row key={item.id}>
                      <Cell><Mono>{item.id}</Mono></Cell>
                      <Cell className="max-w-[20rem]"><b>{item.title}</b><div className="text-[var(--q-muted)]">{item.description}</div></Cell>
                      <Cell><Mono>{config.signal ?? "—"}</Mono></Cell>
                      <Cell>{config.threshold ? `${config.threshold}${config.window_seconds ? ` / ${Math.round(config.window_seconds / 60)}p` : ""}` : "—"}</Cell>
                      <Cell><Badge tone={severityTone(item.severity)} mark>{item.severity}</Badge></Cell>
                      <Cell><Badge tone={item.enabled ? "quiet" : "ink"}>{item.enabled ? t("đang bật") : t("đã tắt")}</Badge></Cell>
                      <Cell>
                        <Button
                          variant="ghost"
                          className="min-h-11 px-3"
                          aria-pressed={item.enabled}
                          disabled={rule.isPending}
                          onClick={() => rule.mutate({ id: item.id, enabled: !item.enabled })}
                        >
                          {item.enabled ? t("Tắt") : t("Bật")}
                        </Button>
                      </Cell>
                    </Row>
                  );
                })}
              </Table>
            </Card>

            <LabModule
              code="SIEM · HUNTS"
              title={t("Bộ săn mối đe dọa SIEM mở rộng")}
              subtitle={t("Tương quan nâng cao trên cụm OpenSearch SIEM khi được kết nối.")}
              icon={<SectionGlyph id="telemetry" size={20} />}
              badge={<Badge tone={hunts.data ? "ink" : "quiet"}>{hunts.data ? t("{0} cảnh báo", hunts.data.total) : t("chưa kết nối")}</Badge>}
              defaultOpen={false}
            >
              {hunts.error ? (
                <p className="text-xs text-[var(--q-muted)]">{t("Cụm OpenSearch SIEM mở rộng chưa kết nối trên môi trường cloud; bộ quy tắc H1–H14 trực tiếp phía trên vẫn hoạt động liên tục.")}</p>
              ) : hunts.data ? (
                <Table columns={[t("Thời điểm"), t("Quy tắc"), t("Mức độ"), t("Số lần"), t("Tiêu đề")]} empty={!hunts.data.items.length}>
                  {hunts.data.items.map(item => (
                    <Row key={item.detection_id}>
                      <Cell><When value={item.last_seen} /></Cell>
                      <Cell><Mono>{item.rule_id}</Mono></Cell>
                      <Cell><Badge tone={severityTone(item.severity)} mark>{item.severity}</Badge></Cell>
                      <Cell>{item.event_count ?? "—"}</Cell>
                      <Cell>{item.title}</Cell>
                    </Row>
                  ))}
                </Table>
              ) : null}
            </LabModule>
          </div>
        );
      })() : (() => {
        const data = detections.data;
        const rules = new Map(data.rules.map(item => [item.id, item]));
        const blockedKeys = new Set((guard.data?.items ?? []).map(item => item.key));
        const busy = ack.isPending || close.isPending || block.isPending;
        const failure = ack.error ?? close.error ?? block.error ?? rule.error ?? runNow.error;
        const last = runNow.data;
        const tickJob = socJobs.data?.items.find(j => j.name === `hunts:${org}`) ?? socJobs.data?.items.find(j => j.name === "soc-tick");
        const activeLaneRules = lane === "all" ? null : new Set(THREAT_LANES.find(l => l.id === lane)?.rules ?? []);
        const shownItems = activeLaneRules ? data.items.filter(item => activeLaneRules.has(item.rule_id)) : data.items;
        const toggle = (id: number, on: boolean) => setSelected(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });

        return (
          <div className="space-y-4">
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs leading-5">
                  <p className="text-sm font-semibold text-[var(--q-ink)]">
                    {last
                      ? <>{t("Quét gần nhất")} <When value={last.swept_at} />: {t("{0} mới", last.inserted)}{last.updated ? ` · ${t("{0} cập nhật", last.updated)}` : ""}</>
                      : tickJob?.last_ok_at
                        ? <>{t("Quét liên tục ở máy chủ")} · <When value={tickJob.last_ok_at} /></>
                        : t("Quét liên tục ở máy chủ")}
                  </p>
                  <p className="text-[var(--q-muted)]">
                    {last
                      ? t("{0} sự kiện Edge và {1} sự kiện chuỗi Audit trong 24h qua · Chuỗi băm: {2}", number(last.scanned.edge_events, 0), last.scanned.chain_events, last.chain.ok ? t("toàn vẹn") : `#${last.chain.first_bad_event_id}`)
                      : t("Bộ quy tắc H1–H14 chạy định kỳ mỗi phút ở Postgres (soc-tick) và hỗ trợ quét thủ công ngay khi cần.")}
                  </p>
                </div>
                <Button variant="primary" disabled={runNow.isPending} onClick={() => runNow.mutate()}>
                  <ScanSearch size={15} className={runNow.isPending ? "animate-pulse" : ""} aria-hidden="true" />
                  {runNow.isPending ? t("Đang quét…") : t("Quét H1–H14 ngay")}
                </Button>
              </div>
            </Card>

            {/* Threat Category Filter Chips (5 lanes including "Khác" for H7, H9, H14) */}
            <div role="group" aria-label={t("Nhóm hành vi tấn công")} className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={lane === "all"} onClick={() => setLane("all")}
                className={`min-h-11 cursor-pointer rounded-[8px] border px-3 text-xs font-semibold tabular-nums transition-colors ${lane === "all" ? "border-[var(--q-ink)] bg-[var(--q-ink)] text-[var(--q-on-ink)]" : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"}`}>
                {t("Tất cả quy tắc ({0})", data.items.length)}
              </button>
              {THREAT_LANES.map(item => {
                const hitCount = data.items.filter(d => item.rules.includes(d.rule_id)).length;
                const active = lane === item.id;
                return (
                  <button key={item.id} type="button" aria-pressed={active} onClick={() => setLane(item.id)}
                    className={`min-h-11 cursor-pointer rounded-[8px] border px-3 text-xs font-semibold tabular-nums transition-colors ${active ? "border-[var(--q-ink)] bg-[var(--q-ink)] text-[var(--q-on-ink)]" : "border-[var(--q-line)] bg-[var(--q-panel)] text-[var(--q-muted)] hover:border-[var(--q-line-strong)] hover:text-[var(--q-ink)]"}`}>
                    {item.label} ({hitCount})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Tabs label={t("Trạng thái cảnh báo")} value={filter} panelId="detections-list-panel" onChange={value => { setFilter(value); setSelected(new Set()); }} tabs={[
                { id: "open", label: t("Đang mở"), count: data.counts.open },
                { id: "acknowledged", label: t("Đã xác nhận"), count: data.counts.acknowledged },
                { id: "closed", label: t("Đã đóng"), count: data.counts.closed },
                { id: "all", label: t("Tất cả"), count: data.counts.total },
              ]} />
              <div className="flex flex-wrap items-center gap-2">
                {selected.size > 0 && (
                  <>
                    <Button variant="secondary" disabled={busy} onClick={() => setBulk(value => !value)}>{t("Đóng {0} mục đã chọn…", selected.size)}</Button>
                    <Button variant="ghost" onClick={() => { setSelected(new Set()); setBulk(false); }}>{t("Bỏ chọn")}</Button>
                  </>
                )}
                {filter !== "closed" && shownItems.some(item => item.status !== "closed") && selected.size === 0 && (
                  <Button variant="ghost" onClick={() => setSelected(new Set(shownItems.filter(item => item.status !== "closed").map(item => item.id)))}>
                    {t("Chọn tất cả")}
                  </Button>
                )}
              </div>
            </div>

            {bulk && selected.size > 0 && (
              <CloseForm count={selected.size} busy={close.isPending} onCancel={() => setBulk(false)} onClose={resolution => close.mutate({ ids: [...selected], resolution })} />
            )}
            {failure ? <p role="alert" className="text-sm text-[var(--q-sig-ink)]">{errorText(failure)}</p> : null}

            <div id="detections-list-panel" role="tabpanel">
              {!shownItems.length ? (
                <Card>
                  <p className="text-sm text-[var(--q-muted)]">
                    {filter === "open"
                      ? t("Không có cảnh báo đang mở trong bộ lọc này. Bạn có thể gửi mẫu giả mạo ở Mô phỏng tấn công để kiểm tra quy tắc H1–H14.")
                      : t("Không có cảnh báo nào khớp bộ lọc hiện tại.")}
                  </p>
                </Card>
              ) : (
                <div className="space-y-4">
                  {SEVERITIES.map(severity => {
                    const group = shownItems.filter(item => item.severity === severity);
                    if (!group.length) return null;
                    return (
                      <section key={severity} aria-label={severity} className="space-y-2.5">
                        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--q-muted)]">
                          <Badge tone={severityTone(severity)} mark>{severity}</Badge>
                          <span className="font-mono">{group.length}</span>
                        </h2>
                        <ul className="space-y-2.5">
                          {group.map(item => (
                            <DetectionCard
                              key={item.id}
                              item={item}
                              rule={rules.get(item.rule_id)}
                              blocked={Boolean(evidenceOf(item).guard_key && blockedKeys.has(evidenceOf(item).guard_key!))}
                              own={Boolean(me.data?.guard_key && evidenceOf(item).guard_key === me.data.guard_key)}
                              selected={selected.has(item.id)}
                              onSelect={on => toggle(item.id, on)}
                              actions={{
                                busy,
                                ack: () => ack.mutate(item.id),
                                block: () => block.mutate(item),
                                close: resolution => close.mutate({ ids: [item.id], resolution }),
                              }}
                            />
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </Tabs>
  );
}
