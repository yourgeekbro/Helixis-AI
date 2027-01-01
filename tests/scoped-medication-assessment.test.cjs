const test=require("node:test");
const assert=require("node:assert/strict");
const {reconcileMedicationEvidence,isStoredClaimSupportCurrent}=require("../.test-dist/lib/domain/clinical/reconciliation.js");
const {proveMedicationStatusClaim}=require("../.test-dist/lib/domain/clinical/claim-proof.js");
const asOf="2026-12-29T12:00:00.000Z",start="2026-12-01T00:00:00.000Z",recorded="2026-12-28T12:00:00.000Z",old="2026-10-01T00:00:00.000Z";
const policy={asOf,staleAfterMs:30*86400000};
const a=(id,display,sourceId,status="ACTIVE",temporal={})=>({id,medication:{display},assertedStatus:status,
  temporal:{effectiveFrom:start,effectiveTo:null,recordedAt:recorded,...temporal},
  source:{id:sourceId,kind:"EHR_MEDICATION_LIST",displayName:"Fabricated "+sourceId,sourceRecordId:id,
    capturedAt:temporal.recordedAt??recorded}});
const c=(id,sourceId,overrides={})=>({id,sourceId,scope:"MEDICATION_HISTORY",periodStart:start,periodEnd:asOf,
  completeness:"COMPLETE",queriedAt:asOf,limitations:[],...overrides});
const plan=(display,sourceIds,scope="MEDICATION_HISTORY",periodStart=start,periodEnd=asOf)=>
  ({medication:{display},requirements:[{sourceIds,scope,periodStart,periodEnd}]});
const run=(assertions,coverage,coveragePlans)=>reconcileMedicationEvidence({assertions,coverage,policy,...(coveragePlans!==undefined?{coveragePlans}: {})});
const get=(result,display)=>result.groups.find(g=>g.medication.display===display);

test("distinct medications have independent source, scope and time-window coverage",()=>{
  const assertions=[a("a","Fabricated A","source-a"),a("b","Fabricated B","source-b")];
  const coverage=[c("ca","source-a"),c("cb","source-b",{completeness:"PARTIAL",limitations:["Fabricated gap"]})];
  const before=JSON.stringify({assertions,coverage});
  const result=run(assertions,coverage,[plan("Fabricated A",["source-a"]),plan("Fabricated B",["source-b"])]);
  assert.equal(get(result,"Fabricated A").assessment.state,"SUPPORTED");
  assert.equal(get(result,"Fabricated B").assessment.state,"PARTIAL");
  assert.deepEqual(get(result,"Fabricated A").evidenceInspection.coverageChecks.flatMap(x=>x.records.map(r=>r.id)),["ca"]);
  assert.deepEqual(get(result,"Fabricated B").evidenceInspection.coverageChecks.flatMap(x=>x.records.map(r=>r.id)),["cb"]);
  assert.equal(JSON.stringify({assertions,coverage}),before);
  const inferred=run(assertions,coverage);
  assert.equal(get(inferred,"Fabricated A").assessment.state,"SUPPORTED");
  assert.equal(get(inferred,"Fabricated B").assessment.state,"PARTIAL");
  assert.equal(get(inferred,"Fabricated B").evidenceInspection.coverageBasis,"INFERRED");
});

test("unrelated complete records cannot prove coverage of a missing source",()=>{
  const assertions=[a("a","Fabricated A","source-a"),a("b","Fabricated A","source-b")];
  const coverage=[c("ca","source-a"),c("other","unrelated")];
  const r=run(assertions,coverage,[plan("Fabricated A",["source-a","source-b"])]);
  assert.equal(r.groups[0].assessment.state,"PARTIAL");
  assert.deepEqual(r.groups[0].evidenceInspection.coverageChecks.map(q=>q.state),["COMPLETE","MISSING"]);
  const absentPlan=run(assertions,coverage,[plan("Fabricated A",["source-a"])]);
  assert.equal(absentPlan.groups[0].assessment.state,"PARTIAL");
  assert.equal(absentPlan.groups[0].evidenceInspection.coverageChecks[1].state,"UNDECLARED");
  assert.equal(run(assertions,coverage,[]).groups[0].assessment.state,"PARTIAL");
});

