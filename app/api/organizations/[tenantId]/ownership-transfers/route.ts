import { NextRequest,NextResponse } from "next/server";
import { resolveOrganizationApiContext,jsonApiError } from "../../../../../lib/server/auth/organization-api-context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}){
 const {tenantId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,false);if(!resolved.ok)return resolved.response;
 try{const transfers=await resolved.context.repository.listPendingOwnershipTransfers({
  tenantId,membershipId:resolved.context.access.membership.membershipId});
  return NextResponse.json({transfers},{headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("OWNERSHIP_TRANSFER_LIST_UNAVAILABLE",503);}
}
export async function POST(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}){
 const {tenantId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,true);if(!resolved.ok)return resolved.response;
 if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return jsonApiError("JSON_REQUIRED",415);
 let body:unknown;try{body=await request.json();}catch{return jsonApiError("REQUEST_INVALID",400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return jsonApiError("REQUEST_INVALID",400);
 const targetMembershipId=(body as Record<string,unknown>).targetMembershipId;
 if(typeof targetMembershipId!=="string"||!targetMembershipId.trim()||targetMembershipId.length>128)return jsonApiError("TARGET_MEMBERSHIP_INVALID",400);
 try{const result=await resolved.context.repository.requestOwnershipTransfer({tenantId,
  actorMembershipId:resolved.context.access.membership.membershipId,actorIssuer:resolved.context.principal.issuer,
  actorSubject:resolved.context.principal.subject,targetMembershipId});
  const statuses:Record<string,number>={REQUESTED:201,ORGANIZATION_INACTIVE:403,ACTOR_MEMBERSHIP_INACTIVE:403,
   OWNER_REQUIRED:403,TARGET_INVALID:400,TRANSFER_PENDING:409};
  const status=statuses[result.status]??500;
  return NextResponse.json(result.status==="REQUESTED"?result:{error:result.status},{status,
   headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("OWNERSHIP_TRANSFER_REQUEST_FAILED",503);}
}
