"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, CircleHelp, ClipboardCheck, FileText, Layers3, RotateCcw, TriangleAlert } from "lucide-react";
import styles from "@/app/landing.module.css";

type PathSpec = { d: string; color: string; missing?: boolean; begin: number };
const stages = ["Overview", "Records", "Evidence", "Review"] as const;
function Connector({ paths }: { paths: PathSpec[] }) {
  return (
    <svg className={styles.flowConnector} viewBox="0 0 360 30" preserveAspectRatio="none" aria-hidden="true">
      {paths.map(({ d, color, missing, begin }, i) => (
        <g key={i}>
          <path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeDasharray={missing ? "4 4" : undefined} vectorEffect="non-scaling-stroke" />
          {!missing && <circle className={styles.flowParticle} r="4" fill={color} opacity="0">
            <animateMotion path={d} begin={begin + "s"} dur=".95s" fill="remove" />
            <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.12;0.88;1" begin={begin + "s"} dur=".95s" fill="remove" />
          </circle>}
        </g>
      ))}
    </svg>
  );
}

function Overview({ select }: { select: (stage: number) => void }) {
  return (
    <div className={styles.flowDiagram}>
      <button className={styles.flowStageLabel} type="button" onClick={() => select(1)} aria-label="Explore records stage"><span>01</span> FRAGMENTED RECORDS <ArrowRight size={13} aria-hidden="true" /></button>
      <div className={styles.flowSources}>
        <div><FileText size={18} aria-hidden="true" /><strong>Medication list</strong><span className={styles.activeTag}>Active</span></div>
        <div><FileText size={18} aria-hidden="true" /><strong>Discharge summary</strong><span className={styles.stoppedTag}>Stopped</span></div>
        <div><CircleHelp size={18} aria-hidden="true" /><strong>Additional source</strong><span className={styles.unknownTag}>Unavailable</span></div>
      </div>
      <Connector paths={[
        { d: "M60 0 V8 Q60 14 67 14 H173 Q180 14 180 22 V30", color: "#81b6ff", begin: .15 },
        { d: "M180 0 V30", color: "#d5a268", begin: .32 },
        { d: "M300 0 V8 Q300 14 293 14 H187 Q180 14 180 22 V30", color: "#9ba8bb", missing: true, begin: 0 },
      ]} />
      <button type="button" className={styles.flowEngine} onClick={() => select(2)} aria-label="Explore evidence stage">
        <span className={styles.flowEngineIcon}><Layers3 size={24} aria-hidden="true" /></span>
        <span className={styles.flowStageText}><span>02 · HELIXIS EVIDENCE LAYER</span><strong>Link sources · check time and coverage</strong></span><ArrowRight className={styles.flowCheck} size={18} aria-hidden="true" />
      </button>
      <Connector paths={[
        { d: "M180 0 V8 Q180 14 173 14 H97 Q90 14 90 22 V30", color: "#d5a268", begin: 1.42 },
        { d: "M180 0 V8 Q180 14 187 14 H263 Q270 14 270 22 V30", color: "#9ba8bb", begin: 1.5 },
      ]} />
      <div className={styles.flowOutputs}>
        <div className={styles.flowConflict}><TriangleAlert size={19} aria-hidden="true" /><div><strong>Conflict surfaced</strong><small>Active vs stopped</small></div></div>
        <div className={styles.flowUnknown}><CircleHelp size={19} aria-hidden="true" /><div><strong>Coverage gap</strong><small>Missing ≠ absent</small></div></div>
      </div>
      <Connector paths={[
        { d: "M90 0 V8 Q90 14 97 14 H173 Q180 14 180 22 V30", color: "#81b6ff", begin: 2.73 },
        { d: "M270 0 V8 Q270 14 263 14 H187 Q180 14 180 22 V30", color: "#81b6ff", begin: 2.85 },
      ]} />
      <button type="button" className={styles.flowReview} onClick={() => select(3)} aria-label="Explore clinician review stage"><ClipboardCheck size={23} aria-hidden="true" /><span className={styles.flowStageText}><span>03 · CLINICIAN REVIEW</span><strong>Source-linked encounter context</strong><small>Review · document · defer</small></span><ArrowRight className={styles.flowCheck} size={19} aria-hidden="true" /></button>
      <p className={styles.flowSafety}>Unresolved evidence stays visible. No medication change is recommended.</p>
    </div>
  );
}

