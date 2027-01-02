"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown, ArrowLeft, ArrowRight, ChevronRight, ClipboardCheck,
  FileText, Layers3, Pause, Play, ScanLine, ShieldCheck, TriangleAlert,
} from "lucide-react";
import type { EvidenceEvent, WorldController } from "./world-scene";
import immersive from "./clinical-world.module.css";

const stations = [
  { number: "00", name: "Overview", short: "View", title: "Enter the evidence.", description: "Explore how fragmented medication records become a source-linked, clinician-reviewable context.", signal: "A verification-first clinical intelligence workspace", icon: ScanLine },
  { number: "01", name: "Records", short: "Records", title: "Every available source is visible.", description: "Separate fabricated medication records enter the workflow without erasing their origin or timing.", signal: "Active · stopped · source unavailable", icon: FileText },
  { number: "02", name: "Reconcile", short: "Link", title: "Link the records. Keep the evidence.", description: "Compare source identity, recorded and effective dates, and coverage together.", signal: "Normalize · link · compare", icon: Layers3 },
  { number: "03", name: "Provenance", short: "Proof", title: "Conflict is not a guessed answer.", description: "Contradictory assertions and missing evidence remain visible and inspectable.", signal: "Conflict preserved · coverage unknown", icon: TriangleAlert },
  { number: "04", name: "Review", short: "Review", title: "The clinician remains in control.", description: "Explore source-linked encounter context, review choices and uncertainty. No medication change is recommended.", signal: "Inspect · document · defer", icon: ClipboardCheck },
] as const;

function StaticPipeline({ current }: { current: number }) {
  return (
    <div className={immersive.staticPipeline} role="img" aria-label="Static synthetic evidence pipeline: medication records, reconciliation, evidence and provenance, clinician review.">
      {stations.slice(1).map(({ icon: Icon, number, name, signal }, i) => (
        <div key={number} className={immersive.staticNode + " " + (current === i + 1 ? immersive.staticActive : "")}>
          <Icon size={28} aria-hidden="true" /><div><span>{number} / {name}</span><strong>{signal}</strong></div>
          {i < 3 && <ChevronRight className={immersive.staticArrow} size={18} aria-hidden="true" />}
        </div>
      ))}
    </div>
  );
}

