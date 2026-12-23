import { current } from "./campaign";
import { mindbodyApi, type Mindbody } from "./mindbody";
import type { Context } from "./purchases";
import { readSettings } from "./settings";
import { netlifyStore } from "./store";

// Provided by the Netlify Functions runtime.
declare const Netlify: { env: { get(name: string): string | undefined } };

export interface NetlifyContext {
  deploy: { context: string };
  waitUntil(work: Promise<unknown>): void;
}

const off: Mindbody = {
  getSale: () => Promise.reject(new Error("Payments are off")),
  getClient: () => Promise.reject(new Error("Payments are off")),
  listSales: () => Promise.reject(new Error("Payments are off")),
};

export const createContext = ({ deploy }: NetlifyContext, request: Request): Context => {
  const settings = readSettings((name) => Netlify.env.get(name));
  const { origin } = new URL(request.url);
  return {
    // A scheduled run has no visitor, so production uses the site's own address.
    siteUrl: (deploy.context === "production" && Netlify.env.get("URL")) || origin,
    settings,
    campaign: current,
    store: netlifyStore(deploy.context),
    mindbody: settings.mindbody ? mindbodyApi(settings.mindbody) : off,
  };
};
