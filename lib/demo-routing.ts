export const DEMO_WORKSPACE_ROOT = "/demo/workspace";
export type DemoWorkspaceRoute = "patients" | "reconciliation" | "briefs" | "evidence" | "audit" | "settings";

const allowedQueryKeys: Record<DemoWorkspaceRoute, readonly string[]> = {
  patients: ["status"],
  reconciliation: ["case"],
  briefs: ["patient"],
  evidence: ["patient"],
  audit: [],
  settings: [],
};

/** Legacy demo URLs never select an organization or authorize clinical access. */
export function legacyDemoDestination(
  route: DemoWorkspaceRoute,
  params: Record<string, string | string[] | undefined> = {},
): string {
  const query = new URLSearchParams();
  for (const key of allowedQueryKeys[route]) {
    const value = params[key];
    // The demo pages accept a single fixture selector. Ignore duplicates and
    // unrelated query parameters rather than forwarding arbitrary URL state.
    if (typeof value === "string") query.set(key, value);
  }
  const suffix = query.toString();
  return DEMO_WORKSPACE_ROOT + "/" + route + (suffix ? "?" + suffix : "");
}
