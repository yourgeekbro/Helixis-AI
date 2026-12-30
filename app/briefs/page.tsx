import type { Metadata } from "next";
import { BriefsView } from "@/components/briefs-view";

export const metadata: Metadata = { title: "Clinical briefs" };

export default async function BriefsPage({ searchParams }: { searchParams: Promise<{ patient?: string }> }) {
  const { patient } = await searchParams;
  return <BriefsView key={patient ?? "default"} initialPatientId={patient} />;
}
