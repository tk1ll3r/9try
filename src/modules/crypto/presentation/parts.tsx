import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, Minus, Save, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../kernel/ui/Button";
import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import { STEPS, STEP_LABELS, type Exchange, type TraceStep } from "../domain/Exchange";
import { explain } from "../domain/reasons";
import { fileStem, toCsv, type RunDraft } from "../domain/Run";
import { errorText, key, Mono } from "./ui";

// Parts that more than one section of the console uses: the six-step trace, form controls,
// file downloads and the "save this run" action.

export function download(name: string, content: string | Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stepLook = {
  pass: "border-emerald-400/70 bg-emerald-500/12 text-emerald-200",
  fail: "border-rose-400/80 bg-rose-500/12 text-rose-200",
  skip: "border-dashed border-[var(--border)] bg-transparent text-[var(--muted)]",
  none: "border-dashed border-[var(--border)] bg-transparent text-[var(--muted)]",
} as const;

/** The six steps of the gateway for one request: which passed, where it was refused, what was never reached. */
export function TraceStrip({ trace, pending = false }: { trace: readonly TraceStep[] | null; pending?: boolean }) {
  return <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label="Gateway steps">
    {STEPS.map((name, index) => {
      const step = trace?.find(item => item.step === name);
      const state = step?.result ?? "none";
      const Icon = state === "pass" ? Check : state === "fail" ? X : Minus;
      const status = pending ? "waiting" : state === "pass" ? "passed" : state === "fail" ? "refused here" : state === "skip" ? "skipped" : trace ? "not reached" : "—";
      return <li key={name} className={`rounded-xl border-2 p-3 shadow-[2px_2px_0_var(--edge)] ${stepLook[state]} ${pending ? "animate-pulse motion-reduce:animate-none" : ""}`} title={STEP_LABELS[name].what}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider opacity-70">{index + 1}</span>
          <Icon size={15} aria-hidden />
        </div>
        <p className="mt-1 text-sm font-black">{STEP_LABELS[name].title}</p>
        <p className="text-xs font-semibold">{status}{step && state !== "none" && state !== "skip" ? ` · ${step.ms} ms` : ""}</p>
        {step?.reason && <p className="mt-1 break-words font-mono text-xs leading-4">{step.reason}</p>}
      </li>;
    })}
  </ol>;
}

export const refusedAt = (exchange: Exchange) => exchange.trace.find(step => step.result === "fail")?.step ?? null;

/** A refusal code with what it means; an unknown code is shown as it is. */
export function Reason({ code, compact = false }: { code: string | null | undefined; compact?: boolean }) {
  if (!code) return <span className="text-[var(--muted)]">—</span>;
  const meaning = explain(code);
  if (compact) return <span title={meaning ? `${meaning.text}${meaning.basis ? ` (${meaning.basis})` : ""}` : undefined}><Mono>{code}</Mono>{meaning && <span className="mt-0.5 block text-xs leading-4 text-[var(--muted)]">{meaning.text}</span>}</span>;
  return <span className="block">
    <span className="block text-sm font-semibold leading-5">{meaning?.text ?? "The gateway refused the request."}</span>
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--muted)]"><Mono>{code}</Mono>{meaning?.basis && <span>· {meaning.basis}</span>}</span>
  </span>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs font-semibold">
    <span className="text-[var(--muted)]">{label}</span>
    <div className="mt-1">{children}</div>
    {hint && <span className="mt-1 block text-xs font-normal leading-4 text-[var(--muted)]">{hint}</span>}
  </label>;
}

export const inputClass = "min-h-11 w-full rounded-xl border-2 border-[var(--field-line)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] transition-colors focus-visible:border-[var(--focus)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]";

/** A small set of choices where every option stays visible. */
export function Segmented<Value extends string>({ label, value, options, onChange }: { label: string; value: Value; options: readonly { value: Value; label: string; title?: string }[]; onChange: (value: Value) => void }) {
  return <div role="group" aria-label={label} className="flex min-w-0 flex-wrap gap-1 rounded-xl border-2 border-[var(--field-line)] bg-[var(--soft)] p-1 shadow-[2px_2px_0_var(--edge)]">
    {options.map(option => <button key={option.value} type="button" title={option.title} aria-pressed={value === option.value} onClick={() => onChange(option.value)}
      className={`min-h-11 flex-1 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] ${value === option.value ? "bg-[var(--ink)] text-[var(--paper)] shadow" : "text-[var(--muted)] hover:text-[var(--ink)]"}`}>{option.label}</button>)}
  </div>;
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" aria-label={`${label}: ${value}`} onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}
    className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--muted)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]">
    {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}{copied ? "Copied" : label}
  </button>;
}

export function downloadRun(run: RunDraft & { id?: string }) {
  const stem = fileStem(run);
  download(`${stem}.csv`, toCsv(run.samples), "text/csv;charset=utf-8");
  download(`${stem}.json`, JSON.stringify(run, null, 2), "application/json");
}

/** Download a finished run as CSV + JSON, and keep it with the other evidence. */
export function RunActions({ api, run }: { api: CryptoConsoleApi; run: RunDraft }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => api.recordRun(run),
    onSuccess: () => { void client.invalidateQueries({ queryKey: key("runs") }); void client.invalidateQueries({ queryKey: key("traceability") }); },
  });
  return <div className="flex flex-wrap items-center gap-2">
    <Button variant="secondary" onClick={() => downloadRun(run)}><Download size={15} /> CSV + JSON</Button>
    <Button variant="ghost" className="border-2 border-[var(--border)]" onClick={() => save.mutate()} disabled={save.isPending || save.isSuccess}>
      <Save size={15} /> {save.isSuccess ? "Saved to evidence" : save.isPending ? "Saving…" : "Save to evidence"}
    </Button>
    {save.error && <span role="alert" className="text-xs text-red-600 dark:text-red-300">{errorText(save.error)}</span>}
    {save.isSuccess && <span role="status" className="font-mono text-xs text-[var(--muted)]">run {save.data.run_id.slice(0, 8)}</span>}
  </div>;
}
