"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ResearchJob } from "@/private-case/research-jobs";
import { researcherText as r } from "@/i18n/researcher";
import styles from "@/app/case/explore/space.module.css";
import { template } from "./space-client";

type ResearchState = { available: boolean; mode?: "local" | "worker" | "off"; jobs: ResearchJob[] };
/** A queued search older than this, on hosting, means the worker computer is probably off. */
const WORKER_WAIT_MS = 45_000;
const waitingForWorker = (job: ResearchJob, mode: ResearchState["mode"]) => mode === "worker" && job.status === "queued" && Date.now() - Date.parse(job.createdAt) > WORKER_WAIT_MS;
const ACTIVE = new Set(["queued", "running"]);

async function fetchResearch(): Promise<ResearchState | null> {
  const response = await fetch("/api/private/space/research", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return null;
  return (await response.json()) as ResearchState;
}

/**
 * Live searches of the space. Polls while a search is queued or running and
 * calls `onFinished` when one ends, so the space reloads with the new finds.
 */
export function useResearch(onFinished: () => void) {
  const [state, setState] = useState<ResearchState>({ available: false, jobs: [] });
  const [tick, setTick] = useState(0);
  const finished = useRef(onFinished);
  useEffect(() => { finished.current = onFinished; }, [onFinished]);
  const known = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    let active = true;
    void fetchResearch().then((next) => {
      if (!active || !next) return;
      let ended = false;
      for (const job of next.jobs) {
        const before = known.current.get(job.id);
        if (before && ACTIVE.has(before) && !ACTIVE.has(job.status)) ended = true;
        known.current.set(job.id, job.status);
      }
      setState(next);
      if (ended) finished.current();
    });
    return () => { active = false; };
  }, [tick]);
  const running = state.jobs.some((job) => ACTIVE.has(job.status));
  useEffect(() => {
    if (!running) return;
    // On hosting every poll is a counted read of the store: poll the worker's progress less often there.
    const timer = window.setTimeout(() => setTick((value) => value + 1), state.mode === "worker" ? 8000 : 2500);
    return () => window.clearTimeout(timer);
  }, [running, tick, state.mode]);
  const start = useCallback(async (personId: string, question?: string) => {
    const response = await fetch("/api/private/space/research", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ personId, ...(question ? { question } : {}) }) }).catch(() => null);
    setTick((value) => value + 1);
    if (response?.ok) return true;
    const failure = await response?.json().catch(() => null) as { error?: string } | null | undefined;
    return failure?.error === "RESEARCH_ALREADY_RUNNING";
  }, []);
  const activePersonIds = new Set(state.jobs.filter((job) => ACTIVE.has(job.status)).map((job) => job.personId));
  return { ...state, start, activePersonIds };
}

const errorText = (code: string) => (r.errors as Record<string, string>)[code] ?? r.errors.generic;

function JobLine({ job, mode, onOpenFind, onRetry }: { job: ResearchJob; mode: ResearchState["mode"]; onOpenFind: (findId: string) => void; onRetry: (personId: string, question?: string) => void }) {
  const lastSteps = job.steps.filter((step) => step.kind !== "note").slice(-2);
  const title = job.status === "running" ? template(r.running, { name: job.personName })
    : job.status === "queued" ? template(r.queued, { name: job.personName })
      : job.status === "found" ? template(r.found, { name: job.personName, count: String(job.findIds.length) })
        : job.status === "nothing" ? template(r.nothing, { name: job.personName })
          : job.status === "cancelled" ? template(r.cancelled, { name: job.personName })
            : template(r.failed, { name: job.personName });
  return (
    <li className={`${styles.researchJob} ${styles[`research_${job.status}`] ?? ""}`} data-testid="research-job" data-status={job.status}>
      <div className={styles.researchJobHead}>
        {ACTIVE.has(job.status) && <span className={styles.researchPulse} aria-hidden="true" />}
        <strong>{title}</strong>
        {job.searches > 0 && <span className={styles.researchCount}>{template(r.searches, { count: String(job.searches) })}</span>}
      </div>
      <p className={styles.researchSummary}>{job.question}</p>
      {job.status === "running" && lastSteps.map((step, index) => <p key={`${step.at}-${index}`} className={styles.researchStep}>{template(step.kind === "search" ? r.stepSearch : r.stepOpen, { text: step.text })}</p>)}
      {(job.status === "found" || job.status === "nothing") && job.summary && <p className={styles.researchSummary}>{job.summary}</p>}
      {job.status === "failed" && <p className={styles.researchSummary}>{errorText(job.error)}</p>}
      {waitingForWorker(job, mode) && <p className={styles.researchSummary}>{r.waitingWorker}</p>}
      <div className={styles.researchActions}>
        {job.status === "found" && job.findIds[0] && <button type="button" onClick={() => onOpenFind(job.findIds[0])}>{r.open}</button>}
        {(job.status === "failed" || job.status === "nothing") && <button type="button" onClick={() => onRetry(job.personId, job.question)}>{r.retry}</button>}
      </div>
    </li>
  );
}

