/**
 * POST /api/signup. Checks a sign-up. Members go to Coach Engine right away. Non-members are saved and get
 * the way to Mindbody's checkout; they go to Coach Engine only after a verified
 * payment (server/purchases.ts), or one that staff confirmed (server/review.ts).
 */
import { sendAlert } from "../../server/alert";
import type { Campaign } from "../../server/campaign";
import { deliver } from "../../server/coach-engine";
import {
  changeRegistration,
  findPeople,
  getRegistration,
  isPaid,
  newToken,
  normalEmail,
  normalName,
  normalPhone,
  saveRegistration,
  sha256,
  type Entry,
  type Registration,
} from "../../server/registrations";
import type { Settings } from "../../server/settings";
import type { Store } from "../../server/store";

export interface Context {
  request: Request;
  settings: Settings;
  store: Store;
  campaign: Campaign;
  siteUrl?: string;
}

/** Keeps the function running for work that the visitor shouldn't wait for. */
type RunLater = (work: Promise<unknown>) => void;

/**
 * The only option of the "Marketing SMS consent" checkbox in Coach Engine. It has to match that
 * option letter for letter, so change both together.
 */
export const consentOption =
  "By checking this box, I consent to receive marketing and promotional text messages from Inferno Hot Pilates & Cyclone Las Vegas, including special offers, promotions, events, and new class or product updates. Message frequency varies. Message & data rates may apply. Text HELP for help, reply STOP to opt out.";

/** Change this whenever the wording of a consent box on the page changes. */
const consentVersion = "2026-12-22";

const maxLength = 4_000;

const reply = (status: number, body?: object) =>
  body
    ? Response.json(body, { status, headers: { "cache-control": "no-store" } })
    : new Response(null, { status, headers: { "cache-control": "no-store" } });

/** Builds the entry from known fields only, or returns undefined when something is missing or wrong. */
export const toEntry = (input: Record<string, unknown>, source: string): Entry | undefined => {
  const text = (name: string, max: number) => {
    const value = input[name];
    return typeof value === "string" && value.trim().length <= max ? value.trim() : "";
  };
  const yesOrNo = (name: string) => (input[name] === true ? "yes" : "no");

  const isNew = input.type === "non-member";
  const first_name = text("first_name", 100);
  const last_name = text("last_name", 100);
  const email = text("email", 254);
  const digits = text("phone", 40).replace(/\D/g, "");

  if (!isNew && input.type !== "member") return;
  if (!first_name || !last_name) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^1?\d{10}$/.test(digits)) return;
  if (isNew && !(input.lives_local_and_new === true && input.service_texts === true)) return;

  // Every entry has the same fields, so one mapping in the workflow covers both choices.
  // Members aren't asked about marketing here, so a member's sign-up can neither give nor withdraw consent.
  const marketing = isNew ? yesOrNo("marketing_texts") : "no";
  return {
    source,
    type: isNew ? "non-member" : "member",
    first_name,
    last_name,
    email,
    // The format Coach Engine matches contacts on, for example +17025550142.
    phone: `+1${digits.slice(-10)}`,
    challenge_texts: isNew ? "not asked" : yesOrNo("challenge_texts"),
    lives_local_and_new: isNew ? "yes" : "not asked",
    service_texts: isNew ? "yes" : "not asked",
    marketing_texts: marketing,
    marketing_sms_consent: marketing === "yes" ? consentOption : "",
  };
};

/** Who signed up, for the email to staff. */
const describe = ({ first_name, last_name, phone, email }: Entry) =>
  `Name: ${first_name} ${last_name}\nPhone: ${phone}\nEmail: ${email}`;

const isSamePerson = (a: Entry, b: Entry) =>
  normalEmail(a.email ?? "") === normalEmail(b.email ?? "") &&
  normalPhone(a.phone ?? "") === normalPhone(b.phone ?? "") &&
  normalName(a.first_name ?? "", a.last_name ?? "") === normalName(b.first_name ?? "", b.last_name ?? "");

const signUpMember = async (context: Context, registration: Registration, runLater: RunLater) => {
  const { store, settings, campaign } = context;
  // The ID comes from the answers, so a double click or a second try finds the first sign-up.
  const id = await sha256(JSON.stringify([campaign.id, registration.entry]));
  if (!(await getRegistration(store, id))) {
    try {
      await saveRegistration(store, { ...registration, id, state: "ready" });
      runLater(sendAlert(context, "A member signed up.", describe(registration.entry)));
    } catch (error) {
      // The same sign-up arrived twice at once, and the other one was first.
      if (!(await getRegistration(store, id))) throw error;
    }
  }
  await deliver(store, id, settings);
  const state = (await getRegistration(store, id))?.state;
  return reply(200, { state: state === "sent" ? "enrolled" : "received" });
};

const signUpNonMember = async (context: Context, registration: Registration, runLater: RunLater) => {
  const { store, settings, campaign } = context;
  const { entry } = registration;
  const earlier = (await findPeople(store, campaign.id, entry.email ?? "", entry.phone ?? "")).filter(
    (other) => other.entry.type === "non-member" && isSamePerson(other.entry, entry),
  );
  // Already paid. Don't let them pay twice.
  if (earlier.some(isPaid)) return reply(409);

  const token = newToken();
  const id = await sha256(token);
  await saveRegistration(store, { ...registration, id });
  // Sending the form again before paying isn't news.
  if (!earlier.some(({ state }) => state === "unpaid")) {
    const next = settings.staffConfirms ? "Look for their payment in Mindbody, then confirm it." : "They're on the payment step.";
    runLater(sendAlert(context, `A non-member filled in the form. ${next}`, describe(entry)));
  }
  for (const other of earlier) {
    await changeRegistration(store, other.id, (current) =>
      current.state === "unpaid" ? { ...current, state: "replaced", stateAt: Date.now(), replacedBy: id } : undefined,
    );
  }
  return reply(200, {
    state: "awaiting_payment",
    token,
    checkoutUrl: campaign.offer.checkoutUrl,
    staffConfirms: settings.staffConfirms,
  });
};

export const signUp = async (context: Context, runLater: RunLater): Promise<Response> => {
  const { request, settings, campaign } = context;
  // Browsers always send Origin with a POST, so this turns away forms on other sites.
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415);

  let input: unknown;
  try {
    const body = await request.text();
    if (body.length > maxLength) return reply(413);
    input = JSON.parse(body);
  } catch {
    return reply(400);
  }
  if (typeof input !== "object" || input === null) return reply(400);

  // People never see this field, so only bots fill it in. Let them think it worked.
  if ("company" in input && input.company) return reply(200, { state: "enrolled" });

  const entry = toEntry(input as Record<string, unknown>, campaign.source);
  if (!entry) return reply(400);
  if (Date.now() >= campaign.closesAt) return reply(410);
  if (!settings.signupWebhook) {
    console.error("SIGNUP_WEBHOOK is not set");
    return reply(503);
  }
  const isNew = entry.type === "non-member";
  if (isNew && !settings.mindbody && !settings.staffConfirms) {
    console.error("Payments are off, or a setting they need is missing");
    return reply(503);
  }

  const now = Date.now();
  const registration: Registration = {
    id: "",
    campaign: campaign.id,
    entry,
    consent: { at: new Date(now).toISOString(), version: consentVersion },
    createdAt: now,
    state: "unpaid",
    stateAt: now,
    attempts: 0,
  };
  try {
    return await (isNew ? signUpNonMember : signUpMember)(context, registration, runLater);
  } catch (error) {
    console.error("A sign-up could not be saved:", error instanceof Error ? error.message : "unknown error");
    return reply(502);
  }
};
