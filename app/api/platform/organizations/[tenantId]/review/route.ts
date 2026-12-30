import { NextRequest,NextResponse } from "next/server";
import { resolveAuthenticatedApiContext,jsonApiError } from "../../../../../../lib/server/auth/organization-api-context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}){
 const {tenantId}=await params;const resolved=await resolveAuthenticatedApiContext(request,true);if(!resolved.ok)return resolved.response;
 if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return jsonApiError("JSON_REQUIRED",415);
 let body:unknown;try{body=await request.json();}catch{return jsonApiError("REQUEST_INVALID",400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return jsonApiError("REQUEST_INVALID",400);
 const value=body as Record<string,unknown>;
 if((value.decision!=="APPROVE"&&value.decision!=="REJECT")||typeof value.reason!=="string"||
  !value.reason.trim()||value.reason.trim().length>2000)return jsonApiError("REVIEW_INPUT_INVALID",400);
 try{const result=await resolved.context.repository.reviewOrganization({tenantId,
  actorIssuer:resolved.context.principal.issuer,actorSubject:resolved.context.principal.subject,
  decision:value.decision,reason:value.reason});
  const statuses:Record<string,number>={UPDATED:200,PLATFORM_PERMISSION_DENIED:403,NOT_FOUND:404,INVALID_TRANSITION:409,REASON_INVALID:400};
  return NextResponse.json(result==="UPDATED"?{status:result,tenantId,decision:value.decision}:{error:result},
   {status:statuses[result]??500,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return jsonApiError("ORGANIZATION_REVIEW_FAILED",503);}
}
