import { AlertTriangle, ClipboardCheck, FileCheck2, FileText, FlaskConical } from "lucide-react";
import type { AuditEvent, AuditKind } from "@/lib/data";

const kindStyle: Record<AuditKind, { icon: React.ElementType; color: string }> = {
  snapshot: { icon: FileCheck2, color: "green" },
  discrepancy: { icon: AlertTriangle, color: "amber" },
  import: { icon: FlaskConical, color: "blue" },
  decision: { icon: ClipboardCheck, color: "green" },
  brief: { icon: FileText, color: "blue" },
};

export function ActivityFeed({ events, showActor = false }: { events: AuditEvent[]; showActor?: boolean }) {
  if (events.length === 0) return <p className="empty-state">No events match this filter.</p>;
  return (
    <ul className="activity-list">
      {events.map((e) => {
        const { icon: Icon, color } = kindStyle[e.kind];
        return (
          <li className="activity-row" key={e.id}>
            <div className={`activity-icon ${color}`}><Icon size={16} aria-hidden="true" /></div>
            <div className="activity-copy">
              <b>{e.title}</b>
              <span>{e.detail}{showActor ? ` · ${e.actor}` : ""}</span>
            </div>
            <span className="activity-tag">{e.tag}</span>
            <time>{e.time}</time>
          </li>
        );
      })}
    </ul>
  );
}
