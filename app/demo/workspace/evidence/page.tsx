import type { Metadata } from "next";
import { EvidenceExplorer } from "@/components/evidence-explorer";

export const metadata: Metadata = { title: "Evidence explorer" };

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ patient?: string | string[] }> }) {
  const { patient: rawPatient } = await searchParams;
  const patient = typeof rawPatient === "string" ? rawPatient : undefined;
  return <EvidenceExplorer key={patient ?? "all"} initialPatientId={patient} />;
}
