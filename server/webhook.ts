import { isSignedByMindbody } from "./mindbody";
import { processSale, recordSale, type Context } from "./purchases";

/**
 * /api/mindbody-webhook. Mindbody calls this after every sale. The message only tells us to look: it is never
 * proof of payment. The sale is saved first, because Mindbody stops repeating a message once we answer 2xx.
 */
export const receiveSale = async (
  request: Request,
  context: Context,
  waitUntil: (work: Promise<unknown>) => void,
): Promise<Response> => {
  // Mindbody checks the address with HEAD when the subscription is created.
  if (request.method === "HEAD") return new Response(null);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "HEAD, POST" } });
  const { settings, store } = context;
  if (!settings.mindbody) return new Response(null, { status: 503 });

  const body = await request.text();
  if (body.length > 200_000) return new Response(null, { status: 413 });
  const signature = request.headers.get("x-mindbody-signature");
  if (!(await isSignedByMindbody(body, signature, settings.mindbody.signatureKey))) {
    return new Response(null, { status: 401 });
  }

  let event: { eventId?: unknown; eventData?: { siteId?: unknown; saleId?: unknown } };
  try {
    event = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  const { siteId, saleId } = event?.eventData ?? {};
  // Signed, but not ours to handle. Answer 2xx so that Mindbody doesn't repeat it.
  if (event?.eventId !== "clientSale.created" || siteId !== settings.mindbody.siteId) return new Response(null);
  if (typeof saleId !== "number" || !Number.isSafeInteger(saleId)) return new Response(null, { status: 400 });

  await recordSale(store, saleId);
  waitUntil(
    processSale(context, saleId).catch((error: unknown) =>
      console.error("Will try this sale again:", error instanceof Error ? error.message : "unknown error"),
    ),
  );
  return new Response(null);
};
