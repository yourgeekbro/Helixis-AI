import Link from "next/link";
import {CatalogueReviewHistory} from "../../../../components/clinical/catalogue-review-history";
import { ClinicalShell } from "../../../../components/clinical/clinical-shell";
import { loadClinicalPage, type ClinicalPageProps } from "../../../../lib/server/clinical/load-clinical-page";
import styles from "../../../../components/clinical/clinical.module.css";
export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

export default async function EncounterPage(props:ClinicalPageProps) {
  const {result,shell}=await loadClinicalPage(props,true);
  if (!result.ok || !result.encounter || !result.proofs.length || !shell.caseHref) return <ClinicalShell {...shell} current="Brief">
    <section className={styles.empty}>
      <h1>Encounter brief unavailable</h1>
      <p role="status">{!result.ok && result.reason==="UNAVAILABLE" ? "The evidence could not be verified. Try again later." :
        "Open a published case with encounter preparation and evidence access."}</p>
      <Link href={shell.dashboard}>Return to dashboard</Link>
    </section>
  </ClinicalShell>;
  const brief=result.encounter;
  const caseHref=shell.caseHref;
  return <ClinicalShell {...shell} current="Brief">
    <Link href={caseHref} prefetch={false}>← Reconciliation and review</Link>
    <div className={styles.kicker}>Synthetic case · General medicine</div>
    <h1>Encounter evidence brief</h1>
    <p>Medication history as of {brief.asOf} · Case <code>{result.cases[0].subjectRef}</code></p>
    <nav className={styles.tabs} aria-label="Brief sections">
      <a href="#timeline">Timeline</a><a href="#coverage">Coverage</a><a href="#proof">Proof</a><a href="#assessments">Assessments</a>
    </nav>
    <section className={styles.panel}>
      <h2>Unresolved evidence</h2>
      {brief.conflicts.map(item => <article key={item.key}>
        <h3>{item.medication.display} {item.medication.strength} · Conflicting reports</h3>
        {item.currentConflict && <p>The effective sources disagree. The current medication status remains unresolved.</p>}
        {item.historicalConflict && <p>Earlier overlapping source reports disagree; historical uncertainty remains.</p>}
        {item.references.map(id => <p key={id}><a href={"#"+id}>{id}</a></p>)}
      </article>)}
      <p><a href="#coverage">{brief.missingCoverage} of {brief.coverage.length} required source windows lack current complete coverage</a></p>
      {brief.stale && <p>The evidence was stale at evaluation time.</p>}
      {result.proof && <p>Proposed status <strong>{brief.expectedStatus}</strong> · {brief.claimSupported ? "Supported by the stored proof" : "Unproven"} · <a href="#proof">{result.proof.status}</a></p>}
      {!result.proof && <p>Inspect each medication’s <a href="#proof">separate claim proof</a>. An unresolved report is not a treatment recommendation.</p>}
      </section>
    <section className={styles.split}>
      <article id="timeline" className={styles.panel}>
        <h2>Source timeline</h2>
        {brief.timeline.map(item => <div key={item.id} id={item.id}>
          <h3>{item.source.displayName} · {item.assertedStatus}</h3>
          <p>Recorded {item.temporal.recordedAt} · Effective from {item.temporal.effectiveFrom}</p>
          <p>Source record <code>{item.source.sourceRecordId}</code></p>
        </div>)}
      </article>
      <article id="coverage" className={styles.panel}>
        <h2>Coverage by source</h2>
        {brief.coverage.map((item,index) => <div key={item.sourceId+":"+index}>
          <h3>{item.medication} · {item.name}</h3>
          <p>{item.scope.replaceAll("_"," ")} · <strong>{item.state.replaceAll("_"," ")}</strong></p>
          <p>Required period from {item.from} to {item.to}</p>
          {item.reasons.map(reason=><p key={reason}>{reason}</p>)}
          {item.records.length===0 ? <p>No matching coverage record.</p> :
            item.records.map(record => <p key={record.id}>{record.completeness} · queried {record.queriedAt} · {record.limitations.join(" ")}</p>)}
        </div>)}
      </article>
      <article id="proof" className={styles.panel}>
        {result.proofs.map(({proofId,proof,currentSupport})=><div key={proofId}>
          <h2>Claim proof · {proof.status}</h2>
          {!result.proof && <p>{proof.statement}</p>}
          <p>{proofId} · Evaluated {proof.evaluatedAt}</p>
          <p>Scoped support: {currentSupport?"Established by supplied evidence":"Not established"}.</p>
          <ul>{proof.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        </div>)}
        {result.importProvenance ? <details><summary>Offline synthetic import</summary>
          <p>Receipt <code>{result.importProvenance.receiptId}</code></p>
          <p>Import <code>{result.importProvenance.importId}</code></p>
          <p>Payload digest <code>{result.importProvenance.payloadDigest}</code></p>
        </details> : <p>Direct fixture publication. No import receipt is linked.</p>}
      </article>
      <article id="assessments" className={styles.panel}>
        <h2>Assessments</h2>
        {result.alreadyReviewed && <p>Your assessment is recorded.</p>}
        <p>Assessments leave the original evidence and conflicts unchanged.</p>
        {result.catalogueMyReviews.length>0&&<ul>{result.catalogueMyReviews.map(item=><li key={item.proofId}><code>{item.proofId}</code> · Your latest assessment: {item.outcome.replaceAll("_"," ")} · Revision {item.reviewSequence}</li>)}</ul>}
        {result.catalogueReviewHistory!==null?<CatalogueReviewHistory history={result.catalogueReviewHistory} summary={result.catalogueReviewSummary}/>:result.reviewHistory===null ? <p>Audit history requires separate access.</p> :
          result.reviewHistory.length===0 ? <p>No assessments recorded.</p> :
          <ul>{result.reviewHistory.slice(0,50).map(entry => <li key={entry.requestId}>{entry.actorDisplayName} · {entry.outcome} · {entry.rationaleCode.replaceAll("_"," ")} · {entry.recordedAt}</li>)}</ul>}
        {(result.reviewHistory?.length ?? 0)>50 && <p>Showing the latest 50 assessments.</p>}
      </article>
    </section>
    <p>This fabricated case supplies medication evidence only. Symptoms, diagnoses, allergies, vital signs, labs and treatment plans are outside its scope.</p>
    <Link prefetch={false} href={caseHref}>Return to the case</Link>
  </ClinicalShell>;
}
