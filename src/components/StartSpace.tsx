"use client";

import { useEffect, useState, type FormEvent } from "react";
import styles from "@/app/start/start.module.css";
import { startText as t } from "@/i18n/start";

type Phase =
  | { kind: "checking" }
  | { kind: "form" }
  | { kind: "existing" }
  | { kind: "creating" }
  | { kind: "blocked"; title: string; hint: string }
  | { kind: "failed" };

const CODE_KEY = "fm-start-code";
const blocked = (status: string): Phase =>
  status === "used_up" || status === "START_LINK_USED_UP" ? { kind: "blocked", title: t.usedUp, hint: t.usedUpHint }
    : status === "expired" || status === "START_LINK_EXPIRED" ? { kind: "blocked", title: t.expired, hint: t.expiredHint }
      : { kind: "blocked", title: t.unknown, hint: t.unknownHint };

async function post(body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch("/api/private/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

/** Initial of the name for the centre card of the little family picture. */
const initial = (name: string) => name.trim().charAt(0).toLocaleUpperCase("ru-RU");

function FamilyPicture({ name }: { name: string }) {
  const shown = name.trim();
  return (
    <svg className={styles.family} viewBox="0 0 300 190" role="img" aria-label={shown || t.title}>
      <path className={styles.line} d="M150 118 V96 M150 96 H86 V70 M150 96 H214 V70" />
      <rect className={styles.ghost} x="48" y="22" width="76" height="48" rx="10" />
      <text className={styles.ghostText} x="86" y="50" textAnchor="middle">мама</text>
      <rect className={styles.ghost} x="176" y="22" width="76" height="48" rx="10" />
      <text className={styles.ghostText} x="214" y="50" textAnchor="middle">папа</text>
      <rect className={styles.me} x="84" y="118" width="132" height="62" rx="12" />
      {shown ? <>
        <text className={styles.meInitial} x="150" y="148" textAnchor="middle">{initial(shown)}</text>
        <text className={styles.meName} x="150" y="170" textAnchor="middle">{shown.length > 18 ? `${shown.slice(0, 17)}…` : shown}</text>
      </> : <text className={styles.meName} x="150" y="154" textAnchor="middle">вы</text>}
    </svg>
  );
}

/**
 * Entry by a start link: `/start#code=…`. The code stays in the fragment, which
 * is never sent to the server in the URL; it is posted once to check the link
 * and once to create the person's own space, then the browser goes to the space.
 */
export default function StartSpace() {
  const [code, setCode] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [name, setName] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [birthPlace, setBirthPlace] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);

  useEffect(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get("code");
    if (fromHash) {
      sessionStorage.setItem(CODE_KEY, fromHash);
      // Deferred past the router's own first history sync, which would otherwise put the fragment back.
      window.setTimeout(() => window.history.replaceState(null, "", window.location.pathname), 0);
    }
    const value = fromHash || sessionStorage.getItem(CODE_KEY);
    let cancelled = false;
    (async () => {
      if (!value) { setPhase({ kind: "blocked", title: t.noCode, hint: t.noCodeHint }); return; }
      setCode(value);
      try {
        const [existing, check] = await Promise.all([
          fetch("/api/private/space", { cache: "no-store" }).then((response) => response.ok).catch(() => false),
          post({ action: "check", code: value }),
        ]);
        if (cancelled) return;
        const status = String(check.data.status ?? "");
        if (check.status !== 200) setPhase({ kind: "failed" });
        else if (status !== "ready") setPhase(blocked(status));
        else setPhase(existing ? { kind: "existing" } : { kind: "form" });
      } catch {
        if (!cancelled) setPhase({ kind: "failed" });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!code) return;
    if (!name.trim()) { setFieldError(t.nameRequired); return; }
    if (birthYear && !/^\d{4}$/.test(birthYear.trim())) { setFieldError(t.invalidYear); return; }
    setFieldError(null);
    setPhase({ kind: "creating" });
    try {
      const result = await post({ action: "create", code, name: name.trim(), birthYear: birthYear.trim(), birthPlace: birthPlace.trim() });
      if (result.status === 201) {
        sessionStorage.removeItem(CODE_KEY);
        window.location.replace("/case/explore");
        return;
      }
      if (result.status === 404 || result.status === 410) setPhase(blocked(String(result.data.error ?? "")));
      else setPhase({ kind: "failed" });
    } catch {
      setPhase({ kind: "failed" });
    }
  }

  const busy = phase.kind === "creating";
  return (
    <main className={styles.root}>
      <div className={styles.card}>
        <div className={styles.brand}>{t.brand}</div>
        {phase.kind === "checking" && <div className={styles.notice} aria-live="polite"><p>{t.checking}</p></div>}
        {phase.kind === "blocked" && <div className={styles.notice} role="alert"><h1>{phase.title}</h1><p>{phase.hint}</p></div>}
        {phase.kind === "failed" && <div className={styles.notice} role="alert"><h1>{t.failed}</h1><p>{t.failedHint}</p><button type="button" className={styles.secondary} onClick={() => window.location.reload()}>{t.retry}</button></div>}
        {phase.kind === "existing" && (
          <div className={styles.notice}>
            <h1>{t.existingTitle}</h1>
            <div className={styles.actions}>
              <a className={styles.primary} href="/case/explore" style={{ textAlign: "center", textDecoration: "none" }}>{t.existingOpen}</a>
              <button type="button" className={styles.secondary} onClick={() => setPhase({ kind: "form" })}>{t.existingNew}</button>
            </div>
          </div>
        )}
        {(phase.kind === "form" || phase.kind === "creating") && (
          <>
            <FamilyPicture name={name} />
            <h1 className={styles.title}>{t.title}</h1>
            <p className={styles.lead}>{t.lead}</p>
            <form className={styles.form} onSubmit={submit} noValidate>
              <div className={styles.field}>
                <label htmlFor="start-name">{t.name}</label>
                <input id="start-name" className={`${styles.input} ${styles.nameInput}`} value={name} onChange={(event) => setName(event.target.value)} placeholder={t.namePlaceholder} autoComplete="name" maxLength={200} autoFocus disabled={busy} required />
              </div>
              <div className={styles.row}>
                <div className={styles.field}>
                  <label htmlFor="start-year">{t.birthYear} <span>· {t.birthYearHint}</span></label>
                  <input id="start-year" className={styles.input} value={birthYear} onChange={(event) => setBirthYear(event.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" autoComplete="bday-year" placeholder="1985" disabled={busy} />
                </div>
                <div className={styles.field}>
                  <label htmlFor="start-place">{t.birthPlace} <span>· {t.birthYearHint}</span></label>
                  <input id="start-place" className={styles.input} value={birthPlace} onChange={(event) => setBirthPlace(event.target.value)} maxLength={200} disabled={busy} />
                </div>
              </div>
              {fieldError && <p className={styles.error} role="alert">{fieldError}</p>}
              <button type="submit" className={styles.primary} disabled={busy}>{busy ? t.creating : t.submit}</button>
            </form>
            <p className={styles.privacy}>{t.privacy}</p>
          </>
        )}
      </div>
    </main>
  );
}
