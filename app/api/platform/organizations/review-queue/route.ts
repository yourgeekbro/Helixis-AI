import { NextRequest,NextResponse } from "next/server";
import { resolveAuthenticatedApiContext,jsonApiError } from "../../../../../lib/server/auth/organization-api-context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const resolved=await resolveAuthenticatedApiContext(request,false);if(!resolved.ok)return resolved.response;
 try{const organizations=await resolved.context.repository.listOrganizationReviewQueue({
  issuer:resolved.context.principal.issuer,subject:resolved.context.principal.subject});
  return NextResponse.json({organizations},{headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch(error){return jsonApiError(error instanceof Error&&error.message==="PLATFORM_PERMISSION_DENIED"?"PLATFORM_PERMISSION_DENIED":"REVIEW_QUEUE_UNAVAILABLE",
  error instanceof Error&&error.message==="PLATFORM_PERMISSION_DENIED"?403:503);}
}
