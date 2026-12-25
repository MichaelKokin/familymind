/** Upper bound for any JSON document the private stores read or write. */
export const MAX_PRIVATE_CASE_BYTES = 4 * 1024 * 1024;

export type StorageKind = "fs" | "blob";

/** One regular file inside a directory tree: posix path relative to the listed directory and its size in bytes. */
export type StoredFile = { path: string; size: number };

/**
 * The private root as a storage contract. Paths are absolute: on the founder's
 * computer they are real directories; on a hosted deployment without a disk
 * they are virtual keys under FAMILYMIND_PRIVATE_ROOT inside a private object
 * store. Every store module goes through this interface, so the evidence model,
 * revisions, backups and access checks behave the same in both modes.
 */
export interface PrivateStorage {
  readonly kind: StorageKind;
  /** The root must be an absolute path (never inside the checkout on a disk). */
  ensureRoot(root: string): Promise<void>;
  /** Directories are private (0700) on a disk and plain key prefixes in a store. */
  ensureDir(directory: string): Promise<void>;
  /** Latest version of a JSON document, or null when it does not exist. */
  readJson(file: string): Promise<unknown | null>;
  /** Atomic replace of a JSON document. */
  writeJson(file: string, value: unknown): Promise<void>;
  /** Cross-process exclusion for read-modify-write sequences under one directory. */
  withLock<T>(directory: string, key: string, fn: () => Promise<T>): Promise<T>;
  /** Bounded read of a binary or text file; null when missing. `fresh` bypasses caches. */
  readBytes(file: string, limit: number, options?: { fresh?: boolean }): Promise<Buffer | null>;
  /** Writes bytes; `overwrite: false` makes the write create-only (immutable originals). */
  writeBytes(file: string, bytes: Uint8Array, options?: { overwrite?: boolean; immutable?: boolean }): Promise<void>;
  /** Removes a file this process created; missing files are not an error. */
  remove(file: string): Promise<void>;
  /** True for an existing regular file. */
  exists(file: string): Promise<boolean>;
  /** Names of regular files directly inside a directory; missing directory → []. */
  listFiles(directory: string): Promise<string[]>;
  /** Every regular file under a directory at any depth, sorted by path; dot-files (locks, temporaries) are skipped; missing directory → []. */
  listTree(directory: string): Promise<StoredFile[]>;
}
