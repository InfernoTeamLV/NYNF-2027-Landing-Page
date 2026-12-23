import { changeRegistration, type Registration } from "./registrations";
import type { Settings } from "./settings";
import type { Store } from "./store";

/** Longer than a request can take, so an entry still "sending" after this was interrupted. */
const sendingLimit = 60_000;

/**
 * Sends a sign-up to Coach Engine once. Only the caller that moves it from "ready" to "sending" sends it.
 *
 * Coach Engine has no way to recognize a repeat, so "exactly once" can't be promised. When it clearly
 * refuses, the sign-up goes back to "ready" and is tried again later. When no answer comes back it may have
 * been accepted, so it becomes "uncertain" and waits for a person instead of risking double messages.
 */
export const deliver = async (
  store: Store,
  id: string,
  { signupWebhook }: Pick<Settings, "signupWebhook">,
): Promise<void> => {
  // The sign-up stays "ready", so it goes out once the setting is there.
  if (!signupWebhook) return console.error("SIGNUP_WEBHOOK is not set");
  const claimed = await changeRegistration(store, id, (registration) =>
    registration.state === "ready"
      ? { ...registration, state: "sending", stateAt: Date.now(), attempts: registration.attempts + 1 }
      : undefined,
  );
  if (!claimed) return;

  let state: Registration["state"];
  try {
    const response = await fetch(signupWebhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(claimed.entry),
      signal: AbortSignal.timeout(8_000),
    });
    state = response.ok ? "sent" : "ready";
    if (!response.ok) console.error(`Coach Engine answered ${response.status}`);
  } catch {
    // Leave the error out of the log, because its text can include the link.
    console.error("Coach Engine did not answer");
    state = "uncertain";
  }
  await changeRegistration(store, id, (registration) =>
    registration.state === "sending" ? { ...registration, state, stateAt: Date.now() } : undefined,
  );
};

/** A function that stopped mid-send leaves "sending" behind. We can't tell if it arrived. */
export const settleInterrupted = (store: Store, id: string) =>
  changeRegistration(store, id, (registration) =>
    registration.state === "sending" && Date.now() - registration.stateAt > sendingLimit
      ? { ...registration, state: "uncertain", stateAt: Date.now() }
      : undefined,
  );