function StageScene({ stage, direction }: { stage: number; direction: "forward" | "back" }) {
  return (
    <div className={styles.sceneWorld}>
      <article className={styles.scenePanel + " " + (direction === "forward" ? styles.depthForward : styles.depthBack)}>
        <div className={styles.sceneMeta}><span>TRACE DEPTH 0{stage} / 03</span><span className={styles.depthTicks} aria-hidden="true">{[1,2,3].map(step => <i key={step} className={step <= stage ? styles.depthTickActive : undefined} />)}</span></div>
        {stage === 1 ? <>
          <div className={styles.sceneTitle}><FileText size={29} aria-hidden="true" /><div><h3>Enter the source records</h3><p>Three illustrative source states</p></div></div>
          <div className={styles.sceneRows}>
            <div><FileText size={19} aria-hidden="true" /><span><strong>Medication list</strong><small>Recorded 28 Dec · effective 18 Dec</small></span><b className={styles.activeTag}>Active</b></div>
            <div><FileText size={19} aria-hidden="true" /><span><strong>Discharge summary</strong><small>Recorded 21 Dec · effective 20 Dec</small></span><b className={styles.stoppedTag}>Stopped</b></div>
            <div><CircleHelp size={19} aria-hidden="true" /><span><strong>Additional record</strong><small>Source content unavailable</small></span><b className={styles.unknownTag}>Unknown</b></div>
          </div>
          <p className={styles.sceneCallout}>Fabricated records can disagree. Missing records stay identifiable.</p>
        </> : stage === 2 ? <>
          <div className={styles.sceneTitle}><Layers3 size={29} aria-hidden="true" /><div><h3>Enter the evidence layer</h3><p>Source identity · time · coverage</p></div></div>
          <div className={styles.sceneGraph}>
            <div><span>Source A</span><b className={styles.activeTag}>Active</b></div>
            <div><span>Source B</span><b className={styles.stoppedTag}>Stopped</b></div>
          </div>
          <Connector paths={[{ d: "M90 0 V8 Q90 14 97 14 H173 Q180 14 180 22 V30", color: "#81b6ff", begin: .2 }, { d: "M270 0 V8 Q270 14 263 14 H187 Q180 14 180 22 V30", color: "#d5a268", begin: .34 }]} />
          <div className={styles.sceneConflict}><TriangleAlert size={23} aria-hidden="true" /><div><strong>Conflict preserved</strong><small>Two contradictory assertions · not established</small></div></div>
          <p className={styles.sceneCallout}>Coverage: additional source unavailable. Do not infer absence.</p>
          <a className={styles.textLink} href="#evidence-example">Inspect the sample records <ArrowDown size={16} aria-hidden="true" /></a>
        </> : <>
          <div className={styles.sceneTitle}><ClipboardCheck size={29} aria-hidden="true" /><div><h3>Enter clinician review</h3><p>Source-linked encounter context</p></div></div>
          <div className={styles.sceneRows}>
            <div><FileText size={19} aria-hidden="true" /><span><strong>Inspect contributing assertions</strong><small>Source and timing stay available</small></span></div>
            <div><TriangleAlert size={19} aria-hidden="true" /><span><strong>Conflict remains unresolved</strong><small>Additional coverage is unknown</small></span></div>
            <div><ClipboardCheck size={19} aria-hidden="true" /><span><strong>Review choices</strong><small>Review · document · defer</small></span></div>
          </div>
          <p className={styles.sceneCallout}>This illustration records no clinical decision. No medication change is recommended.</p>
        </>}
      </article>
    </div>
  );
}

export function EvidenceFlow() {
  const [cycle, setCycle] = useState(0);
  const [stage, setStage] = useState(0);
  const stageButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  function select(next: number) {
    if (next === stage) return;
    setDirection(next > stage ? "forward" : "back");
    setStage(next);
  }
  function selectFromDiagram(next: number) {
    select(next);
    stageButtons.current[next]?.focus();
  }
  return (
    <figure className={styles.flow} aria-labelledby="flow-caption">
      <div className={styles.flowHeader}>
        <div><span className={styles.flowKicker}><span aria-hidden="true" /> INTERACTIVE SYNTHETIC WORKFLOW</span><h2>Explore the evidence</h2></div>
        {stage === 0 && <button type="button" className={styles.replayButton} onClick={() => setCycle(value => value + 1)} aria-label="Replay synthetic evidence flow"><RotateCcw size={16} aria-hidden="true" /> Replay</button>}
      </div>
      <div className={styles.stageNavigation} role="group" aria-label="Workflow stages">
        {stages.map((label, index) => <button key={label} type="button" ref={node => { stageButtons.current[index] = node; }} aria-pressed={stage === index} aria-controls="workflow-scene" onClick={() => select(index)}>{index > 0 && <span aria-hidden="true">0{index} </span>}{label}</button>)}
      </div>
      <div id="workflow-scene" className={styles.flowScene}>
        {stage === 0 ? <Overview key={cycle} select={selectFromDiagram} /> : <StageScene key={stage} stage={stage} direction={direction} />}
      </div>
      <div className={styles.flowControls}>
        <button type="button" disabled={stage === 0} onClick={() => { select(stage - 1); if (stage === 1) stageButtons.current[0]?.focus(); }}><ArrowLeft size={16} aria-hidden="true" /> Back</button>
        <span role="status" aria-live="polite">{stage === 0 ? "Select a stage to explore" : "Depth " + stage + " of 3 · " + stages[stage]}</span>
        <button type="button" onClick={() => select(stage === 3 ? 0 : stage + 1)}>{stage === 3 ? "Overview" : "Next"} <ArrowRight size={16} aria-hidden="true" /></button>
      </div>
      <figcaption id="flow-caption" className={styles.previewCaption}>Illustrative synthetic records, not a patient chart.<a href="#evidence-example">Inspect sample evidence <ArrowDown size={15} aria-hidden="true" /></a></figcaption>
    </figure>
  );
}
