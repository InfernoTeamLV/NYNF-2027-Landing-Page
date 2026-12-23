import { deliver } from "./coach-engine";
import {
  checkSale,
  isPaidLate,
  link,
  purchaseKey,
  recordSale,
  type Context,
  type Purchase,
} from "./purchases";
import { changeRegistration, getRegistration, listRegistrations, sha256, type Registration } from "./registrations";
import { update } from "./store";

const headers = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex",
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const when = (time: number) =>
  new Date(time).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" });
const person = ({ entry, createdAt }: Registration) =>
  `<b>${escape(`${entry.first_name} ${entry.last_name}`)}</b> ${escape(`${entry.email} ${entry.phone}`)}, signed up ${when(createdAt)}`;
const button = (action: string, label: string, fields: Record<string, string | number>) =>
  `<form method="post">${Object.entries({ action, ...fields })
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`)
    .join("")}<button>${label}</button></form>`;

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><style>body{font:16px/1.5 system-ui;max-width:52rem;margin:2rem auto;padding:0 1rem}
li{margin:0 0 1.5rem;padding:1rem;border:1px solid #bbb;list-style:none}ul{padding:0}form{display:inline-block;margin:.5rem .5rem 0 0}
button,input{font:inherit;padding:.5rem .75rem}</style><h1>${title}</h1>${body}</html>`,
    { status, headers },
  );

const list = (items: string[], empty: string) =>
  items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>` : `<p>${empty}</p>`;

const overview = async ({ store }: Context) => {
  const registrations = await listRegistrations(store);
  const purchases = (
    await Promise.all((await store.list("sales/")).map((key) => store.get<Purchase>(key)))
  ).flatMap((entry) => (entry?.data.state === "review" ? [entry.data] : []));

  const toMatch = purchases.map(({ saleId, problem, buyer, registrationIds = [], receivedAt }) => {
    const people = registrations.filter(({ id, state }) => registrationIds.includes(id) && state === "unpaid");
    const isLate = problem === "paid after the challenge closed";
    return `Mindbody sale <b>${saleId}</b>, ${when(receivedAt)}<br>Why it's here: <b>${problem}</b><br>
      Buyer: ${buyer ? escape(`${buyer.name} ${buyer.email} ${buyer.phone}`) : "look it up in Mindbody"}
      ${people.map((entry) => `<p>Could be: ${person(entry)}<br>${isLate ? "" : button("link", "Yes, enroll them", { sale: saleId, id: entry.id })}</p>`).join("")}
      ${isLate ? "<p>They bought the 14 Day Experience, but they're not in the challenge. Let them know.</p>" : ""}
      ${button("dismiss", isLate ? "Done" : "Not for this challenge", { sale: saleId })}`;
  });
  const unsure = registrations
    .filter(({ state, stateAt }) => state === "uncertain" || (state === "ready" && Date.now() - stateAt > 3_600_000))
    .map(
      (entry) => entry.state === "ready"
        ? `${person(entry)}<br>Not delivered yet. It's tried again every 15 minutes.`
        : `${person(entry)}<br>Look them up in Coach Engine first.<br>
        ${button("arrived", "They're in Coach Engine", { id: entry.id })}
        ${button("resend", "They're not there, send again", { id: entry.id })}`,
    );
  const unpaid = registrations
    .filter(({ state }) => state === "unpaid")
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(
      (entry) => `${person(entry)}<form method="post"><input type="hidden" name="action" value="link">
        <input type="hidden" name="id" value="${entry.id}"><label>Mindbody sale number
        <input name="sale" inputmode="numeric" pattern="[0-9]+" required></label> <button>Enroll with this sale</button></form>`,
    );
  return page(
    "Sign-ups to review",
    `<h2>Purchases to match</h2>${list(toMatch, "Nothing to match.")}
    <h2>Paid or free, but Coach Engine didn't confirm</h2>${list(unsure, "Nothing here.")}
    <h2>Waiting for payment</h2><p>If someone paid with other details, find their sale number in Mindbody.</p>
    ${list(unpaid, "Nobody is waiting.")}`,
  );
};

const act = async (context: Context, form: URLSearchParams): Promise<string> => {
  const { store, settings, campaign, mindbody } = context;
  const id = form.get("id") ?? "";
  const saleId = Number(form.get("sale"));
  switch (form.get("action")) {
    case "link": {
      if (!settings.mindbody || !Number.isSafeInteger(saleId) || saleId <= 0) return "That sale number doesn't look right.";
      const purchase = (await store.get<Purchase>(purchaseKey(saleId)))?.data;
      if (purchase?.state === "linked") return "That sale already belongs to a sign-up.";
      // Staff can accept an odd payment, but not a sale of something else or a refund.
      const sale = await mindbody.getSale(saleId);
      if (!sale || checkSale(sale, settings.mindbody.serviceId, campaign.offer.price) === "other") {
        return `Mindbody shows no active purchase of ${campaign.offer.name} with that sale number.`;
      }
      await recordSale(store, saleId);
      const receivedAt = purchase?.receivedAt ?? Date.now();
      if (isPaidLate(sale, { receivedAt }, campaign)) return "That was paid after the challenge closed, so it can't be enrolled.";
      if (!(await link(context, saleId, id))) return "That sign-up is already paid, or it's gone.";
      return "Matched. The sign-up is on its way to Coach Engine.";
    }
    case "dismiss":
      await update<Purchase>(store, purchaseKey(saleId), ({ buyer, ...purchase }) =>
        purchase.state === "review" ? { ...purchase, state: "dismissed" } : undefined,
      );
      return "Done. That purchase stays out of the challenge.";
    case "arrived":
      await changeRegistration(store, id, (registration) =>
        registration.state === "uncertain" ? { ...registration, state: "sent", stateAt: Date.now() } : undefined,
      );
      return "Done. It's marked as arrived.";
    case "resend": {
      await changeRegistration(store, id, (registration) =>
        registration.state === "uncertain"
          ? { ...registration, state: "ready", stateAt: Date.now(), attempts: 0 }
          : undefined,
      );
      await deliver(store, id, settings);
      const state = (await getRegistration(store, id))?.state;
      return state === "sent" ? "Sent." : "Coach Engine still didn't confirm it. Try again later.";
    }
    default:
      return "Nothing changed.";
  }
};

/** /review. A plain page for staff, behind one password. It works without JavaScript. */
export const review = async (request: Request, context: Context): Promise<Response> => {
  const password = context.settings.reviewPassword;
  if (!password || password.length < 16) return page("Not available", "<p>Set REVIEW_PASSWORD first.</p>", 503);
  const [scheme, credentials = ""] = (request.headers.get("authorization") ?? "").split(" ");
  const given = Buffer.from(credentials, "base64").toString().split(":").slice(1).join(":");
  // Comparing hashes takes the same time however much of the password is right.
  if (scheme !== "Basic" || (await sha256(given)) !== (await sha256(password))) {
    return new Response("Staff only", {
      status: 401,
      headers: { "www-authenticate": 'Basic realm="Staff", charset="UTF-8"', "cache-control": "no-store" },
    });
  }
  if (request.method === "GET") return overview(context);
  if (request.headers.get("origin") !== new URL(request.url).origin) return page("Not allowed", "", 403);
  try {
    const message = await act(context, new URLSearchParams(await request.text()));
    return page("Sign-ups to review", `<p>${escape(message)}</p><p><a href="/review">Back to the list</a></p>`);
  } catch (error) {
    console.error("Review failed:", error instanceof Error ? error.message : "unknown error");
    return page("That didn't work", '<p>Please try again. <a href="/review">Back to the list</a></p>', 502);
  }
};
