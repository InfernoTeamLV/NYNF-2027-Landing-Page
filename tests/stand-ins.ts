import { current } from "../server/campaign";
import type { Client, Mindbody, Sale } from "../server/mindbody";
import type { Context } from "../server/purchases";
import type { Store } from "../server/store";

/** Behaves like the Netlify store, in memory. */
export const memoryStore = (): Store & { entries: Map<string, { text: string; etag: string }> } => {
  const entries = new Map<string, { text: string; etag: string }>();
  let version = 0;
  const write = (key: string, data: unknown) => {
    entries.set(key, { text: JSON.stringify(data), etag: String(++version) });
    return true;
  };
  return {
    entries,
    async get<T>(key: string) {
      const entry = entries.get(key);
      return entry ? { data: JSON.parse(entry.text) as T, etag: entry.etag } : null;
    },
    create: async (key, data) => !entries.has(key) && write(key, data),
    replace: async (key, data, etag) => entries.get(key)?.etag === etag && write(key, data),
    remove: async (key) => void entries.delete(key),
    list: async (prefix) => [...entries.keys()].filter((key) => key.startsWith(prefix)),
  };
};

export const siteId = 555;
export const serviceId = 1414;
export const signatureKey = "test-signature-key";

/** A stand-in for Mindbody's API, with the sales and clients that a test puts in. */
export const mindbodyStandIn = () => {
  const sales = new Map<number, Sale>();
  const clients = new Map<string, Client>();
  const api: Mindbody = {
    getSale: async (id) => sales.get(id),
    getClient: async (id) => clients.get(id),
    listSales: async () => [...sales.values()],
  };
  return { sales, clients, api };
};

/** The settings never come from the machine, so tests can't reach a real workflow. */
export const testContext = (port?: number) => {
  const store = memoryStore();
  const mindbody = mindbodyStandIn();
  const context: Context = {
    store,
    mindbody: mindbody.api,
    campaign: { ...current, closesAt: Date.now() + 24 * 60 * 60 * 1000 },
    settings: {
      signupWebhook: port ? `http://127.0.0.1:${port}/challenge` : undefined,
      staffLogins: new Map([["jordan", "a-long-test-password"], ["casey", "another-long-password"]]),
      staffConfirms: false,
      mindbody: { apiKey: "k", siteId, serviceId, staffUsername: "u", staffPassword: "p", signatureKey },
    },
  };
  return { context, store, mindbody };
};
