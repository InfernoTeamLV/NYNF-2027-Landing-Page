/**
 * The local demo, with payments that staff confirm: the whole form and checkout, with nothing sent and nobody charged. It's only in builds with
 * PUBLIC_DEMO=true. It fakes answers in this browser, so it can't change anything on a server.
 */
import { current } from "../../server/campaign";

let state = "awaiting_payment";

const outcomes = {
  "Staff confirm the payment": ["paid", "enrolled"],
  "Confirmed, sign-up still pending": ["paid"],
  "Sign-ups close first": ["closed"],
  "Sign-up expired": ["expired"],
};

export const signUp = async (entry: object): Promise<Response> => {
  state = "awaiting_payment";
  if (!("type" in entry) || entry.type === "member") return Response.json({ state: "enrolled" });
  // This opens the real checkout page, but the demo can't see what happens there.
  return Response.json({ state, token: "demo", checkoutUrl: current.offer.checkoutUrl, staffConfirms: true });
};

export const status = async () => state;

export const addOutcomes = (form: HTMLElement) => {
  for (const box of form.querySelectorAll(".demo-outcomes div:empty")) {
    for (const [label, states] of Object.entries(outcomes)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => {
        states.forEach((next, index) => setTimeout(() => (state = next), index * 5_000));
      });
      box.append(button);
    }
  }
};
