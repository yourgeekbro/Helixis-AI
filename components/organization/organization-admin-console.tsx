"use client";

import Link from "next/link";
import { OidcProviderAdminPanel } from "./oidc-provider-admin-panel";
import { SamlProviderAdminPanel } from "./saml-provider-admin-panel";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type FacilityOption = { facilityId: string; name: string };
type ManagedFacility = FacilityOption & { status: "ACTIVE" | "SUSPENDED" | "CLOSED"; timeZone: string };
type Membership = {
  membershipId: string; issuer: string; subject: string; status: "INVITED" | "ACTIVE" | "SUSPENDED" | "REVOKED";
  roleIds: string[]; facilityIds: string[]; joinedAt: string | null;
  createdAt: string; updatedAt: string; isOwner: boolean;
};
type Invitation = {
  invitationId: string; normalizedEmail: string; status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
  roleIds: string[]; facilityIds: string[]; expiresAt: string; createdAt: string;
};
type OwnershipTransfer = { transferId:string; requestedByMembershipId:string; targetMembershipId:string; expiresAt:string; createdAt:string };
type ManagedRole = { roleId: string; name: string; permissions: string[]; systemRole?: string; systemManaged: boolean; status: "ACTIVE" | "RETIRED" };
type AccessEvent = {
  eventId: string; eventType: string; actorIssuer: string; actorSubject: string;
  targetMembershipId: string | null; targetInvitationId: string | null;
  targetFacilityId: string | null; targetRoleId: string | null; eventData: Record<string, unknown>; occurredAt: string;
};
type Props = {
  tenantId: string; organizationName: string; organizationType: string;
  currentUserName: string; currentMembershipId: string;
  facilityOptions: FacilityOption[];
  manageableFacilities: ManagedFacility[];
  canManageFacilities: boolean; canManageMembers: boolean; canManageRoles: boolean; canReadAudit: boolean;
  canManageIdentityProviders: boolean;
};

const PERMISSION_OPTIONS = ["organization.profile.manage","organization.members.manage","organization.facilities.manage","organization.roles.manage","organization.identity_providers.manage","organization.audit.read","billing.manage","integration.registry.read","integration.registry.manage","integration.connection.authorize","integration.credentials.rotate","integration.sync.read","integration.audit.read","integration.metadata.read","developer.sandbox.manage","clinical.patient_context.read","clinical.encounter.prepare","clinical.evidence.read","clinical.evidence.review","clinical.audit.read"] as const;
const ROLE_OPTIONS = [
  { id: "organization-admin", label: "Organization administrator" },
  { id: "integration-admin", label: "Integration administrator" },
  { id: "developer", label: "Developer" },
  { id: "clinician", label: "Clinician" },
  { id: "clinical-reviewer", label: "Clinical reviewer" },
  { id: "auditor", label: "Auditor" },
] as const;

function roleLabel(roleId: string): string {
  return ROLE_OPTIONS.find((role) => role.id === roleId)?.label ??
    roleId.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
function dateLabel(value: string | null): string {
  if (!value) return "Not recorded";
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : "Not recorded";
}
function identityLabel(issuer: string, subject: string): string {
  let provider = issuer;
  try { provider = new URL(issuer).host; } catch { /* show the configured issuer identifier */ }
  const shortSubject = subject.length > 22 ? subject.slice(0, 10) + "…" + subject.slice(-7) : subject;
  return shortSubject + " · " + provider;
}
function eventDetail(item: AccessEvent): string {
  const added = Array.isArray(item.eventData.grantedFacilityIds)
    ? item.eventData.grantedFacilityIds.filter((id): id is string => typeof id === "string") : [];
  const removed = Array.isArray(item.eventData.revokedFacilityIds)
    ? item.eventData.revokedFacilityIds.filter((id): id is string => typeof id === "string") : [];
  const parts: string[] = [];
  if (added.length) parts.push("Granted: " + added.join(", "));
  if (removed.length) parts.push("Revoked: " + removed.join(", "));
  if (typeof item.eventData.previousStatus === "string" && typeof item.eventData.nextStatus === "string") {
    parts.push(item.eventData.previousStatus + " → " + item.eventData.nextStatus);
  }
  if (typeof item.eventData.status === "string") parts.push("Status: " + item.eventData.status);
  return parts.join(" · ");
}
function errorLabel(code: string): string {
  const labels: Record<string, string> = {
    PERMISSION_DENIED: "Your organization membership does not grant this action.",
    ORGANIZATION_ACCESS_DENIED: "Your organization membership is no longer active.",
    SESSION_REQUIRED: "Your session has expired. Sign in again.",
    REQUEST_ORIGIN_DENIED: "The request origin could not be verified.",
    ROLE_ASSIGNMENT_DENIED: "You cannot assign that role.",
    FACILITY_SCOPE_DENIED: "You can only grant facilities assigned to your own membership.",
    ACTOR_MEMBERSHIP_INACTIVE: "Your membership is no longer active.",
    OWNER_CHANGE_DENIED: "The organization owner cannot be suspended or revoked here.",
    SELF_CHANGE_DENIED: "You cannot suspend or revoke your own membership.",
    ALREADY_INACTIVE: "This membership is already inactive.",
    ALREADY_USED: "This invitation is no longer pending.",
    EXPIRED: "This invitation has expired.",
  };
  return labels[code] ?? "The request could not be completed. Refresh the console and try again.";
}
async function readJson<T>(response: Response): Promise<T> {
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const code = body && typeof body === "object" && "error" in body
      ? String((body as { error: unknown }).error) : "HTTP_" + response.status;
    throw new Error(code);
  }
  return body as T;
}

