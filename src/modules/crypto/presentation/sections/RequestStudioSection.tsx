import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FilePlus2, ListChecks, Send, ShieldOff, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { markDemo } from "../../application/demoProgress";
import { formatEvidenceCitation, sha256Hex } from "../../application/evidence";
import { runSuite, sendVariant, type VariantResult } from "../../application/sandbox";
import { variantById, variantGroups, variants, type Variant } from "../../application/variants";
import { formatControlId } from "../../domain/architecture";
import { defaultTarget, outcomeOf, PERSONAS, POLICY_MODES, sandboxPath, type Persona, type PolicyMode, type Profile, type SandboxTarget } from "../../domain/Exchange";
import type { RunDraft } from "../../domain/Run";
import { PepPipelineSchematic, SectionGlyph } from "../CryptoGlyphs";
import { CopyButton, download, Field, inputClass, Reason, refusedAt, RunActions, Segmented, TraceStrip } from "../parts";
import { Badge, Cell, errorText, InlineSkeleton, Json, key, LabModule, Mono, number, Row, Table, Tabs } from "../ui";
import DdosSection from "./DdosSection";
import type { SectionProps } from ".";

const expectedOf = (variant: Variant) => `${variant.expect.status}${variant.expect.code ? ` ${variant.expect.code}` : ""}`;

const QUICK_SCENARIOS: readonly { id: string; label: string; hint: string }[] = [
  { id: "valid", label: t("1. Request DPoP hợp lệ"), hint: "200 OK · 6/6 PEP" },
  { id: "proof.replay", label: t("2. Phát lại DPoP (Replay)"), hint: "401 dpop_replayed" },
  { id: "proof.wrong_key", label: t("3. Sai khóa / Trộm Token"), hint: "401 dpop_key_mismatch" },
  { id: "policy.bola_rebac", label: t("4. Đọc chéo BOLA (ReBAC)"), hint: "403 policy_denied" },
];

type GroupFilter = "all" | Variant["group"];
type PageTab = "pep" | "ddos";

/** Marks the live showcase steps a result completes. */
function markSteps(result: VariantResult) {
  if (!result.ok) return;
  if (result.variant.id === "valid") markDemo("valid");
  else if ((result.variant.group === "proof" || result.variant.group === "token") && result.exchange.status !== 200) markDemo("misuse");
  else if (result.variant.group === "policy") markDemo("bola");
}

function Verdict({ result }: { result: VariantResult }) {
  if (!result.ok) return <Badge tone="critical">{t("kết quả bất thường")}</Badge>;
  if (result.variant.weakness) return <Badge tone="alert">{t("cho qua — điểm yếu của cấu hình này")}</Badge>;
  return <Badge tone="quiet">{result.exchange.status === 200 ? t("cho phép đúng như kỳ vọng") : t("chặn đúng như kỳ vọng")}</Badge>;
}

function TargetForm({ target, fixed, onChange }: { target: SandboxTarget; fixed: Partial<SandboxTarget>; onChange: (target: SandboxTarget) => void }) {
  const set = <Name extends keyof SandboxTarget>(name: Name, value: SandboxTarget[Name]) => onChange({ ...target, [name]: value });
  const shown = { ...target, ...fixed };
  const note = (name: keyof SandboxTarget) => (name in fixed ? t("Tự đặt theo kịch bản đang chọn.") : undefined);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Field label={t("Phương thức")} hint={note("method") ?? t("GET đọc, POST thay đổi.")}>
        <Segmented label={t("Phương thức")} value={shown.method} onChange={value => set("method", value)} options={[{ value: "GET", label: "GET" }, { value: "POST", label: "POST" }]} />
      </Field>
      <Field label={t("Tài nguyên (Item)")} hint={note("item") ?? t("Lẻ: của Alice · Chẵn: của Bob · 5, 15, 25… chia sẻ cho Mallory.")}>
        <input className={inputClass} type="number" min={1} max={1000} inputMode="numeric" value={shown.item} onChange={event => set("item", Math.min(1000, Math.max(1, Number(event.target.value) || 1)))} />
      </Field>
      <Field label={t("Hồ sơ Token")} hint={note("profile") ?? t("P0: Bearer thường · P1: DPoP gắn khóa P-256.")}>
        <Segmented<Profile> label={t("Hồ sơ Token")} value={shown.profile} onChange={value => set("profile", value)} options={[{ value: "p0", label: "P0 Bearer" }, { value: "p1", label: "P1 DPoP" }]} />
      </Field>
      <Field label={t("Đóng vai người gửi")} hint={note("persona") ?? PERSONAS[shown.persona]}>
        <select className={inputClass} value={shown.persona} onChange={event => set("persona", event.target.value as Persona)}>
          {(Object.keys(PERSONAS) as Persona[]).map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </Field>
      <Field label={t("Chính sách Gateway")} hint={note("mode") ?? t("Độ sâu kiểm tra quyền ở Gateway (Backend luôn kiểm tra quyền sở hữu).")}>
        <select className={inputClass} value={shown.mode} onChange={event => set("mode", event.target.value as PolicyMode)}>
          {(Object.keys(POLICY_MODES) as PolicyMode[]).map(mode => <option key={mode} value={mode}>{POLICY_MODES[mode]}</option>)}
        </select>
      </Field>
    </div>
  );
}

function VariantPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const groups = Object.keys(variantGroups) as Variant["group"][];
  const visibleGroups = groupFilter === "all" ? groups : groups.filter(g => g === groupFilter);

  const tabs: readonly { id: GroupFilter; label: string; count: number }[] = [
    { id: "all", label: t("Tất cả nhóm"), count: variants.length },
    ...groups.map(group => ({
      id: group,
      label: variantGroups[group],
      count: variants.filter(item => item.group === group).length,
    })),
  ];

  return (
    <div className="space-y-3">
      <Tabs label={t("Nhóm biến thể kiểm thử")} value={groupFilter} onChange={setGroupFilter} tabs={tabs} />
      <div className="space-y-2.5">
        {visibleGroups.map(group => (
          <div key={group} className="rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-3">
            <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[var(--ops-muted)]">{variantGroups[group]}</h3>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={variantGroups[group]}>
              {variants
                .filter(item => item.group === group)
                .map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={value === item.id}
                    onClick={() => onChange(item.id)}
                    className={`min-h-11 cursor-pointer rounded-[6px] border px-3 text-left text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)] ${
                      value === item.id
                        ? "border-[var(--ops-accent)] bg-[var(--ops-accent)] text-[var(--ops-on-accent)]"
                        : "border-[var(--ops-line)] bg-[var(--ops-panel)] text-[var(--ops-ink)] hover:border-[var(--ops-line-strong)] hover:bg-[var(--ops-hover)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Result({ result, api }: { result: VariantResult; api: SectionProps["api"] }) {
  const client = useQueryClient();
  const { exchange } = result;
  const logged = useMutation({ mutationFn: () => api.edgeEvents({ requestId: exchange.requestId ?? "", limit: 5 }) });
  const blocked = exchange.code === "blocked";

  const payload = useMemo(() => ({
    variant_id: result.variant.id,
    variant_label: result.variant.label,
    requirement: result.variant.requirement,
    threat: result.variant.threat,
    expected: expectedOf(result.variant),
    observed: outcomeOf(exchange),
    ok: result.ok,
    method: exchange.method,
    path: exchange.path,
    status: exchange.status,
    code: exchange.code,
    request_id: exchange.requestId,
    ms: exchange.ms,
    trace: exchange.trace,
    captured_at: new Date().toISOString(),
  }), [result, exchange]);

  const payloadJson = useMemo(() => JSON.stringify(payload, null, 2), [payload]);
  const [checksum, setChecksum] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void sha256Hex(payloadJson).then(hash => {
      if (active) setChecksum(hash);
    });
    return () => { active = false; };
  }, [payloadJson]);

  const evidenceTitle = `PEP Check · ${result.variant.label} (${outcomeOf(exchange)})`;
  const evidencePath = `exchange:${result.variant.id}:${exchange.requestId ?? "local"}`;
  const evidenceMeta = useMemo(() => ({
    requirement: result.variant.requirement,
    requirements: [result.variant.requirement],
    threat: result.variant.threat,
    status: exchange.status,
    code: exchange.code,
    request_id: exchange.requestId,
    ok: result.ok,
  }), [result, exchange]);

  const recordExchange = useMutation({
    mutationFn: async () => {
      const hash = checksum ?? await sha256Hex(payloadJson);
      return api.recordEvidence({
        kind: "export",
        title: evidenceTitle.slice(0, 200),
        path: evidencePath.slice(0, 300),
        checksum: hash,
        metadata: evidenceMeta,
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("evidence") });
      void client.invalidateQueries({ queryKey: key("audit") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });

  const citation = formatEvidenceCitation({
    kind: "export",
    title: evidenceTitle,
    path: evidencePath,
    checksum,
    created_at: payload.captured_at,
    metadata: recordExchange.data ? { ...evidenceMeta, event_id: recordExchange.data.event_id } : evidenceMeta,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Verdict result={result} />
        <Badge tone={exchange.status === 200 ? "quiet" : exchange.status === 429 ? "alert" : "ink"}>{outcomeOf(exchange)}</Badge>
        <span className="font-mono text-xs text-[var(--ops-muted)]">
          {number(exchange.ms, 1)} ms{refusedAt(exchange) ? ` · ${t("chặn tại tầng {0}", refusedAt(exchange)!)}` : ""}
        </span>
      </div>
      <TraceStrip trace={exchange.trace} />
      {exchange.code && (
        <div className={`rounded-[8px] border p-3 ${exchange.status === 429 ? "border-[color-mix(in_srgb,var(--ops-accent)_50%,transparent)] bg-[var(--ops-info-bg)]" : "border-[color-mix(in_srgb,var(--ops-danger)_50%,transparent)] bg-[var(--ops-danger-bg)]"}`}>
          <Reason code={exchange.code} />
        </div>
      )}
      {blocked && (
        <p role="alert" className="flex flex-wrap items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--ops-accent)_50%,transparent)] bg-[var(--ops-info-bg)] p-3 text-xs">
          <ShieldOff size={15} aria-hidden="true" /> {t("Địa chỉ trình duyệt này đang bị Guard khóa tạm {0} giây sau nhiều lần kiểm tra sai.", exchange.retryAfter ?? "…")}
          <Link to="/crypto/detections?tab=guard" className="inline-flex min-h-11 items-center font-bold text-[var(--ops-accent)] underline">{t("Mở Edge Guard để gỡ chặn")}</Link>
        </p>
      )}
      <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
        <div><dt className="text-[var(--ops-muted)]">{t("Yêu cầu gửi đi")}</dt><dd><Mono>{exchange.method} {exchange.path}</Mono></dd></div>
        <div><dt className="text-[var(--ops-muted)]">{t("Kết quả kỳ vọng")}</dt><dd><Mono>{expectedOf(result.variant)}</Mono></dd></div>
        <div>
          <dt className="text-[var(--ops-muted)]">Request ID</dt>
          <dd className="flex flex-wrap items-center gap-1">
            <Mono>{exchange.requestId ?? "—"}</Mono>
            {exchange.requestId && (
              <>
                <CopyButton value={exchange.requestId} label={t("Chép")} />
                <Link to={`/crypto/telemetry?request=${encodeURIComponent(exchange.requestId)}`} className="inline-flex min-h-11 items-center rounded-[6px] px-2 text-xs font-bold text-[var(--ops-accent)] hover:underline">
                  {t("Truy vết trong Lưu lượng →")}
                </Link>
              </>
            )}
          </dd>
        </div>
        <div><dt className="text-[var(--ops-muted)]">{t("Kiểm soát bảo mật")}</dt><dd><Mono>{formatControlId(result.variant.requirement)}</Mono> · {result.variant.threat}</dd></div>
      </dl>

      <div className="flex flex-wrap items-center gap-2 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] p-3">
        <Button
          variant="secondary"
          onClick={() => recordExchange.mutate()}
          disabled={recordExchange.isPending || recordExchange.isSuccess}
        >
          {recordExchange.isSuccess ? <CheckCircle2 size={15} aria-hidden="true" /> : <FilePlus2 size={15} aria-hidden="true" />}
          {recordExchange.isSuccess
            ? t("Đã ghi vào chuỗi Audit (#{0})", recordExchange.data.event_id)
            : recordExchange.isPending
              ? t("Đang ghi bằng chứng…")
              : t("Neo vào sổ bằng chứng SHA-256")}
        </Button>
        <Button
          variant="ghost"
          onClick={() => download(`exchange-${result.variant.id}-${(exchange.requestId ?? "capture").slice(0, 8)}.json`, payloadJson, "application/json")}
        >
          <Download size={15} aria-hidden="true" /> {t("Tải JSON")}
        </Button>
        <CopyButton value={citation} label={t("Chép trích dẫn")} />
        {recordExchange.error && <span role="alert" className="text-xs text-[var(--ops-danger)]">{errorText(recordExchange.error)}</span>}
      </div>

      <details className="rounded-[8px] border border-[var(--ops-line)] p-3 text-xs">
        <summary className="list-item min-h-11 cursor-pointer py-3 font-bold">{t("Nội dung phản hồi (JSON)")}</summary>
        <div className="mt-2"><Json value={exchange.body} /></div>
      </details>
      <div>
        <Button variant="ghost" onClick={() => logged.mutate()} disabled={!exchange.requestId || logged.isPending}>
          {logged.isPending ? t("Đang đọc nhật ký…") : t("Đối chiếu sự kiện bảo mật đã ghi")}
        </Button>
        {logged.error && <p role="alert" className="mt-2 text-xs text-[var(--ops-danger)]">{errorText(logged.error)}</p>}
        {logged.data && (logged.data.items.length
          ? <div className="mt-2"><Json value={logged.data.items[0]} /></div>
          : <p className="mt-2 text-xs text-[var(--ops-muted)]">{t("Chưa có sự kiện khớp mã này (khi đang bị tràn, Guard chỉ ghi sự kiện 1 lần lúc bắt đầu chặn).")}</p>)}
      </div>
    </div>
  );
}

export default function RequestStudioSection({ api }: SectionProps) {
  const [params, setParams] = useSearchParams();
  const pageTab: PageTab = params.get("tab") === "ddos" ? "ddos" : "pep";
  const presetParam = params.get("preset");
  const initialVariant = presetParam && variants.some(v => v.id === presetParam) ? presetParam : "valid";

  const [target, setTarget] = useState<SandboxTarget>(defaultTarget);
  const [variantId, setVariantId] = useState(initialVariant);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stranger = useMemo(() => api.newSigner(), [api]);

  useEffect(() => {
    if (presetParam && variants.some(v => v.id === presetParam)) {
      setVariantId(presetParam);
    }
  }, [presetParam]);

  const setPageTab = (nextTab: PageTab) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextTab === "pep") next.delete("tab"); else next.set("tab", nextTab);
      return next;
    }, { replace: true });
  };

  const variant = variantById(variantId);
  const effective = { ...target, ...variant.target };

  const send = useMutation({
    mutationFn: (chosen?: Variant) => sendVariant(api, chosen ?? variant, target, stranger),
    onSuccess: markSteps,
  });
  const suite = useMutation<{ results: VariantResult[]; run: RunDraft }>({
    mutationFn: () => runSuite(api, target, (_result, done, total) => setProgress({ done, total })),
    onSuccess: ({ results }) => results.forEach(markSteps),
    onSettled: () => setProgress(null),
  });
  const busy = send.isPending || suite.isPending;
  const decided = useRef<HTMLDivElement>(null);
  const suiteCard = useRef<HTMLDivElement>(null);
  const reveal = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  useEffect(() => { if (send.data || send.error) reveal(decided.current); }, [send.data, send.error]);
  useEffect(() => { if (suite.data || suite.error) reveal(suiteCard.current); }, [suite.data, suite.error]);
  const passed = suite.data?.results.filter(item => item.ok).length ?? 0;

  return (
    <div className="space-y-4">
      <Tabs
        label={t("Chế độ mô phỏng tấn công")}
        value={pageTab}
        onChange={setPageTab}
        tabs={[
          { id: "pep", label: t("Kiểm thử 6 tầng PEP (24 kịch bản)") },
          { id: "ddos", label: t("Chống tràn DDoS & Edge Guard") },
        ]}
      />

      {pageTab === "ddos" ? (
        <DdosSection api={api} />
      ) : (
        <div className="space-y-4">
          {/* 1. Live 6-Stage Cost-Ordered PEP Blueprint */}
          <PepPipelineSchematic
            activeStep={send.data ? (refusedAt(send.data.exchange) ?? "backend") : null}
            failedStep={send.data ? refusedAt(send.data.exchange) : null}
          />

          {/* 2. One-Tap Interactive Showcase Scenarios (immediately playable!) */}
          <section aria-label={t("Kịch bản trình diễn 1 chạm")} className="ops-card rounded-[10px] border border-[var(--ops-line)] bg-[var(--ops-panel)] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={15} className="text-[var(--ops-accent)]" aria-hidden="true" />
                <h3 className="text-sm font-extrabold text-[var(--ops-ink)]">{t("Bấm thử nhanh (1 chạm gửi thẳng qua 6 tầng PEP)")}</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" onClick={() => send.mutate(variant)} disabled={busy}>
                  <Send size={15} aria-hidden="true" /> {send.isPending ? t("Đang gửi…") : t("Gửi kịch bản đang chọn")}
                </Button>
                <Button variant="secondary" onClick={() => suite.mutate()} disabled={busy}>
                  <ListChecks size={15} aria-hidden="true" /> {suite.isPending ? t("Đang chạy {0}/{1}…", progress?.done ?? 0, progress?.total ?? variants.length) : t("Chạy toàn bộ {0} kịch bản", variants.length)}
                </Button>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label={t("Kịch bản nhanh")}>
              {QUICK_SCENARIOS.map(preset => {
                const active = variantId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    disabled={busy}
                    onClick={() => {
                      setVariantId(preset.id);
                      send.mutate(variantById(preset.id));
                    }}
                    className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-[8px] border px-3 py-2.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-accent)] disabled:opacity-60 ${
                      active
                        ? "border-[var(--ops-accent)] bg-[var(--ops-accent)] text-[var(--ops-on-accent)]"
                        : "border-[var(--ops-line)] bg-[var(--ops-soft)] text-[var(--ops-ink)] hover:border-[var(--ops-line-strong)] hover:bg-[var(--ops-hover)]"
                    }`}
                  >
                    <span className="font-extrabold">{preset.label}</span>
                    <span className={`mt-0.5 font-mono text-xs ${active ? "opacity-90" : "text-[var(--ops-muted)]"}`}>{preset.hint}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--ops-line)] bg-[var(--ops-soft)] px-3 py-2 text-xs">
              <span>
                <b>{variant.label}:</b> <span className="text-[var(--ops-muted)]">{variant.does}</span>
              </span>
              <span className="flex items-center gap-1.5 font-mono">
                <Badge tone="ink">{formatControlId(variant.requirement)}</Badge>
                <Mono>{expectedOf(variant)}</Mono>
              </span>
            </div>
          </section>

          {/* 3. Live Gateway Decision & Forensic Trace (immediately visible below presets) */}
          <div ref={decided} className="scroll-mt-4">
            <LabModule
              code="PEP · TRACE"
              title={t("Kết quả & Truy vết 6 tầng PEP")}
              subtitle={t("Quan sát tầng nào cho qua, tầng nào chặn kèm giải thích chuẩn RFC và nút neo bằng chứng SHA-256.")}
              icon={<SectionGlyph id="evidence" size={20} />}
              defaultOpen={true}
            >
              {send.error ? (
                <p role="alert" className="text-sm text-[var(--ops-danger)]">{errorText(send.error)}</p>
              ) : send.data ? (
                <Result key={`${send.data.variant.id}-${send.data.exchange.requestId ?? send.submittedAt}`} result={send.data} api={api} />
              ) : (
                <div className="space-y-3">
                  <TraceStrip trace={null} pending={send.isPending} />
                  <p className="text-sm text-[var(--ops-muted)]">
                    {send.isPending ? t("Đang chờ Gateway phản hồi…") : t("Bấm bất kỳ kịch bản nhanh nào phía trên để xem từng tầng PEP xử lý trực tiếp.")}
                  </p>
                </div>
              )}
            </LabModule>
          </div>

          {/* 4. Automated 24-Variant Security Test Suite Result */}
          {(suite.data || suite.error || suite.isPending) && (
            <div ref={suiteCard} className="scroll-mt-4">
              <LabModule
                code="PEP · SUITE"
                title={t("Kết quả toàn bộ 24 kịch bản bảo mật")}
                subtitle={t("Tự động gửi lần lượt 24 biến thể hợp lệ và tấn công, đối chiếu kết quả thực tế với kỳ vọng.")}
                icon={<SectionGlyph id="experiments" size={20} />}
                badge={suite.data && <Badge tone={passed === suite.data.results.length ? "quiet" : "alert"}>{t("{0}/{1} đúng kỳ vọng", passed, suite.data.results.length)}</Badge>}
                defaultOpen={true}
              >
                {suite.error ? (
                  <p role="alert" className="text-sm text-[var(--ops-danger)]">{errorText(suite.error)}</p>
                ) : suite.isPending ? (
                  <div className="space-y-2">
                    <p role="status" className="text-sm text-[var(--ops-muted)]">{t("Đang gửi biến thể {0}/{1}…", progress?.done ?? 0, progress?.total ?? variants.length)}</p>
                    <InlineSkeleton lines={3} label={t("Đang chạy bộ 24 kịch bản…")} />
                  </div>
                ) : suite.data ? (
                  <>
                    <Table columns={[t("Kịch bản"), t("Mối đe dọa"), t("Kỳ vọng"), t("Thực tế"), t("Chặn ở tầng"), "ms", ""]} scroll>
                      {suite.data.results.map(item => (
                        <Row key={item.variant.id}>
                          <Cell><b>{item.variant.label}</b><div className="text-[var(--ops-muted)]">{variantGroups[item.variant.group]}</div></Cell>
                          <Cell>{item.variant.threat}</Cell>
                          <Cell><Mono>{expectedOf(item.variant)}</Mono></Cell>
                          <Cell><Mono>{outcomeOf(item.exchange)}</Mono></Cell>
                          <Cell>{refusedAt(item.exchange) ?? "—"}</Cell>
                          <Cell>{number(item.exchange.ms, 1)}</Cell>
                          <Cell><Badge tone={item.ok ? (item.variant.weakness ? "ink" : "quiet") : "alert"}>{item.ok ? (item.variant.weakness ? t("đã chứng minh điểm yếu") : t("đạt")) : t("lệch")}</Badge></Cell>
                        </Row>
                      ))}
                    </Table>
                    <div className="mt-4"><RunActions api={api} run={suite.data.run} /></div>
                  </>
                ) : null}
              </LabModule>
            </div>
          )}

          {/* 5. Advanced Customizer (Collapsed by default for clean progressive disclosure) */}
          <LabModule
            code="PEP · ADVANCED"
            title={t("Tùy biến nâng cao: Chọn trong 24 biến thể & Đối tượng đích")}
            subtitle={t("Chỉnh phương thức HTTP, ID tài nguyên, hồ sơ P0 Bearer / P1 DPoP, vai trò và độ sâu chính sách RBAC/ABAC/ReBAC.")}
            icon={<SectionGlyph id="requests" size={20} />}
            badge={<Badge>{variants.length} {t("biến thể")}</Badge>}
            defaultOpen={false}
          >
            <div className="space-y-4">
              <VariantPicker value={variantId} onChange={id => { setVariantId(id); send.reset(); }} />
              <div className="border-t border-[var(--ops-line)] pt-4">
                <TargetForm target={target} fixed={variant.target ?? {}} onChange={setTarget} />
                <p className="mt-3 break-all font-mono text-xs text-[var(--ops-muted)]">
                  {effective.method} {sandboxPath(effective)} · {t("Vùng thử nghiệm cô lập, không đọc hay sửa dữ liệu người dùng thật.")}
                </p>
              </div>
            </div>
          </LabModule>
        </div>
      )}
    </div>
  );
}