test("shared source is assessed against different medication-specific declared scopes",()=>{
  const assertions=[a("a","Fabricated A","shared"),a("b","Fabricated B","shared")];
  const coverage=[c("history","shared"),c("dispense","shared",{scope:"DISPENSES",completeness:"UNAVAILABLE",limitations:["No records available"]})];
  const r=run(assertions,coverage,[plan("Fabricated A",["shared"]),plan("Fabricated B",["shared"],"DISPENSES")]);
  assert.equal(get(r,"Fabricated A").assessment.state,"SUPPORTED");
  assert.equal(get(r,"Fabricated B").assessment.state,"PARTIAL");
  assert.equal(get(r,"Fabricated B").evidenceInspection.coverageChecks[0].state,"UNAVAILABLE");
});

test("wrong coverage scope, shortened window, future query and stale query fail conservatively",()=>{
  const assertions=[a("a","Fabricated A","s")];
  for(const [records,expected] of [
    [[c("wrong","s",{scope:"PRESCRIPTIONS"})],"MISSING"],
    [[c("window","s",{periodEnd:"2026-12-20T00:00:00.000Z"})],"OUTSIDE_PERIOD"],
    [[c("future","s",{queriedAt:"2026-12-30T00:00:00.000Z"})],"INVALID"],
    [[c("early","s",{queriedAt:recorded})],"INVALID"],
    [[c("a","s",{periodEnd:"2026-12-20T00:00:00.000Z"}),c("b","s",{periodStart:"2026-12-20T00:00:00.000Z"})],"OUTSIDE_PERIOD"]
  ]){
    const r=run(assertions,records,[plan("Fabricated A",["s"])]);
    assert.equal(r.groups[0].assessment.state,"PARTIAL");
    assert.equal(r.groups[0].evidenceInspection.coverageChecks[0].state,expected);
  }
  const historicCurrent=[a("a","Fabricated A","s","ACTIVE",{effectiveFrom:old})];
  const stale=run(historicCurrent,[c("old","s",{periodStart:old,periodEnd:"2026-10-20T00:00:00.000Z",queriedAt:"2026-10-20T00:00:00.000Z"})],
    [plan("Fabricated A",["s"],"MEDICATION_HISTORY",old,"2026-10-20T00:00:00.000Z")]);
  assert.equal(stale.groups[0].assessment.state,"STALE");
  assert.equal(stale.groups[0].evidenceInspection.coverageChecks[0].state,"STALE");
  const freshOldWindow=run(historicCurrent,[c("old","s",{periodStart:old,periodEnd:"2026-10-20T00:00:00.000Z"})],
    [plan("Fabricated A",["s"],"MEDICATION_HISTORY",old,"2026-10-20T00:00:00.000Z")]);
  assert.equal(freshOldWindow.groups[0].evidenceInspection.coverageChecks[0].state,"STALE");
  const unrelatedWindow=run(assertions,[c("old","s",{periodStart:old,periodEnd:"2026-10-20T00:00:00.000Z"})],
    [plan("Fabricated A",["s"],"MEDICATION_HISTORY",old,"2026-10-20T00:00:00.000Z")]);
  assert.equal(unrelatedWindow.groups[0].assessment.state,"PARTIAL");
  assert.equal(unrelatedWindow.groups[0].evidenceInspection.coverageChecks[0].state,"OUTSIDE_PERIOD");
});