export function OrganizationAdminConsole(props: Props) {
  const {
    tenantId, organizationName, organizationType, currentUserName, currentMembershipId,
    canManageMembers, canManageRoles, canReadAudit, canManageFacilities, canManageIdentityProviders,
  } = props;
  const [facilityOptions, setFacilityOptions] = useState<FacilityOption[]>(props.facilityOptions);
  const [managedFacilities, setManagedFacilities] = useState<ManagedFacility[]>(props.manageableFacilities);
  const [members, setMembers] = useState<Membership[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [events, setEvents] = useState<AccessEvent[]>([]);
  const [ownershipTransfers, setOwnershipTransfers] = useState<OwnershipTransfer[]>([]);
  const [ownershipTargetId, setOwnershipTargetId] = useState("");
  const [roles, setRoles] = useState<ManagedRole[]>([]);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRolePermissions, setNewRolePermissions] = useState<string[]>([]);
  const [editingRoleId, setEditingRoleId] = useState("");
  const [editingRoleName, setEditingRoleName] = useState("");
  const [editingRolePermissions, setEditingRolePermissions] = useState<string[]>([]);
  const [editingRoleMemberId, setEditingRoleMemberId] = useState("");
  const [editRoleIds, setEditRoleIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<"members" | "facilities" | "roles" | "audit" | "identity">(
    canManageMembers ? "members" : canManageFacilities ? "facilities" :
      canManageRoles ? "roles" : canManageIdentityProviders ? "identity" : "audit",
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState<string>("clinician");
  const [selectedFacilityIds, setSelectedFacilityIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [issuedToken, setIssuedToken] = useState<{ email: string; token: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [facilityName, setFacilityName] = useState("");
  const [facilityTimeZone, setFacilityTimeZone] = useState("");
  const [editingMembershipId, setEditingMembershipId] = useState("");
  const [editFacilityIds, setEditFacilityIds] = useState<string[]>([]);

  const basePath = useMemo(
    () => "/api/organizations/" + encodeURIComponent(tenantId),
    [tenantId],
  );
  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [memberData, invitationData, eventData, roleData, transferData] = await Promise.all([
        canManageMembers
          ? fetch(basePath + "/memberships?limit=100", { cache: "no-store" })
              .then(readJson<{ members: Membership[] }>)
          : Promise.resolve({ members: [] as Membership[] }),
        canManageMembers
          ? fetch(basePath + "/invitations?limit=100", { cache: "no-store" })
              .then(readJson<{ invitations: Invitation[] }>)
          : Promise.resolve({ invitations: [] as Invitation[] }),
        canReadAudit
          ? fetch(basePath + "/access-events?limit=50", { cache: "no-store" })
              .then(readJson<{ events: AccessEvent[] }>)
          : Promise.resolve({ events: [] as AccessEvent[] }),
        canManageRoles ? fetch(basePath + "/roles", { cache: "no-store" }).then(readJson<{roles:ManagedRole[]}>) : Promise.resolve({roles:[] as ManagedRole[]}),
        fetch(basePath + "/ownership-transfers", { cache: "no-store" }).then(readJson<{transfers:OwnershipTransfer[]}>),
      ]);
      setMembers(memberData.members);
      setInvitations(invitationData.invitations);
      setEvents(eventData.events);
      setRoles(roleData.roles);
      setOwnershipTransfers(transferData.transfers);
    } catch (error) {
      setLoadError(errorLabel(error instanceof Error ? error.message : "LOAD_FAILED"));
    } finally {
      setLoading(false);
    }
  }, [basePath, canManageMembers, canReadAudit, canManageRoles]);

  useEffect(() => { void loadData(); }, [loadData]);

  const activeMembers = members.filter((member) => member.status === "ACTIVE").length;
  const suspendedMembers = members.filter((member) => member.status === "SUSPENDED").length;
  const pendingInvitations = invitations.filter((invitation) => invitation.status === "PENDING").length;
  const currentIsOwner = members.some((member) => member.membershipId === currentMembershipId && member.isOwner);

  function toggleFacility(facilityId: string) {
    setSelectedFacilityIds((current) => current.includes(facilityId)
      ? current.filter((id) => id !== facilityId)
      : [...current, facilityId]);
  }


  async function requestOwnershipTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setActionError(""); setNotice(""); setSubmitting(true);
    try {
      const response = await fetch(basePath + "/ownership-transfers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetMembershipId: ownershipTargetId }),
      });
      await readJson<{ status: string }>(response);
      setOwnershipTargetId(""); setNotice("Ownership transfer requested. The selected member must sign in and accept within 72 hours.");
      await loadData();
    } catch (error) { setActionError(errorLabel(error instanceof Error ? error.message : "OWNERSHIP_TRANSFER_FAILED")); }
    finally { setSubmitting(false); }
  }
  async function acceptOwnershipTransfer(transfer: OwnershipTransfer) {
    if (!window.confirm("Accept organization ownership? Your existing role assignments will be replaced by the organization-owner role.")) return;
    setBusyId(transfer.transferId); setActionError(""); setNotice("");
    try {
      const response = await fetch(basePath + "/ownership-transfers/" + encodeURIComponent(transfer.transferId) + "/accept", { method: "POST" });
      await readJson<{ status: string }>(response);
      setNotice("Organization ownership transferred successfully."); await loadData();
    } catch (error) { setActionError(errorLabel(error instanceof Error ? error.message : "OWNERSHIP_TRANSFER_ACCEPT_FAILED")); }
    finally { setBusyId(""); }
  }

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError("");
    setNotice("");
    setIssuedToken(null);
    setCopied(false);
    setSubmitting(true);
    try {
      const response = await fetch(basePath + "/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, roleIds: [roleId], facilityIds: selectedFacilityIds }),
      });
      const result = await readJson<{
        invitation: Pick<Invitation, "invitationId" | "normalizedEmail" | "status" | "roleIds" | "facilityIds" | "expiresAt">;
        token: string; delivery: "NOT_CONFIGURED";
      }>(response);
      setIssuedToken({
        email: result.invitation.normalizedEmail,
        token: result.token,
        expiresAt: result.invitation.expiresAt,
      });
      setEmail("");
      setSelectedFacilityIds([]);
      setNotice("Invitation created. Email delivery is not configured; securely share the token with the intended recipient.");
      await loadData();
    } catch (error) {
      setActionError(errorLabel(error instanceof Error ? error.message : "INVITATION_FAILED"));
    } finally {
      setSubmitting(false);
    }
  }

  async function changeMembership(member: Membership, action: "SUSPEND" | "REVOKE") {
    const label = action === "SUSPEND" ? "suspend" : "revoke access for";
    if (!window.confirm("Are you sure you want to " + label + " this member? This will revoke all of their active Helixis sessions.")) return;
    setActionError("");
    setNotice("");
    setBusyId(member.membershipId);
    try {
      const response = await fetch(basePath + "/memberships/" + encodeURIComponent(member.membershipId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      await readJson<{ status: string }>(response);
      setNotice(action === "SUSPEND" ? "Membership suspended and active sessions revoked." : "Membership revoked and active sessions revoked.");
      await loadData();
    } catch (error) {
      setActionError(errorLabel(error instanceof Error ? error.message : "MEMBERSHIP_UPDATE_FAILED"));
    } finally {
      setBusyId("");
    }
  }


  async function createCustomRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setActionError(""); setNotice(""); setSubmitting(true);
    try {
      const response = await fetch(basePath + "/roles", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newRoleName, permissions: newRolePermissions }) });
      await readJson<{ status: string }>(response);
      setNewRoleName(""); setNewRolePermissions([]); setNotice("Custom role created and recorded in access history."); await loadData();
    } catch (error) { setActionError(errorLabel(error instanceof Error ? error.message : "ROLE_CREATE_FAILED")); }
    finally { setSubmitting(false); }
  }

  function beginRoleDefinitionEdit(role: ManagedRole) {
    setEditingRoleId(role.roleId); setEditingRoleName(role.name); setEditingRolePermissions(role.permissions);
  }
  async function saveRoleDefinition() {
    setBusyId(editingRoleId); setActionError(""); setNotice("");
    try {
      const response = await fetch(basePath + "/roles/" + encodeURIComponent(editingRoleId), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editingRoleName, permissions: editingRolePermissions }),
      });
      await readJson<{ status: string }>(response);
      setEditingRoleId(""); setNotice("Custom role updated and recorded in access history."); await loadData();
    } catch (error) { setActionError(errorLabel(error instanceof Error ? error.message : "ROLE_UPDATE_FAILED")); }
    finally { setBusyId(""); }
  }
  async function retireRole(role: ManagedRole) {
    if (!window.confirm("Retire " + role.name + "? Roles still assigned to a member or pending invitation cannot be retired.")) return;
    setBusyId(role.roleId); setActionError(""); setNotice("");
    try {
      const response = await fetch(basePath + "/roles/" + encodeURIComponent(role.roleId), { method: "DELETE" });
      await readJson<{ status: string }>(response);
      setNotice("Custom role retired and recorded in access history."); await loadData();
    } catch (error) { setActionError(errorLabel(error instanceof Error ? error.message : "ROLE_RETIRE_FAILED")); }
    finally { setBusyId(""); }
  }

  function beginRoleEdit(member: Membership) {
    setEditingRoleMemberId(member.membershipId); setEditRoleIds(member.roleIds);
  }
  function toggleEditRole(roleId: string) {
    setEditRoleIds((current) => current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId]);
  }
  async function saveMembershipRoles(member: Membership) {
    setBusyId(member.membershipId); setActionError(""); setNotice("");
    try {
      const response = await fetch(basePath + "/memberships/" + encodeURIComponent(member.membershipId) + "/roles", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ roleIds: editRoleIds }),
      });
      await readJson<{ status: string }>(response);
      setEditingRoleMemberId(""); setNotice("Membership roles updated and audited."); await loadData();
    } catch (error) { setActionError(errorLabel(error instanceof Error ? error.message : "ROLE_ASSIGNMENT_FAILED")); }
    finally { setBusyId(""); }
  }

  async function createFacility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError("");
    setNotice("");
    setSubmitting(true);
    try {
      const response = await fetch(basePath + "/facilities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: facilityName, timeZone: facilityTimeZone }),
      });
      const result = await readJson<{ facility: ManagedFacility }>(response);
      setManagedFacilities((current) => [...current.filter((item) => item.facilityId !== result.facility.facilityId), result.facility]
        .sort((a, b) => a.name.localeCompare(b.name)));
      setFacilityOptions((current) => [...current.filter((item) => item.facilityId !== result.facility.facilityId),
        { facilityId: result.facility.facilityId, name: result.facility.name }].sort((a, b) => a.name.localeCompare(b.name)));
      setFacilityName("");
      setFacilityTimeZone("");
      setNotice("Facility created. It was assigned to your own membership and recorded in access history.");
      await loadData();
    } catch (error) {
      setActionError(errorLabel(error instanceof Error ? error.message : "FACILITY_CREATION_FAILED"));
    } finally {
      setSubmitting(false);
    }
  }

  async function changeFacility(facility: ManagedFacility, action: "SUSPEND" | "REACTIVATE") {
    const label = action === "SUSPEND" ? "suspend" : "reactivate";
    if (!window.confirm("Are you sure you want to " + label + " " + facility.name + "? Suspended facilities deny facility-scoped access while retaining existing membership grants for possible reactivation.")) return;
    setActionError("");
    setNotice("");
    setBusyId(facility.facilityId);
    try {
      const response = await fetch(basePath + "/facilities/" + encodeURIComponent(facility.facilityId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      await readJson<{ status: string }>(response);
      const nextStatus = action === "SUSPEND" ? "SUSPENDED" : "ACTIVE";
      setManagedFacilities((current) => current.map((item) =>
        item.facilityId === facility.facilityId ? { ...item, status: nextStatus } : item));
      setFacilityOptions((current) => action === "SUSPEND"
        ? current.filter((item) => item.facilityId !== facility.facilityId)
        : [...current.filter((item) => item.facilityId !== facility.facilityId),
            { facilityId: facility.facilityId, name: facility.name }].sort((a, b) => a.name.localeCompare(b.name)));
      setNotice(action === "SUSPEND"
        ? "Facility suspended. Its assigned memberships no longer authorize access to it."
        : "Facility reactivated. Existing assigned memberships regain their facility scope.");
      await loadData();
    } catch (error) {
      setActionError(errorLabel(error instanceof Error ? error.message : "FACILITY_STATUS_FAILED"));
    } finally {
      setBusyId("");
    }
  }

  function beginFacilityScopeEdit(member: Membership) {
    setEditingMembershipId(member.membershipId);
    const manageableIds = new Set(managedFacilities.map((facility) => facility.facilityId));
    setEditFacilityIds(member.facilityIds.filter((id) => manageableIds.has(id)));
    setActionError("");
    setNotice("");
  }

  function toggleEditFacility(facilityId: string) {
    setEditFacilityIds((current) => current.includes(facilityId)
      ? current.filter((id) => id !== facilityId)
      : [...current, facilityId]);
  }

  async function saveFacilityScope(member: Membership) {
    const manageableIds = new Set(managedFacilities.map((facility) => facility.facilityId));
    const grantFacilityIds = editFacilityIds.filter((id) => !member.facilityIds.includes(id));
    const revokeFacilityIds = member.facilityIds.filter((id) => manageableIds.has(id) && !editFacilityIds.includes(id));
    if (!grantFacilityIds.length && !revokeFacilityIds.length) {
      setEditingMembershipId("");
      return;
    }
    setActionError("");
    setNotice("");
    setBusyId(member.membershipId);
    try {
      const response = await fetch(basePath + "/memberships/" + encodeURIComponent(member.membershipId) + "/facilities", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grantFacilityIds, revokeFacilityIds }),
      });
      const result = await readJson<{ status: string; addedFacilityIds: string[]; removedFacilityIds: string[] }>(response);
      setEditingMembershipId("");
      setNotice("Facility scope updated. Added " + result.addedFacilityIds.length + " and removed " + result.removedFacilityIds.length + " facility grant(s).");
      await loadData();
    } catch (error) {
      setActionError(errorLabel(error instanceof Error ? error.message : "FACILITY_SCOPE_UPDATE_FAILED"));
    } finally {
      setBusyId("");
    }
  }

  async function revokeInvitation(invitation: Invitation) {
    if (!window.confirm("Revoke the pending invitation for " + invitation.normalizedEmail + "?")) return;
    setActionError("");
    setNotice("");
    setBusyId(invitation.invitationId);
    try {
      const response = await fetch(basePath + "/invitations/" + encodeURIComponent(invitation.invitationId), {
        method: "DELETE",
      });
      await readJson<{ status: string }>(response);
      setNotice("Invitation revoked.");
      await loadData();
    } catch (error) {
      setActionError(errorLabel(error instanceof Error ? error.message : "INVITATION_REVOCATION_FAILED"));
    } finally {
      setBusyId("");
    }
  }

  async function copyToken() {
    if (!issuedToken) return;
    try {
      await navigator.clipboard.writeText(
        "Helixis invitation for "+issuedToken.email+"\nOrganization identifier: "+tenantId+
        "\nOne-time invitation token: "+issuedToken.token+"\nExpires: "+issuedToken.expiresAt+
        "\nSign in with your approved institutional identity, then open /accept-invitation. Enter the identifier and token there. Do not include the token in a URL or forward it to anyone else."
      );
      setCopied(true);
      setNotice("Invitation details copied. Share only with the intended recipient through an approved secure channel.");
    } catch {
      setActionError("Clipboard access is unavailable in this browser. Select and copy the token manually.");
    }
  }

  return <main className="org-console">
    <header className="org-console-header">
      <Link className="portal-brand" href="/">helixis<span>.</span></Link>
      <div className="org-header-actions">
        <span className="org-user-chip"><span className="org-user-dot" />{currentUserName}</span>
        <Link className="org-header-link" href="/dashboard">Dashboard</Link>
        <form action="/api/auth/logout" method="post">
          <button className="org-signout" type="submit">Sign out</button>
        </form>
      </div>
    </header>

    <section className="org-console-hero">
      <div>
        <div className="org-breadcrumb">ORGANIZATION CONTROL PLANE <span>/</span> ACCESS ADMINISTRATION</div>
        <div className="org-title-line">
          <div>
            <h1>{organizationName}</h1>
            <p>{organizationType.replaceAll("_", " ")} <span>·</span> Tenant <code>{tenantId}</code></p>
          </div>
          <span className="org-active-label"><i /> Active organization</span>
        </div>
        <p className="org-hero-copy">Manage organization membership and review access activity. Every change is validated against current server-side membership and facility permissions.</p>
      </div>
    </section>

    <section className="org-metric-grid" aria-label="Organization access overview">
      {canManageMembers && <>
        <article className="org-metric-card"><span>Active members</span><strong>{loading ? "—" : activeMembers}</strong><small>Current active memberships</small></article>
        <article className="org-metric-card"><span>Pending invitations</span><strong>{loading ? "—" : pendingInvitations}</strong><small>Awaiting recipient acceptance</small></article>
        <article className="org-metric-card"><span>Suspended members</span><strong>{loading ? "—" : suspendedMembers}</strong><small>Access currently suspended</small></article>
      </>}
      <article className="org-metric-card"><span>Facility scope</span><strong>{facilityOptions.length}</strong><small>Facilities assigned to your membership</small></article>
    </section>

    <section className="org-console-main">
      <nav className="org-tabs" aria-label="Organization administration sections">
        {canManageMembers && <button type="button" className={activeTab === "members" ? "is-active" : ""} onClick={() => setActiveTab("members")}>People & invitations</button>}
        {canManageFacilities && <button type="button" className={activeTab === "facilities" ? "is-active" : ""} onClick={() => setActiveTab("facilities")}>Facilities</button>}
        {canManageRoles && <button type="button" className={activeTab === "roles" ? "is-active" : ""} onClick={() => setActiveTab("roles")}>Roles & permissions</button>}
        {canManageIdentityProviders && <button type="button" className={activeTab === "identity" ? "is-active" : ""} onClick={() => setActiveTab("identity")}>Identity providers</button>}
        {canReadAudit && <button type="button" className={activeTab === "audit" ? "is-active" : ""} onClick={() => setActiveTab("audit")}>Access history</button>}
      </nav>

      {loadError && <div className="org-alert org-alert-error" role="alert">{loadError}</div>}
      {actionError && <div className="org-alert org-alert-error" role="alert">{actionError}</div>}
      {notice && <div className="org-alert org-alert-success" role="status">{notice}</div>}
      {!canManageMembers && !canManageFacilities && !canManageRoles && !canManageIdentityProviders && !canReadAudit && <div className="org-alert">Your current organization membership does not include organization administration permissions.</div>}

      {loading ? <div className="org-loading"><span className="org-spinner" /> Loading organization access records…</div> : <>
        {activeTab === "members" && canManageMembers && <>
          <div className="org-section-heading">
            <div><span className="org-section-kicker">MEMBERSHIP DIRECTORY</span><h2>People and invitations</h2>
              <p>Memberships are person-specific and organization-scoped. Facility grants are shown separately from role assignments.</p></div>
            <button className="org-secondary-button" type="button" onClick={() => void loadData()}>Refresh records</button>
          </div>


          <section className="org-panel org-list-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">OWNERSHIP GOVERNANCE</span><h3>Organization ownership</h3></div></div>
            <p>Ownership transfer requires a request from the current owner and explicit acceptance by another active organization member. Requests expire after 72 hours.</p>
            {currentIsOwner && <form className="org-invite-form" onSubmit={requestOwnershipTransfer}>
              <label className="org-field"><span>Transfer ownership to</span><select value={ownershipTargetId} onChange={(event) => setOwnershipTargetId(event.target.value)} required>
                <option value="">Select an active member</option>
                {members.filter((member) => member.status === "ACTIVE" && !member.isOwner && member.membershipId !== currentMembershipId).map((member) =>
                  <option key={member.membershipId} value={member.membershipId}>{identityLabel(member.issuer,member.subject)}</option>)}
              </select></label>
              <div className="org-invite-submit"><button type="submit" className="org-primary-button" disabled={submitting || !ownershipTargetId || ownershipTransfers.length>0}>Request ownership transfer</button></div>
            </form>}
            {ownershipTransfers.length ? <div className="org-event-list">{ownershipTransfers.map((transfer) =>
              <article className="org-event-row" key={transfer.transferId}><div className="org-event-mark" />
                <div className="org-event-main"><strong>Pending ownership transfer</strong>
                  <small>{transfer.requestedByMembershipId === currentMembershipId ? "You requested this transfer." : "Another organization member requested this transfer."}</small>
                  <small>Expires {dateLabel(transfer.expiresAt)}</small>
                </div>
                {transfer.targetMembershipId === currentMembershipId && <button type="button" className="org-primary-button" disabled={busyId===transfer.transferId} onClick={() => void acceptOwnershipTransfer(transfer)}>Accept ownership</button>}
              </article>)}</div> : <div className="org-empty-state">No pending ownership transfers.</div>}
            {!currentIsOwner && <p className="org-audit-note">Only the current recorded owner can initiate a transfer. A target member must accept using their own authenticated account.</p>}
          </section>

          {canManageRoles ? <section className="org-panel org-invite-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">ADD A PERSON</span><h3>Invite a member</h3></div><span className="org-step-label">7-day invitation</span></div>
            <form className="org-invite-form" onSubmit={createInvitation}>
              <label className="org-field"><span>Email address</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="person@organization.com" required maxLength={254} autoComplete="email" /></label>
              <label className="org-field"><span>Organization role</span><select value={roleId} onChange={(event) => setRoleId(event.target.value)}>
                {roles.filter((role) => role.status === "ACTIVE" && role.systemRole !== "ORGANIZATION_OWNER").map((role) => <option key={role.roleId} value={role.roleId}>{role.name}</option>)}
              </select></label>
              <div className="org-field org-facility-field"><span>Facility access</span>
                <div className="org-facility-options">
                  {facilityOptions.length ? facilityOptions.map((facility) => <label key={facility.facilityId} className="org-check-option">
                    <input type="checkbox" checked={selectedFacilityIds.includes(facility.facilityId)} onChange={() => toggleFacility(facility.facilityId)} />
                    <span>{facility.name}</span>
                  </label>) : <p>No active facilities are assigned to your membership. This invitation will not grant facility scope.</p>}
                </div>
                <small>Only facilities assigned to your own membership can be granted. Leaving all unchecked creates a membership without facility scope.</small>
              </div>
              <div className="org-invite-submit"><button type="submit" className="org-primary-button" disabled={submitting || !email.trim()}>{submitting ? "Creating invitation…" : "Create invitation"}</button>
                <span>Invitation email delivery is not configured.</span></div>
            </form>
            {issuedToken && <div className="org-token-reveal" role="status">
              <div><strong>One-time invitation token created</strong><span>{issuedToken.email} · expires {dateLabel(issuedToken.expiresAt)}</span></div>
              <code>{issuedToken.token}</code>
              <button type="button" className="org-secondary-button" onClick={() => void copyToken()}>{copied ? "Copied" : "Copy invitation details"}</button>
              <button type="button" className="org-secondary-button" onClick={()=>setIssuedToken(null)}>Hide token</button>
              <small>If this token is lost or expires, revoke the pending invitation and issue a new one. This token is shown only in this response. Securely deliver it and the organization identifier <code>{tenantId}</code> to the intended recipient. Ask them to sign in and open /accept-invitation; never include the token in a URL, ticket or public message.</small>
            </div>}
          </section> : <div className="org-alert">You can view memberships, but role assignment requires the organization role-management permission.</div>}

          <section className="org-panel org-list-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">CURRENT ACCESS</span><h3>Organization members <span className="org-count">{members.length}</span></h3></div></div>
            {members.length ? <div className="org-member-list">
              {members.map((member) => {
                const self = member.membershipId === currentMembershipId;
                const protectedMember = member.isOwner || self;
                return <article className="org-member-row" key={member.membershipId}>
                  <div className="org-member-main">
                    <div className="org-avatar">{member.isOwner ? "O" : member.status === "ACTIVE" ? "M" : "—"}</div>
                    <div className="org-member-identity"><strong>{identityLabel(member.issuer, member.subject)} {self && <span className="org-self-tag">You</span>}</strong>
                      <small>Joined {dateLabel(member.joinedAt)}</small>
                      <div className="org-tag-row">{member.roleIds.map((id) => <span className="org-role-tag" key={id}>{roleLabel(id)}</span>)}</div>
                      <small className="org-facility-summary">{member.facilityIds.length ? member.facilityIds.length + " facility grant" + (member.facilityIds.length === 1 ? "" : "s") + ": " + member.facilityIds.join(", ") : "No facility scope assigned"}</small>
                    </div>
                  </div>
                  <div className="org-member-actions">
                    <span className={"org-status-pill status-" + member.status.toLowerCase()}>{member.isOwner ? "OWNER" : member.status.replace("_", " ")}</span>
                    {member.status === "ACTIVE" && !protectedMember && <div className="org-row-actions">
                      {canManageFacilities && <button type="button" disabled={busyId === member.membershipId} onClick={() => beginFacilityScopeEdit(member)}>Manage facilities</button>}
                      <button type="button" disabled={busyId === member.membershipId} onClick={() => void changeMembership(member, "SUSPEND")}>Suspend</button>
                      <button type="button" className="org-danger-link" disabled={busyId === member.membershipId} onClick={() => void changeMembership(member, "REVOKE")}>Revoke</button>
                    </div>}
                    {protectedMember && <small className="org-protected-note">{member.isOwner ? "Owner protected" : "Your membership"}</small>}
                  </div>
                  {editingMembershipId === member.membershipId && canManageFacilities && <div className="org-scope-editor">
                    <div><strong>Facility scope for this membership</strong><small>Only facilities assigned to your own membership can be changed. Existing grants outside your scope remain untouched.</small></div>
                    <div className="org-facility-options">
                      {managedFacilities.map((facility) => <label key={facility.facilityId} className="org-check-option">
                        <input type="checkbox" checked={editFacilityIds.includes(facility.facilityId)}
                          disabled={facility.status !== "ACTIVE" && !editFacilityIds.includes(facility.facilityId)}
                          onChange={() => toggleEditFacility(facility.facilityId)} />
                        <span>{facility.name} · {facility.status}</span>
                      </label>)}
                    </div>
                    <div className="org-row-actions">
                      <button type="button" className="org-primary-button" disabled={busyId === member.membershipId} onClick={() => void saveFacilityScope(member)}>Save facility scope</button>
                      <button type="button" disabled={busyId === member.membershipId} onClick={() => setEditingMembershipId("")}>Cancel</button>
                    </div>
                  </div>}
                </article>;
              })}
            </div> : <div className="org-empty-state">No membership records were returned for this organization.</div>}
          </section>

          <section className="org-panel org-list-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">INVITATION TRACKING</span><h3>Invitations <span className="org-count">{invitations.length}</span></h3></div></div>
            {invitations.length ? <div className="org-invitation-list">
              {invitations.map((invitation) => <article className="org-invitation-row" key={invitation.invitationId}>
                <div><strong>{invitation.normalizedEmail}</strong><small>{invitation.roleIds.map(roleLabel).join(", ") || "No role listed"}</small>
                  <small>{invitation.facilityIds.length ? invitation.facilityIds.length + " facility grant" + (invitation.facilityIds.length === 1 ? "" : "s") : "No facility scope"}</small>
                </div>
                <div className="org-invitation-meta"><span className={"org-status-pill status-" + invitation.status.toLowerCase()}>{invitation.status}</span>
                  <small>Expires {dateLabel(invitation.expiresAt)}</small></div>
                {invitation.status === "PENDING" && <button type="button" className="org-danger-link" disabled={busyId === invitation.invitationId} onClick={() => void revokeInvitation(invitation)}>Revoke invitation</button>}
              </article>)}
            </div> : <div className="org-empty-state">No invitations have been created yet.</div>}
          </section>
        </>}


        {activeTab === "roles" && canManageRoles && <>
          <div className="org-section-heading"><div><span className="org-section-kicker">GRANULAR AUTHORIZATION</span><h2>Roles and permissions</h2>
            <p>System roles are fixed. Custom roles can contain only permissions currently held by your own membership. Platform operations permission cannot be delegated.</p></div>
            <button className="org-secondary-button" type="button" onClick={() => void loadData()}>Refresh roles</button>
          </div>
          <section className="org-panel org-invite-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">DEFINE A CUSTOM ROLE</span><h3>Create organization role</h3></div><span className="org-step-label">Delegation constrained</span></div>
            <form className="org-invite-form" onSubmit={createCustomRole}>
              <label className="org-field"><span>Role name</span><input value={newRoleName} onChange={(event) => setNewRoleName(event.target.value)} maxLength={120} minLength={2} required placeholder="Clinical quality reviewer" /></label>
              <div className="org-field org-facility-field"><span>Permissions</span><div className="org-facility-options">
                {PERMISSION_OPTIONS.map((permission) => <label key={permission} className="org-check-option">
                  <input type="checkbox" checked={newRolePermissions.includes(permission)} onChange={() => setNewRolePermissions((current) => current.includes(permission) ? current.filter((item) => item !== permission) : [...current, permission])} />
                  <span>{permission}</span>
                </label>)}
              </div><small>Server-side checks reject permissions you do not hold, regardless of the client selection.</small></div>
              <div className="org-invite-submit"><button type="submit" className="org-primary-button" disabled={submitting || !newRoleName.trim() || !newRolePermissions.length}>{submitting ? "Creating role…" : "Create custom role"}</button></div>
            </form>
          </section>
          <section className="org-panel org-list-panel"><div className="org-panel-heading"><div><span className="org-section-kicker">ROLE DIRECTORY</span><h3>Organization roles <span className="org-count">{roles.length}</span></h3></div></div>
            <div className="org-event-list">{roles.map((role) => <article className="org-event-row" key={role.roleId}>
              <div className="org-event-mark" /><div className="org-event-main"><strong>{role.name} {role.systemManaged && <span className="org-self-tag">System managed</span>}</strong>
                <small>{role.roleId} · {role.status}</small><small>{role.permissions.join(" · ")}</small></div>
              {!role.systemManaged && role.status === "ACTIVE" && <div className="org-row-actions"><button type="button" onClick={() => beginRoleDefinitionEdit(role)}>Edit</button><button type="button" className="org-danger-link" disabled={busyId === role.roleId} onClick={() => void retireRole(role)}>Retire</button></div>}
              {editingRoleId === role.roleId && <div className="org-scope-editor"><label className="org-field"><span>Role name</span><input value={editingRoleName} onChange={(event) => setEditingRoleName(event.target.value)} maxLength={120} /></label><div className="org-facility-options">{PERMISSION_OPTIONS.map((permission) => <label key={permission} className="org-check-option"><input type="checkbox" checked={editingRolePermissions.includes(permission)} onChange={() => setEditingRolePermissions((current) => current.includes(permission) ? current.filter((item) => item !== permission) : [...current, permission])} /><span>{permission}</span></label>)}</div><div className="org-row-actions"><button type="button" className="org-primary-button" disabled={busyId === role.roleId || !editingRoleName.trim() || !editingRolePermissions.length} onClick={() => void saveRoleDefinition()}>Save role</button><button type="button" onClick={() => setEditingRoleId("")}>Cancel</button></div></div>}
            </article>)}</div>
          </section>
          <section className="org-panel org-list-panel"><div className="org-panel-heading"><div><span className="org-section-kicker">MEMBERSHIP ROLE ASSIGNMENT</span><h3>Assign roles to members</h3></div></div>
            <div className="org-member-list">{members.filter((member) => member.status === "ACTIVE" && !member.isOwner && member.membershipId !== currentMembershipId).map((member) =>
              <article className="org-member-row" key={member.membershipId}><div className="org-member-main"><div className="org-member-identity"><strong>{identityLabel(member.issuer, member.subject)}</strong><small>{member.roleIds.map(roleLabel).join(", ")}</small></div></div>
                <div className="org-member-actions"><button type="button" className="org-secondary-button" onClick={() => beginRoleEdit(member)}>Manage roles</button></div>
                {editingRoleMemberId === member.membershipId && <div className="org-scope-editor"><strong>Role assignments</strong><div className="org-facility-options">
                  {roles.filter((role) => role.status === "ACTIVE" && role.systemRole !== "ORGANIZATION_OWNER").map((role) =>
                    <label key={role.roleId} className="org-check-option"><input type="checkbox" checked={editRoleIds.includes(role.roleId)} onChange={() => toggleEditRole(role.roleId)} /><span>{role.name}</span></label>)}
                </div><div className="org-row-actions"><button type="button" className="org-primary-button" disabled={busyId === member.membershipId || !editRoleIds.length} onClick={() => void saveMembershipRoles(member)}>Save roles</button>
                  <button type="button" onClick={() => setEditingRoleMemberId("")}>Cancel</button></div></div>}
              </article>)}</div>
          </section>
        </>}

        {activeTab === "facilities" && canManageFacilities && <>
          <div className="org-section-heading">
            <div><span className="org-section-kicker">FACILITY ADMINISTRATION</span><h2>Facilities and access boundaries</h2>
              <p>Create facilities within this organization, suspend or reactivate facilities in your own scope, and manage member assignments without changing grants outside your authority.</p></div>
            <button className="org-secondary-button" type="button" onClick={() => void loadData()}>Refresh records</button>
          </div>
          <section className="org-panel org-invite-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">ADD A FACILITY</span><h3>Create facility</h3></div><span className="org-step-label">Creator receives scope</span></div>
            <form className="org-facility-create-form" onSubmit={createFacility}>
              <label className="org-field"><span>Facility name</span><input value={facilityName} onChange={(event) => setFacilityName(event.target.value)} maxLength={160} required placeholder="Main campus" /></label>
              <label className="org-field"><span>IANA time zone</span><input value={facilityTimeZone} onChange={(event) => setFacilityTimeZone(event.target.value)} maxLength={80} required placeholder="Asia/Karachi" /></label>
              <div className="org-invite-submit"><button type="submit" className="org-primary-button" disabled={submitting || !facilityName.trim() || !facilityTimeZone.trim()}>{submitting ? "Creating facility…" : "Create facility"}</button>
                <span>Facility ID is generated by the server. Creation is audited.</span></div>
            </form>
          </section>
          <section className="org-panel org-list-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">YOUR FACILITY SCOPE</span><h3>Manageable facilities <span className="org-count">{managedFacilities.length}</span></h3></div></div>
            {managedFacilities.length ? <div className="org-facility-list">
              {managedFacilities.map((facility) => <article className="org-facility-row" key={facility.facilityId}>
                <div><strong>{facility.name}</strong><small>{facility.facilityId} · {facility.timeZone}</small></div>
                <span className={"org-status-pill status-" + facility.status.toLowerCase()}>{facility.status}</span>
                {facility.status === "ACTIVE" && <button type="button" className="org-danger-link" disabled={busyId === facility.facilityId} onClick={() => void changeFacility(facility, "SUSPEND")}>Suspend</button>}
                {facility.status === "SUSPENDED" && <button type="button" className="org-secondary-button" disabled={busyId === facility.facilityId} onClick={() => void changeFacility(facility, "REACTIVATE")}>Reactivate</button>}
                {facility.status === "CLOSED" && <small className="org-protected-note">Closed · terminal state</small>}
              </article>)}
            </div> : <div className="org-empty-state">No facilities are assigned to your membership. Creating a facility adds it to your own scope.</div>}
          </section>
        </>}
        {activeTab === "audit" && canReadAudit && <section className="org-panel org-list-panel">
          <div className="org-section-heading"><div><span className="org-section-kicker">APPEND-ONLY ACCESS EVENTS</span><h2>Access history</h2>
            <p>Membership and invitation lifecycle activity recorded by the organization access service.</p></div>
            <button className="org-secondary-button" type="button" onClick={() => void loadData()}>Refresh history</button>
          </div>
          {events.length ? <div className="org-event-list">
            {events.map((item) => <article className="org-event-row" key={item.eventId}>
              <div className="org-event-mark" />
              <div className="org-event-main"><strong>{item.eventType.replaceAll("_", " ")}</strong>
                <small>Actor: {identityLabel(item.actorIssuer, item.actorSubject)}</small>
                <small>{item.targetMembershipId ? "Membership " + item.targetMembershipId : item.targetInvitationId ? "Invitation " + item.targetInvitationId : item.targetFacilityId ? "Facility " + item.targetFacilityId : item.targetRoleId ? "Role " + item.targetRoleId : "No target recorded"}</small>
                {eventDetail(item) && <small>{eventDetail(item)}</small>}
              </div>
              <time dateTime={item.occurredAt}>{dateLabel(item.occurredAt)}</time>
            </article>)}
          </div> : <div className="org-empty-state">No access lifecycle events have been recorded.</div>}
          <p className="org-audit-note">This view displays the database append-only access event stream. It is not represented as a cryptographically signed or externally anchored ledger.</p>
        </section>}
        {activeTab === "identity" && canManageIdentityProviders && <>
          <OidcProviderAdminPanel tenantId={tenantId} />
          <SamlProviderAdminPanel tenantId={tenantId} />
        </>}
      </>}
    </section>
    <footer className="org-console-footer">
      <span>Helixis · Organization control plane</span>
      <span>Tenant-scoped administration · Server-authorized actions</span>
    </footer>
  </main>;
}