export function ClinicalWorld() {
  const trackRef=useRef<HTMLElement>(null), stickyRef=useRef<HTMLDivElement>(null), canvasHost=useRef<HTMLDivElement>(null);
  const controller=useRef<WorldController|null>(null);
  const indexRef=useRef(0), motionRef=useRef(true), scrollFrame=useRef(0);
  const [stage,setStage]=useState(0), [motion,setMotion]=useState(true);
  const [renderState,setRenderState]=useState<"loading"|"ready"|"fallback">("loading");
  const [reduced,setReduced]=useState(false);
  const [evidenceEvent,setEvidenceEvent]=useState<EvidenceEvent>("awaiting");
  const updateStage=useCallback((next:number)=>{
    const n=Math.max(0,Math.min(4,next));
    if(n===indexRef.current)return;
    indexRef.current=n;setStage(n);controller.current?.select(n);
  },[]);
  const selectStage=useCallback((next:number, jump=true)=>{
    const n=Math.max(0,Math.min(4,next));updateStage(n);
    const track=trackRef.current,sticky=stickyRef.current;
    if(jump&&track&&sticky){
      const topOffset=Number.parseFloat(getComputedStyle(sticky).top)||0;
      const span=Math.max(0,track.offsetHeight-sticky.offsetHeight);
      const start=window.scrollY+track.getBoundingClientRect().top-topOffset;
      window.scrollTo({top:Math.max(0,start+span*n/4),behavior:"auto"});
    }
  },[updateStage]);
  useEffect(()=>{
    const query=window.matchMedia("(prefers-reduced-motion: reduce)");
    function apply(){setReduced(query.matches);motionRef.current=!query.matches;setMotion(!query.matches);controller.current?.motion(!query.matches);}
    apply();query.addEventListener("change",apply);
    return ()=>query.removeEventListener("change",apply);
  },[]);
  useEffect(()=>{
    function onScroll(){if(scrollFrame.current)return;scrollFrame.current=requestAnimationFrame(()=>{
      scrollFrame.current=0;const track=trackRef.current,sticky=stickyRef.current;if(!track||!sticky)return;
      const top=Number.parseFloat(getComputedStyle(sticky).top)||0;const span=track.offsetHeight-sticky.offsetHeight;
      if(span>0){const progress=Math.max(0,Math.min(1,(top-track.getBoundingClientRect().top)/span));updateStage(Math.round(progress*4));}
    });}
    window.addEventListener("scroll",onScroll,{passive:true});window.addEventListener("resize",onScroll);onScroll();
    return ()=>{window.removeEventListener("scroll",onScroll);window.removeEventListener("resize",onScroll);cancelAnimationFrame(scrollFrame.current);};
  },[updateStage]);
  useEffect(()=>{
    let cancelled=false;
    const host=canvasHost.current;
    if(!host)return;
    import("./world-scene").then(({createClinicalWorld})=>{
      if(cancelled)return;
      try{
        const instance=createClinicalWorld(host,{choose:next=>selectStage(next),failed:()=>{if(!cancelled)setRenderState("fallback");},eventChanged:state=>{if(!cancelled)setEvidenceEvent(state);}});
        controller.current=instance;instance.select(indexRef.current);instance.motion(motionRef.current);setRenderState("ready");
      }catch{if(!cancelled)setRenderState("fallback");}
    }).catch(()=>{if(!cancelled)setRenderState("fallback");});
    return ()=>{cancelled=true;controller.current?.dispose();controller.current=null;};
  },[selectStage]);
  const toggleMotion=()=>{const next=!motionRef.current;motionRef.current=next;setMotion(next);controller.current?.motion(next);};
  const arrival=evidenceEvent==="conflict";
  const manualEvent=renderState!=="ready"||!motion;
  const eventAction=()=>{if(manualEvent&&!arrival){controller.current?.advanceEvidence();setEvidenceEvent("conflict");}else{controller.current?.replayEvidence();setEvidenceEvent("awaiting");}};
  const step=stations[stage];
  return (
    <section id="world" ref={trackRef} className={immersive.worldTrack} aria-label="Interactive synthetic clinical evidence exhibition">
      <div className={immersive.worldSticky} ref={stickyRef} data-current-stage={stage}>
        <div className={immersive.worldCanvas} ref={canvasHost} tabIndex={0} role="group" aria-label="Interactive 3D clinical evidence scene. Drag to orbit; use left and right arrow keys to navigate stations."
          onKeyDown={event=>{
            if(event.key==="ArrowRight"||event.key==="ArrowLeft"||event.key==="Home"||event.key==="End"){
              event.preventDefault();selectStage(event.key==="Home"?0:event.key==="End"?4:stage+(event.key==="ArrowRight"?1:-1));
            }
          }} />
        {renderState!=="ready"&&<div className={immersive.staticWorld}><StaticPipeline current={stage}/><p>{renderState==="loading"?"Preparing the spatial scene…":"Static accessible view · 3D rendering unavailable"}</p></div>}
        <div className={immersive.worldShade} aria-hidden="true" />
        <div className={immersive.worldOverlay}>
          <div className={immersive.stationKicker}><span aria-hidden="true" /> HELIXIS CLINICAL INTELLIGENCE WORKSPACE</div>
          <div className={immersive.stationNumber}>STATION {step.number} / 04 <span>{step.name.toUpperCase()}</span></div>
          <h1 className={immersive.worldTitle} key={stage}>{step.title}</h1>
          <p className={immersive.worldDescription}>{step.description}</p>
          <div className={immersive.stageSignal}><step.icon size={19} aria-hidden="true"/>{stage===3&&!arrival?"First source retained · second source in transit":step.signal}</div>
          <div className={immersive.worldActions}>
            <button type="button" className={immersive.worldPrimary} onClick={()=>selectStage(stage===4?0:stage+1)}>{stage===0?"Enter the workflow":stage===4?"Return to overview":"Next station"} <ArrowRight size={18} aria-hidden="true"/></button>
            <Link className={immersive.worldSecondary} href="/demo">View synthetic product demo <ArrowRight size={15} aria-hidden="true"/></Link>
          </div>
          <p className={immersive.safetyLine}><ShieldCheck size={15} aria-hidden="true"/>Synthetic evaluation only. No patient data or clinical decisions.</p>
        </div>
        <div className={immersive.worldHud}>
          <div className={immersive.hudLabels}>
            <span><i aria-hidden="true"/> SIMULATED DATA FLOW · FABRICATED</span>
            <span>{renderState==="ready"?(motion?"REAL-TIME 3D SCENE":"3D SCENE · MOTION PAUSED"):"STATIC VIEW"}</span>
          </div>
          <div className={immersive.eventBar} data-evidence-state={evidenceEvent}>
            <div className={immersive.eventSignals} aria-live="polite" aria-atomic="true"><span className={immersive.eventKicker}>FABRICATED EVIDENCE EVENT</span><span className={immersive.eventSource}>A · 28 Dec · <strong>ACTIVE</strong></span><span className={immersive.eventSource}>B · 21 Dec · <strong>{arrival?"STOPPED":"IN TRANSIT"}</strong></span><span className={arrival?immersive.eventConflict:immersive.eventPending}>{arrival?"UNRESOLVED CONFLICT":"SECOND SOURCE PENDING"}</span></div>
            <button type="button" className={immersive.eventButton} onClick={eventAction}>{manualEvent&&!arrival?"Show arrival":"Replay evidence event"}</button>
          </div>
          <div className={immersive.hudPanel}>
            <button type="button" className={immersive.hudArrow} disabled={stage===0} onClick={()=>selectStage(stage-1)} aria-label="Previous station"><ArrowLeft size={19} aria-hidden="true"/></button>
            <div className={immersive.stationNav} role="group" aria-label="Workflow stations">
              {stations.map((item,index)=><button key={item.number} type="button" aria-label={item.name} aria-pressed={stage===index} onClick={()=>selectStage(index)}><small aria-hidden="true">{item.number}</small><span className={immersive.navLong} aria-hidden="true">{item.name}</span><span className={immersive.navShort} aria-hidden="true">{item.short}</span></button>)}
            </div>
            <button type="button" className={immersive.hudArrow} disabled={stage===4} onClick={()=>selectStage(stage+1)} aria-label="Next station"><ArrowRight size={19} aria-hidden="true"/></button>
            {renderState==="ready"&&<button type="button" className={immersive.motionButton} aria-pressed={!motion} onClick={toggleMotion} aria-label={motion?"Pause simulated motion":"Resume simulated motion"}>{motion?<Pause size={17} aria-hidden="true"/>:<Play size={17} aria-hidden="true"/>}<span>{motion?"Pause":"Play"}</span></button>}
          </div>
          <div className={immersive.hudBottom}><span role="status" aria-live="polite">Station {step.number} of 04 · {step.name}</span><span>{reduced?"Reduced motion respected":"Drag to orbit · tap a station · scroll to travel"} <ArrowDown size={14} aria-hidden="true"/></span></div>
        </div>
        <a className={immersive.worldExit} href="#product">Skip to product <ArrowDown size={15} aria-hidden="true"/></a>
      </div>
    </section>
  );
}
