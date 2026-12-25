import { assistantAvailable } from "./storage";

/**
 * Where searches run. "local": this server starts the Codex CLI itself (the
 * founder's computer). "worker": the app only queues jobs in the private store
 * and a separate worker on the founder's computer takes them (hosting).
 * "off": no researcher. FAMILYMIND_RESEARCH chooses explicitly; without it the
 * researcher is local exactly where the assistant is.
 */
export type ResearchMode = "local" | "worker" | "off";

export function researchMode(): ResearchMode {
  const value = process.env.FAMILYMIND_RESEARCH;
  if (value === "off") return "off";
  if (value === "worker") return "worker";
  return assistantAvailable() ? "local" : "off";
}
