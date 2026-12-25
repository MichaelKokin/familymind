import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { assertPrivateId, PrivateCaseError } from "./model";
import { MAX_PRIVATE_CASE_BYTES, type PrivateStorage, type StoredFile } from "./storage-contract";

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function ensureDir(directory: string): Promise<void> {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
  await fs.chmod(directory, 0o700);
}

async function ensureRoot(root: string): Promise<void> {
  if (!path.isAbsolute(root)) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
  await ensureDir(root);
  const [actual, checkout] = await Promise.all([fs.realpath(root), fs.realpath(process.cwd())]);
  if (actual === checkout || actual.startsWith(`${checkout}${path.sep}`)) throw new PrivateCaseError("PRIVATE_DATA_IN_CHECKOUT");
}

/** O_NOFOLLOW on the file and a non-symlink parent: an alias planted in the root never reads outside it. */
async function openRegular(file: string): Promise<fs.FileHandle | null> {
  const parent = await fs.lstat(path.dirname(file)).catch((error: unknown) => {
    if (isErrno(error, "ENOENT")) return null;
    throw new PrivateCaseError("STORAGE_READ_FAILED");
  });
  if (!parent) return null;
  if (!parent.isDirectory() || parent.isSymbolicLink()) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
  try {
    return await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return null;
    throw new PrivateCaseError("STORAGE_READ_FAILED");
  }
}

async function readBounded(handle: fs.FileHandle, limit: number): Promise<Buffer> {
  const stat = await handle.stat();
  if (!stat.isFile() || stat.size > limit) throw new PrivateCaseError("INVALID_STORED_DATA");
  // Bounded reads also handle a file growing after stat without allocating without limit.
  const buffer = Buffer.alloc(Math.min(stat.size, limit) + 1);
  let size = 0;
  while (size < buffer.length) {
    const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
    if (!bytesRead) break;
    size += bytesRead;
  }
  if (size > limit || size !== stat.size) throw new PrivateCaseError("INVALID_STORED_DATA");
  return buffer.subarray(0, size);
}

/** Temp file in the same directory, fsync, then rename (replace) or link (create-only). */
async function writeAtomic(file: string, data: Uint8Array | string, overwrite: boolean): Promise<void> {
  const directory = path.dirname(file);
  await ensureDir(directory);
  const temp = path.join(directory, `.write-${randomUUID()}.tmp`);
  let placed = false;
  try {
    const handle = await fs.open(temp, "wx", 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (overwrite) await fs.rename(temp, file);
    else {
      try {
        await fs.link(temp, file);
      } catch (error) {
        if (isErrno(error, "EEXIST")) throw new PrivateCaseError("ALREADY_EXISTS");
        throw new PrivateCaseError("STORAGE_WRITE_FAILED");
      }
    }
    placed = true;
  } finally {
    if (!placed || !overwrite) await fs.unlink(temp).catch(() => undefined);
  }
  const parent = await fs.open(directory, "r");
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
}

export const fsStorage: PrivateStorage = {
  kind: "fs",
  ensureRoot,
  ensureDir,
  async readJson(file) {
    const handle = await openRegular(file);
    if (!handle) return null;
    try {
      const bytes = await readBounded(handle, MAX_PRIVATE_CASE_BYTES);
      try {
        return JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new PrivateCaseError("INVALID_STORED_DATA");
      }
    } finally {
      await handle.close();
    }
  },
  async writeJson(file, value) {
    const data = JSON.stringify(value, null, 2) + "\n";
    if (Buffer.byteLength(data) > MAX_PRIVATE_CASE_BYTES) throw new PrivateCaseError("CASE_TOO_LARGE");
    await writeAtomic(file, data, true);
  },
  /** Cross-process exclusion: stale locks fail closed, never guessed away. */
  async withLock(directory, key, fn) {
    await ensureDir(directory);
    const filename = path.join(directory, `.${assertPrivateId(key)}.lock`);
    let lock;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        lock = await fs.open(filename, "wx", 0o600);
        break;
      } catch (error) {
        if (!isErrno(error, "EEXIST")) throw new PrivateCaseError("STORAGE_WRITE_FAILED");
        if (attempt === 99) throw new PrivateCaseError("STORE_BUSY");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    if (!lock) throw new PrivateCaseError("STORE_BUSY");
    try {
      return await fn();
    } finally {
      await lock.close();
      await fs.unlink(filename);
    }
  },
  async readBytes(file, limit) {
    const handle = await openRegular(file);
    if (!handle) return null;
    try {
      return await readBounded(handle, limit);
    } finally {
      await handle.close();
    }
  },
  async writeBytes(file, bytes, options = {}) {
    await writeAtomic(file, bytes, options.overwrite ?? true);
  },
  async remove(file) {
    await fs.unlink(file).catch((error: unknown) => {
      if (!isErrno(error, "ENOENT")) throw new PrivateCaseError("STORAGE_WRITE_FAILED");
    });
  },
  async exists(file) {
    try {
      const stat = await fs.lstat(file);
      return stat.isFile() && !stat.isSymbolicLink();
    } catch (error) {
      if (isErrno(error, "ENOENT")) return false;
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    }
  },
  async listFiles(directory) {
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true });
      return entries.filter((entry) => entry.isFile() && !entry.name.startsWith(".")).map((entry) => entry.name).sort();
    } catch (error) {
      if (isErrno(error, "ENOENT")) return [];
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    }
  },
  /** A symbolic link anywhere in the tree stops the listing: an alias must never be copied or followed. */
  async listTree(directory) {
    const top = await fs.lstat(directory).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) return null;
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    });
    if (!top) return [];
    if (!top.isDirectory() || top.isSymbolicLink()) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
    const files: StoredFile[] = [];
    async function walk(current: string, relative: string): Promise<void> {
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const child = path.join(current, entry.name);
        const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) throw new PrivateCaseError("UNSAFE_STORAGE_PATH");
        if (entry.isDirectory()) await walk(child, childRelative);
        else if (entry.isFile()) files.push({ path: childRelative, size: (await fs.stat(child)).size });
      }
    }
    try {
      await walk(directory, "");
    } catch (error) {
      if (error instanceof PrivateCaseError) throw error;
      throw new PrivateCaseError("STORAGE_READ_FAILED");
    }
    return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  },
};
