"use client";

import { useEffect, useState, type FormEvent } from "react";
import { renderSVG } from "uqr";
import type { StartLinkSummary } from "@/private-case/start-links";
import { startLinkText as t } from "@/i18n/start";
import styles from "./StartLinksPanel.module.css";

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
/** The issued links, or null when this owner is not the operator (403) or signed out. */
async function fetchLinks(): Promise<StartLinkSummary[] | null> {
  const response = await fetch("/api/private/start/links", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return null;
  return ((await response.json()) as { links: StartLinkSummary[] }).links;
}

/**
 * The operator's panel for start links. It renders nothing for anyone else: the
 * server answers 403 to owners of spaces that were themselves created by a link.
 */
export default function StartLinksPanel() {
  const [links, setLinks] = useState<StartLinkSummary[] | null>(null);
  const [uses, setUses] = useState("10"), [days, setDays] = useState("14"), [label, setLabel] = useState("");
  const [issued, setIssued] = useState<string | null>(null), [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchLinks().then((value) => { if (active) setLinks(value); });
    return () => { active = false; };
  }, []);
  const load = async () => setLinks(await fetchLinks());

  async function call(body: unknown) {
    const response = await fetch("/api/private/start/links", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }
  async function issue(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(false); setCopied(false);
    try {
      const result = await call({ action: "issue", maxUses: Number(uses), days: Number(days), label }) as { token: string };
      setIssued(`${window.location.origin}/start#code=${result.token}`);
      setLabel("");
      await load();
    } catch { setError(true); } finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true); setError(false);
    try { await call({ action: "revoke", id }); await load(); } catch { setError(true); } finally { setBusy(false); }
  }

  if (links === null) return null;
  return (
    <section className={styles.panel} aria-labelledby="start-links-title">
      <h2 id="start-links-title">{t.title}</h2>
      <p className={styles.intro}>{t.intro}</p>
      <form className={styles.form} onSubmit={issue}>
        <label>{t.uses}<input type="number" min={1} max={100} value={uses} onChange={(event) => setUses(event.target.value)} required /></label>
        <label>{t.days}<input type="number" min={1} max={60} value={days} onChange={(event) => setDays(event.target.value)} required /></label>
        <label>{t.label}<input value={label} maxLength={200} onChange={(event) => setLabel(event.target.value)} /></label>
        <button type="submit" className={styles.primary} disabled={busy}>{t.issue}</button>
      </form>
      {issued && (
        <div className={styles.issued} role="status">
          <div>
            <p>{t.issued}</p>
            <code className={styles.url} data-testid="start-link-url">{issued}</code>
            <button type="button" className={styles.secondary} onClick={() => { void navigator.clipboard?.writeText(issued).then(() => setCopied(true)); }}>{copied ? t.copied : t.copy}</button>
          </div>
          <img className={styles.qr} alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(issued))}`} />
        </div>
      )}
      {error && <p className={styles.error} role="alert">Не получилось. Попробуйте ещё раз.</p>}
      <ul className={styles.list}>
        {links.length === 0 && <li>{t.empty}</li>}
        {links.map((link) => (
          <li key={link.id}>
            <strong>{link.label || "—"}</strong>
            <span>{fill(t.used, { used: String(link.used), max: String(link.maxUses) })}</span>
            <span>{link.revoked ? t.revoked : fill(t.until, { date: day(link.expiresAt) })}</span>
            {link.status === "ready" && <button type="button" className={styles.secondary} disabled={busy} onClick={() => { void revoke(link.id); }}>{t.revoke}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
