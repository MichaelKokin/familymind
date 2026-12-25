import { PrivateCaseError } from "./model";
import { fsStorage } from "./storage-fs";
import { blobStorage } from "./storage-blob";
import type { PrivateStorage, StorageKind } from "./storage-contract";

export { MAX_PRIVATE_CASE_BYTES } from "./storage-contract";
export type { PrivateStorage, StorageKind } from "./storage-contract";

export function storageKind(): StorageKind {
  const value = process.env.FAMILYMIND_STORAGE || "fs";
  if (value !== "fs" && value !== "blob") throw new PrivateCaseError("INVALID_STORAGE_KIND");
  return value;
}

/** Selected per call so tests and operator scripts can switch with the environment. */
export function privateStorage(): PrivateStorage {
  return storageKind() === "blob" ? blobStorage : fsStorage;
}

/** Assistant runs (Codex) need the founder's computer: a local disk, the CLI and its ChatGPT login. */
export function assistantAvailable(): boolean {
  return process.env.FAMILYMIND_ASSISTANT !== "off" && storageKind() === "fs";
}
