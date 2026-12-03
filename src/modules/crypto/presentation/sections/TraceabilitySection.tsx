import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { formatControlId } from "../../domain/architecture";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import { Field, inputClass, Segmented } from "../parts";
import { Badge, Card, Cell, Loading, Metric, Mono, QueryError, Row, Table, key, toneFor } from "../ui";

type StatusFilter = "all" | "pass" | "fail" | "pending";

export default function TraceabilitySection({ api }: { api: CryptoConsoleApi }) {
  const [params] = useSearchParams();
  const selectedId = params.get("requirement");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const traceability = useQuery({ queryKey: key("traceability"), queryFn: () => api.traceability() });

  const normalizedSelected = selectedId ? formatControlId(selectedId).toUpperCase() : null;
  const search = query.trim().toLowerCase();

  const items = useMemo(() => {
    const all = traceability.data?.items ?? [];
    return all.filter(item => {
      if (normalizedSelected) {
        const idNorm = formatControlId(item.id).toUpperCase();
        if (item.id.toUpperCase() !== selectedId!.toUpperCase() && idNorm !== normalizedSelected) return false;
      }
      if (statusFilter !== "all" && item.status.toLowerCase() !== statusFilter) return false;
      if (!search) return true;
      return (
        formatControlId(item.id).toLowerCase().includes(search) ||
        item.title.toLowerCase().includes(search) ||
        item.threat.toLowerCase().includes(search) ||
        item.control.toLowerCase().includes(search) ||
        item.security_requirement.toLowerCase().includes(search)
      );
    });
  }, [traceability.data, normalizedSelected, selectedId, statusFilter, search]);

  if (traceability.isPending) return <Loading />;
  if (traceability.error) return <QueryError error={traceability.error} retry={() => void traceability.refetch()} />;
  if (!traceability.data) return <Loading />;

  const data = traceability.data;
  const coverage = data.coverage.total ? data.coverage.pass / data.coverage.total : 0;

  return (
    <div className="space-y-4">
      {selectedId ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-panel)] px-4 py-2.5">
          <p className="min-w-0 text-sm text-[var(--ops-ink)]">
            {t("Đang lọc tiêu chuẩn kiểm soát")} <Mono>{formatControlId(selectedId)}</Mono>
          </p>
          <Link
            to="/crypto/verify?tab=matrix"
            className="inline-flex min-h-11 items-center px-2 text-xs font-bold text-[var(--ops-accent)] hover:underline"
          >
            {t("Hiện tất cả tiêu chuẩn")}
          </Link>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <Metric label={t("Tiêu chuẩn")} value={data.coverage.total} rail="cyan" />
          <Metric label={t("Đạt")} value={data.coverage.pass} rail="ok" />
          <Metric label={t("Lỗi")} value={data.coverage.fail} rail={data.coverage.fail > 0 ? "danger" : "ok"} />
          <Metric label={t("Đang chờ")} value={data.coverage.pending} rail="warn" />
          <Metric label={t("Có bài test")} value={data.coverage.with_test} rail="violet" />
          <Metric label={t("Độ phủ")} value={`${Math.round(coverage * 100)}%`} rail={coverage >= 0.9 ? "ok" : "cyan"} />
        </div>
      )}

      {!selectedId && (
        <Card title={t("Lọc ma trận kiểm soát bảo mật")}>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <Field label={t("Tìm theo mã SR, mối đe dọa hoặc cơ chế mật mã")}>
              <input
                className={inputClass}
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t("VD: SR-04, DPoP, BOLA, Merkle, HMAC…")}
              />
            </Field>
            <Segmented<StatusFilter>
              label={t("Lọc trạng thái kiểm soát")}
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: "all", label: t("Tất cả") },
                { value: "pass", label: t("Đạt") },
                { value: "fail", label: t("Lỗi") },
                { value: "pending", label: t("Đang chờ") },
              ]}
            />
          </div>
        </Card>
      )}

      <Card
        title={t("Ma trận Mối đe dọa & Tiêu chuẩn Kiểm soát (SR)")}
        action={<Badge tone="blue">{t("{0} mục", items.length)}</Badge>}
      >
        <Table
          columns={[
            t("Mã"),
            t("Tiêu chuẩn bảo mật"),
            t("Mối đe dọa"),
            t("Cơ chế & Phương pháp kiểm thử"),
            t("Trạng thái"),
            t("Kết quả gần nhất"),
          ]}
          scroll
          empty={!items.length}
          emptyText={selectedId ? t("Gateway chưa ghi nhận tiêu chuẩn này.") : t("Không tìm thấy tiêu chuẩn kiểm soát phù hợp.")}
        >
          {items.map(item => (
            <Row key={item.id}>
              <Cell className="whitespace-nowrap">
                <Mono>{formatControlId(item.id)}</Mono>
              </Cell>
              <Cell className="max-w-[22rem]">
                <b>{item.title}</b>
                <details className="mt-1">
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--ops-muted)]">
                    {t("chi tiết yêu cầu")}
                  </summary>
                  <p className="mt-1 leading-5 text-[var(--ops-muted)]">{item.security_requirement}</p>
                </details>
              </Cell>
              <Cell className="max-w-[20rem]">{item.threat}</Cell>
              <Cell className="max-w-[24rem]">
                {item.control}
                <details className="mt-1">
                  <summary className="list-item min-h-11 cursor-pointer py-3 text-xs font-semibold text-[var(--ops-muted)]">
                    {t("phương pháp kiểm thử")}
                  </summary>
                  <p className="mt-1 leading-5 text-[var(--ops-muted)]">{item.test_method}</p>
                </details>
              </Cell>
              <Cell>
                <Badge tone={toneFor(item.status)}>{item.status}</Badge>
              </Cell>
              <Cell>
                {item.latest_test ? (
                  <>
                    <Badge tone={toneFor(item.latest_test.status)}>{item.latest_test.status}</Badge>
                    <div className="mt-1 font-mono text-xs text-[var(--ops-muted)]">{item.latest_test.test_id}</div>
                  </>
                ) : (
                  <span className="text-[var(--ops-muted)]">{t("chưa chạy")}</span>
                )}
              </Cell>
            </Row>
          ))}
        </Table>
      </Card>
    </div>
  );
}
