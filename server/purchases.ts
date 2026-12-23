import type { Campaign } from "./campaign";
import { deliver } from "./coach-engine";
import { studioTime, type Client, type Mindbody, type Sale } from "./mindbody";
import {
  changeRegistration,
  findPeople,
  normalEmail,
  normalName,
  normalPhone,
  type Registration,
} from "./registrations";
import type { Settings } from "./settings";
import { update, type Store } from "./store";

export type Problem =
  | "wrong amount"
  | "not fully paid"
  | "payment type needs a check"
  | "bought for someone else"
  | "more than one of the offer"
  | "matches part of a sign-up"
  | "matches more than one person"
  | "already used for a sign-up"
  | "bought before the sign-up"
  | "paid after the challenge closed"
  | "buyer not found"
  | "not found in Mindbody";

/** What we remember about each Mindbody sale. Its key is the sale ID, so a repeat finds the first one. */
export interface Purchase {
  saleId: number;
  receivedAt: number;
  /**
   * new: not checked yet. other: not our offer, or refunded. standalone: our offer, but nobody signed up with
   * these details. review: a person has to decide. linked: belongs to a sign-up. dismissed: staff said no.
   */
  state: "new" | "other" | "standalone" | "review" | "linked" | "dismissed";
  problem?: Problem;
  registrationIds?: string[];
  /** Only for purchases in review, so staff can recognize the buyer. */
  buyer?: { name: string; email: string; phone: string };
}

export const purchaseKey = (saleId: number) => `sales/${saleId}`;

/** Saves the sale before anything else happens. False means that we already knew about it. */
export const recordSale = (store: Store, saleId: number) => {
  const purchase: Purchase = { saleId, receivedAt: Date.now(), state: "new" };
  return store.create(purchaseKey(saleId), purchase);
};

const cents = (amount: number | null | undefined) => Math.round((amount ?? 0) * 100);

/** Cards and phone wallets. Anything else, such as "charge to account" or a gift card, gets a person's look. */
const isCardPayment = (type: string | null | undefined) =>
  /visa|master|amex|american express|discover|credit card|debit|apple|google/i.test(type ?? "") &&
  !/gift|account/i.test(type ?? "");

/** Checks one sale from Mindbody's own records. "other" means that it isn't a purchase of our offer. */
export const checkSale = (sale: Sale, serviceId: number, price: number): "ok" | "other" | Problem => {
  const items = (sale.PurchasedItems ?? []).filter((item) => item.IsService && item.Id === serviceId);
  const kept = items.filter((item) => !item.Returned && (item.Quantity ?? 1) >= 0);
  const [item] = kept;
  if (!item) return "other";
  if (kept.length > 1 || (item.Quantity ?? 1) > 1) return "more than one of the offer";
  if (cents(item.UnitPrice) !== cents(price) || cents(item.DiscountAmount) !== 0) return "wrong amount";
  if (cents(item.TotalAmount) < cents(price)) return "wrong amount";
  if (item.RecipientClientId && String(item.RecipientClientId) !== String(sale.ClientId)) {
    return "bought for someone else";
  }

  const due = (sale.PurchasedItems ?? []).reduce((sum, { TotalAmount }) => sum + cents(TotalAmount), 0);
  const payments = sale.Payments ?? [];
  if (payments.reduce((sum, { Amount }) => sum + cents(Amount), 0) < due) return "not fully paid";
  if (!payments.length || !payments.every(({ Type }) => isCardPayment(Type))) return "payment type needs a check";
  return "ok";
};

const details = (client: Client) => ({
  email: normalEmail(client.Email ?? ""),
  phones: [client.MobilePhone, client.HomePhone].map((phone) => normalPhone(phone ?? "")).filter(Boolean),
  name: normalName(client.FirstName ?? "", client.LastName ?? ""),
});

/**
 * Finds the sign-up that a buyer belongs to. It takes two matching details out of email, phone and name,
 * because an email alone can be shared, mistyped or old.
 */
export const matchBuyer = (client: Client, people: Registration[]): Registration | Problem | undefined => {
  const waiting = people.filter(({ state }) => state === "unpaid");
  const buyer = details(client);
  const strong = waiting.filter(({ entry }) => {
    const matches = [
      normalEmail(entry.email ?? "") === buyer.email,
      buyer.phones.includes(normalPhone(entry.phone ?? "")),
      normalName(entry.first_name ?? "", entry.last_name ?? "") === buyer.name,
    ];
    return matches.filter(Boolean).length >= 2;
  });
  if (strong.length === 1 && waiting.length === 1) return strong[0];
  if (strong.length > 1 || (strong.length === 1 && waiting.length > 1)) return "matches more than one person";
  if (waiting.length) return "matches part of a sign-up";
  // Someone already enrolled bought it again.
  if (people.some(({ saleId }) => saleId !== undefined)) return "already used for a sign-up";
  return undefined;
};

