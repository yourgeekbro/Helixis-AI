"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Search } from "lucide-react";
import { patients, statusLabels, type ClinicalStatus } from "@/lib/data";
import { StatusBadge } from "./status-badge";
import { useWorkspace } from "./workspace-provider";

type SortKey = "recent" | "name" | "open";
const statuses = Object.keys(statusLabels) as ClinicalStatus[];

function isStatus(value: string | undefined): value is ClinicalStatus {
  return !!value && (statuses as string[]).includes(value);
}

export function PatientDirectory({
  limit, initialStatus, title = "Patient workspace", description = "Find a patient and inspect their reconciled clinical state.", showViewAll = false,
}: { limit?: number; initialStatus?: string; title?: string; description?: string; showViewAll?: boolean }) {
  const { openCases, openPatient } = useWorkspace();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ClinicalStatus | "ALL">(isStatus(initialStatus) ? initialStatus : "ALL");
  const [sort, setSort] = useState<SortKey>("recent");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const openCount = (id: string) => openCases.filter((c) => c.patientId === id).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = patients.filter((p) => {
      const matches = !q || [p.name, p.mrn, p.department].join(" ").toLowerCase().includes(q);
      return matches && (status === "ALL" || p.status === status);
    });
    const counts = new Map(list.map((p) => [p.id, openCases.filter((c) => c.patientId === p.id).length]));
    return [...list].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "open") return (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0);
      return b.lastVisitOrder - a.lastVisitOrder;
    });
  }, [query, status, sort, openCases]);

  const visible = limit ? filtered.slice(0, limit) : filtered;

  return (
    <section className="panel patient-panel" aria-labelledby="patient-panel-title">
      <div className="panel-header">
        <div><h2 id="patient-panel-title">{title}</h2><p>{description}</p></div>
        {showViewAll && <Link href="/demo/workspace/patients" className="text-btn">View all <ArrowRight size={15} aria-hidden="true" /></Link>}
      </div>
      <div className="table-tools">
        <label className="search-box">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search patients</span>
          <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or patient ID..." type="search" />
          <kbd aria-hidden="true">⌘ K</kbd>
        </label>
        <div className="tool-selects">
          <select value={status} onChange={(e) => setStatus(e.target.value as ClinicalStatus | "ALL")} aria-label="Filter by clinical state">
            <option value="ALL">All states</option>
            {statuses.map((s) => <option key={s} value={s}>{statusLabels[s]}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort patients">
            <option value="recent">Most recent</option>
            <option value="name">Name A–Z</option>
            <option value="open">Most open items</option>
          </select>
        </div>
      </div>

      <div className="patient-table-wrap">
        <table className="patient-table">
          <thead><tr><th scope="col">PATIENT</th><th scope="col">LAST ENCOUNTER</th><th scope="col">CLINICAL STATE</th><th scope="col">OPEN ITEMS</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
          <tbody>
            {visible.map((p) => {
              const count = openCount(p.id);
              return (
                <tr key={p.id} onClick={() => openPatient(p.id)}>
                  <td>
                    <button type="button" className="patient-cell" onClick={(e) => { e.stopPropagation(); openPatient(p.id); }}>
                      <div className={`avatar avatar-${p.id}`} aria-hidden="true">{p.initials}</div>
                      <div><b>{p.name}</b><span>{p.age} yrs · {p.sex} <i aria-hidden="true" /> {p.mrn}</span></div>
                    </button>
                  </td>
                  <td className="last-visit">{p.lastVisit}</td>
                  <td><StatusBadge value={p.status} /></td>
                  <td><span className={`issue-count ${count ? "has-issues" : ""}`}>{count}</span></td>
                  <td><ChevronRight size={16} className="row-chevron" aria-hidden="true" /></td>
                </tr>
              );
            })}
            {visible.length === 0 && <tr><td colSpan={5} className="empty-state">No patients match your search.</td></tr>}
          </tbody>
        </table>
      </div>

      <ul className="patient-cards">
        {visible.map((p) => {
          const count = openCount(p.id);
          return (
            <li key={p.id}>
              <button type="button" className="patient-card" onClick={() => openPatient(p.id)}>
                <div className={`avatar avatar-${p.id}`} aria-hidden="true">{p.initials}</div>
                <div className="patient-card-copy">
                  <b>{p.name}</b>
                  <span>{p.age} yrs · {p.sex} · {p.mrn}</span>
                  <span className="patient-card-meta">
                    <StatusBadge value={p.status} />
                    <span>{p.lastVisit}</span>
                    {count > 0 && <span className="issue-count has-issues">{count}</span>}
                  </span>
                </div>
                <ChevronRight size={16} className="row-chevron" aria-hidden="true" />
              </button>
            </li>
          );
        })}
        {visible.length === 0 && <li className="empty-state">No patients match your search.</li>}
      </ul>

      <div className="panel-footer">
        <span>Showing {visible.length} of {patients.length} patients</span>
        {showViewAll && <Link href="/demo/workspace/patients">Open patient directory <ArrowRight size={14} aria-hidden="true" /></Link>}
      </div>
    </section>
  );
}
