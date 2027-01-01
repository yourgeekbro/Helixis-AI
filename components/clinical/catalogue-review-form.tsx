"use client";
import {useState,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import type {ClaimProof} from "../../lib/domain/clinical/claim-proof";
import type {CatalogueReviewEntry,CatalogueReviewOutcome,CatalogueReviewRationale} from "../../lib/server/clinical/synthetic-catalogue-review";
import type {MedicationStatusAssertion} from "../../lib/domain/clinical/medication";

export function CatalogueReviewForm({tenantId,facilityId,subjectRef,proofId,proof,requestId,latest}:{
  tenantId:string;facilityId:string;subjectRef:string;proofId:string;proof:ClaimProof;requestId:string;latest:CatalogueReviewEntry|null;
}) {
  const router=useRouter();
  const [outcome,setOutcome]=useState<CatalogueReviewOutcome>("ACKNOWLEDGED");
  const [reason,setReason]=useState<CatalogueReviewRationale>("REVIEW_COMPLETED");
  const [citation,setCitation]=useState(proof.evidenceSources[0]?.assertionId??"");
  const original=proof.evidenceSources.find(item=>item.assertionId===citation);
  const statuses:MedicationStatusAssertion[]=["ACTIVE","STOPPED","ON_HOLD","UNKNOWN"];
  const proposedOptions=statuses.filter(status=>status!==original?.assertedStatus);
  const [proposed,setProposed]=useState<MedicationStatusAssertion>("UNKNOWN");
  const proposedStatus=proposedOptions.includes(proposed)?proposed:proposedOptions[0];
  const [pending,setPending]=useState(false),[done,setDone]=useState(false),[message,setMessage]=useState("");
  function chooseOutcome(value:CatalogueReviewOutcome) {
    setOutcome(value);
    setReason(value==="ACKNOWLEDGED"?"REVIEW_COMPLETED":value==="CORRECTION_PROPOSED"?"SOURCE_ASSERTION_DISPUTED":"CONFLICTING_SOURCES");
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(pending||done)return;
    const correction=outcome==="CORRECTION_PROPOSED";
    const body={facilityId,subjectRef,proofId,requestId,supersedesRequestId:latest?.requestId??null,
      outcome,rationaleCode:reason,correctionAssertionId:correction?citation:null,proposedStatus:correction?proposedStatus:null};
    setPending(true);setMessage("");
    try{
      const response=await fetch("/api/clinical/"+encodeURIComponent(tenantId)+"/catalogue-review",
        {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
      const result=await response.json();
      if(response.ok&&["CREATED","REPLAYED"].includes(result.result)){
        setDone(true);setMessage("Synthetic catalogue assessment recorded.");router.refresh();
      }else if(response.status===409){setDone(true);setMessage("Assessment changed. Refresh to review the latest version.");router.refresh();}
      else if(response.status===429)setMessage("Too many review requests. Wait before retrying the same request.");
      else if(result.result==="STEP_UP_REQUIRED")setMessage("Recent MFA is required. Reauthenticate before recording an assessment.");
      else setMessage("Assessment not recorded. Check authorization and the selected evidence.");
    }catch{setMessage("Assessment outcome unavailable. Retry the same request to avoid duplicates.");}
    finally{setPending(false);}
  }
  return <form className="synthetic-evidence-group" data-catalogue-review-form={proofId} onSubmit={submit}>
    <h3>{latest?"Supersede your synthetic assessment":"Record a synthetic claim assessment"}</h3>
    <p>{proof.statement}</p>
    {latest&&<p>Revision {latest.reviewSequence} · {latest.outcome.replaceAll("_"," ")} · {latest.recordedAt}. Earlier assessments remain in the audit history.</p>}
    <p>Assess the supplied evidence only. A correction is a proposal, not a modification of the source evidence, medication order or clinical truth.</p>
    <label>Review outcome <select value={outcome} disabled={pending||done} onChange={e=>chooseOutcome(e.target.value as CatalogueReviewOutcome)}>
      <option value="ACKNOWLEDGED">Acknowledge evidence review</option>
      <option value="DEFERRED">Defer assessment</option>
      <option value="CORRECTION_PROPOSED">Propose a source-status correction</option>
      <option value="ESCALATED">Flag for further clinical review</option>
    </select></label>
    <label>Reason <select value={reason} disabled={pending||done} onChange={e=>setReason(e.target.value as CatalogueReviewRationale)}>
      {outcome==="CORRECTION_PROPOSED"?<option value="SOURCE_ASSERTION_DISPUTED">Source assertion disputed</option>:<>
        {outcome==="ACKNOWLEDGED"&&<option value="REVIEW_COMPLETED">Evidence inspection completed</option>}
        <option value="CONFLICTING_SOURCES">Conflicting source evidence</option>
        <option value="INCOMPLETE_COVERAGE">Incomplete source coverage</option>
        <option value="STALE_EVIDENCE">Stale evidence</option>
        <option value="PROVENANCE_CONCERN">Provenance concern</option>
      </>}
    </select></label>
    {outcome==="CORRECTION_PROPOSED"&&<>
      <label>Assertion under review <select value={citation} disabled={pending||done} onChange={e=>setCitation(e.target.value)}>
        {proof.evidenceSources.map(item=><option key={item.assertionId} value={item.assertionId}>{item.sourceDisplayName} · {item.assertedStatus} · {item.assertionId}</option>)}
      </select></label>
      <label>Proposed recorded status <select value={proposedStatus} disabled={pending||done} onChange={e=>setProposed(e.target.value as MedicationStatusAssertion)}>
        {proposedOptions.map(status=><option key={status} value={status}>{status}</option>)}
      </select></label>
    </>}
    <button className="portal-button" type="submit" disabled={pending||done}>{pending?"Recording…":latest?"Record superseding assessment":"Record claim assessment"}</button>
    {message&&<p role="status">{message}</p>}
  </form>;
}
