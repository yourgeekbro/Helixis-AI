"use client";
import { useCallback,useEffect,useState } from "react";
type ReviewItem={tenantId:string;name:string;type:string;createdAt:string;ownerIssuer:string;ownerSubject:string;reviewDecision:string};
async function json<T>(response:Response):Promise<T>{let body:unknown;try{body=await response.json();}catch{body=null;}
 if(!response.ok){const code=body&&typeof body==="object"&&"error" in body?String((body as {error:unknown}).error):"HTTP_"+response.status;throw new Error(code);}return body as T;}
export function PlatformOrganizationReviewConsole(){
 const [items,setItems]=useState<ReviewItem[]>([]);const [reasons,setReasons]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState("");const [error,setError]=useState("");const [notice,setNotice]=useState("");const [loading,setLoading]=useState(true);
 const load=useCallback(async()=>{setLoading(true);setError("");try{const data=await fetch("/api/platform/organizations/review-queue",{cache:"no-store"}).then(json<{organizations:ReviewItem[]}>);setItems(data.organizations);}catch(e){setError(e instanceof Error&&e.message==="PLATFORM_PERMISSION_DENIED"?"This account is not provisioned as a platform organization reviewer.":"The platform review queue is unavailable.");}finally{setLoading(false);}},[]);
 useEffect(()=>{void load();},[load]);
 async function review(item:ReviewItem,decision:"APPROVE"|"REJECT"){const reason=reasons[item.tenantId]?.trim()??"";if(!reason){setError("Enter a verification rationale before recording a decision.");return;}
  setBusy(item.tenantId);setError("");setNotice("");try{await fetch("/api/platform/organizations/"+encodeURIComponent(item.tenantId)+"/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({decision,reason})}).then(json);
   setNotice(item.name+" was "+(decision==="APPROVE"?"approved":"rejected")+".");await load();
  }catch(e){setError(e instanceof Error&&e.message==="PLATFORM_PERMISSION_DENIED"?"Platform reviewer authorization is no longer active.":"The review decision could not be recorded.");}finally{setBusy("");}}
 return <main className="platform-review-shell"><header className="platform-review-header"><div><span className="org-section-kicker">HELIXIS PLATFORM OPERATIONS</span><h1>Organization verification</h1><p>Review organization onboarding requests before tenant access is activated. Decisions are recorded in a separate append-only platform review ledger.</p></div><button className="org-secondary-button" type="button" onClick={()=>void load()}>Refresh queue</button></header>
 {error&&<div className="org-alert org-alert-error" role="alert">{error}</div>}{notice&&<div className="org-alert org-alert-success" role="status">{notice}</div>}
 {loading?<div className="org-loading">Loading review queue…</div>:items.length?<div className="platform-review-list">{items.map(item=><article className="org-panel platform-review-card" key={item.tenantId}>
  <div className="org-panel-heading"><div><span className="org-section-kicker">{item.type.replaceAll("_"," ")}</span><h2>{item.name}</h2></div><span className="org-status-pill status-pending_review">Pending review</span></div>
  <dl><div><dt>Tenant</dt><dd>{item.tenantId}</dd></div><div><dt>Owner identity</dt><dd>{item.ownerSubject} · {item.ownerIssuer}</dd></div><div><dt>Submitted</dt><dd>{new Date(item.createdAt).toLocaleString()}</dd></div></dl>
  <label className="org-field"><span>Verification rationale (required)</span><textarea value={reasons[item.tenantId]??""} onChange={event=>setReasons(current=>({...current,[item.tenantId]:event.target.value}))} maxLength={2000} rows={3} placeholder="Record the evidence and basis for this decision." /></label>
  <div className="org-row-actions"><button className="org-primary-button" type="button" disabled={busy===item.tenantId||!(reasons[item.tenantId]??"").trim()} onClick={()=>void review(item,"APPROVE")}>Approve organization</button><button className="org-danger-link" type="button" disabled={busy===item.tenantId||!(reasons[item.tenantId]??"").trim()} onClick={()=>void review(item,"REJECT")}>Reject request</button></div>
 </article>)}</div>:<div className="org-empty-state">No organizations are waiting for verification.</div>}
 <p className="org-audit-note">Access is controlled by a separately provisioned platform-operator identity allowlist. Organization owners and organization administrators cannot approve their own onboarding requests.</p>
 </main>;
}
