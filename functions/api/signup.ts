/**
 * POST /api/signup, a Cloudflare Pages Function. It checks a sign-up and passes it to Coach Engine,
 * so the workflow's link stays on the server. The link is the SIGNUP_WEBHOOK secret in the hosting settings.
 */
interface Context {
  request: Request;
  env: { SIGNUP_WEBHOOK?: string };
}

/**
 * The only option of the "Marketing SMS consent" checkbox in Coach Engine. It has to match that
 * option letter for letter, so change both together.
 */
const consentOption =
  "By checking this box, I consent to receive marketing and promotional text messages from Inferno Hot Pilates & Cyclone Las Vegas, including special offers, promotions, events, and new class or product updates. Message frequency varies. Message & data rates may apply. Text HELP for help, reply STOP to opt out.";

const maxLength = 4_000;

const reply = (status: number) =>
  new Response(null, { status, headers: { "cache-control": "no-store" } });

/** Builds the entry from known fields only, or returns undefined when something is missing or wrong. */
const toEntry = (input: Record<string, unknown>) => {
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
  const marketing = yesOrNo("marketing_texts");
  return {
    source: "New Year New Fire",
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

export const onRequestPost = async ({ request, env }: Context): Promise<Response> => {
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
  if ("company" in input && input.company) return reply(204);

  const entry = toEntry(input as Record<string, unknown>);
  if (!entry) return reply(400);
  if (!env.SIGNUP_WEBHOOK) {
    console.error("SIGNUP_WEBHOOK is not set");
    return reply(503);
  }

  try {
    const response = await fetch(env.SIGNUP_WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(entry),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return reply(204);
    console.error(`Coach Engine answered ${response.status}`);
  } catch {
    // Leave the error out of the log, because its text can include the link.
    console.error("Coach Engine could not be reached");
  }
  return reply(502);
};