/** The researcher's block in the assistant: what it is looking for right now and what it found. */
export function ResearcherActivity({ jobs, mode, onOpenFind, onRetry }: { jobs: ResearchJob[]; mode?: ResearchState["mode"]; onOpenFind: (findId: string) => void; onRetry: (personId: string, question?: string) => void }) {
  if (!jobs.length) return null;
  const shown = [...jobs].reverse().slice(0, 4);
  return (
    <div className={styles.researcher} data-testid="researcher">
      <div className={styles.researcherHead}><span className={styles.eyebrow}>{r.title}</span></div>
      <ul className={styles.researchJobs}>{shown.map((job) => <JobLine key={job.id} job={job} mode={mode} onOpenFind={onOpenFind} onRetry={onRetry} />)}</ul>
      <p className={styles.researchMethod}>{r.method}</p>
    </div>
  );
}

/**
 * One line over the family while the researcher works: who is being searched and
 * the last real query. After the searches it says what came of them.
 */
export function ResearcherStrip({ jobs, mode, onOpenFind, onRetry }: { jobs: ResearchJob[]; mode?: ResearchState["mode"]; onOpenFind: (findId: string) => void; onRetry: (personId: string, question?: string) => void }) {
  if (!jobs.length) return null;
  const recent = [...jobs].reverse().slice(0, 6);
  const running = recent.find((job) => job.status === "running") ?? recent.find((job) => job.status === "queued");
  const done = recent.filter((job) => !ACTIVE.has(job.status));
  const findIds = done.flatMap((job) => job.findIds);
  const searches = recent.reduce((sum, job) => sum + job.searches, 0);
  if (running) {
    const step = [...running.steps].reverse().find((item) => item.kind !== "note");
    return (
      <div className={styles.researchStrip} role="status" data-testid="research-strip">
        <span className={styles.researchPulse} aria-hidden="true" />
        <div className={styles.researchStripText}>
          <strong>{template(r.strip.running, { name: running.personName })}</strong>
          {step ? <span>{template(step.kind === "search" ? r.stepSearch : r.stepOpen, { text: step.text })}</span> : waitingForWorker(running, mode) ? <span>{r.waitingWorker}</span> : null}
        </div>
        <span className={styles.researchStripMeta}>{template(r.strip.progress, { done: String(done.length), total: String(recent.length) })}</span>
      </div>
    );
  }
  const failedOnly = done.every((job) => job.status === "failed" || job.status === "cancelled");
  return (
    <div className={`${styles.researchStrip} ${findIds.length ? styles.researchStripFound : ""}`} role="status" data-testid="research-strip">
      <div className={styles.researchStripText}>
        <strong>{findIds.length ? template(r.strip.found, { count: String(findIds.length) }) : failedOnly ? r.strip.failed : r.strip.nothing}</strong>
        {searches > 0 && <span>{template(r.strip.checked, { count: String(searches) })}</span>}
      </div>
      {findIds.length > 0 && <button type="button" onClick={() => onOpenFind(findIds[0])}>{r.open}</button>}
      {!findIds.length && failedOnly && <button type="button" onClick={() => onRetry(done[0].personId, done[0].question)}>{r.retry}</button>}
    </div>
  );
}
