import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, Minus, Save, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { t } from "../../../kernel/i18n";
import { Button } from "../../../kernel/ui/Button";
import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import { STEPS, STEP_LABELS, type Exchange, type TraceStep } from "../domain/Exchange";
import { explain } from "../domain/reasons";
import { fileStem, toCsv, type RunDraft } from "../domain/Run";
import { errorText, key, Mono } from "./ui";

export function download(name: string, content: string | Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stepLook = {
  pass: "border-[color-mix(in_srgb,var(--q-ink)_50%,transparent)] bg-[var(--q-soft)] text-[var(--q-ink)]",
  fail: "border-[color-mix(in_srgb,var(--q-sig-ink)_55%,transparent)] bg-[var(--q-sig-soft)] text-[var(--q-sig-ink)]",
  skip: "border-dashed border-[var(--q-line)] bg-transparent text-[var(--q-muted)]",
  none: "border-dashed border-[var(--q-line)] bg-transparent text-[var(--q-muted)]",
} as const;

export function TraceStrip({ trace, pending = false }: { trace: readonly TraceStep[] | null; pending?: boolean }) {
  return <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label={t("Các bước kiểm soát Gateway")}>
    {STEPS.map((name, index) => {
      const step = trace?.find(item => item.step === name);
      const state = step?.result ?? "none";
      const Icon = state === "pass" ? Check : state === "fail" ? X : Minus;
      const status = pending
        ? t("đang chờ")
        : state === "pass"
          ? t("đạt")
          : state === "fail"
            ? t("chặn tại đây")
            : state === "skip"
              ? t("bỏ qua")
              : trace
                ? t("chưa tới")
                : "—";
      return <li key={name} className={`rounded-[8px] border p-3 ${stepLook[state]} ${pending ? "animate-pulse motion-reduce:animate-none" : ""}`} title={STEP_LABELS[name].what}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-bold uppercase tracking-wider opacity-80">{index + 1}</span>
          <Icon size={14} aria-hidden="true" />
        </div>
        <p className="mt-1 text-sm font-semibold text-[var(--q-ink)]">{STEP_LABELS[name].title}</p>
        <p className="font-mono text-xs font-semibold">{status}{step && state !== "none" && state !== "skip" ? ` · ${step.ms} ms` : ""}</p>
        {step?.reason && <p className="mt-1 break-words font-mono text-xs leading-4 text-[var(--q-ink)]">{step.reason}</p>}
      </li>;
    })}
  </ol>;
}

export const refusedAt = (exchange: Exchange) => exchange.trace.find(step => step.result === "fail")?.step ?? null;

export function Reason({ code, compact = false }: { code: string | null | undefined; compact?: boolean }) {
  if (!code) return <span className="text-[var(--q-muted)]">—</span>;
  const meaning = explain(code);
  if (compact) return <span title={meaning ? `${meaning.text}${meaning.basis ? ` (${meaning.basis})` : ""}` : undefined}><Mono>{code}</Mono>{meaning && <span className="mt-0.5 block text-xs leading-4 text-[var(--q-muted)]">{meaning.text}</span>}</span>;
  return <span className="block">
    <span className="block text-sm font-semibold leading-5 text-[var(--q-ink)]">{meaning?.text ?? t("Cổng bảo mật đã từ chối yêu cầu.")}</span>
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--q-muted)]"><Mono>{code}</Mono>{meaning?.basis && <span>· {meaning.basis}</span>}</span>
  </span>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs font-semibold">
    <span className="text-[var(--q-muted)]">{label}</span>
    <div className="mt-1">{children}</div>
    {hint && <span className="mt-1 block text-xs font-normal leading-4 text-[var(--q-muted)]">{hint}</span>}
  </label>;
}

export const inputClass = "min-h-11 w-full rounded-[7px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-sm text-[var(--q-ink)] transition-colors focus-visible:border-[var(--q-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-ink)]";

export function Segmented<Value extends string>({ label, value, options, onChange }: { label: string; value: Value; options: readonly { value: Value; label: string; title?: string }[]; onChange: (value: Value) => void }) {
  return <div role="group" aria-label={label} className="flex min-w-0 flex-wrap gap-1 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-soft)] p-1">
    {options.map(option => <button key={option.value} type="button" title={option.title} aria-pressed={value === option.value} onClick={() => onChange(option.value)}
      className={`min-h-11 flex-1 cursor-pointer whitespace-nowrap rounded-[6px] px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-ink)] ${value === option.value ? "bg-[var(--q-ink)] text-[var(--q-on-ink)]" : "text-[var(--q-muted)] hover:bg-[var(--q-hover)] hover:text-[var(--q-ink)]"}`}>{option.label}</button>)}
  </div>;
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const text = label ?? t("Sao chép");
  return <button type="button" aria-label={`${text}: ${value}`} onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}
    className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-xs font-semibold text-[var(--q-muted)] transition-colors hover:bg-[var(--q-hover)] hover:text-[var(--q-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--q-ink)]">
    {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}{copied ? t("Đã sao chép") : text}
  </button>;
}

export function downloadRun(run: RunDraft & { id?: string }) {
  const stem = fileStem(run);
  download(`${stem}.csv`, toCsv(run.samples), "text/csv;charset=utf-8");
  download(`${stem}.json`, JSON.stringify(run, null, 2), "application/json");
}

export function RunActions({ api, run }: { api: CryptoConsoleApi; run: RunDraft }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => api.recordRun(run),
    onSuccess: () => { void client.invalidateQueries({ queryKey: key("runs") }); void client.invalidateQueries({ queryKey: key("traceability") }); },
  });
  return <div className="flex flex-wrap items-center gap-2">
    <Button variant="secondary" onClick={() => downloadRun(run)}><Download size={14} aria-hidden="true" /> CSV + JSON</Button>
    <Button variant="ghost" onClick={() => save.mutate()} disabled={save.isPending || save.isSuccess}>
      <Save size={14} aria-hidden="true" /> {save.isSuccess ? t("Đã lưu vào bằng chứng") : save.isPending ? t("Đang lưu…") : t("Lưu vào bằng chứng")}
    </Button>
    {save.error && <span role="alert" className="text-xs text-[var(--q-sig-ink)]">{errorText(save.error)}</span>}
    {save.isSuccess && <span role="status" className="font-mono text-xs text-[var(--q-muted)]">{t("lần chạy")} {save.data.run_id.slice(0, 8)}</span>}
  </div>;
}
