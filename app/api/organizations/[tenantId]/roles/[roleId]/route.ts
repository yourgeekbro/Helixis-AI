import { NextRequest, NextResponse } from "next/server";
import { hasOrganizationPermission, jsonApiError, resolveOrganizationApiContext } from "../../../../../../lib/server/auth/organization-api-context";
import { validateCustomRoleInput } from "../../../../../../lib/domain/identity/custom-role-policy";
import type { Permission } from "../../../../../../lib/domain/identity/identity-model";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function PATCH(request:NextRequest,{params}:{params:Promise<{tenantId:string;roleId:string}>}) {
 const {tenantId,roleId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,true);
 if(!resolved.ok)return resolved.response;if(!hasOrganizationPermission(resolved.context,"organization.roles.manage"))return jsonApiError("PERMISSION_DENIED",403);
 if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return jsonApiError("JSON_REQUIRED",415);
 let body:unknown;try{body=await request.json();}catch{return jsonApiError("REQUEST_INVALID",400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return jsonApiError("REQUEST_INVALID",400);
 const value=body as Record<string,unknown>;const roleInput={name:value.name,permissions:value.permissions};if(!validateCustomRoleInput(roleInput))return jsonApiError("ROLE_INPUT_INVALID",400);
 try{const result=await resolved.context.repository.updateCustomRole({tenantId,roleId,
  actorMembershipId:resolved.context.access.membership.membershipId,actorIssuer:resolved.context.principal.issuer,
  actorSubject:resolved.context.principal.subject,name:roleInput.name,permissions:roleInput.permissions});
 const statuses:Record<string,number>={UPDATED:200,NOT_FOUND:404,ORGANIZATION_INACTIVE:403,ACTOR_MEMBERSHIP_INACTIVE:403,
  PERMISSION_DENIED:403,DELEGATION_DENIED:403,ROLE_INPUT_INVALID:400,SYSTEM_ROLE_PROTECTED:409};
 return NextResponse.json(result==="UPDATED"?{status:result}:{error:result},{status:statuses[result]??500,
  headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("ROLE_UPDATE_FAILED",503);}
}
export async function DELETE(request:NextRequest,{params}:{params:Promise<{tenantId:string;roleId:string}>}) {
 const {tenantId,roleId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,true);
 if(!resolved.ok)return resolved.response;if(!hasOrganizationPermission(resolved.context,"organization.roles.manage"))return jsonApiError("PERMISSION_DENIED",403);
 try{const result=await resolved.context.repository.retireCustomRole({tenantId,roleId,
  actorMembershipId:resolved.context.access.membership.membershipId,actorIssuer:resolved.context.principal.issuer,
  actorSubject:resolved.context.principal.subject});
 const statuses:Record<string,number>={RETIRED:200,NOT_FOUND:404,ORGANIZATION_INACTIVE:403,ACTOR_MEMBERSHIP_INACTIVE:403,
  PERMISSION_DENIED:403,SYSTEM_ROLE_PROTECTED:409,ROLE_IN_USE:409};
 return NextResponse.json(result==="RETIRED"?{status:result}:{error:result},{status:statuses[result]??500,
  headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("ROLE_RETIRE_FAILED",503);}
}
