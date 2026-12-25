"use client";

import FamilyChat from "../FamilyChat";
import type { ResearchJob } from "@/private-case/research-jobs";
import type { ComposedPerson, SpaceComposition } from "@/private-case/space-layout";
import type { SpaceFind } from "@/private-case/space-model";
import { familyPageText as p } from "@/i18n/family-page";
import styles from "./FamilyPage.module.css";
import { template } from "./space-client";
import { humanText } from "./SpacePanel";

type Decision = "accepted" | "contested" | "rejected";
type Strength = "strong" | "possible" | "weak";
const ACTIVE = new Set(["queued", "running"]);
const WORKER_WAIT_MS = 45_000;
const plural = (count: number, forms: readonly [string, string, string]) => {
  const tail = count % 100, last = count % 10;
  return `${count} ${tail >= 11 && tail <= 14 ? forms[2] : last === 1 ? forms[0] : last >= 2 && last <= 4 ? forms[1] : forms[2]}`;
};
/** The researcher writes its own rating and the mismatch into the find's explanation; the page shows them apart. */
function readWhy(why: string): { text: string; mismatch: string; strength: Strength | null } {
  const lines = why.split("\n");
  let strength: Strength | null = null, mismatch = "";
  const rest: string[] = [];
  for (const line of lines) {
    const rating = /^Оценка исследователя: (.+?)\.?$/.exec(line.trim());
    if (rating) { strength = rating[1].startsWith("сильн") ? "strong" : rating[1].startsWith("возможн") ? "possible" : "weak"; continue; }
    const miss = /^Не совпадает или не проверено: (.*)$/.exec(line.trim());
    if (miss) { mismatch = miss[1]; continue; }
    rest.push(line);
  }
  return { text: rest.join("\n").trim(), mismatch, strength };
}
const order: Record<Strength, number> = { strong: 0, possible: 1, weak: 2 };
/** On hosting, a search queued this long means the worker computer is probably off. */
const queuedTooLong = (job: ResearchJob, mode: FamilyPageProps["researchMode"]) => mode === "worker" && job.status === "queued" && Date.now() - Date.parse(job.createdAt) > WORKER_WAIT_MS;

export type FamilyPageProps = {
  title: string;
  composition: SpaceComposition;
  photoCount: number;
  readOnly: boolean;
  busy: boolean;
  jobs: ResearchJob[];
  researchMode?: "local" | "worker" | "off";
  chatAvailable: boolean;
  kinOf: (person: ComposedPerson) => string;
  imageOf: (person: ComposedPerson) => string | undefined;
  onStartResearch: (personId: string) => void;
  onDecide: (findId: string, decision: Decision, reason: string) => void;
  onOpenPerson: (personId: string) => void;
  onOpenMap: () => void;
  onAddRelative: () => void;
  onAddPhoto: () => void;
};

function FindCard({ find, person, readOnly, busy, onDecide }: { find: SpaceFind; person: ComposedPerson | undefined; readOnly: boolean; busy: boolean; onDecide: FamilyPageProps["onDecide"] }) {
  const why = readWhy(find.why);
  const decided = find.status !== "candidate";
  return (
    <article className={`${styles.find} ${decided ? styles.findDecided : ""}`} data-testid="family-find" data-status={find.status}>
      <div className={styles.findHead}>
        {why.strength && <span className={`${styles.strength} ${styles[`strength_${why.strength}`]}`}>{p.finds.strength[why.strength]}</span>}
        {decided && <span className={styles.decided}>{p.finds.decided[find.status as Decision]}</span>}
      </div>
      <h3 className={styles.findTitle}>{find.title}</h3>
      <p className={styles.findSource}>{[find.source.title, find.source.dateText, find.source.locator].filter(Boolean).join(" · ")}</p>
      {find.source.excerpt && <blockquote className={styles.excerpt}>{find.source.excerpt}</blockquote>}
      {!decided && why.text && <div className={styles.why}><strong>{p.finds.why}</strong><p>{why.text}</p></div>}
      {!decided && why.mismatch && <div className={styles.why}><strong>{p.finds.mismatch}</strong><p>{why.mismatch}</p></div>}
      <div className={styles.findActions}>
        {find.source.url && <a className={styles.sourceLink} href={find.source.url} target="_blank" rel="noopener noreferrer">{p.finds.open} ↗</a>}
        {!decided && !readOnly && <>
          <button type="button" className={styles.yes} disabled={busy} onClick={() => onDecide(find.id, "accepted", p.finds.reasons.accepted)}>{p.finds.yes}</button>
          <button type="button" disabled={busy} onClick={() => onDecide(find.id, "contested", p.finds.reasons.contested)}>{p.finds.unsure}</button>
          <button type="button" disabled={busy} onClick={() => onDecide(find.id, "rejected", p.finds.reasons.rejected)}>{p.finds.no}</button>
        </>}
      </div>
      {person && decided && <p className={styles.findAbout}>{template(p.finds.about, { name: person.name })}</p>}
    </article>
  );
}

