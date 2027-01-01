import { NextRequest, NextResponse } from "next/server";
import { loadOidcInfrastructureConfiguration } from "../../../../../lib/server/auth/oidc-runtime-config";
import { getPostgresAuthDatabase, getPostgresAuthRepository } from "../../../../../lib/server/auth/postgres-auth-runtime";
import { getPostgresOrganizationAccessRepository } from "../../../../../lib/server/auth/postgres-authorization-runtime";
import { requireWebSession } from "../../../../../lib/server/auth/session-security";
import { HELIXIS_SESSION_COOKIE } from "../../../../../lib/server/auth/require-current-session";
import { enforceBetaMutation } from "../../../../../lib/server/auth/beta-mutation-limit";
import { readBoundedJson } from "../../../../../lib/server/auth/bounded-json";
import { PostgresSyntheticCatalogueReviewRepository } from "../../../../../lib/server/clinical/postgres-synthetic-catalogue-review";
import { submitCatalogueReview } from "../../../../../lib/server/clinical/synthetic-catalogue-review";

export const runtime="nodejs";
export const dynamic="force-dynamic";
function response(result:string,status:number) {
  return NextResponse.json({result},{status,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
}
export async function POST(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}) {
  try {
    const config=loadOidcInfrastructureConfiguration();
    if (request.headers.get("origin")!==config.appOrigin || request.headers.get("sec-fetch-site")==="cross-site") return response("DENIED",403);
    const cookie=request.cookies.get(HELIXIS_SESSION_COOKIE)?.value;
    const session=await requireWebSession(cookie,getPostgresAuthRepository(config));
    if (!session.ok) return response("DENIED",401);
    const limited=await enforceBetaMutation(config,session.session.principal,"CLINICAL_REVIEW");
    if(limited)return limited;
    const parsed=await readBoundedJson(request,2048);
    if (!parsed.ok) return response(parsed.error,parsed.status);
    const {tenantId}=await params;
    const memberships=getPostgresOrganizationAccessRepository(config);
    const result=await submitCatalogueReview(session.session,cookie,tenantId,parsed.value,{
      memberships,roles:memberships,reviews:new PostgresSyntheticCatalogueReviewRepository(getPostgresAuthDatabase(config)),
    });
    const status={CREATED:201,REPLAYED:200,CONFLICT:409,DENIED:403,STEP_UP_REQUIRED:403,INVALID:400,UNAVAILABLE:503}[result];
    return response(result,status);
  } catch {return response("UNAVAILABLE",503);}
}
