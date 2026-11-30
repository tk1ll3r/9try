import { useState } from "react";
import { Tabs } from "../ui";
import BenchmarksView from "./BenchmarksSection";
import LabView from "./LabSection";
import type { SectionProps } from ".";

// Recorded results in one place: timings (benchmarks) and the pass/fail record of test runs.

const tabs = [
  { id: "benchmarks", label: "Benchmarks" },
  { id: "runs", label: "Test runs and scenarios" },
] as const;

export default function ResultsSection({ api }: SectionProps) {
  const [tab, setTab] = useState<typeof tabs[number]["id"]>("benchmarks");
  return <div className="space-y-5">
    <Tabs label="Results" value={tab} onChange={setTab} tabs={tabs} />
    {tab === "benchmarks" ? <BenchmarksView api={api} /> : <LabView api={api} />}
  </div>;
}
