import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { hasOrganizationPermission, jsonApiError, resolveOrganizationApiContext } from "../../../../../lib/server/auth/organization-api-context";
import { validateCustomRoleInput } from "../../../../../lib/domain/identity/custom-role-policy";
import type { Permission } from "../../../../../lib/domain/identity/identity-model";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}) {
 const {tenantId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,false);
 if(!resolved.ok)return resolved.response;
 if(!hasOrganizationPermission(resolved.context,"organization.roles.manage"))return jsonApiError("PERMISSION_DENIED",403);
 try { const roles=await resolved.context.repository.listOrganizationRoles(tenantId);
  return NextResponse.json({roles},{headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 } catch{return jsonApiError("ROLE_LIST_UNAVAILABLE",503);}
}
export async function POST(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}) {
 const {tenantId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,true);
 if(!resolved.ok)return resolved.response;
 if(!hasOrganizationPermission(resolved.context,"organization.roles.manage"))return jsonApiError("PERMISSION_DENIED",403);
 if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return jsonApiError("JSON_REQUIRED",415);
 let body:unknown;try{body=await request.json();}catch{return jsonApiError("REQUEST_INVALID",400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return jsonApiError("REQUEST_INVALID",400);
 const value=body as Record<string,unknown>;
 const roleInput={name:value.name,permissions:value.permissions};
 if(!validateCustomRoleInput(roleInput))return jsonApiError("ROLE_INPUT_INVALID",400);
 try {
  const result=await resolved.context.repository.createCustomRole({tenantId,
   actorMembershipId:resolved.context.access.membership.membershipId,actorIssuer:resolved.context.principal.issuer,
   actorSubject:resolved.context.principal.subject,roleId:"custom-"+randomUUID(),name:roleInput.name,
   permissions:roleInput.permissions});
  const statuses:Record<string,number>={CREATED:201,ORGANIZATION_INACTIVE:403,ACTOR_MEMBERSHIP_INACTIVE:403,
   PERMISSION_DENIED:403,DELEGATION_DENIED:403,ROLE_INPUT_INVALID:400,ROLE_ID_CONFLICT:409};
  return NextResponse.json(result==="CREATED"?{status:result}:{error:result},{status:statuses[result]??500,
   headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("ROLE_CREATE_FAILED",503);}
}