test("conflicting current coverage records do not silently support a claim",()=>{
  const assertions=[a("a","Fabricated A","s")];
  const coverage=[c("complete","s"),c("partial","s",{completeness:"PARTIAL",limitations:["Missing source records"]})];
  const p=plan("Fabricated A",["s"]);
  const r=run(assertions,coverage,[p]);
  assert.equal(r.groups[0].assessment.state,"PARTIAL");
  assert.equal(r.groups[0].evidenceInspection.coverageChecks[0].state,"CONFLICTING");
  const oldProof=proveMedicationStatusClaim({claim:{id:"claim",medication:p.medication,expectedStatus:"ACTIVE",asOf,evidenceAssertionIds:["a"],coverageRequirements:p.requirements},
    assertions,coverage,policy:{evaluatedAt:asOf,staleAfterMs:policy.staleAfterMs}});
  assert.equal(oldProof.status,"PROVEN");
  assert.equal(isStoredClaimSupportCurrent(oldProof,r),false);
  const good=run(assertions,[coverage[0]],[p]);
  assert.equal(isStoredClaimSupportCurrent(oldProof,good),true);
  const changed=run([{...assertions[0],source:{...assertions[0].source,sourceRecordId:"changed"}}],[coverage[0]],[p]);
  assert.equal(changed.groups[0].assessment.state,"SUPPORTED");
  assert.equal(isStoredClaimSupportCurrent(oldProof,changed),false);
});

test("one stale contributing current assertion is not hidden by a recent agreeing assertion",()=>{
  const assertions=[a("a","Fabricated A","old","ACTIVE",{effectiveFrom:old,recordedAt:old}),a("b","Fabricated A","new")];
  const coverage=[c("old","old",{periodStart:old}),c("new","new")];
  const r=run(assertions,coverage,[plan("Fabricated A",["old","new"])]);
  assert.equal(r.groups[0].assessment.state,"STALE");
  assert.equal(r.groups[0].evidenceInspection.assertionChecks.find(a=>a.assertionId==="a").stale,true);
});

test("current unknown, future-recorded, invalid and expired assertions never establish status",()=>{
  const good=a("a","Fabricated A","s"),full=[c("complete","s")];
  const unknown=a("unknown","Fabricated A","s","UNKNOWN");
  const future=a("future","Fabricated A","s","STOPPED",{recordedAt:"2026-12-30T12:00:00.000Z"});
  const expired=a("expired","Fabricated A","s","STOPPED",{effectiveTo:"2026-12-05T00:00:00.000Z"});
  const invalid=a("invalid","Fabricated A","s","ACTIVE",{effectiveFrom:"invalid"});
  for(const extra of [unknown,future,invalid]) {
    const r=run([good,extra],full);
    assert.equal(r.groups[0].assessment.state,"PARTIAL");
    assert.equal(r.groups[0].assessment.signals.conflict,false);
  }
  const r=run([expired],full);
  assert.equal(r.groups[0].assessment.state,"PARTIAL");
  assert.equal(r.groups[0].evidenceInspection.assertionChecks[0].disposition,"HISTORICAL");
  const planned=a("planned","Fabricated A","s","STOPPED",{effectiveFrom:"2027-01-01T00:00:00.000Z"});
  const current=run([good,planned],full);
  assert.equal(current.groups[0].assessment.state,"SUPPORTED");
  assert.equal(current.groups[0].evidenceInspection.assertionChecks.find(c=>c.assertionId==="planned").disposition,"FUTURE_EFFECTIVE");
});

test("historical overlaps remain visible without implying present disagreement",()=>{
  const historical=a("historic","Fabricated A","s","STOPPED",{effectiveTo:"2026-12-15T00:00:00.000Z"});
  const current=a("current","Fabricated A","s","ACTIVE");
  const r=run([historical,current],[c("complete","s")]);
  assert.equal(r.groups[0].assessment.state,"CONFLICTED");
  assert.equal(r.groups[0].evidenceInspection.currentConflict,false);
  assert.equal(r.groups[0].evidenceInspection.historicalConflict,true);
  assert.equal(r.groups[0].assertions.length,2);
  assert.throws(()=>run([current,current],[c("complete","s")]),/Duplicate assertion identifiers/);
});
