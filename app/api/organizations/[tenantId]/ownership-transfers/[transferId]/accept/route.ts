import { NextRequest,NextResponse } from "next/server";
import { resolveOrganizationApiContext,jsonApiError } from "../../../../../../../lib/server/auth/organization-api-context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(request:NextRequest,{params}:{params:Promise<{tenantId:string;transferId:string}>}){
 const {tenantId,transferId}=await params;const resolved=await resolveOrganizationApiContext(request,tenantId,true);if(!resolved.ok)return resolved.response;
 const result=await resolved.context.repository.acceptOwnershipTransfer({tenantId,transferId,
  actorIssuer:resolved.context.principal.issuer,actorSubject:resolved.context.principal.subject});
 const statuses:Record<string,number>={ACCEPTED:200,ORGANIZATION_INACTIVE:403,NOT_FOUND:404,TARGET_MISMATCH:403,
  OWNER_CHANGED:409,EXPIRED:410,ROLE_CONFIGURATION_INVALID:503};
 return NextResponse.json(result==="ACCEPTED"?{status:result,tenantId}:{error:result},{status:statuses[result]??500,
  headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
}
