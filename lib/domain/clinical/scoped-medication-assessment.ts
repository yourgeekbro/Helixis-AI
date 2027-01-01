import {
  validateCoverageRecord, validateMedicationAssertion,
  type AssessmentPolicy, type CoverageRecord, type EvidenceAssessment, type MedicationAssertion,
} from "./medication";
import type { CoverageRequirement } from "./claim-proof";

export type CoverageCheckState =
  | "COMPLETE" | "PARTIAL" | "UNAVAILABLE" | "NOT_QUERIED" | "MISSING"
  | "OUTSIDE_PERIOD" | "STALE" | "CONFLICTING" | "UNDECLARED" | "INVALID";

export interface MedicationCoverageCheck {
  sourceId: string;
  scope: CoverageRecord["scope"];
  periodStart: string;
  periodEnd: string;
  state: CoverageCheckState;
  /** Only records from this exact source and scope. Not a claim of clinical truth. */
  records: CoverageRecord[];
  reasons: string[];
}

export type AssertionDisposition = "CURRENT" | "HISTORICAL" | "FUTURE_EFFECTIVE" | "NOT_AVAILABLE_AS_OF" | "INVALID";
export interface MedicationAssertionCheck {
  assertionId: string;
  disposition: AssertionDisposition;
  stale: boolean;
}

export interface ScopedMedicationAssessment {
  assessment: EvidenceAssessment;
  coverageChecks: MedicationCoverageCheck[];
  assertionChecks: MedicationAssertionCheck[];
  coverageBasis: "DECLARED" | "INFERRED";
  currentConflict: boolean;
  historicalConflict: boolean;
}

const time = (value:string)=>Date.parse(value);
const compare = (a:string,b:string)=>a<b?-1:a>b?1:0;
const scopes=new Set(["MEDICATION_HISTORY","PRESCRIPTIONS","DISPENSES","ADMINISTRATIONS"]);

function inspectAssertion(a:MedicationAssertion,asOf:number,freshness:number):MedicationAssertionCheck {
  let disposition:AssertionDisposition;
  if (validateMedicationAssertion(a).length) disposition="INVALID";
  else if (time(a.temporal.recordedAt)>asOf || time(a.source.capturedAt)>asOf) disposition="NOT_AVAILABLE_AS_OF";
  else if (time(a.temporal.effectiveFrom)>asOf) disposition="FUTURE_EFFECTIVE";
  else if (a.temporal.effectiveTo!==null && time(a.temporal.effectiveTo)<=asOf) disposition="HISTORICAL";
  else disposition="CURRENT";
  return {assertionId:a.id,disposition,stale:disposition==="CURRENT" && asOf-time(a.temporal.recordedAt)>freshness};
}

function assessRequirement(
  sourceId:string, req:CoverageRequirement, coverage:CoverageRecord[], asOf:number, freshness:number,
  undeclared=false, currentEffectiveStarts:number[]=[],
):MedicationCoverageCheck {
  const start=time(req.periodStart),end=time(req.periodEnd);
  const records=coverage.filter(c=>c.sourceId===sourceId&&c.scope===req.scope)
    .sort((a,b)=>compare(a.id,b.id));
  const result=(state:CoverageCheckState,reason:string):MedicationCoverageCheck=>({
    sourceId,scope:req.scope,periodStart:req.periodStart,periodEnd:req.periodEnd,state,records,reasons:[reason],
  });
  if(undeclared) return result("UNDECLARED","No explicit coverage requirement was declared for this contributing source.");
  if(!sourceId.trim()||!scopes.has(req.scope)||!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end>asOf)
    return result("INVALID","Required source, scope or time interval is invalid for the evaluation.");
  if(currentEffectiveStarts.some(effectiveFrom=>effectiveFrom>=end))
    return result("OUTSIDE_PERIOD","The declared window does not reach an effective current assertion from this source.");
  if(!records.length) return result("MISSING","No coverage record exists for the required source and scope.");
  // Do not combine disjoint windows or borrow coverage from another source or
  // scope. Queries cannot attest to a required interval ending after the query.
  const full=records.filter(c=>!validateCoverageRecord(c).length && time(c.periodStart)<=start&&time(c.periodEnd)>=end);
  if(!full.length) return result("OUTSIDE_PERIOD","No valid record covers the entire required interval.");
  const known=full.filter(c=>time(c.queriedAt)<=asOf && time(c.queriedAt)>=end);
  if(!known.length) return result("INVALID","No full-window query was available at evaluation or reached the required end time.");
  const fresh=known.filter(c=>asOf-time(c.queriedAt)<=freshness);
  const complete=fresh.some(c=>c.completeness==="COMPLETE");
  const incomplete=fresh.some(c=>c.completeness!=="COMPLETE");
  if(complete&&incomplete) return result("CONFLICTING","Current coverage records disagree about completeness; verify the discrepancy.");
  if(complete && asOf-end>freshness) return result("STALE","The source query is fresh but its required coverage window ends outside the freshness interval.");
  if(complete) return result("COMPLETE","A current full-window record explicitly marks this source and scope complete.");
  if(fresh.length) {
    if(fresh.some(c=>c.completeness==="PARTIAL")) return result("PARTIAL","The required interval has partial source coverage.");
    if(fresh.some(c=>c.completeness==="UNAVAILABLE")) return result("UNAVAILABLE","The required source was unavailable.");
    return result("NOT_QUERIED","The required source was not queried.");
  }
  if(known.some(c=>c.completeness==="COMPLETE")) return result("STALE","Complete coverage exists, but its query is outside the freshness window.");
  return result("PARTIAL","Only old or incomplete full-window coverage records exist.");
}

