import type {CatalogueReviewEntry,CatalogueReviewSummary} from "../../lib/server/clinical/synthetic-catalogue-review";

const label=(value:string)=>value.replaceAll("_"," ");
export function CatalogueReviewHistory({history,summary}:{history:CatalogueReviewEntry[];summary:CatalogueReviewSummary[]|null}){
  return <>
    {summary&&<section aria-label="Current reviewer assessments">
      <h3>Current reviewer assessments by claim</h3>
      {summary.length===0?<p>No reviewer assessments recorded.</p>:
        <ul>{summary.map(item=><li key={item.proofId}>
          <code>{item.proofId}</code> · {item.reviewerCount} reviewer(s)
          {item.disagreement&&<strong> · Reviewers disagree</strong>}
          {item.escalated&&<strong> · Flagged for further review</strong>}
          {item.correctionProposed&&<strong> · Correction proposed</strong>}
        </li>)}</ul>}
    </section>}
    <h3>Immutable assessment history</h3>
    {history.length===0?<p>No synthetic claim assessments recorded.</p>:
      <ul>{history.slice(0,50).map(entry=><li key={entry.requestId}>
        <p>{entry.actorDisplayName} · <code>{entry.proofId}</code> · Revision {entry.reviewSequence} · {label(entry.outcome)} · {label(entry.rationaleCode)} · {entry.recordedAt}</p>
        <p>Assessment <code>{entry.requestId}</code></p>
        {entry.supersedesRequestId&&<p>Supersedes <code>{entry.supersedesRequestId}</code></p>}
        {entry.correctionAssertionId&&<p>Proposed recorded status: {entry.proposedStatus} for <a href={"#"+entry.correctionAssertionId}>{entry.correctionAssertionId}</a>. Original source evidence unchanged.</p>}
      </li>)}</ul>}
    {history.length>50&&<p>Showing the latest 50 assessments.</p>}
    <p>No assessment or disagreement establishes a clinical resolution or changes the immutable evidence.</p>
  </>;
}
