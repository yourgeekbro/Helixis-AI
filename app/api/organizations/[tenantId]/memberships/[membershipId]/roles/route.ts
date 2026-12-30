import { NextRequest,NextResponse } from "next/server";
import { hasOrganizationPermission,jsonApiError,resolveOrganizationApiContext } from "../../../../../../../lib/server/auth/organization-api-context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function PATCH(request:NextRequest,{params}:{params:Promise<{tenantId:string;membershipId:string}>}) {
 const {tenantId,membershipId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,true);
 if(!resolved.ok)return resolved.response;
 if(!hasOrganizationPermission(resolved.context,"organization.roles.manage")||!hasOrganizationPermission(resolved.context,"organization.members.manage"))return jsonApiError("PERMISSION_DENIED",403);
 if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return jsonApiError("JSON_REQUIRED",415);
 let body:unknown;try{body=await request.json();}catch{return jsonApiError("REQUEST_INVALID",400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return jsonApiError("REQUEST_INVALID",400);
 const roleIds=(body as Record<string,unknown>).roleIds;
 if(!Array.isArray(roleIds)||roleIds.length<1||roleIds.length>20||!roleIds.every(x=>typeof x==="string")||new Set(roleIds).size!==roleIds.length)return jsonApiError("ROLE_ASSIGNMENT_INVALID",400);
 try{const result=await resolved.context.repository.changeMembershipRoles({tenantId,targetMembershipId:membershipId,
  actorMembershipId:resolved.context.access.membership.membershipId,actorIssuer:resolved.context.principal.issuer,
  actorSubject:resolved.context.principal.subject,roleIds});
 const statuses:Record<string,number>={UPDATED:200,NO_CHANGE:200,NOT_FOUND:404,ORGANIZATION_INACTIVE:403,
  ACTOR_MEMBERSHIP_INACTIVE:403,PERMISSION_DENIED:403,DELEGATION_DENIED:403,SELF_CHANGE_DENIED:409,
  OWNER_CHANGE_DENIED:409,ROLE_ASSIGNMENT_DENIED:400};
 return NextResponse.json(result==="UPDATED"||result==="NO_CHANGE"?{status:result}:{error:result},
  {status:statuses[result]??500,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("MEMBERSHIP_ROLE_UPDATE_FAILED",503);}
}
