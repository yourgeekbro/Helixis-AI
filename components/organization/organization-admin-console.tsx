"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type FacilityOption = { facilityId: string; name: string };
type Membership = {
  membershipId: string; issuer: string; subject: string; status: "INVITED" | "ACTIVE" | "SUSPENDED" | "REVOKED";
  roleIds: string[]; facilityIds: string[]; joinedAt: string | null;
  createdAt: string; updatedAt: string; isOwner: boolean;
};
type Invitation = {
  invitationId: string; normalizedEmail: string; status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
  roleIds: string[]; facilityIds: string[]; expiresAt: string; createdAt: string;
};
type AccessEvent = {
  eventId: string; eventType: string; actorIssuer: string; actorSubject: string;
  targetMembershipId: string | null; targetInvitationId: string | null; occurredAt: string;
};
type Props = {
  tenantId: string; organizationName: string; organizationType: string;
  currentUserName: string; currentMembershipId: string;
  facilityOptions: FacilityOption[];
  canManageMembers: boolean; canManageRoles: boolean; canReadAudit: boolean;
};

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
    facilityOptions, canManageMembers, canManageRoles, canReadAudit,
  } = props;
  const [members, setMembers] = useState<Membership[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [events, setEvents] = useState<AccessEvent[]>([]);
  const [activeTab, setActiveTab] = useState<"members" | "audit">(
    canManageMembers ? "members" : "audit",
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

  const basePath = useMemo(
    () => "/api/organizations/" + encodeURIComponent(tenantId),
    [tenantId],
  );
  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [memberData, invitationData, eventData] = await Promise.all([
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
      ]);
      setMembers(memberData.members);
      setInvitations(invitationData.invitations);
      setEvents(eventData.events);
    } catch (error) {
      setLoadError(errorLabel(error instanceof Error ? error.message : "LOAD_FAILED"));
    } finally {
      setLoading(false);
    }
  }, [basePath, canManageMembers, canReadAudit]);

  useEffect(() => { void loadData(); }, [loadData]);

  const activeMembers = members.filter((member) => member.status === "ACTIVE").length;
  const suspendedMembers = members.filter((member) => member.status === "SUSPENDED").length;
  const pendingInvitations = invitations.filter((invitation) => invitation.status === "PENDING").length;

  function toggleFacility(facilityId: string) {
    setSelectedFacilityIds((current) => current.includes(facilityId)
      ? current.filter((id) => id !== facilityId)
      : [...current, facilityId]);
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
      await navigator.clipboard.writeText(issuedToken.token);
      setCopied(true);
      setNotice("Invitation token copied. Store or share it securely; it is only displayed once.");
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
        {canReadAudit && <button type="button" className={activeTab === "audit" ? "is-active" : ""} onClick={() => setActiveTab("audit")}>Access history</button>}
      </nav>

      {loadError && <div className="org-alert org-alert-error" role="alert">{loadError}</div>}
      {actionError && <div className="org-alert org-alert-error" role="alert">{actionError}</div>}
      {notice && <div className="org-alert org-alert-success" role="status">{notice}</div>}
      {!canManageMembers && !canReadAudit && <div className="org-alert">Your current organization membership does not include organization member-management or access-audit permissions.</div>}

      {loading ? <div className="org-loading"><span className="org-spinner" /> Loading organization access records…</div> : <>
        {activeTab === "members" && canManageMembers && <>
          <div className="org-section-heading">
            <div><span className="org-section-kicker">MEMBERSHIP DIRECTORY</span><h2>People and invitations</h2>
              <p>Memberships are person-specific and organization-scoped. Facility grants are shown separately from role assignments.</p></div>
            <button className="org-secondary-button" type="button" onClick={() => void loadData()}>Refresh records</button>
          </div>

          {canManageRoles ? <section className="org-panel org-invite-panel">
            <div className="org-panel-heading"><div><span className="org-section-kicker">ADD A PERSON</span><h3>Invite a member</h3></div><span className="org-step-label">7-day invitation</span></div>
            <form className="org-invite-form" onSubmit={createInvitation}>
              <label className="org-field"><span>Email address</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="person@organization.com" required maxLength={254} autoComplete="email" /></label>
              <label className="org-field"><span>Organization role</span><select value={roleId} onChange={(event) => setRoleId(event.target.value)}>
                {ROLE_OPTIONS.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}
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
              <button type="button" className="org-secondary-button" onClick={() => void copyToken()}>{copied ? "Copied" : "Copy token"}</button>
              <small>This token is shown only in this response. Securely deliver it to the intended recipient; do not include it in tickets or public messages.</small>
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
                      <button type="button" disabled={busyId === member.membershipId} onClick={() => void changeMembership(member, "SUSPEND")}>Suspend</button>
                      <button type="button" className="org-danger-link" disabled={busyId === member.membershipId} onClick={() => void changeMembership(member, "REVOKE")}>Revoke</button>
                    </div>}
                    {protectedMember && <small className="org-protected-note">{member.isOwner ? "Owner protected" : "Your membership"}</small>}
                  </div>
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
                <small>{item.targetMembershipId ? "Membership " + item.targetMembershipId : item.targetInvitationId ? "Invitation " + item.targetInvitationId : "No target recorded"}</small>
              </div>
              <time dateTime={item.occurredAt}>{dateLabel(item.occurredAt)}</time>
            </article>)}
          </div> : <div className="org-empty-state">No access lifecycle events have been recorded.</div>}
          <p className="org-audit-note">This view displays the database append-only access event stream. It is not represented as a cryptographically signed or externally anchored ledger.</p>
        </section>}
      </>}
    </section>
    <footer className="org-console-footer">
      <span>Helixis · Organization control plane</span>
      <span>Tenant-scoped administration · Server-authorized actions</span>
    </footer>
  </main>;
}
