import { AppShell } from "@/components/app-shell";
import { WorkspaceProvider } from "@/components/workspace-provider";
import "../../workspace.css";

export default function DemoWorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <WorkspaceProvider>
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
