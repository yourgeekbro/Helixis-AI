/**
 * Deterministic narrative/structured comparison. No source is edited or ranked.
 */
import {
 type AssertionCertainty, type AssertionEffectiveTime, type AssertionExperiencer,
 type AssertionPolarity, type NarrativeClinicalAssertion, type NarrativeConcept,
 validateNarrativeClinicalAssertion,
} from "./narrative-assertion";

export interface StructuredClinicalAssertion {
 id: string; subjectRef: string; concept: NarrativeConcept;
 polarity: AssertionPolarity; certainty: AssertionCertainty; experiencer: AssertionExperiencer;
 effectiveTime: AssertionEffectiveTime; sourceRef: string; sourceVersion?: string;
}
export type ReconciliationStatus = "AGREEMENT" | "CONFLICTED" | "NARRATIVE_ONLY" | "STRUCTURED_ONLY" | "INCOMPARABLE";
export interface NarrativeStructuredReconciliationGroup {
 key: string; status: ReconciliationStatus; narrativeAssertionIds: string[];
 structuredAssertionIds: string[]; reasons: string[];
}
export interface NarrativeStructuredReconciliationResult {
 groups: NarrativeStructuredReconciliationGroup[];
 preservedNarrativeAssertions: NarrativeClinicalAssertion[];
 preservedStructuredAssertions: StructuredClinicalAssertion[];
 issues: Array<{ assertionId: string; source: "NARRATIVE" | "STRUCTURED"; code: string }>;
}
function conceptKey(c: NarrativeConcept): string | null {
 if (c.system && c.code) return "code:" + c.system.trim() + "|" + c.code.trim();
 const display = c.display.trim().replace(/\s+/g, " ").toLowerCase();
 return display ? "display:" + c.domain + "|" + display : null;
}
function identityKey(x: {subjectRef:string;concept:NarrativeConcept;experiencer:AssertionExperiencer}): string | null {
 const concept = conceptKey(x.concept);
 return concept ? x.subjectRef.trim() + "|" + concept + "|" + x.experiencer : null;
}
function bounds(t: AssertionEffectiveTime): {start:number;end:number} | null {
 if (t.kind === "UNKNOWN") return null;
 if (t.kind === "POINT") {
  const p = Date.parse(t.value);
  if (!Number.isFinite(p) || t.precision === "UNKNOWN") return null;
  if (t.precision === "INSTANT") return {start:p,end:p};
  const d = new Date(p), year = d.getUTCFullYear(), month = d.getUTCMonth(), day = d.getUTCDate();
  const start = t.precision === "YEAR" ? Date.UTC(year,0,1)
   : t.precision === "MONTH" ? Date.UTC(year,month,1) : Date.UTC(year,month,day);
  const next = t.precision === "YEAR" ? Date.UTC(year+1,0,1)
   : t.precision === "MONTH" ? Date.UTC(year,month+1,1) : Date.UTC(year,month,day+1);
  return {start,end:next-1};
 }
 const start = Date.parse(t.start), end = t.end === null ? Number.POSITIVE_INFINITY : Date.parse(t.end);
 return Number.isFinite(start) && (t.end === null || Number.isFinite(end)) ? {start,end} : null;
}
function temporalOverlap(a: AssertionEffectiveTime,b: AssertionEffectiveTime): boolean | null {
 const x=bounds(a), y=bounds(b);
 if (!x || !y) return null;
 return x.start <= y.end && y.start <= x.end;
}
function validateStructured(x: StructuredClinicalAssertion): string[] {
 const out:string[]=[];
 if (!x.id.trim()) out.push("STRUCTURED_ASSERTION_ID_REQUIRED");
 if (!x.subjectRef.trim()) out.push("STRUCTURED_SUBJECT_REF_REQUIRED");
 if (!x.sourceRef.trim()) out.push("STRUCTURED_SOURCE_REF_REQUIRED");
 if (!x.concept.display.trim()) out.push("STRUCTURED_CONCEPT_DISPLAY_REQUIRED");
 if ((x.concept.code && !x.concept.system)||(x.concept.system && !x.concept.code)) out.push("STRUCTURED_CONCEPT_SYSTEM_AND_CODE_MUST_APPEAR_TOGETHER");
 const t=x.effectiveTime;
 if(t.kind==="POINT"&&!Number.isFinite(Date.parse(t.value))) out.push("STRUCTURED_EFFECTIVE_POINT_TIME_INVALID");
 if(t.kind==="POINT"&&t.precision==="UNKNOWN") out.push("STRUCTURED_KNOWN_TIME_REQUIRES_KNOWN_PRECISION");
 if(t.kind==="INTERVAL"&&t.precision==="UNKNOWN") out.push("STRUCTURED_KNOWN_TIME_REQUIRES_KNOWN_PRECISION");
 if(t.kind==="INTERVAL"){
  const start=Date.parse(t.start),end=t.end===null?null:Date.parse(t.end);
  if(!Number.isFinite(start)) out.push("STRUCTURED_EFFECTIVE_INTERVAL_START_INVALID");
  if(t.end!==null&&!Number.isFinite(end)) out.push("STRUCTURED_EFFECTIVE_INTERVAL_END_INVALID");
  if(Number.isFinite(start)&&end!==null&&Number.isFinite(end)&&end<=start) out.push("STRUCTURED_EFFECTIVE_INTERVAL_END_NOT_AFTER_START");
 }
 return out;
}
function compare(a:NarrativeClinicalAssertion,b:StructuredClinicalAssertion):{status:ReconciliationStatus;reasons:string[]} {
 const overlap=temporalOverlap(a.effectiveTime,b.effectiveTime);
 if(overlap===false) return {status:"INCOMPARABLE",reasons:["EFFECTIVE_TIME_DOES_NOT_OVERLAP"]};
 if(overlap===null) return {status:"INCOMPARABLE",reasons:["EFFECTIVE_TIME_UNKNOWN_OR_UNPARSEABLE"]};
 const reasons:string[]=[];
 if(a.polarity==="UNKNOWN"||b.polarity==="UNKNOWN"||a.certainty==="UNKNOWN"||b.certainty==="UNKNOWN"||a.experiencer==="UNKNOWN"||b.experiencer==="UNKNOWN")
  return {status:"INCOMPARABLE",reasons:[...reasons,"ASSERTION_DIMENSION_UNKNOWN"]};
 if(a.polarity!==b.polarity) reasons.push("POLARITY_DISAGREEMENT");
 if(a.certainty!==b.certainty) reasons.push("CERTAINTY_DISAGREEMENT");
 if(reasons.some(x=>x.endsWith("DISAGREEMENT"))) return {status:"CONFLICTED",reasons};
 return {status:"AGREEMENT",reasons:["POLARITY_CERTAINTY_AND_EFFECTIVE_TIME_COMPATIBLE"]};
}

