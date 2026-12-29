import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/app-shell";
import { WorkspaceProvider } from "@/components/workspace-provider";
import "./globals.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: { default: "Helixis AI — Clinical Intelligence", template: "%s · Helixis AI" },
  description: "A verification-first clinical intelligence workspace for clinicians.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#102c3a",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="bg-canvas">
      <body>
        <WorkspaceProvider>
          <AppShell>{children}</AppShell>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
