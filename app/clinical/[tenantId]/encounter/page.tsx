import Link from "next/link";
import { cookies } from "next/headers";
import { requireCurrentSession, HELIXIS_SESSION_COOKIE } from "../../../../lib/server/auth/require-current-session";
import { getPostgresAuthDatabase } from "../../../../lib/server/auth/postgres-auth-runtime";
import { getPostgresOrganizationAccessRepository } from "../../../../lib/server/auth/postgres-authorization-runtime";
import { PostgresSyntheticSubjectAccessRepository } from "../../../../lib/server/clinical/postgres-synthetic-subject-access";
import { resolveSyntheticClinicalWorkspace, type SyntheticWorkspaceResult } from "../../../../lib/server/clinical/synthetic-subject-access";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

export default async function EncounterPage({ params, searchParams }: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ facilityId?: string | string[]; subjectRef?: string | string[] }>;
}) {
  const [session, { tenantId }, query] = await Promise.all([requireCurrentSession(), params, searchParams]);
  const facilityId = typeof query.facilityId === "string" ? query.facilityId : "";
  const subjectRef = typeof query.subjectRef === "string" ? query.subjectRef : undefined;
  let result: SyntheticWorkspaceResult = { ok: false, reason: "DENIED" };
  if (facilityId && subjectRef) {
    try {
      const membership = getPostgresOrganizationAccessRepository();
      const cookie = (await cookies()).get(HELIXIS_SESSION_COOKIE)?.value;
      result = await resolveSyntheticClinicalWorkspace(session, cookie, { tenantId, facilityId, subjectRef, purpose:"ENCOUNTER" }, {
        memberships: membership, roles: membership,
        subjects: new PostgresSyntheticSubjectAccessRepository(getPostgresAuthDatabase()),
      });
    } catch {
      result = { ok: false, reason: "UNAVAILABLE" };
    }
  }
  const facilityHref = "/clinical/" + encodeURIComponent(tenantId) + "?facilityId=" + encodeURIComponent(facilityId);
  if (!result.ok || !result.encounter || !result.proof) return <main className="workspace-gate">
    <h1>Encounter brief unavailable</h1>
    <p role="status">{!result.ok && result.reason==="UNAVAILABLE" ? "The evidence could not be verified. Try again later." :
      "Open a published case with encounter preparation and evidence access."}</p>
    <Link href="/dashboard">Return to dashboard</Link>
  </main>;
  const brief = result.encounter;
  const caseHref = facilityHref + "&subjectRef=" + encodeURIComponent(result.cases[0].subjectRef);
  return <main className="workspace-gate clinical-synthetic-workspace" style={{overflowWrap:"anywhere"}}>
    <Link href={caseHref}>Back to reconciliation and review</Link>
    <div className="portal-eyebrow">SYNTHETIC CASE · GENERAL MEDICINE</div>
    <h1>Encounter evidence brief</h1>
    <p>Medication history as of {brief.asOf} · Case <code>{result.cases[0].subjectRef}</code></p>
    <section className="synthetic-case-panel">
      <h2>Unresolved evidence</h2>
      {brief.conflicts.map(item => <article key={item.key}>
        <h3>{item.medication.display} {item.medication.strength} · Conflicting reports</h3>
        <p>The sources disagree. The current medication status remains unresolved.</p>
        {item.references.map(id => <p key={id}><a href={"#"+id}>{id}</a></p>)}
      </article>)}
      <p><a href="#coverage">{brief.missingCoverage} of {brief.coverage.length} required sources lack complete coverage</a></p>
      {brief.stale && <p>The evidence was stale at evaluation time.</p>}
      <p>Proposed status <strong>{brief.expectedStatus}</strong> · {brief.claimSupported ? "Supported by the stored proof" : "Unproven"} · <a href="#proof">{result.proof.status}</a></p>
      <article className="synthetic-evidence-group">
        <h2>Source timeline</h2>
        {brief.timeline.map(item => <div key={item.id} id={item.id}>
          <h3>{item.source.displayName} · {item.assertedStatus}</h3>
          <p>Recorded {item.temporal.recordedAt} · Effective from {item.temporal.effectiveFrom}</p>
          <p>Source record <code>{item.source.sourceRecordId}</code></p>
        </div>)}
      </article>
      <article id="coverage" className="synthetic-evidence-group">
        <h2>Coverage by source</h2>
        {brief.coverage.map(item => <div key={item.sourceId}>
          <h3>{item.name}</h3>
          <p>Required period from {item.from} to {item.to}</p>
          {item.records.length===0 ? <p>No matching coverage record.</p> :
            item.records.map(record => <p key={record.id}>{record.completeness} · {record.limitations.join(" ")}</p>)}
        </div>)}
      </article>
      <article id="proof" className="synthetic-evidence-group">
        <h2>Claim proof · {result.proof.status}</h2>
        <p>{result.proofId} · Evaluated {result.proof.evaluatedAt}</p>
        <ul>{result.proof.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        {result.importProvenance ? <details><summary>Offline synthetic import</summary>
          <p>Receipt <code>{result.importProvenance.receiptId}</code></p>
          <p>Import <code>{result.importProvenance.importId}</code></p>
          <p>Payload digest <code>{result.importProvenance.payloadDigest}</code></p>
        </details> : <p>Direct fixture publication. No import receipt is linked.</p>}
      </article>
      <article className="synthetic-evidence-group">
        <h2>Assessments</h2>
        {result.alreadyReviewed && <p>Your assessment is recorded.</p>}
        <p>Assessments leave the original evidence and conflicts unchanged.</p>
        {result.reviewHistory===null ? <p>Audit history requires separate access.</p> :
          result.reviewHistory.length===0 ? <p>No assessments recorded.</p> :
          <ul>{result.reviewHistory.slice(0,50).map(entry => <li key={entry.requestId}>{entry.actorDisplayName} · {entry.outcome} · {entry.rationaleCode.replaceAll("_"," ")} · {entry.recordedAt}</li>)}</ul>}
        {(result.reviewHistory?.length ?? 0)>50 && <p>Showing the latest 50 assessments.</p>}
      </article>
      <p>This fabricated case supplies medication evidence only. Symptoms, diagnoses, allergies, vital signs, labs and treatment plans are outside its scope.</p>
    </section>
    <Link href={caseHref}>Return to the case</Link>
  </main>;
}
