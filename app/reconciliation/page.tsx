import type { Metadata } from "next";
import { ReconciliationWorklist } from "@/components/reconciliation-worklist";

export const metadata: Metadata = { title: "Reconciliation" };

export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<{ case?: string }> }) {
  const { case: caseId } = await searchParams;
  return <ReconciliationWorklist key={caseId ?? "default"} initialCaseId={caseId} />;
}
