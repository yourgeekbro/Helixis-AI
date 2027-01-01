import {betaIdentityDigest} from "./beta-identity-key";
export {betaIdentityDigest} from "./beta-identity-key";
import {NextResponse} from "next/server";
import type {VerifiedIdentity} from "./contracts";
import type {AuthTransactionalDatabase} from "./postgres-auth-repository";
import type {OidcInfrastructureConfiguration} from "./oidc-runtime-config";
import {getPostgresAuthDatabase} from "./postgres-auth-runtime";

export const BETA_MUTATION_LIMITS={
  ONBOARDING_REQUEST:{windowSeconds:900,max:5},
  INVITATION_ACCEPT:{windowSeconds:600,max:10},
  ORGANIZATION_MUTATION:{windowSeconds:60,max:40},
  CLINICAL_REVIEW:{windowSeconds:60,max:30},
} as const;
export type BetaMutationAction=keyof typeof BETA_MUTATION_LIMITS;
export type MutationLimitResult={allowed:true}|{allowed:false;retryAfterSeconds:number};

/** Atomic fixed-window quota using the database clock. One row per identity and
 * action, not per request. If storage is unavailable the protected mutation
 * must fail closed; history and credentials are not written to the counter. */
export async function consumeBetaMutation(db:AuthTransactionalDatabase,principal:Pick<VerifiedIdentity,"issuer"|"subject">,
  action:BetaMutationAction):Promise<MutationLimitResult>{
  if(!Object.prototype.hasOwnProperty.call(BETA_MUTATION_LIMITS,action))throw Error("Invalid protected action.");
  const policy=BETA_MUTATION_LIMITS[action],digest=betaIdentityDigest(principal);
  return db.transaction(async tx=>{
    await tx.query("SELECT set_config('helixis.beta_identity_digest',$1,true)",[digest]);
    const result=await tx.query<{hits:number}>(`
      INSERT INTO public.helixis_beta_mutation_limits(identity_digest,action,window_bucket,hits)
      VALUES($1,$2,floor(extract(epoch from statement_timestamp())/$3::int)::bigint,1)
      ON CONFLICT(identity_digest,action) DO UPDATE
      SET hits=CASE WHEN helixis_beta_mutation_limits.window_bucket<excluded.window_bucket THEN 1
        ELSE helixis_beta_mutation_limits.hits+1 END,
        window_bucket=excluded.window_bucket,updated_at=statement_timestamp()
      WHERE helixis_beta_mutation_limits.window_bucket<excluded.window_bucket
        OR (helixis_beta_mutation_limits.window_bucket=excluded.window_bucket AND helixis_beta_mutation_limits.hits<$4)
      RETURNING hits`,[digest,action,policy.windowSeconds,policy.max]);
    if(result.rows.length>1||result.rows.some(row=>!Number.isInteger(row.hits)||row.hits<1||row.hits>policy.max))
      throw Error("Invalid mutation-counter result.");
    return result.rows.length?{allowed:true}:{allowed:false,retryAfterSeconds:policy.windowSeconds};
  });
}
export async function enforceBetaMutation(runtime:OidcInfrastructureConfiguration,principal:VerifiedIdentity,
  action:BetaMutationAction):Promise<NextResponse|null>{
  const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer"};
  try{
    const result=await consumeBetaMutation(getPostgresAuthDatabase(runtime),principal,action);
    return result.allowed?null:NextResponse.json({error:"RATE_LIMITED",result:"RATE_LIMITED"},{status:429,headers:{...headers,"Retry-After":String(result.retryAfterSeconds)}});
  }catch{
    return NextResponse.json({error:"MUTATION_LIMIT_UNAVAILABLE",result:"UNAVAILABLE"},{status:503,headers});
  }
}