/**
 * Match by subject + experiencer + exact code-system/code, or exact normalized
 * display/domain when uncoded. No fuzzy matching, terminology inference or precedence.
 */
export function reconcileNarrativeWithStructured(
 narrativeAssertions: readonly NarrativeClinicalAssertion[],
 structuredAssertions: readonly StructuredClinicalAssertion[],
): NarrativeStructuredReconciliationResult {
 const issues:NarrativeStructuredReconciliationResult["issues"]=[];
 const narratives=narrativeAssertions.filter(x=>{const found=validateNarrativeClinicalAssertion(x);found.forEach(code=>issues.push({assertionId:x.id,source:"NARRATIVE",code}));return found.length===0;});
 const structured=structuredAssertions.filter(x=>{const found=validateStructured(x);found.forEach(code=>issues.push({assertionId:x.id,source:"STRUCTURED",code}));return found.length===0;});
 const nmap=new Map<string,NarrativeClinicalAssertion[]>(), smap=new Map<string,StructuredClinicalAssertion[]>();
 for(const x of narratives){const k=identityKey(x);if(k)nmap.set(k,[...(nmap.get(k)??[]),x]);}
 for(const x of structured){const k=identityKey(x);if(k)smap.set(k,[...(smap.get(k)??[]),x]);}
 const keys=[...new Set([...nmap.keys(),...smap.keys()])].sort();
 const groups=keys.map((key):NarrativeStructuredReconciliationGroup=>{
  const ns=nmap.get(key)??[], ss=smap.get(key)??[];
  if(!ns.length)return {key,status:"STRUCTURED_ONLY",narrativeAssertionIds:[],structuredAssertionIds:ss.map(x=>x.id),reasons:["NO_MATCHING_NARRATIVE_ASSERTION"]};
  if(!ss.length)return {key,status:"NARRATIVE_ONLY",narrativeAssertionIds:ns.map(x=>x.id),structuredAssertionIds:[],reasons:["NO_MATCHING_STRUCTURED_ASSERTION"]};
  const comparisons=ns.flatMap(n=>ss.map(s=>compare(n,s)));
  const statuses=new Set(comparisons.map(x=>x.status));
  const status:ReconciliationStatus=statuses.has("CONFLICTED")?"CONFLICTED":statuses.size===1&&statuses.has("AGREEMENT")?"AGREEMENT":"INCOMPARABLE";
  return {key,status,narrativeAssertionIds:ns.map(x=>x.id),structuredAssertionIds:ss.map(x=>x.id),reasons:[...new Set(comparisons.flatMap(x=>x.reasons))].sort()};
 });
 return {groups,preservedNarrativeAssertions:[...narrativeAssertions],preservedStructuredAssertions:[...structuredAssertions],issues};
}
