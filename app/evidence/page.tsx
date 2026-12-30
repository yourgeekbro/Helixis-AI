import type { Metadata } from "next";
import { EvidenceExplorer } from "@/components/evidence-explorer";

export const metadata: Metadata = { title: "Evidence explorer" };

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ patient?: string }> }) {
  const { patient } = await searchParams;
  return <EvidenceExplorer key={patient ?? "all"} initialPatientId={patient} />;
}
