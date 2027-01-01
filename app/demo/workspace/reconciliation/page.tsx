import type { Metadata } from "next";
import { ReconciliationWorklist } from "@/components/reconciliation-worklist";

export const metadata: Metadata = { title: "Reconciliation" };

export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<{ case?: string | string[] }> }) {
  const { case: rawCaseId } = await searchParams;
  const caseId = typeof rawCaseId === "string" ? rawCaseId : undefined;
  return <ReconciliationWorklist key={caseId ?? "default"} initialCaseId={caseId} />;
}
