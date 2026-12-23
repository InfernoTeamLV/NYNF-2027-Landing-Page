/**
 * The payment step of the form. Someone pays on Mindbody's own page, in another window, while this step shows
 * what the server says. Nothing in here can mark a sign-up as paid.
 */
export type Outcome = "member" | "received" | "paid";
type Finish = (outcome: Outcome, firstName: string) => void;

interface Checkout {
  token: string;
  checkoutUrl: string;
  /** What to type at checkout. Kept in this tab only, and never sent back. */
  person: Record<"name" | "email" | "phone", string>;
  firstName: string;
  /** Staff confirm the payment by hand, which can take a day, so the page doesn't ask people to wait for it. */
  staffConfirms: boolean;
}

const storageKey = "checkout";
const pollEvery = 4_000;
const pollEveryForStaff = 60_000;
const delayedAfter = 10 * 60_000;
const stopAfter = 60 * 60_000;

/** States that need the person to see them, wherever they are in the form. Nothing is left to pay in these. */
const settled = ["paid", "review", "late"];

const form = document.querySelector<HTMLFormElement>("#join form");
const screens = [...document.querySelectorAll<HTMLElement>("#join [data-screen]")];
const payLinks = document.querySelectorAll<HTMLAnchorElement>("#join [data-pay]");
let timer: number | undefined;
let mindbody: Window | null = null;

/** Only for what the page shows. The server decides with its own clock. */
export const isClosed = () => Date.now() >= Number(document.querySelector<HTMLElement>("#join")?.dataset.closesAt);

const current = () =>
  form?.dataset.step === "3" ? screens.find((screen) => !screen.hidden)?.dataset.screen : undefined;

const show = (state: string) => {
  if (!form || current() === state) return;
  form.dataset.step = "3";
  form.querySelector<HTMLFieldSetElement>(".tabs")!.disabled = settled.includes(state) || state === "closed";
  for (const screen of screens) screen.hidden = screen.dataset.screen !== state;
  screens.find((screen) => !screen.hidden)?.querySelector("h2")?.focus();
};

/** On larger screens checkout gets a small window, so this form stays in view. False leaves it to the link. */
const openWindow = (url: string): boolean => {
  if (!matchMedia("(min-width: 1024px)").matches) return false;
  if (mindbody && !mindbody.closed) {
    mindbody.focus();
    return true;
  }
  mindbody = window.open("", "", "popup,width=520,height=820");
  if (!mindbody) return false;
  mindbody.opener = null;
  mindbody.location.replace(url);
  return true;
};

const askStatus = async (token: string): Promise<string | undefined> => {
  if (import.meta.env.PUBLIC_DEMO === "true") return (await import("./demo")).status();
  const response = await fetch("/api/registration-status", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok ? ((await response.json()) as { state: string }).state : undefined;
};

const watch = (checkout: Checkout, finish: Finish) => {
  const started = Date.now();
  const every = checkout.staffConfirms && import.meta.env.PUBLIC_DEMO !== "true" ? pollEveryForStaff : pollEvery;
  clearTimeout(timer);

  const check = async () => {
    const mine = timer;
    let state: string | undefined;
    try {
      state = await askStatus(checkout.token);
    } catch {
      // Offline or slow. The next check tries again.
    }
    // A newer sign-up or window took over while this one was asking.
    if (mine !== timer) return;
    if (state === "enrolled") {
      sessionStorage.removeItem(storageKey);
      finish("paid", checkout.firstName);
      return;
    }
    const isOver = state === "expired" || state === "late";
    if (isOver) sessionStorage.removeItem(storageKey);
    // Someone who went back to change their details isn't interrupted, unless their payment came in.
    if (state && (settled.includes(state) || (current() && ["expired", "closed"].includes(state)))) show(state);
    else if (Date.now() - started > delayedAfter && current() === "waiting") show("delayed");
    if (!isOver && Date.now() - started < stopAfter) timer = window.setTimeout(check, every);
  };
  timer = window.setTimeout(check, 0);
};

const open = (checkout: Checkout, isStarted: boolean, finish: Finish) => {
  if (!form) return;
  const waiting = checkout.staffConfirms ? "unconfirmed" : "waiting";
  form.querySelectorAll<HTMLElement>("[data-person]").forEach((element) => {
    element.textContent = checkout.person[element.dataset.person as keyof Checkout["person"]];
  });
  for (const link of payLinks) {
    link.href = checkout.checkoutUrl;
    link.onclick = (event) => {
      // This step can stay open past the deadline, after it stopped asking the server.
      if (isClosed()) {
        event.preventDefault();
        show("closed");
        return;
      }
      if (import.meta.env.PUBLIC_DEMO !== "true" && openWindow(checkout.checkoutUrl)) event.preventDefault();
      show(waiting);
      watch(checkout, finish);
    };
  }
  show(isStarted ? waiting : "ready");
  if (import.meta.env.PUBLIC_DEMO === "true") void import("./demo").then((demo) => demo.addOutcomes(form));
  // They may pay from another tab or device, so watch from the start.
  watch(checkout, finish);
};

export const openCheckout = (checkout: Checkout, finish: Finish) => {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(checkout));
  } catch {
    // Storage can be blocked. Everything works, except picking up after a refresh.
  }
  open(checkout, false, finish);
};

/** Picks up after a refresh. False when there's nothing to pick up. */
export const resumeCheckout = (finish: Finish): boolean => {
  let checkout: Checkout | null = null;
  try {
    checkout = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
  } catch {
    return false;
  }
  if (!checkout) return false;
  document.querySelector<HTMLInputElement>("#type-non-member")!.checked = true;
  open(checkout, true, finish);
  return true;
};
