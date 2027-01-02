"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowLeft, ArrowRight, ChevronRight, ClipboardCheck, FileText, Layers3, Pause, Play, ScanLine, ShieldCheck, TriangleAlert } from "lucide-react";
import type { EvidenceEvent, WorldController } from "./world-scene";
import styles from "./clinical-world.module.css";

const stations = [
  { number: "00", name: "Overview", short: "View", first: "Every claim.", second: "Its evidence.", description: "Fragmented records. Contradictory assertions. One source-linked view for clinician-led review.", signal: "A new lens on clinical evidence", icon: ScanLine },
  { number: "01", name: "Records", short: "Sources", first: "Different records.", second: "Same context.", description: "Medication lists, discharge summaries and unavailable sources retain their origin, status and timing.", signal: "Source / recorded date / effective date", icon: FileText },
  { number: "02", name: "Reconcile", short: "Link", first: "Context", second: "takes shape.", description: "Link and compare the available medication assertions without erasing the evidence behind them.", signal: "Link / compare / preserve", icon: Layers3 },
  { number: "03", name: "Provenance", short: "Proof", first: "A new assertion.", second: "A visible conflict.", description: "Follow the arriving source. Conflicting assertions remain source-linked; missing coverage remains unknown.", signal: "Two source traces / explicit uncertainty", icon: TriangleAlert },
  { number: "04", name: "Review", short: "Review", first: "Evidence before", second: "decisions.", description: "Review the sources, document a decision or defer. No medication change is recommended.", signal: "Clinician review remains central", icon: ClipboardCheck },
] as const;

function StaticAperture({ current, arrival }: { current: number; arrival: boolean }) {
  return (
    <div className={styles.staticAperture} aria-label="Static synthetic evidence journey">
      <div className={styles.staticVisual} aria-hidden="true"><div className={styles.staticSheet} /><div className={styles.staticSheet} /><div className={styles.staticSheet} /><div className={styles.staticLens} /></div>
      <ol className={styles.staticSteps}>{stations.slice(1).map(({ number, name, signal }, i) => (
        <li key={number} className={current === i + 1 ? styles.staticActive : undefined}><span>{number}</span><div><strong>{name}</strong><small>{i === 2 && !arrival ? "Second source in transit" : signal}</small></div>{i < 3 && <ChevronRight size={15} aria-hidden="true" />}</li>
      ))}</ol>
    </div>
  );
}

