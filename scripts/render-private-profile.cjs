"use strict";
// Render's system-provided metadata is a configuration check, not an
// attestation of provider identity, network policy, or approval.
const serviceIdPattern=/^srv-[a-z0-9]{8,64}$/;
const repo="yourgeekbro/helixis-ai";
const providerKeys=["RENDER","RENDER_SERVICE_ID","RENDER_SERVICE_NAME","RENDER_SERVICE_TYPE",
  "RENDER_GIT_REPO_SLUG","RENDER_GIT_BRANCH","RENDER_GIT_COMMIT","RENDER_EXTERNAL_URL",
  "RENDER_EXTERNAL_HOSTNAME","IS_PULL_REQUEST","HELIXIS_RENDER_EXPECTED_SERVICE_ID"];
function assertRenderPrivate(env){
  if(!providerKeys.some(k=>Object.hasOwn(env,k)&&env[k]!==undefined&&env[k]!==""))return;
  if(env.RENDER!=="true"||env.RENDER_SERVICE_TYPE!=="pserv"||
    env.RENDER_GIT_REPO_SLUG?.toLowerCase()!==repo||env.RENDER_GIT_BRANCH!=="main"||
    env.IS_PULL_REQUEST!=="false"||env.RENDER_EXTERNAL_URL||env.RENDER_EXTERNAL_HOSTNAME||
    !serviceIdPattern.test(env.HELIXIS_RENDER_EXPECTED_SERVICE_ID||"")||
    env.RENDER_SERVICE_ID!==env.HELIXIS_RENDER_EXPECTED_SERVICE_ID)
    throw Error("Render private main service identity does not match the approved configuration.");
}
module.exports={assertRenderPrivate,serviceIdPattern,repo};
