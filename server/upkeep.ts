import { deliver, settleInterrupted } from "./coach-engine";
import {
  askForReview,
  checkSale,
  processSale,
  purchaseKey,
  recordSale,
  type Context,
  type Purchase,
} from "./purchases";
import {
  changeRegistration,
  deleteRegistration,
  finishedLifetime,
  listRegistrations,
  unpaidLifetime,
} from "./registrations";
import { update } from "./store";

const hour = 60 * 60 * 1000;
const maxAttempts = 50;

const attempt = async (name: string, work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (error) {
    console.error(`${name}:`, error instanceof Error ? error.message : "unknown error");
  }
};

/** Runs every 15 minutes: finishes what was interrupted, catches missed sales and deletes old details. */
export const upkeep = async (context: Context, { lookForMissedSales }: { lookForMissedSales: boolean }) => {
  const { store, settings, campaign, mindbody } = context;
  const now = Date.now();
  const registrations = await listRegistrations(store);

  // Mindbody gives up on a notification after 3 hours, so also ask for recent sales while someone is waiting.
  const waiting = registrations.some(({ state, createdAt }) => state === "unpaid" && now - createdAt < 48 * hour);
  if (settings.mindbody && lookForMissedSales && waiting) {
    const { serviceId } = settings.mindbody;
    await attempt("Looking for missed sales", async () => {
      for (const sale of await mindbody.listSales(new Date(now - 24 * hour))) {
        if (checkSale(sale, serviceId, campaign.offer.price) !== "other") await recordSale(store, sale.Id);
      }
    });
  }

  for (const key of await store.list("sales/")) {
    await attempt("Checking a sale", async () => {
      const purchase = (await store.get<Purchase>(key))?.data;
      if (!purchase) return;
      const age = now - purchase.receivedAt;
      if (purchase.state === "new" && age > 24 * hour) {
        await askForReview(context, purchase.saleId, "not found in Mindbody", undefined, []);
      } else if (purchase.state === "new") {
        await processSale(context, purchase.saleId);
      } else if (age > 90 * 24 * hour) {
        await store.remove(purchaseKey(purchase.saleId));
      } else if (purchase.buyer && age > finishedLifetime) {
        await update<Purchase>(store, key, ({ buyer, ...rest }) => rest);
      }
    });
  }

  for (const { id, state, stateAt, attempts, ...registration } of registrations) {
    await attempt("Finishing a sign-up", async () => {
      const age = now - stateAt;
      if (state === "sending") await settleInterrupted(store, id);
      else if (state === "ready" && attempts >= maxAttempts) {
        await changeRegistration(store, id, (current) =>
          current.state === "ready" ? { ...current, state: "uncertain", stateAt: now } : undefined,
        );
      } else if (state === "ready") await deliver(store, id, settings);
      else if (
        ((state === "unpaid" || state === "replaced") && !registration.inReview && age > unpaidLifetime) ||
        (state !== "uncertain" && age > finishedLifetime)
      ) {
        await deleteRegistration(store, { id, state, stateAt, attempts, ...registration });
      }
    });
  }
};
