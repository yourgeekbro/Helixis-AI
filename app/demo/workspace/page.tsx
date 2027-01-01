import type { Metadata } from "next";
import { OverviewView } from "@/components/overview-view";

export const metadata: Metadata = { title: "Synthetic workspace" };

export default function DemoWorkspacePage() {
  return <OverviewView />;
}
