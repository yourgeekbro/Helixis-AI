const test=require("node:test");const assert=require("node:assert/strict");
const {SYSTEM_ROLE_PERMISSIONS,validateRolePermissions,normalizeEmail}=require("../.test-dist/lib/domain/identity/identity-model.js");
test("role templates keep integration and clinical permissions distinct",()=>{
 assert.ok(SYSTEM_ROLE_PERMISSIONS.INTEGRATION_ADMIN.includes("integration.connection.authorize"));
 assert.ok(!SYSTEM_ROLE_PERMISSIONS.INTEGRATION_ADMIN.includes("clinical.patient_context.read"));
 assert.ok(SYSTEM_ROLE_PERMISSIONS.CLINICIAN.includes("clinical.patient_context.read"));
 assert.ok(!SYSTEM_ROLE_PERMISSIONS.CLINICIAN.includes("integration.credentials.rotate"));
});
test("permission validator rejects unknown and duplicate permissions",()=>{
 assert.equal(validateRolePermissions(["clinical.patient_context.read"]),true);
 assert.equal(validateRolePermissions(["clinical.patient_context.read","clinical.patient_context.read"]),false);
 assert.equal(validateRolePermissions(["clinical.all"]),false);
});
test("normalizes email identity consistently",()=>assert.equal(normalizeEmail("  PERSON@Example.COM "), "person@example.com"));
