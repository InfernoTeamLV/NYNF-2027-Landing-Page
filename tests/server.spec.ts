import { expect, test } from "@playwright/test";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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

  const later: Array<Promise<unknown>> = [];
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    signUp({
      request: new Request(`${site}/api/signup`, {
        method: "POST",
        headers: { origin: site, "content-type": "application/json", ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      ...context,
    }, (work) => later.push(work));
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
  /** Sends a request to /login, the way a browser that holds these cookies does. */
  const visit = async (fields?: Record<string, string>, cookie = "", origin = site) => {
    const headers: Record<string, string> = { origin, cookie };
    const init = fields ? { method: "POST", headers, body: new URLSearchParams(fields).toString() } : { headers };
    const answer = await review(new Request(`${site}/login`, init), context);
    return { status: answer.status, cookie: answer.headers.get("set-cookie") ?? "", text: await answer.text() };
  };
  const cookieFrom = ({ cookie }: { cookie: string }) => cookie.split(";")[0]!;
  const chosen = "a-chosen-password";
  /** Logs in the way staff do: with their own password, after choosing one at the first login. */
  const logIn = async (username = "jordan") => {
    const own = await visit({ action: "login", username, password: chosen });
    if (own.status === 303) return cookieFrom(own);
    const password = context.settings.staffLogins.get(username) ?? "";
    const temporary = cookieFrom(await visit({ action: "login", username, password }));
    return cookieFrom(await visit({ action: "choose", password: chosen, again: chosen }, temporary));
  };
  const staff = async (fields?: Record<string, string>, username?: string) =>
    visit(fields, await logIn(username));
  const tick = (lookForMissedSales = false) => upkeep(context, { lookForMissedSales });
  return { ...kit, engine, later, post, start, ask, sell, notify, buy, purchase, age, visit, cookieFrom, logIn, staff, tick };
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

test.describe("payments that staff confirm", () => {
  const setUpStaff = async () => {
    const kit = await setUp();
    kit.context.settings.mindbody = undefined;
    kit.context.settings.staffConfirms = true;
    const idOf = async (email: string) =>
      (await listRegistrations(kit.store)).find(({ state, entry }) => state === "unpaid" && entry.email === email)!.id;
    return { ...kit, idOf };
  };

  test("are switched on by one setting, and need a staff login", () => {
    const read = (all: Record<string, string>) => readSettings((name) => all[name]);
    const on = read({ PAYMENTS_ENABLED: "staff", STAFF_LOGINS: "jordan:a-long-test-password" });
    expect([on.staffConfirms, on.mindbody]).toEqual([true, undefined]);
    expect(read({ PAYMENTS_ENABLED: "staff", STAFF_LOGINS: "jordan:short" }).staffConfirms).toBe(false);
    expect(read({ PAYMENTS_ENABLED: "staff" }).staffConfirms).toBe(false);
    expect(read({ PAYMENTS_ENABLED: "true", STAFF_LOGINS: "jordan:a-long-test-password" }).staffConfirms).toBe(false);
  });

  test("send someone to Coach Engine once, and only after staff confirm", async () => {
    const { post, start, ask, staff, engine, idOf, tick } = await setUpStaff();
    expect(await (await post(visitor)).json()).toMatchObject({ state: "awaiting_payment", staffConfirms: true });
    const token = await start();
    const other = await start({ first_name: "Sam", email: "sam@example.com", phone: "7025550199" });
    await tick(true);
    expect(engine.received).toEqual([]);

    const id = await idOf("dana@example.com");
    expect((await staff({ action: "paid", id })).text).toContain("Tick the box first");
    expect(await ask(token)).toBe("awaiting_payment");
    const answers = await Promise.all([1, 2].map(() => staff({ action: "paid", id, seen: "yes" })));
    expect(answers.filter(({ text }) => text.includes("Dana Reyes is in Coach Engine"))).toHaveLength(1);
    await staff({ action: "paid", id, seen: "yes" });
    await tick(true);
    expect(engine.received).toEqual([expect.objectContaining({ type: "non-member", email: "dana@example.com" })]);
    expect([await ask(token), await ask(other)]).toEqual(["enrolled", "awaiting_payment"]);
    // They can't be talked into paying again.
    expect((await post(visitor)).status).toBe(409);
    const { text } = await staff();
    expect(text.indexOf("sam@example.com")).toBeLessThan(text.indexOf("<h2>Confirmed"));
    expect(text.indexOf("dana@example.com")).toBeGreaterThan(text.indexOf("<h2>Confirmed"));
    expect(text).toContain("by jordan. In Coach Engine.");
  });

  test("still count after the deadline, for people who paid before it", async () => {
    const { start, ask, staff, context, idOf, post } = await setUpStaff();
    const token = await start();
    context.campaign = { ...context.campaign, closesAt: Date.now() - 1_000 };
    expect(await ask(token)).toBe("closed");
    expect((await post(visitor)).status).toBe(410);
    await staff({ action: "paid", id: await idOf("dana@example.com"), seen: "yes" });
    expect(await ask(token)).toBe("enrolled");
  });

  test("are kept and sent later when Coach Engine is down", async () => {
    const { start, ask, staff, engine, idOf, tick } = await setUpStaff();
    const token = await start();
    engine.answer = 503;
    const id = await idOf("dana@example.com");
    expect((await staff({ action: "paid", id, seen: "yes" })).text).toContain("payment is confirmed, but");
    expect(await ask(token)).toBe("paid");
    engine.answer = 200;
    await tick();
    expect(engine.received).toHaveLength(1);
  });

  test("can't be confirmed by hand in automatic mode", async () => {
    const { start, ask, staff, store } = await setUp();
    const token = await start();
    const [{ id }] = (await listRegistrations(store)) as [Registration];
    await staff({ action: "paid", id, seen: "yes" });
    expect(await ask(token)).toBe("awaiting_payment");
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

test.describe("alerts", () => {
  /** Stands in for Netlify Forms, which emails what it gets. */
  const withForm = async () => {
    const kit = await setUp();
    const emails: URLSearchParams[] = [];
    const form = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      emails.push(new URLSearchParams(Buffer.concat(chunks).toString()));
      response.writeHead(request.url === "/staff-alert.html" ? 200 : 404).end();
    });
    await new Promise<void>((resolve) => form.listen(0, "127.0.0.1", resolve));
    form.unref();
    kit.context.siteUrl = `http://127.0.0.1:${(form.address() as AddressInfo).port}`;
    return { ...kit, emails, form };
  };

  test("tell staff who signed up, once, and keep the details out of the webhook", async () => {
    const { post, start, later, emails, context, engine } = await withForm();
    context.settings.staffConfirms = true;
    context.settings.alertWebhook = `http://127.0.0.1:${engine.port}/alert`;
    await post(member);
    await post(member);
    await start();
    await start();
    await Promise.all(later);
    const details = "Name: Dana Reyes\nPhone: +17025550142\nEmail: dana@example.com";
    const messages = emails.map((email) => email.get("message"));
    expect(messages.sort()).toEqual([
      `A member signed up.\n${details}\n${context.siteUrl}/login`,
      `A non-member filled in the form. Look for their payment in Mindbody, then confirm it.\n${details}\n${context.siteUrl}/login`,
    ]);
    expect(emails[0]!.get("form-name")).toBe("staff-alert");
    const notes = engine.received.filter(({ message }) => message);
    expect(notes).toHaveLength(2);
    expect(JSON.stringify(notes)).not.toMatch(/dana|reyes|555/i);
    const page = await readFile("public/staff-alert.html", "utf8");
    for (const name of ["staff-alert", "subject", "message"]) expect(page).toContain(`name="${name}"`);
  });

  test("never get in the way of a sign-up", async () => {
    const { post, later, form, engine } = await withForm();
    form.close();
    form.closeAllConnections();
    expect(await (await post(member)).json()).toEqual({ state: "enrolled" });
    await Promise.all(later);
    expect(engine.received).toHaveLength(1);
  });
});

test.describe("staff review", () => {
  test("shows members, and whether Coach Engine has them", async () => {
    const { post, staff, engine } = await setUp();
    await post(member);
    engine.answer = 500;
    await post({ ...member, first_name: "Sam", email: "sam@example.com" });
    const { text } = await staff();
    expect(text).toContain("Members (2)");
    expect(text).toMatch(/dana@example\.com[^<]*<br>In Coach Engine\./);
    expect(text).toMatch(/sam@example\.com[^<]*<br>Not in Coach Engine yet/);
  });

  test("lets in only the people on the list", async () => {
    const { visit, logIn, post } = await setUp();
    await post(member);
    const out = await visit();
    expect(out.text).toContain("Staff login");
    expect(out.text).not.toContain("dana");

    const wrong = [
      await visit({ action: "login", username: "jordan", password: "wrong" }),
      await visit({ action: "login", username: "jordan", password: "another-long-password" }),
      await visit({ action: "login", username: "someone", password: "a-long-test-password" }),
      await visit({ action: "login", username: "someone", password: "" }),
      await visit({ action: "login" }),
    ];
    for (const { status, cookie, text } of wrong) expect([status, cookie, text]).toEqual([401, "", wrong[0]!.text]);

    const right = await visit({ action: "login", username: " Jordan ", password: "a-long-test-password" });
    expect(right.status).toBe(303);
    for (const part of ["Secure", "HttpOnly", "SameSite=Lax"]) expect(right.cookie).toContain(part);
    expect((await visit(undefined, await logIn())).text).toContain("dana@example.com");
    expect((await visit(undefined, await logIn("casey"))).text).toContain("dana@example.com");
  });

  test("ends a session when it's forged, old, logged out or no longer allowed", async () => {
    const { visit, logIn, context } = await setUp();
    await logIn("casey");
    const cookie = await logIn();
    const isIn = async (value: string) => !(await visit(undefined, value)).text.includes("<h1>Staff login");
    expect(await isIn(cookie)).toBe(true);
    expect(await isIn(cookie.replace("jordan", "casey"))).toBe(false);
    expect(await isIn(cookie.replace(/\.\d+\./, ".9999999999999."))).toBe(false);
    expect(await isIn("__Host-staff=jordan.9999999999999.")).toBe(false);
    expect((await visit({ action: "logout" }, cookie)).cookie).toContain("Max-Age=0");
    expect((await visit({ action: "dismiss", sale: "1" })).status).toBe(401);
    expect((await visit({ action: "dismiss", sale: "1" }, cookie, "https://elsewhere.example")).status).toBe(403);

    const now = Date.now;
    Date.now = () => now() + 13 * 60 * 60_000;
    try {
      expect(await isIn(cookie)).toBe(false);
    } finally {
      Date.now = now;
    }
    context.settings.staffLogins = new Map([["jordan", "a-new-long-password"]]);
    expect(await isIn(cookie)).toBe(false);
    context.settings.staffLogins = new Map();
    expect((await visit(undefined, cookie)).status).toBe(503);
  });

  test("makes everyone replace the temporary password before they see anything", async () => {
    const { visit, cookieFrom, post, store, context } = await setUp();
    await post(member);
    const login = (password: string) => visit({ action: "login", username: "jordan", password });
    const temporary = cookieFrom(await login("a-long-test-password"));
    const first = await visit(undefined, temporary);
    expect(first.text).toContain("Choose your password");
    expect(first.text).not.toContain("dana");
    expect((await visit({ action: "dismiss", sale: "1" }, temporary)).text).toContain("Choose your password");

    for (const [password, again, message] of [
      ["short", "short", "at least 12"],
      ["my-own-password", "my-own-pasword", "aren't the same"],
      ["a-long-test-password", "a-long-test-password", "different one"],
    ] as const) {
      const answer = await visit({ action: "choose", password, again }, temporary);
      expect([answer.status, answer.cookie]).toEqual([400, ""]);
      expect(answer.text).toContain(message);
    }
    const saved = await visit({ action: "choose", password: "my-own-password", again: "my-own-password" }, temporary);
    expect((await visit(undefined, cookieFrom(saved))).text).toContain("dana@example.com");
    // The temporary password and its session are worthless now, also for choosing yet another password.
    expect((await login("a-long-test-password")).status).toBe(401);
    expect((await visit({ action: "choose", password: "someone-elses-one", again: "someone-elses-one" }, temporary)).status).toBe(401);
    expect((await login("my-own-password")).status).toBe(303);
    expect(JSON.stringify([...store.entries])).not.toMatch(/my-own-password|a-long-test-password/);

    // A new temporary password resets a forgotten one.
    context.settings.staffLogins = new Map([["jordan", "a-new-long-password"]]);
    expect((await login("my-own-password")).status).toBe(401);
    expect((await visit(undefined, cookieFrom(await login("a-new-long-password")))).text).toContain("Choose your password");
  });

  test("reads logins from the settings, and skips weak ones", () => {
    const read = (text: string) => [...readSettings((name) => (name === "STAFF_LOGINS" ? text : undefined)).staffLogins];
    expect(read("Jordan: a-long:test-password ,casey:another-long-password,\n")).toEqual([
      ["jordan", "a-long:test-password"],
      ["casey", "another-long-password"],
    ]);
    expect(read("jordan:short, a-long-test-password, :a-long-test-password")).toEqual([]);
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
