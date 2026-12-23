/** Settings from the host. Secrets are read here only, and never reach the browser. */
export interface Settings {
  /** Challenge sign-ups: members, and non-members who paid in time. */
  signupWebhook?: string;
  /** Optional. Gets a note without personal details when a purchase needs a person to look at it. */
  alertWebhook?: string;
  /** Who can sign in on /login: username to temporary password. They choose their own at the first login. */
  staffLogins: Map<string, string>;
  /** Staff look each payment up in Mindbody and confirm it on /login. */
  staffConfirms: boolean;
  /** Present only when automatic checks are switched on and every Mindbody setting is filled in. */
  mindbody?: MindbodySettings;
}

export interface MindbodySettings {
  apiKey: string;
  siteId: number;
  /** The pricing option's ID in the Public API. It is not the "po_" part of the purchase link. */
  serviceId: number;
  staffUsername: string;
  staffPassword: string;
  signatureKey: string;
}

const minPasswordLength = 16;

/** Reads "username:password, username:password". Skips a login with a weak password instead of letting it in. */
const readLogins = (text = "") => {
  const logins = new Map<string, string>();
  for (const login of text.split(/[,\n]/).map((part) => part.trim())) {
    if (!login) continue;
    const [, name, password] = /^([\w-]+)\s*:\s*(\S+)$/.exec(login) ?? [];
    if (name && password && password.length >= minPasswordLength) logins.set(name.toLowerCase(), password);
    else console.error(`A login in STAFF_LOGINS is skipped. It needs username:password, with ${minPasswordLength} characters or more`);
  }
  return logins;
};

export const readSettings = (get: (name: string) => string | undefined): Settings => {
  const text = (name: string) => get(name)?.trim() || undefined;

  const apiKey = text("MINDBODY_API_KEY");
  const siteId = Number(text("MINDBODY_SITE_ID"));
  const serviceId = Number(text("MINDBODY_SERVICE_ID"));
  const staffUsername = text("MINDBODY_STAFF_USERNAME");
  const staffPassword = text("MINDBODY_STAFF_PASSWORD");
  const signatureKey = text("MINDBODY_WEBHOOK_SIGNATURE_KEY");
  const isReady = apiKey && siteId && serviceId && staffUsername && staffPassword && signatureKey;

  const staffLogins = readLogins(text("STAFF_LOGINS"));
  const payments = text("PAYMENTS_ENABLED");

  return {
    signupWebhook: text("SIGNUP_WEBHOOK"),
    alertWebhook: text("ALERT_WEBHOOK"),
    staffLogins,
    // Without a login nobody could confirm anything.
    staffConfirms: payments === "staff" && staffLogins.size > 0,
    mindbody:
      payments === "true" && isReady
        ? { apiKey, siteId, serviceId, staffUsername, staffPassword, signatureKey }
        : undefined,
  };
};
