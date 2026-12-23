import { createContext, type NetlifyContext } from "../../server/context";
import { status } from "../../server/status";

export const config = { path: "/api/registration-status", method: "POST" };

export default (request: Request, context: NetlifyContext) => {
  const { store, campaign } = createContext(context, request);
  return status(request, store, campaign.closesAt);
};
