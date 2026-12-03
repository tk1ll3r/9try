import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle2, Layers, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { getArchitectureLayers } from "../../domain/architecture";
import { SectionGlyph } from "../CryptoGlyphs";
import { Segmented } from "../parts";
import { Badge, Card, Tabs, key } from "../ui";
import BenchmarksSection from "./BenchmarksSection";
import DatasetSection from "./DatasetSection";
import { EvidenceFilesView, EvidenceRecordView } from "./EvidenceSection";
import ExperimentsSection from "./ExperimentsSection";
import LabSection from "./LabSection";
import TraceabilitySection from "./TraceabilitySection";
import type { SectionProps } from ".";

type VerifyTab = "architecture" | "matrix" | "benchmarks" | "files" | "record" | "datasets";
type BenchView = "live" | "latency" | "lab";

const VALID_TABS: readonly VerifyTab[] = ["architecture", "matrix", "benchmarks", "files", "record", "datasets"];

function ArchitectureBlueprintView() {
  const layers = getArchitectureLayers();
  const [selectedStep, setSelectedStep] = useState(1);
  const active = layers.find(layer => layer.step === selectedStep) ?? layers[0];

  return (
    <div className="space-y-4">
      {/* Executive Blueprint Banner */}
      <section aria-label={t("Kiến trúc bảo mật Zero-Trust 10 lớp")} className="ops-schematic rounded-[10px] border border-slate-700/80 p-5 text-white">
        <div className="grid gap-4 lg:grid-cols-[1.25fr_.75fr] lg:items-center">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-[5px] border border-sky-400/50 bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-sky-300">
              <Layers size={13} aria-hidden="true" />
              ZERO-TRUST CRYPTOGRAPHIC ARCHITECTURE · 10 LAYERS
            </span>
            <h2 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">
              {t("Kiến trúc Bảo mật Mật mã 10 Lớp — Từ Biên Mạng tới Sổ cái Merkle")}
            </h2>
            <p className="mt-1.5 max-w-2xl text-xs leading-5 text-slate-300">
              {t("Chọn từng lớp để xem nguyên lý mật mã chuẩn RFC, tiêu chuẩn kiểm soát SR tương ứng và mở thẳng bảng điều khiển trực tiếp để kiểm chứng ngay bằng dữ liệu thật.")}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
            <div className="rounded-[8px] border border-slate-700/90 bg-slate-900/75 p-2.5">
              <b className="block font-mono text-base text-sky-300">4</b>
              <span className="text-xs text-slate-300">{t("Mặt phẳng tin cậy")}</span>
            </div>
            <div className="rounded-[8px] border border-slate-700/90 bg-slate-900/75 p-2.5">
              <b className="block font-mono text-base text-emerald-300">6</b>
              <span className="text-xs text-slate-300">{t("Tầng PEP 145 µs")}</span>
            </div>
            <div className="rounded-[8px] border border-slate-700/90 bg-slate-900/75 p-2.5">
              <b className="block font-mono text-base text-purple-300">H1–H13</b>
              <span className="text-xs text-slate-300">{t("Luật săn xâm nhập")}</span>
            </div>
            <div className="rounded-[8px] border border-slate-700/90 bg-slate-900/75 p-2.5">
              <b className="block font-mono text-base text-amber-300">SR-01..16</b>
              <span className="text-xs text-slate-300">{t("Tiêu chuẩn đối chiếu")}</span>
            </div>
          </div>
        </div>

        {/* Interactive 10-Step Layer Selector */}
        <ol
          aria-label={t("Chọn lớp kiến trúc bảo mật")}
          className="mt-4 grid grid-cols-2 gap-1.5 sm:grid-cols-5 xl:grid-cols-10"
        >
          {layers.map(layer => {
            const isSelected = layer.step === active.step;
            return (
              <li key={layer.id} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedStep(layer.step)}
                  className={`flex min-h-11 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border px-2 py-2 font-mono text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    isSelected
                      ? "border-sky-400 bg-sky-500/20 text-white"
                      : "border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-sky-400/60 hover:text-white"
                  }`}
                >
                  <SectionGlyph id={layer.glyph} size={14} />
                  <span>{String(layer.step).padStart(2, "0")}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Active Layer Detail Spotlight */}
      <Card
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <SectionGlyph id={active.glyph} size={18} />
            <span className="font-mono text-xs font-bold text-[var(--ops-accent)]">
              {t("LỚP {0}/10", String(active.step).padStart(2, "0"))}
            </span>
            <span>{active.title}</span>
          </span>
        }
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={active.step <= 1}
              onClick={() => setSelectedStep(step => Math.max(1, step - 1))}
              className="ops-icon-button !text-xs disabled:opacity-40"
            >
              <ArrowLeft size={13} aria-hidden="true" />
              <span>{t("Lớp trước")}</span>
            </button>
            <button
              type="button"
              disabled={active.step >= layers.length}
              onClick={() => setSelectedStep(step => Math.min(layers.length, step + 1))}
              className="ops-icon-button !text-xs disabled:opacity-40"
            >
              <span>{t("Lớp sau")}</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        }
      >
        <div className="grid gap-4 lg:grid-cols-[1.25fr_.75fr]">
          <div className="space-y-3">
            <Badge tone="blue">{active.tagline}</Badge>
            <p className="text-sm leading-6 text-[var(--ops-ink)]">{active.summary}</p>
            <div className="rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-3">
              <p className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
                {t("Nguyên lý mật mã & Thiết kế")}
              </p>
              <p className="mt-1 text-xs leading-5 text-[var(--ops-ink)]">{active.principle}</p>
            </div>
            <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--ops-accent)_35%,var(--ops-line))] bg-[var(--ops-info-bg)] p-3">
              <p className="font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-accent)]">
                {t("Cơ chế & Chuẩn RFC áp dụng")}
              </p>
              <p className="mt-1 break-words font-mono text-xs font-semibold leading-5 text-[var(--ops-ink)]">
                {active.mechanism}
              </p>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-4">
            <div className="space-y-3">
              <h3 className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">
                <ShieldCheck size={14} className="text-[var(--ops-ok)]" aria-hidden="true" />
                {t("Tiêu chuẩn kiểm soát đối chiếu")}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {active.controls.map(control => (
                  <Link
                    key={control}
                    to={`/crypto/verify?tab=matrix&requirement=${encodeURIComponent(control)}`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-[6px] border border-[var(--ops-line-strong)] bg-[var(--ops-panel)] px-2.5 font-mono text-xs font-bold text-[var(--ops-accent)] transition-colors hover:border-[var(--ops-accent)]"
                  >
                    <CheckCircle2 size={12} aria-hidden="true" />
                    <span>{control}</span>
                  </Link>
                ))}
              </div>
              <p className="text-xs leading-5 text-[var(--ops-muted)]">
                {t("Bấm vào từng mã SR để lọc thẳng vào Ma trận Kiểm soát và xem bài kiểm thử gần nhất.")}
              </p>
            </div>

            <Link
              to={active.liveTo}
              className="app-button inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[7px] border border-[var(--ops-accent)] bg-[var(--ops-accent)] px-4 py-2 text-xs font-bold text-[var(--ops-on-accent)] transition-colors hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)]"
            >
              <span>{active.liveLabel}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </Card>

      {/* Complete 10-Layer Scannable Matrix */}
      <Card
        title={t("Toàn cảnh 10 lớp phòng thủ sâu (Defense-in-Depth)")}
        action={<Badge tone="green">{t("10/10 lớp vận hành thật")}</Badge>}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {layers.map(layer => {
            const isSelected = layer.step === active.step;
            return (
              <div
                key={layer.id}
                className={`flex flex-col justify-between gap-2.5 rounded-[8px] border p-3 transition-colors ${
                  isSelected
                    ? "border-[var(--ops-accent)] bg-[var(--ops-info-bg)]"
                    : "border-[var(--ops-line)] bg-[var(--ops-soft)]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[var(--ops-accent)]">
                      <SectionGlyph id={layer.glyph} size={14} />
                      <span>{String(layer.step).padStart(2, "0")}</span>
                    </span>
                    <span className="font-mono text-xs text-[var(--ops-muted)]">{layer.controls[0]}</span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-extrabold leading-5 text-[var(--ops-ink)]">{layer.title}</h3>
                  <p className="mt-1 text-xs leading-5 text-[var(--ops-muted)]">{layer.tagline}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--ops-line)] pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedStep(layer.step)}
                    className="inline-flex min-h-11 cursor-pointer items-center px-1.5 font-mono text-xs font-bold text-[var(--ops-ink)] hover:text-[var(--ops-accent)]"
                  >
                    {t("Chi tiết")}
                  </button>
                  <Link
                    to={layer.liveTo}
                    className="inline-flex min-h-11 items-center gap-1 px-1.5 font-mono text-xs font-bold text-[var(--ops-accent)] hover:underline"
                  >
                    {t("Thử")} <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function BenchmarksHubView({ api }: SectionProps) {
  const [view, setView] = useState<BenchView>("live");
  return (
    <div className="space-y-4">
      <div className="max-w-2xl">
        <Segmented<BenchView>
          label={t("Chế độ hiệu năng & kiểm thử")}
          value={view}
          onChange={setView}
          options={[
            { value: "live", label: t("1 · Chạy bộ đo & Xuất ZIP") },
            { value: "latency", label: t("2 · Bảng độ trễ p50/p95/p99") },
            { value: "lab", label: t("3 · Lịch sử kiểm thử Lab") },
          ]}
        />
      </div>
      {view === "live" ? (
        <ExperimentsSection api={api} />
      ) : view === "latency" ? (
        <BenchmarksSection api={api} />
      ) : (
        <LabSection api={api} />
      )}
    </div>
  );
}

/** Workspace 7: Architecture 10-Layer Blueprint, SR Control Matrix, Benchmarks, Evidence Ledger, SHA-256 Logger/Verifier, CTGAN Datasets. */
export default function VerifySection({ api }: SectionProps) {
  const [params, setParams] = useSearchParams();
  const evidence = useQuery({ queryKey: key("evidence"), queryFn: () => api.evidence() });
  const traceability = useQuery({ queryKey: key("traceability"), queryFn: () => api.traceability() });

  const rawTab = params.get("tab") as VerifyTab | null;
  const tab: VerifyTab = rawTab && VALID_TABS.includes(rawTab) ? rawTab : "architecture";

  const setTab = (next: VerifyTab) => {
    const updated = new URLSearchParams(params);
    if (next === "architecture") updated.delete("tab");
    else updated.set("tab", next);
    if (next !== "matrix") updated.delete("requirement");
    setParams(updated, { replace: true });
  };

  return (
    <div className="space-y-4">
      <Tabs<VerifyTab>
        label={t("Khu vực Kiến trúc & Kiểm chứng")}
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "architecture", label: t("Kiến trúc 10 lớp") },
          { id: "matrix", label: t("Ma trận Kiểm soát"), count: traceability.data?.coverage.total ?? null },
          { id: "benchmarks", label: t("Hiệu năng & Kiểm thử") },
          { id: "files", label: t("Sổ cái Bằng chứng"), count: evidence.data?.items.length ?? null },
          { id: "record", label: t("Ghi nhận & Đối chiếu") },
          { id: "datasets", label: t("Dữ liệu Tấn công AI") },
        ]}
      />

      {tab === "architecture" ? (
        <ArchitectureBlueprintView />
      ) : tab === "matrix" ? (
        <TraceabilitySection api={api} />
      ) : tab === "benchmarks" ? (
        <BenchmarksHubView api={api} />
      ) : tab === "files" ? (
        <EvidenceFilesView api={api} onLogNew={() => setTab("record")} />
      ) : tab === "record" ? (
        <EvidenceRecordView api={api} />
      ) : (
        <DatasetSection api={api} />
      )}
    </div>
  );
}
