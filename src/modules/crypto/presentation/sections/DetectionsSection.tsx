import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { ruleSummary } from "../../domain/reasons";
import { AlertQueue } from "../AlertQueue";
import { CaseView } from "../CaseView";
import { SectionGlyph } from "../CryptoGlyphs";
import { GuardPanel } from "../GuardPanel";
import { useSocOrg } from "../live";
import { Badge, Button, Card, Cell, LabModule, Loading, Mono, QueryError, Row, Table, Tabs, When, errorText, key, severityLabel, severityTone } from "../ui";
import type { SectionProps } from ".";

export { THREAT_LANES, type ThreatLaneId } from "../AlertQueue";

type PageTab = "alerts" | "cases" | "guard" | "rules";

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
  const { org } = useSocOrg();

  const rawTab = params.get("tab");
  const pageTab: PageTab = rawTab === "cases" || rawTab === "guard" || rawTab === "rules" ? rawTab : "alerts";
  const rawCase = params.get("case");
  const caseIdParam = rawCase && /^\d+$/.test(rawCase) ? Number(rawCase) : null;

  const setPageTab = (nextTab: PageTab) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextTab === "alerts") next.delete("tab"); else next.set("tab", nextTab);
      if (nextTab !== "cases") next.delete("case");
      return next;
    }, { replace: true });
  };

  const openCase = (caseId: number) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      next.set("tab", "cases");
      next.set("case", String(caseId));
      return next;
    }, { replace: true });
  };

  const setCaseParam = (caseId: number | null) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (caseId) next.set("case", String(caseId));
      else next.delete("case");
      return next;
    }, { replace: true });
  };

  const queueSummary = useQuery({
    queryKey: key("soc-alert-queue", org, "active", "all", "all", "all"),
    queryFn: () => api.socAlertQueue!({ org, status: "active", limit: 200 }),
    enabled: Boolean(api.socAlertQueue),
    staleTime: 10_000,
  });
  const casesSummary = useQuery({
    queryKey: key("soc-cases", org, "active"),
    queryFn: () => api.socCases!({ org, status: "active", limit: 100 }),
    enabled: Boolean(api.socCases),
    staleTime: 10_000,
  });
  const detections = useQuery({
    queryKey: key("detections", "open"),
    queryFn: () => api.detections("open"),
    enabled: pageTab === "rules",
    staleTime: 10_000,
  });
  const guard = useQuery({ queryKey: key("guard"), queryFn: () => api.guard() });
  const hunts = useQuery({
    queryKey: key("siem", "detections", "24h"),
    queryFn: () => api.siemDetections({ limit: 50 }),
    enabled: pageTab === "rules",
    retry: false,
  });

  const rule = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.setRule(id, enabled),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("detections") });
      void client.invalidateQueries({ queryKey: key("soc-alert-queue") });
    },
  });

  const activeAlertsCount = queueSummary.data?.counts.active ?? detections.data?.counts.open ?? null;
  const activeCasesCount = casesSummary.data?.counts.active ?? null;
  const blockedCount = guard.data?.items.length ?? 0;
  const rulesCount = queueSummary.data?.rules.length ?? detections.data?.rules.length ?? null;

  return (
    <Tabs<PageTab>
      label={t("Chế độ phát hiện và chặn")}
      value={pageTab}
      onChange={setPageTab}
      tabs={[
        { id: "alerts", label: t("Hàng đợi"), count: activeAlertsCount },
        { id: "cases", label: t("Hồ sơ sự cố"), count: activeCasesCount },
        { id: "guard", label: t("Nguồn bị chặn"), count: blockedCount || null },
        { id: "rules", label: t("Luật (H1–H14)"), count: rulesCount },
      ]}
    >
      {pageTab === "alerts" ? (
        <AlertQueue api={api} onOpenCase={openCase} />
      ) : pageTab === "cases" ? (
        <CaseView api={api} initialCaseId={caseIdParam} onSelectCaseId={setCaseParam} />
      ) : pageTab === "guard" ? (
        <GuardLimitsTab api={api} />
      ) : detections.isPending ? (
        <Loading />
      ) : detections.error ? (
        <QueryError error={detections.error} retry={() => void detections.refetch()} />
      ) : (() => {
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
                      <Cell className="max-w-[20rem]"><b>{item.title}</b><div className="text-[var(--q-muted)]">{ruleSummary(item.id, item.description)}</div></Cell>
                      <Cell><Mono>{config.signal ?? "—"}</Mono></Cell>
                      <Cell>{config.threshold ? `${config.threshold}${config.window_seconds ? ` / ${Math.round(config.window_seconds / 60)}p` : ""}` : "—"}</Cell>
                      <Cell><Badge tone={severityTone(item.severity)} mark>{severityLabel(item.severity)}</Badge></Cell>
                      <Cell><Badge tone={item.enabled ? "ok" : "quiet"}>{item.enabled ? t("đang bật") : t("đã tắt")}</Badge></Cell>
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
      })()}
    </Tabs>
  );
}
