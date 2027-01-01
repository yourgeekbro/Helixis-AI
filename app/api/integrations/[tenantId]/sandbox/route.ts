import {NextRequest,NextResponse} from "next/server";
import {readBoundedJson} from "../../../../../lib/server/auth/bounded-json";
import {requireWebSession} from "../../../../../lib/server/auth/session-security";
import {getPostgresAuthRepository,getIntegrationConsoleDatabase} from "../../../../../lib/server/auth/postgres-auth-runtime";
import {getPostgresOrganizationAccessRepository} from "../../../../../lib/server/auth/postgres-authorization-runtime";
import {loadOidcInfrastructureConfiguration} from "../../../../../lib/server/auth/oidc-runtime-config";
import {sandboxConsole} from "../../../../../lib/server/integration/sandbox-console";

function reply(status:number) {
  return NextResponse.json({updated:status===200},{status,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
}
export async function POST(request:NextRequest,{params}:{params:Promise<{tenantId:string}>}) {
  try {
    const config=loadOidcInfrastructureConfiguration();
    if(request.headers.get("origin")!==config.appOrigin || request.headers.get("sec-fetch-site")==="cross-site") return reply(403);
    const cookie=request.cookies.get("__Host-helixis_session")?.value;
    const session=await requireWebSession(cookie,getPostgresAuthRepository(config));
    if (!session.ok) return reply(401);
    const facilities=request.nextUrl.searchParams.getAll("facilityId");
    if (facilities.length!==1) return reply(400);
    const body=await readBoundedJson(request,1024);
    if (!body.ok) return reply(body.status);
    const memberships=getPostgresOrganizationAccessRepository(config);
    const result=await sandboxConsole(session.session,cookie,(await params).tenantId,facilities[0],
      {memberships,roles:memberships,database:getIntegrationConsoleDatabase()},body.value);
    return reply({UPDATED:200,INVALID:400,DENIED:403,CONFLICT:409,UNAVAILABLE:503,OK:400}[result.status]);
  } catch {return reply(503);}
}