/**
 * The first screen after entry: who is in the family, what the researcher is
 * doing right now, every find as a card with a one-tap decision, and the helper.
 * The canvas stays one tap away for those who want to arrange the family.
 */
export default function FamilyPage(props: FamilyPageProps) {
  const { composition, jobs, readOnly, busy } = props;
  const byId = new Map(composition.people.map((person) => [person.id, person]));
  const root = composition.rootPersonId ? byId.get(composition.rootPersonId) : undefined;
  const recent = [...jobs].reverse().slice(0, 8);
  const running = recent.find((job) => job.status === "running") ?? recent.find((job) => job.status === "queued");
  const doneJobs = recent.filter((job) => !ACTIVE.has(job.status));
  const searches = recent.reduce((sum, job) => sum + job.searches, 0);
  const finds = composition.finds.filter((find) => !find.removedAt);
  const pending = finds.filter((find) => find.status === "candidate");
  const decided = finds.filter((find) => find.status !== "candidate");
  const strengthOf = (find: SpaceFind) => readWhy(find.why).strength ?? "possible";
  const strongOrPossible = pending.filter((find) => strengthOf(find) !== "weak").sort((a, b) => order[strengthOf(a)] - order[strengthOf(b)]);
  const weak = pending.filter((find) => strengthOf(find) === "weak");
  const groups = new Map<string, SpaceFind[]>();
  for (const find of strongOrPossible) { const key = find.personIds[0] ?? ""; groups.set(key, [...(groups.get(key) ?? []), find]); }
  const searchable = composition.people.filter((person) => person.livingStatus === "deceased" && person.id !== composition.rootPersonId && !jobs.some((job) => job.personId === person.id && ACTIVE.has(job.status)));
  const step = running ? [...running.steps].reverse().find((item) => item.kind !== "note") : undefined;
  const waiting = Boolean(running && queuedTooLong(running, props.researchMode));
  const family = composition.people.filter((person) => person.id !== composition.rootPersonId);

  return (
    <div className={styles.page} data-testid="family-page">
      <section className={styles.hero}>
        {root && (props.imageOf(root) ? <img className={styles.heroPhoto} src={props.imageOf(root)} alt="" /> : <span className={styles.heroInitial} aria-hidden="true">{root.name.slice(0, 1)}</span>)}
        <div>
          <h1 className={styles.title}>{props.title}</h1>
          <p className={styles.heroLine}>{[root ? `${p.centre}: ${root.name}` : "", plural(composition.people.length, p.people), props.photoCount ? plural(props.photoCount, p.photos) : ""].filter(Boolean).join(" · ")}</p>
        </div>
      </section>

      {(jobs.length > 0 || (props.researchMode !== "off" && !readOnly)) && (
        <section className={`${styles.researcher} ${running ? styles.researcherActive : ""}`} data-testid="family-researcher">
          <div className={styles.researcherHead}>
            {running && <span className={styles.pulse} aria-hidden="true" />}
            <strong>{running ? template(p.researcher.running, { name: running.personName }) : doneJobs.length ? (pending.length ? template(p.researcher.found, { count: String(pending.length) }) : p.researcher.nothing) : p.researcher.title}</strong>
            {running && <span className={styles.progress}>{template(p.researcher.progress, { done: String(doneJobs.length), total: String(recent.length) })}</span>}
          </div>
          {running && step && <p className={styles.step}>{template(step.kind === "search" ? p.researcher.query : p.researcher.opened, { text: step.text })}</p>}
          {waiting && <p className={styles.step}>{p.researcher.waitingWorker}</p>}
          {searches > 0 && <p className={styles.muted}>{template(p.researcher.checked, { count: String(searches) })}</p>}
          {!readOnly && props.researchMode !== "off" && searchable.length > 0 && (
            <details className={styles.searchMore}><summary>{p.researcher.searchMore} {searchable.length}</summary><div>{searchable.slice(0, 8).map((person) => <button key={person.id} type="button" onClick={() => props.onStartResearch(person.id)}>{person.name}</button>)}</div></details>
          )}
          <p className={styles.method}>{p.researcher.method}</p>
        </section>
      )}

      <section className={styles.section} data-testid="family-finds">
        <h2 className={styles.sectionTitle}>{p.finds.title}{pending.length ? <span className={styles.count}>{pending.length}</span> : null}</h2>
        {!pending.length && <p className={styles.muted}>{running ? p.finds.waiting : p.finds.none}</p>}
        {[...groups.entries()].map(([personId, items]) => {
          const person = byId.get(personId);
          return (
            <div key={personId} className={styles.findGroup}>
              {person && <button type="button" className={styles.personChip} onClick={() => props.onOpenPerson(person.id)}>
                {props.imageOf(person) ? <img src={props.imageOf(person)} alt="" /> : <span aria-hidden="true">{person.name.slice(0, 1)}</span>}
                <span><strong>{person.name}</strong><small>{[props.kinOf(person), humanText(person.dateText)].filter(Boolean).join(" · ")}</small></span>
              </button>}
              {items.map((find) => <FindCard key={find.id} find={find} person={person} readOnly={readOnly} busy={busy} onDecide={props.onDecide} />)}
            </div>
          );
        })}
        {weak.length > 0 && <details className={styles.more}><summary>{template(p.finds.weakGroup, { count: String(weak.length) })}</summary>{weak.map((find) => <FindCard key={find.id} find={find} person={byId.get(find.personIds[0] ?? "")} readOnly={readOnly} busy={busy} onDecide={props.onDecide} />)}</details>}
        {decided.length > 0 && <details className={styles.more}><summary>{template(p.finds.decidedGroup, { count: String(decided.length) })}</summary>{decided.map((find) => <FindCard key={find.id} find={find} person={byId.get(find.personIds[0] ?? "")} readOnly={readOnly} busy={busy} onDecide={props.onDecide} />)}</details>}
        {pending.length > 0 && <p className={styles.note}>{p.finds.note}</p>}
      </section>

      <section className={styles.section}>
        <div className={styles.sectionRow}>
          <h2 className={styles.sectionTitle}>{p.family.title}</h2>
          <button type="button" className={styles.linkButton} onClick={props.onOpenMap}>{p.family.openMap} →</button>
        </div>
        <div className={styles.people}>
          {family.map((person) => (
            <button key={person.id} type="button" className={styles.personCard} onClick={() => props.onOpenPerson(person.id)}>
              {props.imageOf(person) ? <img src={props.imageOf(person)} alt="" /> : <span className={styles.initial} aria-hidden="true">{person.name.slice(0, 1)}</span>}
              <span className={styles.personKin}>{props.kinOf(person)}</span>
              <strong>{person.name}</strong>
              <small>{humanText(person.dateText)}</small>
            </button>
          ))}
        </div>
        {!readOnly && <div className={styles.addRow}>
          <button type="button" onClick={props.onAddRelative}>＋ {p.family.addRelative}</button>
          <button type="button" onClick={props.onAddPhoto}>＋ {p.family.addPhoto}</button>
        </div>}
      </section>

      {props.chatAvailable && !readOnly && (
        <section className={styles.section} data-testid="family-ask">
          <h2 className={styles.sectionTitle}>{p.ask.title}</h2>
          <p className={styles.muted}>{p.ask.hint}</p>
          <div className={styles.chat}><FamilyChat mode="private" /></div>
        </section>
      )}
    </div>
  );
}
