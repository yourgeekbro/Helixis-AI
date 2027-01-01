import Link from "next/link";
import { cookies } from "next/headers";
import { requireCurrentSession, HELIXIS_SESSION_COOKIE } from "../../../lib/server/auth/require-current-session";
import { getPostgresAuthDatabase } from "../../../lib/server/auth/postgres-auth-runtime";
import { getPostgresOrganizationAccessRepository } from "../../../lib/server/auth/postgres-authorization-runtime";
import { PostgresSyntheticSubjectAccessRepository } from "../../../lib/server/clinical/postgres-synthetic-subject-access";
import { resolveSyntheticClinicalWorkspace, type SyntheticWorkspaceResult } from "../../../lib/server/clinical/synthetic-subject-access";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

export default async function ClinicalWorkspacePage({ params, searchParams }: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ facilityId?: string | string[]; subjectRef?: string | string[] }>;
}) {
  const [session, { tenantId }, query] = await Promise.all([requireCurrentSession(), params, searchParams]);
  const facilityId = typeof query.facilityId === "string" ? query.facilityId : "";
  const subjectRef = typeof query.subjectRef === "string" ? query.subjectRef : undefined;
  let result: SyntheticWorkspaceResult = { ok: false, reason: "DENIED" };
  if (facilityId && (query.subjectRef === undefined || subjectRef !== undefined)) {
    try {
      const membership = getPostgresOrganizationAccessRepository();
      const cookie = (await cookies()).get(HELIXIS_SESSION_COOKIE)?.value;
      result = await resolveSyntheticClinicalWorkspace(session, cookie, { tenantId, facilityId, subjectRef }, {
        memberships: membership, roles: membership,
        subjects: new PostgresSyntheticSubjectAccessRepository(getPostgresAuthDatabase()),
      });
    } catch {
      result = { ok: false, reason: "UNAVAILABLE" };
    }
  }
  const facilityHref = "/clinical/" + encodeURIComponent(tenantId) + "?facilityId=" + encodeURIComponent(facilityId);
  return <main className="workspace-gate clinical-synthetic-workspace">
    <Link className="portal-brand" href="/">helixis<span>.</span></Link>
    <div className="portal-eyebrow">CLINICAL INTELLIGENCE</div>
    <h1>Synthetic clinical workspace</h1>
    <p>Signed in as {session.principal.displayName}. Only explicitly assigned fabricated cases are available. No patient records, EHR connections, prescribing advice or clinical review writes are enabled.</p>
    {!result.ok ? <div className="auth-blocked" role="status">
      <strong>{result.reason === "UNAVAILABLE" ? "Clinical directory unavailable" : "Clinical access not established"}</strong>
      <span>Open an assigned active facility from the dashboard. A case requires a separately provisioned, current subject grant.</span>
    </div> : <>
      {!subjectRef ? <section className="synthetic-case-panel">
        <h2>Assigned synthetic cases</h2>
        {result.cases.length === 0 ? <p>No active synthetic case grants were found for this facility and session.</p> :
          <ul>{result.cases.map(item => <li key={item.subjectRef}>
            <Link href={facilityHref + "&subjectRef=" + encodeURIComponent(item.subjectRef)}>
              Medication reconciliation demonstration
            </Link> <span>{item.subjectRef}</span>
          </li>)}</ul>}
        {result.truncated && <p>Showing the first 100 authorized synthetic cases. Contact your administrator if another case is required.</p>}
      </section> : <section className="synthetic-case-panel">
        <Link href={facilityHref}>Back to assigned cases</Link>
        <h2>Medication reconciliation demonstration</h2>
        <p>Fabricated case <code>{result.cases[0].subjectRef}</code></p>
        {!result.reconciliation ? <div className="auth-blocked"><strong>{result.evidenceState === "UNPUBLISHED" ? "Synthetic evidence not published" : "Evidence access not granted"}</strong><span>{result.evidenceState === "UNPUBLISHED" ? "An authorized staging operator must publish this fabricated case before evidence is displayed." : "The case grant alone does not provide the clinical evidence-read permission."}</span></div> : <>
          <p>Server-computed from the published synthetic evidence snapshot, evaluated at {result.reconciliation.evaluatedAt}. This is evidence reconciliation, not a prescribing decision.</p>
          {result.reconciliation.groups.map(group => <article className="synthetic-evidence-group" key={group.groupKey}>
            <h3>{group.medication.display} {group.medication.strength}</h3>
            <p><strong>Evidence state: {group.assessment.state}</strong> · Review: {group.review.coverage.replaceAll("_", " ")}</p>
            <ul>{group.assessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
            <div className="synthetic-evidence-table"><table>
              <thead><tr><th scope="col">Source</th><th scope="col">Reported status</th><th scope="col">Recorded at</th></tr></thead>
              <tbody>{group.assertions.map(assertion => <tr key={assertion.id}><td>{assertion.source.displayName}</td><td>{assertion.assertedStatus}</td><td>{assertion.temporal.recordedAt}</td></tr>)}</tbody>
            </table></div>
          </article>)}
          {result.proof && <article className="synthetic-evidence-group">
            <h3>Stored claim proof: {result.proof.status}</h3>
            <p>Proof <code>{result.proofId}</code> · Evaluated at {result.proof.evaluatedAt}</p>
            <p>{result.proof.statement}</p>
            <ul>{result.proof.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
          </article>}
          <p>Published evidence and proof are durable fabricated snapshots. No clinician review decision has been written.</p>
        </>}
      </section>}
    </>}
    <div className="workspace-links"><Link href={"/dashboard?tenantId=" + encodeURIComponent(tenantId)}>Dashboard</Link>
      <Link href="/demo">Public synthetic demo</Link>
      <form action="/api/auth/logout" method="post"><button className="portal-button portal-button-outline" type="submit">Sign out</button></form>
    </div>
  </main>;
}
