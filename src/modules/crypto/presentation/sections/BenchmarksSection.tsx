import { useQuery } from "@tanstack/react-query";
import { t } from "../../../../kernel/i18n";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import { Badge, Card, Cell, InlineSkeleton, Json, Loading, Metric, Mono, QueryError, Row, Table, key, number, short, time } from "../ui";

export default function BenchmarksSection({ api }: { api: CryptoConsoleApi }) {
  const benchmarks = useQuery({ queryKey: key("benchmarks"), queryFn: () => api.benchmarks() });
  const siemBenchmarks = useQuery({ queryKey: key("siem", "benchmarks", "24h"), queryFn: () => api.siemBenchmarks({ limit: 50 }) });

  if (benchmarks.isPending) return <Loading />;
  if (benchmarks.error) return <QueryError error={benchmarks.error} retry={() => void benchmarks.refetch()} />;
  if (!benchmarks.data) return <Loading />;
  const data = benchmarks.data;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label={t("Tổng mẫu đo")} value={data.rows.length} rail="cyan" />
        <Metric label={t("Nhóm bài đo")} value={new Set(data.summary.map(row => row.experiment)).size} rail="violet" />
        <Metric label={t("Thuật toán")} value={new Set(data.summary.map(row => row.algorithm)).size} rail="ok" />
        <Metric label={t("Phiên đo")} value={data.runs.length} rail="cyan" />
      </div>

      <Card title={t("Tổng hợp độ trễ mật mã (p50 / p95 / p99)")}>
        <Table
          columns={[t("Bài đo"), t("Thuật toán"), t("Thao tác"), t("Mẫu"), "p50", "p95", "p99", "Ops/s"]}
          empty={!data.summary.length}
          emptyText={t("Chưa có dữ liệu tổng hợp hiệu năng.")}
          scroll
        >
          {data.summary.map(row => (
            <Row key={`${row.experiment}-${row.algorithm}-${row.operation}`}>
              <Cell><b>{row.experiment}</b></Cell>
              <Cell><Mono>{row.algorithm}</Mono></Cell>
              <Cell>{row.operation}</Cell>
              <Cell>{row.samples}</Cell>
              <Cell>{number(row.p50_ms, 3)} ms</Cell>
              <Cell>{number(row.p95_ms, 3)} ms</Cell>
              <Cell>{number(row.p99_ms, 3)} ms</Cell>
              <Cell>{number(row.ops_per_sec, 0)}</Cell>
            </Row>
          ))}
        </Table>
      </Card>

      <Card
        title={t("Hồ sơ đo hiệu năng Gateway (mTLS / Envoy / OPA)")}
        action={
          <Badge tone={siemBenchmarks.data ? "violet" : siemBenchmarks.error ? "amber" : "slate"}>
            {siemBenchmarks.data ? t("{0} bản ghi SIEM", siemBenchmarks.data.total) : siemBenchmarks.error ? t("SIEM ngoại tuyến") : t("đang tải")}
          </Badge>
        }
      >
        <p className="mb-3 text-xs leading-5 text-[var(--ops-muted)]">
          {t("So sánh đường cơ sở mTLS với Envoy, phân quyền OPA và mTLS giữa các workload. Thời gian CPU đo ở cấp tiến trình; chu kỳ phần cứng chỉ hiện khi có bộ đếm hiệu năng từ host.")}
        </p>
        {siemBenchmarks.isPending ? (
          <InlineSkeleton lines={3} label={t("Đang tải kết quả hồ sơ đo…")} />
        ) : siemBenchmarks.error ? (
          <p role="status" className="text-sm text-[var(--ops-muted)]">
            {t("Dịch vụ SIEM cục bộ chưa kết nối. Các bảng đo hiệu năng CryptoTrust vẫn xem đầy đủ ngay phía dưới.")}
          </p>
        ) : siemBenchmarks.data ? (
          <Table
            columns={[t("Phiên"), t("Hồ sơ"), t("Chế độ"), t("Thao tác"), t("Mẫu"), "p50", "p95", "p99", "Ops/s", t("Chu kỳ")]}
            empty={!siemBenchmarks.data.items.length}
            emptyText={t("Chưa có hồ sơ SIEM nào được ghi nhận.")}
            scroll
          >
            {siemBenchmarks.data.items.map(item => (
              <Row key={item.benchmark_id}>
                <Cell>
                  <Mono>{short(item.run_id, 18)}</Mono>
                  <div className="mt-1 font-mono text-xs text-[var(--ops-muted)]">{time(item.created_at)}</div>
                </Cell>
                <Cell><Badge tone="violet">{item.profile}</Badge></Cell>
                <Cell>
                  <b>{item.mode}</b>
                  <div className="mt-1 max-w-56 text-[var(--ops-muted)]">{item.algorithm}</div>
                </Cell>
                <Cell>{item.operation}</Cell>
                <Cell>{item.sample_count}</Cell>
                <Cell>{number(item.p50_ms, 3)} ms</Cell>
                <Cell>{number(item.p95_ms, 3)} ms</Cell>
                <Cell>{number(item.p99_ms, 3)} ms</Cell>
                <Cell>{number(item.ops_per_sec, 0)}</Cell>
                <Cell>{item.hardware_cycles == null ? "—" : number(item.hardware_cycles, 0)}</Cell>
              </Row>
            ))}
          </Table>
        ) : null}
      </Card>

      <Card
        title={t("Mẫu đo chi tiết (Raw Samples)")}
        action={<span className="font-mono text-xs text-[var(--ops-muted)]">node scripts/bench-crypto.mjs</span>}
      >
        <Table
          columns={[t("Bài đo"), t("Thuật toán"), t("Thao tác"), t("Số vòng"), "p50", "p95", "p99", "Ops/s", t("Môi trường"), "Commit"]}
          empty={!data.rows.length}
          emptyText={t("Chưa có mẫu đo chi tiết nào.")}
          scroll
        >
          {data.rows.map(row => (
            <Row key={row.id}>
              <Cell><b>{row.experiment}</b></Cell>
              <Cell><Mono>{row.algorithm}</Mono></Cell>
              <Cell>{row.operation}</Cell>
              <Cell>{row.iterations ?? "—"}</Cell>
              <Cell>{number(row.p50_ms, 3)}</Cell>
              <Cell>{number(row.p95_ms, 3)}</Cell>
              <Cell>{number(row.p99_ms, 3)}</Cell>
              <Cell>{number(row.ops_per_sec, 0)}</Cell>
              <Cell>
                <details>
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--ops-muted)]">{t("xem")}</summary>
                  <Json value={row.environment} />
                </details>
              </Cell>
              <Cell><Mono>{row.commit_sha ?? "—"}</Mono></Cell>
            </Row>
          ))}
        </Table>
      </Card>
    </div>
  );
}
