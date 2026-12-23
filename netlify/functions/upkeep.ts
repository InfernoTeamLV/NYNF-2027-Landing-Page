import { createContext, type NetlifyContext } from "../../server/context";
import { upkeep } from "../../server/upkeep";

// Netlify runs scheduled functions on the published deploy only.
export const config = { schedule: "*/15 * * * *" };

export default async (_request: Request, context: NetlifyContext) => {
  // Mindbody can bill for API calls, so look for missed sales once an hour.
  await upkeep(createContext(context), { lookForMissedSales: new Date().getMinutes() < 15 });
};
