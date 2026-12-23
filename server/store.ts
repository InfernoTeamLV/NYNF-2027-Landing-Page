import { getStore } from "@netlify/blobs";

/** The few storage operations sign-ups need. Conditional writes are what stops duplicates. */
export interface Store {
  get<T>(key: string): Promise<{ data: T; etag: string } | null>;
  /** Writes only if the key is new. False means that someone else got there first. */
  create(key: string, data: unknown): Promise<boolean>;
  /** Writes only if nothing changed since `etag` was read. */
  replace(key: string, data: unknown, etag: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  /** Can lag by up to a minute, so use it for clean-up and retries, not for decisions. */
  list(prefix: string): Promise<string[]>;
}

/** Previews and branch deploys get their own store, so they can never touch real sign-ups. */
export const netlifyStore = (deployContext: string | undefined): Store => {
  const blobs = getStore({
    name: deployContext === "production" ? "signups" : "signups-test",
    consistency: "strong",
  });
  return {
    async get<T>(key: string) {
      const entry = await blobs.getWithMetadata(key, { type: "json" });
      if (!entry) return null;
      if (!entry.etag) throw new Error("The store returned no version for an entry");
      return { data: entry.data as T, etag: entry.etag };
    },
    create: async (key, data) => (await blobs.setJSON(key, data, { onlyIfNew: true })).modified,
    replace: async (key, data, etag) => (await blobs.setJSON(key, data, { onlyIfMatch: etag })).modified,
    remove: (key) => blobs.delete(key),
    list: async (prefix) => (await blobs.list({ prefix })).blobs.map(({ key }) => key),
  };
};

/** Reads, changes and writes an entry, and starts over if someone else changed it meanwhile. */
export const update = async <T>(
  store: Store,
  key: string,
  change: (data: T) => T | undefined,
): Promise<T | undefined> => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const entry = await store.get<T>(key);
    if (!entry) return;
    const next = change(entry.data);
    if (next === undefined) return;
    if (await store.replace(key, next, entry.etag)) return next;
  }
  throw new Error("An entry kept changing while it was being updated");
};
