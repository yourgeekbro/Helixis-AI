"use client";

import Link from "next/link";
import {useState} from "react";
import {ArrowRight, Search, ClipboardList} from "lucide-react";
import type {CaseProgress} from "../../lib/server/clinical/synthetic-subject-access";
import styles from "./clinical.module.css";

type Entry = {subjectRef:string; caseCode?:string; progress?:CaseProgress};
export function CaseDirectory({cases,base,truncated}:{cases:Entry[];base:string;truncated:boolean}) {
  const [term,setTerm]=useState("");
  const [filter,setFilter]=useState("All cases");
  const state=(entry:Entry)=>entry.progress ?? "Access limited";
  const states=["All cases",...new Set(cases.map(state))];
  const selected=states.includes(filter)?filter:"All cases";
  const visible=cases.filter(item=>(selected==="All cases" || state(item)===selected)
    && (item.subjectRef.toLowerCase().includes(term.trim().toLowerCase()) || item.caseCode?.toLowerCase().includes(term.trim().toLowerCase())));
  return <>
    <div className={styles.kicker}>Clinical workspace · Synthetic data</div>
    <h1>Assigned synthetic cases</h1>
    <p>Open a case to compare medication reports and inspect the evidence behind the brief.</p>
    {!cases.length ? <section className={styles.empty}><ClipboardList size={32}/>
      <h2>No active synthetic case grants were found for this facility and session.</h2>
      <p>Check the facility on your dashboard or ask your administrator for a case assignment.</p>
    </section> : <section className={styles.panel} aria-label="Case worklist">
      <div className={styles.tools}>
        <label><Search size={17}/><input type="search" aria-label="Search assigned cases" placeholder="Search by case reference or code"
          maxLength={64} value={term} onChange={e=>setTerm(e.target.value)}/></label>
        <select value={selected} aria-label="Filter by progress" onChange={e=>setFilter(e.target.value)}>
          {states.map(value=><option key={value}>{value}</option>)}
        </select>
        <small role="status">{visible.length} of {cases.length} cases</small>
      </div>
      {truncated && <p>Search and filters cover the first 100 assigned cases only.</p>}
      {!visible.length && <p>No matching cases. <button type="button" onClick={()=>{setTerm("");setFilter("All cases")}}>Clear filters</button></p>}
      <ul className={styles.rows}>
        {visible.map(entry=><li key={entry.subjectRef}>
          <Link prefetch={false} href={base+"&subjectRef="+encodeURIComponent(entry.subjectRef)}>
            <span><strong>Medication reconciliation{entry.caseCode && entry.caseCode!=="MEDICATION_RECONCILIATION_V1" ? " · "+entry.caseCode.split(":")[1] : ""}</strong><code>{entry.subjectRef}</code></span>
            <span className={styles.badge} data-state={state(entry)}>{state(entry)}</span>
            <ArrowRight size={18} aria-hidden/>
          </Link>
        </li>)}
      </ul>
      {states.some(x=>x==="Reviewed"||x==="To review") &&
        <p>Review status reflects your own assessment. Submitting a review requires recent MFA.</p>}
    </section>}
  </>;
}
