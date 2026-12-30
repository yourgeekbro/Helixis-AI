const test=require("node:test");
const assert=require("node:assert/strict");
const {
  PERMISSIONS,SYSTEM_ROLE_PERMISSIONS,validateRolePermissions,
}=require("../.test-dist/lib/domain/identity/identity-model.js");
const {
  authorizeSessionPermission,permissionRequiresStepUp,
}=require("../.test-dist/lib/server/auth/session-security.js");

const permission="organization.identity_providers.manage";
const now=Date.parse("2026-12-30T12:00:00.000Z");
function session(overrides={}) {
  return {
    sessionRef:"synthetic-session",
    principal:{
      issuer:"https://identity.example.test",subject:"synthetic-subject",
      displayName:"Synthetic User",authenticatedAt:"2026-12-30T11:00:00.000Z",
      expiresAt:"2026-12-30T13:00:00.000Z",
    },
    issuedAt:"2026-12-30T11:00:00.000Z",
    expiresAt:"2026-12-30T13:00:00.000Z",
    lastAuthenticatedAt:"2026-12-30T11:00:00.000Z",
    revoked:false,
    ...overrides,
  };
}

test("identity-provider administration is a first-class permission assigned only to owner/admin templates",()=>{
  assert.ok(PERMISSIONS.includes(permission));
  assert.ok(SYSTEM_ROLE_PERMISSIONS.ORGANIZATION_OWNER.includes(permission));
  assert.ok(SYSTEM_ROLE_PERMISSIONS.ORGANIZATION_ADMIN.includes(permission));
  assert.ok(!SYSTEM_ROLE_PERMISSIONS.INTEGRATION_ADMIN.includes(permission));
  assert.ok(validateRolePermissions([permission]));
});

test("identity-provider administration always requires recent MFA",()=>{
  assert.equal(permissionRequiresStepUp(permission),true);
  assert.deepEqual(authorizeSessionPermission(session(),permission,now),{
    allowed:false,reason:"STEP_UP_REQUIRED",
  });
  assert.deepEqual(authorizeSessionPermission(session({
    mfaAuthenticatedAt:"2026-12-30T11:55:00.000Z",mfaMethod:"WEBAUTHN",
  }),permission,now),{allowed:true});
});

test("identity-provider administration rejects stale or future MFA assertions",()=>{
  assert.deepEqual(authorizeSessionPermission(session({
    mfaAuthenticatedAt:"2026-12-30T11:49:59.000Z",mfaMethod:"TOTP",
  }),permission,now),{allowed:false,reason:"STEP_UP_REQUIRED"});
  assert.deepEqual(authorizeSessionPermission(session({
    mfaAuthenticatedAt:"2026-12-30T12:00:01.000Z",mfaMethod:"PASSKEY",
  }),permission,now),{allowed:false,reason:"STEP_UP_REQUIRED"});
});
