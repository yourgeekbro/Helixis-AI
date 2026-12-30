import { createHmac, timingSafeEqual } from "node:crypto";
import type { ClaimProofScope } from "../../domain/clinical/postgres-claim-proof-repository";
import type { ClaimProofCursor } from "../../domain/clinical/postgres-claim-proof-read-repository";

const AUDIENCE = "helixis.claim-proofs.list";
const MAX_TOKEN_LENGTH = 2048;
const MAX_TTL_SECONDS = 900;
interface CursorPayload { v: 1; aud: string; tenantId: string; subjectRef: string; evaluatedAt: string; proofId: string; iat: number; exp: number }
export interface SignedClaimProofCursorCodec { encode(scope: ClaimProofScope, cursor: ClaimProofCursor): string; decode(token: string, scope: ClaimProofScope): ClaimProofCursor | null }
export interface CursorOptions { activeKeyId: string; keys: Readonly<Record<string, Uint8Array>>; now?: () => number; ttlSeconds?: number }
const encode = (v: Uint8Array | string) => Buffer.from(v).toString("base64url");
function decodePart(v: string): Buffer | null { if (!/^[A-Za-z0-9_-]+$/.test(v)) return null; const b=Buffer.from(v,"base64url"); return b.toString("base64url")===v?b:null; }
function validTime(v: string): boolean { const d=new Date(v); return Number.isFinite(d.getTime()) && d.toISOString()===v; }

/** Signed pagination state is never an authorization credential. */
export class HmacClaimProofCursorCodec implements SignedClaimProofCursorCodec {
 private readonly now: () => number;
 private readonly ttl: number;
 constructor(private readonly options: CursorOptions) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(options.activeKeyId) || !Object.prototype.hasOwnProperty.call(options.keys,options.activeKeyId)) throw new Error("Cursor active key ID is invalid or missing.");
  for (const [id,key] of Object.entries(options.keys)) if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || !(key instanceof Uint8Array) || key.byteLength<32) throw new Error("Cursor signing keys must have valid IDs and at least 32 bytes.");
  this.ttl=options.ttlSeconds??MAX_TTL_SECONDS; if(!Number.isInteger(this.ttl)||this.ttl<1||this.ttl>MAX_TTL_SECONDS) throw new Error("Cursor lifetime must be between 1 and 900 seconds.");
  this.now=options.now??Date.now;
 }
 encode(scope: ClaimProofScope,cursor: ClaimProofCursor): string {
  if(!scope.tenantId?.trim()||!scope.subjectRef?.trim()||!validTime(cursor.evaluatedAt)||!cursor.proofId?.trim()||cursor.proofId.length>256) throw new Error("Cannot encode invalid claim-proof cursor scope.");
  const iat=Math.floor(this.now()/1000), payload: CursorPayload={v:1,aud:AUDIENCE,...scope,...cursor,iat,exp:iat+this.ttl};
  const body=encode(JSON.stringify(payload)), input=this.options.activeKeyId+"."+body;
  const sig=createHmac("sha256",this.options.keys[this.options.activeKeyId]).update(input).digest();
  return input+"."+encode(sig);
 }
 decode(token: string,scope: ClaimProofScope): ClaimProofCursor|null {
  try {
   if(typeof token!=="string"||token.length<20||token.length>MAX_TOKEN_LENGTH||!scope.tenantId?.trim()||!scope.subjectRef?.trim()) return null;
   const parts=token.split("."); if(parts.length!==3) return null; const [kid,body,sigText]=parts;
   if(!/^[A-Za-z0-9_-]{1,32}$/.test(kid)||!Object.prototype.hasOwnProperty.call(this.options.keys,kid)) return null;
   const sig=decodePart(sigText), bytes=decodePart(body); if(!sig||sig.length!==32||!bytes) return null;
   const expected=createHmac("sha256",this.options.keys[kid]).update(kid+"."+body).digest(); if(!timingSafeEqual(sig,expected)) return null;
   const raw: unknown=JSON.parse(bytes.toString("utf8")); if(!raw||typeof raw!=="object"||Array.isArray(raw)) return null;
   const p=raw as Record<string,unknown>, expectedKeys=["aud","evaluatedAt","exp","iat","proofId","subjectRef","tenantId","v"];
   const actual=Object.keys(p).sort(); if(actual.length!==expectedKeys.length||actual.some((k,i)=>k!==expectedKeys[i])) return null;
   if(p.v!==1||p.aud!==AUDIENCE||p.tenantId!==scope.tenantId||p.subjectRef!==scope.subjectRef||typeof p.evaluatedAt!=="string"||!validTime(p.evaluatedAt)||typeof p.proofId!=="string"||!p.proofId.trim()||p.proofId.length>256||!Number.isSafeInteger(p.iat)||!Number.isSafeInteger(p.exp)) return null;
   const now=Math.floor(this.now()/1000),iat=p.iat as number,exp=p.exp as number;
   if(iat>now+30||exp<=now||exp<=iat||exp-iat>this.ttl) return null;
   return {evaluatedAt:p.evaluatedAt,proofId:p.proofId};
  } catch { return null; }
 }
}

export interface ParsedClaimProofListQuery { tenantId:string; subjectRef:string; limit?:number; cursorToken?:string }
export type QueryValidationResult={ok:true;value:ParsedClaimProofListQuery}|{ok:false;reason:"INVALID_REQUEST"};
export function parseClaimProofListQuery(params:URLSearchParams):QueryValidationResult {
 const allowed=new Set(["tenantId","subjectRef","limit","cursor"]);
 for(const key of params.keys()) if(!allowed.has(key)) return {ok:false,reason:"INVALID_REQUEST"};
 for(const key of allowed) if(params.getAll(key).length>1) return {ok:false,reason:"INVALID_REQUEST"};
 const tenantId=params.get("tenantId"),subjectRef=params.get("subjectRef"),limit=params.get("limit"),cursor=params.get("cursor");
 if(!tenantId?.trim()||tenantId.length>128||!subjectRef?.trim()||subjectRef.length>256||(limit!==null&&!/^(?:[1-9]|[1-9][0-9]|100)$/.test(limit))||(cursor!==null&&(cursor.length<20||cursor.length>MAX_TOKEN_LENGTH))) return {ok:false,reason:"INVALID_REQUEST"};
 return {ok:true,value:{tenantId,subjectRef,...(limit===null?{}:{limit:Number(limit)}),...(cursor===null?{}:{cursorToken:cursor})}};
}