/** Mindbody's own time decides, because its notification can take a while to arrive. */
export const isPaidLate = (sale: Sale, { receivedAt }: Pick<Purchase, "receivedAt">, { closesAt }: Campaign) =>
  receivedAt >= closesAt && (!sale.SaleDateTime || sale.SaleDateTime.slice(0, 19) >= studioTime(new Date(closesAt)));

export interface Context {
  store: Store;
  settings: Settings;
  campaign: Campaign;
  mindbody: Mindbody;
}

/** Ties a purchase to a sign-up. The sign-up takes only one sale, and the sale only one sign-up. */
export const link = async ({ store, settings }: Context, saleId: number, id: string) => {
  const claimed = await changeRegistration(store, id, (registration) =>
    registration.state === "unpaid"
      ? {
          ...registration,
          state: "ready",
          stateAt: Date.now(),
          saleId,
        }
      : registration.saleId === saleId
        ? registration
        : undefined,
  );
  if (!claimed) return false;
  await update<Purchase>(store, purchaseKey(saleId), ({ buyer, problem, ...purchase }) => ({
    ...purchase,
    state: "linked",
    registrationIds: [id],
  }));
  await deliver(store, id, settings);
  return true;
};

export const askForReview = async (
  { store, settings }: Context,
  saleId: number,
  problem: Problem,
  client: Client | undefined,
  people: Registration[],
) => {
  const registrationIds = people.filter(({ state }) => state === "unpaid").map(({ id }) => id);
  await update<Purchase>(store, purchaseKey(saleId), (purchase) => ({
    ...purchase,
    state: "review",
    problem,
    registrationIds,
    buyer: client && {
      name: `${client.FirstName ?? ""} ${client.LastName ?? ""}`.trim(),
      email: client.Email ?? "",
      phone: client.MobilePhone ?? client.HomePhone ?? "",
    },
  }));
  for (const id of registrationIds) {
    await changeRegistration(store, id, (registration) => ({ ...registration, inReview: true }));
  }
  if (!settings.alertWebhook) return;
  try {
    await fetch(settings.alertWebhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: `Mindbody sale ${saleId} needs a review: ${problem}` }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    console.error("The review alert could not be sent");
  }
};

/**
 * Checks a recorded sale against Mindbody and acts on it. Safe to run again: it does nothing once the sale has
 * an outcome. If Mindbody can't be reached it throws, the sale stays "new", and the next run tries again.
 */
export const processSale = async (context: Context, saleId: number): Promise<void> => {
  const { store, settings, campaign, mindbody } = context;
  if (!settings.mindbody) return;
  const purchase = (await store.get<Purchase>(purchaseKey(saleId)))?.data;
  if (purchase?.state !== "new") return;
  const finish = (state: Purchase["state"]) =>
    update<Purchase>(store, purchaseKey(saleId), (current) => ({ ...current, state }));

  const sale = await mindbody.getSale(saleId);
  // The notification can arrive before the sale shows up in the API.
  if (!sale) throw new Error("Mindbody doesn't list this sale yet");
  const check = checkSale(sale, settings.mindbody.serviceId, campaign.offer.price);
  if (check === "other") return void (await finish("other"));

  const client = sale.ClientId ? await mindbody.getClient(String(sale.ClientId)) : undefined;
  if (!client) return askForReview(context, saleId, "buyer not found", undefined, []);

  const buyer = details(client);
  const found = await Promise.all(
    (buyer.phones.length ? buyer.phones : [""]).map((phone) =>
      findPeople(store, campaign.id, buyer.email || "none", phone || "none"),
    ),
  );
  const people = [...new Map(found.flat().map((person) => [person.id, person])).values()];

  // A run that stopped halfway already tied this sale to someone. Finish that one.
  const started = people.find((person) => person.saleId === saleId);
  if (started) return void (await link(context, saleId, started.id));

  const match = matchBuyer(client, people);
  // Nobody signed up with these details, so it's an ordinary purchase and none of our business.
  if (match === undefined) return void (await finish("standalone"));
  const review = (problem: Problem) => askForReview(context, saleId, problem, client, people);
  if (isPaidLate(sale, purchase, campaign)) {
    if (typeof match !== "string") {
      await changeRegistration(store, match.id, (registration) => ({ ...registration, isLate: true }));
    }
    return review("paid after the challenge closed");
  }
  if (check !== "ok") return review(check);
  if (typeof match === "string") return review(match);
  // Five minutes of slack for clocks that disagree.
  const earliest = studioTime(new Date(match.createdAt - 5 * 60_000));
  if (sale.SaleDateTime && sale.SaleDateTime.slice(0, 19) < earliest) return review("bought before the sign-up");
  if (!(await link(context, saleId, match.id))) return review("already used for a sign-up");
};
