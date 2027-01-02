const test=require("node:test");
const assert=require("node:assert/strict");
const stage=require("../scripts/staging-database.cjs");
const ca="-----BEGIN CERTIFICATE-----\nsynthetic-test-placeholder\n-----END CERTIFICATE-----";
test("staging connections require a named synthetic beta database, role and verified TLS with no URL overrides",()=>{
  const url="postgres://"+stage.OPERATOR+":fake-password@db.example.test:5432/helixis_synthetic_beta_test";
  const cfg=stage.connectionConfig(url,ca,stage.OPERATOR);
  assert.equal(cfg.database,"helixis_synthetic_beta_test");
  assert.equal(cfg.ssl.rejectUnauthorized,true);
  assert.equal(cfg.host,"db.example.test");
  for(const invalid of [url+"?sslmode=disable",url+"?host=evil.example.test",url+"#x",
    url.replace("helixis_synthetic_beta_test","postgres"),url.replace(stage.OPERATOR,"postgres"),
    url.replace(":fake-password",""),url.replace("postgres:","http:")])
    assert.throws(()=>stage.connectionConfig(invalid,ca,stage.OPERATOR));
  assert.throws(()=>stage.connectionConfig(url,"",stage.OPERATOR));
});
test("staging admission requires a bounded future expiry and explicit non-sensitive approval reference",()=>{
  const env={HELIXIS_STAGING_ADMISSION_ID:"1aab112f-f961-4f25-83a5-0bd279651c33",
    HELIXIS_STAGING_ADMISSION_EXPIRES_AT:new Date(Date.now()+3600000).toISOString(),HELIXIS_STAGING_CHANGE_REF:"review-123"};
  assert.doesNotThrow(()=>stage.admissionInput(env));
  for(const invalid of [{HELIXIS_STAGING_ADMISSION_ID:"wrong"},{HELIXIS_STAGING_ADMISSION_EXPIRES_AT:new Date(Date.now()-1).toISOString()},
    {HELIXIS_STAGING_ADMISSION_EXPIRES_AT:new Date(Date.now()+31*86400000).toISOString()},{HELIXIS_STAGING_CHANGE_REF:""}])
    assert.throws(()=>stage.admissionInput({...env,...invalid}));
});
