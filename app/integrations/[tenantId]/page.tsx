import Link from "next/link";
import {cookies} from "next/headers";
import {randomUUID} from "node:crypto";
import {requireCurrentSession,HELIXIS_SESSION_COOKIE} from "../../../lib/server/auth/require-current-session";
import {getIntegrationConsoleDatabase} from "../../../lib/server/auth/postgres-auth-runtime";
import {getPostgresOrganizationAccessRepository} from "../../../lib/server/auth/postgres-authorization-runtime";
import {sandboxConsole} from "../../../lib/server/integration/sandbox-console";
import {SandboxControl} from "../../../components/integration/sandbox-control";
import styles from "./console.module.css";

export const dynamic="force-dynamic";
export const metadata={referrer:"no-referrer" as const};
const time=(s:string|Date)=>new Date(s).toISOString().replace("T"," ").slice(0,19)+" UTC";
export default async function IntegrationPage({params,searchParams}:{
  params:Promise<{tenantId:string}>;searchParams:Promise<{facilityId?:string|string[]}>
}) {
  const [session,{tenantId},query]=await Promise.all([requireCurrentSession(),params,searchParams]);
  const facilityId=typeof query.facilityId==="string"?query.facilityId:"";
  let result:Awaited<ReturnType<typeof sandboxConsole>>={status:"INVALID"};
  if(facilityId) {
    try {
      const memberships=getPostgresOrganizationAccessRepository();
      result=await sandboxConsole(session,(await cookies()).get(HELIXIS_SESSION_COOKIE)?.value,tenantId,facilityId,
        {memberships,roles:memberships,database:getIntegrationConsoleDatabase()});
    } catch {result={status:"UNAVAILABLE"};}
  }
  const url="/api/integrations/"+encodeURIComponent(tenantId)+"/sandbox?facilityId="+encodeURIComponent(facilityId);
  return <main className="workspace-gate"><div className={styles.console}>
    <nav><Link href={"/dashboard?tenantId="+encodeURIComponent(tenantId)}>← Dashboard</Link>
      <form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline">Sign out</button></form></nav>
    <div className="portal-eyebrow">INTEGRATION CONSOLE</div>
    <h1>Sandbox connections</h1>
    {result.status!=="OK"?<p role="status">{result.status==="UNAVAILABLE"?"The integration database is unavailable. Check the staging configuration.":
      "Open an assigned facility from the dashboard with registry read access."}</p>:<>
      <p>Facility {facilityId} · Offline synthetic imports only. No automatic synchronization is scheduled.</p>
      {!result.rows.length && <p role="status">No supported medication sandbox registrations found for this facility.</p>}
      {result.rows.map(row=><article key={row.registration_id}>
        <header><h2>{row.registration_id}</h2><strong>{row.state}</strong></header>
        <p>Medication fixture · Version {row.version} of the registration · Updated {time(row.updated_at)}</p>
        <p>{row.authorized?"Current connection authorization on file":"No current matching authorization"}</p>
        {row.can_sync && <section><h3>Latest import</h3>
          {row.activity?.length ? <p>{row.activity[0].event.replaceAll("_"," ")} · Received {time(row.activity[0].at)}</p> : <p>No recorded synthetic imports.</p>}
          {row.can_audit && !!row.activity?.length && <details><summary>Import history · latest 10 receipts</summary>
            <ol>{row.activity.map(a=><li key={a.receipt}>{time(a.at)} · {a.event.replaceAll("_"," ")}<br/><code>{a.receipt}</code></li>)}</ol>
          </details>}
        </section>}
        {row.can_manage && (row.state==="ACTIVE" || (row.state==="SUSPENDED" && row.authorized)) &&
          <SandboxControl url={url} command={{registrationId:row.registration_id,requestId:randomUUID(),version:row.version,
            action:row.state==="ACTIVE"?"SUSPEND":"RESUME"}}/>}
      </article>)}
      {result.truncated && <p>Showing the first 50 registrations.</p>}
    </>}
  </div></main>;
}
