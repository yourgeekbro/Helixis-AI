import { randomUUID } from "node:crypto";
import { CatalogueReviewForm } from "../../../components/clinical/catalogue-review-form";
import { CatalogueReviewHistory } from "../../../components/clinical/catalogue-review-history";
import { SyntheticReviewForm } from "../../../components/clinical/synthetic-review-form";
import { EvidenceInspection, StoredProofInspection } from "../../../components/clinical/evidence-inspection";
import { CaseDirectory } from "../../../components/clinical/case-directory";
import Link from "next/link";
import { ClinicalShell } from "../../../components/clinical/clinical-shell";
import { loadClinicalPage, type ClinicalPageProps } from "../../../lib/server/clinical/load-clinical-page";
import styles from "../../../components/clinical/clinical.module.css";
export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

export default async function ClinicalWorkspacePage(props:ClinicalPageProps) {
  const {result,shell,tenantId,facilityId,subjectRef,facilityHref}=await loadClinicalPage(props);
  return <ClinicalShell {...shell} current={subjectRef?"Reconciliation":"Cases"}>
    {!result.ok ? <section className={styles.empty} role="status">
      <h1>{result.reason==="UNAVAILABLE"?"Clinical directory unavailable":"Clinical access not established"}</h1>
      <p>Choose an assigned facility from your dashboard. Each case requires a current grant.</p>
      <Link href={shell.dashboard}>Return to dashboard</Link>
    </section> : !subjectRef ?
      <CaseDirectory key={facilityHref} base={facilityHref} truncated={result.truncated}
        cases={result.cases.map(({subjectRef,caseCode,progress,canReadEvidence})=>({subjectRef,caseCode:canReadEvidence?caseCode:undefined,progress}))}/> :
      <>
        <div className={styles.actions}>
          <Link href={facilityHref} prefetch={false}>← Assigned cases</Link>
          {shell.encounter && <Link className={styles.primary} prefetch={false} href={shell.encounter}>Open encounter brief →</Link>}
        </div>
        <div className={styles.kicker}>Synthetic case · General medicine</div>
        <h1>Medication reconciliation</h1>
        <code>{subjectRef}</code>
        {!result.reconciliation ? <section className={styles.empty}>
          <h2>{result.evidenceState==="UNPUBLISHED"?"Synthetic evidence not published":"Evidence access not granted"}</h2>
          <p>{result.evidenceState==="UNPUBLISHED"?"An authorized staging operator must publish this case.":"Ask your administrator about evidence access."}</p>
        </section> : <>
          <nav className={styles.tabs} aria-label="Case sections">
            <a href="#evidence">Evidence</a><a href="#proof">Claim proof</a><a href="#review">Review</a>
            {(result.reviewHistory!==null||result.catalogueReviewHistory!==null) && <a href="#history">History</a>}
          </nav>
          <p>Evaluated at {result.reconciliation.evaluatedAt}. This synthetic evidence is for review only.</p>
          <section id="evidence" aria-label="Medication evidence">
          {result.reconciliation.groups.map(group=><article className={styles.panel} key={group.groupKey}>
            <div className={styles.actions}>
              <h2>{group.medication.display} {group.medication.strength}</h2>
              <strong className={styles.badge} data-state={group.assessment.state}>Evidence state: {group.assessment.state}</strong>
            </div>
            <ul>{group.assessment.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>
            <p>Review requirement · {group.review.coverage.replaceAll("_"," ")}</p>
            <div className={styles.table} tabIndex={0} role="region" aria-label="Source evidence">
              <table><thead><tr><th scope="col">Source</th><th scope="col">Reported status</th><th scope="col">Recorded at</th></tr></thead>
              <tbody>{group.assertions.map(assertion=><tr key={assertion.id} id={assertion.id}>
                <td><details><summary>{assertion.source.displayName}</summary>
                  <dl><dt>Record</dt><dd>{assertion.source.sourceRecordId}</dd>
                    <dt>Effective from</dt><dd>{assertion.temporal.effectiveFrom}</dd>
                    <dt>Effective until</dt><dd>{assertion.temporal.effectiveTo ?? "No end recorded"}</dd>
                    <dt>Captured</dt><dd>{assertion.source.capturedAt}</dd>
                    <dt>Effective at evaluation</dt><dd>{group.evidenceInspection.assertionChecks.find(item=>item.assertionId===assertion.id)?.disposition.replaceAll("_"," ")}</dd>
                    {group.evidenceInspection.assertionChecks.find(item=>item.assertionId===assertion.id)?.stale && <><dt>Freshness</dt><dd>Stale recorded assertion</dd></>}
                  </dl>
                </details></td>
                <td>{assertion.assertedStatus}</td><td>{assertion.temporal.recordedAt}</td>
              </tr>)}</tbody></table>
            </div>
            <EvidenceInspection group={group}/>
          </article>)}
          </section>
          <div className={styles.split}>
          <section id="proof" className={styles.panel}>
            {result.proofs.map(({proofId,proof,currentSupport})=><article key={proofId}>
              <h2>Stored claim proof: {proof.status}</h2>
              <p>{proof.statement}</p>
              <ul>{proof.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>
              <code>{proofId}</code>
              <p>Evaluated {proof.evaluatedAt}. Scoped support: <strong>{currentSupport?"Established by supplied evidence":"Not established"}</strong>.</p>
              {proof.status==="PROVEN"&&!currentSupport&&<p role="status">The stored proof remains unchanged; current scoped reconciliation does not establish support. Review the coverage and timing.</p>}
              <StoredProofInspection proof={proof}/>
            </article>)}
            {result.importProvenance ? <article className="synthetic-evidence-group">
            <h3>Local synthetic import provenance</h3>
            <p>Committed offline import through the source receipt and event ledger. Not an external EHR connection.</p>
            <p>Receipt <code>{result.importProvenance.receiptId}</code></p>
            <p>Import <code>{result.importProvenance.importId}</code></p>
            <p>Payload digest <code>{result.importProvenance.payloadDigest}</code></p>
          </article> : <p>Direct fixture publication; no source import receipt is linked.</p>}
          
          </section>
          <section id="review" className={styles.panel}>
            <h2>Evidence review</h2>
            {result.cases[0].caseCode!=="MEDICATION_RECONCILIATION_V1" ?
              <>
                <p>Catalogue source evidence and stored claim proofs are immutable. Review each claim separately.</p>
                {result.catalogueReviewAllowed?result.proofs.map(({proofId,proof})=>{
                  const latest=result.catalogueMyReviews.find(item=>item.proofId===proofId)??null;
                  return <CatalogueReviewForm key={proofId+":"+(latest?.requestId??"initial")} tenantId={tenantId} facilityId={facilityId}
                    subjectRef={result.cases[0].subjectRef} proofId={proofId} proof={proof} latest={latest} requestId={randomUUID()}/>;
                }):<p>Recording a synthetic claim assessment requires evidence-review permission and recent MFA.</p>}
                {!result.catalogueReviewAllowed&&result.catalogueMyReviews.map(item=><p key={item.proofId}><code>{item.proofId}</code> · Your latest assessment: {item.outcome.replaceAll("_"," ")} · Revision {item.reviewSequence}</p>)}
              </> : result.alreadyReviewed ? <p role="status">Your immutable synthetic assessment is recorded.</p> :
            result.reviewAllowed ? <SyntheticReviewForm key={subjectRef} tenantId={tenantId} facilityId={facilityId} subjectRef={result.cases[0].subjectRef} requestId={randomUUID()}/> :
              <p>Recording a synthetic assessment requires the evidence-review permission and recent MFA.</p>}
          
            <p>Recording an assessment leaves the source evidence and claim proof unchanged.</p>
          </section>
          </div>
          {result.catalogueReviewHistory!==null&&<section id="history" className={styles.panel}>
            <CatalogueReviewHistory history={result.catalogueReviewHistory} summary={result.catalogueReviewSummary}/>
          </section>}
          {result.reviewHistory !== null && <section id="history" className={styles.panel}>
            <h3>Audit history</h3>
            {result.reviewHistory.length===0 ? <p>No synthetic assessments recorded.</p> :
              <ul>{result.reviewHistory.slice(0,50).map(item=><li key={item.requestId}>
                {item.actorDisplayName} · {item.outcome} · {item.rationaleCode.replaceAll("_"," ")} · {item.recordedAt}
              </li>)}</ul>}
            {result.reviewHistory.length>50 && <p>Showing the latest 50 recorded assessments.</p>}
          </section>}
          
        </>}
      </>}
  </ClinicalShell>;
}
