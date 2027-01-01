import Link from "next/link";
import { requireCurrentSession } from "../../../lib/server/auth/require-current-session";
import { resolveOrganizationAccess } from "../../../lib/server/auth/organization-access";
import { getPostgresOrganizationAccessRepository } from "../../../lib/server/auth/postgres-authorization-runtime";
import { OrganizationAdminConsole } from "../../../components/organization/organization-admin-console";

export const dynamic = "force-dynamic";

function AccessGate({ title, description }: { title: string; description: string }) {
  return <main className="workspace-gate">
    <Link className="portal-brand" href="/">helixis<span>.</span></Link>
    <div className="portal-eyebrow">ORGANIZATION CONTROL PLANE</div>
    <h1>{title}</h1>
    <p>{description}</p>
    <div className="workspace-links"><Link href="/dashboard">Dashboard</Link>
      <form action="/api/auth/logout" method="post">
        <button className="portal-button portal-button-outline" type="submit">Sign out</button>
      </form>
    </div>
  </main>;
}

export default async function OrganizationPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const [{ tenantId }, session] = await Promise.all([params, requireCurrentSession()]);
  let access: Awaited<ReturnType<typeof resolveOrganizationAccess>>;
  let overview: Awaited<ReturnType<ReturnType<typeof getPostgresOrganizationAccessRepository>["getOrganizationOverview"]>>;
  try {
    const repository = getPostgresOrganizationAccessRepository();
    access = await resolveOrganizationAccess(
      session.principal, tenantId, undefined, repository, repository,
    );
    if (!access.ok) {
      return <AccessGate
        title="Organization access not available"
        description="This account does not currently have an active membership and role grant for the selected organization. Personal sign-in alone never grants organization access."
      />;
    }
    overview = await repository.getOrganizationOverview(tenantId);
  } catch {
    return <AccessGate
      title="Organization console unavailable"
      description="The organization directory could not be verified. No administrative data has been loaded."
    />;
  }
  if (!overview || overview.status !== "ACTIVE") {
    return <AccessGate
      title="Organization is unavailable"
      description="This organization is missing, pending review, suspended or closed. Administrative actions remain disabled until its status is verified as active."
    />;
  }

  const scopedFacilities = overview.facilities
    .filter((facility) => access.context.membership.facilityIds.includes(facility.facilityId));
  const permittedFacilities = scopedFacilities
    .filter((facility) => facility.status === "ACTIVE")
    .map((facility) => ({ facilityId: facility.facilityId, name: facility.name }));
  const manageableFacilities = scopedFacilities.map((facility) => ({
    facilityId: facility.facilityId, name: facility.name,
    status: facility.status, timeZone: facility.timeZone,
  }));
  return <OrganizationAdminConsole
    tenantId={tenantId}
    organizationName={overview.name}
    organizationType={overview.type}
    currentUserName={session.principal.displayName}
    currentMembershipId={access.context.membership.membershipId}
    facilityOptions={permittedFacilities}
    manageableFacilities={manageableFacilities}
    canManageFacilities={access.context.permissions.has("organization.facilities.manage")}
    canManageMembers={access.context.permissions.has("organization.members.manage")}
    canManageRoles={access.context.permissions.has("organization.roles.manage")}
    canReadAudit={access.context.permissions.has("organization.audit.read")}
    canManageIdentityProviders={access.context.permissions.has("organization.identity_providers.manage")}
  />;
}
