import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { signUp } from "../functions/api/signup";
import { studioTime } from "../server/mindbody";
import { review } from "../server/review";
import { processSale, recordSale } from "../server/purchases";
import { status } from "../server/status";
import { coachEngine } from "./coach-engine";
import { serviceId, testContext } from "./stand-ins";

const fill = async (page: Page) => {
  await page.getByLabel("First name").fill("Dana");
  await page.getByLabel("Last name").fill("Reyes");
  await page.getByLabel("Email").fill("dana@example.com");
  await page.getByLabel("Phone").fill("(702) 555-0142");
};
const submit = (page: Page) => page.locator("#join .step-1 [type=submit]").click();

test.beforeEach(async ({ page }) => {
  // The page closes by itself, so its clock stays before the deadline.
  await page.clock.setFixedTime("2026-12-28T12:00:00-08:00");
  await page.goto("/");
});

test("has no accessibility violations, with or without errors showing", async ({ page }) => {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await submit(page);
  await expect(page.getByText("Enter your first name.")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("desktop sections fit a laptop and a wide monitor", async ({ page }) => {
  for (const [width, height] of [
    [1024, 600],
    [1280, 720],
    [1292, 870],
    [1366, 768],
    [1440, 900],
    [1536, 864],
    [1908, 907],
    [1920, 1080],
    [2560, 1080],
    [2560, 1440],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    const oversized = await page.locator("main > section, footer").evaluateAll((sections) =>
      sections.filter((section) => section.getBoundingClientRect().height > innerHeight + 1).map((section) => section.className),
    );
    expect(oversized).toEqual([]);
    const panel = await page.locator("#join").boundingBox();
    expect(panel!.height).toBeLessThanOrEqual(height);
    await expect(page.locator(".hero-row .button")).toBeInViewport({ ratio: 1 });
  }
});

test("never scrolls sideways", async ({ page }) => {
  for (const width of [320, 375, 390, 430, 768, 820, 880, 1024, 1920, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test("explains mistakes and moves to the first one", async ({ page }) => {
  await fill(page);
  await page.getByLabel("Email").fill("dana@");
  await page.getByLabel("Phone").fill("555");
  await submit(page);
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveAccessibleDescription("Enter an email like name@example.com.");
  await expect(page.getByLabel("Phone")).toHaveAccessibleDescription("Enter a 10-digit phone number.");
});

/** Runs the real functions, with stand-ins for storage, Mindbody and Coach Engine. */
const runServer = async (page: Page) => {
  const engine = await coachEngine();
  const kit = testContext(engine.port);
  // A page of our own stands in for Mindbody's checkout.
  const { offer } = kit.context.campaign;
  kit.context.campaign = { ...kit.context.campaign, offer: { ...offer, checkoutUrl: new URL("/robots.txt", page.url()).href } };
  const handle = (path: string, run: (request: Request) => Promise<Response>) =>
    page.context().route(`**${path}`, async (route) => {
      const sent = route.request();
      const headers = await sent.allHeaders();
      const answer = await run(
        new Request(sent.url(), {
          method: "POST",
          headers: { origin: headers.origin ?? "", "content-type": headers["content-type"] ?? "" },
          body: sent.postData(),
        }),
      );
      await route.fulfill({ status: answer.status, body: await answer.text(), contentType: "application/json" });
    });
  await handle("/api/signup", (request) => signUp({ request, ...kit.context }, () => {}));
  await handle("/api/registration-status", (request) => status(request, kit.store, kit.context.campaign.closesAt));
  /** Dana pays. `changes` can make it a sale that doesn't check out. */
  const pay = async (changes: object = {}) => {
    kit.mindbody.clients.set("C1", { Id: "C1", FirstName: "Dana", LastName: "Reyes", Email: "dana@example.com" });
    kit.mindbody.sales.set(1, {
      Id: 1,
      ClientId: "C1",
      SaleDateTime: studioTime(new Date()),
      PurchasedItems: [{ Id: serviceId, IsService: true, UnitPrice: 98, TotalAmount: 98, ...changes }],
      Payments: [{ Amount: 98, Type: "Visa" }],
    });
    await recordSale(kit.store, 1);
    await processSale(kit.context, 1);
  };
  return { engine, pay, ...kit };
};
const entry = {
  source: "New Year New Fire",
  first_name: "Dana",
  last_name: "Reyes",
  email: "dana@example.com",
  phone: "+17025550142",
};

for (const texts of ["yes", "no"]) {
  test(`sends a member entry with challenge texts=${texts} without marketing consent`, async ({ page }) => {
    const { engine } = await runServer(page);
    await fill(page);
    if (texts === "yes") await page.getByLabel(/Text me about/).check();
    await expect(page.getByText("Offers and event texts")).toBeHidden();
    if (texts === "no") {
      // A stale or forged member opt-in must be ignored by the server too.
      await page.route("**/api/signup", async (route) => {
        const body = route.request().postDataJSON();
        await route.fallback({ postData: JSON.stringify({ ...body, marketing_texts: true }) });
      });
    }
    await submit(page);
    await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible();
    const answers = {
      challenge_texts: texts,
      lives_local_and_new: "not asked",
      service_texts: "not asked",
      marketing_texts: "no",
      marketing_sms_consent: "",
    };
    expect(engine.received).toEqual([{ ...entry, type: "member", ...answers }]);
  });
}

for (const texts of ["yes", "no"]) {
  test(`takes a non-member through the form and payment with marketing texts=${texts}`, async ({ page }) => {
    const { engine, pay } = await runServer(page);
    const height = () => page.locator("#join").evaluate((element) => (element as HTMLElement).offsetHeight);
    const size = await height();
    await page.getByRole("radio", { name: "Non-member" }).check();
    expect(await height()).toBe(size);
    await fill(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "LOCK IT IN" })).toBeInViewport();
    await expect(page.getByLabel("First name")).toBeHidden();
    expect(await height()).toBe(size);

    await page.getByRole("button", { name: "Continue to payment" }).click();
    await expect(page.getByLabel(/new to INFERNO/)).toBeFocused();
    await expect(page.getByText("Check this box to continue.")).toBeVisible();
    await expect(page.locator(".step-2")).toHaveCSS("opacity", "1");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(engine.received).toEqual([]);

    await page.getByLabel(/new to INFERNO/).check();
    await page.getByLabel(/non-marketing/).check();
    if (texts === "yes") await page.getByLabel(/marketing and promotional/).filter({ visible: true }).check();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByLabel("First name")).toHaveValue("Dana");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await expect(page.getByRole("heading", { name: "PAYMENT", exact: true })).toBeFocused();
    await expect(page.getByText("Dana Reyes", { exact: true })).toBeVisible();
    await expect(page.locator(".done")).toBeHidden();
    await expect(page.locator(".screen").first()).toHaveCSS("opacity", "1");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await height()).toBe(size);
    expect(engine.received).toEqual([]);

    const opened = page.waitForEvent("popup");
    await page.getByRole("link", { name: "Pay $98 with Mindbody" }).click();
    const mindbody = await opened;
    await mindbody.waitForURL("**/robots.txt");
    expect(await mindbody.evaluate(() => window.opener)).toBeNull();
    await expect(page.getByText("Waiting for your payment")).toBeVisible();
    await expect(page.locator(".done")).toBeHidden();
    expect(await height()).toBe(size);
    await pay();
    await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible({ timeout: 10_000 });
    expect(await height()).toBe(size);
    expect(engine.received).toEqual([expect.objectContaining({ ...entry, type: "non-member", marketing_texts: texts })]);
  });
}

const startCheckout = async (page: Page) => {
  await page.getByRole("radio", { name: "Non-member" }).check();
  await fill(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel(/new to INFERNO/).check();
  await page.getByLabel(/non-marketing/).check();
  await page.getByRole("button", { name: "Continue to payment" }).click();
};
const payLink = (page: Page) => page.getByRole("link", { name: /Mindbody|checkout/ });

test("goes back from payment, and picks up after a refresh", async ({ page }) => {
  const { pay, engine } = await runServer(page);
  await startCheckout(page);
  await expect(payLink(page)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(payLink(page)).toBeHidden();
  await expect(page.getByLabel(/new to INFERNO/)).toBeChecked();
  expect(engine.received).toEqual([]);

  await page.reload();
  await expect(page.getByText("Waiting for your payment")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open checkout again" })).toBeVisible();
  await pay();
  await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible({ timeout: 10_000 });
});

test("lets someone leave while staff confirm the payment", async ({ page }) => {
  const { context, engine } = await runServer(page);
  context.settings.mindbody = undefined;
  context.settings.staffConfirms = true;
  const height = () => page.locator("#join").evaluate((element) => (element as HTMLElement).offsetHeight);
  const size = await height();
  await startCheckout(page);
  await expect(payLink(page)).toBeVisible();
  const opened = page.waitForEvent("popup");
  await payLink(page).click();
  await opened;
  await expect(page.getByText("you can close this page").filter({ visible: true })).toBeVisible();
  await expect(page.locator('[data-screen="unconfirmed"]')).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await height()).toBe(size);
  await page.reload();
  await expect(page.getByText("you can close this page").filter({ visible: true })).toBeVisible();
  expect(engine.received).toEqual([]);

  // Staff log in and confirm it in their own tab.
  // A real server, because the browser has to follow the redirect and keep the cookie.
  const server = createServer(async (incoming, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const { method = "GET", headers } = incoming;
    const body = method === "POST" ? Buffer.concat(chunks).toString() : undefined;
    const request = new Request(`http://${headers.host}/login`, { method, headers: headers as Record<string, string>, body });
    const answer = await review(request, context);
    response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  server.unref();
  const staff = await page.context().newPage();
  await staff.goto(`http://localhost:${(server.address() as AddressInfo).port}/login`);
  expect((await new AxeBuilder({ page: staff }).analyze()).violations).toEqual([]);
  await staff.getByLabel("Username").fill("someone");
  await staff.getByLabel("Password").fill("a-long-test-password");
  await staff.getByRole("button", { name: "Log in" }).click();
  await expect(staff.getByRole("alert")).toContainText("don't match");
  await staff.getByLabel("Username").fill("Jordan");
  await staff.getByLabel("Password").fill("a-long-test-password");
  await staff.getByRole("button", { name: "Log in" }).click();
  await expect(staff.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  expect((await new AxeBuilder({ page: staff }).analyze()).violations).toEqual([]);
  await staff.getByLabel("New password", { exact: true }).fill("my-own-password");
  await staff.getByLabel("New password again").fill("my-own-password");
  await staff.getByRole("button", { name: "Save password" }).click();
  await expect(staff.getByText("Did they pay? (1)")).toBeVisible();
  expect((await new AxeBuilder({ page: staff }).analyze()).violations).toEqual([]);
  expect(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await staff.getByLabel("I saw their $98 purchase").check();
  await staff.getByRole("button", { name: "Paid, start their texts" }).click();
  await expect(staff.getByText("Dana Reyes is in Coach Engine")).toBeVisible();
  await staff.getByRole("link", { name: "Back to the list" }).click();
  await expect(staff.getByText("by jordan. In Coach Engine.")).toBeVisible();
  await staff.getByRole("button", { name: "Log out" }).click();
  await expect(staff.getByLabel("Password")).toBeVisible();

  await page.reload();
  await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible();
  expect(engine.received).toHaveLength(1);
});

test("tells someone whose payment needs a look not to pay again", async ({ page }) => {
  const { pay, engine } = await runServer(page);
  await startCheckout(page);
  await expect(payLink(page)).toBeVisible();
  await pay({ UnitPrice: 1 });
  await expect(page.getByText("Please don't pay again").filter({ visible: true })).toBeVisible({ timeout: 10_000 });
  await expect(payLink(page)).toBeHidden();
  await expect(page.locator(".done")).toBeHidden();
  expect(engine.received).toEqual([]);
});

test("takes no sign-ups or payments after the deadline", async ({ page }) => {
  const { context, engine } = await runServer(page);
  await startCheckout(page);
  await expect(payLink(page)).toBeVisible();

  // The payment step was left open, and the page hasn't heard from the server yet.
  const closed = page.getByRole("heading", { name: "SIGN-UPS HAVE CLOSED" });
  await page.clock.setFixedTime("2027-01-04T00:00:00-08:00");
  await payLink(page).click();
  await expect(closed).toBeVisible();
  await expect(payLink(page)).toBeHidden();
  expect(page.context().pages()).toHaveLength(1);

  context.campaign.closesAt = Date.now();
  await page.reload();
  await expect(closed).toBeVisible({ timeout: 10_000 });
  await expect(payLink(page)).toBeHidden();

  // A new visitor sees no form at all.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(closed).toBeVisible();
  await expect(page.getByLabel("First name")).toBeHidden();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(engine.received).toEqual([]);
});

test("explains when payments aren't open, sign-ups closed or someone already paid", async ({ page }) => {
  for (const [code, message] of [
    [503, "isn't open yet"],
    [410, "sign-ups have closed"],
    [409, "already paid"],
  ] as const) {
    await page.unroute("**/api/signup");
    await page.route("**/api/signup", (route) => route.fulfill({ status: code }));
    if (code === 503) await startCheckout(page);
    else await page.getByRole("button", { name: "Continue to payment" }).click();
    await expect(page.getByRole("alert").filter({ visible: true })).toContainText(message);
    await expect(payLink(page)).toBeHidden();
  }
});

test("switches the wording by keyboard and keeps what was typed", async ({ page }) => {
  await fill(page);
  await expect(page.getByRole("heading", { name: "MEMBERS JOIN FREE" })).toBeVisible();
  await page.getByRole("radio", { name: "Member Join free" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Non-member" })).toBeChecked();
  await expect(page.getByRole("heading", { name: "NEW HERE? JUMP IN" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "MEMBERS JOIN FREE" })).toHaveCount(0);
  await expect(page.getByLabel("First name")).toHaveValue("Dana");
  // Wait for the fade, or the contrast check reads half-faded text.
  await expect(page.locator(".signup-text .for-new").first()).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("keeps the entry when sending fails, and can send it again", async ({ page }) => {
  const { engine } = await runServer(page);
  await page.route("**/api/signup", (route) => route.fulfill({ status: 502 }), { times: 1 });
  await fill(page);
  await submit(page);
  await expect(page.getByRole("alert")).toContainText("That didn't go through");
  await expect(page.getByLabel("First name")).toHaveValue("Dana");
  await submit(page);
  await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible();
  expect(engine.received).toHaveLength(1);
});

test("doesn't confirm a member before Coach Engine does", async ({ page }) => {
  const { engine } = await runServer(page);
  engine.answer = 500;
  await fill(page);
  await submit(page);
  await expect(page.getByText("WE'VE GOT IT, DANA")).toBeVisible();
});

test("sends people to the front desk until the workflow is connected", async ({ page }) => {
  await page.route("**/api/signup", (route) => route.fulfill({ status: 503 }));
  await fill(page);
  await submit(page);
  await expect(page.getByRole("alert")).toContainText("Please sign up at the front desk");
});

test("the browser blocks nothing the page needs", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  await page.reload();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForLoadState("networkidle");
  await expect(page.locator("meta[http-equiv=content-security-policy]")).toHaveCount(1);
  expect(problems).toEqual([]);
});
