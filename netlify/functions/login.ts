import { createContext, type NetlifyContext } from "../../server/context";
import { review } from "../../server/review";

export const config = {
  path: "/login",
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default (request: Request, context: NetlifyContext) => review(request, createContext(context, request));
