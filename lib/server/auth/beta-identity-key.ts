import {createHash} from "node:crypto";
import type {VerifiedIdentity} from "./contracts";
export function betaIdentityDigest(principal:Pick<VerifiedIdentity,"issuer"|"subject">):string {
  if(typeof principal.issuer!=="string"||typeof principal.subject!=="string"||!principal.issuer.trim()||!principal.subject.trim()||
    principal.issuer.length>512||principal.subject.length>512)throw Error("Invalid verified beta identity.");
  return createHash("sha256").update(JSON.stringify(["helixis-beta-v1",principal.issuer,principal.subject])).digest("hex");
}
export const normalizedOrganizationName=(name:string)=>name.normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleLowerCase("en-US");
export function onboardingRequestDigest(name:string,type:string):string {
  return createHash("sha256").update(JSON.stringify(["helixis-onboarding-v1",normalizedOrganizationName(name),type])).digest("hex");
}
