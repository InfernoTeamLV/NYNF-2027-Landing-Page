import { getRegistration, sha256 } from "./registrations";
import type { Store } from "./store";

const reply = (status: number, state?: string) =>
  state
    ? Response.json({ state }, { headers: { "cache-control": "no-store" } })
    : new Response(null, { status, headers: { "cache-control": "no-store" } });

/**
 * POST /api/registration-status. Tells the browser that signed up how far its sign-up is, and nothing else.
 * The token is in the body because addresses end up in logs and browser history.
 */
export const status = async (request: Request, store: Store, closesAt: number): Promise<Response> => {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403);
  let token: unknown;
  try {
    token = JSON.parse((await request.text()).slice(0, 200)).token;
  } catch {
    return reply(400);
  }
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) return reply(400);

  let registration = await getRegistration(store, await sha256(token));
  // Signing up again moves the sign-up to a new entry. Follow it, so an older tab still gets an answer.
  for (let step = 0; registration?.replacedBy && step < 10; step++) {
    registration = await getRegistration(store, registration.replacedBy);
  }
  switch (registration?.state) {
    case "unpaid":
      if (registration.isLate) return reply(200, "late");
      if (registration.inReview) return reply(200, "review");
      return reply(200, Date.now() >= closesAt ? "closed" : "awaiting_payment");
    case "ready":
    case "sending":
    case "uncertain":
      return reply(200, "paid");
    case "sent":
      return reply(200, "enrolled");
    default:
      return reply(200, "expired");
  }
};
