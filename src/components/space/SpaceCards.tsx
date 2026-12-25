"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { AncestryBranch } from "@/private-case/ancestry-layout";
import type { MaterialKind } from "@/private-case/space-model";
import { exploreText as t } from "@/i18n/explore";
import { spaceText as s } from "@/i18n/space";
import styles from "@/app/case/explore/space.module.css";
import { template } from "./space-client";

export type PersonCardData = {
  card: "person";
  title: string;
  dates: string;
  place: string;
  status: string;
  path: string;
  branch: AncestryBranch | "beyond";
  image?: string;
  repeated: boolean;
  origin: "snapshot" | "space";
  /** Show the "added by you" badge only when researched cards sit next to added ones. */
  showOrigin: boolean;
  materialCount: number;
  isNew: boolean;
  onActivate: () => void;
  [key: string]: unknown;
};
export type MaterialCardData = {
  card: "material";
  title: string;
  kind: MaterialKind;
  kindLabel: string;
  image?: string;
  caption: string;
  people: string;
  external: boolean;
  isNew: boolean;
  onActivate: () => void;
  [key: string]: unknown;
};
export type FindCardData = {
  card: "find";
  title: string;
  about: string;
  source: string;
  why: string;
  isNew: boolean;
  onActivate: () => void;
  [key: string]: unknown;
};
export type CardData = PersonCardData | MaterialCardData | FindCardData;
export type SpaceFlowNode = Node<CardData>;

export const materialSymbol: Record<MaterialKind, string> = { photo: "▣", document: "▤", note: "✎", link: "↗" };

/** Photo-first person card: the photograph, the kinship in plain words, the name, the dates.
 * Evidence status stays in the panel; the card only says how many materials sit next to the person. */
function PersonCard({ data, selected }: NodeProps<SpaceFlowNode>) {
  if (data.card !== "person") return null;
  const owner = data.branch === "owner";
  const meta = [data.materialCount > 0 ? template(s.materialCount, { count: String(data.materialCount) }) : "", data.repeated ? `↔ ${t.sharedAncestor}` : ""].filter(Boolean).join(" · ");
  return (
    <div className={`${styles.personCard} ${styles[data.branch]} ${selected ? styles.selectedCard : ""} ${data.isNew ? styles.isNew : ""}`}>
      <Handle id="parents" type="target" position={Position.Top} />
      <Handle id="side-in" type="target" position={Position.Left} />
      <button type="button" className={styles.cardButton} onClick={data.onActivate} aria-label={`${data.title}, ${data.path}, ${data.dates}`}>
        <div className={styles.cardMedia}>
          {data.image ? <img className={styles.personPhoto} src={data.image} alt="" /> : <span className={styles.personInitial} aria-hidden="true">{data.title.slice(0, 1)}</span>}
          {owner && <span className={styles.cardTag}>{data.path}</span>}
          {data.origin === "space" && data.showOrigin && !owner && <span className={styles.ownerBadge}>{s.spaceRecord}</span>}
        </div>
        <div className={styles.cardBody}>
          {!owner && <span className={styles.cardPath} title={data.path}>{data.path}</span>}
          <strong className={styles.personName}>{data.title}</strong>
          <span className={styles.cardDates}>{data.dates}</span>
          {data.place && <span className={styles.cardPlace} title={data.place}>{data.place}</span>}
          {meta && <span className={styles.cardMeta} title={meta}>{meta}</span>}
        </div>
      </button>
      <Handle id="child" type="source" position={Position.Bottom} />
      <Handle id="side-out" type="source" position={Position.Right} />
    </div>
  );
}

function MaterialCard({ data, selected }: NodeProps<SpaceFlowNode>) {
  if (data.card !== "material") return null;
  return (
    <div className={`${styles.materialCard} ${selected ? styles.selectedMaterial : ""} ${data.isNew ? styles.isNew : ""}`}>
      <Handle id="out" type="source" position={Position.Left} />
      <button type="button" className={styles.materialButton} onClick={data.onActivate} aria-label={`${data.kindLabel}: ${data.title}`}>
        {data.image ? <img className={styles.materialStrip} src={data.image} alt="" loading="lazy" /> : <div className={styles.materialPlaceholder}><span className={styles.materialIcon} aria-hidden="true">{materialSymbol[data.kind]}</span></div>}
        <div className={styles.materialBody}>
          <span className={styles.materialKind}>{data.kindLabel}{data.external ? ` · ${s.externalShort}` : ""}</span>
          <strong className={styles.materialTitle}>{data.title}</strong>
          <span className={styles.materialMeta} title={data.caption}>{data.caption}</span>
          <span className={styles.materialMeta}>{data.people || s.unlinked}</span>
        </div>
      </button>
    </div>
  );
}

function FindCard({ data, selected }: NodeProps<SpaceFlowNode>) {
  if (data.card !== "find") return null;
  return (
    <div className={`${styles.findCard} ${selected ? styles.selectedFind : ""} ${data.isNew ? styles.isNew : ""}`}>
      <Handle id="out" type="source" position={Position.Left} />
      <button type="button" className={styles.findButton} onClick={data.onActivate} aria-label={`${s.findKind}: ${data.title}`}>
        <span className={styles.findEyebrow}>✦ {s.findKind}</span>
        <strong className={styles.findTitle}>{data.title}</strong>
        <span className={styles.findMeta}>{s.findAbout}: {data.about || "—"}</span>
        <span className={styles.findMeta}>{s.findSource}: {data.source}</span>
        <span className={styles.findWhy}>{data.why}</span>
        <span className={styles.findAction}>{s.findCheck}</span>
      </button>
    </div>
  );
}

export const spaceNodeTypes = { person: PersonCard, material: MaterialCard, find: FindCard };
