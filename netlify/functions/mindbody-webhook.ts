import { createContext, type NetlifyContext } from "../../server/context";
import { receiveSale } from "../../server/webhook";

// No `method` here: Mindbody checks this address with HEAD, which that setting can't list.
export const config = { path: "/api/mindbody-webhook" };

export default (request: Request, context: NetlifyContext) =>
  receiveSale(request, createContext(context, request), (work) => context.waitUntil(work));
