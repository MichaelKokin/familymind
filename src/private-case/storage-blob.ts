import path from "node:path";
import { assertPrivateId, PrivateCaseError } from "./model";
import { MAX_PRIVATE_CASE_BYTES, type PrivateStorage, type StoredFile } from "./storage-contract";

/**
 * Private root inside a Vercel Blob store (access "private", read-write token in
 * BLOB_READ_WRITE_TOKEN). Keys mirror the on-disk layout relative to the virtual
 * root in FAMILYMIND_PRIVATE_ROOT, so backups, migration and the stores need no
 * second schema. Mutable documents are read from origin (never the CDN cache)
 * and written under a store-side lock object that is created atomically;
 * originals are write-once and may be cached.
 */
const LOCK_TTL_MS = 30_000;
const LOCK_ATTEMPTS = 60;
const MUTABLE_CACHE_SECONDS = 60;
const IMMUTABLE_CACHE_SECONDS = 365 * 24 * 60 * 60;
const heldLocks = new Map<string, string | null>();

type Sdk = typeof import("@vercel/blob");
let sdkPromise: Promise<Sdk> | null = null;
const sdk = () => (sdkPromise ??= import("@vercel/blob"));

function virtualRoot(): string {
  const root = process.env.FAMILYMIND_PRIVATE_ROOT || "";
  if (!path.posix.isAbsolute(root)) throw new PrivateCaseError("BLOB_ROOT_REQUIRED");
  return path.posix.normalize(root);
}

/** Absolute virtual path → store key; anything outside the root is refused. */
export function blobKey(file: string): string {
  const root = virtualRoot();
  const normalized = path.posix.normalize(file);
  if (normalized === root) return "";
  if (!normalized.startsWith(`${root}/`)) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
  const key = normalized.slice(root.length + 1);
  if (!key || key.split("/").some((segment) => !segment || segment === "." || segment === "..")) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
  return key;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && (error.name === "BlobNotFoundError" || /not found|does not exist/i.test(error.message));
}

async function readStream(stream: ReadableStream<Uint8Array>, limit: number): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new PrivateCaseError("INVALID_STORED_DATA");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

async function readKey(key: string, limit: number, fresh: boolean): Promise<Buffer | null> {
  const { get } = await sdk();
  let result;
  try {
    result = await get(key, { access: "private", useCache: !fresh });
  } catch (error) {
    if (isNotFound(error)) return null;
    throw new PrivateCaseError("STORAGE_READ_FAILED");
  }
  if (!result || result.statusCode !== 200) return null;
  if (typeof result.blob.size === "number" && result.blob.size > limit) {
    await result.stream.cancel().catch(() => undefined);
    throw new PrivateCaseError("INVALID_STORED_DATA");
  }
  return readStream(result.stream, limit);
}

/** A lock lost to stale-lock cleanup must never let this process overwrite a newer document. */
async function assertLocksHeld(): Promise<void> {
  if (!heldLocks.size) return;
  const { head } = await sdk();
  for (const [lockKey, etag] of heldLocks) {
    const current = await head(lockKey).catch(() => null);
    if (!current || (etag && current.etag !== etag)) throw new PrivateCaseError("STORE_BUSY");
  }
}

async function putKey(key: string, body: string | Uint8Array, options: { overwrite: boolean; contentType: string; cacheSeconds: number }): Promise<string | null> {
  const { put } = await sdk();
  await assertLocksHeld();
  const payload = typeof body === "string" ? body : Buffer.isBuffer(body) ? body : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  try {
    const result = await put(key, payload, { access: "private", addRandomSuffix: false, allowOverwrite: options.overwrite, contentType: options.contentType, cacheControlMaxAge: options.cacheSeconds });
    return (result as { etag?: string }).etag ?? null;
  } catch {
    if (!options.overwrite) {
      const { head } = await sdk();
      const existing = await head(key).catch(() => null);
      if (existing) throw new PrivateCaseError("ALREADY_EXISTS");
    }
    throw new PrivateCaseError("STORAGE_WRITE_FAILED");
  }
}

