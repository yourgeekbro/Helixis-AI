import { redirect } from "next/navigation";
import { legacyDemoDestination } from "@/lib/demo-routing";

export default async function LegacyDemoPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(legacyDemoDestination("reconciliation", await searchParams));
}