/** A narrow, conservative reconciliation view. Explicit plans are scoped to
 * one medication identity by the caller; otherwise infer only a source-specific
 * history interval to the evaluation time, never case-wide completeness. */
export function assessScopedMedicationEvidence(args:{
  assertions:MedicationAssertion[];
  coverage:CoverageRecord[];
  requirements?:CoverageRequirement[];
  policy:AssessmentPolicy;
}):ScopedMedicationAssessment {
  const {assertions,coverage,requirements,policy}=args;
  const asOf=time(policy.asOf);
  if(!Number.isFinite(asOf)||!Number.isFinite(policy.staleAfterMs)||policy.staleAfterMs<0)
    throw Error("Invalid evidence assessment policy.");
  const assertionChecks=assertions.map(a=>inspectAssertion(a,asOf,policy.staleAfterMs));
  const checksById=new Map(assertionChecks.map(c=>[c.assertionId,c]));
  const current=assertions.filter(a=>checksById.get(a.id)?.disposition==="CURRENT");
  const historical=assertions.filter(a=>checksById.get(a.id)?.disposition==="CURRENT"||
    checksById.get(a.id)?.disposition==="HISTORICAL");
  const known=historical.filter(a=>a.assertedStatus!=="UNKNOWN");
  const overlaps=(a:MedicationAssertion,b:MedicationAssertion)=>{
    const start=Math.max(time(a.temporal.effectiveFrom),time(b.temporal.effectiveFrom));
    const end=Math.min(a.temporal.effectiveTo===null?Infinity:time(a.temporal.effectiveTo),
      b.temporal.effectiveTo===null?Infinity:time(b.temporal.effectiveTo));
    return start<end && start<=asOf;
  };
  const currentConflict=new Set(current.filter(a=>a.assertedStatus!=="UNKNOWN").map(a=>a.assertedStatus)).size>1;
  const historicalConflict=known.some((a,i)=>known.slice(i+1).some(b=>
    a.assertedStatus!==b.assertedStatus&&overlaps(a,b)&&
    (checksById.get(a.id)?.disposition==="HISTORICAL"||checksById.get(b.id)?.disposition==="HISTORICAL")));
  const contributingSources=[...new Set(historical.map(a=>a.source.id))].sort(compare);
  const coverageChecks:MedicationCoverageCheck[]=[];
  const seen=new Set<string>();
  function append(sourceId:string,req:CoverageRequirement,undeclared=false) {
    const key=JSON.stringify([sourceId,req.scope,req.periodStart,req.periodEnd]);
    if(seen.has(key)) return;
    seen.add(key);
    coverageChecks.push(assessRequirement(sourceId,req,coverage,asOf,policy.staleAfterMs,undeclared,
      current.filter(a=>a.source.id===sourceId).map(a=>time(a.temporal.effectiveFrom))));
  }
  function inferred(sourceId:string):CoverageRequirement {
    const earliest=Math.min(asOf-1,...historical.filter(a=>a.source.id===sourceId).map(a=>time(a.temporal.effectiveFrom)));
    return {sourceIds:[sourceId],scope:"MEDICATION_HISTORY",periodStart:new Date(earliest).toISOString(),periodEnd:policy.asOf};
  }
  if(requirements!==undefined) {
    for(const req of requirements) {
      if(!req.sourceIds.length||new Set(req.sourceIds).size!==req.sourceIds.length) throw Error("Declared coverage requirement needs unique sources.");
      for(const id of req.sourceIds) append(id,req);
    }
    const declared=new Set(requirements.flatMap(r=>r.sourceIds));
    for(const id of contributingSources) if(!declared.has(id)) append(id,inferred(id),true);
  } else for(const id of contributingSources) append(id,inferred(id));

  const conflict=currentConflict||historicalConflict;
  const incompleteCoverage=!coverageChecks.length||coverageChecks.some(c=>c.state!=="COMPLETE"&&c.state!=="STALE");
  const stale=(!current.length)||assertionChecks.some(c=>c.stale)||coverageChecks.some(c=>c.state==="STALE");
  const invalid=assertionChecks.some(c=>c.disposition==="INVALID"||c.disposition==="NOT_AVAILABLE_AS_OF");
  const unknown=current.some(a=>a.assertedStatus==="UNKNOWN");
  const reasons:string[]=[];
  if(currentConflict) reasons.push("Effective source assertions disagree at the evaluation time.");
  if(historicalConflict) reasons.push("Earlier overlapping source assertions disagree; the historical discrepancy remains visible.");
  if(incompleteCoverage) reasons.push("Required medication-specific source, scope or time-window coverage is missing, incomplete or uncertain.");
  if(stale) reasons.push("One or more required coverage queries or current source assertions are outside the freshness window, or none are current.");
  if(invalid) reasons.push("Some source records are invalid or were not available at evaluation; they cannot support a current status.");
  if(unknown) reasons.push("At least one effective source assertion has an unknown status.");
  if(!current.length) reasons.push("No source assertion is effective at the evaluation time; absence does not establish a stopped medication.");
  const state:EvidenceAssessment["state"]=conflict?"CONFLICTED":
    incompleteCoverage||invalid||unknown||!current.length?"PARTIAL":stale?"STALE":"SUPPORTED";
  if(!reasons.length) reasons.push("Available effective assertions agree and each evaluated source requirement is current and complete.");
  return {
    assessment:{state,signals:{conflict,incompleteCoverage,stale},assertionCount:assertions.length,evaluatedAt:policy.asOf,reasons},
    coverageChecks,assertionChecks,coverageBasis:requirements===undefined?"INFERRED":"DECLARED",
    currentConflict,historicalConflict,
  };
}
