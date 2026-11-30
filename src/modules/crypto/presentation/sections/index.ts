import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import { t } from "../../../../kernel/i18n";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";

// The sections of the CryptoTrust console.
//
// To add a section: write `sections/<Name>Section.tsx` with a default export that takes `{ api }`,
// then add one line to `sections` below. The navigation, the address (/crypto/<id>) and the lazy
// download all follow from that line.

export type SectionProps = { api: CryptoConsoleApi };

export interface SectionDef {
  id: string;
  label: string;
  group: GroupId;
  /** One line under the title: what the person does here. */
  summary: string;
  Component: LazyExoticComponent<ComponentType<SectionProps>>;
}

export const groups = [
  { id: "demo", label: "Demo" },
  { id: "monitor", label: "Monitor" },
  { id: "control", label: "Control" },
  { id: "report", label: "Report" },
] as const;

export type GroupId = typeof groups[number]["id"];

const section = (id: string, label: string, group: GroupId, summary: string, load: () => Promise<{ default: ComponentType<SectionProps> }>): SectionDef =>
  ({ id, label, group, summary, Component: lazy(load) });

export const sections: SectionDef[] = [
  section("overview", "Overview", "monitor", "What needs you now, the demonstration path, and the gateway's latest decisions.", () => import("./OverviewSection")),
  section("requests", "Request Studio", "demo", "Send one request, valid or misused, and watch each step of the gateway decide.", () => import("./RequestStudioSection")),
  section("shield", "DDoS Shield", "demo", "Flood the sandbox within fixed bounds and watch the guard refuse it.", () => import("./DdosSection")),
  section("telemetry", "Telemetry", "monitor", "Every decision of the gateway, the evidence chain, and the lab SIEM.", () => import("./TelemetrySection")),
  section("detections", "Detections", "monitor", "Rules H1–H13 over the gateway's log: what fired, and what you did about it.", () => import("./DetectionsSection")),
  section("accounts", "Accounts", "control", "Every account: profile, roles and features, friends, posts, sign-in.", () => import("./AccountsSection")),
  section("guard", "Guard", "control", "Limits and the callers blocked right now.", () => import("./GuardSection")),
  section("keys", "Keys", "control", "Token keys and the audit key: rotation, overlap, retirement.", () => import("./KeysSection")),
  section("access", "Access", "control", "Your roles, the live admin sessions, and gateway attestation.", () => import("./AccessSection")),
  section("audit", "Audit", "control", "The hash-chained security log, sealed in signed batches.", () => import("./AuditSection")),
  section("workflow", t("Quy trình NT219"), "report", t("Theo dõi thiết kế CryptoTrust qua 10 bước và mở mã yêu cầu để xem bằng chứng kiểm thử."), () => import("./WorkflowSection")),
  section("experiments", "Experiments", "report", "Run the experiments of the brief and export their data.", () => import("./ExperimentsSection")),
  section("results", "Results", "report", "Recorded timings, test runs and scenarios.", () => import("./ResultsSection")),
  section("datasets", "Attack data", "report", "The generated attack corpus.", () => import("./DatasetSection")),
  section("evidence", "Evidence", "report", "Threat → requirement → mechanism → test, and the evidence files.", () => import("./EvidenceSection")),
];

/** Addresses of sections that were merged into another one. */
const MOVED: Record<string, string> = { lab: "results", benchmarks: "results", traceability: "evidence" };

/** Where an old address now leads, or null when it is current. */
export function aliasOf(pathname: string): string | null {
  const id = pathname.split("/")[2];
  return id && MOVED[id] ? `/crypto/${MOVED[id]}` : null;
}

export function sectionAt(pathname: string): SectionDef {
  const id = pathname.split("/")[2];
  return sections.find(item => item.id === (MOVED[id] ?? id)) ?? sections[0];
}

export const pathOf = (item: SectionDef) => (item.id === "overview" ? "/crypto" : `/crypto/${item.id}`);
