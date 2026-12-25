import path from "node:path";
import { assertPrivateId, PrivateCaseError } from "./model";
import { parseResearch } from "./research-model";
import { loadOwnedCase, privateFailure, privateJson } from "./runtime";
import { privateStorage } from "./storage";

export const MAX_RESEARCH_BYTES = 20 * 1024 * 1024;
/** A missing snapshot surfaces as an ENOENT-coded error so callers keep treating it as optional. */
function missingResearch(): Error {
  const error = new Error("research snapshot missing") as Error & { code: string };
  error.code = "ENOENT";
  return error;
}
export async function readResearch(root: string, caseId: string) {
  assertPrivateId(caseId);
  let bytes: Buffer | null;
  try {
    // The snapshot is written by the research pipeline, not by requests; a cached read may lag a re-upload by a minute.
    bytes = await privateStorage().readBytes(path.join(root, "research", `${caseId}.json`), MAX_RESEARCH_BYTES, { fresh: false });
  } catch {
    throw new PrivateCaseError("INVALID_RESEARCH");
  }
  if (bytes === null) throw missingResearch();
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString("utf8")); } catch { throw new PrivateCaseError("INVALID_RESEARCH"); }
  const value = parseResearch(parsed);
  for (const photo of value.photos) {
    const [header, encoded] = photo.dataUrl.split(","); const image = Buffer.from(encoded, "base64");
    const valid = header === "data:image/png;base64" ? image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : header === "data:image/jpeg;base64" ? image[0] === 255 && image[1] === 216 && image[2] === 255 : image.subarray(0,4).toString() === "RIFF" && image.subarray(8,12).toString() === "WEBP";
    if (!valid || image.length > 8 * 1024 * 1024 || image.toString("base64") !== encoded) throw new PrivateCaseError("INVALID_RESEARCH");
  }
  return value;
}
export async function serveResearch(request: Request) {
  let owned;
  try { owned = await loadOwnedCase(request); } catch (error) { return privateFailure(error); }
  try { return privateJson(await readResearch(owned.store.root, owned.value.id)); }
  catch { return privateJson({ error: "RESEARCH_UNAVAILABLE" }, 404); }
}
