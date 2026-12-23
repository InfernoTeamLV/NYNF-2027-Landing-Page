import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { onRequestPost } from "../functions/api/signup";

const fill = async (page: Page) => {
  await page.getByLabel("First name").fill("Dana");
  await page.getByLabel("Last name").fill("Reyes");
  await page.getByLabel("Email").fill("dana@example.com");
  await page.getByLabel("Phone").fill("(702) 555-0142");
};
const submit = (page: Page) => page.locator("#join .step-1 [type=submit]").click();

test.beforeEach(({ page }) => page.goto("/"));

test("has no accessibility violations, with or without errors showing", async ({ page }) => {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await submit(page);
  await expect(page.getByText("Enter your first name.")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("never scrolls sideways", async ({ page }) => {
  for (const width of [320, 390, 768, 880, 1024, 1920]) {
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

/** Runs the real sign-up function against a stand-in for Coach Engine. */
const coachEngine = async (page: Page, status = () => 200) => {
  const received: unknown[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (status() === 200) received.push(JSON.parse(Buffer.concat(chunks).toString()));
    response.writeHead(status()).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  const env = { SIGNUP_WEBHOOK: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };

  await page.route("**/api/signup", async (route) => {
    const sent = route.request();
    const headers = await sent.allHeaders();
    const request = new Request(sent.url(), {
      method: "POST",
      headers: { origin: headers.origin ?? "", "content-type": headers["content-type"] ?? "" },
      body: sent.postData(),
    });
    await route.fulfill({ status: (await onRequestPost({ request, env })).status });
  });
  return received;
};
const entry = {
  source: "New Year New Fire",
  first_name: "Dana",
  last_name: "Reyes",
  email: "dana@example.com",
  phone: "+17025550142",
};

// Coach Engine records consent only when this matches its checkbox option exactly.
const consent = (answer: string) =>
  answer === "yes"
    ? "By checking this box, I consent to receive marketing and promotional text messages from Inferno Hot Pilates & Cyclone Las Vegas, including special offers, promotions, events, and new class or product updates. Message frequency varies. Message & data rates may apply. Text HELP for help, reply STOP to opt out."
    : "";

for (const [texts, offers] of [
  ["yes", "no"],
  ["no", "yes"],
]) {
  test(`sends a member entry with challenge texts=${texts} and marketing texts=${offers}`, async ({ page }) => {
    const received = await coachEngine(page);
    await fill(page);
    if (texts === "yes") await page.getByLabel(/Text me about/).check();
    if (offers === "yes") await page.getByLabel(/marketing and promotional/).filter({ visible: true }).check();
    await submit(page);
    await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible();
    const answers = {
      challenge_texts: texts,
      lives_local_and_new: "not asked",
      service_texts: "not asked",
      marketing_texts: offers,
      marketing_sms_consent: consent(offers),
    };
    expect(received).toEqual([{ ...entry, type: "member", ...answers }]);
  });
}

for (const texts of ["yes", "no"]) {
  test(`takes a non-member through both steps with marketing texts=${texts}`, async ({ page }) => {
    const received = await coachEngine(page);
    const height = () => page.locator("#join").evaluate((element) => (element as HTMLElement).offsetHeight);
    const size = await height();
    await page.getByRole("radio", { name: "Non-member" }).check();
    expect(await height()).toBe(size);
    await fill(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "LOCK IT IN" })).toBeInViewport();
    await expect(page.getByLabel("First name")).toBeHidden();
    expect(await height()).toBe(size);

    await page.getByRole("button", { name: "Join the challenge" }).click();
    await expect(page.getByLabel(/new to INFERNO/)).toBeFocused();
    await expect(page.getByText("Check this box to continue.")).toBeVisible();
    await expect(page.locator(".step-2")).toHaveCSS("opacity", "1");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(received).toEqual([]);

    await page.getByLabel(/new to INFERNO/).check();
    await page.getByLabel(/non-marketing/).check();
    if (texts === "yes") await page.getByLabel(/marketing and promotional/).filter({ visible: true }).check();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByLabel("First name")).toHaveValue("Dana");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Join the challenge" }).click();
    await expect(page.getByText("THANKS, DANA")).toBeVisible();
    expect(await page.locator(".signup").evaluate((element) => element.scrollLeft)).toBe(0);
    const answers = {
      challenge_texts: "not asked",
      lives_local_and_new: "yes",
      service_texts: "yes",
      marketing_texts: texts,
      marketing_sms_consent: consent(texts),
    };
    expect(received).toEqual([{ ...entry, type: "non-member", ...answers }]);
  });
}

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
  let status = 500;
  const received = await coachEngine(page, () => status);
  await fill(page);
  await submit(page);
  await expect(page.getByRole("alert")).toContainText("That didn't go through");
  await expect(page.getByLabel("First name")).toHaveValue("Dana");
  status = 200;
  await submit(page);
  await expect(page.getByText("YOU'RE IN, DANA")).toBeVisible();
  expect(received).toHaveLength(1);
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
