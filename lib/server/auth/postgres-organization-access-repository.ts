import { betaIdentityDigest,onboardingRequestDigest,normalizedOrganizationName } from "./beta-identity-key";
import { OrganizationLifecycleError } from "../../domain/identity/organization-lifecycle";
import { randomUUID } from "node:crypto";
import type { FacilityRecord, OrganizationMembership, OrganizationRole, OrganizationRecord } from "../../domain/identity/identity-model";
import { SYSTEM_ROLE_PERMISSIONS, validateRolePermissions, type Permission } from "../../domain/identity/identity-model";
import { canDelegatePermissions, validateCustomRoleInput } from "../../domain/identity/custom-role-policy";
import type { OrganizationCreationRepository, FacilityRepository } from "../../domain/identity/organization-lifecycle";
import type { OrganizationMembershipRepository, OrganizationRoleRepository } from "./organization-access";
import type { OrganizationInvitation, InvitationRepository } from "./invitations";
import type { AuthSqlTransaction, AuthTransactionalDatabase } from "./postgres-auth-repository";

const toIso = (value: string | Date): string => {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("AUTHORIZATION_TIMESTAMP_INVALID");
  return date.toISOString();
};
const validTenantId = (value: string) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 128;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

type MembershipRow = {
  membership_id: string; tenant_id: string; issuer: string; subject: string;
  status: OrganizationMembership["status"]; role_ids: string[]; facility_ids: string[];
  invited_by_issuer: string | null; invited_by_subject: string | null;
  joined_at: string | Date | null; created_at: string | Date; updated_at: string | Date;
  organization_status: OrganizationRecord["status"];
  is_owner?: boolean;
};
type RoleRow = {
  role_id: string; tenant_id: string; name: string; permissions: string[];
  system_role: OrganizationRole["systemRole"] | null; system_managed: boolean;
  status: OrganizationRole["status"];
};

/**
 * Every operation opens a transaction and sets the tenant GUC locally.
 * RLS therefore remains effective even when a pooled connection is reused.
 */
