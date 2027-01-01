import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { PatientDirectory } from "@/components/patient-directory";

export const metadata: Metadata = { title: "Patients" };

export default async function PatientsPage({ searchParams }: { searchParams: Promise<{ status?: string | string[] }> }) {
  const { status: rawStatus } = await searchParams;
  const status = typeof rawStatus === "string" ? rawStatus : undefined;
  return (
    <>
      <PageHeader eyebrow="GENERAL MEDICINE" title="Patients" subtitle="Search, filter and open any patient to inspect their reconciled clinical state." />
      <PatientDirectory key={status ?? "all"} initialStatus={status} title="Patient directory" description="Select a patient to open their clinical context." />
    </>
  );
}
