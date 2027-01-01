import type { MedicationReconciliationGroup } from "../../lib/domain/clinical/reconciliation";
import type { ClaimProof } from "../../lib/domain/clinical/claim-proof";
import styles from "./clinical.module.css";

const label=(value:string)=>value.replaceAll("_"," ");
const proofCheckLabels:Record<keyof ClaimProof["checks"],string>={
  evidenceComplete:"All relevant assertion IDs cited",
  provenanceValid:"Source provenance valid",
  temporalContextValid:"Evidence available at evaluation",
  sourceCoverageComplete:"Declared source coverage complete",
  evidenceFresh:"Evidence and coverage fresh",
  assertionsAgree:"Effective assertions agree",
  expectedStatusSupported:"Expected recorded status supported",
};

export function EvidenceInspection({group}:{group:MedicationReconciliationGroup}) {
  const inspection=group.evidenceInspection;
  const sourceLabels=new Map(group.assertions.map(item=>[item.source.id,item.source.displayName]));
  return <details className={styles.inspection} data-evidence-inspection>
    <summary>Inspect medication-specific coverage and timing</summary>
    <p>{inspection.coverageBasis==="DECLARED"?
      "Coverage is evaluated against this medication’s declared source, scope and time requirements.":
      "Coverage requirements are inferred for contributing sources only; no clinical lookback policy is established."}</p>
    {inspection.currentConflict && <p>Effective source assertions disagree at evaluation.</p>}
    {inspection.historicalConflict && <p>Earlier overlapping reports disagree. Their historical discrepancy is retained.</p>}
    {inspection.coverageChecks.length===0 ? <p>No coverage requirement could be evaluated.</p>:
      <ul className={styles.inspectionList}>
        {inspection.coverageChecks.map((check,index)=><li key={check.sourceId+":"+check.scope+":"+index}>
          <strong>{sourceLabels.get(check.sourceId)??check.sourceId}</strong> · {label(check.scope)} · <b>{label(check.state)}</b>
          <p>Required window: {check.periodStart} → {check.periodEnd}</p>
          {check.reasons.map(reason=><p key={reason}>{reason}</p>)}
          {check.records.length===0 ? <p>No matching source/scope records.</p>:
            <details><summary>{check.records.length} source coverage record(s)</summary>
              <ul>{check.records.map(record=><li key={record.id}>
                <code>{record.id}</code> · {label(record.completeness)}
                <p>Window: {record.periodStart} → {record.periodEnd}</p>
                <p>Queried: {record.queriedAt}</p>
                {record.limitations.length>0 && <ul>{record.limitations.map((limit,i)=><li key={i}>{limit}</li>)}</ul>}
              </li>)}</ul>
            </details>}
        </li>)}
      </ul>}
    <p>Missing coverage never establishes a stopped medication or confirms adherence.</p>
  </details>;
}

export function StoredProofInspection({proof}:{proof:ClaimProof}) {
  return <details className={styles.inspection} data-proof-inspection>
    <summary>Inspect stored proof checks and citations</summary>
    <ul className={styles.inspectionList}>{(Object.keys(proofCheckLabels) as Array<keyof ClaimProof["checks"]>).map(key=>
      <li key={key}>{proofCheckLabels[key]}: <strong>{proof.checks[key]?"Passed":"Not established"}</strong></li>)}</ul>
    <p>Assertion references:</p>
    <ul>{proof.evidenceSources.map(source=><li key={source.assertionId}>
      <a href={"#"+source.assertionId}>{source.assertionId}</a> · {source.sourceDisplayName} · {source.assertedStatus}
    </li>)}</ul>
    <p>A stored proof is an immutable evaluation of supplied evidence, not a prescribing recommendation.</p>
  </details>;
}
