import { useQuery } from "@tanstack/react-query";
import { t } from "../../../../kernel/i18n";
import { formatControlId } from "../../domain/architecture";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import { Badge, Card, Cell, Json, Loading, Metric, Mono, QueryError, Row, Table, key, time, toneFor } from "../ui";

export default function LabSection({ api }: { api: CryptoConsoleApi }) {
  const lab = useQuery({ queryKey: key("lab"), queryFn: () => api.lab() });
  if (lab.isPending) return <Loading />;
  if (lab.error) return <QueryError error={lab.error} retry={() => void lab.refetch()} />;
  if (!lab.data) return <Loading />;
  const data = lab.data;
  const latestLab = data.runs.find(run => run.suite === "lab");

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label={t("Phiên kiểm thử")} value={data.summary.runs} rail="cyan" />
        <Metric label={t("Tổng kịch bản")} value={data.summary.scenarios} rail="violet" />
        <Metric label={t("Đạt (tổng)")} value={data.summary.passed} rail="ok" />
        <Metric label={t("Lỗi (tổng)")} value={data.summary.failed} rail={data.summary.failed > 0 ? "danger" : "ok"} />
        <Metric label={t("Phiên Lab mới nhất")} value={latestLab ? `${latestLab.passed}/${latestLab.total}` : "—"} rail="ok" />
      </div>

      <p className="text-xs leading-5 text-[var(--ops-muted)]">
        {t("Các tổng số trên lưu giữ cả lịch sử kiểm thử trước đây để truy vết. Phiên mới nhất là kết quả hiện hành; độ phủ tiêu chuẩn SR luôn tính theo lần kiểm thử gần nhất.")}
      </p>

      <Card title={t("Lịch sử phiên kiểm thử")}>
        <Table
          columns={[t("Bộ test"), t("Môi trường"), "Commit", t("Bắt đầu"), t("Đạt"), t("Lỗi"), t("Tổng"), t("Ghi chú")]}
          empty={!data.runs.length}
          emptyText={t("Chưa có phiên kiểm thử nào được ghi nhận.")}
          scroll
        >
          {data.runs.map(run => (
            <Row key={run.id}>
              <Cell><b>{run.suite}</b></Cell>
              <Cell>{run.environment}</Cell>
              <Cell><Mono>{run.commit_sha ?? "—"}</Mono></Cell>
              <Cell>{time(run.started_at)}</Cell>
              <Cell><Badge tone="green">{run.passed}</Badge></Cell>
              <Cell><Badge tone={run.failed ? "red" : "slate"}>{run.failed}</Badge></Cell>
              <Cell>{run.total}</Cell>
              <Cell className="max-w-[18rem]">{run.notes ?? "—"}</Cell>
            </Row>
          ))}
        </Table>
      </Card>

      <Card title={t("Kết quả từng kịch bản tấn công")}>
        <Table
          columns={[t("Kịch bản"), t("Kỳ vọng"), t("Thực tế ghi nhận"), t("Kết quả"), t("Thời gian")]}
          empty={!data.scenarios.length}
          emptyText={t("Chưa có kịch bản nào được ghi nhận.")}
          scroll
        >
          {data.scenarios.map(scenario => (
            <Row key={scenario.id}>
              <Cell>
                <b>{scenario.scenario}</b>
                <details className="mt-1">
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--ops-muted)]">
                    {t("bằng chứng")}
                  </summary>
                  <Json value={scenario.evidence} />
                </details>
              </Cell>
              <Cell className="max-w-[18rem]">{scenario.expected}</Cell>
              <Cell className="max-w-[18rem]">{scenario.observed}</Cell>
              <Cell>
                <Badge tone={scenario.passed ? "green" : "red"}>{scenario.passed ? "pass" : "fail"}</Badge>
              </Cell>
              <Cell>{time(scenario.created_at)}</Cell>
            </Row>
          ))}
        </Table>
      </Card>

      <Card title={t("Kết quả đối chiếu theo tiêu chuẩn SR")}>
        <Table
          columns={[t("Tiêu chuẩn"), t("Mã kiểm thử"), t("Trạng thái"), t("Bằng chứng"), t("Thời gian")]}
          empty={!data.results.length}
          emptyText={t("Chưa có kết quả đối chiếu tiêu chuẩn nào.")}
          scroll
        >
          {data.results.map(result => (
            <Row key={result.id}>
              <Cell className="whitespace-nowrap">
                <Mono>{result.requirement_id ? formatControlId(result.requirement_id) : "—"}</Mono>
              </Cell>
              <Cell>{result.test_id}</Cell>
              <Cell><Badge tone={toneFor(result.status)}>{result.status}</Badge></Cell>
              <Cell>
                <details>
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--ops-muted)]">
                    {t("xem")}
                  </summary>
                  <Json value={result.evidence} />
                </details>
              </Cell>
              <Cell>{time(result.created_at)}</Cell>
            </Row>
          ))}
        </Table>
      </Card>
    </div>
  );
}
