import { expect, test } from "@playwright/test";
import { createHmac } from "node:crypto";
import { consentOption, signUp } from "../functions/api/signup";
import { current } from "../server/campaign";
import { studioTime, type Client, type Sale } from "../server/mindbody";
import { checkSale, purchaseKey, type Purchase } from "../server/purchases";
import { listRegistrations, type Registration } from "../server/registrations";
import { review } from "../server/review";
import { readSettings } from "../server/settings";
import { status } from "../server/status";
import { upkeep } from "../server/upkeep";
import { receiveSale } from "../server/webhook";
import { coachEngine } from "./coach-engine";
import { serviceId, signatureKey, siteId, testContext } from "./stand-ins";

const site = "https://example.com";
const member = { type: "member", first_name: "Dana", last_name: "Reyes", email: "dana@example.com", phone: "7025550142" };
const visitor = { ...member, type: "non-member", lives_local_and_new: true, service_texts: true };

const setUp = async () => {
  const engine = await coachEngine();
  const kit = testContext(engine.port);
  const { context, store, mindbody } = kit;

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    signUp({
      request: new Request(`${site}/api/signup`, {
        method: "POST",
        headers: { origin: site, "content-type": "application/json", ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      ...context,
    });
  /** Signs up a non-member and returns the token that their browser keeps. */
  const start = async (changes: object = {}): Promise<string> =>
    (await (await post({ ...visitor, ...changes })).json()).token;
  const ask = async (token: string) => {
    const request = new Request(`${site}/api/registration-status`, {
      method: "POST",
      headers: { origin: site },
      body: JSON.stringify({ token }),
    });
    const answer = await status(request, store, context.campaign.closesAt);
    return answer.ok ? (await answer.json()).state : answer.status;
  };

  /** Puts a sale into the Mindbody stand-in. By default it's Dana buying the offer by card. */
  const sell = (id: number, sale: Partial<Sale> = {}, client: Partial<Client> = {}, item: object = {}) => {
    mindbody.clients.set("C1", {
      Id: "C1",
      FirstName: "Dana",
      LastName: "Reyes",
      Email: "Dana@Example.com",
      MobilePhone: "(702) 555-0142",
      ...client,
    });
    mindbody.sales.set(id, {
      Id: id,
      SaleDateTime: studioTime(new Date()),
      ClientId: "C1",
      PurchasedItems: [{ Id: serviceId, IsService: true, UnitPrice: 98, TotalAmount: 98, Returned: false, ...item }],
      Payments: [{ Amount: 98, Type: "Visa" }],
      ...sale,
    });
  };
  /** Delivers a signed notification and waits for the work that it starts. */
  const notify = async (saleId: number, { data = {}, signature = "", event = "clientSale.created" } = {}) => {
    const body = JSON.stringify({
      messageId: crypto.randomUUID(),
      eventId: event,
      eventData: { siteId, saleId, totalAmountPaid: 98, ...data },
    });
    const work: Array<Promise<unknown>> = [];
    const headers = {
      "x-mindbody-signature":
        signature || `sha256=${createHmac("sha256", signatureKey).update(body).digest("base64")}`,
    };
    const request = new Request(`${site}/api/mindbody-webhook`, { method: "POST", headers, body });
    const answer = await receiveSale(request, context, (job) => work.push(job));
    await Promise.all(work);
    return answer.status;
  };
  const buy = async (id: number, ...details: [Partial<Sale>?, Partial<Client>?, object?]) => {
    sell(id, ...details);
    return notify(id);
  };
  const purchase = async (id: number) => (await store.get<Purchase>(purchaseKey(id)))?.data;
  /** Changes stored sign-ups directly, to stand in for time that passed. */
  const age = async (changes: Partial<Registration>) => {
    for (const registration of await listRegistrations(store)) {
      const key = `registrations/${registration.id}`;
      const entry = await store.get(key);
      await store.replace(key, { ...registration, ...changes }, entry!.etag);
    }
  };
  const staff = async (fields?: Record<string, string>, password = "a-long-test-password", origin = site) => {
    const headers: Record<string, string> = {
      authorization: `Basic ${Buffer.from(`staff:${password}`).toString("base64")}`,
      origin,
    };
    const init = fields ? { method: "POST", headers, body: new URLSearchParams(fields).toString() } : { headers };
    const answer = await review(new Request(`${site}/review`, init), context);
    return { status: answer.status, text: await answer.text() };
  };
  const tick = (lookForMissedSales = false) => upkeep(context, { lookForMissedSales });
  return { ...kit, engine, post, start, ask, sell, notify, buy, purchase, age, staff, tick };
};

test.describe("signing up", () => {
  test("accepts complete entries only", async () => {
    const { post } = await setUp();
    expect((await post(member)).status).toBe(200);
    expect((await post(visitor)).status).toBe(200);
    for (const wrong of [
      { type: "admin" },
      { first_name: " " },
      { last_name: 5 },
      { email: "dana@" },
      { phone: "555" },
      { first_name: "x".repeat(101) },
      { type: "non-member", service_texts: true },
      { type: "non-member", lives_local_and_new: true, service_texts: "yes" },
    ]) {
      expect((await post({ ...member, ...wrong })).status, JSON.stringify(wrong)).toBe(400);
    }
  });

  test("turns away other sites, other formats, junk and bots", async () => {
    const { post, engine, store } = await setUp();
    expect((await post(member, { origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await post(member, { "content-type": "text/plain" })).status).toBe(415);
    expect((await post("not json")).status).toBe(400);
    expect((await post("null")).status).toBe(400);
    expect((await post({ ...member, extra: "x".repeat(5_000) })).status).toBe(413);
    expect((await post({ ...member, company: "Bot Inc" })).status).toBe(200);
    expect(engine.received).toEqual([]);
    expect(store.entries.size).toBe(0);
  });

  test("sends a member once, without marketing consent, however often they click", async () => {
    const { post, engine } = await setUp();
    const forged = { ...member, marketing_texts: true, marketing_sms_consent: consentOption };
    const answers = await Promise.all([post(forged), post(forged), post(forged)]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await (await post(forged)).json()).toEqual({ state: "enrolled" });
    expect(engine.received).toEqual([
      {
        source: "New Year New Fire",
        type: "member",
        first_name: "Dana",
        last_name: "Reyes",
        email: "dana@example.com",
        phone: "+17025550142",
        challenge_texts: "no",
        lives_local_and_new: "not asked",
        service_texts: "not asked",
        marketing_texts: "no",
        marketing_sms_consent: "",
      },
    ]);
  });

  test("keeps a member's sign-up when Coach Engine is down, and sends it later", async () => {
    const { post, engine, tick } = await setUp();
    engine.answer = 500;
    expect(await (await post(member)).json()).toEqual({ state: "received" });
    engine.answer = 200;
    await tick();
    await tick();
    expect(engine.received).toHaveLength(1);
  });

  test("closes on time, and only opens non-member sign-ups when payments are set up", async () => {
    const { post, context } = await setUp();
    context.settings.mindbody = undefined;
    expect((await post(visitor)).status).toBe(503);
    expect((await post(member)).status).toBe(200);
    context.campaign = { ...context.campaign };
    context.campaign.closesAt = Date.now();
    expect((await post(member)).status).toBe(410);
    expect(new Date(current.closesAt).toISOString()).toBe("2027-01-04T08:00:00.000Z");
  });

  test("switches payments on only with every setting in place", () => {
    const all: Record<string, string> = {
      PAYMENTS_ENABLED: "true",
      MINDBODY_API_KEY: "a",
      MINDBODY_SITE_ID: "1",
      MINDBODY_SERVICE_ID: "2",
      MINDBODY_STAFF_USERNAME: "b",
      MINDBODY_STAFF_PASSWORD: "c",
      MINDBODY_WEBHOOK_SIGNATURE_KEY: "d",
    };
    expect(readSettings((name) => all[name]).mindbody).toBeDefined();
    for (const missing of Object.keys(all)) {
      expect(readSettings((name) => (name === missing ? undefined : all[name])).mindbody, missing).toBeUndefined();
    }
  });
});

test.describe("paying", () => {
  for (const agrees of [true, false]) {
    test(`enrolls a non-member once, after the payment is verified (marketing=${agrees})`, async () => {
      const { start, ask, buy, notify, tick, engine, purchase } = await setUp();
      const token = await start({ marketing_texts: agrees });
      expect(await ask(token)).toBe("awaiting_payment");
      expect(engine.received).toEqual([]);

      expect(await buy(1)).toBe(200);
      await Promise.all([notify(1), notify(1)]);
      await tick(true);
      expect(await ask(token)).toBe("enrolled");
      expect((await purchase(1))?.state).toBe("linked");
      expect(engine.paths).toEqual(["/challenge"]);
      expect(engine.received).toEqual([
        {
          source: "New Year New Fire",
          type: "non-member",
          first_name: "Dana",
          last_name: "Reyes",
          email: "dana@example.com",
          phone: "+17025550142",
          challenge_texts: "not asked",
          lives_local_and_new: "yes",
          service_texts: "yes",
          marketing_texts: agrees ? "yes" : "no",
          marketing_sms_consent: agrees ? consentOption : "",
        },
      ]);
    });
  }

  test("never takes the browser's word for a payment", async () => {
    const { post, ask, engine } = await setUp();
    const answer = await post({ ...visitor, paid: true, saleId: 1, state: "sent" });
    expect(await ask((await answer.json()).token)).toBe("awaiting_payment");
    expect(await ask("x".repeat(43))).toBe("expired");
    expect(await ask("guess")).toBe(400);
    expect(engine.received).toEqual([]);
  });

  test("ignores notifications that Mindbody didn't sign, or that aren't about our sales", async () => {
    const { sell, start, ask, notify, purchase, context } = await setUp();
    const token = await start();
    sell(1);
    expect(await notify(1, { signature: "sha256=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" })).toBe(401);
    expect(await notify(1, { signature: "nonsense" })).toBe(401);
    expect(await notify(1, { data: { siteId: 999 } })).toBe(200);
    expect(await notify(1, { event: "client.created" })).toBe(200);
    expect(await notify(1, { data: { saleId: "1" } })).toBe(400);
    expect(await purchase(1)).toBeUndefined();
    expect(await ask(token)).toBe("awaiting_payment");
    const head = new Request(`${site}/api/mindbody-webhook`, { method: "HEAD" });
    expect((await receiveSale(head, context, () => {})).status).toBe(200);
  });

  test("keeps ordinary purchases of the offer out of the challenge", async () => {
    const { start, ask, buy, purchase, engine } = await setUp();
    const token = await start();
    await buy(1, {}, { FirstName: "Sam", LastName: "Cole", Email: "sam@example.com", MobilePhone: "7025550199" });
    expect((await purchase(1))?.state).toBe("standalone");
    expect(await ask(token)).toBe("awaiting_payment");
    expect(engine.received).toEqual([]);
  });

  const card = [{ Amount: 98, Type: "Visa" }];
  const offer = { Id: serviceId, IsService: true, UnitPrice: 98, TotalAmount: 98, Returned: false };
  for (const [name, sale, expected] of [
    ["a normal purchase", {}, "ok"],
    ["tax on top", { PurchasedItems: [{ ...offer, TotalAmount: 106.21 }], Payments: [{ Amount: 106.21, Type: "Visa" }] }, "ok"],
    ["another pricing option", { PurchasedItems: [{ ...offer, Id: 7 }] }, "other"],
    ["a product with the same number", { PurchasedItems: [{ ...offer, IsService: false }] }, "other"],
    ["a refund", { PurchasedItems: [{ ...offer, Returned: true }] }, "other"],
    ["a lower price", { PurchasedItems: [{ ...offer, UnitPrice: 1, TotalAmount: 1 }], Payments: [{ Amount: 1, Type: "Visa" }] }, "wrong amount"],
    ["a discount", { PurchasedItems: [{ ...offer, DiscountAmount: 50, TotalAmount: 48 }] }, "wrong amount"],
    ["no payment", { Payments: [] }, "not fully paid"],
    ["part of the payment", { Payments: [{ Amount: 50, Type: "Visa" }] }, "not fully paid"],
    ["charged to an account", { Payments: [{ Amount: 98, Type: "Account" }] }, "payment type needs a check"],
    ["a gift card", { Payments: [{ Amount: 98, Type: "Gift Card" }] }, "payment type needs a check"],
    ["a gift", { PurchasedItems: [{ ...offer, RecipientClientId: 9 }] }, "bought for someone else"],
    ["two at once", { PurchasedItems: [offer, offer], Payments: [{ Amount: 196, Type: "Visa" }] }, "more than one of the offer"],
  ] as const) {
    test(`checks the sale itself: ${name}`, async () => {
      const full = { Id: 1, ClientId: "C1", PurchasedItems: [offer], Payments: card, ...sale } as Sale;
      expect(checkSale(full, serviceId, 98)).toBe(expected);
      const { start, ask, buy, engine } = await setUp();
      const token = await start();
      await buy(1, sale as Partial<Sale>);
      expect(await ask(token)).toBe(expected === "ok" ? "enrolled" : expected === "other" ? "awaiting_payment" : "review");
      expect(engine.received).toHaveLength(expected === "ok" ? 1 : 0);
    });
  }

  test("needs two matching details, and never an email alone", async () => {
    for (const [client, state] of [
      [{ Email: "other@example.com" }, "enrolled"],
      [{ MobilePhone: null, HomePhone: null }, "enrolled"],
      [{ FirstName: "Danielle" }, "enrolled"],
      [{ MobilePhone: "7025550199", FirstName: "Sam" }, "review"],
      [{ Email: "other@example.com", FirstName: "Sam" }, "review"],
      [{ Email: "other@example.com", MobilePhone: "7025550199" }, "awaiting_payment"],
    ] as const) {
      const { start, ask, buy } = await setUp();
      const token = await start();
      await buy(1, {}, client);
      expect(await ask(token), JSON.stringify(client)).toBe(state);
    }
  });

  test("asks staff when two sign-ups could own the purchase", async () => {
    const { start, ask, buy, engine, staff } = await setUp();
    const dana = await start();
    const partner = await start({ first_name: "Alex", email: "alex@example.com" });
    await buy(1);
    expect([await ask(dana), await ask(partner)]).toEqual(["review", "review"]);
    expect(engine.received).toEqual([]);
    expect((await staff()).text).toContain("matches more than one person");
  });

  test("follows someone who signs up again before paying, and stops them from paying twice", async () => {
    const { start, ask, buy, post, engine } = await setUp();
    const first = await start({ marketing_texts: true });
    const second = await start({ marketing_texts: false });
    await buy(1);
    expect([await ask(first), await ask(second)]).toEqual(["enrolled", "enrolled"]);
    expect(engine.received.map(({ marketing_texts }) => marketing_texts)).toEqual(["no"]);
    expect((await post(visitor)).status).toBe(409);
    await buy(2);
    expect(engine.received).toHaveLength(1);
  });

  test("ignores a purchase from before the sign-up", async () => {
    const { start, ask, buy, purchase } = await setUp();
    const token = await start();
    await buy(1, { SaleDateTime: studioTime(new Date(Date.now() - 60 * 60_000)) });
    expect((await purchase(1))?.problem).toBe("bought before the sign-up");
    expect(await ask(token)).toBe("review");
  });

  test("never enrolls someone who pays after midnight, not even through staff", async () => {
    const { start, ask, buy, context, engine, staff, store, tick } = await setUp();
    const token = await start();
    context.campaign = { ...context.campaign, closesAt: Date.now() - 1_000 };
    expect(await ask(token)).toBe("closed");
    await buy(1);
    expect(await ask(token)).toBe("late");
    const { text } = await staff();
    expect(text).toContain("paid after the challenge closed");
    expect(text).not.toContain("Yes, enroll them");
    const [{ id }] = (await listRegistrations(store)) as [Registration];
    expect((await staff({ action: "link", id, sale: "1" })).text).toContain("paid after the challenge closed");
    await tick(true);
    expect(await ask(token)).toBe("late");
    expect(engine.received).toEqual([]);
  });

  test("still counts a payment from before midnight when the news comes later", async () => {
    const { start, ask, buy, context, engine } = await setUp();
    const token = await start();
    context.campaign = { ...context.campaign, closesAt: Date.now() - 1_000 };
    await buy(1, { SaleDateTime: studioTime(new Date(Date.now() - 60_000)) });
    expect(await ask(token)).toBe("enrolled");
    expect(engine.paths).toEqual(["/challenge"]);
  });
});

test.describe("recovering", () => {
  test("checks again when Mindbody is slow or down", async () => {
    const { start, ask, sell, notify, tick, mindbody } = await setUp();
    const token = await start();
    await notify(1);
    expect(await ask(token)).toBe("awaiting_payment");
    sell(1);
    const { getSale } = mindbody.api;
    mindbody.api.getSale = () => Promise.reject(new Error("down"));
    await tick();
    expect(await ask(token)).toBe("awaiting_payment");
    mindbody.api.getSale = getSale;
    await tick();
    expect(await ask(token)).toBe("enrolled");
  });

  test("finds a sale whose notification never came", async () => {
    const { start, ask, sell, tick } = await setUp();
    const token = await start();
    sell(1);
    await tick(false);
    expect(await ask(token)).toBe("awaiting_payment");
    await tick(true);
    expect(await ask(token)).toBe("enrolled");
  });

  test("keeps a paid sign-up when Coach Engine is down, and sends it once it's back", async () => {
    const { start, ask, buy, engine, tick } = await setUp();
    const token = await start();
    engine.answer = 503;
    await buy(1);
    await tick();
    expect(await ask(token)).toBe("paid");
    engine.answer = 200;
    await tick();
    expect(await ask(token)).toBe("enrolled");
    expect(engine.received).toHaveLength(1);
  });

  test("leaves it to staff when Coach Engine may or may not have the sign-up", async () => {
    const { start, ask, buy, engine, tick, staff, store } = await setUp();
    const token = await start();
    engine.answer = "none";
    await buy(1);
    engine.answer = 200;
    await tick();
    expect(await ask(token)).toBe("paid");
    expect(engine.received).toEqual([]);
    expect((await staff()).text).toContain("Look them up in Coach Engine first");
    const [{ id }] = (await listRegistrations(store)) as [Registration];
    expect((await staff({ action: "resend", id })).text).toContain("Sent.");
    await staff({ action: "resend", id });
    expect(engine.received).toHaveLength(1);
  });

  test("picks up a send that was cut off, without sending it again by itself", async () => {
    const { start, age, tick, store, engine } = await setUp();
    await start();
    await age({ state: "sending", saleId: 1, stateAt: Date.now() - 5 * 60_000 });
    await tick();
    await tick();
    expect((await listRegistrations(store))[0]?.state).toBe("uncertain");
    expect(engine.received).toEqual([]);
  });

  test("deletes old details", async () => {
    const { start, age, tick, store, ask, buy } = await setUp();
    const day = 24 * 60 * 60 * 1000;
    const token = await start();
    await age({ stateAt: Date.now() - 6 * day });
    await tick();
    expect(await ask(token)).toBe("awaiting_payment");
    await age({ stateAt: Date.now() - 8 * day });
    await tick();
    expect(await ask(token)).toBe("expired");
    expect(store.entries.size).toBe(0);

    await start();
    await buy(1);
    await age({ stateAt: Date.now() - 31 * day });
    await tick();
    expect([...store.entries.keys()]).toEqual(["sales/1"]);
    expect([...store.entries.values()][0]?.text).not.toContain("dana");
  });
});

test.describe("staff review", () => {
  test("needs the password, and its own page for changes", async () => {
    const { staff, context } = await setUp();
    expect((await staff()).status).toBe(200);
    expect((await staff(undefined, "wrong")).status).toBe(401);
    expect((await staff({ action: "dismiss", sale: "1" }, undefined, "https://elsewhere.example")).status).toBe(403);
    context.settings.reviewPassword = "short";
    expect((await staff(undefined, "short")).status).toBe(503);
  });

  test("matches a purchase that was made with other details", async () => {
    const { staff, start, ask, buy, store, engine } = await setUp();
    const token = await start({ first_name: "<b>Dana</b>" });
    await buy(1, {}, { FirstName: "Sam", LastName: "Cole", Email: "sam@example.com", MobilePhone: "7025550199" });
    await buy(2, { PurchasedItems: [{ Id: 7, IsService: true }] });
    expect((await staff()).text).not.toContain("<b>Dana</b>");
    const [{ id }] = (await listRegistrations(store)) as [Registration];
    for (const sale of ["2", "3", "x"]) await staff({ action: "link", id, sale });
    expect(await ask(token)).toBe("awaiting_payment");
    expect((await staff({ action: "link", id, sale: "1" })).text).toContain("Matched");
    expect(await ask(token)).toBe("enrolled");
    expect((await staff({ action: "link", id, sale: "1" })).text).toContain("already belongs");
    expect(engine.received).toHaveLength(1);
  });

  test("dismisses a purchase and forgets the buyer", async () => {
    const { staff, start, buy, purchase } = await setUp();
    await start();
    await buy(1, {}, { FirstName: "Sam", MobilePhone: "7025550199" });
    expect((await purchase(1))?.buyer?.name).toBe("Sam Reyes");
    await staff({ action: "dismiss", sale: "1" });
    expect(await purchase(1)).toEqual(expect.objectContaining({ state: "dismissed" }));
    expect((await purchase(1))?.buyer).toBeUndefined();
  });
});
