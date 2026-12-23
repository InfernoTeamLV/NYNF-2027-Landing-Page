import { signUp } from "../../functions/api/signup";
import { createContext, type NetlifyContext } from "../../server/context";

export const config = {
  path: "/api/signup",
  method: "POST",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default (request: Request, context: NetlifyContext) =>
  signUp({ request, ...createContext(context, request) }, (work) => context.waitUntil(work));
