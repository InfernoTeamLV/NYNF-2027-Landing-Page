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
import { changeRegistration, getRegistration, listRegistrations, unpaidLifetime, type Registration } from "./registrations";
import { checkLogin, choosePassword, endSession, minChosenLength, readSession, startSession } from "./session";
import { update } from "./store";

const headers = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex",
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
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
    .join("")}<button${action === "dismiss" || action === "arrived" ? ' class="quiet"' : ""}>${label}</button></form>`;

const style = `*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:#140805;color:#fff;font:16px/1.5 system-ui,sans-serif}
body::before{content:"";display:block;height:6px;background:#f42a22}
main{max-width:52rem;margin:0 auto;padding:2rem 1rem 4rem}
h1,h2{margin:0;font-weight:800;text-transform:uppercase;letter-spacing:.02em;line-height:1.1}
h1{font-size:2.25rem}h2{margin:2.5rem 0 .5rem;font-size:1.5rem}p{margin:0 0 1rem}a{color:#fff}
header{display:flex;flex-wrap:wrap;gap:1rem;align-items:center;justify-content:space-between}header form{margin:0}
ul{margin:0;padding:0;display:grid;gap:1rem}li{padding:1rem;border-left:4px solid #f42a22;background:#2a1410;list-style:none;overflow-wrap:anywhere}
form{display:inline-block;margin:.75rem .5rem 0 0}label{display:block;margin:0 0 .75rem}
button,input{font:inherit}button{min-height:2.75rem;padding:.5rem 1.25rem;border:0;background:#b8131b;color:#fff;font-weight:600;cursor:pointer}
button:hover{background:#d3161f}.quiet{border:1px solid #fff;background:none}.quiet:hover{background:#2a1410}
input:not([type=checkbox]){min-height:2.75rem;padding:.5rem .75rem;border:1px solid #b9a5a0;background:#140805;color:#fff}
input[type=checkbox]{width:1.25rem;height:1.25rem;margin:0 .5rem 0 0;vertical-align:-.25rem;accent-color:#f42a22}
:focus-visible{outline:3px solid #fff;outline-offset:3px}
.login{max-width:24rem;padding-top:12vh}.login img{display:block;width:56px;height:56px;margin:0 0 1.5rem}
.login form{display:block;margin:1.5rem 0 0}.login input,.login button{display:block;width:100%}.login input{margin:.25rem 0 0}
.error{padding:.75rem 1rem;border-left:4px solid #f42a22;background:#2a1410}`;

const document = (title: string, body: string, status: number, more: Record<string, string> = {}) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><link rel="icon" href="/favicon.png"><style>${style}</style>${body}</html>`,
    { status, headers: { ...headers, ...more } },
  );

const page = (title: string, body: string, status = 200) =>
  document(
    title,
    `<main><header><h1>${title}</h1><form method="post"><input type="hidden" name="action" value="logout">
      <button class="quiet">Log out</button></form></header>${body}</main>`,
    status,
  );

const loginPage = (error = "", status = 200, more: Record<string, string> = {}) =>
  document(
    "Staff login",
    `<main class="login"><img src="/favicon.png" alt=""><h1>Staff login</h1>
      ${error && `<p class="error" role="alert">${error}</p>`}
      <form method="post"><input type="hidden" name="action" value="login">
      <label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <button>Log in</button></form></main>`,
    status,
    more,
  );

const newPasswordPage = (error = "", status = 200) =>
  document(
    "Choose your password",
    `<main class="login"><img src="/favicon.png" alt=""><h1>Choose your password</h1>
      ${error ? `<p class="error" role="alert">${error}</p>` : ""}
      <p>Your temporary password worked. Replace it with your own, with at least ${minChosenLength} characters.</p>
      <form method="post"><input type="hidden" name="action" value="choose">
      <label>New password<input name="password" type="password" autocomplete="new-password" minlength="${minChosenLength}" maxlength="200" required></label>
      <label>New password again<input name="again" type="password" autocomplete="new-password" required></label>
      <button>Save password</button></form></main>`,
    status,
  );

const goTo = (cookie: string) =>
  new Response(null, { status: 303, headers: { location: "/login", "set-cookie": cookie, "cache-control": "no-store" } });

const list = (items: string[], empty: string) =>
  items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>` : `<p>${empty}</p>`;

const progress = ({ state }: Registration) =>
  state === "sent" ? "In Coach Engine." : "Not in Coach Engine yet.";

const members = (registrations: Registration[]) => {
  const items = registrations
    .filter(({ entry }) => entry.type === "member")
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((entry) => `${person(entry)}<br>${progress(entry)}`);
  return `<h2>Members (${items.length})</h2><p>They go to Coach Engine by themselves. Details are deleted after 30 days.</p>
    ${list(items, "Nobody yet.")}`;
};

/** Staff confirm payments by hand, so this lists who may have paid and who is already confirmed. */
const paymentsByHand = (registrations: Registration[], price: number) => {
  const unpaid = registrations
    .filter(({ state }) => state === "unpaid")
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(
      (entry) => `${person(entry)}<br>Deleted on ${when(entry.stateAt + unpaidLifetime)} if nobody confirms it.
        <form method="post"><input type="hidden" name="action" value="paid"><input type="hidden" name="id" value="${entry.id}">
        <label><input type="checkbox" name="seen" value="yes" required> I saw their $${price} purchase in Mindbody, paid before sign-ups closed</label>
        <button>Paid, start their texts</button></form>`,
    );
  const confirmed = registrations
    .filter(({ confirmedAt }) => confirmedAt)
    .sort((a, b) => b.confirmedAt! - a.confirmedAt!)
    .map((entry) => `${person(entry)}<br>Confirmed ${when(entry.confirmedAt!)} by ${escape(entry.confirmedBy ?? "staff")}. ${progress(entry)}`);
  return `<h2>Did they pay? (${unpaid.length})</h2><p>Look each person up in Mindbody. New sign-ups can take a minute to show here.</p>
    ${list(unpaid, "Nobody is waiting.")}
    <h2>Confirmed (${confirmed.length})</h2>${list(confirmed, "Nobody yet.")}`;
};

const overview = async ({ store, settings, campaign }: Context) => {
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
  const unconfirmed = `<h2>Paid or free, but Coach Engine didn't confirm</h2>${list(unsure, "Nothing here.")}`;
  if (settings.staffConfirms) {
    return page(
      "Sign-ups to review",
      `${paymentsByHand(registrations, campaign.offer.price)}${members(registrations)}${unconfirmed}
      ${toMatch.length ? `<h2>Purchases to match</h2>${list(toMatch, "")}` : ""}`,
    );
  }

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
    ${unconfirmed}${members(registrations)}
    <h2>Waiting for payment</h2><p>If someone paid with other details, find their sale number in Mindbody.</p>
    ${list(unpaid, "Nobody is waiting.")}`,
  );
};

const act = async (context: Context, form: URLSearchParams, username: string): Promise<string> => {
  const { store, settings, campaign, mindbody } = context;
  const id = form.get("id") ?? "";
  const saleId = Number(form.get("sale"));
  switch (form.get("action")) {
    case "paid": {
      if (!settings.staffConfirms || form.get("seen") !== "yes") return "Nothing changed. Tick the box first.";
      const now = Date.now();
      const claimed = await changeRegistration(store, id, (registration) =>
        registration.state === "unpaid"
          ? { ...registration, state: "ready", stateAt: now, confirmedAt: now, confirmedBy: username }
          : undefined,
      );
      if (!claimed) return "Nothing changed. That sign-up is already confirmed, was sent again, or was deleted.";
      await deliver(store, id, settings);
      const name = `${claimed.entry.first_name} ${claimed.entry.last_name}`;
      return (await getRegistration(store, id))?.state === "sent"
        ? `Confirmed. ${name} is in Coach Engine.`
        : `${name}'s payment is confirmed, but Coach Engine didn't answer. Check the list in an hour.`;
    }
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

/** /login. Staff sign in here, and then see every sign-up at the same address. It works without JavaScript. */
export const review = async (request: Request, context: Context): Promise<Response> => {
  const { staffLogins } = context.settings;
  if (!staffLogins.size) {
    console.error("STAFF_LOGINS is not set, or has no valid login");
    return loginPage("Staff login isn't set up yet.", 503);
  }
  const { store } = context;
  const session = await readSession(store, staffLogins, request.headers.get("cookie"));
  if (request.method === "GET") {
    if (!session) return loginPage();
    return session.isTemporary ? newPasswordPage() : overview(context);
  }

  if (request.headers.get("origin") !== new URL(request.url).origin) return loginPage("Please try again from this page.", 403);
  const form = new URLSearchParams((await request.text()).slice(0, 2_000));
  if (form.get("action") === "login") {
    const login = await checkLogin(store, staffLogins, form.get("username") ?? "", form.get("password") ?? "");
    // The same answer for a wrong password and an unknown username, so nobody can find out who has a login.
    return login
      ? goTo(await startSession(store, staffLogins, login.name))
      : loginPage("That username and password don't match.", 401);
  }
  if (form.get("action") === "logout") return goTo(endSession);
  if (!session) return loginPage("You've been logged out. Please log in again.", 401);
  if (session.isTemporary) {
    const password = form.get("password") ?? "";
    if (form.get("action") !== "choose") return newPasswordPage();
    if (password.length < minChosenLength || password.length > 200) {
      return newPasswordPage(`Use at least ${minChosenLength} characters.`, 400);
    }
    if (password !== form.get("again")) return newPasswordPage("Those two passwords aren't the same.", 400);
    if (password === staffLogins.get(session.name)) return newPasswordPage("Choose a different one than the temporary password.", 400);
    if (!(await choosePassword(store, staffLogins, session.name, password))) {
      return loginPage("Your password was already changed. Please log in again.", 409);
    }
    return goTo(await startSession(store, staffLogins, session.name));
  }

  const back = '<p><a href="/login">Back to the list</a></p>';
  try {
    return page("Sign-ups to review", `<p>${escape(await act(context, form, session.name))}</p>${back}`);
  } catch (error) {
    console.error("Review failed:", error instanceof Error ? error.message : "unknown error");
    return page("That didn't work", `<p>Please try again.</p>${back}`, 502);
  }
};
