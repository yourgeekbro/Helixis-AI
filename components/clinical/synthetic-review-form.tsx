"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function SyntheticReviewForm({tenantId,facilityId,subjectRef,requestId}:{
  tenantId:string;facilityId:string;subjectRef:string;requestId:string;
}) {
  const router=useRouter();
  const [outcome,setOutcome]=useState("ACKNOWLEDGED");
  const [rationaleCode,setRationaleCode]=useState("CONFLICTING_SOURCES");
  const [pending,setPending]=useState(false);
  const [message,setMessage]=useState("");
  const [finished,setFinished]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || finished) return;
    setPending(true);setMessage("");
    try {
      const response=await fetch("/api/clinical/"+encodeURIComponent(tenantId)+"/synthetic-review",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({facilityId,subjectRef,requestId,outcome,rationaleCode}),
        cache:"no-store",
      });
      const data=await response.json();
      if (response.ok && (data.result==="CREATED" || data.result==="REPLAYED")) {
        setFinished(true);setMessage("Synthetic evidence review recorded.");router.refresh();
      } else if (response.status===409) {
        setFinished(true);setMessage("This reviewer already has a recorded assessment or the request conflicts. Refresh to see the current state.");router.refresh();
      } else if (response.status===429) setMessage("Too many review requests. Wait before retrying the same request.");
      else if (data.result==="STEP_UP_REQUIRED") setMessage("Recent MFA is required. Reauthenticate through an approved provider before retrying.");
      else setMessage("Review not recorded. Check authorization and retry if appropriate.");
    } catch {setMessage("Review outcome unavailable. Retry the same request to avoid duplicate records.");}
    finally {setPending(false);}
  }
  return <form className="synthetic-evidence-group" onSubmit={submit}>
    <h3>Record a synthetic evidence assessment</h3>
    <p>This acknowledges or defers review of the published evidence, not the medication claim. One immutable assessment per reviewer; do not enter patient information.</p>
    <label>Review outcome <select value={outcome} disabled={pending||finished} onChange={e=>setOutcome(e.target.value)}>
      <option value="ACKNOWLEDGED">Acknowledge evidence assessment</option><option value="DEFERRED">Defer assessment</option>
    </select></label>
    <label>Reason <select value={rationaleCode} disabled={pending||finished} onChange={e=>setRationaleCode(e.target.value)}>
      <option value="CONFLICTING_SOURCES">Conflicting source evidence</option><option value="INCOMPLETE_COVERAGE">Incomplete source coverage</option>
    </select></label>
    <button className="portal-button" type="submit" disabled={pending||finished}>{pending?"Recording…":"Record review"}</button>
    {message && <p role="status">{message}</p>}
  </form>;
}
