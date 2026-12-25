import { createHash } from "node:crypto";

type Item = { bytes: Buffer; etag: string; uploadedAt: Date; contentType: string; cacheControlMaxAge: number; allowOverwrite: boolean };
type ListOptions = { prefix?: string; mode?: string; cursor?: string; limit?: number };

/** In-memory stand-in for the Vercel Blob API with the semantics the backend relies on:
 * create-only puts fail when the key exists, head and list see every write at once, get streams bytes,
 * list pages with a cursor (`__pageSize` forces small pages). Test hooks: `__failures` breaks the next
 * N reads of a key mid-stream like a dropped connection; `__beforeGet` runs before every read. */
export function createBlobStand() {
  const store = new Map<string, Item>();
  const calls: string[] = [];
  const failures = new Map<string, number>();
  const settings: { pageSize: number | null; beforeGet: ((pathname: string) => void) | null } = { pageSize: null, beforeGet: null };
  class BlobError extends Error {}
  class BlobNotFoundError extends BlobError { constructor() { super("Vercel Blob: The requested blob does not exist"); this.name = "BlobNotFoundError"; } }
  class BlobAccessError extends BlobError { constructor(message: string) { super(message); this.name = "BlobAccessError"; } }
  const toBuffer = (body: unknown): Buffer => typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(body as Uint8Array);
  const meta = (pathname: string, item: Item) => ({ pathname, url: `https://store.test/${pathname}`, downloadUrl: `https://store.test/${pathname}?download=1`, etag: item.etag, size: item.bytes.length, uploadedAt: item.uploadedAt, contentType: item.contentType, contentDisposition: "inline", cacheControl: `max-age=${item.cacheControlMaxAge}` });
  const brokenStream = (bytes: Buffer) => new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes.subarray(0, Math.max(1, bytes.length >> 1))));
      controller.error(new Error("fetch failed: connection reset"));
    },
  });
  return {
    __store: store,
    __calls: calls,
    __failures: failures,
    __settings: settings,
    BlobError, BlobNotFoundError, BlobAccessError,
    put: async (pathname: string, body: unknown, options: { allowOverwrite?: boolean; contentType?: string; cacheControlMaxAge?: number; addRandomSuffix?: boolean; access: string }) => {
      calls.push(`put ${pathname}`);
      if (options.access !== "private") throw new Error("test store is private only");
      if (options.addRandomSuffix) throw new Error("random suffixes would break keys");
      if (store.has(pathname) && options.allowOverwrite === false) throw new BlobAccessError("Vercel Blob: This blob already exists, use `allowOverwrite: true` if you want to overwrite it");
      const bytes = toBuffer(body);
      const item: Item = { bytes, etag: `"${createHash("sha1").update(bytes).digest("hex")}-${Date.now()}"`, uploadedAt: new Date(), contentType: options.contentType ?? "application/octet-stream", cacheControlMaxAge: options.cacheControlMaxAge ?? 2592000, allowOverwrite: options.allowOverwrite !== false };
      store.set(pathname, item);
      return meta(pathname, item);
    },
    get: async (pathname: string, options: { access: string; useCache?: boolean }) => {
      calls.push(`get ${pathname} ${options.useCache === false ? "fresh" : "cached"}`);
      settings.beforeGet?.(pathname);
      const item = store.get(pathname);
      if (!item) return null;
      const remaining = failures.get(pathname) ?? 0;
      if (remaining > 0) failures.set(pathname, remaining - 1);
      const stream = remaining > 0 ? brokenStream(item.bytes) : new Blob([new Uint8Array(item.bytes)]).stream();
      return { statusCode: 200 as const, stream, headers: new Headers(), blob: meta(pathname, item) };
    },
    head: async (pathname: string) => { calls.push(`head ${pathname}`); const item = store.get(pathname); if (!item) throw new BlobNotFoundError(); return meta(pathname, item); },
    del: async (pathnames: string | string[]) => { for (const pathname of Array.isArray(pathnames) ? pathnames : [pathnames]) { calls.push(`del ${pathname}`); store.delete(pathname); } },
    list: async (options: ListOptions = {}) => {
      const prefix = options.prefix ?? "";
      calls.push(`list ${prefix || "<all>"} ${options.mode ?? "expanded"}${options.cursor ? ` cursor=${options.cursor}` : ""}`);
      const matching = [...store.entries()].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (options.mode !== "folded") {
        const pageSize = settings.pageSize ?? options.limit ?? 1000;
        const start = options.cursor ? Number(options.cursor) : 0;
        const page = matching.slice(start, start + pageSize);
        const hasMore = start + pageSize < matching.length;
        return { blobs: page.map(([key, item]) => meta(key, item)), hasMore, cursor: hasMore ? String(start + pageSize) : undefined };
      }
      const folders = new Set<string>();
      const blobs = [];
      for (const [key, item] of matching) {
        const rest = key.slice(prefix.length);
        if (rest.includes("/")) folders.add(`${prefix}${rest.split("/")[0]}/`);
        else blobs.push(meta(key, item));
      }
      return { blobs, folders: [...folders], hasMore: false };
    },
  };
}

export type BlobStand = ReturnType<typeof createBlobStand>;
