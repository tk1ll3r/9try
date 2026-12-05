import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../../../../kernel/i18n";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import { ClassMix, DetectionUtility, TrainingLossChart } from "../charts";
import { Field, inputClass } from "../parts";
import { Badge, Button, Card, Cell, InlineSkeleton, Metric, Mono, Row, Table, errorText, key, number, percent, short, time, toneFor } from "../ui";

const getAttackConditions = () =>
  [
    ["mixed", t("Hỗn hợp: Lưu lượng sạch + toàn bộ 10 lớp tấn công")],
    ["benign", t("Lưu lượng sạch cơ sở (Benign baseline)")],
    ["proof-jti-replay", t("Phát lại DPoP proof (jti replay)")],
    ["token-binding-mismatch", t("Sai ràng buộc khóa token (jkt mismatch)")],
    ["invalid-signature-or-algorithm", t("Chữ ký JWT sai hoặc hạ cấp thuật toán")],
    ["unapproved-role-change", t("Leo thang vai trò trái phép")],
    ["object-enumeration", t("Dò quét đối tượng / BOLA")],
    ["untrusted-workload-certificate", t("Chứng chỉ workload không tin cậy")],
    ["kms-policy-denied", t("Chính sách KMS từ chối truy cập")],
    ["unexpected-cloud-role", t("Chiếm vai trò hạ tầng bất thường")],
    ["telemetry-integrity-gap", t("Đứt đoạn toàn vẹn nhật ký SIEM")],
    ["signature-failure-burst", t("Bùng phát lỗi xác minh chữ ký")],
  ] as const;

