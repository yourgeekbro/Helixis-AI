"use client";

import { useState } from "react";
import type { AuditKind } from "@/lib/data";
import { ActivityFeed } from "./activity-feed";
import { PageHeader } from "./page-header";
import { useWorkspace } from "./workspace-provider";

const filters: { value: AuditKind | "ALL"; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "decision", label: "Decisions" },
  { value: "brief", label: "Briefs" },
  { value: "discrepancy", label: "Discrepancies" },
  { value: "snapshot", label: "Snapshots" },
  { value: "import", label: "Imports" },
];

export function AuditLogView() {
  const { audit } = useWorkspace();
  const [filter, setFilter] = useState<AuditKind | "ALL">("ALL");
  const events = filter === "ALL" ? audit : audit.filter((e) => e.kind === filter);

  return (
    <>
      <PageHeader eyebrow="MANAGEMENT" title="Audit log" subtitle="An append-only record of system events and clinician decisions in this session." />
      <section className="panel" aria-labelledby="audit-title">
        <div className="panel-header"><div><h2 id="audit-title">Events</h2><p>{events.length} shown</p></div></div>
        <div className="chip-row" role="group" aria-label="Filter events">
          {filters.map((f) => (
            <button key={f.value} type="button" className={`chip ${filter === f.value ? "active" : ""}`} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
            </button>
          ))}
        </div>
        <ActivityFeed events={events} showActor />
      </section>
    </>
  );
}