export const blobStorage: PrivateStorage = {
  kind: "blob",
  async ensureRoot(root) {
    if (!path.posix.isAbsolute(root) || path.posix.normalize(root) !== virtualRoot()) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
  },
  async ensureDir(directory) {
    blobKey(directory);
  },
  async readJson(file) {
    const bytes = await readKey(blobKey(file), MAX_PRIVATE_CASE_BYTES, true);
    if (bytes === null) return null;
    try {
      return JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new PrivateCaseError("INVALID_STORED_DATA");
    }
  },
  async writeJson(file, value) {
    const data = JSON.stringify(value, null, 2) + "\n";
    if (Buffer.byteLength(data) > MAX_PRIVATE_CASE_BYTES) throw new PrivateCaseError("CASE_TOO_LARGE");
    await putKey(blobKey(file), data, { overwrite: true, contentType: "application/json; charset=utf-8", cacheSeconds: MUTABLE_CACHE_SECONDS });
  },
  async withLock(directory, key, fn) {
    const prefix = blobKey(directory);
    const lockKey = `${prefix ? `${prefix}/` : ""}.${assertPrivateId(key)}.lock`;
    const { put, head, del } = await sdk();
    let acquired: string | null | undefined;
    for (let attempt = 0; attempt < LOCK_ATTEMPTS && acquired === undefined; attempt++) {
      try {
        const result = await put(lockKey, new Date().toISOString(), { access: "private", addRandomSuffix: false, allowOverwrite: false, contentType: "text/plain", cacheControlMaxAge: MUTABLE_CACHE_SECONDS });
        acquired = (result as { etag?: string }).etag ?? null;
      } catch {
        const current = await head(lockKey).catch(() => null);
        if (!current) throw new PrivateCaseError("STORAGE_WRITE_FAILED");
        if (Date.now() - current.uploadedAt.getTime() > LOCK_TTL_MS) {
          // A crashed function left its lock behind; the next writer may take over.
          await del(lockKey).catch(() => undefined);
          continue;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    if (acquired === undefined) throw new PrivateCaseError("STORE_BUSY");
    heldLocks.set(lockKey, acquired);
    try {
      return await fn();
    } finally {
      heldLocks.delete(lockKey);
      await del(lockKey).catch(() => undefined);
    }
  },
  async readBytes(file, limit, options = {}) {
    return readKey(blobKey(file), limit, options.fresh ?? true);
  },
  async writeBytes(file, bytes, options = {}) {
    await putKey(blobKey(file), bytes, { overwrite: options.overwrite ?? true, contentType: "application/octet-stream", cacheSeconds: options.immutable ? IMMUTABLE_CACHE_SECONDS : MUTABLE_CACHE_SECONDS });
  },
  async remove(file) {
    const { del } = await sdk();
    await assertLocksHeld();
    try {
      await del(blobKey(file));
    } catch {
      throw new PrivateCaseError("STORAGE_WRITE_FAILED");
    }
  },
  async exists(file) {
    const { head } = await sdk();
    try {
      await head(blobKey(file));
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    }
  },
  async listFiles(directory) {
    const { list } = await sdk();
    const prefix = blobKey(directory);
    const folder = prefix ? `${prefix}/` : "";
    const names: string[] = [];
    let cursor: string | undefined;
    try {
      do {
        const page = await list({ prefix: folder, mode: "folded", cursor, limit: 1000 });
        for (const blob of page.blobs) {
          const name = blob.pathname.slice(folder.length);
          if (name && !name.includes("/") && !name.startsWith(".")) names.push(name);
        }
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    } catch {
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    }
    return names.sort();
  },
  async listTree(directory) {
    const { list } = await sdk();
    const prefix = blobKey(directory);
    const folder = prefix ? `${prefix}/` : "";
    const files: StoredFile[] = [];
    let cursor: string | undefined;
    try {
      do {
        const page = await list({ prefix: folder, cursor, limit: 1000 });
        for (const blob of page.blobs) {
          const relative = blob.pathname.slice(folder.length);
          // Lock objects and temporaries live in dot-names at any depth; a key that ends in "/" is a folder marker, not a file.
          if (!relative || relative.endsWith("/") || relative.split("/").some((segment) => !segment || segment.startsWith("."))) continue;
          files.push({ path: relative, size: blob.size });
        }
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    } catch {
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    }
    return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  },
};
