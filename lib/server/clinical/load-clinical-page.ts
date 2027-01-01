import { cookies } from "next/headers";
import { requireCurrentSession, HELIXIS_SESSION_COOKIE } from "../auth/require-current-session";
import { getPostgresAuthDatabase } from "../auth/postgres-auth-runtime";
import { getPostgresOrganizationAccessRepository } from "../auth/postgres-authorization-runtime";
import { resolveDashboardOrganization } from "../auth/dashboard-organization";
import { PostgresSyntheticSubjectAccessRepository } from "./postgres-synthetic-subject-access";
import { resolveSyntheticClinicalWorkspace, type SyntheticWorkspaceResult } from "./synthetic-subject-access";

export type ClinicalPageProps = {
  params: Promise<{tenantId:string}>;
  searchParams: Promise<{facilityId?:string|string[];subjectRef?:string|string[]}>;
};

export async function loadClinicalPage({params,searchParams}:ClinicalPageProps, encounter=false) {
  const [session,{tenantId},query]=await Promise.all([requireCurrentSession(),params,searchParams]);
  const facilityId=typeof query.facilityId==="string"?query.facilityId:"";
  const subjectRef=typeof query.subjectRef==="string"?query.subjectRef:undefined;
  let result:SyntheticWorkspaceResult={ok:false,reason:"DENIED"};
  let facility:string|undefined;
  if (facilityId && (query.subjectRef===undefined || subjectRef!==undefined) && (!encounter || subjectRef)) {
    try {
      const membership=getPostgresOrganizationAccessRepository();
      const cookie=(await cookies()).get(HELIXIS_SESSION_COOKIE)?.value;
      result=await resolveSyntheticClinicalWorkspace(session,cookie,{
        tenantId,facilityId,subjectRef,...(encounter?{purpose:"ENCOUNTER" as const}:{})
      },{memberships:membership,roles:membership,subjects:new PostgresSyntheticSubjectAccessRepository(getPostgresAuthDatabase())});
      if (result.ok) {
        const overview=await resolveDashboardOrganization(session.principal,tenantId,membership);
        const assigned=overview.ok && overview.clinical && overview.facilities.find(f=>f.facilityId===facilityId);
        if (overview.ok && assigned) facility=overview.name+" · "+assigned.name;
      }
    } catch {result={ok:false,reason:"UNAVAILABLE"};}
  }
  const root="/clinical/"+encodeURIComponent(tenantId);
  const scope="?facilityId="+encodeURIComponent(facilityId);
  const target=scope+"&subjectRef="+encodeURIComponent(subjectRef??"");
  const shell={
    name:session.principal.displayName, facility,
    dashboard:"/dashboard?tenantId="+encodeURIComponent(tenantId),
    directory:result.ok?root+scope:undefined,
    caseHref:result.ok && subjectRef?root+target:undefined,
    encounter:result.ok && result.encounterAllowed?root+"/encounter"+target:undefined,
  };
  return {result,shell,tenantId,facilityId,subjectRef,facilityHref:root+scope};
}
