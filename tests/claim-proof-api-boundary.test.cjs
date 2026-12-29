const test=require("node:test"),assert=require("node:assert/strict");
const {HmacClaimProofCursorCodec,parseClaimProofListQuery}=require("../.test-dist/lib/server/clinical/claim-proof-api-boundary.js");
const now=Date.parse("2026-12-29T12:00:00.000Z"),scope={tenantId:"tenant-a",subjectRef:"subject-a"},cursor={evaluatedAt:"2026-12-29T10:00:00.000Z",proofId:"proof-1"},keys={k1:new Uint8Array(32).fill(7)};
const codec=(opts={})=>new HmacClaimProofCursorCodec({activeKeyId:"k1",keys,now:()=>now,...opts});
test("signed cursor round-trips and binds tenant and subject",()=>{const t=codec().encode(scope,cursor);assert.deepEqual(codec().decode(t,scope),cursor);assert.equal(codec().decode(t,{...scope,tenantId:"other"}),null);assert.equal(codec().decode(t,{...scope,subjectRef:"other"}),null);});
test("cursor rejects tampering, unknown key, malformed token and expiry",()=>{const t=codec().encode(scope,cursor);assert.equal(codec().decode(t.slice(0,-1)+(t.endsWith("A")?"B":"A"),scope),null);assert.equal(codec().decode("unknown.YWJj.ZGVm",scope),null);assert.equal(codec().decode("bad",scope),null);assert.equal(codec({now:()=>now+16*60*1000}).decode(t,scope),null);});
test("cursor rejects weak keys and excessive lifetime",()=>{assert.throws(()=>new HmacClaimProofCursorCodec({activeKeyId:"x",keys:{x:new Uint8Array(16)}}),/32 bytes/);assert.throws(()=>codec({ttlSeconds:901}),/between 1 and 900/);});
test("query parser accepts bounded list request",()=>{assert.deepEqual(parseClaimProofListQuery(new URLSearchParams("tenantId=t&subjectRef=s&limit=25")),{ok:true,value:{tenantId:"t",subjectRef:"s",limit:25}});});
test("query parser rejects duplicate, unknown, malformed and oversized parameters",()=>{for(const q of ["tenantId=a&tenantId=b&subjectRef=s","tenantId=a&subjectRef=s&extra=x","tenantId=a&subjectRef=s&limit=0","tenantId=a&subjectRef=s&limit=01","tenantId=a&subjectRef=s&limit=101","tenantId=a&subjectRef=s&cursor=short","tenantId=a&subjectRef=s&subjectRef="])assert.deepEqual(parseClaimProofListQuery(new URLSearchParams(q)),{ok:false,reason:"INVALID_REQUEST"});});

test("cursor verification supports key rotation while signing with the active key", () => {
 const oldKeys={old:new Uint8Array(32).fill(3)};
 const oldCodec=new HmacClaimProofCursorCodec({activeKeyId:"old",keys:oldKeys,now:()=>now});
 const oldToken=oldCodec.encode(scope,cursor);
 const rotated=new HmacClaimProofCursorCodec({activeKeyId:"new",keys:{...oldKeys,new:new Uint8Array(32).fill(9)},now:()=>now});
 assert.deepEqual(rotated.decode(oldToken,scope),cursor);
 const newToken=rotated.encode(scope,cursor);
 assert.equal(newToken.split(".")[0],"new");
});