export default function DatasetSection({ api }: { api: CryptoConsoleApi }) {
  const client = useQueryClient();
  const [condition, setCondition] = useState("mixed");
  const [sampleCount, setSampleCount] = useState(500);
  const [seed, setSeed] = useState(20261023);
  const [jobId, setJobId] = useState<string | null>(null);
  const attackConditions = getAttackConditions();

  const datasets = useQuery({
    queryKey: key("siem", "datasets", "30d"),
    queryFn: () => api.siemDatasets({ limit: 50 }),
    refetchInterval: query => query.state.data?.items.some(item => item.status === "running") ? 3000 : false,
  });
  const job = useQuery({
    queryKey: key("gan", "job", jobId ?? "none"),
    queryFn: () => api.datasetJob(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: query => query.state.data?.status === "running" ? 2500 : false,
  });
  const generate = useMutation({
    mutationFn: () => api.generateDataset({ sample_count: sampleCount, seed, condition }),
    onSuccess: result => setJobId(result.job_id),
  });

  useEffect(() => {
    if (job.data?.status === "completed") {
      void client.invalidateQueries({ queryKey: key("siem", "datasets") });
      void client.invalidateQueries({ queryKey: key("siem", "summary") });
      void client.invalidateQueries({ queryKey: key("siem", "events") });
      void client.invalidateQueries({ queryKey: key("siem", "detections") });
    }
  }, [client, job.data?.status]);

  const latest = datasets.data?.items[0];
  const completed = job.data?.status === "completed" ? job.data.manifest : latest;
  const generatorUnavailable =
    generate.error instanceof Error &&
    /gan_not_configured|gan_unavailable|gan_credentials_not_configured/.test(generate.error.message);

  return (
    <div className="space-y-4">
      <div className="ops-schematic rounded-[10px] border border-[var(--q-line)] p-5">
        <div className="grid gap-4 lg:grid-cols-[1.2fr_.8fr] lg:items-center">
          <div>
            <span className="inline-flex items-center rounded-[6px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--q-ink)]">
              CTGAN · SYNTHETIC ATTACK TELEMETRY
            </span>
            <h2 className="mt-2 text-lg font-semibold tracking-tight text-[var(--q-ink)] sm:text-xl">
              {t("Bộ sinh Dữ liệu Tấn công AI (Conditional GAN)")}
            </h2>
            <p className="mt-1.5 max-w-2xl text-xs leading-5 text-[var(--q-muted)]">
              {t("Huấn luyện CTGAN tạo mẫu sự kiện tấn công hiếm (DPoP replay, BOLA, hạ cấp thuật toán, đứt đoạn SIEM) có ràng buộc ngữ nghĩa để đánh giá độc lập độ nhạy của 10 quy tắc săn mối đe dọa.")}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3">
              <b className="block font-mono text-xl font-semibold text-[var(--q-ink)]">11</b>
              <span className="text-xs text-[var(--q-muted)]">{t("lớp sự kiện")}</span>
            </div>
            <div className="rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3">
              <b className="block font-mono text-xl font-semibold text-[var(--q-ink)]">10</b>
              <span className="text-xs text-[var(--q-muted)]">{t("luật SIEM")}</span>
            </div>
            <div className="rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3">
              <b className="block font-mono text-xl font-semibold text-[var(--q-ink)]">CPU</b>
              <span className="text-xs text-[var(--q-muted)]">Docker Lab</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[.9fr_1.1fr]">
        <Card title={t("Sinh tập dữ liệu tấn công giả lập")} action={<Badge tone="ink">CTGAN · CPU</Badge>}>
          <form
            className="space-y-4"
            onSubmit={event => {
              event.preventDefault();
              setJobId(null);
              generate.mutate();
            }}
          >
            <Field label={t("Điều kiện / kịch bản tấn công")}>
              <select
                className={inputClass}
                value={condition}
                onChange={event => setCondition(event.target.value)}
                disabled={generate.isPending || job.data?.status === "running"}
              >
                {attackConditions.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("Số dòng cần tổng hợp")}>
                <input
                  className={inputClass}
                  type="number"
                  min={100}
                  max={5000}
                  step={100}
                  value={sampleCount}
                  onChange={event => setSampleCount(Number(event.target.value))}
                />
              </Field>
              <Field label={t("Hạt giống tái lập (Seed)")}>
                <input
                  className={inputClass}
                  type="number"
                  min={0}
                  max={4294967295}
                  step={1}
                  value={seed}
                  onChange={event => setSeed(Number(event.target.value))}
                />
              </Field>
            </div>
            <Button
              type="submit"
              disabled={generate.isPending || job.data?.status === "running" || !Number.isInteger(seed) || sampleCount < 100 || sampleCount > 5000}
            >
              <RefreshCw size={15} className={generate.isPending || job.data?.status === "running" ? "animate-spin" : ""} aria-hidden="true" />
              {generate.isPending ? t("Đang xếp hàng…") : job.data?.status === "running" ? t("Đang huấn luyện mô hình…") : t("Huấn luyện CTGAN & Sinh mẫu")}
            </Button>
          </form>

          {generatorUnavailable ? (
            <p role="status" className="mt-4 rounded-[7px] border border-[color-mix(in_srgb,var(--ops-warn)_50%,transparent)] bg-[var(--ops-warn-bg)] p-3 text-xs leading-5 text-[var(--ops-warn)]">
              {t("Bộ sinh GAN chỉ hoạt động trong môi trường Docker Lab nội bộ để bảo vệ tài nguyên Edge. Bản chạy trực tuyến chỉ hiển thị lịch sử và chỉ số đánh giá đã lưu.")}
            </p>
          ) : generate.error ? (
            <p role="alert" className="mt-4 text-xs font-bold text-[var(--ops-danger)]">{errorText(generate.error)}</p>
          ) : null}

          {job.data?.status === "running" && (
            <p role="status" className="mt-4 rounded-[7px] border border-[color-mix(in_srgb,var(--ops-violet)_50%,transparent)] bg-[var(--ops-violet-bg)] p-3 text-xs leading-5 text-[var(--ops-ink)]">
              {t("Tác vụ {0} đang huấn luyện trên dữ liệu mô phỏng, lập chỉ mục SIEM và kiểm thử luật phát hiện.", short(jobId, 14))}
            </p>
          )}
          {job.data?.status === "failed" && (
            <p role="alert" className="mt-4 rounded-[7px] border border-[color-mix(in_srgb,var(--ops-danger)_50%,transparent)] bg-[var(--ops-danger-bg)] p-3 text-xs leading-5 text-[var(--ops-danger)]">
              {t("Sinh dữ liệu thất bại: {0}", job.data.error ?? "unknown")}
            </p>
          )}
          <p className="mt-4 text-xs leading-5 text-[var(--ops-muted)]">
            {t("Hoàn toàn là dữ liệu tổng hợp: không dùng log sản phẩm thật, không dùng thông tin đăng nhập hay dữ liệu người dùng thật.")}
          </p>
        </Card>

        <Card
          title={t("Phân bố các lớp sự kiện tấn công")}
          action={completed ? <Badge tone="quiet">{t("{0} mẫu đã sinh", completed.sample_count)}</Badge> : <Badge>{t("chờ chạy")}</Badge>}
        >
          {completed ? (
            <ClassMix counts={completed.class_counts} />
          ) : (
            <div className="grid min-h-56 place-items-center text-center">
              <div>
                <Database className="mx-auto text-[var(--ops-muted)]" size={26} aria-hidden="true" />
                <p className="mt-2 text-sm font-bold text-[var(--ops-ink)]">{t("Chưa có tập dữ liệu tổng hợp nào")}</p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-[var(--ops-muted)]">
                  {t("Chọn chế độ hỗn hợp hoặc tập trung vào 1 lớp tấn công để xem phân bố và độ chính xác phát hiện.")}
                </p>
              </div>
            </div>
          )}
        </Card>
      </div>

      {completed && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Metric label={t("Sự kiện đã lập chỉ mục")} value={completed.indexed_events} hint={t("yêu cầu {0}", completed.sample_count)} />
            <Metric label={t("Dòng tấn công")} value={completed.attack_count} hint={`${percent(completed.sample_count ? completed.attack_count / completed.sample_count : 0)}`} rail="danger" />
            <Metric label={t("Luật SIEM kích hoạt")} value={`${completed.hunt_count}/10`} hint={t("không lộ nhãn gốc")} />
            <Metric label="JS · macro" value={number(completed.quality.conditioned_categorical_js_distance_mean, 3)} hint={t("độ lệch phân loại")} />
            <Metric label="W₁ · macro" value={number(completed.quality.conditioned_normalized_wasserstein_mean, 3)} hint={t("độ lệch liên tục")} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t("Chất lượng dữ liệu tổng hợp")}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Metric label={t("Tỷ lệ trùng")} value={percent(completed.quality.duplicate_rate)} />
                <Metric label={t("Dòng duy nhất")} value={completed.quality.distinct_rows} />
                <Metric label={t("Ràng buộc ngữ nghĩa")} value={completed.constraints.all_rows_valid ? "pass" : "fail"} rail={completed.constraints.all_rows_valid ? undefined : "danger"} />
                <Metric label="Train / holdout" value={`${completed.train_rows} / ${completed.holdout_rows}`} />
                <Metric label="Pairwise JSD ↓" value={number(completed.quality.conditioned_pairwise_categorical_js_distance_mean, 3)} />
                <Metric label="Corr MAE ↓" value={number(completed.quality.conditioned_numeric_pairwise_correlation_mae_mean, 3)} />
              </div>
              <p className="mt-3 text-xs leading-5 text-[var(--ops-muted)]">
                {t("So sánh khoảng cách JS / Wasserstein và sai số tương quan giữa mẫu tổng hợp với tập đối chứng (holdout) theo từng lớp sự kiện.")}
              </p>
            </Card>
            <Card title={t("Đường cong huấn luyện CTGAN")} action={<Badge tone="ink">CTGAN · {completed.batch_size} / PAC {completed.pac}</Badge>}>
              <TrainingLossChart items={completed.loss_curve} />
              <p className="mt-2 text-xs leading-5 text-[var(--ops-muted)]">
                {t("Biểu đồ hàm mất mát trung bình theo từng epoch dùng để theo dõi quá trình hội tụ.")}
              </p>
            </Card>
          </div>

          <DetectionUtility run={completed} />

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t("Độ trung thực theo từng lớp tấn công")}>
              <Table
                columns={[t("Lớp"), t("Sinh / Đối chứng"), "JS", "Scaled W₁", "Joint JS", "Corr. MAE"]}
                empty={!Object.keys(completed.quality.conditioned_by_class).length}
                scroll
              >
                {Object.entries(completed.quality.conditioned_by_class)
                  .sort((a, b) => a[0].localeCompare(b[0]))
                  .map(([label, score]) => (
                    <Row key={label}>
                      <Cell><Mono>{label}</Mono></Cell>
                      <Cell>{score.generated_rows} / {score.reference_rows}</Cell>
                      <Cell>{number(score.categorical_js_distance, 3)}</Cell>
                      <Cell>{number(score.normalized_wasserstein, 3)}</Cell>
                      <Cell>{number(score.pairwise_categorical_js_distance, 3)}</Cell>
                      <Cell>{number(score.numeric_pairwise_correlation_mae, 3)}</Cell>
                    </Row>
                  ))}
              </Table>
            </Card>

            <Card title={t("Độ phủ luật săn mối đe dọa (SIEM)")} action={<Badge tone={completed.hunt_count ? "ink" : "quiet"}>{t("{0} luật khớp", completed.hunt_count)}</Badge>}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {completed.hunts.map(hunt => (
                  <div key={hunt.rule_id} className="rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Mono>{hunt.rule_id}</Mono>
                      <Badge tone={toneFor(hunt.severity)}>{hunt.severity}</Badge>
                    </div>
                    <p className="mt-2 font-mono text-lg font-black text-[var(--ops-ink)]">{hunt.event_count}</p>
                    <p className="text-xs text-[var(--ops-muted)]">{t("sự kiện khớp")}</p>
                  </div>
                ))}
              </div>
              {!completed.hunts.length && <p className="text-sm text-[var(--ops-muted)]">{t("Không có luật nào kích hoạt trên mẫu này.")}</p>}
            </Card>
          </div>

          <Card title={t("Nguồn gốc phiên sinh dữ liệu")}>
            <dl className="grid gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
              <div><dt className="text-[var(--ops-muted)]">Run ID</dt><dd className="mt-1"><Mono>{completed.run_id}</Mono></dd></div>
              <div><dt className="text-[var(--ops-muted)]">{t("Bộ sinh / hồ sơ")}</dt><dd className="mt-1">{completed.generator} {completed.generator_version} · {completed.profile}</dd></div>
              <div><dt className="text-[var(--ops-muted)]">Seed / epochs</dt><dd className="mt-1">{completed.seed} / {completed.epochs}</dd></div>
              <div><dt className="text-[var(--ops-muted)]">{t("Nguồn huấn luyện")}</dt><dd className="mt-1">{completed.training_data}</dd></div>
            </dl>
          </Card>
        </>
      )}

      <Card
        title={t("Lịch sử sinh tập dữ liệu AI")}
        action={
          <Badge tone={datasets.data ? "ink" : datasets.error ? "alert" : "quiet"}>
            {datasets.data ? t("{0} phiên", datasets.data.total) : datasets.error ? t("SIEM ngoại tuyến") : t("đang tải")}
          </Badge>
        }
      >
        {datasets.isPending ? (
          <InlineSkeleton lines={3} label={t("Đang tải lịch sử tập dữ liệu…")} />
        ) : datasets.error ? (
          <p role="status" className="text-sm text-[var(--ops-muted)]">
            {t("Chưa kết nối tới chỉ mục tập dữ liệu cục bộ (dịch vụ GAN Lab có thể chưa bật).")}
          </p>
        ) : datasets.data ? (
          <Table
            columns={[t("Thời gian"), t("Phiên"), t("Hồ sơ"), t("Kịch bản"), t("Dòng"), t("Tấn công"), t("Luật SIEM"), t("Chất lượng"), "Seed"]}
            empty={!datasets.data.items.length}
            emptyText={t("Chưa có phiên sinh dữ liệu nào.")}
            scroll
          >
            {datasets.data.items.map(run => (
              <Row key={run.dataset_id}>
                <Cell>{time(run.created_at)}</Cell>
                <Cell><Mono>{short(run.run_id, 18)}</Mono></Cell>
                <Cell><Badge tone="quiet">{run.profile}</Badge></Cell>
                <Cell>{run.condition}</Cell>
                <Cell>{run.sample_count}</Cell>
                <Cell>{run.attack_count}</Cell>
                <Cell>{run.hunt_count}/10</Cell>
                <Cell>
                  JS {number(run.quality.conditioned_categorical_js_distance_mean, 3)} · W₁ {number(run.quality.conditioned_normalized_wasserstein_mean, 3)} · TSTR {percent(run.utility?.synthetic_train?.macro_f1)}
                </Cell>
                <Cell>{run.seed}</Cell>
              </Row>
            ))}
          </Table>
        ) : null}
      </Card>
    </div>
  );
}