export function ClinicalWorld() {
  const trackRef = useRef<HTMLElement>(null), stickyRef = useRef<HTMLDivElement>(null), canvasHost = useRef<HTMLDivElement>(null);
  const controller = useRef<WorldController | null>(null);
  const indexRef = useRef(0), motionRef = useRef(true), scrollFrame = useRef(0);
  const [stage, setStage] = useState(0), [motion, setMotion] = useState(true);
  const [renderState, setRenderState] = useState<"loading" | "ready" | "fallback">("loading");
  const [reduced, setReduced] = useState(false);
  const [evidenceEvent, setEvidenceEvent] = useState<EvidenceEvent>("awaiting");
  const updateStage = useCallback((next: number) => {
    const n = Math.max(0, Math.min(4, next));
    if (n === indexRef.current) return;
    indexRef.current = n; setStage(n); controller.current?.select(n);
  }, []);
  const selectStage = useCallback((next: number, jump = true) => {
    const n = Math.max(0, Math.min(4, next)); updateStage(n);
    const track = trackRef.current, sticky = stickyRef.current;
    if (jump && track && sticky) {
      const offset = Number.parseFloat(getComputedStyle(sticky).top) || 0;
      const span = Math.max(0, track.offsetHeight - sticky.offsetHeight);
      const start = window.scrollY + track.getBoundingClientRect().top - offset;
      window.scrollTo({ top: Math.max(0, start + span * n / 4), behavior: "auto" });
    }
  }, [updateStage]);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    function apply() { setReduced(query.matches); motionRef.current = !query.matches; setMotion(!query.matches); controller.current?.motion(!query.matches); }
    apply(); query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  useEffect(() => {
    function onScroll() {
      if (scrollFrame.current) return;
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = 0;
        const track = trackRef.current, sticky = stickyRef.current; if (!track || !sticky) return;
        const offset = Number.parseFloat(getComputedStyle(sticky).top) || 0, span = track.offsetHeight - sticky.offsetHeight;
        if (span > 0) updateStage(Math.round(Math.max(0, Math.min(1, (offset - track.getBoundingClientRect().top) / span)) * 4));
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true }); window.addEventListener("resize", onScroll); onScroll();
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); cancelAnimationFrame(scrollFrame.current); };
  }, [updateStage]);
  useEffect(() => {
    let cancelled = false; const host = canvasHost.current; if (!host) return;
    import("./world-scene").then(({ createClinicalWorld }) => {
      if (cancelled) return;
      try {
        const instance = createClinicalWorld(host, {
          choose: next => selectStage(next),
          failed: () => { if (!cancelled) setRenderState("fallback"); },
          eventChanged: state => { if (!cancelled) setEvidenceEvent(state); },
        });
        controller.current = instance; instance.select(indexRef.current); instance.motion(motionRef.current); setRenderState("ready");
      } catch { if (!cancelled) setRenderState("fallback"); }
    }).catch(() => { if (!cancelled) setRenderState("fallback"); });
    return () => { cancelled = true; controller.current?.dispose(); controller.current = null; };
  }, [selectStage]);
  const toggleMotion = () => { const next = !motionRef.current; motionRef.current = next; setMotion(next); controller.current?.motion(next); };
  const arrival = evidenceEvent === "conflict", manualEvent = renderState !== "ready" || !motion;
  const eventAction = () => {
    if (manualEvent && !arrival) { controller.current?.advanceEvidence(); setEvidenceEvent("conflict"); }
    else { controller.current?.replayEvidence(); setEvidenceEvent("awaiting"); }
  };
  const step = stations[stage];
  return (
    <section id="world" ref={trackRef} className={styles.worldTrack} aria-label="Interactive synthetic clinical evidence exhibition">
      <div className={styles.worldSticky} ref={stickyRef} data-current-stage={stage}>
        <div className={styles.worldCanvas} ref={canvasHost} tabIndex={0} role="group" aria-label="Interactive clinical evidence aperture. Drag to orbit; click the sculpture or use left and right arrow keys to navigate chapters."
          onKeyDown={event => { if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) { event.preventDefault(); selectStage(event.key === "Home" ? 0 : event.key === "End" ? 4 : stage + (event.key === "ArrowRight" ? 1 : -1)); } }} />
        {renderState !== "ready" && <div className={styles.staticWorld}><StaticAperture current={stage} arrival={arrival} /><p>{renderState === "loading" ? "Preparing the evidence aperture…" : "Static accessible view · 3D rendering unavailable"}</p></div>}
        <div className={styles.worldShade} aria-hidden="true" />
        <div className={styles.statusCorner}><i aria-hidden="true" /> <span>SIMULATED DATA FLOW / FABRICATED</span></div>
        <div className={styles.worldOverlay}>
          <div className={styles.stationKicker}><span aria-hidden="true" /> HELIXIS CLINICAL INTELLIGENCE WORKSPACE</div>
          <div className={styles.chapterLabel}>{step.number} / 04 <span>{step.name}</span></div>
          <h1 className={styles.worldTitle} key={stage}>{step.first}<br /><span>{step.second}</span></h1>
          <p className={styles.worldDescription}>{step.description}</p>
          <div className={styles.worldActions}>
            <button type="button" className={styles.worldPrimary} onClick={() => selectStage(stage === 4 ? 0 : stage + 1)}>{stage === 0 ? "Explore the evidence" : stage === 4 ? "Return to overview" : "Continue the journey"} <ArrowRight size={17} aria-hidden="true" /></button>
            <Link className={styles.worldSecondary} href="/demo" aria-label="View synthetic product demo">View synthetic demo <ArrowRight size={15} aria-hidden="true" /></Link>
          </div>
          <div className={styles.safetyLine}><ShieldCheck size={14} aria-hidden="true" /> Synthetic evaluation only. No patient data or clinical decisions.</div>
        </div>
        <div className={styles.artAnnotation} data-evidence-state={evidenceEvent}>
          <span className={styles.annotationKicker}>FABRICATED EVIDENCE EVENT</span>
          <div className={styles.eventReadout} aria-live="polite" aria-atomic="true">
            <div><span>A · 28 DEC</span> <strong>ACTIVE</strong></div>
            <div><span>B · 21 DEC</span> <strong className={arrival ? styles.conflictText : undefined}>{arrival ? "STOPPED" : "IN TRANSIT"}</strong></div>
            <strong className={arrival ? styles.conflictText : undefined}>{arrival ? "UNRESOLVED CONFLICT" : "SECOND SOURCE PENDING"}</strong>
          </div>
          <button type="button" onClick={eventAction} className={styles.replayButton}>{manualEvent && !arrival ? "Show arrival" : "Replay evidence event"} <ArrowRight size={13} aria-hidden="true" /></button>
        </div>
        <div className={styles.bottomGuide}>
          <div className={styles.artCaption}><strong>The Evidence Aperture</strong><span>{step.signal}</span><span role="status" aria-live="polite">Station {step.number} of 04 · {step.name}</span></div>
          <div className={styles.chapterControls}>
            <button type="button" className={styles.arrowControl} disabled={stage === 0} onClick={() => selectStage(stage - 1)} aria-label="Previous station"><ArrowLeft size={17} aria-hidden="true" /></button>
            <div className={styles.chapterNav} role="group" aria-label="Workflow stations">
              {stations.map((item, index) => <button key={item.number} type="button" aria-label={item.name} aria-pressed={stage === index} onClick={() => selectStage(index)}><small aria-hidden="true">{item.number}</small><span className={styles.navLong} aria-hidden="true">{item.name}</span><span className={styles.navShort} aria-hidden="true">{item.short}</span></button>)}
            </div>
            <button type="button" className={styles.arrowControl} disabled={stage === 4} onClick={() => selectStage(stage + 1)} aria-label="Next station"><ArrowRight size={17} aria-hidden="true" /></button>
          </div>
          <div className={styles.motionGuide}>
            {renderState === "ready" && <button type="button" className={styles.motionButton} onClick={toggleMotion} aria-label={motion ? "Pause simulated motion" : "Resume simulated motion"}>{motion ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{motion ? "Pause motion" : "Play motion"}</button>}
            <a href="#product" className={styles.skipProduct}>Explore product <ArrowDown size={14} aria-hidden="true" /></a>
            <span>{reduced ? "Reduced motion respected" : "Scroll to travel · drag to orbit"}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
