const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {parseCommand}=require("../.test-dist/lib/server/integration/sandbox-console.js");
test("sandbox lifecycle accepts only versioned suspension and resumption commands",()=>{
  const input={registrationId:"sandbox-1",requestId:randomUUID(),action:"SUSPEND",version:2};
  assert.deepEqual(parseCommand(input),input);
  assert.equal(parseCommand({...input,action:"RESUME"}).action,"RESUME");
  for(const extra of [{actor:"forged"},{tenantId:"other"},{version:0},{version:1.5},{action:"ACTIVATE"},{action:"REVOKE"},{requestId:"bad"},{registrationId:""}])
    assert.equal(parseCommand({...input,...extra}),null);
});
