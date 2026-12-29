const test=require("node:test");
const assert=require("node:assert/strict");
const {
 validateIdTokenSigningAlgorithm,
 mapVerifiedOidcClaims,
}=require("../.test-dist/lib/server/auth/oidc-provider.js");

const now="2026-12-30T10:00:00.000Z";
const epoch=Math.floor(Date.parse(now)/1000);
const runtime={
 issuerUrl:"https://identity.example.test",
 clientId:"helixis-web",
 maxAuthenticationAgeSeconds:600,
 acceptedMfaAmrValues:["otp","hwk","passkey"],
};
function unsignedTokenHeader(alg){
 return Buffer.from(JSON.stringify({alg,typ:"JWT"})).toString("base64url")+".payload.signature";
}
function claims(overrides={}) {
 return {
  iss:runtime.issuerUrl,sub:"subject-123",aud:[runtime.clientId],
  iat:epoch-60,exp:epoch+600,auth_time:epoch-120,
  name:"Verified Person",email:"person@example.test",email_verified:true,
  acr:"urn:example:mfa",amr:["pwd","otp"],
  ...overrides,
 };
}

test("ID token JOSE header is restricted to the configured asymmetric algorithm allowlist",()=>{
 assert.equal(validateIdTokenSigningAlgorithm(unsignedTokenHeader("RS256"),["RS256"]),"RS256");
 assert.throws(()=>validateIdTokenSigningAlgorithm(unsignedTokenHeader("none"),["RS256"]),/ALGORITHM_NOT_ALLOWED/);
 assert.throws(()=>validateIdTokenSigningAlgorithm(unsignedTokenHeader("HS256"),["RS256","ES256"]),/ALGORITHM_NOT_ALLOWED/);
 assert.throws(()=>validateIdTokenSigningAlgorithm("not-a-jwt",["RS256"]),/MALFORMED/);
});

test("minimizes verified OIDC claims to a Helixis person identity",()=>{
 const identity=mapVerifiedOidcClaims(claims(),runtime,now);
 assert.equal(identity.issuer,runtime.issuerUrl);
 assert.equal(identity.subject,"subject-123");
 assert.equal(identity.email,"person@example.test");
 assert.equal(identity.emailVerified,true);
 assert.equal(identity.mfaMethod,"TOTP");
 assert.equal(identity.mfaAuthenticatedAt,new Date((epoch-120)*1000).toISOString());
 assert.equal(identity.expiresAt,new Date((epoch+600)*1000).toISOString());
});

test("does not infer email verification or MFA from unconfigured claims",()=>{
 const identity=mapVerifiedOidcClaims(claims({email_verified:false,amr:["pwd","sms"]}),runtime,now);
 assert.equal(identity.emailVerified,false);
 assert.equal(identity.mfaMethod,undefined);
 assert.equal(identity.mfaAuthenticatedAt,undefined);
});

test("rejects a wrong issuer, client audience, expired token or stale authentication",()=>{
 assert.throws(()=>mapVerifiedOidcClaims(claims({iss:"https://attacker.example"}),runtime,now),/CLAIMS_INVALID/);
 assert.throws(()=>mapVerifiedOidcClaims(claims({aud:"another-client"}),runtime,now),/CLAIMS_INVALID/);\n assert.throws(()=>mapVerifiedOidcClaims(claims({aud:["helixis-web","another-client"],azp:"another-client"}),runtime,now),/CLAIMS_INVALID/);
 assert.throws(()=>mapVerifiedOidcClaims(claims({exp:epoch-1}),runtime,now),/TIME_INVALID/);
 assert.throws(()=>mapVerifiedOidcClaims(claims({auth_time:epoch-3600}),runtime,now),/TIME_INVALID/);
 assert.throws(()=>mapVerifiedOidcClaims(claims({auth_time:epoch+360}),runtime,now),/TIME_INVALID/);
});
