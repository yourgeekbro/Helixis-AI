import { statusLabels, type ClinicalStatus } from "@/lib/data";

export function StatusBadge({ value }: { value: ClinicalStatus }) {
  return (
    <span className={`status status-${value.toLowerCase()}`}>
      <i aria-hidden="true" />
      {statusLabels[value]}
    </span>
  );
}