export class PostgresOrganizationAccessRepository implements
  OrganizationMembershipRepository, OrganizationRoleRepository,
  OrganizationCreationRepository, FacilityRepository, InvitationRepository {
  constructor(private readonly database: AuthTransactionalDatabase) {}

  private inTenant<T>(tenantId: string, work: (tx: AuthSqlTransaction) => Promise<T>): Promise<T> {
    if (!validTenantId(tenantId)) throw new Error("AUTHORIZATION_TENANT_INVALID");
    return this.database.transaction(async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id', $1, true)", [tenantId]);
      return work(tx);
    });
  }

  async findMembership(input: {
    issuer: string; subject: string; tenantId: string;
  }): Promise<{ membership: OrganizationMembership; organizationStatus: OrganizationRecord["status"] } | null> {
    return this.inTenant(input.tenantId, async (tx) => {
      const result = await tx.query<MembershipRow>(
        "SELECT m.membership_id,m.tenant_id,m.issuer,m.subject,m.status," +
        "m.invited_by_issuer,m.invited_by_subject,m.joined_at,m.created_at,m.updated_at," +
        "o.status AS organization_status," +
        "ARRAY(SELECT mr.role_id FROM helixis_membership_roles mr " +
        "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id ORDER BY mr.role_id) AS role_ids," +
        "ARRAY(SELECT mf.facility_id FROM helixis_membership_facilities mf " +
        "WHERE mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id ORDER BY mf.facility_id) AS facility_ids " +
        "FROM helixis_organization_memberships m JOIN helixis_organizations o ON o.tenant_id=m.tenant_id " +
        "WHERE m.tenant_id=$1 AND m.issuer=$2 AND m.subject=$3",
        [input.tenantId, input.issuer, input.subject],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        organizationStatus: row.organization_status,
        membership: {
          membershipId: row.membership_id, tenantId: row.tenant_id,
          issuer: row.issuer, subject: row.subject, status: row.status,
          roleIds: strings(row.role_ids), facilityIds: strings(row.facility_ids),
          invitedBy: row.invited_by_issuer && row.invited_by_subject
            ? row.invited_by_issuer + "|" + row.invited_by_subject : null,
          joinedAt: row.joined_at ? toIso(row.joined_at) : null,
          createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
        },
      };
    });
  }

  async isFacilityActive(input: { tenantId: string; facilityId: string }): Promise<boolean> {
    return this.inTenant(input.tenantId, async (tx) => {
      const result = await tx.query<{ active: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM helixis_organization_facilities " +
        "WHERE tenant_id=$1 AND facility_id=$2 AND status='ACTIVE') AS active",
        [input.tenantId, input.facilityId],
      );
      return result.rows[0]?.active === true;
    });
  }

  async findRoles(input: { tenantId: string; roleIds: string[] }): Promise<OrganizationRole[]> {
    if (!input.roleIds.length) return [];
    return this.inTenant(input.tenantId, async (tx) => {
      const result = await tx.query<RoleRow>(
        "SELECT role_id,tenant_id,name,permissions,system_role,system_managed,status " +
        "FROM helixis_organization_roles WHERE tenant_id=$1 AND role_id=ANY($2::text[])",
        [input.tenantId, input.roleIds],
      );
      return result.rows.map((row) => ({
        roleId: row.role_id, tenantId: row.tenant_id, name: row.name,
        permissions: strings(row.permissions) as OrganizationRole["permissions"],
        ...(row.system_role ? { systemRole: row.system_role } : {}),
        systemManaged: row.system_managed, status: row.status,
      }));
    });
  }

  async createWithOwner(input: Parameters<OrganizationCreationRepository["createWithOwner"]>[0]): Promise<OrganizationRecord> {
    const organization = input.organization;
    const roleIds = input.ownerMembership.roleIds;
    if (!validTenantId(organization.tenantId) || roleIds.length !== 1 ||
        !input.ownerMembership.issuer.trim() || !input.ownerMembership.subject.trim()) {
      throw new Error("ORGANIZATION_OWNER_INPUT_INVALID");
    }
    return this.database.transaction(async (tx) => {
      if(input.replayExactOwner){
        if(organization.status!=="PENDING_REVIEW"||organization.owner.issuer!==input.ownerMembership.issuer||
          organization.owner.subject!==input.ownerMembership.subject)throw new Error("ORGANIZATION_OWNER_INPUT_INVALID");
        const digest=betaIdentityDigest(organization.owner),request=onboardingRequestDigest(organization.name,organization.type);
        await tx.query("SELECT set_config('helixis.beta_identity_digest',$1,true)",[digest]);
        const reservation=await tx.query<{tenant_id:string}>(
          "INSERT INTO public.helixis_beta_onboarding_keys(identity_digest,request_digest,tenant_id) VALUES($1,$2,$3) ON CONFLICT(identity_digest,request_digest) DO NOTHING RETURNING tenant_id",
          [digest,request,organization.tenantId]);
        if(!reservation.rows.length){
          const existing=await tx.query<{tenant_id:string}>("SELECT tenant_id FROM public.helixis_beta_onboarding_keys WHERE identity_digest=$1 AND request_digest=$2",[digest,request]);
          if(existing.rows.length!==1||!validTenantId(existing.rows[0].tenant_id))throw Error("ORGANIZATION_RESERVATION_INVALID");
          const tenantId=existing.rows[0].tenant_id;
          await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[tenantId]);
          const record=await tx.query<{tenant_id:string;name:string;organization_type:OrganizationRecord["type"];status:OrganizationRecord["status"];
            owner_issuer:string;owner_subject:string;created_at:string|Date;updated_at:string|Date}>(
            "SELECT tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at FROM public.helixis_organizations WHERE tenant_id=$1",[tenantId]);
          const item=record.rows[0];
          if(record.rows.length!==1||item.owner_issuer!==organization.owner.issuer||item.owner_subject!==organization.owner.subject||
             item.organization_type!==organization.type||normalizedOrganizationName(item.name)!==normalizedOrganizationName(organization.name))
            throw new OrganizationLifecycleError("ORGANIZATION_REQUEST_CONFLICT");
          return {tenantId:item.tenant_id,name:item.name,type:item.organization_type,status:item.status,
            owner:{issuer:item.owner_issuer,subject:item.owner_subject},createdAt:toIso(item.created_at),updatedAt:toIso(item.updated_at)};
        }
      }
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[organization.tenantId]);
      await tx.query(
        "INSERT INTO helixis_organizations " +
        "(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [organization.tenantId, organization.name, organization.type, organization.status,
          organization.owner.issuer, organization.owner.subject, organization.createdAt, organization.updatedAt],
      );
      if (organization.status === "PENDING_REVIEW") {
        await tx.query(
          "INSERT INTO helixis_platform_organization_review_queue(tenant_id,name,organization_type,owner_issuer,owner_subject,created_at) " +
          "VALUES ($1,$2,$3,$4,$5,$6)",
          [organization.tenantId,organization.name,organization.type,organization.owner.issuer,
            organization.owner.subject,organization.createdAt],
        );
      }
      const roleTemplates = Object.entries(SYSTEM_ROLE_PERMISSIONS) as [keyof typeof SYSTEM_ROLE_PERMISSIONS, readonly string[]][];
      for (const [systemRole, templatePermissions] of roleTemplates) {
        const permissions = [...templatePermissions];
        if (!validateRolePermissions(permissions)) throw new Error("SYSTEM_ROLE_TEMPLATE_INVALID");
        const roleId = systemRole === "ORGANIZATION_OWNER"
          ? roleIds[0] : systemRole.toLowerCase().replace(/_/g, "-");
        const roleName = systemRole.split("_").map((part) =>
          part.charAt(0) + part.slice(1).toLowerCase()).join(" ");
        await tx.query(
          "INSERT INTO helixis_organization_roles " +
          "(tenant_id,role_id,name,permissions,system_role,system_managed,status) " +
          "VALUES ($1,$2,$3,$4,$5,TRUE,'ACTIVE')",
          [organization.tenantId, roleId, roleName, permissions, systemRole],
        );
      }
      const membershipId = randomUUID();
      await tx.query(
        "INSERT INTO helixis_organization_memberships " +
        "(tenant_id,membership_id,issuer,subject,status,joined_at,created_at,updated_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [organization.tenantId, membershipId, input.ownerMembership.issuer,
          input.ownerMembership.subject, input.ownerMembership.status,
          organization.createdAt, organization.createdAt, organization.updatedAt],
      );
      await tx.query(
        "INSERT INTO helixis_membership_roles (tenant_id,membership_id,role_id) VALUES ($1,$2,$3)",
        [organization.tenantId, membershipId, roleIds[0]],
      );
      return organization;
    });
  }

  async createFacility(
    facility: FacilityRecord, actorInput: { membershipId: string; issuer: string; subject: string },
  ): Promise<FacilityRecord> {
    if (!validTenantId(facility.tenantId) || !facility.facilityId.trim() ||
        facility.facilityId.length > 128 || !facility.name.trim() || facility.name.trim().length > 160 ||
        !facility.timeZone.trim() || facility.timeZone.length > 80 ||
        !Number.isFinite(Date.parse(facility.createdAt)) || !Number.isFinite(Date.parse(facility.updatedAt))) {
      throw new Error("FACILITY_INPUT_INVALID");
    }
    return this.inTenant(facility.tenantId, async (tx) => {
      const organization = await tx.query<{ status: string }>(
        "SELECT status FROM helixis_organizations WHERE tenant_id=$1",
        [facility.tenantId],
      );
      if (!organization.rows[0] || organization.rows[0].status !== "ACTIVE") {
        throw new Error("ORGANIZATION_INACTIVE");
      }
      const actor = await this.resolveLifecycleActor(tx, {
        tenantId: facility.tenantId, actorMembershipId: actorInput.membershipId,
        actorIssuer: actorInput.issuer, actorSubject: actorInput.subject,
      });
      if (!actor) throw new Error("ACTOR_MEMBERSHIP_INACTIVE");
      if (!actor.permissions.has("organization.facilities.manage")) throw new Error("PERMISSION_DENIED");
      await tx.query(
        "INSERT INTO helixis_organization_facilities " +
        "(tenant_id,facility_id,name,status,time_zone,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [facility.tenantId, facility.facilityId, facility.name, facility.status,
          facility.timeZone, facility.createdAt, facility.updatedAt],
      );
      const grant = await tx.query<{ membership_id: string }>(
        "INSERT INTO helixis_membership_facilities (tenant_id,membership_id,facility_id) " +
        "SELECT $1,$2,$3 WHERE EXISTS (SELECT 1 FROM helixis_organization_memberships " +
        "WHERE tenant_id=$1 AND membership_id=$2 AND status='ACTIVE') RETURNING membership_id",
        [facility.tenantId, actorInput.membershipId, facility.facilityId],
      );
      if (!grant.rows[0]) throw new Error("FACILITY_MEMBERSHIP_LINK_DENIED");
      await this.appendAccessEvent(tx, {
        tenantId: facility.tenantId, eventType: "FACILITY_CREATED",
        actorMembershipId: actorInput.membershipId, actorIssuer: actorInput.issuer,
        actorSubject: actorInput.subject, targetFacilityId: facility.facilityId,
        eventData: { status: facility.status, timeZone: facility.timeZone },
      });
      return facility;
    });
  }

  async createInvitation(input: {
    invitation: OrganizationInvitation; actorMembershipId: string;
  }): Promise<"CREATED" | "ROLE_ASSIGNMENT_DENIED" | "FACILITY_SCOPE_DENIED" | "ACTOR_MEMBERSHIP_INACTIVE"> {
    const invitation = input.invitation;
    const separator = invitation.invitedBy.indexOf("|");
    if (separator <= 0 || separator === invitation.invitedBy.length - 1 ||
        !/^[a-f0-9]{64}$/.test(invitation.tokenDigest) ||
        !Number.isFinite(Date.parse(invitation.expiresAt))) return "ROLE_ASSIGNMENT_DENIED";
    const actorIssuer = invitation.invitedBy.slice(0, separator);
    const actorSubject = invitation.invitedBy.slice(separator + 1);
    return this.inTenant(invitation.tenantId, async (tx) => {
      const actorResult = await tx.query<{
        issuer: string; subject: string; status: string; organization_status: string;
        permissions: string[]; facility_ids: string[];
      }>(
        "SELECT m.issuer,m.subject,m.status,o.status AS organization_status," +
        "ARRAY(SELECT DISTINCT p.permission FROM helixis_membership_roles mr " +
        "JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id " +
        "CROSS JOIN LATERAL unnest(r.permissions) AS p(permission) " +
        "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id ORDER BY p.permission) AS permissions," +
        "ARRAY(SELECT mf.facility_id FROM helixis_membership_facilities mf " +
        "WHERE mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id) AS facility_ids " +
        "FROM helixis_organization_memberships m JOIN helixis_organizations o ON o.tenant_id=m.tenant_id " +
        "WHERE m.tenant_id=$1 AND m.membership_id=$2 FOR UPDATE OF m",
        [invitation.tenantId, input.actorMembershipId],
      );
      const actor = actorResult.rows[0];
      if (!actor || actor.status !== "ACTIVE" || actor.organization_status !== "ACTIVE" ||
          actor.issuer !== actorIssuer || actor.subject !== actorSubject) return "ACTOR_MEMBERSHIP_INACTIVE";
      const actorPermissions = new Set(strings(actor.permissions));
      if (!actorPermissions.has("organization.members.manage") ||
          !actorPermissions.has("organization.roles.manage")) return "ROLE_ASSIGNMENT_DENIED";
      const actorFacilities = new Set(strings(actor.facility_ids));
      if (invitation.facilityIds.some((id) => !actorFacilities.has(id))) return "FACILITY_SCOPE_DENIED";

      const roles = await tx.query<{
        role_id: string; status: string; system_managed: boolean; system_role: string | null;
        permissions: string[];
      }>(
        "SELECT role_id,status,system_managed,system_role,permissions FROM helixis_organization_roles " +
        "WHERE tenant_id=$1 AND role_id=ANY($2::text[]) FOR SHARE",
        [invitation.tenantId, invitation.roleIds],
      );
      if (!invitation.roleIds.length || roles.rows.length !== invitation.roleIds.length ||
          roles.rows.some((role) => role.status !== "ACTIVE" || role.system_role === "ORGANIZATION_OWNER" || !validateRolePermissions(role.permissions) ||
            (!role.system_managed && !canDelegatePermissions(actorPermissions, role.permissions)))) {
        return "ROLE_ASSIGNMENT_DENIED";
      }
      if (invitation.facilityIds.length) {
        const facilities = await tx.query<{ facility_id: string }>(
          "SELECT facility_id FROM helixis_organization_facilities " +
          "WHERE tenant_id=$1 AND status='ACTIVE' AND facility_id=ANY($2::text[]) FOR SHARE",
          [invitation.tenantId, invitation.facilityIds],
        );
        if (facilities.rows.length !== invitation.facilityIds.length) return "FACILITY_SCOPE_DENIED";
      }
      await tx.query(
        "INSERT INTO helixis_organization_invitations " +
        "(tenant_id,invitation_id,normalized_email,token_digest,status,invited_by_issuer,invited_by_subject,expires_at) " +
        "VALUES ($1,$2,$3,$4,'PENDING',$5,$6,$7)",
        [invitation.tenantId, invitation.invitationId, invitation.normalizedEmail,
          invitation.tokenDigest, actorIssuer, actorSubject, invitation.expiresAt],
      );
      if (invitation.roleIds.length) await tx.query(
        "INSERT INTO helixis_invitation_roles (tenant_id,invitation_id,role_id) " +
        "SELECT $1,$2,values_to_insert.role_id FROM unnest($3::text[]) AS values_to_insert(role_id)",
        [invitation.tenantId, invitation.invitationId, invitation.roleIds],
      );
      if (invitation.facilityIds.length) await tx.query(
        "INSERT INTO helixis_invitation_facilities (tenant_id,invitation_id,facility_id) " +
        "SELECT $1,$2,values_to_insert.facility_id FROM unnest($3::text[]) AS values_to_insert(facility_id)",
        [invitation.tenantId, invitation.invitationId, invitation.facilityIds],
      );
      await this.appendAccessEvent(tx, {
        tenantId: invitation.tenantId, eventType: "INVITATION_CREATED",
        actorMembershipId: input.actorMembershipId, actorIssuer, actorSubject,
        targetInvitationId: invitation.invitationId,
      });
      return "CREATED";
    });
  }

  async consumeInvitation(input: {
    tenantId: string; tokenDigest: string; normalizedEmail: string;
    issuer: string; subject: string; acceptedAt: string;
  }): Promise<
    { status: "ACCEPTED"; membership: OrganizationMembership } |
    { status: "NOT_FOUND" | "EXPIRED" | "EMAIL_MISMATCH" | "ALREADY_USED" | "IDENTITY_MISMATCH" | "ORGANIZATION_INACTIVE" }
  > {
    try {
      return await this.inTenant(input.tenantId, async (tx) => {
        const found = await tx.query<{
          invitation_id: string; normalized_email: string; status: string;
          invited_by_issuer: string; invited_by_subject: string;
          expires_at: string | Date; organization_status: string;
        }>(
          "SELECT i.invitation_id,i.normalized_email,i.status,i.invited_by_issuer,i.invited_by_subject," +
          "i.expires_at,o.status AS organization_status " +
          "FROM helixis_organization_invitations i JOIN helixis_organizations o ON o.tenant_id=i.tenant_id " +
          "WHERE i.tenant_id=$1 AND i.token_digest=$2 FOR UPDATE OF i",
          [input.tenantId, input.tokenDigest],
        );
        const invitation = found.rows[0];
        if (!invitation) return { status: "NOT_FOUND" };
        if (invitation.status !== "PENDING") return { status: invitation.status === "EXPIRED" ? "EXPIRED" : "ALREADY_USED" };
        if (Date.parse(toIso(invitation.expires_at)) <= Date.parse(input.acceptedAt)) {
          await tx.query(
            "UPDATE helixis_organization_invitations SET status='EXPIRED' " +
            "WHERE tenant_id=$1 AND invitation_id=$2 AND status='PENDING'",
            [input.tenantId, invitation.invitation_id],
          );
          return { status: "EXPIRED" };
        }
        if (invitation.normalized_email !== input.normalizedEmail) return { status: "EMAIL_MISMATCH" };
        if (invitation.organization_status !== "ACTIVE") return { status: "ORGANIZATION_INACTIVE" };
        if (!input.issuer.trim() || !input.subject.trim()) return { status: "IDENTITY_MISMATCH" };
        const existing = await tx.query<{ membership_id: string }>(
          "SELECT membership_id FROM helixis_organization_memberships WHERE tenant_id=$1 AND issuer=$2 AND subject=$3",
          [input.tenantId, input.issuer, input.subject],
        );
        if (existing.rows.length) return { status: "IDENTITY_MISMATCH" };

        const roles = await tx.query<{ role_id: string; status: string; system_managed: boolean; system_role: string | null }>(
          "SELECT r.role_id,r.status,r.system_managed,r.system_role FROM helixis_invitation_roles ir " +
          "JOIN helixis_organization_roles r ON r.tenant_id=ir.tenant_id AND r.role_id=ir.role_id " +
          "WHERE ir.tenant_id=$1 AND ir.invitation_id=$2 FOR SHARE OF r",
          [input.tenantId, invitation.invitation_id],
        );
        if (!roles.rows.length || roles.rows.some((role) =>
          role.status !== "ACTIVE" || role.system_role === "ORGANIZATION_OWNER")) {
          return { status: "IDENTITY_MISMATCH" };
        }
        const facilities = await tx.query<{ facility_id: string; status: string }>(
          "SELECT f.facility_id,f.status FROM helixis_invitation_facilities inf " +
          "JOIN helixis_organization_facilities f ON f.tenant_id=inf.tenant_id AND f.facility_id=inf.facility_id " +
          "WHERE inf.tenant_id=$1 AND inf.invitation_id=$2",
          [input.tenantId, invitation.invitation_id],
        );
        if (facilities.rows.some((facility) => facility.status !== "ACTIVE")) {
          return { status: "IDENTITY_MISMATCH" };
        }

        const updated = await tx.query<{ invitation_id: string }>(
          "UPDATE helixis_organization_invitations SET status='ACCEPTED',accepted_at=$3,accepted_issuer=$4,accepted_subject=$5 " +
          "WHERE tenant_id=$1 AND invitation_id=$2 AND status='PENDING' RETURNING invitation_id",
          [input.tenantId, invitation.invitation_id, input.acceptedAt, input.issuer, input.subject],
        );
        if (!updated.rows[0]) return { status: "ALREADY_USED" };
        const membershipId = randomUUID();
        await tx.query(
          "INSERT INTO helixis_organization_memberships " +
          "(tenant_id,membership_id,issuer,subject,status,invited_by_issuer,invited_by_subject,joined_at,created_at,updated_at) " +
          "VALUES ($1,$2,$3,$4,'ACTIVE',$5,$6,$7,$7,$7)",
          [input.tenantId, membershipId, input.issuer, input.subject,
            invitation.invited_by_issuer, invitation.invited_by_subject, input.acceptedAt],
        );
        await tx.query(
          "INSERT INTO helixis_membership_roles (tenant_id,membership_id,role_id) " +
          "SELECT ir.tenant_id,$3,ir.role_id FROM helixis_invitation_roles ir " +
          "WHERE ir.tenant_id=$1 AND ir.invitation_id=$2",
          [input.tenantId, invitation.invitation_id, membershipId],
        );
        await tx.query(
          "INSERT INTO helixis_membership_facilities (tenant_id,membership_id,facility_id) " +
          "SELECT inf.tenant_id,$3,inf.facility_id FROM helixis_invitation_facilities inf " +
          "WHERE inf.tenant_id=$1 AND inf.invitation_id=$2",
          [input.tenantId, invitation.invitation_id, membershipId],
        );
        await this.appendAccessEvent(tx, {
          tenantId: input.tenantId, eventType: "INVITATION_ACCEPTED",
          actorMembershipId: membershipId, actorIssuer: input.issuer, actorSubject: input.subject,
          targetInvitationId: invitation.invitation_id, targetMembershipId: membershipId,
        });
        return {
          status: "ACCEPTED",
          membership: {
            membershipId, tenantId: input.tenantId, issuer: input.issuer, subject: input.subject,
            status: "ACTIVE", roleIds: roles.rows.map((role) => role.role_id).sort(),
            facilityIds: facilities.rows.map((facility) => facility.facility_id).sort(),
            invitedBy: invitation.invited_by_issuer + "|" + invitation.invited_by_subject,
            joinedAt: toIso(input.acceptedAt), createdAt: toIso(input.acceptedAt), updatedAt: toIso(input.acceptedAt),
          },
        };
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        return { status: "IDENTITY_MISMATCH" };
      }
      throw error;
    }
  }


  async listOrganizationReviewQueue(actor: { issuer: string; subject: string }): Promise<Array<{
    tenantId: string; name: string; type: OrganizationRecord["type"]; createdAt: string;
    ownerIssuer: string; ownerSubject: string; reviewDecision: string;
  }>> {
    const allowed = await this.database.query<{ allowed: boolean }>(
      "SELECT EXISTS(SELECT 1 FROM helixis_platform_operators WHERE issuer=$1 AND subject=$2 AND status='ACTIVE') AS allowed",
      [actor.issuer, actor.subject],
    );
    if (allowed.rows[0]?.allowed !== true) throw new Error("PLATFORM_PERMISSION_DENIED");
    const result = await this.database.query<{
      tenant_id: string; name: string; organization_type: OrganizationRecord["type"];
      created_at: string | Date; owner_issuer: string; owner_subject: string;
    }>(
      "SELECT tenant_id,name,organization_type,created_at,owner_issuer,owner_subject " +
      "FROM helixis_platform_organization_review_queue ORDER BY created_at,tenant_id LIMIT 100",
    );
    return result.rows.map((row) => ({ tenantId:row.tenant_id,name:row.name,type:row.organization_type,
      createdAt:toIso(row.created_at),ownerIssuer:row.owner_issuer,ownerSubject:row.owner_subject,reviewDecision:"PENDING" }));
  }

  async reviewOrganization(input: {
    tenantId: string; actorIssuer: string; actorSubject: string;
    decision: "APPROVE" | "REJECT"; reason: string;
  }): Promise<"UPDATED" | "PLATFORM_PERMISSION_DENIED" | "NOT_FOUND" | "INVALID_TRANSITION" | "REASON_INVALID"> {
    if (!input.reason?.trim() || input.reason.trim().length > 2000) return "REASON_INVALID";
    return this.database.transaction(async (tx) => {
      const operator = await tx.query<{ allowed:boolean }>(
        "SELECT EXISTS(SELECT 1 FROM helixis_platform_operators WHERE issuer=$1 AND subject=$2 AND status='ACTIVE') AS allowed",
        [input.actorIssuer,input.actorSubject]);
      if (operator.rows[0]?.allowed !== true) return "PLATFORM_PERMISSION_DENIED";
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[input.tenantId]);
      const selected = await tx.query<{ status:string; review_decision:string }>(
        "SELECT status,review_decision FROM helixis_organizations WHERE tenant_id=$1 FOR UPDATE",[input.tenantId]);
      const organization=selected.rows[0];if(!organization)return "NOT_FOUND";
      if(organization.status!=="PENDING_REVIEW"||organization.review_decision!=="PENDING")return "INVALID_TRANSITION";
      const nextStatus=input.decision==="APPROVE"?"ACTIVE":"CLOSED";
      const nextDecision=input.decision==="APPROVE"?"APPROVED":"REJECTED";
      await tx.query("UPDATE helixis_organizations SET status=$2,review_decision=$3,review_reason=$4,reviewed_at=clock_timestamp()," +
        "reviewed_by_issuer=$5,reviewed_by_subject=$6,updated_at=clock_timestamp() WHERE tenant_id=$1",
        [input.tenantId,nextStatus,nextDecision,input.reason.trim(),input.actorIssuer,input.actorSubject]);
      await tx.query("DELETE FROM helixis_platform_organization_review_queue WHERE tenant_id=$1",[input.tenantId]);
      await tx.query("INSERT INTO helixis_platform_organization_review_events(event_id,tenant_id,event_type,actor_issuer,actor_subject,reason) " +
        "VALUES ($1,$2,$3,$4,$5,$6)",[randomUUID(),input.tenantId,
          input.decision==="APPROVE"?"ORGANIZATION_APPROVED":"ORGANIZATION_REJECTED",
          input.actorIssuer,input.actorSubject,input.reason.trim()]);
      return "UPDATED";
    });
  }

  async requestOwnershipTransfer(input: {
    tenantId:string;actorMembershipId:string;actorIssuer:string;actorSubject:string;targetMembershipId:string;
  }):Promise<{status:"REQUESTED";transferId:string;expiresAt:string}|{status:"ORGANIZATION_INACTIVE"|"ACTOR_MEMBERSHIP_INACTIVE"|"OWNER_REQUIRED"|"TARGET_INVALID"|"TRANSFER_PENDING"}>{
    return this.inTenant(input.tenantId,async(tx)=>{
      const orgResult=await tx.query<{status:string;owner_issuer:string;owner_subject:string}>(
        "SELECT status,owner_issuer,owner_subject FROM helixis_organizations WHERE tenant_id=$1 FOR UPDATE",[input.tenantId]);
      const org=orgResult.rows[0];if(!org||org.status!=="ACTIVE")return {status:"ORGANIZATION_INACTIVE"};
      const actor=await this.resolveLifecycleActor(tx,input);if(!actor)return {status:"ACTOR_MEMBERSHIP_INACTIVE"};
      if(org.owner_issuer!==input.actorIssuer||org.owner_subject!==input.actorSubject)return {status:"OWNER_REQUIRED"};
      const target=await tx.query<{issuer:string;subject:string;status:string}>(
        "SELECT issuer,subject,status FROM helixis_organization_memberships WHERE tenant_id=$1 AND membership_id=$2 FOR UPDATE",
        [input.tenantId,input.targetMembershipId]);
      if(!target.rows[0]||target.rows[0].status!=="ACTIVE"||
        (target.rows[0].issuer===input.actorIssuer&&target.rows[0].subject===input.actorSubject))return {status:"TARGET_INVALID"};
      await tx.query("UPDATE helixis_organization_ownership_transfers SET status='EXPIRED',resolved_at=clock_timestamp() " +
        "WHERE tenant_id=$1 AND status='PENDING' AND expires_at<=clock_timestamp()",[input.tenantId]);
      const pending=await tx.query<{transfer_id:string}>(
        "SELECT transfer_id FROM helixis_organization_ownership_transfers WHERE tenant_id=$1 AND status='PENDING' FOR UPDATE",
        [input.tenantId]);
      if(pending.rows[0])return {status:"TRANSFER_PENDING"};
      const transferId=randomUUID(),expiresAt=new Date(Date.now()+72*60*60*1000).toISOString();
      await tx.query("INSERT INTO helixis_organization_ownership_transfers(tenant_id,transfer_id,requested_by_membership_id,target_membership_id,status,expires_at) " +
        "VALUES ($1,$2,$3,$4,'PENDING',$5)",[input.tenantId,transferId,input.actorMembershipId,input.targetMembershipId,expiresAt]);
      await this.appendAccessEvent(tx,{tenantId:input.tenantId,eventType:"OWNERSHIP_TRANSFER_REQUESTED",
        actorMembershipId:input.actorMembershipId,actorIssuer:input.actorIssuer,actorSubject:input.actorSubject,
        targetMembershipId:input.targetMembershipId,eventData:{transferId,expiresAt}});
      return {status:"REQUESTED",transferId,expiresAt};
    });
  }

  async listPendingOwnershipTransfers(input:{tenantId:string;membershipId:string}):Promise<Array<{
    transferId:string;requestedByMembershipId:string;targetMembershipId:string;expiresAt:string;createdAt:string;
  }>>{
    return this.inTenant(input.tenantId,async(tx)=>{
      const result=await tx.query<{transfer_id:string;requested_by_membership_id:string;target_membership_id:string;expires_at:string|Date;created_at:string|Date}>(
        "SELECT transfer_id,requested_by_membership_id,target_membership_id,expires_at,created_at FROM helixis_organization_ownership_transfers " +
        "WHERE tenant_id=$1 AND status='PENDING' AND expires_at>clock_timestamp() AND (requested_by_membership_id=$2 OR target_membership_id=$2) " +
        "ORDER BY created_at DESC LIMIT 10",[input.tenantId,input.membershipId]);
      return result.rows.map(row=>({transferId:row.transfer_id,requestedByMembershipId:row.requested_by_membership_id,
        targetMembershipId:row.target_membership_id,expiresAt:toIso(row.expires_at),createdAt:toIso(row.created_at)}));
    });
  }

  async acceptOwnershipTransfer(input:{tenantId:string;transferId:string;actorIssuer:string;actorSubject:string}):
    Promise<"ACCEPTED"|"ORGANIZATION_INACTIVE"|"NOT_FOUND"|"TARGET_MISMATCH"|"OWNER_CHANGED"|"EXPIRED"|"ROLE_CONFIGURATION_INVALID">{
    if (!/^[0-9a-f-]{36}$/i.test(input.transferId)) return "NOT_FOUND";
    return this.inTenant(input.tenantId,async(tx)=>{
      const orgResult=await tx.query<{status:string;owner_issuer:string;owner_subject:string}>(
        "SELECT status,owner_issuer,owner_subject FROM helixis_organizations WHERE tenant_id=$1 FOR UPDATE",[input.tenantId]);
      const org=orgResult.rows[0];if(!org||org.status!=="ACTIVE")return "ORGANIZATION_INACTIVE";
      const transferResult=await tx.query<{transfer_id:string;requested_by_membership_id:string;target_membership_id:string;status:string;expires_at:string|Date}>(
        "SELECT transfer_id,requested_by_membership_id,target_membership_id,status,expires_at FROM helixis_organization_ownership_transfers " +
        "WHERE tenant_id=$1 AND transfer_id=$2 FOR UPDATE",[input.tenantId,input.transferId]);
      const transfer=transferResult.rows[0];if(!transfer||transfer.status!=="PENDING")return "NOT_FOUND";
      if(Date.parse(toIso(transfer.expires_at))<=Date.now()){
        await tx.query("UPDATE helixis_organization_ownership_transfers SET status='EXPIRED',resolved_at=clock_timestamp() WHERE tenant_id=$1 AND transfer_id=$2",[input.tenantId,input.transferId]);
        return "EXPIRED";
      }
      const target=await tx.query<{issuer:string;subject:string;status:string}>(
        "SELECT issuer,subject,status FROM helixis_organization_memberships WHERE tenant_id=$1 AND membership_id=$2 FOR UPDATE",
        [input.tenantId,transfer.target_membership_id]);
      if(!target.rows[0]||target.rows[0].issuer!==input.actorIssuer||target.rows[0].subject!==input.actorSubject||target.rows[0].status!=="ACTIVE")return "TARGET_MISMATCH";
      const oldOwner=await tx.query<{membership_id:string;status:string}>(
        "SELECT membership_id,status FROM helixis_organization_memberships WHERE tenant_id=$1 AND issuer=$2 AND subject=$3 FOR UPDATE",
        [input.tenantId,org.owner_issuer,org.owner_subject]);
      if(!oldOwner.rows[0]||oldOwner.rows[0].status!=="ACTIVE"||oldOwner.rows[0].membership_id!==transfer.requested_by_membership_id)return "OWNER_CHANGED";
      const roleRows=await tx.query<{role_id:string;system_role:string}>(
        "SELECT role_id,system_role FROM helixis_organization_roles WHERE tenant_id=$1 AND status='ACTIVE' AND system_role IN ('ORGANIZATION_OWNER','ORGANIZATION_ADMIN') FOR SHARE",
        [input.tenantId]);
      const ownerRole=roleRows.rows.find(row=>row.system_role==="ORGANIZATION_OWNER");
      const adminRole=roleRows.rows.find(row=>row.system_role==="ORGANIZATION_ADMIN");
      if(!ownerRole||!adminRole)return "ROLE_CONFIGURATION_INVALID";
      await tx.query("DELETE FROM helixis_membership_roles WHERE tenant_id=$1 AND membership_id=$2 AND role_id=$3",
        [input.tenantId,oldOwner.rows[0].membership_id,ownerRole.role_id]);
      await tx.query("INSERT INTO helixis_membership_roles(tenant_id,membership_id,role_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
        [input.tenantId,oldOwner.rows[0].membership_id,adminRole.role_id]);
      await tx.query("DELETE FROM helixis_membership_roles WHERE tenant_id=$1 AND membership_id=$2",[input.tenantId,transfer.target_membership_id]);
      await tx.query("INSERT INTO helixis_membership_roles(tenant_id,membership_id,role_id) VALUES ($1,$2,$3)",
        [input.tenantId,transfer.target_membership_id,ownerRole.role_id]);
      await tx.query("UPDATE helixis_organizations SET owner_issuer=$2,owner_subject=$3,updated_at=clock_timestamp() WHERE tenant_id=$1",
        [input.tenantId,input.actorIssuer,input.actorSubject]);
      await tx.query("UPDATE helixis_organization_ownership_transfers SET status='ACCEPTED',resolved_at=clock_timestamp() WHERE tenant_id=$1 AND transfer_id=$2",
        [input.tenantId,input.transferId]);
      await this.appendAccessEvent(tx,{tenantId:input.tenantId,eventType:"OWNERSHIP_TRANSFER_ACCEPTED",
        actorMembershipId:transfer.target_membership_id,actorIssuer:input.actorIssuer,actorSubject:input.actorSubject,
        targetMembershipId:oldOwner.rows[0].membership_id,eventData:{transferId:input.transferId}});
      return "ACCEPTED";
    });
  }

  private async appendAccessEvent(
    tx: AuthSqlTransaction,
    input: {
      tenantId: string;
      eventType: "INVITATION_CREATED" | "INVITATION_ACCEPTED" | "INVITATION_REVOKED" |
        "MEMBERSHIP_SUSPENDED" | "MEMBERSHIP_REVOKED" | "FACILITY_CREATED" |
        "FACILITY_SUSPENDED" | "FACILITY_REACTIVATED" | "MEMBERSHIP_FACILITIES_CHANGED" |
        "ROLE_CREATED" | "ROLE_UPDATED" | "ROLE_RETIRED" | "MEMBERSHIP_ROLES_CHANGED" |
        "OWNERSHIP_TRANSFER_REQUESTED" | "OWNERSHIP_TRANSFER_ACCEPTED" | "OWNERSHIP_TRANSFER_CANCELLED";
      actorMembershipId: string;
      actorIssuer: string;
      actorSubject: string;
      targetMembershipId?: string;
      targetInvitationId?: string;
      targetFacilityId?: string;
      targetRoleId?: string;
      eventData?: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.query(
      "INSERT INTO helixis_organization_access_events " +
      "(tenant_id,event_id,event_type,actor_membership_id,actor_issuer,actor_subject," +
      "target_membership_id,target_invitation_id,target_facility_id,target_role_id,occurred_at,event_data) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp(),$11::jsonb)",
      [input.tenantId, randomUUID(), input.eventType, input.actorMembershipId,
        input.actorIssuer, input.actorSubject, input.targetMembershipId ?? null,
        input.targetInvitationId ?? null, input.targetFacilityId ?? null, input.targetRoleId ?? null,
        JSON.stringify(input.eventData ?? {})],
    );
  }

  private async resolveLifecycleActor(
    tx: AuthSqlTransaction,
    input: { tenantId: string; actorMembershipId: string; actorIssuer: string; actorSubject: string },
  ): Promise<{ permissions: Set<string>; facilityIds: Set<string> } | null> {
    const result = await tx.query<{
      issuer: string; subject: string; membership_status: string;
      organization_status: string; permissions: string[]; facility_ids: string[];
    }>(
      "SELECT m.issuer,m.subject,m.status AS membership_status,o.status AS organization_status," +
      "ARRAY(SELECT DISTINCT p.permission FROM helixis_membership_roles mr " +
      "JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id AND r.status='ACTIVE' " +
      "CROSS JOIN LATERAL unnest(r.permissions) AS p(permission) " +
      "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id ORDER BY p.permission) AS permissions," +
      "ARRAY(SELECT mf.facility_id FROM helixis_membership_facilities mf " +
      "WHERE mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id ORDER BY mf.facility_id) AS facility_ids " +
      "FROM helixis_organization_memberships m " +
      "JOIN helixis_organizations o ON o.tenant_id=m.tenant_id " +
      "WHERE m.tenant_id=$1 AND m.membership_id=$2 FOR UPDATE OF m",
      [input.tenantId, input.actorMembershipId],
    );
    const actor = result.rows[0];
    if (!actor || actor.membership_status !== "ACTIVE" || actor.organization_status !== "ACTIVE" ||
        actor.issuer !== input.actorIssuer || actor.subject !== input.actorSubject) return null;
    return {
      permissions: new Set(strings(actor.permissions)),
      facilityIds: new Set(strings(actor.facility_ids)),
    };
  }


  async changeFacilityStatus(input: {
    tenantId: string; actorMembershipId: string; actorIssuer: string; actorSubject: string;
    facilityId: string; action: "SUSPEND" | "REACTIVATE";
  }): Promise<
    "UPDATED" | "NOT_FOUND" | "ORGANIZATION_INACTIVE" | "ACTOR_MEMBERSHIP_INACTIVE" |
    "PERMISSION_DENIED" | "FACILITY_SCOPE_DENIED" | "INVALID_TRANSITION"
  > {
    return this.inTenant(input.tenantId, async (tx) => {
      const organization = await tx.query<{ status: string }>(
        "SELECT status FROM helixis_organizations WHERE tenant_id=$1", [input.tenantId],
      );
      if (!organization.rows[0] || organization.rows[0].status !== "ACTIVE") return "ORGANIZATION_INACTIVE";
      const actor = await this.resolveLifecycleActor(tx, input);
      if (!actor) return "ACTOR_MEMBERSHIP_INACTIVE";
      if (!actor.permissions.has("organization.facilities.manage")) return "PERMISSION_DENIED";
      if (!actor.facilityIds.has(input.facilityId)) return "FACILITY_SCOPE_DENIED";
      const selected = await tx.query<{ status: string }>(
        "SELECT status FROM helixis_organization_facilities WHERE tenant_id=$1 AND facility_id=$2 FOR UPDATE",
        [input.tenantId, input.facilityId],
      );
      const facility = selected.rows[0];
      if (!facility) return "NOT_FOUND";
      const expected = input.action === "SUSPEND" ? "ACTIVE" : "SUSPENDED";
      if (facility.status !== expected) return "INVALID_TRANSITION";
      const nextStatus = input.action === "SUSPEND" ? "SUSPENDED" : "ACTIVE";
      await tx.query(
        "UPDATE helixis_organization_facilities SET status=$3,updated_at=clock_timestamp() " +
        "WHERE tenant_id=$1 AND facility_id=$2",
        [input.tenantId, input.facilityId, nextStatus],
      );
      await this.appendAccessEvent(tx, {
        tenantId: input.tenantId,
        eventType: input.action === "SUSPEND" ? "FACILITY_SUSPENDED" : "FACILITY_REACTIVATED",
        actorMembershipId: input.actorMembershipId, actorIssuer: input.actorIssuer,
        actorSubject: input.actorSubject, targetFacilityId: input.facilityId,
        eventData: { previousStatus: facility.status, nextStatus },
      });
      return "UPDATED";
    });
  }

  async changeMembershipFacilities(input: {
    tenantId: string; actorMembershipId: string; actorIssuer: string; actorSubject: string;
    targetMembershipId: string; grantFacilityIds: string[]; revokeFacilityIds: string[];
  }): Promise<{
    status: "UPDATED" | "NO_CHANGE" | "NOT_FOUND" | "ORGANIZATION_INACTIVE" |
      "ACTOR_MEMBERSHIP_INACTIVE" | "PERMISSION_DENIED" | "FACILITY_SCOPE_DENIED" |
      "SELF_CHANGE_DENIED" | "OWNER_CHANGE_DENIED" | "ALREADY_INACTIVE";
    addedFacilityIds: string[]; removedFacilityIds: string[];
  }> {
    const grants = input.grantFacilityIds;
    const revokes = input.revokeFacilityIds;
    if (!Array.isArray(grants) || !Array.isArray(revokes) || grants.length > 100 || revokes.length > 100 ||
        new Set(grants).size !== grants.length || new Set(revokes).size !== revokes.length ||
        grants.some((id) => typeof id !== "string" || !id.trim() || id.length > 128) ||
        revokes.some((id) => typeof id !== "string" || !id.trim() || id.length > 128) ||
        grants.some((id) => revokes.includes(id)) || (!grants.length && !revokes.length)) {
      throw new Error("FACILITY_SCOPE_INPUT_INVALID");
    }
    return this.inTenant(input.tenantId, async (tx) => {
      const organization = await tx.query<{ status: string; owner_issuer: string; owner_subject: string }>(
        "SELECT status,owner_issuer,owner_subject FROM helixis_organizations WHERE tenant_id=$1",
        [input.tenantId],
      );
      const org = organization.rows[0];
      if (!org || org.status !== "ACTIVE") return {
        status: "ORGANIZATION_INACTIVE" as const, addedFacilityIds: [], removedFacilityIds: [],
      };
      const actor = await this.resolveLifecycleActor(tx, input);
      if (!actor) return { status: "ACTOR_MEMBERSHIP_INACTIVE" as const, addedFacilityIds: [], removedFacilityIds: [] };
      if (!actor.permissions.has("organization.members.manage") ||
          !actor.permissions.has("organization.facilities.manage")) {
        return { status: "PERMISSION_DENIED" as const, addedFacilityIds: [], removedFacilityIds: [] };
      }
      if (input.targetMembershipId === input.actorMembershipId) {
        return { status: "SELF_CHANGE_DENIED" as const, addedFacilityIds: [], removedFacilityIds: [] };
      }
      const targetResult = await tx.query<{
        issuer: string; subject: string; status: string; is_owner: boolean;
      }>(
        "SELECT m.issuer,m.subject,m.status," +
        "EXISTS(SELECT 1 FROM helixis_membership_roles mr " +
        "JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id " +
        "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.system_role='ORGANIZATION_OWNER') AS is_owner " +
        "FROM helixis_organization_memberships m WHERE m.tenant_id=$1 AND m.membership_id=$2 FOR UPDATE OF m",
        [input.tenantId, input.targetMembershipId],
      );
      const target = targetResult.rows[0];
      if (!target) return { status: "NOT_FOUND" as const, addedFacilityIds: [], removedFacilityIds: [] };
      if (target.status !== "ACTIVE") return { status: "ALREADY_INACTIVE" as const, addedFacilityIds: [], removedFacilityIds: [] };
      if (target.is_owner || (target.issuer === org.owner_issuer && target.subject === org.owner_subject)) {
        return { status: "OWNER_CHANGE_DENIED" as const, addedFacilityIds: [], removedFacilityIds: [] };
      }
      if ([...grants, ...revokes].some((id) => !actor.facilityIds.has(id))) {
        return { status: "FACILITY_SCOPE_DENIED" as const, addedFacilityIds: [], removedFacilityIds: [] };
      }
      if (grants.length) {
        const activeFacilities = await tx.query<{ facility_id: string }>(
          "SELECT facility_id FROM helixis_organization_facilities " +
          "WHERE tenant_id=$1 AND status='ACTIVE' AND facility_id=ANY($2::text[])",
          [input.tenantId, grants],
        );
        if (activeFacilities.rows.length !== grants.length) {
          return { status: "FACILITY_SCOPE_DENIED" as const, addedFacilityIds: [], removedFacilityIds: [] };
        }
      }
      const added = grants.length ? await tx.query<{ facility_id: string }>(
        "INSERT INTO helixis_membership_facilities (tenant_id,membership_id,facility_id) " +
        "SELECT $1,$2,requested.facility_id FROM unnest($3::text[]) AS requested(facility_id) " +
        "ON CONFLICT DO NOTHING RETURNING facility_id",
        [input.tenantId, input.targetMembershipId, grants],
      ) : { rows: [] as { facility_id: string }[] };
      const removed = revokes.length ? await tx.query<{ facility_id: string }>(
        "DELETE FROM helixis_membership_facilities WHERE tenant_id=$1 AND membership_id=$2 " +
        "AND facility_id=ANY($3::text[]) RETURNING facility_id",
        [input.tenantId, input.targetMembershipId, revokes],
      ) : { rows: [] as { facility_id: string }[] };
      const addedFacilityIds = added.rows.map((row) => row.facility_id).sort();
      const removedFacilityIds = removed.rows.map((row) => row.facility_id).sort();
      if (!addedFacilityIds.length && !removedFacilityIds.length) {
        return { status: "NO_CHANGE" as const, addedFacilityIds, removedFacilityIds };
      }
      await tx.query(
        "UPDATE helixis_organization_memberships SET updated_at=clock_timestamp() " +
        "WHERE tenant_id=$1 AND membership_id=$2",
        [input.tenantId, input.targetMembershipId],
      );
      await this.appendAccessEvent(tx, {
        tenantId: input.tenantId, eventType: "MEMBERSHIP_FACILITIES_CHANGED",
        actorMembershipId: input.actorMembershipId, actorIssuer: input.actorIssuer,
        actorSubject: input.actorSubject, targetMembershipId: input.targetMembershipId,
        eventData: { grantedFacilityIds: addedFacilityIds, revokedFacilityIds: removedFacilityIds },
      });
      return { status: "UPDATED" as const, addedFacilityIds, removedFacilityIds };
    });
  }

  async changeMembershipStatus(input: {
    tenantId: string;
    actorMembershipId: string;
    actorIssuer: string;
    actorSubject: string;
    targetMembershipId: string;
    action: "SUSPEND" | "REVOKE";
  }): Promise<
    "UPDATED" | "NOT_FOUND" | "ORGANIZATION_INACTIVE" | "ACTOR_MEMBERSHIP_INACTIVE" |
    "PERMISSION_DENIED" | "SELF_CHANGE_DENIED" | "OWNER_CHANGE_DENIED" | "ALREADY_INACTIVE"
  > {
    return this.inTenant(input.tenantId, async (tx) => {
      const organization = await tx.query<{ status: string; owner_issuer: string; owner_subject: string }>(
        "SELECT status,owner_issuer,owner_subject FROM helixis_organizations WHERE tenant_id=$1",
        [input.tenantId],
      );
      const org = organization.rows[0];
      if (!org || org.status !== "ACTIVE") return "ORGANIZATION_INACTIVE";
      const actor = await this.resolveLifecycleActor(tx, input);
      if (!actor) return "ACTOR_MEMBERSHIP_INACTIVE";
      if (!actor.permissions.has("organization.members.manage")) return "PERMISSION_DENIED";

      if (!input.targetMembershipId?.trim() || input.targetMembershipId === input.actorMembershipId) {
        return "SELF_CHANGE_DENIED";
      }
      const targetResult = await tx.query<{
        issuer: string; subject: string; status: string; is_owner: boolean;
      }>(
        "SELECT m.issuer,m.subject,m.status," +
        "EXISTS(SELECT 1 FROM helixis_membership_roles mr " +
        "JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id " +
        "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.system_role='ORGANIZATION_OWNER') AS is_owner " +
        "FROM helixis_organization_memberships m WHERE m.tenant_id=$1 AND m.membership_id=$2 FOR UPDATE OF m",
        [input.tenantId, input.targetMembershipId],
      );
      const target = targetResult.rows[0];
      if (!target) return "NOT_FOUND";
      if (target.status !== "ACTIVE") return "ALREADY_INACTIVE";
      if (target.is_owner || (target.issuer === org.owner_issuer && target.subject === org.owner_subject)) {
        return "OWNER_CHANGE_DENIED";
      }
      const nextStatus = input.action === "SUSPEND" ? "SUSPENDED" : "REVOKED";
      await tx.query(
        "UPDATE helixis_organization_memberships SET status=$3,updated_at=clock_timestamp() " +
        "WHERE tenant_id=$1 AND membership_id=$2 AND status='ACTIVE'",
        [input.tenantId, input.targetMembershipId, nextStatus],
      );
      // Revoking active sessions in the same transaction prevents a race between
      // membership offboarding and session invalidation. Every protected request
      // also re-resolves membership, so the database status remains authoritative.
      await tx.query(
        "UPDATE helixis_web_sessions SET revoked_at=clock_timestamp() " +
        "WHERE issuer=$1 AND subject=$2 AND revoked_at IS NULL",
        [target.issuer, target.subject],
      );
      // Invitations issued by an offboarded member must not remain usable.
      const pendingInvites = await tx.query<{ invitation_id: string }>(
        "SELECT invitation_id FROM helixis_organization_invitations " +
        "WHERE tenant_id=$1 AND invited_by_issuer=$2 AND invited_by_subject=$3 AND status='PENDING' " +
        "FOR UPDATE",
        [input.tenantId, target.issuer, target.subject],
      );
      for (const pending of pendingInvites.rows) {
        await tx.query(
          "UPDATE helixis_organization_invitations SET status='REVOKED' " +
          "WHERE tenant_id=$1 AND invitation_id=$2 AND status='PENDING'",
          [input.tenantId, pending.invitation_id],
        );
        await this.appendAccessEvent(tx, {
          tenantId: input.tenantId, eventType: "INVITATION_REVOKED",
          actorMembershipId: input.actorMembershipId, actorIssuer: input.actorIssuer,
          actorSubject: input.actorSubject, targetInvitationId: pending.invitation_id,
        });
      }
      await this.appendAccessEvent(tx, {
        tenantId: input.tenantId,
        eventType: input.action === "SUSPEND" ? "MEMBERSHIP_SUSPENDED" : "MEMBERSHIP_REVOKED",
        actorMembershipId: input.actorMembershipId, actorIssuer: input.actorIssuer,
        actorSubject: input.actorSubject, targetMembershipId: input.targetMembershipId,
      });
      return "UPDATED";
    });
  }

  async revokeInvitation(input: {
    tenantId: string;
    actorMembershipId: string;
    actorIssuer: string;
    actorSubject: string;
    invitationId: string;
  }): Promise<
    "REVOKED" | "NOT_FOUND" | "ORGANIZATION_INACTIVE" | "ACTOR_MEMBERSHIP_INACTIVE" |
    "PERMISSION_DENIED" | "ALREADY_USED" | "EXPIRED"
  > {
    return this.inTenant(input.tenantId, async (tx) => {
      const organization = await tx.query<{ status: string }>(
        "SELECT status FROM helixis_organizations WHERE tenant_id=$1",
        [input.tenantId],
      );
      if (!organization.rows[0] || organization.rows[0].status !== "ACTIVE") return "ORGANIZATION_INACTIVE";
      const actor = await this.resolveLifecycleActor(tx, input);
      if (!actor) return "ACTOR_MEMBERSHIP_INACTIVE";
      if (!actor.permissions.has("organization.members.manage")) return "PERMISSION_DENIED";
      const target = await tx.query<{ status: string; expires_at: string | Date }>(
        "SELECT status,expires_at FROM helixis_organization_invitations " +
        "WHERE tenant_id=$1 AND invitation_id=$2 FOR UPDATE",
        [input.tenantId, input.invitationId],
      );
      const invitation = target.rows[0];
      if (!invitation) return "NOT_FOUND";
      if (invitation.status === "EXPIRED" || Date.parse(toIso(invitation.expires_at)) <= Date.now()) {
        if (invitation.status === "PENDING") {
          await tx.query(
            "UPDATE helixis_organization_invitations SET status='EXPIRED' " +
            "WHERE tenant_id=$1 AND invitation_id=$2 AND status='PENDING'",
            [input.tenantId, input.invitationId],
          );
        }
        return "EXPIRED";
      }
      if (invitation.status !== "PENDING") return "ALREADY_USED";
      await tx.query(
        "UPDATE helixis_organization_invitations SET status='REVOKED' " +
        "WHERE tenant_id=$1 AND invitation_id=$2 AND status='PENDING'",
        [input.tenantId, input.invitationId],
      );
      await this.appendAccessEvent(tx, {
        tenantId: input.tenantId, eventType: "INVITATION_REVOKED",
        actorMembershipId: input.actorMembershipId, actorIssuer: input.actorIssuer,
        actorSubject: input.actorSubject, targetInvitationId: input.invitationId,
      });
      return "REVOKED";
    });
  }


  async listOrganizationRoles(tenantId: string): Promise<OrganizationRole[]> {
    return this.inTenant(tenantId, async (tx) => {
      const result = await tx.query<RoleRow>("SELECT role_id,tenant_id,name,permissions,system_role,system_managed,status FROM helixis_organization_roles WHERE tenant_id=$1 ORDER BY system_managed DESC,name,role_id", [tenantId]);
      return result.rows.map((row) => ({ roleId:row.role_id,tenantId:row.tenant_id,name:row.name,
        permissions:strings(row.permissions) as Permission[],...(row.system_role?{systemRole:row.system_role}:{}),
        systemManaged:row.system_managed,status:row.status }));
    });
  }
  async createCustomRole(input:{tenantId:string;actorMembershipId:string;actorIssuer:string;actorSubject:string;roleId:string;name:string;permissions:Permission[]}):Promise<string>{
    if(!/^[a-z][a-z0-9-]{2,63}$/.test(input.roleId)||!validateCustomRoleInput({name:input.name,permissions:input.permissions}))return "ROLE_INPUT_INVALID";
    return this.inTenant(input.tenantId,async(tx)=>{
      const org=await tx.query<{status:string}>("SELECT status FROM helixis_organizations WHERE tenant_id=$1",[input.tenantId]);
      if(org.rows[0]?.status!=="ACTIVE")return "ORGANIZATION_INACTIVE";
      const actor=await this.resolveLifecycleActor(tx,input);if(!actor)return "ACTOR_MEMBERSHIP_INACTIVE";
      if(!actor.permissions.has("organization.roles.manage"))return "PERMISSION_DENIED";
      if(!canDelegatePermissions(actor.permissions,input.permissions))return "DELEGATION_DENIED";
      const inserted=await tx.query<{role_id:string}>("INSERT INTO helixis_organization_roles (tenant_id,role_id,name,permissions,system_role,system_managed,status) VALUES ($1,$2,$3,$4,NULL,FALSE,'ACTIVE') ON CONFLICT DO NOTHING RETURNING role_id",[input.tenantId,input.roleId,input.name.trim(),input.permissions]);
      if(!inserted.rows[0])return "ROLE_ID_CONFLICT";
      await this.appendAccessEvent(tx,{tenantId:input.tenantId,eventType:"ROLE_CREATED",actorMembershipId:input.actorMembershipId,actorIssuer:input.actorIssuer,actorSubject:input.actorSubject,targetRoleId:input.roleId,eventData:{name:input.name.trim(),permissions:input.permissions}});
      return "CREATED";
    });
  }
  async updateCustomRole(input:{tenantId:string;actorMembershipId:string;actorIssuer:string;actorSubject:string;roleId:string;name:string;permissions:Permission[]}):Promise<string>{
    if(!validateCustomRoleInput({name:input.name,permissions:input.permissions}))return "ROLE_INPUT_INVALID";
    return this.inTenant(input.tenantId,async(tx)=>{
      const org=await tx.query<{status:string}>("SELECT status FROM helixis_organizations WHERE tenant_id=$1",[input.tenantId]);
      if(org.rows[0]?.status!=="ACTIVE")return "ORGANIZATION_INACTIVE";
      const actor=await this.resolveLifecycleActor(tx,input);if(!actor)return "ACTOR_MEMBERSHIP_INACTIVE";
      if(!actor.permissions.has("organization.roles.manage"))return "PERMISSION_DENIED";
      if(!canDelegatePermissions(actor.permissions,input.permissions))return "DELEGATION_DENIED";
      const role=await tx.query<{system_managed:boolean;status:string}>("SELECT system_managed,status FROM helixis_organization_roles WHERE tenant_id=$1 AND role_id=$2 FOR UPDATE",[input.tenantId,input.roleId]);
      if(!role.rows[0]||role.rows[0].status!=="ACTIVE")return "NOT_FOUND";
      if(role.rows[0].system_managed)return "SYSTEM_ROLE_PROTECTED";
      await tx.query("UPDATE helixis_organization_roles SET name=$3,permissions=$4 WHERE tenant_id=$1 AND role_id=$2",[input.tenantId,input.roleId,input.name.trim(),input.permissions]);
      await this.appendAccessEvent(tx,{tenantId:input.tenantId,eventType:"ROLE_UPDATED",actorMembershipId:input.actorMembershipId,actorIssuer:input.actorIssuer,actorSubject:input.actorSubject,targetRoleId:input.roleId,eventData:{name:input.name.trim(),permissions:input.permissions}});
      return "UPDATED";
    });
  }
  async retireCustomRole(input:{tenantId:string;actorMembershipId:string;actorIssuer:string;actorSubject:string;roleId:string}):Promise<string>{
    return this.inTenant(input.tenantId,async(tx)=>{
      const org=await tx.query<{status:string}>("SELECT status FROM helixis_organizations WHERE tenant_id=$1",[input.tenantId]);
      if(org.rows[0]?.status!=="ACTIVE")return "ORGANIZATION_INACTIVE";
      const actor=await this.resolveLifecycleActor(tx,input);if(!actor)return "ACTOR_MEMBERSHIP_INACTIVE";
      if(!actor.permissions.has("organization.roles.manage"))return "PERMISSION_DENIED";
      const role=await tx.query<{system_managed:boolean;status:string}>("SELECT system_managed,status FROM helixis_organization_roles WHERE tenant_id=$1 AND role_id=$2 FOR UPDATE",[input.tenantId,input.roleId]);
      if(!role.rows[0]||role.rows[0].status!=="ACTIVE")return "NOT_FOUND";
      if(role.rows[0].system_managed)return "SYSTEM_ROLE_PROTECTED";
      const used=await tx.query<{used:boolean}>("SELECT EXISTS(SELECT 1 FROM helixis_membership_roles mr JOIN helixis_organization_memberships m ON m.tenant_id=mr.tenant_id AND m.membership_id=mr.membership_id WHERE mr.tenant_id=$1 AND mr.role_id=$2 AND m.status='ACTIVE') OR EXISTS(SELECT 1 FROM helixis_invitation_roles ir JOIN helixis_organization_invitations i ON i.tenant_id=ir.tenant_id AND i.invitation_id=ir.invitation_id WHERE ir.tenant_id=$1 AND ir.role_id=$2 AND i.status='PENDING') AS used",[input.tenantId,input.roleId]);
      if(used.rows[0]?.used)return "ROLE_IN_USE";
      await tx.query("UPDATE helixis_organization_roles SET status='RETIRED' WHERE tenant_id=$1 AND role_id=$2",[input.tenantId,input.roleId]);
      await this.appendAccessEvent(tx,{tenantId:input.tenantId,eventType:"ROLE_RETIRED",actorMembershipId:input.actorMembershipId,actorIssuer:input.actorIssuer,actorSubject:input.actorSubject,targetRoleId:input.roleId});
      return "RETIRED";
    });
  }
  async changeMembershipRoles(input:{tenantId:string;actorMembershipId:string;actorIssuer:string;actorSubject:string;targetMembershipId:string;roleIds:string[]}):Promise<string>{
    if(!Array.isArray(input.roleIds)||input.roleIds.length<1||input.roleIds.length>20||input.roleIds.some(id=>typeof id!=="string"||!/^[a-z][a-z0-9-]{2,63}$/.test(id))||new Set(input.roleIds).size!==input.roleIds.length)return "ROLE_ASSIGNMENT_DENIED";
    return this.inTenant(input.tenantId,async(tx)=>{
      const org=await tx.query<{status:string;owner_issuer:string;owner_subject:string}>("SELECT status,owner_issuer,owner_subject FROM helixis_organizations WHERE tenant_id=$1",[input.tenantId]);
      const owner=org.rows[0];if(!owner||owner.status!=="ACTIVE")return "ORGANIZATION_INACTIVE";
      const actor=await this.resolveLifecycleActor(tx,input);if(!actor)return "ACTOR_MEMBERSHIP_INACTIVE";
      if(!actor.permissions.has("organization.roles.manage")||!actor.permissions.has("organization.members.manage"))return "PERMISSION_DENIED";
      if(input.targetMembershipId===input.actorMembershipId)return "SELF_CHANGE_DENIED";
      const target=await tx.query<{issuer:string;subject:string;status:string;is_owner:boolean}>("SELECT m.issuer,m.subject,m.status,((m.issuer=$3 AND m.subject=$4) OR EXISTS(SELECT 1 FROM helixis_membership_roles mr JOIN helixis_organization_roles r ON r.tenant_id=mr.tenant_id AND r.role_id=mr.role_id WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id AND r.system_role='ORGANIZATION_OWNER')) AS is_owner FROM helixis_organization_memberships m WHERE m.tenant_id=$1 AND m.membership_id=$2 FOR UPDATE OF m",[input.tenantId,input.targetMembershipId,owner.owner_issuer,owner.owner_subject]);
      if(!target.rows[0])return "NOT_FOUND";if(target.rows[0].status!=="ACTIVE")return "NOT_FOUND";if(target.rows[0].is_owner)return "OWNER_CHANGE_DENIED";
      const roles=await tx.query<{role_id:string;status:string;system_role:string|null;system_managed:boolean;permissions:string[]}>("SELECT role_id,status,system_role,system_managed,permissions FROM helixis_organization_roles WHERE tenant_id=$1 AND role_id=ANY($2::text[]) FOR SHARE",[input.tenantId,input.roleIds]);
      if(roles.rows.length!==input.roleIds.length||roles.rows.some(r=>r.status!=="ACTIVE"||r.system_role==="ORGANIZATION_OWNER"||!validateRolePermissions(r.permissions)||(!r.system_managed&&!canDelegatePermissions(actor.permissions,r.permissions))))return "DELEGATION_DENIED";
      const current=await tx.query<{role_id:string}>("SELECT role_id FROM helixis_membership_roles WHERE tenant_id=$1 AND membership_id=$2 ORDER BY role_id",[input.tenantId,input.targetMembershipId]);
      const before=current.rows.map(x=>x.role_id).sort(),after=[...input.roleIds].sort();
      if(before.length===after.length&&before.every((id,i)=>id===after[i]))return "NO_CHANGE";
      await tx.query("DELETE FROM helixis_membership_roles WHERE tenant_id=$1 AND membership_id=$2",[input.tenantId,input.targetMembershipId]);
      await tx.query("INSERT INTO helixis_membership_roles (tenant_id,membership_id,role_id) SELECT $1,$2,requested.role_id FROM unnest($3::text[]) AS requested(role_id)",[input.tenantId,input.targetMembershipId,input.roleIds]);
      await tx.query("UPDATE helixis_organization_memberships SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND membership_id=$2",[input.tenantId,input.targetMembershipId]);
      await this.appendAccessEvent(tx,{tenantId:input.tenantId,eventType:"MEMBERSHIP_ROLES_CHANGED",actorMembershipId:input.actorMembershipId,actorIssuer:input.actorIssuer,actorSubject:input.actorSubject,targetMembershipId:input.targetMembershipId,eventData:{previousRoleIds:before,nextRoleIds:after}});
      return "UPDATED";
    });
  }

  async listMemberships(input: {
    tenantId: string; limit?: number; before?: { createdAt: string; membershipId: string };
  }): Promise<Array<{
    membershipId: string; issuer: string; subject: string; status: OrganizationMembership["status"];
    roleIds: string[]; facilityIds: string[]; joinedAt: string | null;
    createdAt: string; updatedAt: string; isOwner: boolean;
  }>> {
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("MEMBERSHIP_LIMIT_INVALID");
    if (input.before && (!Number.isFinite(Date.parse(input.before.createdAt)) ||
        !input.before.membershipId.trim())) throw new Error("MEMBERSHIP_CURSOR_INVALID");
    return this.inTenant(input.tenantId, async (tx) => {
      const result = input.before
        ? await tx.query<MembershipRow>(
          "SELECT m.membership_id,m.tenant_id,m.issuer,m.subject,m.status," +
          "m.invited_by_issuer,m.invited_by_subject,m.joined_at,m.created_at,m.updated_at," +
          "o.status AS organization_status," +
          "((m.issuer=o.owner_issuer AND m.subject=o.owner_subject) OR EXISTS(" +
          "SELECT 1 FROM helixis_membership_roles owner_mr JOIN helixis_organization_roles owner_r " +
          "ON owner_r.tenant_id=owner_mr.tenant_id AND owner_r.role_id=owner_mr.role_id " +
          "WHERE owner_mr.tenant_id=m.tenant_id AND owner_mr.membership_id=m.membership_id " +
          "AND owner_r.system_role='ORGANIZATION_OWNER')) AS is_owner," +
          "ARRAY(SELECT mr.role_id FROM helixis_membership_roles mr " +
          "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id ORDER BY mr.role_id) AS role_ids," +
          "ARRAY(SELECT mf.facility_id FROM helixis_membership_facilities mf " +
          "WHERE mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id ORDER BY mf.facility_id) AS facility_ids " +
          "FROM helixis_organization_memberships m JOIN helixis_organizations o ON o.tenant_id=m.tenant_id " +
          "WHERE m.tenant_id=$1 AND (m.created_at,m.membership_id) < ($2::timestamptz,$3::text) " +
          "ORDER BY m.created_at DESC,m.membership_id DESC LIMIT $4",
          [input.tenantId, input.before.createdAt, input.before.membershipId, limit],
        )
        : await tx.query<MembershipRow>(
          "SELECT m.membership_id,m.tenant_id,m.issuer,m.subject,m.status," +
          "m.invited_by_issuer,m.invited_by_subject,m.joined_at,m.created_at,m.updated_at," +
          "o.status AS organization_status," +
          "((m.issuer=o.owner_issuer AND m.subject=o.owner_subject) OR EXISTS(" +
          "SELECT 1 FROM helixis_membership_roles owner_mr JOIN helixis_organization_roles owner_r " +
          "ON owner_r.tenant_id=owner_mr.tenant_id AND owner_r.role_id=owner_mr.role_id " +
          "WHERE owner_mr.tenant_id=m.tenant_id AND owner_mr.membership_id=m.membership_id " +
          "AND owner_r.system_role='ORGANIZATION_OWNER')) AS is_owner," +
          "ARRAY(SELECT mr.role_id FROM helixis_membership_roles mr " +
          "WHERE mr.tenant_id=m.tenant_id AND mr.membership_id=m.membership_id ORDER BY mr.role_id) AS role_ids," +
          "ARRAY(SELECT mf.facility_id FROM helixis_membership_facilities mf " +
          "WHERE mf.tenant_id=m.tenant_id AND mf.membership_id=m.membership_id ORDER BY mf.facility_id) AS facility_ids " +
          "FROM helixis_organization_memberships m JOIN helixis_organizations o ON o.tenant_id=m.tenant_id " +
          "WHERE m.tenant_id=$1 ORDER BY m.created_at DESC,m.membership_id DESC LIMIT $2",
          [input.tenantId, limit],
        );
      return result.rows.map((row) => ({
        membershipId: row.membership_id, issuer: row.issuer, subject: row.subject,
        status: row.status, roleIds: strings(row.role_ids), facilityIds: strings(row.facility_ids),
        joinedAt: row.joined_at ? toIso(row.joined_at) : null,
        createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
        isOwner: row.is_owner === true,
      }));
    });
  }

  /** Owner-only, tenant-scoped onboarding projection; never grants active access. */
  async findOwnedOrganizationStatus(input: { tenantId: string; issuer: string; subject: string }): Promise<{
    tenantId: string; name: string; type: OrganizationRecord["type"]; status: OrganizationRecord["status"];
  } | null> {
    return this.inTenant(input.tenantId, async (tx) => {
      const result = await tx.query<{
        tenant_id: string; name: string; organization_type: OrganizationRecord["type"]; status: OrganizationRecord["status"];
      }>(
        "SELECT o.tenant_id,o.name,o.organization_type,o.status FROM helixis_organizations o " +
        "WHERE o.tenant_id=$1 AND o.owner_issuer=$2 AND o.owner_subject=$3 AND EXISTS (" +
        "SELECT 1 FROM helixis_organization_memberships m WHERE m.tenant_id=o.tenant_id " +
        "AND m.issuer=$2 AND m.subject=$3 AND m.status='ACTIVE')",
        [input.tenantId, input.issuer, input.subject],
      );
      const row = result.rows[0];
      return row ? { tenantId: row.tenant_id, name: row.name, type: row.organization_type, status: row.status } : null;
    });
  }

  async getOrganizationOverview(tenantId: string): Promise<{
    tenantId: string; name: string; type: OrganizationRecord["type"]; status: OrganizationRecord["status"];
    facilities: Array<{ facilityId: string; name: string; status: FacilityRecord["status"]; timeZone: string }>;
  } | null> {
    return this.inTenant(tenantId, async (tx) => {
      const organization = await tx.query<{
        tenant_id: string; name: string; organization_type: OrganizationRecord["type"];
        status: OrganizationRecord["status"];
      }>(
        "SELECT tenant_id,name,organization_type,status FROM helixis_organizations WHERE tenant_id=$1",
        [tenantId],
      );
      const row = organization.rows[0];
      if (!row) return null;
      const facilities = await tx.query<{
        facility_id: string; name: string; status: FacilityRecord["status"]; time_zone: string;
      }>(
        "SELECT facility_id,name,status,time_zone FROM helixis_organization_facilities " +
        "WHERE tenant_id=$1 ORDER BY name,facility_id",
        [tenantId],
      );
      return {
        tenantId: row.tenant_id, name: row.name, type: row.organization_type, status: row.status,
        facilities: facilities.rows.map((facility) => ({
          facilityId: facility.facility_id, name: facility.name,
          status: facility.status, timeZone: facility.time_zone,
        })),
      };
    });
  }

  async listInvitations(input: { tenantId: string; limit?: number }): Promise<Array<{
    invitationId: string; normalizedEmail: string; status: OrganizationInvitation["status"];
    roleIds: string[]; facilityIds: string[]; expiresAt: string; createdAt: string;
  }>> {
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("INVITATION_LIMIT_INVALID");
    return this.inTenant(input.tenantId, async (tx) => {
      const result = await tx.query<{
        invitation_id: string; normalized_email: string; status: OrganizationInvitation["status"];
        expires_at: string | Date; created_at: string | Date; role_ids: string[]; facility_ids: string[];
      }>(
        "SELECT i.invitation_id,i.normalized_email," +
        "CASE WHEN i.status='PENDING' AND i.expires_at<=clock_timestamp() THEN 'EXPIRED' ELSE i.status END AS status," +
        "i.expires_at,i.created_at," +
        "ARRAY(SELECT ir.role_id FROM helixis_invitation_roles ir " +
        "WHERE ir.tenant_id=i.tenant_id AND ir.invitation_id=i.invitation_id ORDER BY ir.role_id) AS role_ids," +
        "ARRAY(SELECT inf.facility_id FROM helixis_invitation_facilities inf " +
        "WHERE inf.tenant_id=i.tenant_id AND inf.invitation_id=i.invitation_id ORDER BY inf.facility_id) AS facility_ids " +
        "FROM helixis_organization_invitations i WHERE i.tenant_id=$1 " +
        "ORDER BY i.created_at DESC,i.invitation_id DESC LIMIT $2",
        [input.tenantId, limit],
      );
      return result.rows.map((row) => ({
        invitationId: row.invitation_id, normalizedEmail: row.normalized_email,
        status: row.status, roleIds: strings(row.role_ids), facilityIds: strings(row.facility_ids),
        expiresAt: toIso(row.expires_at), createdAt: toIso(row.created_at),
      }));
    });
  }

  async listAccessEvents(input: {
    tenantId: string; limit?: number; before?: { occurredAt: string; eventId: string };
  }): Promise<Array<{
    eventId: string; eventType: string; actorIssuer: string; actorSubject: string;
    targetMembershipId: string | null; targetInvitationId: string | null;
    targetFacilityId: string | null; targetRoleId: string | null; eventData: Record<string, unknown>; occurredAt: string;
  }>> {
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("ACCESS_EVENT_LIMIT_INVALID");
    if (input.before && (!Number.isFinite(Date.parse(input.before.occurredAt)) ||
        !/^[0-9a-f-]{36}$/i.test(input.before.eventId))) {
      throw new Error("ACCESS_EVENT_CURSOR_INVALID");
    }
    return this.inTenant(input.tenantId, async (tx) => {
      const result = input.before
        ? await tx.query<{
          event_id: string; event_type: string; actor_issuer: string; actor_subject: string;
          target_membership_id: string | null; target_invitation_id: string | null;
          target_facility_id: string | null; target_role_id: string | null; event_data: Record<string, unknown>; occurred_at: string | Date;
        }>(
          "SELECT event_id,event_type,actor_issuer,actor_subject,target_membership_id,target_invitation_id,target_facility_id,target_role_id,event_data,occurred_at " +
          "FROM helixis_organization_access_events WHERE tenant_id=$1 " +
          "AND (occurred_at,event_id) < ($2::timestamptz,$3::uuid) " +
          "ORDER BY occurred_at DESC,event_id DESC LIMIT $4",
          [input.tenantId, input.before.occurredAt, input.before.eventId, limit],
        )
        : await tx.query<{
          event_id: string; event_type: string; actor_issuer: string; actor_subject: string;
          target_membership_id: string | null; target_invitation_id: string | null;
          target_facility_id: string | null; target_role_id: string | null; event_data: Record<string, unknown>; occurred_at: string | Date;
        }>(
          "SELECT event_id,event_type,actor_issuer,actor_subject,target_membership_id,target_invitation_id,target_facility_id,target_role_id,event_data,occurred_at " +
          "FROM helixis_organization_access_events WHERE tenant_id=$1 " +
          "ORDER BY occurred_at DESC,event_id DESC LIMIT $2",
          [input.tenantId, limit],
        );
      return result.rows.map((row) => ({
        eventId: row.event_id, eventType: row.event_type,
        actorIssuer: row.actor_issuer, actorSubject: row.actor_subject,
        targetMembershipId: row.target_membership_id,
        targetInvitationId: row.target_invitation_id, targetFacilityId: row.target_facility_id, targetRoleId: row.target_role_id,
        eventData: row.event_data ?? {}, occurredAt: toIso(row.occurred_at),
      }));
    });
  }

}
